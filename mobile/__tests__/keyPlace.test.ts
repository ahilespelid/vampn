import {ApiClient, type SessionUser} from '../src/api';
import {elsewhere, placeLabel, powerKeys} from '../src/keysModel';
import {withoutKey} from '../src/purchase';

const free = {state: 'free', paid_until: null, exempt: false} as const;
const user = (accounts: object[], more: object = {}) =>
  ({email: 'a@example.com', role: 'user', accounts: accounts.map((a, i) => ({name: `k${i}`, role: 'user', subscription: free, ...a})), can_create: false, ...more}) as SessionUser;
const lent = (place: string) => ({id: 7, status: 'accepted', name: 'boris', owner_email: 'b@example.com', active: true, created_at: null, accepted_at: null, place});

test('кнопка VPN берёт только ключи этого устройства и свободные, свой здешний - первым', () => {
  expect(powerKeys(user([{place: 'other'}, {place: 'free'}, {place: 'here'}, {place: 'sent'}, {removed: true, place: null}])).names).toEqual(['k2', 'k1']);
  expect(powerKeys(user([{}, {}])).names).toEqual(['k0', 'k1']); // прежний сервер места не присылает
  expect(powerKeys(user([{place: 'other'}], {shared_keys: [lent('free')]})).names).toEqual(['boris']);
  expect(powerKeys(user([{place: 'other'}], {shared_keys: [lent('other')]})).names).toEqual([]);
});

test('ключ на другом устройстве: сказать об этом и предложить новый, если для него есть место', () => {
  expect(elsewhere(user([{place: 'other'}]))).toEqual({title: 'Ключ уже на другом устройстве', create: false});
  expect(elsewhere(user([{removed: true, place: null}], {can_create: true}))).toEqual({title: 'Ключа пока нет', create: true});
  expect(elsewhere(user([{place: 'here'}]))).toBeNull();
  expect(elsewhere(user([{place: 'other'}], {can_create: undefined}))).toBeNull();
  const ended = user([{removed: true, place: null, subscription: {state: 'suspended', paid_until: null, exempt: false, trial_until: '2026-12-01T00:00:00Z'}}]);
  expect(elsewhere(ended)).toBeNull();
  expect(withoutKey(ended)).toMatchObject({title: 'Бесплатные дни закончились', pay: 'k0'});
});

test('где стоит ключ, словами', () => {
  expect([{place: 'here'}, {place: 'other', place_name: 'Galaxy S23'}, {place: 'other'}, {place: 'free'}, {}].map(k => placeLabel(k as never))).toEqual(['На этом устройстве', 'На «Galaxy S23»', 'На другом устройстве', '', '']);
});

test('каждый запрос называет устройство', async () => {
  const fetchImpl = jest.fn(async (_url: string, _init: {headers: Record<string, string>}) => ({ok: true, status: 200, headers: {get: () => null}, text: async () => '{}', json: async () => ({})}));
  await new ApiClient({baseUrl: 'https://example.com', getToken: () => null, device: async () => ({'X-Vampn-Device': 'f'.repeat(64)}), fetchImpl: fetchImpl as never}).health();
  expect(fetchImpl.mock.calls[0][1].headers['X-Vampn-Device']).toBe('f'.repeat(64));
});
