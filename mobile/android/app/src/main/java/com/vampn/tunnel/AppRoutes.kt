package com.vampn.tunnel

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/**
 * Какие приложения идут через VPN, а какие напрямую. Правила лежат на телефоне и подставляются в каждый .conf перед
 * включением туннеля, поэтому действуют и при переходе на запасной сервер. Разделяет трафик сам Android (VpnService).
 * Вид: {"other":true,"apps":[{"pkg":"ru.bank","title":"Банк","way":"direct"}]}; other - идёт ли через VPN всё остальное.
 */
object AppRoutes {
  private const val STORE = "vampn-app-routes"
  private const val KEY = "routes"
  /** Метка нашей строки в .conf: по ней старые правила снимаются, а список самого ключа остаётся нетронутым. */
  private const val MARK = "# vampn-apps"
  private const val ICON_PX = 84

  private fun store(context: Context) = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)

  fun load(context: Context): String = store(context).getString(KEY, null) ?: "{\"other\":true,\"apps\":[]}"

  fun save(context: Context, json: String) {
    val data = JSONObject(json)
    data.getBoolean("other")
    data.getJSONArray("apps")
    check(store(context).edit().putString(KEY, json).commit()) { "Не удалось сохранить: проверьте свободное место." }
  }

  /** Приложения, которые человек видит на телефоне и которым нужен интернет, кроме самого vampn. */
  fun installed(context: Context): String {
    val pm = context.packageManager
    val out = JSONArray()
    pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
        .map { it.activityInfo.applicationInfo }
        .distinctBy { it.packageName }
        .filter {
          it.packageName != context.packageName &&
              pm.checkPermission(Manifest.permission.INTERNET, it.packageName) == PackageManager.PERMISSION_GRANTED
        }
        .map { it.packageName to it.loadLabel(pm).toString() }
        .sortedBy { it.second.lowercase() }
        .forEach { (pkg, label) -> out.put(JSONObject().put("path", pkg).put("name", label)) }
    return out.toString()
  }

  /** Значок приложения картинкой PNG в base64. */
  fun icon(context: Context, pkg: String): String {
    val drawable = context.packageManager.getApplicationIcon(pkg)
    val bitmap = Bitmap.createBitmap(ICON_PX, ICON_PX, Bitmap.Config.ARGB_8888)
    drawable.setBounds(0, 0, ICON_PX, ICON_PX)
    drawable.draw(Canvas(bitmap))
    val bytes = ByteArrayOutputStream()
    bitmap.compress(Bitmap.CompressFormat.PNG, 100, bytes)
    bitmap.recycle()
    return Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
  }

  private fun exists(context: Context, pkg: String): Boolean =
      try {
        context.packageManager.getApplicationInfo(pkg, 0)
        true
      } catch (_: PackageManager.NameNotFoundException) {
        false
      }

  /** .conf с правилами телефона. Удалённые приложения пропускаются: иначе Android не включит VPN совсем. */
  fun apply(context: Context, config: String): String {
    val data = JSONObject(load(context))
    val apps = data.getJSONArray("apps")
    val rules = List(apps.length()) { apps.getJSONObject(it) }.map { it.getString("pkg") to it.getString("way") }
    return withRules(config, context.packageName, data.getBoolean("other"), rules.filter { exists(context, it.first) })
  }

  /**
   * Само vampn в туннель не заворачивается никогда: запросы к API идут напрямую, и сменить сервер можно при мёртвом VPN.
   * Если «только выбранные», а выбранных на телефоне не осталось, через VPN идёт всё: лучше так, чем молча без защиты.
   */
  internal fun withRules(config: String, self: String, other: Boolean, rules: List<Pair<String, String>>): String {
    val clean = config.lines().filterNot { it.trimEnd().endsWith(MARK) }.joinToString("\n")
    if (Regex("(?im)^[ \\t]*(Excluded|Included)Applications[ \\t]*=").containsMatchIn(clean)) {
      return clean
    }
    val header = Regex("(?im)^[ \\t]*\\[Interface\\][ \\t]*\\r?$").find(clean) ?: return clean
    val via = rules.filter { it.second == "vpn" && it.first != self }.map { it.first }.distinct()
    val direct = rules.filter { it.second == "direct" }.map { it.first }
    val line =
        if (!other && via.isNotEmpty()) "IncludedApplications = ${via.joinToString(", ")}"
        else "ExcludedApplications = ${(listOf(self) + if (other) direct else emptyList()).distinct().joinToString(", ")}"
    val end = header.range.last + 1
    return clean.substring(0, end) + "\n$line $MARK" + clean.substring(end)
  }
}
