#import <Foundation/Foundation.h>
#import <ReactCodegen/VampnSshSpec/VampnSshSpec.h>

NS_ASSUME_NONNULL_BEGIN

/// Встроенный туннель AmneziaWG: приложение настраивает системный VPN (NETunnelProviderManager),
/// а сам туннель поднимает расширение VampnTunnel (Packet Tunnel Provider, amneziawg-go).
@interface NativeVampnTunnel : NSObject <NativeVampnTunnelSpec>
@end

NS_ASSUME_NONNULL_END
