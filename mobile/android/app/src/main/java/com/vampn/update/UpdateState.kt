package com.vampn.update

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

  // BroadcastReceiver temporarily raises process importance even with no visible UI.
  // Both the activity callbacks and the installer receiver run on the main thread.
  private var resumed = false
  private var confirmation: Intent? = null

  fun onPause() {
    resumed = false
  }

  fun onResume(context: Context) {
    resumed = true
    confirmation?.let { requestConfirmation(context, it) }
  }

  fun clearConfirmation(context: Context) {
    confirmation = null
    NotificationManagerCompat.from(context).cancel(NOTE_CONFIRM)
  }

  fun requestConfirmation(context: Context, intent: Intent) {
    confirmation = intent
    if (resumed) {
      try {
        context.startActivity(intent)
        clearConfirmation(context)
        return
      } catch (_: Exception) {
        // A system confirmation can still be opened from the notification.
      }
    }
    notify(context, NOTE_CONFIRM, "Обновление vampn скачано: нажмите, чтобы установить.", intent)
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
              .setSmallIcon(context.applicationInfo.icon)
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
