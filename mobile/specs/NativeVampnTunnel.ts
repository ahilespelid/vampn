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
  /**
   * Серверы ключа по порядку - до connect. JSON: [{"cell":4,"conf":"..."}]. Android уходит с замолчавшего сервера сам, в том числе
   * когда приложение свёрнуто; iPhone список не использует (status.auto = false), там серверы меняет открытый экран.
   */
  readonly setServers: (json: string) => Promise<void>;
  readonly disconnect: () => Promise<void>;
  /** JSON: {"state":"down|connecting|up|disconnecting|error","handshake":мс с 1970|0,"rx":байты,"tx":байты,"error":"текст","name":"имя туннеля","auto":туннель сам меняет серверы,"cell":номер ячейки} */
  readonly status: () => Promise<string>;
  /** Последние строки журнала туннеля (сообщения AmneziaWG этого приложения) для диагностики. Ключей в журнале нет. */
  readonly log: () => Promise<string>;
  /**
   * «Тестировать VPN»: учёт соединений внутри туннеля (только Android; на iPhone - false).
   * Считаются только заголовки пакетов: байты, пакеты, рукопожатие TCP, задержка по подтверждениям, повторы.
   */
  readonly trackStart: () => Promise<boolean>;
  readonly trackStop: () => Promise<void>;
  /**
   * JSON: {"supported":bool,"on":bool,"started_ms","now_ms","flows":[{"proto":"tcp|udp","local","remote","bytes_out","bytes_in",
   * "pkts_out","pkts_in","first_ms","last_ms","syn_rtt_ms","syn_waiting","syn_retries","rtt_ms":[...],"data_segs","retrans",
   * "fin","rst","uid","package","label"}]}
   */
  readonly trackSnapshot: () => Promise<string>;
  /** Приложения через VPN и напрямую (только Android). JSON: {"other":bool,"apps":[{"pkg","title","way":"vpn|direct"}]} */
  readonly appRoutes: () => Promise<string>;
  /** Сохранить правила. Ответ: applied - включённый VPN переподключился с ними, off - VPN выключен, failed:причина. */
  readonly setAppRoutes: (json: string) => Promise<string>;
  /** Приложения телефона с интернетом. JSON: [{"path":"пакет","name":"название"}] */
  readonly appList: () => Promise<string>;
  /** Значок приложения: PNG в base64. */
  readonly appIcon: (pkg: string) => Promise<string>;
  /** Метка устройства: SHA-256 его номера, 64 знака. Переустановка приложения её не меняет; пусто - система номер не отдала. */
  readonly deviceId: () => Promise<string>;
}

export function getNativeVampnTunnel(): Spec | null {
  try {
    return TurboModuleRegistry.get<Spec>('NativeVampnTunnel') ?? null;
  } catch {
    return null;
  }
}
