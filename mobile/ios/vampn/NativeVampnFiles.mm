#import "NativeVampnFiles.h"

#import <React/RCTUtils.h>

static const NSUInteger kVampnMaxFileBytes = 64 * 1024;

@implementation NativeVampnFiles {
  RCTPromiseResolveBlock _pickResolve;
  RCTPromiseRejectBlock _pickReject;
}

RCT_EXPORT_MODULE(NativeVampnFiles)

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

// окна (меню «Поделиться», выбор файла) - только из главного потока
- (dispatch_queue_t)methodQueue
{
  return dispatch_get_main_queue();
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeVampnFilesSpecJSI>(params);
}

static NSString *VampnSafeName(NSString *name)
{
  NSMutableCharacterSet *allowed = [NSMutableCharacterSet alphanumericCharacterSet];
  [allowed addCharactersInString:@"._-"];
  NSMutableString *out = [NSMutableString string];
  for (NSUInteger i = 0; i < name.length && out.length < 80; i++) {
    unichar c = [name characterAtIndex:i];
    [out appendString:[allowed characterIsMember:c] ? [NSString stringWithCharacters:&c length:1] : @"-"];
  }
  return out.length > 0 ? out : @"vampn";
}

- (nullable NSString *)readURL:(NSURL *)url error:(NSError **)error
{
  BOOL scoped = [url startAccessingSecurityScopedResource];
  NSData *data = [NSData dataWithContentsOfURL:url options:0 error:error];
  if (scoped) {
    [url stopAccessingSecurityScopedResource];
  }
  if (data == nil) {
    return nil;
  }
  if (data.length > kVampnMaxFileBytes) {
    if (error != NULL) {
      *error = [NSError errorWithDomain:@"vampn" code:1 userInfo:@{NSLocalizedDescriptionKey : @"это не файл ключа vampn (слишком большой)"}];
    }
    return nil;
  }
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"";
}

- (void)shareFile:(NSString *)name
          content:(NSString *)content
             mime:(NSString *)mime
            title:(NSString *)title
          resolve:(RCTPromiseResolveBlock)resolve
           reject:(RCTPromiseRejectBlock)reject
{
  (void)title;
  UIViewController *top = RCTPresentedViewController();
  if (top == nil) {
    resolve(@NO);
    return;
  }
  NSFileManager *fm = [NSFileManager defaultManager];
  NSURL *dir = [NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:@"share"] isDirectory:YES];
  [fm removeItemAtURL:dir error:nil];   // прежние файлы ключей не копятся
  [fm createDirectoryAtURL:dir withIntermediateDirectories:YES attributes:nil error:nil];
  NSURL *file = [dir URLByAppendingPathComponent:VampnSafeName(name)];
  NSError *error = nil;
  // картинка приходит в base64, остальное - текстом
  NSData *data = [mime hasPrefix:@"image/"] ? [[NSData alloc] initWithBase64EncodedString:content options:0]
                                           : [content dataUsingEncoding:NSUTF8StringEncoding];
  if (data == nil || ![data writeToURL:file options:NSDataWritingAtomic error:&error]) {
    reject(@"FILES_ERROR", error.localizedDescription ?: @"файл не записался", error);
    return;
  }
  UIActivityViewController *sheet = [[UIActivityViewController alloc] initWithActivityItems:@[ file ] applicationActivities:nil];
  sheet.popoverPresentationController.sourceView = top.view;
  sheet.popoverPresentationController.sourceRect = CGRectMake(CGRectGetMidX(top.view.bounds), CGRectGetMidY(top.view.bounds), 1, 1);
  [top presentViewController:sheet animated:YES completion:nil];
  resolve(@YES);
}

// картинка - в «Фото»: разрешение iPhone спрашивает сам (NSPhotoLibraryAddUsageDescription)
- (void)saveImage:(NSString *)name content:(NSString *)content resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  (void)name;
  NSData *data = [[NSData alloc] initWithBase64EncodedString:content options:0];
  UIImage *image = data == nil ? nil : [UIImage imageWithData:data];
  if (image == nil) {
    reject(@"FILES_ERROR", @"картинка не сохранилась", nil);
    return;
  }
  void (^done)(NSError *) = ^(NSError *error) {
    if (error == nil) {
      resolve(@YES);
    } else {
      reject(@"FILES_ERROR", error.localizedDescription ?: @"картинка не сохранилась", error);
    }
  };
  UIImageWriteToSavedPhotosAlbum(image, self, @selector(image:didFinishSavingWithError:contextInfo:), (__bridge_retained void *)[done copy]);
}

- (void)image:(UIImage *)image didFinishSavingWithError:(NSError *)error contextInfo:(void *)contextInfo
{
  (void)image;
  void (^done)(NSError *) = (__bridge_transfer void (^)(NSError *))contextInfo;
  done(error);
}

- (void)pickFile:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  UIViewController *top = RCTPresentedViewController();
  if (top == nil) {
    reject(@"NO_ACTIVITY", @"Нет открытого окна приложения", nil);
    return;
  }
  if (_pickResolve != nil) {
    _pickResolve([NSNull null]);
  }
  _pickResolve = resolve;
  _pickReject = reject;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
  UIDocumentPickerViewController *picker = [[UIDocumentPickerViewController alloc] initWithDocumentTypes:@[ @"public.item" ]
                                                                                                  inMode:UIDocumentPickerModeImport];
#pragma clang diagnostic pop
  picker.delegate = self;
  picker.allowsMultipleSelection = NO;
  [top presentViewController:picker animated:YES completion:nil];
}

- (void)documentPicker:(UIDocumentPickerViewController *)controller didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls
{
  (void)controller;
  RCTPromiseResolveBlock resolve = _pickResolve;
  RCTPromiseRejectBlock reject = _pickReject;
  _pickResolve = nil;
  _pickReject = nil;
  if (resolve == nil) {
    return;
  }
  NSURL *url = urls.firstObject;
  if (url == nil) {
    resolve([NSNull null]);
    return;
  }
  NSError *error = nil;
  NSString *text = [self readURL:url error:&error];
  if (text != nil) {
    resolve(text);
  } else {
    reject(@"FILES_ERROR", error.localizedDescription ?: @"файл не читается", error);
  }
}

- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)controller
{
  (void)controller;
  if (_pickResolve != nil) {
    _pickResolve([NSNull null]);
  }
  _pickResolve = nil;
  _pickReject = nil;
}

- (void)readUri:(NSString *)uri resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  NSURL *url = [NSURL URLWithString:uri];
  if (url == nil) {
    reject(@"FILES_ERROR", @"плохой адрес файла", nil);
    return;
  }
  NSError *error = nil;
  NSString *text = [self readURL:url error:&error];
  if (text != nil) {
    resolve(text);
  } else {
    reject(@"FILES_ERROR", error.localizedDescription ?: @"файл не читается", error);
  }
}

// iPhone: ссылки vampn://share/... приходят через Linking; файлы «открыть в vampn» пока не принимаются
- (void)takeIncoming:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  (void)reject;
  resolve([NSNull null]);
}

// Сканер QR на iPhone пока не сделан: кнопки камеры на iOS нет (на iPhone код читает обычная камера).
- (void)scanQr:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  (void)reject;
  resolve([NSNull null]);
}

@end
