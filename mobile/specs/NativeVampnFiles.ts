import {TurboModuleRegistry, type TurboModule} from 'react-native';

/**
 * Файлы ключей: поделиться файлом (.vampn, .conf) через системное меню, выбрать файл, прочитать файл или ссылку,
 * с которыми открыли приложение. Android и iOS.
 */
export interface Spec extends TurboModule {
  /** Системное меню «Поделиться» с файлом name (текст content, тип mime; для image/* content - base64). false - некому показать меню. */
  readonly shareFile: (name: string, content: string, mime: string, title: string) => Promise<boolean>;
  /** Сохранить картинку PNG (base64): телефон - в «Фото», компьютер - окно «Сохранить». Android до 10 вместо этого открывает «Поделиться». false - отменили. */
  readonly saveImage: (name: string, content: string) => Promise<boolean>;
  /** Системный выбор файла: текст файла (до 64 КБ) или null, если выбор отменили. */
  readonly pickFile: () => Promise<string | null>;
  /** Текст файла по адресу (content://, file://), до 64 КБ. */
  readonly readUri: (uri: string) => Promise<string>;
  /**
   * С чем открыли приложение и ещё не забрали: ссылка (https://…/share/КОД, vampn://share/КОД), текст из «Поделиться»
   * или текст файла .vampn. null - ничего. Забранное второй раз не отдаётся.
   */
  readonly takeIncoming: () => Promise<string | null>;
  /**
   * Сканер QR-кода телефона (Android: встроенный сканер Google, приложению камера не нужна): текст кода или null -
   * закрыли. Ошибка - сканера на телефоне нет. iOS и компьютер: всегда null, кнопки там нет.
   */
  readonly scanQr: () => Promise<string | null>;
}

export function getNativeVampnFiles(): Spec | null {
  try {
    return TurboModuleRegistry.get<Spec>('NativeVampnFiles') ?? null;
  } catch {
    return null;
  }
}
