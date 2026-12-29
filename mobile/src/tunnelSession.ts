import AsyncStorage from '@react-native-async-storage/async-storage';

import {tunnelAvailable, tunnelDisconnect, type TunnelStatus} from './tunnel';

const LAST_KEY = '@vampn/tunnel-key';

/** Запомнить ключ, которым подключились в приложении: его включает большая кнопка на главном экране. */
export async function rememberTunnelKey(name: string): Promise<void> {
  try {
    await AsyncStorage.setItem(LAST_KEY, name);
  } catch {
    // без хранилища кнопка просто возьмёт первый ключ
  }
}

export async function lastTunnelKey(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
}

/** Какой ключ включает большая кнопка: последний, которым подключались в приложении, иначе первый из «моих ключей». */
export function pickTunnelKey(names: string[], last: string | null): string | null {
  if (names.length === 0) {
    return null;
  }
  return last && names.includes(last) ? last : names[0];
}

let newKey: string | null = null;
const newKeyWatchers = new Set<() => void>();

/** На этом устройстве вставили или приняли ключ: дальше большая кнопка включает его, а не прежний. */
export async function switchToNewKey(name: string | null | undefined): Promise<void> {
  if (!name) {
    return;
  }
  newKey = name;
  await rememberTunnelKey(name);
  newKeyWatchers.forEach(tell => tell());
}

/** Новый ключ, на который большая кнопка ещё не перешла. */
export const pendingNewKey = () => newKey;

export function clearNewKey(): void {
  newKey = null;
}

export function onNewKey(tell: () => void): () => void {
  newKeyWatchers.add(tell);
  return () => {
    newKeyWatchers.delete(tell);
  };
}

let connectWanted = false;

/** Человек только что получил ключ и нажал «Подключиться»: главный экран включит VPN сам, один раз. */
export function askConnect(): void {
  connectWanted = true;
}

/** Ждёт ли главный экран включения: приложение открывает его после оплаты. */
export const connectAsked = (): boolean => connectWanted;

export function takeConnect(): boolean {
  const wanted = connectWanted;
  connectWanted = false;
  return wanted;
}

/**
 * Выход из аккаунта (или отзыв сессии сервером): туннель разрывается сразу, чтобы ключ
 * не работал без входа, и забывается ключ большой кнопки.
 */
export async function dropTunnel(): Promise<void> {
  connectWanted = false;
  newKey = null;
  // разрыв запускается первым и не ждёт ни сервера, ни хранилища
  const stop = tunnelAvailable() ? tunnelDisconnect().catch(() => undefined) : Promise.resolve();
  try {
    await AsyncStorage.removeItem(LAST_KEY);
  } catch {
    // нечего забывать
  }
  await stop;
}

/** off - голубая, можно включить; starting - ждём VPN и рукопожатие; on - красная, туннель работает; stopping - отключаем. */
export type PowerPhase = 'off' | 'starting' | 'on' | 'stopping';

export function powerPhase(status: TunnelStatus, busy: '' | 'connect' | 'disconnect', fetching: boolean): PowerPhase {
  if (busy === 'disconnect' || status.state === 'disconnecting') {
    return 'stopping';
  }
  if (status.state === 'up' && status.handshakeAt) {
    return 'on';
  }
  if (fetching || busy === 'connect' || status.state === 'connecting' || status.state === 'up') {
    return 'starting';
  }
  return 'off';
}

/** Подпись состояния в плашке над кнопкой (коротко: рядом стоит плашка статуса сервера). */
export function powerLabel(phase: PowerPhase, stalled: boolean): string {
  if (stalled && phase === 'starting') {
    return 'нет связи с VPN';
  }
  return {off: 'VPN выключен', starting: 'подключаю…', on: 'VPN включён', stopping: 'отключаю…'}[phase];
}
