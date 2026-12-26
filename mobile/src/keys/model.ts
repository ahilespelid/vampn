import {Platform} from 'react-native';

import type {ApiClient, IncomingKey, KeyStats, MyKey} from '../api';
import {dayLabel, formatAgo} from '../format';
import {isPaused, keyTitle, pinnedFirst} from '../keysModel';

/** Ключ работает на одном устройстве, поэтому на экране он и показан устройством. */
export type DeviceKind = 'phone' | 'tablet' | 'laptop' | 'tv' | 'router';

export const KINDS: {id: DeviceKind; label: string}[] = [
  {id: 'phone', label: 'Телефон'},
  {id: 'laptop', label: 'Ноутбук'},
  {id: 'tablet', label: 'Планшет'},
  {id: 'tv', label: 'Телевизор'},
  {id: 'router', label: 'Роутер'},
];

/** Как устройство выглядит: на связи, молчит, отключено, передан, выпускается, свободное место. */
export type DeviceLook = 'on' | 'idle' | 'off' | 'lent' | 'busy' | 'free';

/** Какое устройство: как выбрал человек, иначе по имени и модели; ничего не понятно - телефон. */
export function kindOf(key: {kind?: string | null; label?: string | null; device?: string | null}): DeviceKind {
  if (KINDS.some(k => k.id === key.kind)) {
    return key.kind as DeviceKind;
  }
  const text = `${key.label ?? ''} ${key.device ?? ''}`.toLowerCase();
  if (/ноут|комп|макбук|macbook|laptop|\bпк\b|(^|\s)пк(\s|$)/.test(text)) {
    return 'laptop';
  }
  if (/планшет|ipad|айпад|tablet/.test(text)) {
    return 'tablet';
  }
  if (/телевиз|(^|\s)(тв|tv)(\s|$)|приставк/.test(text)) {
    return 'tv';
  }
  return /роутер|router/.test(text) ? 'router' : 'phone';
}

/** Передача, которую ещё можно принять или уже приняли; просроченный код ни на что не влияет. */
export function liveShare(key: MyKey, now: number = Date.now()): MyKey['share'] {
  const share = key.share;
  return share?.status === 'offered' && share.expires_at && new Date(share.expires_at).getTime() <= now ? null : share;
}

/** Когда был на связи: «5 мин назад», «вчера», «7 ноября». */
export function sinceLabel(iso: string, now: number = Date.now()): string {
  const day = dayLabel(iso, now);
  return day === 'сегодня' ? formatAgo(iso, now) : day;
}

/** Строка под устройством и его вид. */
export function deviceState(key: MyKey, stats: KeyStats | undefined, now: number = Date.now()): {look: DeviceLook; text: string} {
  const share = liveShare(key, now);
  if (share?.status === 'accepted') {
    return {look: 'lent', text: 'Передан'};
  }
  if (isPaused(key)) {
    return {look: 'off', text: 'Отключён'};
  }
  if (key.state === 'pending') {
    return {look: 'off', text: 'Ждёт оплаты'};
  }
  if (!key.active || key.state === 'suspended') {
    return {look: 'off', text: 'Не работает'};
  }
  return seen(stats, now);
}

export function foreignState(key: IncomingKey, stats: KeyStats | undefined, now: number = Date.now()): {look: DeviceLook; text: string} {
  return key.active ? seen(stats, now) : {look: 'off', text: 'Отключён'};
}

function seen(stats: KeyStats | undefined, now: number): {look: DeviceLook; text: string} {
  if (stats?.online) {
    return {look: 'on', text: 'На связи'};
  }
  if (!stats) {
    return {look: 'idle', text: 'Работает'};
  }
  return {look: 'idle', text: stats.last_seen_at ? sinceLabel(stats.last_seen_at, now) : 'Не подключён'};
}

/** Порядок мест не меняется: закреплённый первым, дальше по дате выпуска; новый ключ встаёт на свободное место. */
export function inPlaces(keys: MyKey[]): MyKey[] {
  const at = (k: MyKey) => (k.created_at ? new Date(k.created_at).getTime() : 0);
  return pinnedFirst(keys.filter(k => k.in_pool).map((k, i) => ({k, i})).sort((a, b) => at(a.k) - at(b.k) || a.i - b.i).map(x => x.k));
}

/** Модель этого устройства: «Samsung SM-S911B», «iPhone». */
export function deviceName(): string {
  const c = (Platform as unknown as {constants?: {Brand?: string; Model?: string; interfaceIdiom?: string}}).constants ?? {};
  if (Platform.OS === 'ios') {
    return c.interfaceIdiom === 'pad' ? 'iPad' : 'iPhone';
  }
  const brand = c.Brand ?? '';
  const model = c.Model ?? '';
  const full = model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`;
  const name = full.trim().slice(0, 64);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

const told = new Set<string>();

/** VPN включился этим ключом: сервер запоминает, на каком устройстве он стоит. Один раз за запуск; не вышло - не важно. */
export async function tellDevice(api: ApiClient, name: string): Promise<void> {
  const device = deviceName();
  if (!device || told.has(name)) {
    return;
  }
  told.add(name);
  try {
    await api.keyPrefs(name, {device});
  } catch {
    told.delete(name);
  }
}

export type HistoryItem = {id: string; at: string | null; title: string; note: string; count: number};

/** История одним списком: свежее сверху, одинаковое за один день - одной строкой со счётчиком. */
export function mergeHistory(items: Omit<HistoryItem, 'count'>[]): HistoryItem[] {
  const out: HistoryItem[] = [];
  const time = (i: {at: string | null}) => (i.at ? new Date(i.at).getTime() : 0);
  for (const item of [...items].sort((a, b) => time(b) - time(a))) {
    const same = out.find(o => o.title === item.title && o.note === item.note && !!o.at && !!item.at && dayLabel(o.at) === dayLabel(item.at));
    if (same) {
      same.count += 1;
    } else {
      out.push({...item, count: 1});
    }
  }
  return out;
}

export function titleByName(name: string, keys: {name: string | null; profile?: string | null; label?: string | null}[]): string {
  return keyTitle(keys.find(k => k.name === name) ?? {name});
}
