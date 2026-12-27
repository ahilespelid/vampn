import AsyncStorage from '@react-native-async-storage/async-storage';

import type {KeyConf} from './api';
import {countryName} from './Flag';

/** Сервер ключа без самих настроек: только то, что нужно для выбора страны. */
export type Place = {cell: number; country: string | null; primary: boolean; ip?: string | null};

/** Строка выбора. cells - серверы этой страны, первым тот, что запомним как выбранный. */
export type Choice = {id: string; title: string; country: string | null; cells: number[]};

const STORAGE_KEY = '@vampn/places';

export const UNKNOWN_COUNTRY = 'Другие серверы';

export function placesOf(confs: KeyConf[]): Place[] {
  return confs
    .filter(c => c.cell > 0)
    .map(c => ({cell: c.cell, country: /^[A-Z]{2}$/.test(c.country ?? '') ? c.country! : null, primary: c.primary, ip: c.ip}));
}

/** Название места для человека: страна, а пока её не узнали - пусто. Номера серверов людям ничего не говорят. */
export const placeName = (country: string | null | undefined) => (country ? countryName(country) : '');

/**
 * Страна не пришла (сервер vampn сейчас не смог её узнать), а раньше для этого же сервера была известна - берём прежнюю,
 * чтобы на экране не появлялось то «Нидерланды», то безымянный сервер.
 */
export async function withKnownCountries(name: string, confs: KeyConf[]): Promise<KeyConf[]> {
  const known = await loadPlaces(name);
  return confs.map(c => (c.country || !c.ip ? c : {...c, country: known.find(p => p.cell === c.cell && p.ip === c.ip)?.country ?? null}));
}

/** Страны по алфавиту, в каждой основной сервер первым. Серверы, чью страну ещё не узнали, - одной строкой в конце. */
export function choices(places: Place[]): Choice[] {
  const known = new Map<string, Place[]>();
  const rest: Place[] = [];
  for (const p of places) {
    if (p.country) {
      known.set(p.country, [...(known.get(p.country) ?? []), p]);
    } else {
      rest.push(p);
    }
  }
  const named = [...known].map(([country, list]) => ({
    id: country,
    title: countryName(country),
    country,
    cells: [...list].sort((a, b) => Number(b.primary) - Number(a.primary)).map(p => p.cell),
  }));
  named.sort((a, b) => a.title.localeCompare(b.title, 'ru'));
  rest.sort((a, b) => Number(b.primary) - Number(a.primary) || a.cell - b.cell);
  return rest.length ? [...named, {id: 'other', title: UNKNOWN_COUNTRY, country: null, cells: rest.map(p => p.cell)}] : named;
}

async function all(): Promise<Record<string, Place[]>> {
  try {
    const value = JSON.parse((await AsyncStorage.getItem(STORAGE_KEY)) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

/** Серверы ключа с прошлого раза: строка и список видны сразу, пока грузится свежий. */
export async function loadPlaces(name: string): Promise<Place[]> {
  const list = (await all())[name];
  return Array.isArray(list) ? list.filter(p => Number.isInteger(p?.cell)) : [];
}

export async function savePlaces(name: string, places: Place[]): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({...(await all()), [name]: places}));
}
