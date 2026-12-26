import AsyncStorage from '@react-native-async-storage/async-storage';

import type {KeyConf} from './api';
import {countryName} from './Flag';

/** Сервер ключа без самих настроек: только то, что нужно для выбора страны. */
export type Place = {cell: number; country: string | null; primary: boolean};

/** Строка выбора. cells - серверы этой страны, первым тот, что запомним как выбранный. */
export type Choice = {id: string; title: string; country: string | null; cells: number[]};

const STORAGE_KEY = '@vampn/places';

export function placesOf(confs: KeyConf[]): Place[] {
  return confs
    .filter(c => c.cell > 0)
    .map(c => ({cell: c.cell, country: /^[A-Z]{2}$/.test(c.country ?? '') ? c.country! : null, primary: c.primary}));
}

/** Страны по алфавиту, в каждой основной сервер первым. Страна неизвестна (старый сервер vampn) - «Сервер 2». */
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
  rest.sort((a, b) => a.cell - b.cell);
  return [...named, ...rest.map(p => ({id: String(p.cell), title: `Сервер ${p.cell}`, country: null, cells: [p.cell]}))];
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
