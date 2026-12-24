import {network, iosConfig, androidConfig, decodeRoutes, routeScope, routeKeys} from '../src/routes';
import type {SessionUser} from '../src/api';

test('exclude inactive borrowed and suspended keys from routes', () => {
  const user = {
    role: 'user',
    accounts: [{name: 'alpha'}, {name: 'beta', subscription: {state: 'suspended'}}],
    shared_keys: [
      {id: 1, name: 'gamma', active: false, status: 'accepted'},
      {id: 2, name: 'delta', active: true, status: 'accepted'},
    ],
  } as SessionUser;
  expect(routeKeys(user)).toEqual({names: ['alpha', 'delta'], foreign: [{id: 2, name: 'delta'}]});
});

const conf = '[Interface]\nAddress = 10.1.1.1/32\n[Peer]\nAllowedIPs = 0.0.0.0/0, ::/0';
test('a single phone address never excludes a whole subnet implicitly', () => {
  expect(network(' 192.168.1.8 ')).toBe('192.168.1.8/32');
  expect(network('192.168.1.0/24')).toBe('192.168.1.0/24');
  for (const bad of ['10.0.0.9/24', '0.0.0.0/0', '256.0.0.1', '01.1.1.1', '1.1.1.1\nDNS = x', '1.2.3.4/33']) {
    expect(network(bad)).toBeNull();
  }
});
test('iOS preserves VPN routes and excludes only selected destinations', () => {
  expect(iosConfig(conf, [])).toBe(conf);
  expect(iosConfig(conf, ['10.0.0.0/8'])).toContain('[Peer]\nExcludeIPs = 10.0.0.0/8\nAllowedIPs = 0.0.0.0/0, ::/0');
  expect(() => iosConfig(conf, ['bad'])).toThrow();
  const existing = conf + '\nExcludeIPs = 192.168.0.0/16';
  const merged = iosConfig(existing, ['10.0.0.0/8']);
  expect(merged.match(/ExcludeIPs/g)).toHaveLength(1);
  expect(merged).toContain('192.168.0.0/16, 10.0.0.0/8');
});
test('Android resolves a shared extra key once and preserves the primary, direct and blocked paths', async () => {
  const load = jest.fn(async () => 'extra');
  const rules = {'a.one': 'key:b', 'a.two': 'key:b', 'a.three': 'key:a', 'a.four': 'direct', 'a.five': 'block'};
  const json = await androidConfig(conf, 'a', rules, load);
  expect(JSON.parse(json)).toEqual({
    config: conf,
    extras: ['extra'],
    extraNames: ['b'],
    routes: {'a.one': 1, 'a.two': 1, 'a.four': 0, 'a.five': -1},
  });
  expect(load).toHaveBeenCalledTimes(1);
  expect(await androidConfig(conf, 'a', {}, load)).toBe(conf);
  await expect(androidConfig(conf, 'a', rules, async () => '')).rejects.toThrow();
  await expect(androidConfig('{"config":"arbitrary"}', 'a', {}, load)).rejects.toThrow();
});
test('separate users and servers, reject damaged rules instead of silently bypassing', () => {
  expect(routeScope('one', 'user')).not.toBe(routeScope('two', 'user'));
  expect(routeScope('one', 'user')).not.toBe(routeScope('one', 'other'));
  expect(decodeRoutes(null)).toEqual({apps: {}, networks: []});
  expect(() => decodeRoutes('{"apps":{"foo.bar":"bad"},"networks":[]}')).toThrow();
});
