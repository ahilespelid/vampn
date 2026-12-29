package com.vampn.files

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import androidx.core.content.FileProvider
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.vampn.ssh.NativeVampnFilesSpec
import java.io.File

/**
 * Файлы ключей: «Поделиться» файлом (.vampn, .conf) через FileProvider, системный выбор файла, чтение файла или ссылки,
 * с которыми открыли vampn (VIEW: https://…/share/КОД, vampn://share/КОД, файл .vampn; SEND: текст или файл).
 */
class NativeVampnFilesModule(private val reactContext: ReactApplicationContext) :
    NativeVampnFilesSpec(reactContext), ActivityEventListener {

  @Volatile private var pendingPick: Promise? = null
  /** Новое открытие (приложение уже было запущено): onNewIntent. */
  @Volatile private var fresh: Intent? = null
  /** Какое открытие уже отдано JS (одно и то же не отдаётся второй раз). */
  @Volatile private var taken: Intent? = null

  init {
    reactContext.addActivityEventListener(this)
  }

  private fun safeName(name: String): String =
      name.replace(Regex("[^\\p{L}\\p{N}._-]+"), "-").trim('-').take(80).ifEmpty { "vampn" }

  override fun shareFile(name: String, content: String, mime: String, title: String, promise: Promise) {
    try {
      val activity = reactContext.currentActivity
      if (activity == null) {
        promise.resolve(false)
        return
      }
      val dir = File(reactContext.cacheDir, "share").apply { mkdirs() }
      dir.listFiles()?.forEach { it.delete() }   // прежние файлы ключей не копятся
      val file = File(dir, safeName(name))
      // картинка приходит в base64, остальное - текстом
      file.writeBytes(if (mime.startsWith("image/")) Base64.decode(content, Base64.DEFAULT) else content.toByteArray(Charsets.UTF_8))
      val uri = FileProvider.getUriForFile(reactContext, "${reactContext.packageName}.files", file)
      val send =
          Intent(Intent.ACTION_SEND).apply {
            type = mime
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, file.name)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          }
      activity.startActivity(Intent.createChooser(send, title).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("FILES_ERROR", e.message ?: e.javaClass.simpleName, e)
    }
  }

  /** Картинка - в «Фото», альбом vampn. До Android 10 для этого нужно лишнее разрешение: там открываем «Поделиться». */
  override fun saveImage(name: String, content: String, promise: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      shareFile(name, content, "image/png", "QR-код ключа", promise)
      return
    }
    Thread {
          val resolver = reactContext.contentResolver
          var uri: Uri? = null
          try {
            val values =
                ContentValues().apply {
                  put(MediaStore.Images.Media.DISPLAY_NAME, safeName(name))
                  put(MediaStore.Images.Media.MIME_TYPE, "image/png")
                  put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/vampn")
                }
            uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: throw IllegalStateException("картинка не сохранилась")
            (resolver.openOutputStream(uri) ?: throw IllegalStateException("картинка не сохранилась")).use {
              it.write(Base64.decode(content, Base64.DEFAULT))
            }
            promise.resolve(true)
          } catch (e: Exception) {
            uri?.let { resolver.delete(it, null, null) }   // пустая картинка в «Фото» не остаётся
            promise.reject("FILES_ERROR", e.message ?: e.javaClass.simpleName, e)
          }
        }
        .start()
  }

  override fun pickFile(promise: Promise) {
    val activity = reactContext.currentActivity
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "Нет открытого окна приложения")
      return
    }
    pendingPick?.resolve(null)
    pendingPick = promise
    val intent =
        Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
          addCategory(Intent.CATEGORY_OPENABLE)
          type = "*/*"
        }
    try {
      activity.startActivityForResult(intent, REQUEST_PICK)
    } catch (e: Exception) {
      pendingPick = null
      promise.reject("FILES_ERROR", e.message ?: e.javaClass.simpleName, e)
    }
  }

  override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
    if (requestCode != REQUEST_PICK) {
      return
    }
    val promise = pendingPick ?: return
    pendingPick = null
    val uri = data?.data
    if (resultCode != Activity.RESULT_OK || uri == null) {
      promise.resolve(null)
      return
    }
    Thread {
          try {
            promise.resolve(read(uri))
          } catch (e: Exception) {
            promise.reject("FILES_ERROR", e.message ?: e.javaClass.simpleName, e)
          }
        }
        .start()
  }

  override fun onNewIntent(intent: Intent) {
    fresh = intent
  }

  private fun read(uri: Uri): String {
    val stream = reactContext.contentResolver.openInputStream(uri) ?: throw IllegalStateException("файл не открывается")
    stream.use {
      // readNBytes есть только с Android 13: читаем сами, не больше MAX_BYTES
      val out = java.io.ByteArrayOutputStream()
      val buf = ByteArray(8192)
      while (true) {
        val n = it.read(buf)
        if (n < 0) {
          break
        }
        out.write(buf, 0, n)
        if (out.size() > MAX_BYTES) {
          throw IllegalStateException("это не файл ключа vampn (слишком большой)")
        }
      }
      return String(out.toByteArray(), Charsets.UTF_8)
    }
  }

  override fun readUri(uri: String, promise: Promise) {
    Thread {
          try {
            promise.resolve(read(Uri.parse(uri)))
          } catch (e: Exception) {
            promise.reject("FILES_ERROR", e.message ?: e.javaClass.simpleName, e)
          }
        }
        .start()
  }

  override fun scanQr(promise: Promise) {
    val activity = reactContext.currentActivity
    if (activity == null) {
      promise.reject("scan", "нет окна")
      return
    }
    val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
    GmsBarcodeScanning.getClient(activity, options)
        .startScan()
        .addOnSuccessListener { code -> promise.resolve(code.rawValue) }
        .addOnCanceledListener { promise.resolve(null) }
        .addOnFailureListener { e -> promise.reject("scan", e.message ?: "сканер недоступен", e) }
  }

  override fun takeIncoming(promise: Promise) {
    val intent = fresh ?: reactContext.currentActivity?.intent
    if (intent == null || intent === taken) {
      promise.resolve(null)
      return
    }
    taken = intent
    fresh = null
    Thread {
          try {
            promise.resolve(incomingText(intent))
          } catch (_: Exception) {
            promise.resolve(null)
          }
        }
        .start()
  }

  /** Что принесло открытие: ссылку, текст или содержимое файла. */
  private fun incomingText(intent: Intent): String? =
      when (intent.action) {
        Intent.ACTION_VIEW -> {
          val uri = intent.data
          when {
            uri == null -> null
            uri.scheme == "content" || uri.scheme == "file" -> read(uri)
            else -> uri.toString()
          }
        }
        Intent.ACTION_SEND -> {
          val text = intent.getStringExtra(Intent.EXTRA_TEXT)
          @Suppress("DEPRECATION") val stream = intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
          text ?: stream?.let { read(it) }
        }
        else -> null
      }

  companion object {
    private const val REQUEST_PICK = 7342
    private const val MAX_BYTES = 64 * 1024
  }
}
