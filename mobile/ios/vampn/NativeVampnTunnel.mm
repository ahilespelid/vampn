#import "NativeVampnTunnel.h"

#import <CommonCrypto/CommonDigest.h>
#import <NetworkExtension/NetworkExtension.h>
#import <UIKit/UIKit.h>

#include <atomic>
#include <memory>

// Должен совпадать с PRODUCT_BUNDLE_IDENTIFIER расширения VampnTunnel (скрипт ios/scripts/add_tunnel_target.rb).
static NSString *const kProviderBundleId = @"com.vampn.network-extension";
// Ключ, под которым расширение ищет текст .conf (см. NETunnelProviderProtocol+Extension.swift).
static NSString *const kConfigKey = @"WgQuickConfig";

@implementation NativeVampnTunnel {
  NETunnelProviderManager *_manager;
}

RCT_EXPORT_MODULE(NativeVampnTunnel)

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeVampnTunnelSpecJSI>(params);
}

#pragma mark - helpers

/// Адрес сервера из строки Endpoint = host:port первого [Peer] (для подписи в настройках iOS).
static NSString *ServerAddressFromConfig(NSString *config)
{
  NSRegularExpression *re = [NSRegularExpression regularExpressionWithPattern:@"^\\s*Endpoint\\s*=\\s*(\\S+)\\s*$"
                                                                      options:NSRegularExpressionAnchorsMatchLines | NSRegularExpressionCaseInsensitive
                                                                        error:nil];
  NSTextCheckingResult *m = [re firstMatchInString:config options:0 range:NSMakeRange(0, config.length)];
  if (m != nil && m.numberOfRanges > 1) {
    return [config substringWithRange:[m rangeAtIndex:1]];
  }
  return @"vampn";
}

/// Найти (и запомнить) менеджер нашего туннеля среди сохранённых в системе.
- (void)loadManager:(void (^)(NETunnelProviderManager *_Nullable manager, NSError *_Nullable error))done
{
  if (_manager != nil) {
    done(_manager, nil);
    return;
  }
  [NETunnelProviderManager loadAllFromPreferencesWithCompletionHandler:^(NSArray<NETunnelProviderManager *> *managers, NSError *error) {
    if (error != nil) {
      done(nil, error);
      return;
    }
    for (NETunnelProviderManager *candidate in managers) {
      NETunnelProviderProtocol *proto = (NETunnelProviderProtocol *)candidate.protocolConfiguration;
      if ([proto isKindOfClass:[NETunnelProviderProtocol class]] && [proto.providerBundleIdentifier isEqualToString:kProviderBundleId]) {
        self->_manager = candidate;
        break;
      }
    }
    done(self->_manager, nil);
  }];
}

static NSString *StateName(NEVPNStatus status)
{
  switch (status) {
    case NEVPNStatusConnected:
      return @"up";
    case NEVPNStatusConnecting:
    case NEVPNStatusReasserting:
      return @"connecting";
    case NEVPNStatusDisconnecting:
      return @"disconnecting";
    case NEVPNStatusDisconnected:
    case NEVPNStatusInvalid:
    default:
      return @"down";
  }
}

static NSString *JsonString(NSDictionary *object)
{
  NSData *data = [NSJSONSerialization dataWithJSONObject:object options:0 error:nil];
  NSString *text = data != nil ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
  return text ?: @"{\"state\":\"down\"}";
}

#pragma mark - spec

- (void)prepare:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  // На iOS отдельного запроса нет: разрешение «Добавить конфигурации VPN» система спросит при первом сохранении.
  resolve(@YES);
}

- (void)connect:(NSString *)name
         config:(NSString *)config
        resolve:(RCTPromiseResolveBlock)resolve
         reject:(RCTPromiseRejectBlock)reject
{
  [self loadManager:^(NETunnelProviderManager *existing, NSError *loadError) {
    if (loadError != nil) {
      reject(@"TUNNEL_ERROR", loadError.localizedDescription, loadError);
      return;
    }
    NETunnelProviderManager *manager = existing ?: [[NETunnelProviderManager alloc] init];

    NETunnelProviderProtocol *proto = [[NETunnelProviderProtocol alloc] init];
    proto.providerBundleIdentifier = kProviderBundleId;
    proto.providerConfiguration = @{kConfigKey : config};
    proto.serverAddress = ServerAddressFromConfig(config);
    manager.protocolConfiguration = proto;
    manager.localizedDescription = name.length > 0 ? name : @"vampn";
    manager.enabled = YES;

    [manager saveToPreferencesWithCompletionHandler:^(NSError *saveError) {
      if (saveError != nil) {
        reject(@"TUNNEL_ERROR", saveError.localizedDescription, saveError);
        return;
      }
      // После первого сохранения конфигурацию нужно загрузить ещё раз, иначе запуск не получит активной записи.
      [manager loadFromPreferencesWithCompletionHandler:^(NSError *reloadError) {
        if (reloadError != nil) {
          reject(@"TUNNEL_ERROR", reloadError.localizedDescription, reloadError);
          return;
        }
        self->_manager = manager;
        NSError *startError = nil;
        [manager.connection startVPNTunnelAndReturnError:&startError];
        if (startError != nil) {
          reject(@"TUNNEL_ERROR", startError.localizedDescription, startError);
          return;
        }
        resolve(nil);
      }];
    }];
  }];
}

// Серверы на iPhone меняет открытый экран (failover.ts): список туннелю пока не нужен.
- (void)setServers:(NSString *)json resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  resolve(nil);
}

- (void)disconnect:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [self loadManager:^(NETunnelProviderManager *manager, NSError *error) {
    if (error != nil) {
      reject(@"TUNNEL_ERROR", error.localizedDescription, error);
      return;
    }
    [manager.connection stopVPNTunnel];
    resolve(nil);
  }];
}

- (void)status:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [self loadManager:^(NETunnelProviderManager *manager, NSError *error) {
    if (error != nil || manager == nil) {
      resolve(JsonString(@{@"state" : @"down", @"error" : error.localizedDescription ?: @""}));
      return;
    }
    NEVPNStatus status = manager.connection.status;
    NSMutableDictionary *result = [@{
      @"state" : StateName(status),
      @"name" : manager.localizedDescription ?: @"",
      @"handshake" : @0,
      @"rx" : @0,
      @"tx" : @0,
      @"error" : @"",
    } mutableCopy];

    if (status != NEVPNStatusConnected || ![manager.connection isKindOfClass:[NETunnelProviderSession class]]) {
      resolve(JsonString(result));
      return;
    }

    // Статистику знает только расширение: спрашиваем у него рабочую конфигурацию (байт 0, как в WireGuard для iOS).
    auto answered = std::make_shared<std::atomic<bool>>(false);
    void (^finish)(NSString *) = ^(NSString *runtime) {
      if (answered->exchange(true)) {
        return;
      }
      long long handshakeSec = 0;
      unsigned long long rx = 0;
      unsigned long long tx = 0;
      for (NSString *line in [runtime componentsSeparatedByString:@"\n"]) {
        if ([line hasPrefix:@"last_handshake_time_sec="]) {
          handshakeSec = MAX(handshakeSec, [[line substringFromIndex:24] longLongValue]);
        } else if ([line hasPrefix:@"rx_bytes="]) {
          rx += strtoull([[line substringFromIndex:9] UTF8String], NULL, 10);
        } else if ([line hasPrefix:@"tx_bytes="]) {
          tx += strtoull([[line substringFromIndex:9] UTF8String], NULL, 10);
        }
      }
      result[@"handshake"] = @(handshakeSec * 1000);
      result[@"rx"] = @(rx);
      result[@"tx"] = @(tx);
      resolve(JsonString(result));
    };

    NSError *sendError = nil;
    NETunnelProviderSession *session = (NETunnelProviderSession *)manager.connection;
    uint8_t request = 0;
    [session sendProviderMessage:[NSData dataWithBytes:&request length:1]
                     returnError:&sendError
                 responseHandler:^(NSData *_Nullable response) {
                   NSString *text = response != nil ? [[NSString alloc] initWithData:response encoding:NSUTF8StringEncoding] : @"";
                   finish(text ?: @"");
                 }];
    if (sendError != nil) {
      finish(@"");
      return;
    }
    // Если расширение не ответило, не держим экран: отдаём статус без счётчиков.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)), dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
      finish(@"");
    });
  }];
}

// «Тестировать VPN»: на iPhone расширение не знает, какому приложению принадлежит трафик, поэтому учёта соединений нет;
// приложение проверяет выбранный сервис своими запросами (они идут через туннель).
- (void)trackStart:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  resolve(@NO);
}

- (void)trackStop:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  resolve(nil);
}

- (void)trackSnapshot:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  resolve(@"{\"supported\":false,\"on\":false,\"flows\":[]}");
}

// Выбор приложений для VPN на iPhone доступен только управляемым устройствам, поэтому экрана здесь нет.
- (void)appRoutes:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  resolve(@"{\"other\":true,\"apps\":[]}");
}

- (void)setAppRoutes:(NSString *)json resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  reject(@"ROUTES", @"На iPhone выбрать приложения для VPN нельзя.", nil);
}

- (void)appList:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  resolve(@"[]");
}

- (void)appIcon:(NSString *)pkg resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  reject(@"ROUTES", @"На iPhone выбрать приложения для VPN нельзя.", nil);
}

- (void)deviceId:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  dispatch_async(dispatch_get_main_queue(), ^{
    NSString *vendor = UIDevice.currentDevice.identifierForVendor.UUIDString;
    if (vendor.length == 0) {
      resolve(@"");
      return;
    }
    NSData *data = [[@"vampn-device:" stringByAppendingString:vendor] dataUsingEncoding:NSUTF8StringEncoding];
    unsigned char hash[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(data.bytes, (CC_LONG)data.length, hash);
    NSMutableString *hex = [NSMutableString stringWithCapacity:CC_SHA256_DIGEST_LENGTH * 2];
    for (int i = 0; i < CC_SHA256_DIGEST_LENGTH; i++) {
      [hex appendFormat:@"%02x", hash[i]];
    }
    resolve(hex);
  });
}

- (void)log:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  // Расширение пишет журнал в свой контейнер, приложению он без общей группы (App Group) не виден.
  resolve(@"На iPhone журнал туннеля пока не собирается в приложении. Сообщения расширения VampnTunnel видны в Console.app на Mac при подключённом телефоне.");
}

@end
