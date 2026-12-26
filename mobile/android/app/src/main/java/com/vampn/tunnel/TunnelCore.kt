package com.vampn.tunnel

import android.content.Context
import android.util.Log
import org.amnezia.awg.backend.BackendException
import org.amnezia.awg.backend.GoBackend
import org.amnezia.awg.backend.Tunnel
import org.amnezia.awg.config.Config
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File

/**
 * Туннель AmneziaWG на весь процесс: им пользуются модуль приложения (кнопка VPN) и возобновление после обновления
 * (ResumeService), поэтому состояние живёт здесь, а не в модуле. Один туннель за раз: новый заменяет прежний.
 */
object TunnelCore {
  private const val TAG = "VampnTunnel"
  private const val RESUME_FILE = "vampn-resume.json"
  /** Обновление ставится минуту-другую; запомненный VPN старше этого не поднимается. */
  private const val RESUME_MAX_MS = 30 * 60 * 1000L

  class AwgTunnel(private val tunnelName: String, private val onChange: (Tunnel.State) -> Unit) : Tunnel {
    override fun getName(): String = tunnelName
    override fun onStateChange(newState: Tunnel.State) = onChange(newState)
  }

  private val lock = Any()
  @Volatile var backend: GoBackend? = null
    private set
  @Volatile var current: AwgTunnel? = null
    private set
  /** down | connecting | up | error */
  @Volatile var phase = "down"
  @Volatile var lastError = ""
  /** Чем поднят туннель: имя ключа и текст .conf (для возобновления после обновления). */
  @Volatile private var lastName: String? = null
  @Volatile private var lastConfig: String? = null

  fun backend(context: Context): GoBackend =
      backend ?: synchronized(lock) { backend ?: GoBackend(context.applicationContext).also { backend = it } }

  fun safeName(name: String): String =
      name.replace(Regex("[^a-zA-Z0-9_=+.-]"), "_").take(Tunnel.NAME_MAX_LENGTH).ifEmpty { "vampn" }

  fun describe(error: Exception): String =
      if (error is BackendException) "${error.reason}" else error.message ?: error.javaClass.simpleName

  /** Поднять туннель (долго: звать не из главного потока). config - готовый текст .conf. */
  fun connect(context: Context, name: String, config: String, parsed: Config? = null) {
    synchronized(lock) {
      val cfg = parsed ?: Config.parse(ByteArrayInputStream(config.toByteArray(Charsets.UTF_8)))
      val be = backend(context)
      stopCurrentLocked(be)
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
      try {
        be.setState(tunnel, Tunnel.State.UP, cfg)
      } catch (e: Exception) {
        phase = "error"
        lastError = describe(e)
        throw e
      }
      current = tunnel
      phase = "up"
      lastName = name
      lastConfig = config
      Log.i(TAG, "tunnel ${tunnel.name} is up (system VPN established)")
    }
  }

  /** Переподключить включённый туннель с изменённым .conf. false - VPN выключен, делать нечего. */
  fun reconnect(context: Context, change: (String) -> String): Boolean =
      synchronized(lock) {
        val name = lastName
        val config = lastConfig
        if (!isUp() || name == null || config == null) {
          false
        } else {
          connect(context, name, change(config))
          true
        }
      }

  fun disconnect() {
    synchronized(lock) {
      backend?.let { stopCurrentLocked(it) }
      phase = "down"
      lastError = ""
      lastName = null
      lastConfig = null
    }
  }

  private fun stopCurrentLocked(be: GoBackend) {
    val tunnel = current ?: return
    try {
      be.setState(tunnel, Tunnel.State.DOWN, null)
    } catch (_: Exception) {
      // туннель мог уже остановиться сам: отключение всё равно считается выполненным
    }
    current = null
  }

  fun isUp(): Boolean {
    val tunnel = current ?: return false
    val be = backend ?: return false
    return try {
      be.getState(tunnel) == Tunnel.State.UP
    } catch (_: Exception) {
      false
    }
  }

  /** Перед обновлением: включённый VPN запоминается в закрытом файле приложения, чтобы новая версия подняла его снова. */
  fun saveResume(context: Context): Boolean {
    val name = lastName
    val config = lastConfig
    if (!isUp() || name == null || config == null) {
      return false
    }
    val json = JSONObject().put("name", name).put("config", config).put("at", System.currentTimeMillis())
    File(context.noBackupFilesDir, RESUME_FILE).writeText(json.toString(), Charsets.UTF_8)
    return true
  }

  fun clearResume(context: Context) {
    File(context.noBackupFilesDir, RESUME_FILE).delete()
  }

  /** Запомненный VPN (имя, .conf) - один раз: файл сразу стирается; старше 30 минут - null. */
  fun takeResume(context: Context): Pair<String, String>? {
    val file = File(context.noBackupFilesDir, RESUME_FILE)
    if (!file.exists()) {
      return null
    }
    return try {
      val json = JSONObject(file.readText(Charsets.UTF_8))
      val fresh = System.currentTimeMillis() - json.optLong("at") < RESUME_MAX_MS
      if (fresh) json.getString("name") to json.getString("config") else null
    } catch (_: Exception) {
      null
    } finally {
      file.delete()
    }
  }
}
