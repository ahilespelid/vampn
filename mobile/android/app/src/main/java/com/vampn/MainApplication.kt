package com.vampn

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.vampn.files.NativeVampnFilesPackage
import com.vampn.ssh.NativeVampnSshPackage
import com.vampn.tunnel.NativeVampnTunnelPackage
import com.vampn.update.NativeVampnUpdatePackage

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          add(FlightPackage())
          add(NativeVampnSshPackage())
          add(NativeVampnTunnelPackage())
          add(NativeVampnFilesPackage())
          add(NativeVampnUpdatePackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    Diagnostics.watch(this)
    loadReactNative(this)
  }
}
