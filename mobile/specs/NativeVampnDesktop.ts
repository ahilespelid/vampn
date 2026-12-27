import {TurboModuleRegistry, type TurboModule} from 'react-native';

/**
 * Программа vampn на компьютере: те же экраны открыты в её окне (desktop/ui). На телефоне модуля нет.
 */
export interface Spec extends TurboModule {
  /** Открыть окно программы: keys - ключи других VPN, settings - запуск, обновления и служба. */
  readonly openPage: (page: string) => Promise<void>;
  /** Какая версия программы стоит: «0.2.3», у пробной сборки с её номером - «0.2.2.19». */
  readonly version: () => Promise<string>;
  /** Что с обновлением программы: JSON UpdateLook (src/UpdateSquare.tsx). Показывать нечего - null. */
  readonly updateOffer: () => Promise<string | null>;
  /** Проверить обновление сейчас: UpdateAnswer (src/appUpdate.tsx). */
  readonly updateCheck: () => Promise<string>;
  /** Поставить новую версию: программа закроется, обновится и откроется сама. */
  readonly updateNow: () => Promise<void>;
  /** «Обновлено» показали, больше не показывать. */
  readonly updateSeen: () => Promise<void>;
  /** Программы и сайты (RoutesScreen): что сделать и данные JSON. Ответ - JSON, обычно весь список заново. */
  readonly routes: (what: string, json: string) => Promise<string>;
}

/** На компьютере камеры нет: код читается с картинки. */
export const qrTitle = () => (getNativeVampnDesktop() ? 'Картинка с QR-кодом' : 'Сканировать QR-код');

export function getNativeVampnDesktop(): Spec | null {
  try {
    return TurboModuleRegistry.get<Spec>('NativeVampnDesktop') ?? null;
  } catch {
    return null;
  }
}
