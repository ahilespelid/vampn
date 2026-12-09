import {TurboModuleRegistry, type TurboModule} from 'react-native';

/**
 * Встроенный туннель AmneziaWG: Android - VpnService + amneziawg-android,
 * iOS - Network Extension (Packet Tunnel) + amneziawg-go.
 */
export interface Spec extends TurboModule {
  /** Запросить у системы разрешение на VPN. Android: системный диалог; iOS: разрешение спросит система при первом подключении. */
  readonly prepare: () => Promise<boolean>;
  /** Поднять туннель по тексту .conf (формат wg-quick с параметрами AmneziaWG). Уже поднятый туннель заменяется. */
  readonly connect: (name: string, config: string) => Promise<void>;
  readonly disconnect: () => Promise<void>;
  /** JSON: {"state":"down|connecting|up|disconnecting|error","handshake":мс с 1970|0,"rx":байты,"tx":байты,"error":"текст","name":"имя туннеля"} */
  readonly status: () => Promise<string>;
  /** Последние строки журнала туннеля (сообщения AmneziaWG этого приложения) для диагностики. Ключей в журнале нет. */
  readonly log: () => Promise<string>;
}

export function getNativeVampnTunnel(): Spec | null {
  try {
    return TurboModuleRegistry.get<Spec>('NativeVampnTunnel') ?? null;
  } catch {
    return null;
  }
}
