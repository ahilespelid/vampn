import type {MyKey, MyKeys, SessionUser} from './api';
import type {Tone} from './format';

/** Как называть ключ в приложении: «ячейка-пользователь» (vampn1-anna), как профиль в AmneziaVPN; пока ячейки нет - имя. */
export function keyTitle(key: {name: string | null; profile?: string | null} | null | undefined): string {
  return key?.profile || key?.name || '—';
}

/** Сколько ключей держит человек: всего три (для себя и чтобы делиться), у суперадмина без ограничения. */
export const KEY_LIMIT = 3;

/** Есть ли у человека свой работающий ключ (не ждёт оплаты и не отключён за неоплату). */
export function hasOwnKey(user: SessionUser | null): boolean {
  if (!user) {
    return false;
  }
  if (user.role === 'admin') {
    return true;
  }
  return user.accounts.some(a => {
    const state = a.subscription?.state;
    return state !== 'pending' && state !== 'suspended';
  });
}

/**
 * Пользуется чужим ключом без своего: весь кабинет неактивен, доступны только кнопка VPN,
 * статистика этого ключа и возврат ключа владельцу.
 */
export function isGuest(user: SessionUser | null): boolean {
  return !!user && !hasOwnKey(user) && user.shared_key?.status === 'accepted';
}

/** Ключи для большой кнопки VPN: свои, кроме отданных друзьям, и чужой ключ, если он у меня. */
export function powerKeys(user: SessionUser | null): {names: string[]; foreign: {id: number; name: string} | null} {
  if (!user) {
    return {names: [], foreign: null};
  }
  const lent = new Set(user.lent ?? []);
  const own = isGuest(user) ? [] : user.accounts.map(a => a.name).filter(name => !lent.has(name));
  const held = user.shared_key;
  const foreign = held && held.status === 'accepted' && held.name ? {id: held.id, name: held.name} : null;
  return {names: foreign ? [...own, foreign.name] : own, foreign};
}

export type KeyBadge = {text: string; tone: Tone};

/** Плашка состояния ключа в списке «мои ключи». */
export function keyBadge(key: MyKey, now: number = Date.now()): KeyBadge {
  if (!key.in_pool) {
    return {text: key.revoked_reason === 'replaced' ? 'заменён' : 'отозван', tone: 'muted'};
  }
  if (key.share?.status === 'accepted') {
    return {text: 'у друга', tone: 'muted'};
  }
  if (key.share?.status === 'offered') {
    const qrAlive = key.share.via === 'qr' && key.share.expires_at && new Date(key.share.expires_at).getTime() > now;
    return {text: key.share.via === 'qr' ? (qrAlive ? 'показан QR' : 'QR устарел') : 'предложен другу', tone: 'muted'};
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

/** Можно ли пользоваться ключом самому (показать, на почту, подключить): он мой, работает и не у друга. */
export function usableByOwner(key: MyKey): boolean {
  return key.in_pool && key.active && key.share?.status !== 'accepted';
}

/** Почему ключ в истории: коды из базы людям не показываем. */
export function retiredLabel(key: MyKey): string {
  switch (key.revoked_reason) {
    case 'replaced':
      return 'заменён новым';
    case 'revoked_in_app':
      return 'отозван администратором';
    case 'removed_from_file':
      return 'убран из списка пользователей';
    default:
      return 'отозван';
  }
}

/** Код из QR-кода передачи ключа (vampn://share/КОД) или сам код; null - это не код vampn. */
export function shareCodeFrom(text: string): string | null {
  let value = text.trim();
  if (value.startsWith('vampn://share/')) {
    value = value.slice('vampn://share/'.length);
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
