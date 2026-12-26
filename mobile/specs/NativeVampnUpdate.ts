import {TurboModuleRegistry, type TurboModule} from 'react-native';

/**
 * Автообновление приложения (только Android): скачать APK новой версии, сверить SHA-256 и подпись, поставить поверх.
 * На Android 12+ ставится без вопросов (приложение обновляет само себя), на старых - одно нажатие «Установить».
 */
export interface Spec extends TurboModule {
  readonly diagnostics: (clear: boolean) => Promise<string>;
  /** JSON: {"version":"1.1.0","code":1010000,"canInstall":bool,"silent":bool,"sdk":34,"pending":"текст последней ошибки установки"|""} */
  readonly info: () => Promise<string>;
  /** Скачать url в кэш приложения и сверить SHA-256 и размер; путь к файлу. Уже скачанный с той же суммой не качается заново. */
  readonly download: (url: string, sha256: string, size: number) => Promise<string>;
  /**
   * Поставить скачанный APK: тот же пакет, та же подпись, версия выше. Включённый VPN запоминается и после обновления
   * поднимается снова. Ответ: "installing" - установка пошла, "confirm" - система просит подтвердить (окно показано).
   */
  readonly install: (path: string) => Promise<string>;
  /** Открыть системную настройку «Разрешить установку из этого источника» для vampn. */
  readonly openInstallSettings: () => Promise<void>;
}

export function getNativeVampnUpdate(): Spec | null {
  try {
    return TurboModuleRegistry.get<Spec>('NativeVampnUpdate') ?? null;
  } catch {
    return null;
  }
}
