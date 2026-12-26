import AsyncStorage from '@react-native-async-storage/async-storage';
import {Platform} from 'react-native';
import {getNativeVampnUpdate} from '../specs/NativeVampnUpdate';

const key = 'diagnostics.v1';
const labels = {
  start: 'Запуск',
  fatal: 'Критическая ошибка JS',
  exception: 'Исключение JS',
  requestCode: 'Ошибка запроса кода',
  login: 'Ошибка входа',
  config: 'VPN: ошибка получения настроек',
  connect: 'VPN: подключение',
  change: 'VPN: смена ключа',
  connected: 'VPN: подключён',
  connectError: 'VPN: ошибка подключения',
  disconnect: 'VPN: отключение',
  disconnected: 'VPN: отключён',
  disconnectError: 'VPN: ошибка отключения',
  statusError: 'VPN: ошибка состояния',
  check: 'Проверка обновлений',
  checkError: 'Ошибка проверки обновлений',
  download: 'Загрузка обновления',
  downloadError: 'Ошибка загрузки или проверки APK',
  ready: 'APK проверен',
  install: 'Начало установки',
  permission: 'Нет разрешения на установку',
  installError: 'Ошибка запуска установки',
};
type Event = keyof typeof labels;
type Entry = {time: number; event: Event; kind?: string};
const kinds = ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'AbortError',
  'NO_ACTIVITY', 'TUNNEL_ERROR', 'UPDATE_ERROR', 'ROUTES'];

function safeKind(value: unknown) {
  if (typeof value === 'string' && (kinds.includes(value) || /^HTTP [1-5]\d\d$/.test(value))) return value;
  return undefined;
}

function errorKind(error: unknown) {
  if (!(error instanceof Error)) return undefined;
  const {status, code} = error as Error & {status?: number; code?: string};
  if (error.name === 'ApiError' && typeof status === 'number') return safeKind(`HTTP ${status}`);
  return safeKind(code) ?? safeKind(error.name);
}

// Rebuild each row even when reading storage. Never serialize exception objects or messages.
async function history(): Promise<Entry[]> {
  const raw = await AsyncStorage.getItem(key);
  let rows;
  try {
    rows = JSON.parse(raw ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  return rows.slice(-100).flatMap(row => {
    if (!Number.isSafeInteger(row?.time) || row.time < 0 || row.time > 8640000000000000 ||
        typeof row.event !== 'string' || !Object.prototype.hasOwnProperty.call(labels, row.event)) return [];
    return [{time: row.time, event: row.event, kind: safeKind(row.kind)}];
  });
}

let pending = Promise.resolve();
export function record(event: Event, error?: unknown) {
  const kind = errorKind(error);
  const entry = {time: Date.now(), event, kind};
  pending = pending.then(async () => {
    const rows = await history();
    await AsyncStorage.setItem(key, JSON.stringify([...rows.slice(-99), entry]));
  }).catch(() => {});
}

export async function report() {
  await pending;
  const native = getNativeVampnUpdate();
  const device = await native?.diagnostics?.(false).catch(() => undefined);
  const events = (await history()).reverse().map(({time, event, kind}) =>
    `${new Date(time).toISOString()} ${labels[event]}${kind ? ` (${kind})` : ''}`);
  return ['vampn · Диагностика (UTC)', `${Platform.OS} ${Platform.Version}`, device, ...events].filter(Boolean).join('\n');
}

export function clearJournal() {
  const task = pending.then(async () => {
    await getNativeVampnUpdate()?.diagnostics?.(true);
    await AsyncStorage.removeItem(key);
  });
  pending = task.catch(() => {});
  return task;
}
