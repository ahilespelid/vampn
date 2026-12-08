package com.vampn.tunnel

import android.app.Activity
import android.content.Intent
import android.net.VpnService
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.vampn.ssh.NativeVampnTunnelSpec
import org.amnezia.awg.backend.BackendException
import org.amnezia.awg.backend.GoBackend
import org.amnezia.awg.backend.Tunnel
import org.amnezia.awg.backend.TunnelActionHandler
import org.amnezia.awg.config.Config
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.util.concurrent.Executors

/**
 * Встроенный туннель AmneziaWG на библиотеке amneziawg-android (VpnService).
 * Один туннель за раз: новый заменяет прежний. Состояние отдаётся JS по запросу status().
 */
class NativeVampnTunnelModule(private val reactContext: ReactApplicationContext) :
    NativeVampnTunnelSpec(reactContext), ActivityEventListener {

  private val executor = Executors.newSingleThreadExecutor()
  private var backend: GoBackend? = null
  private var current: AwgTunnel? = null

  /** down | connecting | up | error */
  @Volatile private var phase = "down"
  @Volatile private var lastError = ""
  @Volatile private var pendingPermission: Promise? = null

  init {
    reactContext.addActivityEventListener(this)
  }

  private object NoActions : TunnelActionHandler {
    // PreUp/PostUp из чужих .conf не выполняем: ключи приходят с нашего сервера и скриптов не содержат
    override fun runPreUp(commands: Collection<String>) {}
    override fun runPostUp(commands: Collection<String>) {}
    override fun runPreDown(commands: Collection<String>) {}
    override fun runPostDown(commands: Collection<String>) {}
  }

  private class AwgTunnel(private val tunnelName: String, private val onChange: (Tunnel.State) -> Unit) : Tunnel {
    override fun getName(): String = tunnelName
    override fun onStateChange(newState: Tunnel.State) = onChange(newState)
    override fun isIpv4ResolutionPreferred(): Boolean = true
    override fun isMetered(): Boolean = false
  }

  private fun backend(): GoBackend =
      backend ?: GoBackend(reactContext.applicationContext, NoActions).also { backend = it }

  private fun safeName(name: String): String =
      name.replace(Regex("[^a-zA-Z0-9_=+.-]"), "_").take(Tunnel.NAME_MAX_LENGTH).ifEmpty { "vampn" }

  private fun describe(error: Exception): String =
      if (error is BackendException) "${error.reason}" else error.message ?: error.javaClass.simpleName

  override fun prepare(promise: Promise) {
    val intent = VpnService.prepare(reactContext)
    if (intent == null) {
      promise.resolve(true)
      return
    }
    val activity = reactContext.currentActivity
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "Нет открытого окна приложения, чтобы показать запрос разрешения на VPN")
      return
    }
    pendingPermission?.resolve(false)
    pendingPermission = promise
    activity.startActivityForResult(intent, REQUEST_VPN)
  }

  override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
    if (requestCode != REQUEST_VPN) {
      return
    }
    pendingPermission?.resolve(resultCode == Activity.RESULT_OK)
    pendingPermission = null
  }

  override fun onNewIntent(intent: Intent) {}

  override fun connect(name: String, config: String, promise: Promise) {
    executor.execute {
      try {
        if (VpnService.prepare(reactContext) != null) {
          throw IllegalStateException("VPN_NOT_AUTHORIZED: система не разрешила приложению создавать VPN")
        }
        val parsed = Config.parse(ByteArrayInputStream(config.toByteArray(Charsets.UTF_8)))
        val be = backend()
        stopCurrent(be)
        phase = "connecting"
        lastError = ""
        val tunnel =
            AwgTunnel(safeName(name)) { state ->
              if (state == Tunnel.State.UP) {
                phase = "up"
              } else if (phase == "up") {
                phase = "down"
              }
            }
        be.setState(tunnel, Tunnel.State.UP, parsed)
        current = tunnel
        phase = "up"
        promise.resolve(null)
      } catch (error: Exception) {
        phase = "error"
        lastError = describe(error)
        promise.reject("TUNNEL_ERROR", lastError, error)
      }
    }
  }

  override fun disconnect(promise: Promise) {
    executor.execute {
      try {
        backend?.let { stopCurrent(it) }
        phase = "down"
        lastError = ""
        promise.resolve(null)
      } catch (error: Exception) {
        promise.reject("TUNNEL_ERROR", describe(error), error)
      }
    }
  }

  private fun stopCurrent(be: GoBackend) {
    val tunnel = current ?: return
    try {
      be.setState(tunnel, Tunnel.State.DOWN, null)
    } catch (_: Exception) {
      // туннель мог уже остановиться сам: отключение всё равно считается выполненным
    }
    current = null
  }

  override fun status(promise: Promise) {
    executor.execute {
      try {
        val result = JSONObject()
        val tunnel = current
        val be = backend
        var state = phase
        var handshake = 0L
        var rx = 0L
        var tx = 0L
        if (tunnel != null && be != null) {
          val running = be.getState(tunnel) == Tunnel.State.UP
          state = if (running) "up" else if (phase == "connecting") "connecting" else "down"
          if (running) {
            try {
              val stats = be.getStatistics(tunnel)
              rx = stats.totalRx()
              tx = stats.totalTx()
              for (key in stats.peers()) {
                val peer = stats.peer(key) ?: continue
                handshake = maxOf(handshake, peer.latestHandshakeEpochMillis())
              }
            } catch (_: Exception) {
              // статистика появляется не сразу после запуска: покажем нули
            }
          }
        }
        result.put("state", state)
        result.put("handshake", handshake)
        result.put("rx", rx)
        result.put("tx", tx)
        result.put("error", lastError)
        result.put("name", tunnel?.name ?: "")
        promise.resolve(result.toString())
      } catch (error: Exception) {
        promise.reject("TUNNEL_ERROR", describe(error), error)
      }
    }
  }

  companion object {
    private const val REQUEST_VPN = 7341
  }
}
