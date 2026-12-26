package com.vampn.update

import android.app.ActivityManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/** Общее для обновления: последняя ошибка установки (для экрана настроек), уведомления, на виду ли приложение. */
object UpdateState {
  private const val PREFS = "vampn-update"
  const val CHANNEL = "vampn-update"
  const val NOTE_CONFIRM = 7401
  const val NOTE_DONE = 7402
  const val NOTE_RESUME = 7403

  fun lastError(context: Context): String = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("error", "") ?: ""

  fun setError(context: Context, text: String) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("error", text).apply()
  }

  fun inForeground(): Boolean {
    val info = ActivityManager.RunningAppProcessInfo()
    ActivityManager.getMyMemoryState(info)
    return info.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
  }

  fun channel(context: Context) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val nm = context.getSystemService(NotificationManager::class.java)
      if (nm.getNotificationChannel(CHANNEL) == null) {
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Обновления vampn", NotificationManager.IMPORTANCE_LOW))
      }
    }
  }

  /** Уведомление: нажатие открывает intent (или приложение). Без разрешения на уведомления - молча ничего. */
  fun notify(context: Context, id: Int, text: String, open: Intent?) {
    try {
      channel(context)
      val target = open ?: context.packageManager.getLaunchIntentForPackage(context.packageName)
      val pending =
          target?.let {
            it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            PendingIntent.getActivity(context, id, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
          }
      val note =
          NotificationCompat.Builder(context, CHANNEL)
              .setSmallIcon(com.vampn.R.mipmap.ic_launcher_monochrome)
              .setContentTitle("vampn")
              .setContentText(text)
              .setStyle(NotificationCompat.BigTextStyle().bigText(text))
              .setAutoCancel(true)
              .apply { if (pending != null) setContentIntent(pending) }
              .build()
      NotificationManagerCompat.from(context).notify(id, note)
    } catch (_: SecurityException) {
      // уведомления запрещены (Android 13+ без разрешения): обновление всё равно идёт
    }
  }
}
