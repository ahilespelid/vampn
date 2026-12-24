import AsyncStorage from '@react-native-async-storage/async-storage';
import type {ApiClient, SessionUser} from './api';
import {powerKeys, receivedKeys} from './keysModel';
import {confList} from './failover';
import {loadKeyCells, pickConfs} from './keyCells';

export type AppRules = Record<string, string>;
export type Routes = {apps: AppRules; networks: string[]};
export function routeKeys(user: SessionUser | null) {
  const {names, foreign} = powerKeys(user);
  const inactive = new Set(
    user?.accounts.filter(a => ['paused', 'suspended', 'pending'].includes(a.subscription?.state ?? '')).map(a => a.name),
  );
  const received = receivedKeys(user);
  for (const f of foreign) {
    if (!received.some(key => key.id === f.id && key.active)) inactive.add(f.name);
  }
  return {names: names.filter(n => !inactive.has(n)), foreign: foreign.filter(f => !inactive.has(f.name))};
}
export const routeScope = (server: string, email: string) => `@vampn/routes/1/${JSON.stringify([server, email])}`;

// Reject host bits instead of quietly widening a user-entered exception.
export function network(input: string): string | null {
  const m = /^((?:\d{1,3}\.){3}\d{1,3})(?:\/([1-9]\d?))?$/.exec(input.trim());
  if (!m) return null;
  const prefix = Number(m[2] ?? 32);
  const parts = m[1].split('.').map(Number);
  if (prefix > 32 || parts.some(p => p > 255) || parts.join('.') !== m[1]) return null;
  const value = parts.reduce((n, octet) => n * 256 + octet, 0);
  return value % 2 ** (32 - prefix) === 0 ? `${m[1]}/${prefix}` : null;
}

export function decodeRoutes(raw: string | null): Routes {
  if (raw === null) return {apps: {}, networks: []};
  const r = JSON.parse(raw);
  if (
    !r?.apps ||
    typeof r.apps !== 'object' ||
    Array.isArray(r.apps) ||
    !Array.isArray(r.networks) ||
    r.networks.some((n: unknown) => typeof n !== 'string' || network(n) !== n) ||
    Object.entries(r.apps).some(
      ([pkg, target]) =>
        !/^[a-zA-Z]\w*(?:\.[a-zA-Z]\w*)+$/.test(pkg) ||
        typeof target !== 'string' ||
        !/^(direct|block|key:[\w.+=-]{1,128})$/.test(target),
    )
  ) {
    throw new Error('Проверьте правила на вкладке «Маршруты».');
  }
  return {apps: r.apps, networks: r.networks};
}

export async function readRoutes(scope: string) {
  return decodeRoutes(await AsyncStorage.getItem(scope));
}

export async function saveRoutes(scope: string, routes: Routes) {
  const raw = JSON.stringify(routes);
  decodeRoutes(raw);
  await AsyncStorage.setItem(scope, raw);
}

export function iosConfig(config: string, networks: string[]) {
  if (!networks.length) return config;
  const peer = /^\[Peer\][ \t]*\r?$/im;
  if (!peer.test(config) || networks.some(n => network(n) !== n)) throw new Error('Не удалось применить исключения VPN.');
  const existing = /^([ \t]*ExcludeIPs[ \t]*=[ \t]*)([^#\r\n]+)/im;
  if (existing.test(config)) {
    return config.replace(
      existing,
      (_, prefix, value: string) => prefix + [...new Set([...value.split(',').map(s => s.trim()), ...networks])].join(', '),
    );
  }
  return config.replace(peer, `[Peer]\nExcludeIPs = ${networks.join(', ')}`);
}

export async function androidConfig(config: string, main: string, rules: AppRules, load: (name: string) => Promise<string>) {
  if (config.trimStart().startsWith('{')) throw new Error('Вместо файла настроек VPN получены неверные данные.');
  const routes: Record<string, number> = {};
  const keys = new Map<string, number>();
  for (const [pkg, target] of Object.entries(rules)) {
    if (target === 'direct') routes[pkg] = 0;
    else if (target === 'block') routes[pkg] = -1;
    else if (target !== `key:${main}`) {
      const name = target.slice(4);
      if (!keys.has(name)) keys.set(name, keys.size + 1);
      routes[pkg] = keys.get(name)!;
    }
  }
  if (!Object.keys(routes).length) return config;
  if (keys.size > 3) throw new Error('Выберите до трёх дополнительных ключей в маршрутах.');
  const extras = await Promise.all([...keys.keys()].map(load));
  if (extras.some(extra => !extra.trim())) throw new Error('Для маршрута нет доступного ключа. Проверьте «Маршруты».');
  return JSON.stringify({config, routes, extras, extraNames: [...keys.keys()]});
}

export async function routedConfig(
  os: string,
  server: string,
  user: SessionUser | null,
  api: ApiClient,
  main: string,
  config: string,
) {
  if (!user) throw new Error('Для подключения войдите в аккаунт.');
  const rules = await readRoutes(routeScope(server, user.email));
  if (os === 'ios') return iosConfig(config, rules.networks);
  const {names, foreign} = routeKeys(user);
  return androidConfig(config, main, rules.apps, async name => {
    if (!names.includes(name)) return '';
    const shared = foreign.find(f => f.name === name);
    const token = shared ? await api.shareConf(shared.id) : await api.keyLink(name);
    const cell = (await loadKeyCells())[name];
    const picked = pickConfs(confList(token), cell);
    return picked.notice ? '' : picked.confs[0]?.conf ?? '';
  });
}
