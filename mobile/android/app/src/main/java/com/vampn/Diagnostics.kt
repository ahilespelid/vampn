package com.vampn

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import java.util.Date
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

object Diagnostics {
  private fun prefs(context: Context) = context.getSharedPreferences("diagnostics", Context.MODE_PRIVATE)

  @Synchronized
  private fun append(context: Context, event: String) {
    val store = prefs(context)
    val rows = store.getString("rows", "").orEmpty().lines().takeLast(19)
    store.edit().putString("rows", (rows + "${utc(System.currentTimeMillis())} $event").joinToString("\n").trim()).commit()
  }

  fun watch(context: Context) {
    val previous = Thread.getDefaultUncaughtExceptionHandler() ?: return
    Thread.setDefaultUncaughtExceptionHandler { thread, error ->
      try {
        append(context, "Crash: ${error.javaClass.simpleName.take(80)}")
      } finally {
        previous.uncaughtException(thread, error)
      }
    }
  }

  fun installer(context: Context, status: Int) {
    runCatching { append(context, "PackageInstaller status=$status") }
  }

  private fun utc(time: Long) = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
    timeZone = TimeZone.getTimeZone("UTC")
  }.format(Date(time))

  @Suppress("DEPRECATION")
  @Synchronized
  fun snapshot(context: Context, clear: Boolean): String {
    val store = prefs(context)
    if (clear) {
      val shared = java.io.File(context.cacheDir, "share/vampn-diagnostics.txt")
      if (shared.exists() && !shared.delete()) error("Cannot clear cached report")
    }
    if (clear && !store.edit().clear().putLong("since", System.currentTimeMillis()).commit()) {
      error("Cannot clear history")
    }
    val pm = context.packageManager
    val pkg = context.packageName
    val info = pm.getPackageInfo(pkg, 0)
    val source = runCatching {
      if (Build.VERSION.SDK_INT >= 30) {
        val origin = pm.getInstallSourceInfo(pkg)
        origin.originatingPackageName ?: origin.initiatingPackageName ?: origin.installingPackageName
      } else pm.getInstallerPackageName(pkg)
    }.getOrNull()
    return buildString {
      appendLine("vampn ${info.versionName} (${info.versionCode})")
      appendLine("${Build.MANUFACTURER} ${Build.MODEL}, Android ${Build.VERSION.RELEASE}")
      appendLine("Установка: ${utc(info.firstInstallTime)}")
      appendLine("Обновление: ${utc(info.lastUpdateTime)}")
      appendLine("Источник: ${source ?: "неизвестен"}")
      if (Build.VERSION.SDK_INT >= 30) {
        runCatching {
          val manager = context.getSystemService(ActivityManager::class.java)
          val since = store.getLong("since", 0)
          for (exit in manager.getHistoricalProcessExitReasons(pkg, 0, 20)) {
            if (exit.timestamp <= since) continue
            val reason = when (exit.reason) {
              ApplicationExitInfo.REASON_CRASH -> "Crash"
              ApplicationExitInfo.REASON_CRASH_NATIVE -> "Native crash"
              ApplicationExitInfo.REASON_ANR -> "ANR"
              ApplicationExitInfo.REASON_LOW_MEMORY -> "Недостаточно памяти"
              else -> continue
            }
            appendLine("${utc(exit.timestamp)} Android: $reason")
          }
        }
      }
      append(store.getString("rows", ""))
    }.trim()
  }
}
