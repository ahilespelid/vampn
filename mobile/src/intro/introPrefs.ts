import AsyncStorage from '@react-native-async-storage/async-storage';
import {Platform} from 'react-native';

import type {Epigraph} from '../api';

/** Заставка при запуске (крылан, эпиграф, надпись vampn): включена ли и последний эпиграф с сервера. */
export type IntroPrefs = {enabled: boolean; epigraph: Epigraph | null};

const KEY = '@vampn/intro';
export const defaultIntroPrefs: IntroPrefs = {enabled: Platform.OS !== 'android', epigraph: null};

function parsePrefs(raw: string | null): IntroPrefs {
  const p = raw ? JSON.parse(raw) as Partial<IntroPrefs> : {};
  return {enabled: Platform.OS !== 'android' && p.enabled !== false, epigraph: validEpigraph(p.epigraph) ? p.epigraph! : null};
}

export async function loadIntroPrefs(): Promise<IntroPrefs> {
  try {
    return parsePrefs(await AsyncStorage.getItem(KEY));
  } catch {
    return {...defaultIntroPrefs};
  }
}

export async function saveIntroPrefs(p: IntroPrefs): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // без хранилища заставка просто покажется с прежними настройками
  }
}

/** Reserve the first automatic showing before starting WebView, even offline or if skipped. */
export async function startupIntro() {
  if (Platform.OS !== 'android') {
    const prefs = await loadIntroPrefs();
    return {prefs, show: prefs.enabled};
  }
  try {
    const existing = await AsyncStorage.getItem(KEY);
    const prefs = parsePrefs(existing);
    if (existing !== null) return {prefs, show: false};
    // Older installations can have a saved session but no cached epigraph.
    const newInstall = (await AsyncStorage.getItem('@vampn/app')) === null;
    await AsyncStorage.setItem(KEY, JSON.stringify(prefs));
    return {prefs, show: newInstall};
  } catch {
    return {prefs: {...defaultIntroPrefs}, show: false};
  }
}

export function validEpigraph(e: unknown): e is Epigraph {
  return !!e && typeof e === 'object' && Array.isArray((e as Epigraph).lines) && (e as Epigraph).lines.every(l => typeof l === 'string');
}

/** Тот же ли стих (чтобы не подменять уже показанный). */
export function sameEpigraph(a: Epigraph | null, b: Epigraph | null): boolean {
  return JSON.stringify(a ? [a.title, a.author, a.lines] : null) === JSON.stringify(b ? [b.title, b.author, b.lines] : null);
}

/** HTML заставки со стихом внутри (метки EPIGRAPH из resources/night/intro.html). */
export function introWithEpigraph(html: string, epigraph: Epigraph | null): string {
  const json = JSON.stringify(epigraph ? {title: epigraph.title, author: epigraph.author, lines: epigraph.lines} : null)
    .replace(/</g, '\\u003c');
  return html.replace('/*EPIGRAPH*/null/*EPIGRAPH*/', () => json);
}
