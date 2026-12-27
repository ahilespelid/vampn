package com.vampn.update

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import com.vampn.tunnel.TunnelCore

/** Итог установки обновления от PackageInstaller: просьба подтвердить (старые Android), успех или ошибка. */
class InstallResultReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != ACTION) {
      return
    }
    val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, Int.MIN_VALUE)
    com.vampn.Diagnostics.installer(context, status)
    when (status) {
      PackageInstaller.STATUS_PENDING_USER_ACTION -> {
        val confirm =
            if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
            else @Suppress("DEPRECATION") intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
        if (confirm == null) {
          UpdateState.setError(context, "система не показала окно установки")
          return
        }
        confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (UpdateState.inForeground()) {
          try {
            context.startActivity(confirm)
            return
          } catch (_: Exception) {
            // не открылось - остаётся уведомление
          }
        }
        UpdateState.notify(context, UpdateState.NOTE_CONFIRM, "Обновление vampn скачано: нажмите, чтобы установить.", confirm)
      }
      PackageInstaller.STATUS_SUCCESS -> UpdateState.setError(context, "")
      else -> {
        TunnelCore.clearResume(context)
        val text = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "код $status"
        UpdateState.setError(context, if (status == PackageInstaller.STATUS_FAILURE_ABORTED) "установку отменили" else "не установилось: $text")
      }
    }
  }

  companion object {
    const val ACTION = "com.vampn.update.INSTALL_RESULT"
  }
}
