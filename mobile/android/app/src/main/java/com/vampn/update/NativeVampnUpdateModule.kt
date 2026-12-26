package com.vampn.update

import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.pm.PackageInfoCompat
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.vampn.ssh.NativeVampnUpdateSpec
import com.vampn.tunnel.TunnelCore
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * Автообновление: APK новой версии качается с сервера vampn (он берёт его с GitHub), сверяются SHA-256, размер, пакет,
 * подпись (та же, что у стоящего приложения) и номер версии, затем PackageInstaller ставит его поверх. На Android 12+
 * приложение обновляет само себя без вопросов; на старых система один раз спрашивает «Установить».
 * Включённый VPN запоминается (TunnelCore.saveResume) и после обновления поднимается снова (UpdatedReceiver -> ResumeService).
 */
class NativeVampnUpdateModule(private val reactContext: ReactApplicationContext) : NativeVampnUpdateSpec(reactContext) {

  private val executor = Executors.newSingleThreadExecutor()

  override fun diagnostics(clear: Boolean, promise: Promise) {
    try {
      promise.resolve(com.vampn.Diagnostics.snapshot(reactContext, clear))
    } catch (e: Exception) {
      promise.reject("DIAGNOSTICS", e)
    }
  }

  @Suppress("DEPRECATION")
  private fun installed(): PackageInfo {
    val pm = reactContext.packageManager
    return if (Build.VERSION.SDK_INT >= 33) {
      pm.getPackageInfo(reactContext.packageName, PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong()))
    } else if (Build.VERSION.SDK_INT >= 28) {
      pm.getPackageInfo(reactContext.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
    } else {
      pm.getPackageInfo(reactContext.packageName, PackageManager.GET_SIGNATURES)
    }
  }

  @Suppress("DEPRECATION")
  private fun archive(path: String): PackageInfo? {
    val pm = reactContext.packageManager
    val info =
        if (Build.VERSION.SDK_INT >= 33) {
          pm.getPackageArchiveInfo(path, PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong()))
        } else if (Build.VERSION.SDK_INT >= 28) {
          pm.getPackageArchiveInfo(path, PackageManager.GET_SIGNING_CERTIFICATES)
        } else {
          null
        }
    // на части прошивок архив отдаётся без signingInfo: тогда подписи по-старому
    return if (info?.signingInfo != null) info else pm.getPackageArchiveInfo(path, PackageManager.GET_SIGNATURES)
  }

  /** SHA-256 сертификатов подписи. */
  @Suppress("DEPRECATION")
  private fun signers(info: PackageInfo): Set<String> {
    val s = if (Build.VERSION.SDK_INT >= 28) info.signingInfo else null
    val sigs =
        when {
          s != null -> if (s.hasMultipleSigners()) s.apkContentsSigners else s.signingCertificateHistory
          else -> info.signatures   // старый Android или архив без signingInfo
        } ?: return emptySet()
    return sigs.map { hex(MessageDigest.getInstance("SHA-256").digest(it.toByteArray())) }.toSet()
  }

  private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }

  private fun canInstall(): Boolean =
      Build.VERSION.SDK_INT < 26 || reactContext.packageManager.canRequestPackageInstalls()

  override fun info(promise: Promise) {
    try {
      val pi = installed()
      val json =
          JSONObject()
              .put("version", pi.versionName ?: "")
              .put("channelSigned", com.vampn.BuildConfig.CHANNEL_CERT.isNotEmpty() &&
                  signers(pi) == setOf(com.vampn.BuildConfig.CHANNEL_CERT))
              .put("code", PackageInfoCompat.getLongVersionCode(pi))
              .put("canInstall", canInstall())
              .put("silent", Build.VERSION.SDK_INT >= 31)
              .put("sdk", Build.VERSION.SDK_INT)
              .put("pending", UpdateState.lastError(reactContext))
      promise.resolve(json.toString())
    } catch (e: Exception) {
      promise.reject("UPDATE_ERROR", e.message ?: e.javaClass.simpleName, e)
    }
  }

  private fun sha256(file: File): String {
    val md = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buf = ByteArray(64 * 1024)
      while (true) {
        val n = input.read(buf)
        if (n < 0) break
        md.update(buf, 0, n)
      }
    }
    return hex(md.digest())
  }

  override fun download(url: String, sha256: String, size: Double, promise: Promise) {
    executor.execute {
      try {
        val want = sha256.lowercase()
        val dir = File(reactContext.cacheDir, "update").apply { mkdirs() }
        val file = File(dir, "vampn-update.apk")
        if (file.exists() && file.length() == size.toLong() && sha256(file) == want) {
          promise.resolve(file.absolutePath)
          return@execute
        }
        file.delete()
        val part = File(dir, "vampn-update.apk.part")
        part.delete()
        if (ApkDelta.tryDownload(url, installed().versionName.orEmpty(),
                File(reactContext.applicationInfo.sourceDir), part, size.toLong(), want)) {
          if (!part.renameTo(file)) throw IllegalStateException("не удалось сохранить обновление")
          promise.resolve(file.absolutePath)
          return@execute
        }
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = 20000
        conn.readTimeout = 60000
        conn.instanceFollowRedirects = true
        conn.setRequestProperty("User-Agent", "vampn-android")
        val code = conn.responseCode
        if (code == 503) {
          throw IllegalStateException("PREPARING: сервер ещё готовит файл обновления")
        }
        if (code !in 200..299) {
          throw IllegalStateException("сервер ответил $code")
        }
        val md = MessageDigest.getInstance("SHA-256")
        var total = 0L
        conn.inputStream.use { input ->
          part.outputStream().use { out ->
            val buf = ByteArray(64 * 1024)
            while (true) {
              val n = input.read(buf)
              if (n < 0) break
              md.update(buf, 0, n)
              out.write(buf, 0, n)
              total += n
              if (total > size.toLong() + 1024) {
                throw IllegalStateException("файл больше заявленного")
              }
            }
          }
        }
        val got = hex(md.digest())
        if (got != want || (size > 0 && total != size.toLong())) {
          part.delete()
          throw IllegalStateException("файл обновления не прошёл проверку SHA-256")
        }
        if (!part.renameTo(file)) {
          throw IllegalStateException("не удалось сохранить файл обновления")
        }
        promise.resolve(file.absolutePath)
      } catch (e: Exception) {
        promise.reject("UPDATE_ERROR", e.message ?: e.javaClass.simpleName, e)
      }
    }
  }

  override fun install(path: String, promise: Promise) {
    executor.execute {
      try {
        val file = File(path)
        if (!file.exists()) {
          throw IllegalStateException("файла обновления нет")
        }
        val apk = archive(file.absolutePath) ?: throw IllegalStateException("файл обновления повреждён")
        val mine = installed()
        if (apk.packageName != reactContext.packageName) {
          throw IllegalStateException("это не vampn")
        }
        if (PackageInfoCompat.getLongVersionCode(apk) <= PackageInfoCompat.getLongVersionCode(mine)) {
          throw IllegalStateException("эта версия не новее установленной")
        }
        val apkSigners = signers(apk)
        if (apkSigners.isEmpty() || apkSigners != signers(mine)) {
          throw IllegalStateException("подпись обновления не совпадает с подписью vampn")
        }
        if (!canInstall()) {
          promise.resolve("permission")
          return@execute
        }
        UpdateState.setError(reactContext, "")
        if (!TunnelCore.saveResume(reactContext) && (TunnelCore.isUp() || TunnelCore.phase == "connecting")) {
          throw IllegalStateException("Обновление отложено. Отключите VPN с маршрутами и повторите установку.")
        }
        val installer = reactContext.packageManager.packageInstaller
        val params =
            PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
              setAppPackageName(reactContext.packageName)
              setSize(file.length())
              if (Build.VERSION.SDK_INT >= 26) {
                setInstallReason(PackageManager.INSTALL_REASON_USER)
              }
              if (Build.VERSION.SDK_INT >= 31) {
                setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
              }
            }
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
          session.openWrite("vampn.apk", 0, file.length()).use { out ->
            file.inputStream().use { it.copyTo(out, 64 * 1024) }
            session.fsync(out)
          }
          val result = Intent(reactContext, InstallResultReceiver::class.java).setAction(InstallResultReceiver.ACTION)
          var flags = PendingIntent.FLAG_UPDATE_CURRENT
          if (Build.VERSION.SDK_INT >= 31) {
            flags = flags or PendingIntent.FLAG_MUTABLE   // установщик дописывает в intent итог
          }
          session.commit(PendingIntent.getBroadcast(reactContext, id, result, flags).intentSender)
        }
        promise.resolve("installing")
      } catch (e: Exception) {
        TunnelCore.clearResume(reactContext)
        UpdateState.setError(reactContext, e.message ?: e.javaClass.simpleName)
        promise.reject("UPDATE_ERROR", e.message ?: e.javaClass.simpleName, e)
      }
    }
  }

  override fun openInstallSettings(promise: Promise) {
    try {
      val intent =
          if (Build.VERSION.SDK_INT >= 26) Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${reactContext.packageName}"))
          else Intent(Settings.ACTION_SECURITY_SETTINGS)
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      (reactContext.currentActivity ?: reactContext).startActivity(intent)
      promise.resolve(null)
    } catch (e: Exception) {
      promise.reject("UPDATE_ERROR", e.message ?: e.javaClass.simpleName, e)
    }
  }
}
