package com.vampn.tunnel

import android.content.Context
import android.os.Build
import android.os.Process
import org.amnezia.awg.config.Config
import org.json.JSONObject

internal data class AppRoutePlan(
    val main: Config,
    val uids: Map<Int, Int> = emptyMap(),
    val extras: List<Config> = emptyList(),
    val extraNames: List<String> = emptyList(),
) {
  companion object {
    private fun read(text: String): Config = Config.parse(text.byteInputStream())

    fun parse(context: Context, text: String): AppRoutePlan {
      if (!text.startsWith("{")) return AppRoutePlan(read(text))
      val data = JSONObject(text)
      val source = data.getString("config")
      val iface = read(source).getInterface()
      require(iface.includedApplications.isEmpty() && iface.excludedApplications.isEmpty()) {
        "Файл ключа уже содержит маршруты приложений."
      }
      val configs = data.getJSONArray("extras")
      require(configs.length() <= 3)
      val extras = List(configs.length()) { read(configs.getString(it)) }
      val names = data.getJSONArray("extraNames")
      require(names.length() == extras.size)
      val packages = data.getJSONObject("routes")
      val direct = mutableSetOf(context.packageName)
      val uids = mutableMapOf<Int, Int>()
      val pm = context.packageManager
      for (pkg in packages.keys()) {
        val target = packages.getInt(pkg)
        require(target in -1..extras.size)
        val app = try {
          pm.getApplicationInfo(pkg, 0)
        } catch (_: android.content.pm.PackageManager.NameNotFoundException) {
          throw IllegalArgumentException("Приложение $pkg удалено. Уберите его из маршрутов.")
        }
        require(app.uid >= Process.FIRST_APPLICATION_UID && app.uid != Process.myUid() &&
                pm.getPackagesForUid(app.uid)?.size == 1) { "Нельзя назначить отдельный маршрут для $pkg." }
        if (target == 0) direct.add(pkg) else uids[app.uid] = target
      }
      require(uids.isEmpty() || Build.VERSION.SDK_INT >= 29) { "Для разных ключей нужен Android 10 или новее." }
      val header = Regex("(?im)^[ \\t]*\\[Interface\\][ \\t]*\\r?$").find(source)
          ?: throw IllegalArgumentException("Не найден интерфейс ключа.")
      val main = source.replaceRange(header.range, "[Interface]\nExcludedApplications = ${direct.joinToString(", ")}")
      return AppRoutePlan(read(main), uids, extras, List(names.length()) { names.getString(it) })
    }
  }
}
