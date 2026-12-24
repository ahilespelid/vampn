package com.vampn

import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.media.MediaPlayer
import android.view.Surface
import android.view.TextureView
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext

class FlightPackage : ReactPackage {
  override fun createViewManagers(reactContext: ReactApplicationContext) = listOf(FlightManager())
}

class FlightManager : SimpleViewManager<FlightView>() {
  override fun getName() = "VampnFlight"
  override fun createViewInstance(context: ThemedReactContext) = FlightView(context)
  override fun onDropViewInstance(view: FlightView) {
    view.release()
    super.onDropViewInstance(view)
  }
}

// Silent, offline render of the original vampn scene. TextureView keeps the skip
// button and the server's epigraph above the last frame on Android.
class FlightView(private val react: ThemedReactContext) : TextureView(react), TextureView.SurfaceTextureListener {
  private var player: MediaPlayer? = null
  private var surface: Surface? = null
  private var firstFrame = true

  init {
    surfaceTextureListener = this
  }

  override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
    onSurfaceTextureSizeChanged(texture, width, height)
    firstFrame = true
    try {
      val target = Surface(texture)
      surface = target
      val media = MediaPlayer()
      player = media
      react.assets.openFd("vampn-flight.mp4").use {
        media.setDataSource(it.fileDescriptor, it.startOffset, it.length)
      }
      media.setSurface(target)
      media.setOnPreparedListener { if (it === player) it.start() }
      media.setOnCompletionListener { if (it === player) react.emitDeviceEvent("vampnFlight", "ended") }
      media.setOnErrorListener { source, _, _ ->
        if (source === player) react.emitDeviceEvent("vampnFlight", "error")
        true
      }
      media.prepareAsync()
    } catch (e: Exception) {
      release()
      react.emitDeviceEvent("vampnFlight", "error")
    }
  }

  override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) {
    if (width <= 0 || height <= 0) return
    val ratio = 2f * width / height
    setTransform(Matrix().apply {
      setScale(maxOf(1f, 1f / ratio), maxOf(1f, ratio), width / 2f, height / 2f)
    })
  }

  override fun onSurfaceTextureUpdated(texture: SurfaceTexture) {
    if (firstFrame && player != null) {
      firstFrame = false
      react.emitDeviceEvent("vampnFlight", "playing")
    }
  }

  override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
    release()
    return true
  }

  fun release() {
    player?.release()
    player = null
    surface?.release()
    surface = null
  }
}
