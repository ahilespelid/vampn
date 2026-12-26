package com.vampn.update

import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.VpnService
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import com.vampn.tunnel.TunnelCore

/** Сразу после обновления: поднимает VPN, который был включён до него, и сообщает об этом; затем сама останавливается. */
class ResumeService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    UpdateState.channel(this)
    val note =
        NotificationCompat.Builder(this, UpdateState.CHANNEL)
            .setSmallIcon(com.vampn.R.mipmap.ic_launcher_monochrome)
            .setContentTitle("vampn")
            .setContentText("vampn обновлён, включаю VPN…")
            .setOngoing(true)
            .build()
    if (Build.VERSION.SDK_INT >= 34) {
      startForeground(UpdateState.NOTE_RESUME, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else {
      startForeground(UpdateState.NOTE_RESUME, note)
    }
    Thread {
          val saved = TunnelCore.takeResume(this)
          var text = "vampn обновлён."
          if (saved != null) {
            text =
                try {
                  if (VpnService.prepare(this) != null) {
                    "vampn обновлён. Включите VPN в приложении: система просит разрешение заново."
                  } else {
                    TunnelCore.connect(this, saved.first, saved.second)
                    "vampn обновлён, VPN снова включён."
                  }
                } catch (e: Exception) {
                  Log.w("VampnUpdate", "resume: ${e.message}")
                  "vampn обновлён. Включите VPN в приложении."
                }
          }
          stopForeground(STOP_FOREGROUND_REMOVE)
          UpdateState.notify(this, UpdateState.NOTE_DONE, text, null)
          stopSelf(startId)
        }
        .start()
    return START_NOT_STICKY
  }
}
