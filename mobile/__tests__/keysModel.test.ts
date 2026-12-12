import type {MyKey, SessionUser} from '../src/api';
import {dayLabel, formatTime, groupByDay} from '../src/format';
import {hasOwnKey, isGuest, keyBadge, legacyMine, powerKeys, retiredLabel, shareCodeFrom, usableByOwner} from '../src/keysModel';
import {mustPayFirst} from '../src/purchase';
import {leftLabel} from '../src/ShareKeySheet';
import {tabsFor} from '../src/tabs';

const sub = (state: 'admin' | 'exempt' | 'active' | 'unpaid' | 'pending' | 'suspended') => ({state, paid_until: null, exempt: false});

function user(over: Partial<SessionUser> = {}): SessionUser {
  return {email: 'me@example.com', role: 'user', accounts: [{name: 'amber-fox', role: 'user', subscription: sub('active')}], ...over};
}

const held = {id: 7, status: 'accepted' as const, name: 'calm-otter', owner_email: 'friend@example.com', active: true, created_at: null, accepted_at: null};

function key(over: Partial<MyKey> = {}): MyKey {
  return {name: 'k', active: true, in_pool: true, state: 'active', created_at: '2026-12-10T10:00:00Z', revoked_at: null, revoked_reason: null, share: null, ...over};
}

test('свой ключ есть у оплаченного, «без подписки», старого неоплаченного и суперадмина; нет - у ждущего оплаты и отключённого', () => {
  expect(hasOwnKey(user())).toBe(true);
  expect(hasOwnKey(user({accounts: [{name: 'a', role: 'user', subscription: sub('unpaid')}]}))).toBe(true);
  expect(hasOwnKey(user({accounts: [{name: 'a', role: 'user', subscription: sub('pending')}]}))).toBe(false);
  expect(hasOwnKey(user({accounts: [{name: 'a', role: 'user', subscription: sub('suspended')}]}))).toBe(false);
  expect(hasOwnKey(user({role: 'admin', accounts: []}))).toBe(true);
  expect(hasOwnKey(null)).toBe(false);
});

test('гость: без своего ключа, но с принятым ключом друга; ему не нужен экран оплаты и не видны ключи и люди', () => {
  const guest = user({accounts: [{name: 'p', role: 'user', subscription: sub('pending')}], shared_key: held});
  expect(isGuest(guest)).toBe(true);
  expect(mustPayFirst(guest)).toBe(false);
  expect(mustPayFirst(user({accounts: [{name: 'p', role: 'user', subscription: sub('pending')}]}))).toBe(true);
  expect(isGuest(user({shared_key: held}))).toBe(false); // со своей подпиской - обычный кабинет
  expect(isGuest(user({accounts: [{name: 'p', role: 'user', subscription: sub('pending')}], shared_key: {...held, status: 'offered'}}))).toBe(false);
  expect(tabsFor('user', true).map(t => t.id)).toEqual(['service', 'stats', 'settings']);
  expect(tabsFor('user').map(t => t.id)).toEqual(['service', 'keys', 'stats', 'settings']);
});

test('кнопка VPN: свои ключи без отданных друзьям плюс ключ друга; у гостя - только ключ друга', () => {
  const two = user({accounts: [{name: 'a', role: 'user'}, {name: 'b', role: 'user'}], lent: ['a']});
  expect(powerKeys(two)).toEqual({names: ['b'], foreign: null});
  expect(powerKeys({...two, shared_key: held})).toEqual({names: ['b', 'calm-otter'], foreign: {id: 7, name: 'calm-otter'}});
  const guest = user({accounts: [{name: 'p', role: 'user', subscription: sub('pending')}], shared_key: held});
  expect(powerKeys(guest)).toEqual({names: ['calm-otter'], foreign: {id: 7, name: 'calm-otter'}});
  expect(powerKeys(null)).toEqual({names: [], foreign: null});
});

test('плашки ключей и что можно делать самому', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  expect(keyBadge(key(), now)).toEqual({text: 'работает', tone: 'ok'});
  expect(keyBadge(key({share: {id: 1, status: 'accepted', via: 'email', to_email: 'f@x.ru', created_at: null, accepted_at: null, expires_at: null}}), now).text).toBe('у друга');
  const qr = {id: 1, status: 'offered' as const, via: 'qr' as const, to_email: null, created_at: null, accepted_at: null};
  expect(keyBadge(key({share: {...qr, expires_at: '2026-12-10T12:05:00Z'}}), now).text).toBe('показан QR');
  expect(keyBadge(key({share: {...qr, expires_at: '2026-12-10T11:55:00Z'}}), now).text).toBe('QR устарел');
  expect(keyBadge(key({in_pool: false, active: false, revoked_reason: 'replaced'})).text).toBe('заменён');
  expect(keyBadge(key({state: 'suspended', active: false})).text).toBe('отключён');
  expect(usableByOwner(key())).toBe(true);
  expect(usableByOwner(key({share: {id: 1, status: 'accepted', via: 'qr', to_email: null, created_at: null, accepted_at: null, expires_at: null}}))).toBe(false);
  expect(usableByOwner(key({in_pool: false}))).toBe(false);
  expect(retiredLabel(key({revoked_reason: 'replaced'}))).toBe('заменён новым');
});

test('код передачи из QR или из сообщения', () => {
  expect(shareCodeFrom('vampn://share/AbC_def-1234567890xyz')).toBe('AbC_def-1234567890xyz');
  expect(shareCodeFrom('  AbC_def-1234567890xyz ')).toBe('AbC_def-1234567890xyz');
  expect(shareCodeFrom('vpn://AAAA')).toBeNull();
  expect(shareCodeFrom('https://example.com/x')).toBeNull();
  expect(shareCodeFrom('')).toBeNull();
});

test('старый сервер: ключи из учёток, без лимита', () => {
  const mine = legacyMine(user({accounts: [{name: 'a', role: 'user', subscription: sub('suspended')}, {name: 'b', role: 'user'}]}));
  expect(mine.limit).toBeNull();
  expect(mine.keys.map(k => [k.name, k.active, k.in_pool])).toEqual([
    ['a', false, true],
    ['b', true, true],
  ]);
});

test('даты в списке как в мессенджерах: сегодня, вчера, число месяца, год для прошлых лет', () => {
  const now = new Date(2026, 11, 10, 15, 0).getTime();
  expect(dayLabel(new Date(2026, 11, 10, 9, 30).toISOString(), now)).toBe('сегодня');
  expect(dayLabel(new Date(2026, 11, 9, 23, 59).toISOString(), now)).toBe('вчера');
  expect(dayLabel(new Date(2026, 10, 24, 12).toISOString(), now)).toBe('24 ноября');
  expect(dayLabel(new Date(2025, 0, 1, 12).toISOString(), now)).toBe('1 января 2025');
  const items = [
    {id: 1, at: new Date(2026, 11, 10, 11).toISOString()},
    {id: 2, at: new Date(2026, 11, 10, 9).toISOString()},
    {id: 3, at: new Date(2026, 11, 8, 9).toISOString()},
    {id: 4, at: null},
  ];
  const groups = groupByDay(items, i => i.at, now);
  expect(groups.map(g => [g.label, g.items.map(i => i.id)])).toEqual([
    ['сегодня', [1, 2]],
    ['8 декабря', [3]],
    ['без даты', [4]],
  ]);
  expect(formatTime(new Date(2026, 11, 10, 9, 5).toISOString())).toBe('09:05');
  expect(formatTime(null)).toBe('—');
});

test('сколько живёт QR-код', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  expect(leftLabel('2026-12-10T12:09:41Z', now)).toBe('9:41');
  expect(leftLabel('2026-12-10T11:59:00Z', now)).toBe('0:00');
  expect(leftLabel(null, now)).toBe('0:00');
});

test('имя ключа в приложении: «ячейка-пользователь», пока ячейки нет - имя', () => {
  const {keyTitle} = require('../src/keysModel');
  expect(keyTitle({name: 'ahilespelid', profile: 'vampn1-ahilespelid'})).toBe('vampn1-ahilespelid');
  expect(keyTitle({name: 'amber-fox', profile: null})).toBe('amber-fox');
  expect(keyTitle({name: 'amber-fox'})).toBe('amber-fox');
  expect(keyTitle(null)).toBe('—');
});
