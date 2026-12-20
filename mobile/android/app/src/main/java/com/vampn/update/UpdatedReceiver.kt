package com.vampn.update

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import java.io.File

/**
 * Приложение обновилось (MY_PACKAGE_REPLACED): файл обновления больше не нужен; если перед обновлением был включён VPN,
 * ResumeService поднимает его снова (служба переднего плана: из фона иначе не запустить туннель).
 */
class UpdatedReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) {
      return
    }
    UpdateState.setError(context, "")
    File(context.cacheDir, "update").listFiles()?.forEach { it.delete() }
    if (File(context.noBackupFilesDir, "vampn-resume.json").exists()) {
      try {
        ContextCompat.startForegroundService(context, Intent(context, ResumeService::class.java))
      } catch (_: Exception) {
        UpdateState.notify(context, UpdateState.NOTE_RESUME, "vampn обновлён. Включите VPN в приложении.", null)
      }
    }
  }
}
