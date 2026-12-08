package com.vampn.tunnel

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.vampn.ssh.NativeVampnTunnelSpec

class NativeVampnTunnelPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? {
    if (name == NativeVampnTunnelSpec.NAME) {
      return NativeVampnTunnelModule(reactContext)
    }
    return null
  }

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider =
      ReactModuleInfoProvider {
        mapOf(
            NativeVampnTunnelSpec.NAME to
                ReactModuleInfo(
                    name = NativeVampnTunnelSpec.NAME,
                    className = NativeVampnTunnelModule::class.java.name,
                    canOverrideExistingModule = false,
                    needsEagerInit = false,
                    isCxxModule = false,
                    isTurboModule = true,
                ),
        )
      }
}
