package com.vampn.tunnel

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.util.Log
import org.amnezia.awg.backend.BackendException
import org.amnezia.awg.backend.GoBackend
import org.amnezia.awg.backend.Tunnel
import org.amnezia.awg.config.Config
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File

/**
 * Туннель AmneziaWG на весь процесс: им пользуются модуль приложения (кнопка VPN) и возобновление после обновления
 * (ResumeService), поэтому состояние живёт здесь, а не в модуле. Один туннель за раз: новый заменяет прежний.
 * Сервер замолчал - туннель сам переходит на следующий сервер ключа (Failover), в том числе когда приложение свёрнуто.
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

  /** Сервер ключа: номер ячейки и его .conf (ещё без выбора приложений). */
  class Server(val cell: Int, val conf: String)

  private const val WATCH_MS = 2000L
  /** Серверы, названные перед connect, и те, с которыми работает включённый туннель. */
  @Volatile private var offered: List<Server> = emptyList()
  @Volatile private var servers: List<Server> = emptyList()
  @Volatile private var serverIndex = 0
  /** Номер слежения: сменился - прежнее слежение заканчивается. */
  @Volatile private var watchId = 0
  /**
   * Не ответил ни один сервер: туннель снят, интернет идёт напрямую, а VPN включён человеком и вернётся сам, как только
   * сервер ответит. Пока так (и во время проб), экран пишет «Нет связи с сервером VPN».
   */
  @Volatile var noServer = false
    private set
  @Volatile private var direct = false

  /** Ячейка, через которую идёт туннель; 0 - неизвестно. */
  fun cell(): Int = servers.getOrNull(serverIndex)?.cell ?: 0

  fun offer(json: String) {
    offered = parseServers(json)
  }

  private fun parseServers(json: String): List<Server> {
    val list = JSONArray(json)
    return (0 until list.length()).map { i -> list.getJSONObject(i).let { Server(it.optInt("cell"), it.getString("conf")) } }
  }

  fun backend(context: Context): GoBackend =
      backend ?: synchronized(lock) {
        backend ?: GoBackend(context.applicationContext).also {
          backend = it
          // приложение смахнули из недавних - VPN без него не работает; свёрнутое приложение VPN не выключает
          GoBackend.setTaskRemovedCallback {
            Log.i(TAG, "app removed from recents, VPN off")
            Thread({ disconnect() }, "vampn-off").start()
          }
        }
      }

  fun safeName(name: String): String =
      name.replace(Regex("[^a-zA-Z0-9_=+.-]"), "_").take(Tunnel.NAME_MAX_LENGTH).ifEmpty { "vampn" }

  fun describe(error: Exception): String =
      if (error is BackendException) "${error.reason}" else error.message ?: error.javaClass.simpleName

  /** Поднять туннель (долго: звать не из главного потока). config - готовый текст .conf, source - он же до выбора приложений. */
  fun connect(context: Context, name: String, config: String, parsed: Config? = null, source: String? = null) {
    synchronized(lock) {
      if (source != null) {
        serverIndex = maxOf(0, offered.indexOfFirst { it.conf.trim() == source.trim() })
        servers = if (offered.any { it.conf.trim() == source.trim() }) offered else emptyList()
      }
      watchId += 1
      direct = false
      noServer = false
      raise(context, name, config, parsed)
      watch(context.applicationContext, watchId)
    }
  }

  private fun hasNetwork(context: Context): Boolean =
      try {
        val cm = context.getSystemService(ConnectivityManager::class.java)
        @Suppress("DEPRECATION")
        cm.allNetworks.any { n ->
          cm.getNetworkCapabilities(n)?.let {
            it.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) && it.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
          } == true
        }
      } catch (_: Exception) {
        true
      }

  /** Следить за сервером, пока туннель включён. Выключил человек или VPN забрало другое приложение - слежение кончается. */
  private fun watch(context: Context, id: Int) {
    if (servers.isEmpty()) {
      return
    }
    val rules = Failover(servers.size)
    val clock = { System.nanoTime() / 1_000_000 }
    rules.started(clock())
    var directSince = 0L
    Thread({
          var broken = false   // следующий сервер не поднялся: туннеля сейчас нет, но включён он человеком
          while (watchId == id) {
            Thread.sleep(WATCH_MS)
            synchronized(lock) {
              if (watchId != id) {
                return@synchronized
              }
              if (direct) {
                // интернет идёт напрямую; время от времени пробуем следующий сервер, ответит - VPN снова включён
                if (!hasNetwork(context) || clock() - directSince < rules.directWait()) {
                  return@synchronized
                }
                serverIndex = (serverIndex + 1) % servers.size
                try {
                  raise(context, lastName ?: return@synchronized, AppRoutes.apply(context, servers[serverIndex].conf))
                  direct = false
                  broken = false
                  rules.started(clock(), probe = true)
                  Log.i(TAG, "probing cell ${cell()}")
                } catch (e: Exception) {
                  Log.e(TAG, "probe failed: ${describe(e)}")
                  directSince = clock()
                  phase = "connecting"
                }
                return@synchronized
              }
              if (!broken && !isUp()) {
                watchId += 1
                return@synchronized
              }
              if (!hasNetwork(context)) {
                rules.offline(clock())
                return@synchronized
              }
              if (!broken) {
                var handshake = 0L
                var rx = 0L
                var tx = 0L
                try {
                  val stats = backend!!.getStatistics(current!!)
                  rx = stats.totalRx()
                  tx = stats.totalTx()
                  handshake = stats.peers().maxOfOrNull { stats.peer(it)?.latestHandshakeEpochMillis() ?: 0L } ?: 0L
                } catch (_: Exception) {
                  // статистика появляется не сразу после запуска
                }
                if (handshake > 0 && noServer) {
                  noServer = false
                  Log.i(TAG, "cell ${cell()} answered, VPN is back")
                }
                if (!rules.look(handshake > 0, rx, tx, clock())) {
                  return@synchronized
                }
              }
              if (rules.advanced()) {
                // промолчали все: туннель снимаем, чтобы интернет работал напрямую
                backend?.let { stopCurrentLocked(it) }
                direct = true
                noServer = true
                broken = false
                directSince = clock()
                phase = "connecting"
                Log.i(TAG, "no server answers, internet goes direct")
                return@synchronized
              }
              val from = cell()
              serverIndex = (serverIndex + 1) % servers.size
              Log.i(TAG, "server of cell $from is silent, switching to cell ${cell()}")
              broken =
                  try {
                    raise(context, lastName ?: return@synchronized, AppRoutes.apply(context, servers[serverIndex].conf))
                    false
                  } catch (e: Exception) {
                    Log.e(TAG, "switch failed: ${describe(e)}")
                    true
                  }
              rules.started(clock())
            }
          }
        }, "vampn-watch").apply { isDaemon = true }.start()
  }

  private fun raise(context: Context, name: String, config: String, parsed: Config? = null) {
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
      watchId += 1
      direct = false
      noServer = false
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
        .put("index", serverIndex).put("servers", JSONArray(servers.map { JSONObject().put("cell", it.cell).put("conf", it.conf) }))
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
      if (fresh) {
        servers = parseServers(json.optString("servers", "[]"))
        serverIndex = json.optInt("index")
      }
      if (fresh) json.getString("name") to json.getString("config") else null
    } catch (_: Exception) {
      null
    } finally {
      file.delete()
    }
  }
}
