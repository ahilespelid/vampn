import {getNativeVampnTunnel} from '../specs/NativeVampnTunnel';

export type TunnelState = 'down' | 'connecting' | 'up' | 'disconnecting' | 'error';

export type TunnelStatus = {
  state: TunnelState;
  /** Когда было последнее рукопожатие с сервером (мс с 1970), или null. */
  handshakeAt: number | null;
  /** Принято и передано байт через туннель. */
  rx: number;
  tx: number;
  elapsedMs?: number;
  extraNames?: string[];
  error: string;
  /** Имя поднятого туннеля (ключа), если есть. */
  name: string;
};

export const TUNNEL_DOWN: TunnelStatus = {state: 'down', handshakeAt: null, rx: 0, tx: 0, error: '', name: ''};

const STATES: TunnelState[] = ['down', 'connecting', 'up', 'disconnecting', 'error'];

/** Есть ли в этой сборке встроенный туннель (в Expo Go и в тестах его нет). */
export function tunnelAvailable(): boolean {
  return getNativeVampnTunnel() !== null;
}

function need() {
  const mod = getNativeVampnTunnel();
  if (!mod) {
    throw new Error('Встроенное подключение есть только в собранном приложении (не в Expo Go).');
  }
  return mod;
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Разобрать ответ нативного модуля; мусор превращается в «выключено», а не в падение экрана. */
export function parseTunnelStatus(raw: string): TunnelStatus {
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    const state = STATES.includes(data.state as TunnelState) ? (data.state as TunnelState) : 'down';
    const handshake = num(data.handshake);
    return {
      state,
      handshakeAt: handshake > 0 ? handshake : null,
      rx: num(data.rx),
      tx: num(data.tx),
      ...(state === 'up' && num(data.elapsedMs) ? {elapsedMs: num(data.elapsedMs)} : {}),
      ...(Array.isArray(data.extraNames) ? {extraNames: data.extraNames.filter(n=>typeof n === 'string')} : {}),
      error: typeof data.error === 'string' ? data.error : '',
      name: typeof data.name === 'string' ? data.name : '',
    };
  } catch {
    return TUNNEL_DOWN;
  }
}

export async function tunnelStatus(): Promise<TunnelStatus> {
  const mod = getNativeVampnTunnel();
  if (!mod) {
    return TUNNEL_DOWN;
  }
  return parseTunnelStatus(await mod.status());
}

// A switch, logout or disconnect invalidates in-flight route requests and permission dialogs.
let generation = 0;
export async function tunnelConnect(name: string, conf: string, routes?: () => Promise<string>): Promise<void> {
  const mod = need();
  const attempt = ++generation;
  if (!conf.trim()) {
    throw new Error('У этого ключа нет файла настроек (.conf). Откройте ключ заново.');
  }
  const config = routes ? await routes() : conf;
  if (attempt !== generation) throw new Error('Подключение отменено.');
  const allowed = await mod.prepare();
  if (attempt !== generation) throw new Error('Подключение отменено.');
  if (!allowed) {
    throw new Error('Система не разрешила приложению создавать VPN-подключение.');
  }
  await mod.connect(name, config);
  if (attempt !== generation) throw new Error('Подключение отменено.');
}

export async function tunnelDisconnect(): Promise<void> {
  generation++;
  await need().disconnect();
}

/** Журнал туннеля для диагностики; пустая строка, если модуля нет. */
export async function tunnelLog(): Promise<string> {
  const mod = getNativeVampnTunnel();
  if (!mod) {
    return '';
  }
  return (await mod.log()).trim();
}

/** Сколько ждать первого рукопожатия, прежде чем сказать, что сервер не отвечает. */
export const HANDSHAKE_WAIT_MS = 15000;

/**
 * Предупреждение для поднятого туннеля: VPN в системе включён, но обмена с сервером нет.
 * upSince - когда приложение впервые увидело состояние «подключено» (мс), или null.
 */
export function tunnelWarning(status: TunnelStatus, upSince: number | null, now: number): string {
  if (status.state !== 'up' || upSince === null) {
    return '';
  }
  if (!status.handshakeAt) {
    return now - upSince >= HANDSHAKE_WAIT_MS
      ? 'Сервер не ответил на рукопожатие: VPN в системе включён, но связи с сервером нет, поэтому сайты не открываются. Откройте журнал туннеля ниже и пришлите его.'
      : '';
  }
  if (status.rx === 0 && now - upSince >= HANDSHAKE_WAIT_MS) {
    return 'Рукопожатие было, но от сервера не пришло ни одного байта данных. Откройте журнал туннеля ниже и пришлите его.';
  }
  return '';
}

/** 1234567 -> «1,2 МБ». */
export function formatBytes(value: number): string {
  if (!(value > 0)) {
    return '0 Б';
  }
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  let n = value;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  const text = i === 0 || n >= 100 ? String(Math.round(n)) : n.toFixed(1).replace('.', ',');
  return `${text} ${units[i]}`;
}

/** Сколько времени прошло с рукопожатия: «5 с», «3 мин», «2 ч». */
export function handshakeAge(handshakeAt: number | null, now: number): string {
  if (!handshakeAt) {
    return 'ещё не было';
  }
  const sec = Math.max(0, Math.round((now - handshakeAt) / 1000));
  if (sec < 60) {
    return `${sec} с назад`;
  }
  if (sec < 3600) {
    return `${Math.floor(sec / 60)} мин назад`;
  }
  return `${Math.floor(sec / 3600)} ч назад`;
}
