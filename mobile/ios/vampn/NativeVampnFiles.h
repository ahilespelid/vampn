#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <ReactCodegen/VampnSshSpec/VampnSshSpec.h>

NS_ASSUME_NONNULL_BEGIN

/** Файлы ключей: «Поделиться» файлом (.vampn, .conf), выбор файла, чтение файла по адресу. */
@interface NativeVampnFiles : NSObject <NativeVampnFilesSpec, UIDocumentPickerDelegate>
@end

NS_ASSUME_NONNULL_END
