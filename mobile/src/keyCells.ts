import AsyncStorage from '@react-native-async-storage/async-storage';

import type {KeyConf} from './api';

/**
 * Через какую ячейку идёт ключ на этом устройстве. По умолчанию - «авто»: основная ячейка первой, а если её сервер
 * не отвечает, туннель сам переходит на запасные. Можно выбрать одну ячейку - тогда VPN этим ключом на этом
 * устройстве идёт только через неё. Сервер и другие устройства с тем же ключом при этом не меняются.
 */

/** имя ключа -> номер выбранной ячейки (нет записи - «авто») */
export type KeyCells = Record<string, number>;

const STORAGE_KEY = '@vampn/key-cells';
const NAME_RE = /^[A-Za-z0-9._-]{1,32}$/;

export function normalizeKeyCells(value: unknown): KeyCells {
  const out: KeyCells = {};
  if (value && typeof value === 'object') {
    for (const [name, cell] of Object.entries(value as Record<string, unknown>)) {
      if (NAME_RE.test(name) && typeof cell === 'number' && Number.isInteger(cell) && cell >= 1 && cell <= 999) {
        out[name] = cell;
      }
    }
  }
  return out;
}

export async function loadKeyCells(): Promise<KeyCells> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    return raw ? normalizeKeyCells(JSON.parse(raw)) : {};
  } catch {
    return {};
  }
}

type Listener = (name: string) => void;
const listeners = new Set<Listener>();

/** Выбор ячейки изменился (имя ключа): включённый этим ключом VPN переподключается сам. */
export function onKeyCellChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Запомнить выбор: номер ячейки или null - «авто». */
export async function saveKeyCell(name: string, cell: number | null): Promise<KeyCells> {
  const all = await loadKeyCells();
  if (cell === null) {
    delete all[name];
  } else {
    all[name] = cell;
  }
  const clean = normalizeKeyCells(all);
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
  for (const listener of [...listeners]) {
    listener(name);
  }
  return clean;
}

/** Подпись ячейки для человека: «3 · vampn_3»; сервер без имени (старый vampn) - «ячейка 3». */
export function cellTitle(c: Pick<KeyConf, 'cell' | 'name'>): string {
  return c.name ? `${c.cell} · ${c.name}` : `ячейка ${c.cell}`;
}

export type CellPick = {
  /** что поднимать: выбранная ячейка (за ней другие той же страны, потом остальные) или весь список (основная первой) */
  confs: KeyConf[];
  /** выбранная ячейка, если она есть в списке */
  pinned: KeyConf | null;
  /** выбрана ячейка, которой сейчас нет: подключаемся автоматически и говорим об этом */
  notice: string;
};

/**
 * Что поднять для ключа: выбрана ячейка и она в списке - её, а замолчит - другую в той же стране; молчит вся страна
 * (блокировка, авария) - остальные, чтобы интернет не пропал, и экран говорит, через какую страну идёт работа;
 * выбрана, но её нет (сервер не отвечает или ячейку убрали) - весь список, как «авто», с предупреждением.
 */
export function pickConfs(confs: KeyConf[], cell: number | undefined): CellPick {
  if (!cell) {
    return {confs, pinned: null, notice: ''};
  }
  const hit = confs.find(c => c.cell === cell);
  if (hit) {
    const near = confs.filter(c => c !== hit && !!hit.country && c.country === hit.country);
    const far = confs.filter(c => c !== hit && !near.includes(c));
    return {confs: [hit, ...near, ...far], pinned: hit, notice: ''};
  }
  if (confs.every(c => c.cell === 0)) {
    return {confs, pinned: null, notice: 'Выбрать страну сейчас нельзя, подключаем как обычно.'};
  }
  return {confs, pinned: null, notice: 'Выбранный сервер сейчас не отвечает, подключаем к другому.'};
}
