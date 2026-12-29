import AsyncStorage from '@react-native-async-storage/async-storage';
import {Platform} from 'react-native';
import type * as KeychainTypes from 'react-native-keychain';

import {ApiError, type KeyToken} from './api';

/**
 * Последние настройки серверов каждого ключа. Наш сервер недоступен или долго отвечает - VPN включается по ним:
 * серверы VPN от него не зависят. На телефоне хранятся в Keystore/keychain (в них закрытый ключ туннеля), на компьютере -
 * в профиле программы, где и так лежат её настройки. При выходе из аккаунта стираются.
 */
const SERVICE = 'vampn-key-confs';
const STORE = 'vampn.keyConfs';
/** Сколько ждать свежие настройки, прежде чем включаться по запомненным. */
export const FRESH_WAIT_MS = 4000;

type Saved = Record<string, KeyToken>;
type Keychain = typeof KeychainTypes;

function keychain(): Keychain | null {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') {
    return null;   // на компьютере keychain - это вход в программу, его не трогаем
  }
  try {
    return require('react-native-keychain') as Keychain;
  } catch {
    return null;
  }
}

async function readAll(): Promise<Saved> {
  try {
    const kc = keychain();
    const raw = kc ? ((await kc.getGenericPassword({service: SERVICE})) || null)?.password : await AsyncStorage.getItem(STORE);
    const data = raw ? (JSON.parse(raw) as unknown) : null;
    return data && typeof data === 'object' ? (data as Saved) : {};
  } catch {
    return {};
  }
}

async function writeAll(all: Saved): Promise<void> {
  const raw = JSON.stringify(all);
  const kc = keychain();
  if (kc) {
    await kc.setGenericPassword('confs', raw, {service: SERVICE, accessible: kc.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY});
  } else {
    await AsyncStorage.setItem(STORE, raw);
  }
}

export async function rememberToken(name: string, token: KeyToken): Promise<void> {
  try {
    const all = await readAll();
    all[name] = token;
    await writeAll(all);
  } catch {
    // не запомнили - в следующий раз просто подождём сервер
  }
}

export async function rememberedToken(name: string): Promise<KeyToken | null> {
  return (await readAll())[name] ?? null;
}

export async function forgetTokens(): Promise<void> {
  try {
    const kc = keychain();
    if (kc) {
      await kc.resetGenericPassword({service: SERVICE});
    } else {
      await AsyncStorage.removeItem(STORE);
    }
  } catch {
    // нечего стирать
  }
}

/** Сервер не ответил или сломался (а не сказал «нет»): можно включаться по запомненному. */
export function unreachable(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 0 || error.status >= 500);
}

/**
 * Настройки ключа: свежие с сервера, а если он молчит дольше FRESH_WAIT_MS или недоступен - запомненные.
 * Свежие, пришедшие позже, всё равно запоминаются на следующий раз.
 */
export async function tokenFor(name: string, fetch: () => Promise<KeyToken>): Promise<KeyToken> {
  const fresh = fetch().then(token => {
    rememberToken(name, token).catch(() => undefined);
    return token;
  });
  const saved = await rememberedToken(name);
  if (!saved) {
    return fresh;
  }
  const fallback = fresh.catch(error => {
    if (unreachable(error)) {
      return saved;
    }
    throw error;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<KeyToken>(resolve => {
    timer = setTimeout(() => resolve(saved), FRESH_WAIT_MS);
  });
  try {
    return await Promise.race([fallback, late]);
  } finally {
    clearTimeout(timer);
  }
}
