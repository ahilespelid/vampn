package com.vampn.tunnel

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.VpnService
import android.os.Build
import android.provider.Settings
import android.system.OsConstants
import android.util.Log
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.vampn.ssh.NativeVampnTunnelSpec
import org.amnezia.awg.backend.Tunnel
import org.amnezia.awg.config.Config
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * Встроенный туннель AmneziaWG на официальной библиотеке amneziawg-android (модуль ../awg-tunnel, VpnService + amneziawg-go v3).
 * Состояние туннеля - в TunnelCore (общем для процесса: им же пользуется возобновление VPN после обновления приложения).
 * Само приложение vampn в туннель не заворачивается: управление сервером работает и тогда, когда VPN не пропускает трафик.
 */
class NativeVampnTunnelModule(private val reactContext: ReactApplicationContext) :
    NativeVampnTunnelSpec(reactContext), ActivityEventListener {

  private val executor = Executors.newSingleThreadExecutor()
  @Volatile private var pendingPermission: Promise? = null

  init {
    reactContext.addActivityEventListener(this)
  }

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
        val text = AppRoutes.apply(reactContext, config)
        val parsed = Config.parse(ByteArrayInputStream(text.toByteArray(Charsets.UTF_8)))
        Log.i(TAG, "connect: ${describeConfig(parsed)}")
        val be = TunnelCore.backend(reactContext)
        Log.i(TAG, "backend: amneziawg-go ${runCatching { be.version }.getOrDefault("?")}")
        TunnelCore.connect(reactContext, name, text, parsed, config)
        promise.resolve(null)
      } catch (error: Exception) {
        TunnelCore.phase = "error"
        TunnelCore.lastError = TunnelCore.describe(error)
        Log.e(TAG, "connect failed: ${TunnelCore.lastError}", error)
        promise.reject("TUNNEL_ERROR", TunnelCore.lastError, error)
      }
    }
  }

  override fun setServers(json: String, promise: Promise) = answer(promise) {
    TunnelCore.offer(json)
    null
  }

  override fun appRoutes(promise: Promise) = answer(promise) { AppRoutes.load(reactContext) }

  override fun appList(promise: Promise) = answer(promise) { AppRoutes.installed(reactContext) }

  override fun appIcon(pkg: String, promise: Promise) = answer(promise) { AppRoutes.icon(reactContext, pkg) }

  /** Номер телефона для этого приложения (он свой у каждой подписи), наружу - только хеш. */
  override fun deviceId(promise: Promise) = answer(promise) {
    val id = Settings.Secure.getString(reactContext.contentResolver, Settings.Secure.ANDROID_ID).orEmpty()
    if (id.isEmpty()) "" else MessageDigest.getInstance("SHA-256").digest("vampn-device:$id".toByteArray()).joinToString("") { "%02x".format(it) }
  }

  /** Сохранить правила; включённый VPN сразу переподключается с ними тем же ключом и сервером. */
  override fun setAppRoutes(json: String, promise: Promise) = answer(promise) {
    AppRoutes.save(reactContext, json)
    try {
      if (TunnelCore.reconnect(reactContext) { AppRoutes.apply(reactContext, it) }) "applied" else "off"
    } catch (error: Exception) {
      Log.e(TAG, "app routes: ${TunnelCore.describe(error)}", error)
      "failed:${TunnelCore.describe(error)}"
    }
  }

  private fun answer(promise: Promise, job: () -> String?) {
    executor.execute {
      try {
        promise.resolve(job())
      } catch (error: Exception) {
        promise.reject("ROUTES", error.message ?: error.javaClass.simpleName, error)
      }
    }
  }

  override fun disconnect(promise: Promise) {
    executor.execute {
      try {
        TunnelCore.disconnect()
        TunnelCore.clearResume(reactContext)
        promise.resolve(null)
      } catch (error: Exception) {
        promise.reject("TUNNEL_ERROR", TunnelCore.describe(error), error)
      }
    }
  }

  override fun status(promise: Promise) {
    executor.execute {
      try {
        val result = JSONObject()
        val tunnel = TunnelCore.current
        val be = TunnelCore.backend
        var state = TunnelCore.phase
        var handshake = 0L
        var rx = 0L
        var tx = 0L
        if (tunnel != null && be != null) {
          val running = be.getState(tunnel) == Tunnel.State.UP
          state = if (running) "up" else if (TunnelCore.phase == "connecting") "connecting" else "down"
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
        result.put("error", TunnelCore.lastError)
        result.put("name", tunnel?.name ?: "")
        result.put("auto", true)
        result.put("cell", TunnelCore.cell())
        result.put("noServer", TunnelCore.noServer)
        promise.resolve(result.toString())
      } catch (error: Exception) {
        promise.reject("TUNNEL_ERROR", TunnelCore.describe(error), error)
      }
    }
  }

  private fun opt(value: java.util.Optional<*>): String = if (value.isPresent) value.get().toString() else "-"

  /** Краткое описание настроек без ключей: адрес, сервер, MTU, DNS и какие параметры AmneziaWG заданы. */
  private fun describeConfig(config: Config): String {
    val iface = config.getInterface()
    val peer = config.peers.firstOrNull()
    val awg =
        listOf(
                "Jc" to opt(iface.junkPacketCount),
                "Jmin" to opt(iface.junkPacketMinSize),
                "Jmax" to opt(iface.junkPacketMaxSize),
                "S1" to opt(iface.initPacketJunkSize),
                "S2" to opt(iface.responsePacketJunkSize),
                "S3" to opt(iface.cookieReplyPacketJunkSize),
                "S4" to opt(iface.transportPacketJunkSize),
                "H1" to opt(iface.initPacketMagicHeader),
                "H2" to opt(iface.responsePacketMagicHeader),
                "H3" to opt(iface.underloadPacketMagicHeader),
                "H4" to opt(iface.transportPacketMagicHeader),
            )
            .joinToString(" ") { (k, v) -> "$k=$v" }
    val i1 = iface.specialJunkI1.map { "${it.length} симв." }.orElse("-")
    return "excluded=${iface.excludedApplications.size} included=${iface.includedApplications.size} address=${iface.addresses.joinToString(",")} dns=${iface.dnsServers.joinToString(",") { it.hostAddress ?: "?" }} " +
        "mtu=${iface.mtu.map { it.toString() }.orElse("auto")} endpoint=${peer?.endpoint?.map { it.toString() }?.orElse("-") ?: "-"} " +
        "allowed=${peer?.allowedIps?.joinToString(",") ?: "-"} keepalive=${peer?.persistentKeepalive?.map { it.toString() }?.orElse("-") ?: "-"} $awg I1=$i1"
  }

  /** Журнал своего процесса (приложению видны только его собственные строки): сообщения AmneziaWG и этого модуля. */
  // ---------- «тестировать VPN»: учёт соединений внутри туннеля (libwg-go/flowtrack.go) ----------
  private val ownerCache = HashMap<String, Int>()
  private val appCache = HashMap<Int, Pair<String, String>>()

  override fun trackStart(promise: Promise) {
    executor.execute {
      try {
        if (TunnelCore.backend == null || TunnelCore.current == null || TunnelCore.phase != "up") {
          promise.resolve(false)
          return@execute
        }
        ownerCache.clear()
        org.amnezia.awg.GoBackend.awgTrackStart()
        promise.resolve(true)
      } catch (error: Throwable) {
        Log.w(TAG, "trackStart: ${error.message}")
        promise.resolve(false)
      }
    }
  }

  override fun trackStop(promise: Promise) {
    executor.execute {
      try {
        if (TunnelCore.backend != null) {
          org.amnezia.awg.GoBackend.awgTrackStop()
        }
      } catch (_: Throwable) {
      }
      ownerCache.clear()
      promise.resolve(null)
    }
  }

  /** Адрес «1.2.3.4:443» или «[fd00::1]:443» (как пишет Go) в адрес сокета; литерал IP, без DNS. */
  private fun socketAddress(text: String): InetSocketAddress? {
    val colon = text.lastIndexOf(':')
    if (colon <= 0) {
      return null
    }
    val host = text.substring(0, colon).removePrefix("[").removeSuffix("]")
    val port = text.substring(colon + 1).toIntOrNull() ?: return null
    return try {
      InetSocketAddress(InetAddress.getByName(host), port)
    } catch (_: Exception) {
      null
    }
  }

  /** Чьё соединение: UID приложения (Android 10+, вызывать может только владелец VPN - это мы). -1 - неизвестно. */
  private fun ownerUid(proto: String, local: String, remote: String): Int {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      return -1
    }
    val key = "$proto|$local|$remote"
    ownerCache[key]?.let { return it }
    val uid =
        try {
          val cm = reactContext.getSystemService(ConnectivityManager::class.java)
          val l = socketAddress(local)
          val r = socketAddress(remote)
          if (cm == null || l == null || r == null) -1
          else cm.getConnectionOwnerUid(if (proto == "tcp") OsConstants.IPPROTO_TCP else OsConstants.IPPROTO_UDP, l, r)
        } catch (_: Exception) {
          -1
        }
    ownerCache[key] = uid
    return uid
  }

  /** Пакет и название приложения по UID; общие UID (система) - первое имя пакета. */
  private fun appOf(uid: Int): Pair<String, String> {
    appCache[uid]?.let { return it }
    val pm = reactContext.packageManager
    val pkg = pm.getPackagesForUid(uid)?.firstOrNull() ?: ""
    val label =
        if (pkg.isEmpty()) ""
        else
            try {
              pm.getApplicationLabel(pm.getApplicationInfo(pkg, PackageManager.ApplicationInfoFlags.of(0))).toString()
            } catch (_: Throwable) {
              try {
                @Suppress("DEPRECATION") pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
              } catch (_: Throwable) {
                pkg
              }
            }
    val out = pkg to label
    appCache[uid] = out
    return out
  }

  override fun trackSnapshot(promise: Promise) {
    executor.execute {
      try {
        val raw = if (TunnelCore.backend != null && TunnelCore.current != null) org.amnezia.awg.GoBackend.awgTrackSnapshot() else null
        val json = JSONObject(raw ?: "{\"on\":false,\"flows\":[]}")
        json.put("supported", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
        val flows = json.optJSONArray("flows")
        if (flows != null) {
          for (i in 0 until flows.length()) {
            val f = flows.getJSONObject(i)
            val uid = ownerUid(f.optString("proto"), f.optString("local"), f.optString("remote"))
            f.put("uid", uid)
            if (uid >= 0) {
              val (pkg, label) = appOf(uid)
              f.put("package", pkg)
              f.put("label", label)
            }
          }
        }
        promise.resolve(json.toString())
      } catch (error: Throwable) {
        promise.reject("TUNNEL_ERROR", error.message ?: error.javaClass.simpleName, error)
      }
    }
  }

  override fun log(promise: Promise) {
    Thread {
          try {
            val pid = android.os.Process.myPid()
            val proc = Runtime.getRuntime().exec(arrayOf("logcat", "-d", "-v", "time", "-t", "3000", "--pid=$pid"))
            val lines = proc.inputStream.bufferedReader().readLines()
            proc.waitFor()
            val picked =
                lines.filter { line -> LOG_TAGS.any { line.contains(it) } }.takeLast(LOG_LINES)
            promise.resolve(picked.joinToString("\n"))
          } catch (error: Exception) {
            promise.reject("LOG_ERROR", error.message ?: error.javaClass.simpleName, error)
          }
        }
        .start()
  }

  companion object {
    private const val REQUEST_VPN = 7341
    private const val TAG = "VampnTunnel"
    private const val LOG_LINES = 400
    /** Теги, под которыми пишут библиотека AmneziaWG (Java и Go) и этот модуль. */
    private val LOG_TAGS = listOf("AmneziaWG", "/Tun/", " Tun/", "VampnTunnel")
  }
}
