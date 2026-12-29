import type {MyKey, SessionUser} from '../src/api';
import {dayLabel, formatTime, groupByDay} from '../src/format';
import {hasOwnKey, isGuest, keyBadge, keySubtitle, keyTitle, legacyMine, pinnedFirst, powerKeys, receivedKeys, retiredLabel, shareCodeFrom, usableByOwner} from '../src/keysModel';
import {withoutKey} from '../src/purchase';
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
  expect(withoutKey(guest)).toBeNull();
  expect(withoutKey(user({accounts: [{name: 'p', role: 'user', subscription: sub('pending')}]}))).toMatchObject({title: 'Ключа пока нет'});
  expect(powerKeys(user({accounts: [{name: 'p', role: 'user', subscription: sub('pending')}, {name: 's', role: 'user', subscription: sub('suspended')}]})).names).toEqual([]);
  expect(isGuest(user({shared_key: held}))).toBe(false); // со своей подпиской - обычный кабинет
  expect(isGuest(user({accounts: [{name: 'p', role: 'user', subscription: sub('pending')}], shared_key: {...held, status: 'offered'}}))).toBe(false);
  expect(tabsFor('user', true).map(t => t.id)).toEqual(['service', 'settings']);
  expect(tabsFor('user').map(t => t.id)).toEqual(['service', 'keys', 'settings']);
});

test('кнопка VPN: свои ключи без отданных друзьям плюс ключи друзей; у гостя - только ключи друзей', () => {
  const two = user({accounts: [{name: 'a', role: 'user'}, {name: 'b', role: 'user'}], lent: ['a']});
  expect(powerKeys(two)).toEqual({names: ['b'], foreign: []});
  // старый сервер: один ключ друга (shared_key)
  expect(powerKeys({...two, shared_key: held})).toEqual({names: ['b', 'calm-otter'], foreign: [{id: 7, name: 'calm-otter'}]});
  const guest = user({accounts: [{name: 'p', role: 'user', subscription: sub('pending')}], shared_key: held});
  expect(powerKeys(guest)).toEqual({names: ['calm-otter'], foreign: [{id: 7, name: 'calm-otter'}]});
  expect(powerKeys(null)).toEqual({names: [], foreign: []});
  // новый сервер: принятых ключей сколько угодно (shared_keys), предложенные - не в кнопке
  const second = {...held, id: 8, name: 'brave-fox'};
  const offered = {...held, id: 9, name: 'shy-cat', status: 'offered' as const};
  expect(powerKeys({...two, shared_key: held, shared_keys: [held, second, offered]})).toEqual({
    names: ['b', 'calm-otter', 'brave-fox'],
    foreign: [
      {id: 7, name: 'calm-otter'},
      {id: 8, name: 'brave-fox'},
    ],
  });
  expect(receivedKeys({...two, shared_keys: []})).toEqual([]);
  expect(isGuest(user({accounts: [{name: 'p', role: 'user', subscription: sub('pending')}], shared_keys: [second]}))).toBe(true);
});

test('подпись и закрепление: заголовок, подзаголовок, закреплённые первыми', () => {
  expect(keyTitle({name: 'anna2', profile: 'vampn2-anna2', label: 'Ноутбук'})).toBe('Ноутбук');
  expect(keySubtitle({name: 'anna2', profile: 'vampn2-anna2', label: 'Ноутбук'})).toBe('vampn2-anna2');
  expect(keyTitle({name: 'anna2', profile: 'vampn2-anna2'})).toBe('vampn2-anna2');
  expect(keySubtitle({name: 'anna2', profile: null})).toBe('');
  expect(pinnedFirst([{n: 1}, {n: 2, pinned: true}, {n: 3}, {n: 4, pinned: true}]).map(x => x.n)).toEqual([2, 4, 1, 3]);
});

test('плашки ключей и что можно делать самому', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  expect(keyBadge(key(), now)).toEqual({text: 'работает', tone: 'ok'});
  expect(keyBadge(key({share: {id: 1, status: 'accepted', via: 'email', to_email: 'f@x.ru', created_at: null, accepted_at: null, expires_at: null}}), now).text).toBe('передан');
  const qr = {id: 1, status: 'offered' as const, via: 'qr' as const, to_email: null, created_at: null, accepted_at: null};
  expect(keyBadge(key({share: {...qr, expires_at: '2026-12-10T12:05:00Z'}}), now).text).toBe('ждёт, пока вставят');
  expect(keyBadge(key({share: {...qr, expires_at: '2026-12-10T11:55:00Z'}}), now).text).toBe('не вставили вовремя');
  expect(keyBadge(key({in_pool: false, active: false, revoked_reason: 'replaced'})).text).toBe('заменён');
  expect(keyBadge(key({state: 'suspended', active: false})).text).toBe('отключён');
  expect(usableByOwner(key())).toBe(true);
  expect(usableByOwner(key({share: {id: 1, status: 'accepted', via: 'qr', to_email: null, created_at: null, accepted_at: null, expires_at: null}}))).toBe(false);
  expect(usableByOwner(key({in_pool: false}))).toBe(false);
  expect(retiredLabel(key({revoked_reason: 'replaced'}))).toBe('заменён новым');
  expect(retiredLabel(key({revoked_reason: 'deleted'}))).toBe('удалён');
  expect(keyBadge(key({in_pool: false, active: false, revoked_reason: 'deleted'})).text).toBe('удалён');
  const file = {id: 1, status: 'offered' as const, via: 'file' as const, to_email: null, created_at: null, accepted_at: null};
  expect(keyBadge(key({share: {...file, expires_at: '2026-12-15T12:00:00Z'}}), now).text).toBe('ждёт, пока вставят');
  expect(keyBadge(key({share: {...file, expires_at: '2026-12-01T12:00:00Z'}}), now).text).toBe('не вставили вовремя');
});

test('код передачи из ссылки и из файла .vampn', () => {
  expect(shareCodeFrom('https://vamp.new.litewms.ru/share/AbC_def-1234567890xyz')).toBe('AbC_def-1234567890xyz');
  expect(shareCodeFrom('https://vamp.new.litewms.ru/#share/AbC_def-1234567890xyz')).toBe('AbC_def-1234567890xyz');
  const file = JSON.stringify({format: 'vampn-key', version: 1, name: 'anna', code: 'vampn://share/AbC_def-1234567890xyz'});
  expect(shareCodeFrom(file)).toBe('AbC_def-1234567890xyz');
  expect(shareCodeFrom('{"format":"other","code":"vampn://share/AbC_def-1234567890xyz"}')).toBeNull();
  expect(shareCodeFrom('{не json')).toBeNull();
  expect(shareCodeFrom('https://evil.example/other/AbC_def-1234567890xyz')).toBeNull();
});

test('код передачи из QR или из сообщения', () => {
  expect(shareCodeFrom('vampn://share/AbC_def-1234567890xyz')).toBe('AbC_def-1234567890xyz');
  expect(shareCodeFrom('  AbC_def-1234567890xyz ')).toBe('AbC_def-1234567890xyz');
  expect(shareCodeFrom('vpn://AAAA')).toBeNull();
  expect(shareCodeFrom('https://example.com/x')).toBeNull();
  expect(shareCodeFrom('')).toBeNull();
});

test('ключ находится, как бы его ни скопировали', () => {
  const code = 'AbC_def-1234567890xyz123';
  const link = `vampn://share/${code}`;
  for (const text of [link, `[26.12.2026 23:10] Имя: ${link}`, `${link}.`, `«${link}»`, `\u200b${link}\ufeff`, `V${link.slice(1)}`, `v${link}`,
    link + link, `${link} спасибо`, `${link}\nok`, `${link.slice(0, 20)}\n${link.slice(20)}`, `${link.slice(0, 32)}\r\n${link.slice(32)}`,
    `vampn://share/oldoldoldoldoldoldold123\n${link}`]) {
    expect([text, shareCodeFrom(text)]).toEqual([text, code]);
  }
  expect(shareCodeFrom(link.slice(0, 24))).toBeNull();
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

test('имя ключа в приложении: «ячейка-пользователь», пока ячейки нет - имя', () => {
  expect(keyTitle({name: 'ahilespelid', profile: 'vampn1-ahilespelid'})).toBe('vampn1-ahilespelid');
  expect(keyTitle({name: 'amber-fox', profile: null})).toBe('amber-fox');
  expect(keyTitle({name: 'amber-fox'})).toBe('amber-fox');
  expect(keyTitle(null)).toBe('—');
});
