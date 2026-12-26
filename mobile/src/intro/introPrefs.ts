import AsyncStorage from '@react-native-async-storage/async-storage';

import type {Epigraph} from '../api';
import type {BatKind} from '../sky/batPrefs';

/** Заставка при запуске (крылан, эпиграф, надпись vampn): включена ли и последний эпиграф с сервера. */
export type IntroPrefs = {enabled: boolean; epigraph: Epigraph | null};

const KEY = '@vampn/intro';
export const defaultIntroPrefs: IntroPrefs = {enabled: true, epigraph: null};

export async function loadIntroPrefs(): Promise<IntroPrefs> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) {
      return {...defaultIntroPrefs};
    }
    const p = JSON.parse(raw) as Partial<IntroPrefs>;
    return {enabled: p.enabled !== false, epigraph: validEpigraph(p.epigraph) ? p.epigraph! : null};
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

export function validEpigraph(e: unknown): e is Epigraph {
  return !!e && typeof e === 'object' && Array.isArray((e as Epigraph).lines) && (e as Epigraph).lines.every(l => typeof l === 'string');
}

/** Тот же ли стих (чтобы не подменять уже показанный). */
export function sameEpigraph(a: Epigraph | null, b: Epigraph | null): boolean {
  return JSON.stringify(a ? [a.title, a.author, a.lines] : null) === JSON.stringify(b ? [b.title, b.author, b.lines] : null);
}

/** HTML заставки с тем персонажем, которого выбрал человек. */
export function introWithBat(html: string, bat: BatKind): string {
  return html.replace("/*BAT*/'she'/*BAT*/", () => `'${bat}'`);
}

/** HTML заставки со стихом внутри (метки EPIGRAPH из resources/night/intro.html). */
export function introWithEpigraph(html: string, epigraph: Epigraph | null): string {
  const json = JSON.stringify(epigraph ? {title: epigraph.title, author: epigraph.author, lines: epigraph.lines} : null)
    .replace(/</g, '\\u003c');
  return html.replace('/*EPIGRAPH*/null/*EPIGRAPH*/', () => json);
}
