import type {Account, IncomingKey, KeyPlace, MyKey, MyKeys, SessionUser} from './api';
import type {Tone} from './format';

type Trialish = {state?: string; subscription?: {state: string}};

/** Ключ пробной версии: зовётся одинаково у всех, переименовать и передать его нельзя. */
export function isTrial(key: Trialish | null | undefined): boolean {
  return key?.state === 'free' || key?.subscription?.state === 'free';
}

/**
 * Как называть ключ в приложении: своя подпись, если есть; иначе «ячейка-пользователь» (vampn1-anna), как профиль
 * в AmneziaVPN; пока ячейки нет - имя.
 */
export function keyTitle(key: ({name: string | null; profile?: string | null; label?: string | null} & Trialish) | null | undefined): string {
  if (isTrial(key)) {
    return 'Бесплатный';
  }
  return key?.label || key?.profile || key?.name || '—';
}

/** Имя ключа под подписью: профиль или имя (когда подпись - заголовок). */
export function keySubtitle(key: {name: string | null; profile?: string | null; label?: string | null}): string {
  return key.label ? key.profile || key.name || '' : '';
}

/** Принятые от других ключи: их сколько угодно (старый сервер присылает только один - shared_key). */
export function receivedKeys(user: SessionUser | null): IncomingKey[] {
  if (!user) {
    return [];
  }
  if (Array.isArray(user.shared_keys)) {
    return user.shared_keys;
  }
  return user.shared_key ? [user.shared_key] : [];
}

/** Закреплённые - наверху, дальше как пришли с сервера. */
export function pinnedFirst<T extends {pinned?: boolean}>(items: T[]): T[] {
  return items.map((item, i) => ({item, i})).sort((a, b) => Number(!!b.item.pinned) - Number(!!a.item.pinned) || a.i - b.i).map(x => x.item);
}

/** Сколько ключей человек выпускает сам: три (для себя и чтобы делиться); принимать от других - сколько угодно. У суперадмина без ограничения. */
export const KEY_LIMIT = 3;

const asleep = (a: Account) => a.subscription?.state === 'pending' || a.subscription?.state === 'suspended';

/** Есть ли у человека свой работающий ключ (не ждёт оплаты и не отключён за неоплату). */
export function hasOwnKey(user: SessionUser | null): boolean {
  if (!user) {
    return false;
  }
  if (user.role === 'admin') {
    return true;
  }
  return user.accounts.some(a => !asleep(a));
}

/**
 * Пользуется чужим ключом без своего: весь кабинет неактивен, доступны только кнопка VPN,
 * статистика этого ключа и возврат ключа владельцу.
 */
export function isGuest(user: SessionUser | null): boolean {
  return !!user && !hasOwnKey(user) && receivedKeys(user).some(k => k.status === 'accepted');
}

/** Ключом можно включить VPN на этом устройстве: он уже здесь или ещё нигде не стоит (старый сервер места не присылает). */
const fits = (key: KeyPlace) => key.place !== 'other' && key.place !== 'sent';

/** Ключи для большой кнопки VPN: свои рабочие, кроме отданных друзьям, и все принятые от других. Ключ этого устройства - первым. */
export function powerKeys(user: SessionUser | null): {names: string[]; foreign: {id: number; name: string}[]} {
  if (!user) {
    return {names: [], foreign: []};
  }
  const lent = new Set(user.lent ?? []);
  const own = user.accounts
    .filter(a => !asleep(a) && !a.removed && fits(a) && !lent.has(a.name))
    .sort((a, b) => Number(b.place === 'here') - Number(a.place === 'here'))
    .map(a => a.name);
  const foreign = receivedKeys(user)
    .filter(k => k.status === 'accepted' && k.name && fits(k))
    .map(k => ({id: k.id, name: k.name as string}))
    .filter(f => !own.includes(f.name));
  return {names: [...own, ...foreign.map(f => f.name)], foreign};
}

/**
 * Подписка или бесплатные дни есть, а включать на этом устройстве нечем: ключ стоит на другом или его удалили.
 * create - новый ключ можно создать прямо здесь. null - ключ есть, дело в оплате или сервер старый.
 */
export function elsewhere(user: SessionUser | null): {title: string; create: boolean} | null {
  if (!user || user.can_create === undefined || !hasOwnKey(user) || powerKeys(user).names.length) {
    return null;
  }
  const busy = [...user.accounts, ...receivedKeys(user)].some(k => k.place === 'other');
  return {title: busy ? 'Ключ уже на другом устройстве' : 'Ключа пока нет', create: user.can_create};
}

/** Где стоит ключ, словами; нигде или неизвестно - пусто. */
export function placeLabel(key: KeyPlace): string {
  if (key.place === 'here') {
    return 'На этом устройстве';
  }
  return key.place === 'other' ? (key.place_name ? `На «${key.place_name}»` : 'На другом устройстве') : '';
}

export type KeyBadge = {text: string; tone: Tone};

/** Плашка состояния ключа в списке «мои ключи». */
export function keyBadge(key: MyKey, now: number = Date.now()): KeyBadge {
  if (!key.in_pool) {
    return {text: key.revoked_reason === 'replaced' ? 'заменён' : key.revoked_reason === 'deleted' ? 'удалён' : 'отозван', tone: 'muted'};
  }
  if (key.share?.status === 'accepted') {
    return {text: 'передан', tone: 'muted'};
  }
  if (key.share?.status === 'offered') {
    const alive = !!key.share.expires_at && new Date(key.share.expires_at).getTime() > now;
    if (key.share.via === 'qr' || key.share.via === 'file') {
      return {text: alive ? 'ждёт, пока вставят' : 'не вставили вовремя', tone: 'muted'};
    }
    return {text: 'передаётся', tone: 'muted'};
  }
  if (isPaused(key)) {
    return {text: 'отозван вами', tone: 'muted'};
  }
  switch (key.state) {
    case 'pending':
      return {text: 'ждёт оплаты', tone: 'signal'};
    case 'suspended':
      return {text: 'отключён', tone: 'signal'};
    case 'unpaid':
      return {text: 'не оплачен', tone: 'signal'};
    default:
      return {text: 'работает', tone: 'ok'};
  }
}

/** Свой ключ, который человек сам отозвал: не работает, место занято, вернуть может он сам. */
export function isPaused(key: MyKey): boolean {
  return key.in_pool && !key.active && key.revoked_reason === 'revoked_by_owner';
}

/** Можно ли пользоваться ключом самому (показать, на почту, подключить): он мой, работает и не у друга. */
export function usableByOwner(key: MyKey): boolean {
  return key.in_pool && key.active && key.share?.status !== 'accepted';
}

/**
 * Код передачи ключа из того, что дали: QR-код или ссылка (vampn://share/КОД, https://…/share/КОД, https://…/#share/КОД),
 * текст файла .vampn или сам код; null - это не код vampn.
 * Копируют как попало: вместе с именем из переписки, с точкой, дважды подряд, с невидимыми знаками. Ключ находим в любом тексте;
 * ключей несколько - берём последний, он новее.
 */
export function shareCodeFrom(text: string): string | null {
  let value = text.replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '').trim();
  if (value.startsWith('{')) {
    try {
      const file = JSON.parse(value) as {format?: string; code?: unknown};
      value = file.format === 'vampn-key' && typeof file.code === 'string' ? file.code.trim() : '';
    } catch {
      return null;
    }
  }
  // письмо или чат разорвали ключ переносом: код сервера всегда из 24 знаков
  const torn = /[\r\n]/.test(value) && value.replace(/\s+/g, '').match(/^vampn:\/\/share\/([A-Za-z0-9_-]{24})$/i);
  if (torn) {
    return torn[1];
  }
  const links = [...value.matchAll(/(?:vampn:\/\/|https?:\/\/[^/\s]+\/#?)share\/([A-Za-z0-9_-]{16,64}?)(?=vampn:\/\/|https?:\/\/|[^A-Za-z0-9_-]|$)/gi)];
  if (links.length) {
    return links[links.length - 1][1];
  }
  value = value.replace(/^\/+|\/+$/g, '');
  return /^[A-Za-z0-9_-]{16,64}$/.test(value) ? value : null;
}

/**
 * Сервер ещё старый (нет /v1/keys/mine): ключи берутся из учёток пользователя, как раньше,
 * без лимита, передачи и истории.
 */
export function legacyMine(user: SessionUser | null): MyKeys {
  const keys: MyKey[] = (user?.accounts ?? []).map(a => ({
    name: a.name,
    active: a.subscription?.state !== 'pending' && a.subscription?.state !== 'suspended',
    in_pool: true,
    state: a.subscription?.state ?? 'exempt',
    created_at: null,
    revoked_at: null,
    revoked_reason: null,
    share: null,
  }));
  return {limit: null, count: keys.length, keys, incoming: []};
}
