/**
 * @format
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import React from 'react';
import {Alert, Text} from 'react-native';
import ReactTestRenderer, {act} from 'react-test-renderer';

import App from '../App';

// Встроенный туннель: по умолчанию его нет (как в Expo Go), отдельные тесты подставляют модуль.
let mockTunnelModule: Record<string, jest.Mock> | null = null;
jest.mock('../specs/NativeVampnTunnel', () => ({
  getNativeVampnTunnel: () => mockTunnelModule,
}));

type Route = {status?: number; body: unknown};

/** Подмена XMLHttpRequest для потока уведомлений: тест сам «присылает» кадры. */
class StreamXhr {
  url = '';
  headers: Record<string, string> = {};
  status = 0;
  readyState = 0;
  responseText = '';
  timeout = -1;
  aborted = false;
  onreadystatechange: (() => void) | null = null;
  onprogress: (() => void) | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  onabort: (() => void) | null = null;

  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send() {}
  abort() {
    this.aborted = true;
  }
  push(chunk: string) {
    this.status = 200;
    this.readyState = 3;
    this.responseText += chunk;
    this.onreadystatechange?.();
    this.onprogress?.();
  }
}

let streams: StreamXhr[] = [];

const TODAY = new Date().toISOString().slice(0, 10);
const MB = 1048576;
const statsKey = {
  name: 'griga',
  role: 'user',
  active: true,
  added_at: '2026-01-01T00:00:00Z',
  removed_at: null,
  removed_reason: null,
  tracked_since: '2026-11-20T00:00:00Z',
  first_seen_at: '2026-11-20T08:00:00Z',
  last_seen_at: '2026-11-26T09:58:00Z',
  online: false,
  connections: 7,
  up_total: 5 * MB,
  down_total: 1024 * MB,
  up_24h: MB,
  down_24h: 12 * MB,
  up_7d: 2 * MB,
  down_7d: 40 * MB,
  up_30d: 5 * MB,
  down_30d: 1024 * MB,
  last_client_ip: '198.51.100.50',
  last_server: 'основной',
  last_server_ip: '203.0.113.77',
};
const statsKeys = {
  generated_at: '2026-11-26T10:00:00Z',
  keys: [statsKey],
  totals: {keys: 1, online: 0, connections: 7, up_total: 5 * MB, down_total: 1024 * MB, up_24h: MB, down_24h: 12 * MB, up_7d: 2 * MB, down_7d: 40 * MB, up_30d: 5 * MB, down_30d: 1024 * MB},
};
const statsDetail = {
  ...statsKey,
  days: [{day: TODAY, up: MB, down: 2 * MB}],
  client_ips: [
    {ip: '198.51.100.50', connects: 2, last_at: '2026-11-26T09:58:00Z'},
    {ip: '203.0.113.5', connects: 5, last_at: '2026-11-25T10:00:00Z'},
  ],
  events: [
    {at: '2026-11-26T09:50:00Z', kind: 'client_ip', key: 'griga', old: '203.0.113.5', new: '198.51.100.50', server: 'основной', server_ip: '203.0.113.77'},
    {at: '2026-11-25T08:00:00Z', kind: 'server_ip', key: null, old: '198.51.100.7', new: '203.0.113.77', server: 'основной', server_ip: '203.0.113.77'},
  ],
  issued: [{at: '2026-01-02T00:00:00Z', reason: 'created'}],
};

function mockServer(role: 'admin' | 'user', extra: Record<string, Route | ((body: unknown) => Route)> = {}) {
  streams = [];
  (globalThis as unknown as {XMLHttpRequest: unknown}).XMLHttpRequest = function () {
    const xhr = new StreamXhr();
    streams.push(xhr);
    return xhr;
  };
  const log: {path: string; method: string; auth?: string; body?: string}[] = [];
  const accounts = [{name: role === 'admin' ? 'ahilespelid' : 'griga', role}];
  const routes: Record<string, Route> = {
    'POST /v1/auth/request': {body: {ok: true}},
    'POST /v1/auth/verify': {
      body: {token: 'tok-1', expires_at: '2099-01-01T00:00:00Z', user: {email: 'me@example.com', role, accounts}},
    },
    'GET /v1/me': {body: {email: 'me@example.com', role, accounts}},
    'GET /v1/status': {body: {text: 'watcher: ok'}},
    'POST /v1/control/emergency': {body: {text: 'off'}},
    'GET /v1/notifications': {body: {notifications: []}},
    'GET /v1/admin/users': {body: {users: []}},
    'GET /v1/admin/cells': {body: {cells: [{cell: 1, name: 'vampn', ip: '203.0.113.7', users: 18, limit: 1000, handshake: '40s', state: 'активна', bots: true}]}},
    'GET /v1/admin/spawn': {body: {state: 'none', detail: '', log: []}},
    'GET /v1/stats': {body: {metric: 'users_online', points: []}},
    'GET /v1/stats/keys': {body: statsKeys},
    'GET /v1/stats/keys/griga': {body: statsDetail},
    'GET /v1/keys': {body: {keys: []}},
    'GET /v1/keys/mine': {
      body: {
        limit: role === 'admin' ? null : 3,
        count: accounts.length,
        keys: accounts.map(a => ({
          name: a.name,
          active: true,
          in_pool: true,
          state: role === 'admin' ? 'admin' : 'exempt',
          created_at: '2026-12-10T10:00:00Z',
          revoked_at: null,
          revoked_reason: null,
          share: null,
        })),
        incoming: [],
      },
    },
  };
  (globalThis as {fetch: typeof fetch}).fetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const path = String(url).replace('https://vamp.new.litewms.ru', '');
    const method = init.method ?? 'GET';
    const headers = (init.headers ?? {}) as Record<string, string>;
    log.push({path, method, auth: headers.Authorization, body: init.body ? String(init.body) : undefined});
    const key = `${method} ${path.split('?')[0]}`;
    // вход один для всех: адреса buy/* отвечают то же, что задано для auth/*, если тест не задал своё
    const same = key.replace('/v1/buy/', '/v1/auth/').replace('/v1/auth/login', '/v1/auth/verify');
    const custom = extra[key] ?? extra[same];
    const route =
      (typeof custom === 'function' ? custom(init.body ? JSON.parse(String(init.body)) : undefined) : custom) ??
      routes[same] ?? {status: 404, body: {error: 'not_found', message: 'нет'}};
    const status = route.status ?? 200;
    return {
      ok: status < 300,
      status,
      text: async () => JSON.stringify(route.body),
      headers: {get: () => null},
    };
  }) as unknown as typeof fetch;
  return log;
}

const flush = () =>
  act(async () => {
    await new Promise<void>(resolve => {
      setImmediate(() => resolve());
    });
  });

function byTestId(renderer: ReactTestRenderer.ReactTestRenderer, id: string, prop: string) {
  const nodes = renderer.root.findAll(node => node.props.testID === id && typeof node.props[prop] === 'function');
  if (nodes.length === 0) {
    throw new Error(`нет элемента ${id}`);
  }
  return nodes[0];
}

/** Значение свойства у элемента (первого, у кого оно задано): подпись, недоступность кнопки и т.п. */
function propOf(renderer: ReactTestRenderer.ReactTestRenderer, id: string, prop: string): unknown {
  const nodes = renderer.root.findAll(node => node.props.testID === id && prop in node.props);
  if (nodes.length === 0) {
    throw new Error(`нет элемента ${id}`);
  }
  return nodes[0].props[prop];
}

type Json = ReactTestRenderer.ReactTestRendererJSON | ReactTestRenderer.ReactTestRendererJSON[] | null;

/** Весь видимый текст дерева (обход только по children: в props бывают циклические ссылки). */
function textOf(json: Json): string {
  if (json === null) {
    return '';
  }
  if (Array.isArray(json)) {
    return json.map(item => textOf(item)).join(' ');
  }
  return (json.children ?? [])
    .map(child => (typeof child === 'string' ? child : textOf(child)))
    .join(' ');
}

const hasTestId =(renderer: ReactTestRenderer.ReactTestRenderer, id: string) =>
  renderer.root.findAll(node => node.props.testID === id).length > 0;

const press = (renderer: ReactTestRenderer.ReactTestRenderer, id: string) =>
  act(async () => {
    byTestId(renderer, id, 'onPress').props.onPress();
  });

const typeInto = (renderer: ReactTestRenderer.ReactTestRenderer, id: string, text: string) =>
  act(async () => {
    byTestId(renderer, id, 'onChangeText').props.onChangeText(text);
  });

const PASSWORD = 'крылан-2026';

/** Почта и пароль на открытом шаге и главная кнопка. */
async function fillLogin(renderer: ReactTestRenderer.ReactTestRenderer, email = 'me@example.com') {
  await typeInto(renderer, 'login-email', email);
  await typeInto(renderer, 'login-password', PASSWORD);
  await press(renderer, 'login-send');
  await flush();
}

async function typeCode(renderer: ReactTestRenderer.ReactTestRenderer) {
  await typeInto(renderer, 'login-code', '4821'); // четвёртая цифра сразу проверяет код
  await flush();
  await flush();
}

async function signIn(renderer: ReactTestRenderer.ReactTestRenderer) {
  await press(renderer, 'login-have');
  await fillLogin(renderer);
  await flush();
}

/** Раздел «Сервер» (только суперадмин). */
async function openServer(renderer: ReactTestRenderer.ReactTestRenderer) {
  await press(renderer, 'tab-server');
  await flush();
}

/** Экран внутри «Настроек»: help, stats, advanced. */
async function openInside(renderer: ReactTestRenderer.ReactTestRenderer, sub: string) {
  await press(renderer, 'tab-settings');
  await press(renderer, `open-${sub}`);
  await flush();
}

const idleTunnel = () => ({
  prepare: jest.fn(async () => true),
  connect: jest.fn(async () => undefined),
  disconnect: jest.fn(async () => undefined),
  status: jest.fn(async () => JSON.stringify({state: 'down', handshake: 0, rx: 0, tx: 0, error: '', name: ''})),
  log: jest.fn(async () => ''),
});

async function mount() {
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });
  await flush();
  return renderer!;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.requireMock('react-native-keychain').__reset();
});

test('без сессии показывается вход по почте', async () => {
  mockServer('user');
  const renderer = await mount();
  const tree = textOf(renderer.toJSON());
  expect(tree).toContain('Регистрация');
  expect(tree).toContain('Вход');
  expect(hasTestId(renderer, 'sky')).toBe(true); // живой шар лежит под экраном
  // настройки сервера новичку не видны, адрес открывается долгим нажатием на приветствие
  expect(hasTestId(renderer, 'login-server')).toBe(false);
  await act(async () => {
    byTestId(renderer, 'login-hello', 'onLongPress').props.onLongPress();
  });
  expect(propOf(renderer, 'api-url', 'value')).toBe('https://vamp.new.litewms.ru');
  // журнал для поддержки доступен и до входа
  expect(hasTestId(renderer, 'diagnostics')).toBe(true);
  // перешёл на свой сервер: кнопка появилась, чтобы можно было вернуться
  await act(async () => {
    byTestId(renderer, 'api-url', 'onChangeText').props.onChangeText('https://own.example.com');
  });
  await act(async () => {
    byTestId(renderer, 'api-url-save', 'onPress').props.onPress();
  });
  await flush();
  expect(hasTestId(renderer, 'login-server')).toBe(true);
  expect(hasTestId(renderer, 'tab-service')).toBe(false);
  await act(async () => renderer.unmount());
});

test('регистрация и вход разделены, системная «назад» возвращает к выбору', async () => {
  const listen = jest.spyOn(require('react-native').BackHandler, 'addEventListener');
  mockServer('user');
  const renderer = await mount();
  await act(async () => {
    byTestId(renderer, 'login-new', 'onPress').props.onPress();
  });
  await press(renderer, 'login-who-next');
  expect(hasTestId(renderer, 'step-path')).toBe(true);
  // с почты - к выбору персонажа, с него - на первый экран
  for (const seen of ['login-who-next', 'login-new']) {
    await act(async () => {
      [...listen.mock.calls].reverse().some(call => (call[1] as () => boolean)());
    });
    expect(hasTestId(renderer, seen)).toBe(true);
  }
  listen.mockRestore();
  await act(async () => {
    byTestId(renderer, 'login-have', 'onPress').props.onPress();
  });
  expect(hasTestId(renderer, 'login-forgot')).toBe(true);
  expect(hasTestId(renderer, 'step-path')).toBe(false);
  await act(async () => renderer.unmount());
});

test('коды на час закончились: можно ввести код из последнего письма', async () => {
  const log = mockServer('user', {
    'POST /v1/buy/request': {status: 429, body: {error: 'locked', message: 'слишком много запросов кода, повторите позже', retry_after: 3600}},
  });
  const renderer = await mount();
  await press(renderer, 'login-new');
  await press(renderer, 'login-who-next');
  await fillLogin(renderer);
  await typeCode(renderer);
  expect(log.some(c => c.path === '/v1/buy/verify')).toBe(true);
  expect(hasTestId(renderer, 'tab-service')).toBe(true);
  await act(async () => renderer.unmount());
});

test('вход по паролю: письма с кодом нет, почта после выхода подставляется сама', async () => {
  const log = mockServer('user');
  const renderer = await mount();
  await signIn(renderer);
  const login = log.find(c => c.path === '/v1/auth/login');
  expect(JSON.parse(login?.body ?? '{}')).toMatchObject({email: 'me@example.com', password: PASSWORD});
  expect(login?.auth).toBeUndefined();
  expect(log.some(c => /\/(request|verify)$/.test(c.path))).toBe(false);
  expect(hasTestId(renderer, 'tab-service')).toBe(true);
  // пароль нигде на телефоне не остаётся
  const saved = await AsyncStorage.getItem('@vampn/app');
  expect(saved).toContain('me@example.com');
  expect(saved).not.toContain(PASSWORD);
  await act(async () => renderer.unmount());

  await AsyncStorage.setItem('@vampn/app', JSON.stringify({lastEmail: 'me@example.com'}));
  const again = await mount();
  await press(again, 'login-have');
  expect(propOf(again, 'login-email', 'value')).toBe('me@example.com');
  expect(propOf(again, 'login-password', 'value')).toBe('');
  await act(async () => again.unmount());
});

test('пароль не подошёл: подсказка про «Забыли пароль?», вход не открывается; глаз показывает пароль', async () => {
  mockServer('user', {'POST /v1/auth/login': {status: 401, body: {error: 'invalid_password', message: 'почта или пароль не подошли'}}});
  const renderer = await mount();
  await signIn(renderer);
  expect(textOf(renderer.toJSON())).toContain('Почта или пароль не подошли');
  expect(hasTestId(renderer, 'tab-service')).toBe(false);
  expect(propOf(renderer, 'login-password', 'secureTextEntry')).toBe(true);
  await press(renderer, 'login-eye');
  expect(propOf(renderer, 'login-password', 'secureTextEntry')).toBe(false);
  await act(async () => renderer.unmount());
});

test('забыли пароль: новый пароль уходит вместе с кодом и только на известную почту', async () => {
  const log = mockServer('user', {'POST /v1/auth/request': {body: {ok: true, resend_in: 120}}});
  const renderer = await mount();
  await press(renderer, 'login-have');
  await press(renderer, 'login-forgot');
  expect(textOf(renderer.toJSON())).toContain('Новый пароль');
  await fillLogin(renderer);
  expect(textOf(renderer.toJSON())).toContain('Отправить ещё раз через 2 мин');
  await typeCode(renderer);
  expect(log.some(c => c.path.startsWith('/v1/buy/'))).toBe(false); // сброс не заводит новых людей
  const sent = JSON.parse(log.find(c => c.path === '/v1/auth/verify')?.body ?? '{}');
  expect(sent).toMatchObject({email: 'me@example.com', code: '4821', password: PASSWORD});
  expect(hasTestId(renderer, 'tab-service')).toBe(true);
  await act(async () => renderer.unmount());
});

test('слабый новый пароль не уходит на сервер', async () => {
  const log = mockServer('user');
  const renderer = await mount();
  await press(renderer, 'login-new');
  await press(renderer, 'login-who-next');
  await typeInto(renderer, 'login-email', 'me@example.com');
  for (const [weak, why] of [['1234567', 'короче 8'], ['12345678', 'легко угадать'], ['Password1', 'легко угадать']]) {
    await typeInto(renderer, 'login-password', weak);
    await press(renderer, 'login-send');
    expect(textOf(renderer.toJSON())).toContain(why);
  }
  expect(log.some(c => c.path.includes('/request'))).toBe(false);
  await act(async () => renderer.unmount());
});

test('суперадмин: после пароля нужен код из письма', async () => {
  const log = mockServer('admin', {
    'POST /v1/auth/login': body =>
      (body as {code?: string}).code
        ? {body: {token: 'tok-1', expires_at: '2099-01-01T00:00:00Z', user: {email: 'me@example.com', role: 'admin', accounts: [{name: 'ahilespelid', role: 'admin'}]}}}
        : {body: {code_required: true, resend_in: 30}},
  });
  const renderer = await mount();
  await signIn(renderer);
  expect(hasTestId(renderer, 'tab-users')).toBe(false);
  await typeCode(renderer);
  expect(hasTestId(renderer, 'tab-users')).toBe(true);
  expect(log.filter(c => c.path === '/v1/auth/login')).toHaveLength(2);
  await act(async () => renderer.unmount());
});

test('срок входа продлевается по ответу сервера', async () => {
  mockServer('user', {
    'GET /v1/me': {body: {email: 'me@example.com', role: 'user', accounts: [{name: 'griga', role: 'user'}], expires_at: '2099-06-01T00:00:00Z'}},
  });
  const renderer = await mount();
  await signIn(renderer);
  await act(async () => renderer.unmount());
  const again = await mount();
  await flush();
  const saved = JSON.parse((await AsyncStorage.getItem('@vampn/app')) ?? '{}');
  expect(saved.expiresAt).toBe('2099-06-01T00:00:00Z');
  expect(saved.user.expires_at).toBeUndefined();
  await act(async () => again.unmount());
});

test('почта без @ не уходит на сервер', async () => {
  const log = mockServer('user');
  const renderer = await mount();
  await act(async () => {
    byTestId(renderer, 'login-new', 'onPress').props.onPress();
  });
  await press(renderer, 'login-who-next');
  await act(async () => {
    byTestId(renderer, 'login-email', 'onChangeText').props.onChangeText('не почта');
  });
  await act(async () => {
    byTestId(renderer, 'login-send', 'onPress').props.onPress();
  });
  expect(log.find(call => /\/(auth|buy)\/request$/.test(call.path))).toBeUndefined();
  expect(textOf(renderer.toJSON())).toContain('Проверьте адрес');
  await act(async () => renderer.unmount());
});

test('обычный пользователь: после кода вкладки без списка людей', async () => {
  const log = mockServer('user');
  const renderer = await mount();
  await signIn(renderer);

  expect(hasTestId(renderer, 'tab-service')).toBe(true);
  expect(hasTestId(renderer, 'tab-keys')).toBe(true);
  expect(hasTestId(renderer, 'tab-settings')).toBe(true);
  expect(hasTestId(renderer, 'tab-users')).toBe(false);
  expect(hasTestId(renderer, 'tab-server')).toBe(false);
  // на главном ни технического текста, ни проверки, ни просьб; всё это внутри «Настроек»
  expect(textOf(renderer.toJSON())).not.toContain('watcher: ok');
  expect(hasTestId(renderer, 'vpn-test')).toBe(false);
  expect(hasTestId(renderer, 'rotate')).toBe(false);
  await openInside(renderer, 'help');
  expect(hasTestId(renderer, 'vpn-test')).toBe(true);
  await press(renderer, 'page-back');
  await press(renderer, 'open-advanced');
  await flush();
  expect(textOf(renderer.toJSON())).toContain('watcher: ok');
  expect(hasTestId(renderer, 'api-url')).toBe(true);
  // списка пользователей обычный пользователь не запрашивает
  expect(log.some(call => call.path.startsWith('/v1/admin'))).toBe(false);
  // защищённые запросы идут с токеном, вход без него
  expect(log.some(call => call.path === '/v1/auth/login')).toBe(true);
  expect(log.find(call => call.path === '/v1/auth/login')?.auth).toBeUndefined();
  expect(log.find(call => call.path === '/v1/status')?.auth).toBe('Bearer tok-1');
  await act(async () => renderer.unmount());
});

test('после входа открывается поток уведомлений с токеном; ready и changed перечитывают список', async () => {
  const log = mockServer('user');
  const renderer = await mount();
  await signIn(renderer);

  expect(streams).toHaveLength(1);
  expect(streams[0].url).toBe('https://vamp.new.litewms.ru/v1/notifications/stream');
  expect(streams[0].headers.Authorization).toBe('Bearer tok-1');
  const loads = () => log.filter(call => call.path === '/v1/notifications').length;

  const initial = loads();
  await act(async () => streams[0].push('retry: 3000\n\nevent: ready\ndata: {}\n\n'));
  await flush();
  expect(loads()).toBe(initial + 1);
  await act(async () => streams[0].push(': ping\n\nevent: changed\ndata: {}\n\n'));
  await flush();
  expect(loads()).toBe(initial + 2);

  await act(async () => renderer.unmount());
  expect(streams[0].aborted).toBe(true);
});

test('выход из сессии закрывает поток уведомлений', async () => {
  mockServer('user');
  const renderer = await mount();
  await signIn(renderer);
  await act(async () => {
    byTestId(renderer, 'tab-settings', 'onPress').props.onPress();
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await act(async () => {
    byTestId(renderer, 'logout', 'onPress').props.onPress();
  });
  // выход спрашивает подтверждение: нажимаем «Выйти» в окне
  const confirm = alert.mock.calls[0][2]?.find(button => button.text === 'Выйти');
  await act(async () => {
    confirm?.onPress?.();
  });
  await flush();
  await flush();
  alert.mockRestore();
  expect(hasTestId(renderer, 'login-new')).toBe(true);
  expect(streams[0].aborted).toBe(true);
  await act(async () => renderer.unmount());
});

test('главная: кнопка VPN в мишени зелёная при рабочем туннеле; выход из аккаунта сразу разрывает туннель', async () => {
  mockServer('user');
  const tunnel = {
    prepare: jest.fn(async () => true),
    connect: jest.fn(async () => undefined),
    disconnect: jest.fn(async () => undefined),
    status: jest.fn(async () => JSON.stringify({state: 'up', handshake: Date.now(), rx: 2048, tx: 512, error: '', name: 'griga'})),
    log: jest.fn(async () => ''),
  };
  mockTunnelModule = tunnel;
  try {
    const renderer = await mount();
    await signIn(renderer);
    await flush();
    expect(hasTestId(renderer, 'tunnel-power-on')).toBe(true);
    expect(textOf(renderer.toJSON())).toContain('VPN включён');
    expect(textOf(renderer.toJSON())).toMatch(/2,0 КБ\s+Скачано\s+512 Б\s+Отправлено/);
    expect(hasTestId(renderer, 'home-help')).toBe(false); // всё хорошо: лишнего на экране нет
    expect(tunnel.disconnect).not.toHaveBeenCalled();

    await act(async () => {
      byTestId(renderer, 'tab-settings', 'onPress').props.onPress();
    });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await act(async () => {
      byTestId(renderer, 'logout', 'onPress').props.onPress();
    });
    const confirm = alert.mock.calls[0][2]?.find(button => button.text === 'Выйти');
    await act(async () => {
      confirm?.onPress?.();
    });
    await flush();
    await flush();
    alert.mockRestore();
    expect(hasTestId(renderer, 'login-new')).toBe(true);
    expect(tunnel.disconnect).toHaveBeenCalled();
    await act(async () => renderer.unmount());
  } finally {
    mockTunnelModule = null;
  }
});

test('главная: несколько ключей - выбор по нажатию на ключ, включается выбранный; сбой ведёт в помощь', async () => {
  const user = {email: 'me@example.com', role: 'user', accounts: [{name: 'griga', role: 'user'}, {name: 'second', role: 'user', label: 'ноутбук'}]};
  mockServer('user', {
    'POST /v1/auth/verify': {body: {token: 'tok-1', expires_at: '2099-01-01T00:00:00Z', user}},
    'GET /v1/me': {body: user},
    'POST /v1/keys/second/link': {body: {link: 'vpn://x', conf: null}},
  });
  mockTunnelModule = idleTunnel();
  try {
    const renderer = await mount();
    await signIn(renderer);
    expect(textOf(renderer.toJSON())).toContain('griga');
    expect(propOf(renderer, 'home-sound', 'accessibilityLabel')).toBe('Выключить звук');
    await press(renderer, 'home-sound');
    expect(propOf(renderer, 'home-sound', 'accessibilityLabel')).toBe('Включить звук');
    await press(renderer, 'home-sound');
    const lost: string[] = [];
    (globalThis as any).mockWebView = (js: string) => lost.push(...(js.match(/"(perch\w*|word|nodes)":(null|\[\])/g) ?? []));
    expect(propOf(renderer, 'home-work', 'accessibilityLabel')).toBe('Отправить крылана работать на серверы');
    await press(renderer, 'home-work');
    expect(propOf(renderer, 'home-work', 'accessibilityLabel')).toBe('Позвать крылана с работы');
    await press(renderer, 'home-work');
    expect(propOf(renderer, 'home-work', 'accessibilityLabel')).toBe('Отправить крылана работать на серверы');
    // места кнопок и надписи при этом не теряются: к ним привязаны ёлка и сценки крылана
    expect(lost).toEqual([]);
    delete (globalThis as any).mockWebView;
    await press(renderer, 'home-key');
    await press(renderer, 'choose-second');
    await flush();
    expect(textOf(renderer.toJSON())).toContain('ноутбук');
    expect(hasTestId(renderer, 'home-help')).toBe(false);
    await press(renderer, 'tunnel-power-off');
    await flush();
    await flush();
    expect(textOf(renderer.toJSON())).toContain('Сервер не отдал файл настроек ключа «second»');
    await press(renderer, 'home-help');
    await flush();
    expect(textOf(renderer.toJSON())).toContain('Не работает VPN?');
    await act(async () => renderer.unmount());
  } finally {
    mockTunnelModule = null;
  }
});

test('главная без ключа: сразу видно, где его получить', async () => {
  const user = {email: 'me@example.com', role: 'user', accounts: []};
  mockServer('user', {
    'POST /v1/auth/verify': {body: {token: 'tok-1', expires_at: '2099-01-01T00:00:00Z', user}},
    'GET /v1/me': {body: user},
  });
  mockTunnelModule = idleTunnel();
  try {
    const renderer = await mount();
    await signIn(renderer);
    expect(textOf(renderer.toJSON())).toContain('Ключа пока нет');
    await press(renderer, 'home-get-key');
    await flush();
    expect(hasTestId(renderer, 'key-new')).toBe(true);
    await act(async () => renderer.unmount());
  } finally {
    mockTunnelModule = null;
  }
});

test('статистика: МБ по ключу в списке, карточка ключа с IP, датами и событиями', async () => {
  const log = mockServer('user');
  const renderer = await mount();
  await signIn(renderer);
  await openInside(renderer, 'stats');
  expect(log.some(call => call.path === '/v1/stats/keys')).toBe(true);
  let tree = textOf(renderer.toJSON());
  expect(tree).toContain('griga');
  expect(tree).toContain('1,00 ГБ'); // скачано за месяц
  expect(tree).toContain('5,00 МБ'); // отправлено за месяц
  expect(tree).not.toContain('198.51.100.50'); // адреса - только в подробностях ключа
  expect(tree).not.toContain('Подключений');
  expect(tree).not.toContain('Пока пусто');
  await press(renderer, 'stats-more');
  expect(textOf(renderer.toJSON())).toContain('Подключений');

  await act(async () => {
    byTestId(renderer, 'stat-key-griga', 'onPress').props.onPress();
  });
  await flush();
  expect(log.some(call => call.path === '/v1/stats/keys/griga')).toBe(true);
  expect(textOf(renderer.toJSON())).not.toContain('С каких IP подключался');
  await press(renderer, 'stat-key-more');
  tree = textOf(renderer.toJSON());
  expect(tree).toContain('203.0.113.5 → 198.51.100.50'); // сменился IP клиента
  expect(tree).toContain('сменился IP сервера');
  expect(tree).toContain('для всех');
  expect(tree).toContain('С каких IP подключался');
  expect(tree).toContain('Больше всего за день');
  expect(tree).toContain('Выдан');
  expect(tree).toContain('Добавлен');
  await act(async () => renderer.unmount());
});

test('статистика пустая: говорит, что делать', async () => {
  mockServer('user');
  const empty = {...statsKey, connections: 0, up_total: 0, down_total: 0, last_seen_at: null, first_seen_at: null, last_client_ip: null, last_server: null};
  const fetchMock = (globalThis as unknown as {fetch: jest.Mock}).fetch;
  const original = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/v1/stats/keys')) {
      const body = {...statsKeys, keys: [empty], totals: {...statsKeys.totals, connections: 0, up_total: 0, down_total: 0}};
      return {ok: true, status: 200, text: async () => JSON.stringify(body), headers: {get: () => null}};
    }
    return original(url, init);
  });
  const renderer = await mount();
  await signIn(renderer);
  await openInside(renderer, 'stats');
  const tree = textOf(renderer.toJSON());
  expect(tree).toContain('Пока пусто. Включите VPN');
  expect(tree).toContain('Ещё не подключался');
  await act(async () => renderer.unmount());
});

const TWO_CABINETS = [
  'туннель      : рукопожатие 12 с назад (сервер отвечает через туннель)',
  'сервер       : 203.0.113.7:51820',
  'Timeweb (основной): статус on, IPv4 198.51.100.4 , новых IP за сутки 9 из 10; смена IP на паузе до 27.11 03:00 МСК',
  'Timeweb (запасной, активный): статус on, IPv4 203.0.113.7 , новых IP за сутки 2 из 10',
  'без связи    : 0 мин (перезагрузка с 2, смена IP с 5)',
].join('\n');

/** Подменяет статус и записывает, что приложение отправило на смену IP и переход на кабинет. */
function withCabinets(text: string) {
  const fetchMock = (globalThis as unknown as {fetch: jest.Mock}).fetch;
  const original = fetchMock.getMockImplementation()!;
  const sent: {path: string; body: string}[] = [];
  const reply = (body: unknown) => ({ok: true, status: 200, text: async () => JSON.stringify(body), headers: {get: () => null}});
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const path = String(url).replace('https://vamp.new.litewms.ru', '');
    if (path === '/v1/status') {
      return reply({text});
    }
    if (/^\/v1\/control\/(rotate|use)$/.test(path)) {
      sent.push({path, body: String(init?.body)});
      return reply({text: 'готово'});
    }
    return original(url, init);
  });
  return sent;
}

/** Состояние кнопки по testID: ищем узел, у которого оно есть (сам Btn его не хранит). */
const stateOf = (renderer: ReactTestRenderer.ReactTestRenderer, id: string) =>
  renderer.root.findAll(node => node.props.testID === id && node.props.accessibilityState)[0].props.accessibilityState;

async function pickSegment(renderer: ReactTestRenderer.ReactTestRenderer, label: string) {
  const tab = renderer.root.findAll(
    node => node.props.accessibilityRole === 'tab' && typeof node.props.onPress === 'function' && node.findAllByType(Text).some(text => text.props.children === label),
  )[0];
  if (!tab) {
    throw new Error(`нет переключателя ${label}`);
  }
  await act(async () => {
    tab.props.onPress();
  });
}

test('суперадмин выбирает кабинет: смена IP и переход уходят на выбранный, без выбора всё как раньше', async () => {
  mockServer('admin');
  const sent = withCabinets(TWO_CABINETS);
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);

  let tree = textOf(renderer.toJSON());
  expect(hasTestId(renderer, 'cabinet-1')).toBe(true);
  expect(hasTestId(renderer, 'cabinet-2')).toBe(true);
  expect(tree).toContain('Кабинеты хостинга');
  expect(tree).not.toContain('кабинеты Timeweb');
  expect(tree).toContain('9 из 10');
  expect(tree).toContain('смена IP на паузе до 27.11 03:00 МСК');
  expect(tree).toContain('Сменить IP-адрес');
  expect(hasTestId(renderer, 'use-cabinet')).toBe(false); // выбран «активный»: переходить некуда

  await act(async () => {
    byTestId(renderer, 'rotate', 'onPress').props.onPress();
  });
  await flush();
  expect(sent).toEqual([{path: '/v1/control/rotate', body: JSON.stringify({force: false})}]);

  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await pickSegment(renderer, 'Основной'); // активный сейчас запасной
  tree = textOf(renderer.toJSON());
  expect(tree).toContain('Сменить IP: основной');
  expect(hasTestId(renderer, 'use-cabinet')).toBe(true);

  await act(async () => {
    byTestId(renderer, 'rotate', 'onPress').props.onPress();
  });
  expect(alert.mock.calls[0][0]).toContain('основной');
  expect(sent).toHaveLength(1); // пока не подтвердили, ничего не ушло
  await act(async () => {
    alert.mock.calls[0][2]?.find(button => button.text === 'Сменить')?.onPress?.();
  });
  await flush();
  expect(sent[1]).toEqual({path: '/v1/control/rotate', body: JSON.stringify({force: false, server: 1})});

  await act(async () => {
    byTestId(renderer, 'use-cabinet', 'onPress').props.onPress();
  });
  expect(alert.mock.calls[1][0]).toContain('основной');
  expect(alert.mock.calls[1][1]).toContain('Ключи не рассылаются');
  expect(sent).toHaveLength(2);
  await act(async () => {
    alert.mock.calls[1][2]?.find(button => button.text === 'Перейти')?.onPress?.();
  });
  await flush();
  expect(sent[2]).toEqual({path: '/v1/control/use', body: JSON.stringify({server: 1})});
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

test('обычному пользователю кабинеты и выбор не показываются, смена IP идёт без номера', async () => {
  mockServer('user');
  const sent = withCabinets(TWO_CABINETS);
  const renderer = await mount();
  await signIn(renderer);
  expect(hasTestId(renderer, 'cabinet-1')).toBe(false);
  expect(textOf(renderer.toJSON())).not.toContain('Кабинеты хостинга');
  await openInside(renderer, 'help');
  await act(async () => {
    byTestId(renderer, 'rotate', 'onPress').props.onPress();
  });
  await flush();
  expect(sent).toEqual([{path: '/v1/control/rotate', body: JSON.stringify({force: false})}]);
  await act(async () => renderer.unmount());
});

test('один кабинет в статусе: выбора нет', async () => {
  mockServer('admin');
  withCabinets('Timeweb (основной, активный): статус on, IPv4 203.0.113.7 , новых IP за сутки 1 из 10');
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);
  expect(hasTestId(renderer, 'cabinet-1')).toBe(false);
  await act(async () => renderer.unmount());
});

test('суперадмин видит вкладку людей и запрашивает список', async () => {
  const log = mockServer('admin');
  const renderer = await mount();
  await signIn(renderer);

  expect(hasTestId(renderer, 'tab-users')).toBe(true);
  await act(async () => {
    byTestId(renderer, 'tab-users', 'onPress').props.onPress();
  });
  await flush();
  expect(log.some(call => call.path === '/v1/admin/users')).toBe(true);
  await act(async () => renderer.unmount());
});

test('сохранённая сессия переживает перезапуск, выход возвращает ко входу', async () => {
  mockServer('user');
  let renderer = await mount();
  await signIn(renderer);
  await act(async () => renderer.unmount());

  renderer = await mount();
  await flush();
  expect(hasTestId(renderer, 'tab-service')).toBe(true);

  await act(async () => {
    byTestId(renderer, 'tab-settings', 'onPress').props.onPress();
  });
  expect(hasTestId(renderer, 'logout')).toBe(true);
  await act(async () => renderer.unmount());
});

test('отказ сервера (401) сбрасывает сохранённую сессию', async () => {
  mockServer('user');
  let renderer = await mount();
  await signIn(renderer);
  await act(async () => renderer.unmount());

  (globalThis as {fetch: typeof fetch}).fetch = jest.fn(async () => ({
    ok: false,
    status: 401,
    text: async () => JSON.stringify({error: 'unauthorized', message: 'нет'}),
    headers: {get: () => null},
  })) as unknown as typeof fetch;

  renderer = await mount();
  await flush();
  await flush();
  expect(hasTestId(renderer, 'login-new')).toBe(true);
  await act(async () => renderer.unmount());
});

test('нет сети: плашка с «повторить», сессия остаётся, после возврата связи экран загружается сам', async () => {
  mockServer('user');
  let renderer = await mount();
  await signIn(renderer);
  await act(async () => renderer.unmount());

  (globalThis as {fetch: typeof fetch}).fetch = jest.fn(async () => {
    throw new TypeError('Network request failed');
  }) as unknown as typeof fetch;

  renderer = await mount();
  await flush();
  await flush();

  expect(hasTestId(renderer, 'tab-service')).toBe(true);
  expect(hasTestId(renderer, 'offline-bar')).toBe(true);
  const offline = textOf(renderer.toJSON());
  // о потере связи говорит одна плашка, экран свою ошибку не дублирует
  expect(offline.split('Нет связи с сервером').length - 1).toBe(1);
  expect(offline).not.toContain('watcher: ok');

  // связь вернулась: «повторить» проверяет сервер (ответ 404 тоже ответ), плашка уходит, данные грузятся заново
  mockServer('user');
  await act(async () => {
    byTestId(renderer, 'offline-retry', 'onPress').props.onPress();
  });
  await flush();
  await flush();

  expect(hasTestId(renderer, 'offline-bar')).toBe(false);
  await openInside(renderer, 'advanced');
  expect(textOf(renderer.toJSON())).toContain('watcher: ok');
  await act(async () => renderer.unmount());
});

test('сервер отвечает 502: плашка «не отвечает», вход остаётся', async () => {
  mockServer('user');
  let renderer = await mount();
  await signIn(renderer);
  await act(async () => renderer.unmount());

  (globalThis as {fetch: typeof fetch}).fetch = jest.fn(async () => ({
    ok: false,
    status: 502,
    text: async () => '<html>Bad gateway</html>',
    headers: {get: () => null},
  })) as unknown as typeof fetch;

  renderer = await mount();
  await flush();
  await flush();

  expect(hasTestId(renderer, 'tab-service')).toBe(true);
  expect(hasTestId(renderer, 'offline-bar')).toBe(true);
  expect(textOf(renderer.toJSON())).toContain('Сервер не отвечает');
  await act(async () => renderer.unmount());
});

test('смена IP: внизу сразу видны запрос, команда и ожидание, затем дословный ответ сервера', async () => {
  mockServer('admin');
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);

  const base = (globalThis as {fetch: typeof fetch}).fetch;
  let release: () => void = () => undefined;
  (globalThis as {fetch: typeof fetch}).fetch = jest.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/v1/control/rotate')) {
      await new Promise<void>(resolve => {
        release = resolve;
      });
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({text: 'новый адрес 203.0.113.9'}),
        headers: {get: () => null},
      };
    }
    return base(url, init);
  }) as unknown as typeof fetch;

  expect(hasTestId(renderer, 'server-log')).toBe(false);
  await act(async () => {
    byTestId(renderer, 'rotate', 'onPress').props.onPress();
  });

  let tree = textOf(renderer.toJSON());
  expect(hasTestId(renderer, 'server-log')).toBe(true);
  expect(tree).toContain('/v1/control/rotate');
  expect(tree).toContain('vampn rotate');
  expect(tree).toContain('ждём ответ');
  expect(tree).not.toContain('новый адрес');

  await act(async () => {
    release();
  });
  await flush();
  tree = textOf(renderer.toJSON());
  expect(tree).toContain('HTTP 200');
  expect(tree).toContain('новый адрес 203.0.113.9');
  await act(async () => renderer.unmount());
});

// ---------- серверы (ячейки), аренда и кабинеты Timeweb: только суперадмин ----------
const TWO_CELLS = {
  cells: [
    {cell: 1, name: 'vampn', ip: '203.0.113.7', users: 18, limit: 1000, handshake: '40s', state: 'активна', bots: true},
    {cell: 2, name: 'vampn_2', ip: '198.51.100.9', users: 0, limit: 1000, handshake: '12s', state: 'активна', bots: false},
  ],
};
const SECRET_TOKEN = 'eyJ0b2tlbiI6InNlY3JldC10aW1ld2ViIn0.abc-DEF_123456';

/** Подменяет ответы админских точек и записывает, что приложение туда отправило. */
function withServers(extra: Record<string, unknown> = {}) {
  const fetchMock = (globalThis as unknown as {fetch: jest.Mock}).fetch;
  const original = fetchMock.getMockImplementation()!;
  const sent: {method: string; path: string; body?: string}[] = [];
  const state = {spawn: {state: 'none', detail: '', log: [] as string[]}, cells: TWO_CELLS};
  const reply = (body: unknown, status = 200) => ({ok: status < 300, status, text: async () => JSON.stringify(body), headers: {get: () => null}});
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const path = String(url).replace('https://vamp.new.litewms.ru', '');
    const method = init?.method ?? 'GET';
    if (path === '/v1/admin/cells') {
      return reply(state.cells);
    }
    if (path === '/v1/admin/spawn' && method === 'GET') {
      return reply(state.spawn);
    }
    if (path === '/v1/admin/hosting/accounts' && method === 'GET') {
      return reply({accounts: [{name: 'main', status: 'ok', balance: 5081.8, currency: 'RUB', default: true, message: null}]});
    }
    if (/^\/v1\/admin\/(spawn|bots|cells\/\d+\/(delete|swap)|hosting\/accounts.*)$/.test(path)) {
      sent.push({method, path, body: init?.body === undefined ? undefined : String(init.body)});
      return reply((extra[`${method} ${path}`] as object) ?? {ok: true, text: 'принято'});
    }
    return original(url, init);
  });
  return {sent, state};
}

test('обычному пользователю серверы и аренда не показываются и не запрашиваются', async () => {
  const log = mockServer('user');
  withServers();
  const renderer = await mount();
  await signIn(renderer);
  expect(hasTestId(renderer, 'spawn')).toBe(false);
  expect(textOf(renderer.toJSON())).not.toContain('до 1000 человек');
  expect(log.some(call => call.path.startsWith('/v1/admin'))).toBe(false);
  await act(async () => renderer.unmount());
});

test('суперадмин видит ячейки; аренда не уходит, пока не подтвердили предупреждение о расходах', async () => {
  mockServer('admin');
  const {sent, state} = withServers();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);

  const tree = textOf(renderer.toJSON());
  expect(tree).toContain('vampn_2');
  expect(tree.replace(/\s+/g, ' ')).toContain('людей 18 из 1000');
  expect(hasTestId(renderer, 'cell-2')).toBe(true);

  await act(async () => {
    byTestId(renderer, 'spawn', 'onPress').props.onPress();
  });
  expect(alert.mock.calls[0][0]).toContain('Развернуть новый сервер');
  expect(alert.mock.calls[0][1]).toContain('платно');
  expect(alert.mock.calls[0][1]).toContain('Амстердам');
  expect(sent).toEqual([]); // без подтверждения ничего не арендуется

  state.spawn = {state: 'running', detail: 'ждём адрес сервера', log: ['2026-11-27 11:00:01 ячейка 3, имя vampn_3']};
  await act(async () => {
    alert.mock.calls[0][2]?.find(button => button.text === 'Арендовать')?.onPress?.();
  });
  await flush();
  expect(sent).toEqual([{method: 'POST', path: '/v1/admin/spawn', body: '{}'}]);
  const after = textOf(renderer.toJSON());
  expect(after).toContain('Идёт развёртывание: ждём адрес сервера');
  expect(after).toContain('имя vampn_3');
  expect(stateOf(renderer, 'spawn').disabled).toBe(true); // второй раз не нажать
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

test('ход аренды обновляется сам, пока сервер разворачивается, и после завершения опрос прекращается', async () => {
  jest.useFakeTimers({doNotFake: ['setImmediate', 'nextTick']});
  mockServer('admin');
  const {state} = withServers();
  state.spawn = {state: 'running', detail: 'создание сервера vampn_3', log: []};
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);
  expect(textOf(renderer.toJSON())).toContain('создание сервера vampn_3');

  state.spawn = {state: 'done', detail: 'ячейка 3 (vampn_3) 198.51.100.77', log: []};
  await act(async () => {
    jest.advanceTimersByTime(5100);
  });
  await flush();
  expect(textOf(renderer.toJSON())).toContain('Готово: ячейка 3 (vampn_3) 198.51.100.77');
  expect(stateOf(renderer, 'spawn').disabled).toBe(false);

  const fetchMock = (globalThis as unknown as {fetch: jest.Mock}).fetch;
  const calls = () => fetchMock.mock.calls.filter(c => String(c[0]).endsWith('/v1/admin/spawn')).length;
  const before = calls();
  await act(async () => {
    jest.advanceTimersByTime(20000);
  });
  expect(calls()).toBe(before); // готово: опрос остановлен
  jest.useRealTimers();
  await act(async () => renderer.unmount());
});

test('сбой аренды показан как ошибка с причиной', async () => {
  mockServer('admin');
  const {state} = withServers();
  state.spawn = {state: 'failed', detail: 'создание сервера: Timeweb не создал сервер: Not enough funds', log: []};
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);
  expect(textOf(renderer.toJSON())).toContain('Не удалось: создание сервера: Timeweb не создал сервер: Not enough funds');
  await act(async () => renderer.unmount());
});

test('убрать ячейку: любая, и первая тоже, с подтверждением; люди переезжают сами', async () => {
  mockServer('admin');
  const {sent} = withServers({
    'POST /v1/admin/cells/2/delete': {ok: true, text: 'ячейка 2 -> 1: основная ячейка у 3 теперь 1\nячейка 2 убрана из системы'},
    'POST /v1/admin/cells/1/delete': {ok: true, text: 'ячейка 1 убрана из системы'},
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);

  expect(hasTestId(renderer, 'del-1')).toBe(true); // первая - обычная ячейка, её тоже можно убрать
  expect(hasTestId(renderer, 'cell-1')).toBe(true);
  expect(propOf(renderer, 'del-2', 'title')).toBe('убрать');
  await act(async () => {
    byTestId(renderer, 'del-2', 'onPress').props.onPress();
  });
  expect(alert.mock.calls[0][0]).toBe('Убрать ячейку «vampn_2» насовсем?');
  expect(alert.mock.calls[0][1]).toContain('Сервер 198.51.100.9 у хостинга удалится');
  expect(alert.mock.calls[0][1]).toContain('Если переехать некуда, ячейка не уберётся');
  expect(sent).toEqual([]);
  await act(async () => {
    alert.mock.calls[0][2]?.find(button => button.text === 'Убрать')?.onPress?.();
  });
  await flush();
  expect(sent).toEqual([{method: 'POST', path: '/v1/admin/cells/2/delete', body: JSON.stringify({confirm: true})}]);
  expect(textOf(renderer.toJSON())).toContain('ячейка 2 убрана из системы');

  alert.mockClear();
  sent.length = 0;
  await act(async () => {
    byTestId(renderer, 'del-1', 'onPress').props.onPress();
  });
  expect(alert.mock.calls[0][0]).toBe('Убрать ячейку «vampn» насовсем?');
  expect(sent).toEqual([]);
  await act(async () => {
    alert.mock.calls[0][2]?.find(button => button.text === 'Убрать')?.onPress?.();
  });
  await flush();
  expect(sent).toEqual([{method: 'POST', path: '/v1/admin/cells/1/delete', body: JSON.stringify({confirm: true})}]);
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

test('боты: ячейка 1 помечена, кнопка «боты сюда» только у другой; без подтверждения ничего не уходит, потом уходит номер ячейки', async () => {
  mockServer('admin');
  const {sent, state} = withServers({'POST /v1/admin/bots': {ok: true, text: 'боты (tg) переведены на ячейку 2 (vampn_2): Telegram отвечает через туннель (6 из 6 проб)'}});
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);

  expect(hasTestId(renderer, 'bots-1')).toBe(false); // боты уже там
  expect(hasTestId(renderer, 'bots-2')).toBe(true);
  await act(async () => {
    byTestId(renderer, 'bots-2', 'onPress').props.onPress();
  });
  expect(alert.mock.calls[0][0]).toContain('vampn_2');
  expect(alert.mock.calls[0][1]).toContain('Telegram');
  expect(alert.mock.calls[0][1]).toContain('вернётся как было');
  expect(sent).toEqual([]);

  state.cells = {cells: [{...TWO_CELLS.cells[0], bots: false}, {...TWO_CELLS.cells[1], bots: true}]};
  await act(async () => {
    alert.mock.calls[0][2]?.find(button => button.text === 'Перевести')?.onPress?.();
  });
  await flush();
  expect(sent).toEqual([{method: 'POST', path: '/v1/admin/bots', body: JSON.stringify({cell: 2})}]);
  expect(textOf(renderer.toJSON())).toContain('Telegram отвечает через туннель');
  expect(hasTestId(renderer, 'bots-1')).toBe(true); // теперь боты на ячейке 2
  expect(hasTestId(renderer, 'bots-2')).toBe(false);
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

test('боты: ячейка не готова - кнопки «боты сюда» нет', async () => {
  mockServer('admin');
  const {state} = withServers();
  state.cells = {cells: [TWO_CELLS.cells[0], {...TWO_CELLS.cells[1], state: 'ошибка'}]};
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);
  expect(hasTestId(renderer, 'bots-2')).toBe(false);
  await act(async () => renderer.unmount());
});

test('замена сервера: у каждой ячейки (и у первой), с предупреждением о расходах и новых ключах, потом уходит запрос', async () => {
  mockServer('admin');
  const {sent} = withServers();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);

  expect(hasTestId(renderer, 'swap-1')).toBe(true);
  expect(hasTestId(renderer, 'swap-2')).toBe(true);
  await act(async () => {
    byTestId(renderer, 'swap-1', 'onPress').props.onPress();
  });
  expect(alert.mock.calls[0][0]).toContain('Заменить сервер ячейки');
  expect(alert.mock.calls[0][1]).toContain('платно');
  expect(alert.mock.calls[0][1]).toContain('новые ключи');
  expect(alert.mock.calls[0][1]).toContain('203.0.113.7');
  expect(alert.mock.calls[0][1]).toContain('старый');
  expect(sent).toEqual([]);
  await act(async () => {
    alert.mock.calls[0][2]?.find(button => button.text === 'Заменить')?.onPress?.();
  });
  await flush();
  expect(sent).toEqual([{method: 'POST', path: '/v1/admin/cells/1/swap', body: JSON.stringify({confirm: true})}]);
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

test('замена сервера: отказ vampn (например, пользователи не из users.conf) показан с причиной', async () => {
  mockServer('admin');
  const fetchMock = (globalThis as unknown as {fetch: jest.Mock}).fetch;
  withServers();
  const wrapped = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/v1/admin/cells/2/swap')) {
      return {ok: false, status: 502, text: async () => JSON.stringify({error: 'command_failed', message: 'на сервере ячейки 2 есть пользователи, которых нет в users.conf: zed'}), headers: {get: () => null}};
    }
    return wrapped(url, init);
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);
  await act(async () => {
    byTestId(renderer, 'swap-2', 'onPress').props.onPress();
  });
  await act(async () => {
    alert.mock.calls[0][2]?.find(button => button.text === 'Заменить')?.onPress?.();
  });
  await flush();
  expect(textOf(renderer.toJSON())).toContain('есть пользователи, которых нет в users.conf');
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

test('кабинеты хостинга: токен уходит только в запросе добавления, на экране и в журнале его нет', async () => {
  mockServer('admin');
  const {sent} = withServers();
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);

  await act(async () => {
    byTestId(renderer, 'accounts', 'onPress').props.onPress();
  });
  await flush();
  expect(textOf(renderer.toJSON())).toContain('токен принят');
  expect(textOf(renderer.toJSON())).toContain('Логин и пароль Timeweb приложению не нужны');
  expect(textOf(renderer.toJSON())).toContain('Кабинеты хостинга');
  expect(textOf(renderer.toJSON())).toContain('OneDash'); // хостингов два: выбор Timeweb / OneDash
  expect(hasTestId(renderer, 'open-tokens')).toBe(true);
  expect(byTestId(renderer, 'acct-token', 'onChangeText').props.secureTextEntry).toBe(true);

  // плохое имя и мусор вместо токена не уходят
  await act(async () => {
    byTestId(renderer, 'acct-name', 'onChangeText').props.onChangeText('Bad Name');
    byTestId(renderer, 'acct-token', 'onChangeText').props.onChangeText(SECRET_TOKEN);
  });
  await act(async () => {
    byTestId(renderer, 'acct-add', 'onPress').props.onPress();
  });
  expect(textOf(renderer.toJSON())).toContain('Имя кабинета');
  await act(async () => {
    byTestId(renderer, 'acct-name', 'onChangeText').props.onChangeText('second');
    byTestId(renderer, 'acct-token', 'onChangeText').props.onChangeText('коротко');
  });
  await act(async () => {
    byTestId(renderer, 'acct-add', 'onPress').props.onPress();
  });
  expect(textOf(renderer.toJSON())).toContain('не похоже на токен');
  expect(sent).toEqual([]);

  await act(async () => {
    byTestId(renderer, 'acct-token', 'onChangeText').props.onChangeText('  ' + SECRET_TOKEN + '\n');
  });
  await act(async () => {
    byTestId(renderer, 'acct-add', 'onPress').props.onPress();
  });
  await flush();
  expect(sent).toEqual([{method: 'POST', path: '/v1/admin/hosting/accounts', body: JSON.stringify({name: 'second', token: SECRET_TOKEN})}]);
  expect(textOf(renderer.toJSON())).not.toContain(SECRET_TOKEN); // ни в ответе, ни в журнале внизу экрана
  expect(byTestId(renderer, 'acct-token', 'onChangeText').props.value).toBe(''); // поле очищено
  await act(async () => renderer.unmount());
});

test('токен не попадает в журнал обмена с сервером', () => {
  const {ApiClient} = require('../src/api');
  const events: {phase: string; body?: string}[] = [];
  const client = new ApiClient({
    baseUrl: 'https://x.example',
    getToken: () => 'tok',
    onTrace: (e: {phase: string; body?: string}) => events.push(e),
    fetchImpl: async () => ({ok: true, status: 200, text: async () => '{"ok":true}', headers: {get: () => null}}),
  });
  return client.adminAddAccount('second', SECRET_TOKEN).then(() => {
    expect(events).toEqual([]);
    return client.adminSpawn().then(() => {
      expect(events.map(e => e.phase)).toEqual(['start', 'end']);
      expect(JSON.stringify(events)).not.toContain(SECRET_TOKEN);
    });
  });
});

// ---------- управление ячейками, перенос и спасение людей, усыновление сервера: только суперадмин ----------
const CELL_USERS = [
  {name: 'ivan', cell: 1, ip: '10.77.0.2', email: 'ivan@example.com', last: '2026-12-08 07:20:11'},
  {name: 'anna', cell: 1, ip: '10.77.0.3', email: 'anna@example.com', last: null},
  {name: 'petr', cell: 2, ip: null, email: 'petr@example.com', last: 'ещё не создан на сервере'},
];
const FAILED_CELL = {cell: 3, name: 'vampn_3', ip: null, users: 0, limit: 1000, handshake: null, state: 'ошибка', bots: false};

/** Подменяет точки управления ячейками, отвечает заготовками и записывает всё, что ушло (поверх withServers). */
function withTools(overrides: Record<string, {status?: number; body: unknown}> = {}) {
  const fetchMock = (globalThis as unknown as {fetch: jest.Mock}).fetch;
  const wrapped = fetchMock.getMockImplementation()!;
  const sent: {method: string; path: string; body?: string}[] = [];
  const reply = (body: unknown, status = 200) => ({ok: status < 300, status, text: async () => JSON.stringify(body), headers: {get: () => null}});
  const mine = /^\/v1\/admin\/(cells\/(\d+\/(status|rotate|reboot|users|mirror|sync|resendall|mailkey|resume|swap\/abort|name|test)|users|move|rescue|adopt)|deploy|snapshot)$/;
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const path = String(url).replace('https://vamp.new.litewms.ru', '');
    const method = init?.method ?? 'GET';
    if (!mine.test(path)) {
      return wrapped(url, init);
    }
    sent.push({method, path, body: init?.body === undefined ? undefined : String(init.body)});
    const o = overrides[`${method} ${path}`];
    if (o) {
      return reply(o.body, o.status ?? 200);
    }
    if (path === '/v1/admin/cells/users') {
      return reply({users: CELL_USERS, text: ''});
    }
    if (path.endsWith('/status')) {
      return reply({text: 'туннель      : рукопожатие 5 с назад'});
    }
    if (path === '/v1/admin/snapshot') {
      return reply({text: 'настройки: AmneziaWG порт 51820'});
    }
    if (path.endsWith('/test')) {
      return reply(CELL_TEST);
    }
    return reply({ok: true, dry: true, text: 'готово'});
  });
  return sent;
}

/** Нажимает кнопку подтверждения в последнем окне предупреждения. */
const confirmLast = async (alert: jest.SpyInstance, label: string) => {
  const call = alert.mock.calls[alert.mock.calls.length - 1];
  await act(async () => {
    call[2]?.find((button: {text?: string}) => button.text === label)?.onPress?.();
  });
  await flush();
};

const lastAlert = (alert: jest.SpyInstance) => alert.mock.calls[alert.mock.calls.length - 1];

test('управление ячейкой: действия уходят с номером ячейки, опасные - только после подтверждения', async () => {
  mockServer('admin');
  withServers();
  const sent = withTools();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);

  expect(hasTestId(renderer, 'manage-1')).toBe(true);
  expect(hasTestId(renderer, 'manage-2')).toBe(true);
  await press(renderer, 'manage-2');
  expect(textOf(renderer.toJSON())).toContain('Ячейка «vampn_2»');
  expect(hasTestId(renderer, 'cell-mailkey')).toBe(true);
  expect(hasTestId(renderer, 'cell-resume')).toBe(false); // ячейка готова: продолжать нечего

  await press(renderer, 'cell-status');
  await flush();
  expect(sent).toEqual([{method: 'GET', path: '/v1/admin/cells/2/status'}]);
  expect(textOf(renderer.toJSON())).toContain('рукопожатие 5 с назад');

  // сменить IP: пока не подтвердили, ничего не уходит
  await press(renderer, 'cell-rotate');
  expect(lastAlert(alert)[0]).toContain('Сменить IP сервера');
  expect(sent).toHaveLength(1);
  await confirmLast(alert, 'Сменить');
  await press(renderer, 'cell-rotate-force');
  expect(lastAlert(alert)[1]).toContain('даже если он не заблокирован');
  await confirmLast(alert, 'Сменить');
  await press(renderer, 'cell-reboot');
  await confirmLast(alert, 'Перезагрузить');
  await press(renderer, 'cell-reboot-hard');
  expect(lastAlert(alert)[0]).toContain('Жёстко');
  await confirmLast(alert, 'Перезагрузить');

  // без подтверждения: список, копия ключей, адрес туннеля, ключ почты
  for (const id of ['cell-users', 'cell-mirror', 'cell-sync', 'cell-mailkey']) {
    await press(renderer, id);
    await flush();
  }
  await press(renderer, 'cell-resendall');
  await confirmLast(alert, 'Разослать');
  await press(renderer, 'cell-swap-abort');
  expect(lastAlert(alert)[0]).toContain('Остановить замену');
  await confirmLast(alert, 'Остановить');

  expect(sent.slice(1)).toEqual([
    {method: 'POST', path: '/v1/admin/cells/2/rotate', body: JSON.stringify({force: false})},
    {method: 'POST', path: '/v1/admin/cells/2/rotate', body: JSON.stringify({force: true})},
    {method: 'POST', path: '/v1/admin/cells/2/reboot', body: JSON.stringify({hard: false})},
    {method: 'POST', path: '/v1/admin/cells/2/reboot', body: JSON.stringify({hard: true})},
    {method: 'POST', path: '/v1/admin/cells/2/users'},
    {method: 'POST', path: '/v1/admin/cells/2/mirror'},
    {method: 'POST', path: '/v1/admin/cells/2/sync'},
    {method: 'POST', path: '/v1/admin/cells/2/mailkey'},
    {method: 'POST', path: '/v1/admin/cells/2/resendall'},
    {method: 'POST', path: '/v1/admin/cells/2/swap/abort'},
  ]);
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

const CELL_TEST = {
  cell: 2,
  name: 'vampn_2',
  ip: '203.0.113.9',
  ok: false,
  ts: 1765000000,
  checks: [
    {id: 'address', label: 'адрес', ok: true, text: 'сервер 203.0.113.9 отвечает с homeserv напрямую'},
    {id: 'tunnel', label: 'туннель', ok: true, text: 'рукопожатие 30 с назад, сервер отвечает через туннель'},
    {id: 'vpn', label: 'VPN', ok: false, text: 'рукопожатия через временный ключ нет за 15 с'},
    {id: 'users', label: 'люди', ok: null, text: 'ключей в ячейке 3, на связи за 3 мин 1, за сутки 2'},
  ],
  exit_ip: null,
  handshake_s: null,
  page_ms: null,
  users: {total: 3, online: 1, day: 2},
};

test('ячейка: проверка целиком - итог и по строке на проверку; переименовать - имя уходит на сервер, у ячейки 1 так же', async () => {
  mockServer('admin');
  withServers();
  const sent = withTools();
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);

  await press(renderer, 'manage-2');
  await press(renderer, 'cell-test');
  await flush();
  expect(sent).toEqual([{method: 'POST', path: '/v1/admin/cells/2/test'}]);
  const tree = textOf(renderer.toJSON());
  expect(tree).toContain('У ячейки беда');
  expect(tree).toContain('рукопожатия через временный ключ нет за 15 с');
  expect(tree).toContain('ключей в ячейке 3');
  expect(hasTestId(renderer, 'cell-check-vpn')).toBe(true);

  expect(propOf(renderer, 'cell-rename', 'disabled')).toBe(true);   // имя не меняли
  await typeInto(renderer, 'cell-name', 'плохое имя');
  expect(textOf(renderer.toJSON())).toContain('Латиница, цифры');
  expect(propOf(renderer, 'cell-rename', 'disabled')).toBe(true);
  await typeInto(renderer, 'cell-name', 'ams-main');
  await press(renderer, 'cell-rename');
  await flush();
  expect(sent[1]).toEqual({method: 'POST', path: '/v1/admin/cells/2/name', body: JSON.stringify({name: 'ams-main'})});

  await press(renderer, 'manage-1');
  expect(hasTestId(renderer, 'cell-name')).toBe(true); // у первой имя меняется так же
  expect(hasTestId(renderer, 'cell-test')).toBe(true);
  await typeInto(renderer, 'cell-name', 'home-main');
  await press(renderer, 'cell-rename');
  await flush();
  expect(sent[sent.length - 1]).toEqual({method: 'POST', path: '/v1/admin/cells/1/name', body: JSON.stringify({name: 'home-main'})});
  await act(async () => renderer.unmount());
});

test('управление ячейкой: у первой нет ключа почты и продолжения, у ячейки с ошибкой продолжение есть', async () => {
  mockServer('admin');
  const {state} = withServers();
  state.cells = {cells: [...TWO_CELLS.cells, FAILED_CELL]} as unknown as typeof TWO_CELLS;
  const sent = withTools();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);

  await press(renderer, 'manage-1');
  expect(hasTestId(renderer, 'cell-mailkey')).toBe(false);
  expect(hasTestId(renderer, 'cell-resume')).toBe(false);
  expect(textOf(renderer.toJSON())).toContain('на главном экране');

  await press(renderer, 'manage-3');
  expect(textOf(renderer.toJSON())).toContain('Ячейка «vampn_3»');
  expect(hasTestId(renderer, 'cell-resume')).toBe(true);
  await press(renderer, 'cell-resume');
  expect(sent).toEqual([]);
  await confirmLast(alert, 'Продолжить');
  expect(sent).toEqual([{method: 'POST', path: '/v1/admin/cells/3/resume'}]);
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

test('управление ячейкой: отказ vampn показан с причиной, ответ vampn виден как есть', async () => {
  mockServer('admin');
  withServers();
  withTools({
    'POST /v1/admin/cells/2/mailkey': {status: 502, body: {error: 'command_failed', message: 'не достучался до сервера ячейки 2 (ни по туннелю, ни по IP)'}},
    'POST /v1/admin/cells/2/sync': {body: {ok: true, text: 'сервер: 198.51.100.9:51820'}},
  });
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);
  await press(renderer, 'manage-2');
  await press(renderer, 'cell-mailkey');
  await flush();
  expect(textOf(renderer.toJSON())).toContain('не достучался до сервера ячейки 2');
  await press(renderer, 'cell-sync');
  await flush();
  const tree = textOf(renderer.toJSON());
  expect(tree).toContain('сервер: 198.51.100.9:51820');
  expect(tree).not.toContain('не достучался до сервера ячейки 2'); // новая команда сбросила прежнюю ошибку
  await act(async () => renderer.unmount());
});

test('обычному пользователю управление серверами не показывается', async () => {
  const log = mockServer('user');
  withServers();
  const renderer = await mount();
  await signIn(renderer);
  expect(hasTestId(renderer, 'tools')).toBe(false);
  expect(hasTestId(renderer, 'manage-1')).toBe(false);
  expect(log.some(call => call.path.startsWith('/v1/admin'))).toBe(false);
  await act(async () => renderer.unmount());
});

test('перенос людей: список по ячейкам, выбор, поиск, подтверждение, потом запрос', async () => {
  mockServer('admin');
  withServers();
  const sent = withTools();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);

  await press(renderer, 'tools');
  await press(renderer, 'tool-move');
  await flush();
  expect(sent).toEqual([{method: 'GET', path: '/v1/admin/cells/users'}]);
  // по умолчанию куда переносят - первая ячейка: её людей в списке нет
  let tree = textOf(renderer.toJSON());
  expect(tree).toContain('petr');
  expect(tree).not.toContain('ivan');

  await press(renderer, 'move-cell-2');
  tree = textOf(renderer.toJSON());
  expect(tree).toContain('ivan');
  expect(tree).toContain('anna');
  expect(tree).not.toContain('petr');
  expect(stateOf(renderer, 'move-run').disabled).toBe(true); // никто не выбран

  await press(renderer, 'move-user-ivan');
  await press(renderer, 'move-user-anna');
  expect(textOf(renderer.toJSON())).toContain('Перенести: 2');
  await typeInto(renderer, 'move-search', 'ANNA@');
  tree = textOf(renderer.toJSON());
  expect(tree).toContain('anna');
  expect(tree).not.toContain('ivan');

  await press(renderer, 'move-run');
  expect(lastAlert(alert)[0]).toContain('Перенести в «vampn_2»');
  expect(lastAlert(alert)[1]).toContain('ivan, anna');
  expect(lastAlert(alert)[1]).toContain('старый перестанет работать');
  expect(sent).toHaveLength(1); // без подтверждения запроса нет
  await confirmLast(alert, 'Перенести');
  expect(sent[1]).toEqual({method: 'POST', path: '/v1/admin/cells/move', body: JSON.stringify({names: ['ivan', 'anna'], cell: 2, confirm: true})});
  expect(sent[2]).toEqual({method: 'GET', path: '/v1/admin/cells/users'}); // список перечитан
  expect(textOf(renderer.toJSON())).toContain('Перенести'); // выбор сброшен
  expect(stateOf(renderer, 'move-run').disabled).toBe(true);
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

test('спасение отвалившихся: сначала показать, кого перенесут; перенос по-настоящему только после этого и с подтверждением', async () => {
  mockServer('admin');
  withServers();
  const sent = withTools({
    'POST /v1/admin/cells/rescue': {body: {ok: true, dry: true, text: 'ПОЛЬЗОВАТЕЛЬ ЯЧЕЙКА ПРИЧИНА\nivan 2 ни разу не подключался\nотвалившихся: 1 (порог 3 ч)'}},
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);
  await press(renderer, 'tools');
  await press(renderer, 'tool-rescue');

  expect(hasTestId(renderer, 'rescue-run')).toBe(false); // пока не смотрели, переноса нет
  await typeInto(renderer, 'rescue-hours', 'abc');
  expect(textOf(renderer.toJSON())).toContain('целое число часов от 1 до 720');
  expect(stateOf(renderer, 'rescue-dry').disabled).toBe(true);
  await typeInto(renderer, 'rescue-hours', '3');
  await press(renderer, 'rescue-dry');
  await flush();
  expect(sent).toEqual([{method: 'POST', path: '/v1/admin/cells/rescue', body: JSON.stringify({cell: 1, hours: 3, dry: true, confirm: false})}]);
  expect(textOf(renderer.toJSON())).toContain('ivan 2 ни разу не подключался');
  expect(hasTestId(renderer, 'rescue-run')).toBe(true);

  // изменили порог - пробный запуск устарел, переноса снова нет
  await typeInto(renderer, 'rescue-hours', '4');
  expect(hasTestId(renderer, 'rescue-run')).toBe(false);
  await typeInto(renderer, 'rescue-hours', '3');
  await press(renderer, 'rescue-dry');
  await flush();
  expect(hasTestId(renderer, 'rescue-run')).toBe(true);

  await press(renderer, 'rescue-run');
  expect(lastAlert(alert)[0]).toContain('Перенести отвалившихся');
  expect(lastAlert(alert)[1]).toContain('новый ключ');
  expect(sent).toHaveLength(2);
  await confirmLast(alert, 'Перенести');
  expect(sent[2]).toEqual({method: 'POST', path: '/v1/admin/cells/rescue', body: JSON.stringify({cell: 1, hours: 3, dry: false, confirm: true})});
  expect(hasTestId(renderer, 'rescue-run')).toBe(false); // повторить перенос вслепую нельзя
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

test('усыновление сервера: плохой IP и порог не уходят, остальное - после подтверждения', async () => {
  mockServer('admin');
  withServers();
  const sent = withTools();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);
  await press(renderer, 'tools');
  await press(renderer, 'tool-adopt');

  await typeInto(renderer, 'adopt-ip', '10.0.0.5');
  await press(renderer, 'adopt-run');
  expect(textOf(renderer.toJSON())).toContain('Нужен IPv4 сервера из интернета');
  await typeInto(renderer, 'adopt-ip', '8.8.8.8');
  await typeInto(renderer, 'adopt-hours', '0');
  await press(renderer, 'adopt-run');
  expect(textOf(renderer.toJSON())).toContain('Порог: целое число часов');
  expect(alert).not.toHaveBeenCalled();
  expect(sent).toEqual([]);

  await typeInto(renderer, 'adopt-hours', '');
  await press(renderer, 'adopt-run');
  expect(lastAlert(alert)[0]).toContain('Принять сервер как ячейку');
  expect(lastAlert(alert)[1]).toContain('8.8.8.8');
  expect(lastAlert(alert)[1]).toContain('vampn init');
  expect(sent).toEqual([]);
  await confirmLast(alert, 'Принять');
  expect(sent).toEqual([{method: 'POST', path: '/v1/admin/cells/adopt', body: JSON.stringify({ip: '8.8.8.8', rescue: true, confirm: true})}]);

  await pickSegment(renderer, 'Никого не переносить');
  expect(hasTestId(renderer, 'adopt-hours')).toBe(false);
  await press(renderer, 'adopt-run');
  expect(lastAlert(alert)[1]).toContain('никто не переносит');
  await confirmLast(alert, 'Принять');
  expect(sent[1]).toEqual({method: 'POST', path: '/v1/admin/cells/adopt', body: JSON.stringify({ip: '8.8.8.8', rescue: false, confirm: true})});
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

test('общие действия: списки и копии везде, скрипт на серверы с подтверждением, настройки сервера', async () => {
  mockServer('admin');
  withServers();
  const sent = withTools();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);
  await press(renderer, 'tools');
  expect(textOf(renderer.toJSON())).toContain('Управление серверами');

  await press(renderer, 'tool-users-all');
  await flush();
  await press(renderer, 'tool-mirror-all');
  await flush();
  expect(sent).toEqual([
    {method: 'POST', path: '/v1/admin/cells/0/users'},
    {method: 'POST', path: '/v1/admin/cells/0/mirror'},
  ]);

  await press(renderer, 'tool-deploy');
  expect(lastAlert(alert)[0]).toContain('Разослать скрипт');
  expect(sent).toHaveLength(2);
  await confirmLast(alert, 'Разослать');
  expect(sent[2]).toEqual({method: 'POST', path: '/v1/admin/deploy'});

  await press(renderer, 'tool-snapshot');
  expect(textOf(renderer.toJSON())).toContain('Настройки VPN-сервера');
  await press(renderer, 'snapshot-run');
  await flush();
  expect(sent[3]).toEqual({method: 'GET', path: '/v1/admin/snapshot'});
  expect(textOf(renderer.toJSON())).toContain('AmneziaWG порт 51820');
  await press(renderer, 'tools-back');
  expect(textOf(renderer.toJSON())).toContain('Управление серверами');
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

// ---------- люди: выбор ячейки при добавлении, сервер пользователя, проверка почты и тревоги (только суперадмин) ----------
const PEOPLE = [
  {id: 1, name: 'ivan', email: 'ivan@example.com', role: 'user', active: true, revoked_at: null, revoked_reason: null, created_at: '2026-01-01T00:00:00Z'},
];
const FULL_CELL = {cell: 4, name: 'vampn_4', ip: '198.51.100.40', users: 100, limit: 100, handshake: '1s', state: 'активна', bots: false};

/** Подменяет точки «людей» и почты и записывает всё, что приложение туда отправило (поверх withServers). */
function withPeople(opts: {create?: {status?: number; body: unknown}; mail?: Record<string, {status?: number; body: unknown}>; cellsFail?: boolean} = {}) {
  const fetchMock = (globalThis as unknown as {fetch: jest.Mock}).fetch;
  const wrapped = fetchMock.getMockImplementation()!;
  const sent: {method: string; path: string; body?: string}[] = [];
  const reply = (body: unknown, status = 200) => ({ok: status < 300, status, text: async () => JSON.stringify(body), headers: {get: () => null}});
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const path = String(url).replace('https://vamp.new.litewms.ru', '');
    const method = init?.method ?? 'GET';
    const body = init?.body === undefined ? undefined : String(init.body);
    if (opts.cellsFail && path === '/v1/admin/cells') {
      return reply({error: 'command_failed', message: 'vampn не ответил'}, 500);
    }
    if (path === '/v1/admin/users') {
      if (method === 'GET') {
        return reply({users: PEOPLE});
      }
      sent.push({method, path, body});
      return reply(opts.create?.body ?? {id: 9, note: 'ключ придёт на почту в течение минуты после синхронизации со списком vampn'}, opts.create?.status ?? 200);
    }
    if (path.startsWith('/v1/admin/events')) {
      return reply({events: []});
    }
    if (path === '/v1/admin/cells/users') {
      sent.push({method, path});
      return reply({users: CELL_USERS, text: ''});
    }
    if (path === '/v1/admin/cells/move') {
      sent.push({method, path, body});
      return reply({ok: true, text: 'ivan перенесён в ячейку 2'});
    }
    if (/^\/v1\/admin\/mail\/(test|alert)$/.test(path)) {
      sent.push({method, path});
      const o = opts.mail?.[path];
      return reply(o?.body ?? (path.endsWith('test') ? {ok: true, to: 'me@example.com', text: 'письмо отправлено'} : {ok: true, text: ''}), o?.status ?? 200);
    }
    return wrapped(url, init);
  });
  return sent;
}

async function openUsers(renderer: ReactTestRenderer.ReactTestRenderer) {
  await press(renderer, 'tab-users');
  await flush();
}

const rowDisabled = (renderer: ReactTestRenderer.ReactTestRenderer, id: string) =>
  renderer.root.findAll(node => node.props.testID === id && node.props.accessibilityState?.disabled === true).length > 0;

test('добавление пользователя: список ячеек, «автоматически» по умолчанию, выбранная ячейка уходит в запросе, занятые недоступны', async () => {
  mockServer('admin');
  const {state} = withServers();
  state.cells = {cells: [...TWO_CELLS.cells, FAILED_CELL, FULL_CELL]} as unknown as typeof state.cells;
  const sent = withPeople();
  const renderer = await mount();
  await signIn(renderer);
  await openUsers(renderer);
  await press(renderer, 'add-user');
  await flush();

  const tree = textOf(renderer.toJSON());
  expect(tree).toContain('В какой сервер положить');
  expect(tree).toContain('Автоматически');
  expect(tree).toContain('vampn_2');
  expect(tree).toContain('людей 0 из 1000');
  expect(tree).toContain('203.0.113.7');
  expect(tree).toContain('нет места'); // vampn_4 заполнена
  expect(rowDisabled(renderer, 'new-cell-3')).toBe(true); // ячейка с ошибкой
  expect(rowDisabled(renderer, 'new-cell-4')).toBe(true);
  expect(rowDisabled(renderer, 'new-cell-2')).toBe(false);
  expect(() => byTestId(renderer, 'new-cell-3', 'onPress')).toThrow();

  await typeInto(renderer, 'new-name', 'newbie');
  await typeInto(renderer, 'new-email', 'New@Example.com');
  await press(renderer, 'new-save'); // ничего не выбирали: автоматически
  await flush();
  expect(sent[0]).toEqual({method: 'POST', path: '/v1/admin/users', body: JSON.stringify({name: 'newbie', email: 'new@example.com', role: 'user', cell: 0})});
  expect(textOf(renderer.toJSON())).toContain('ключ придёт на почту');

  await press(renderer, 'new-cell-2');
  await typeInto(renderer, 'new-name', 'second');
  await typeInto(renderer, 'new-email', 'second@example.com');
  await press(renderer, 'new-save');
  await flush();
  expect(sent[1]).toEqual({method: 'POST', path: '/v1/admin/users', body: JSON.stringify({name: 'second', email: 'second@example.com', role: 'user', cell: 2})});
  await act(async () => renderer.unmount());
});

test('добавление пользователя: ошибка vampn показана с причиной, форма остаётся', async () => {
  mockServer('admin');
  withServers();
  withPeople({create: {status: 500, body: {error: 'command_failed', message: 'ячейка 2 не готова или её нет (vampn cells)'}}});
  const renderer = await mount();
  await signIn(renderer);
  await openUsers(renderer);
  await press(renderer, 'add-user');
  await flush();
  await typeInto(renderer, 'new-name', 'newbie');
  await typeInto(renderer, 'new-email', 'n@example.com');
  await press(renderer, 'new-cell-2');
  await press(renderer, 'new-save');
  await flush();
  expect(textOf(renderer.toJSON())).toContain('ячейка 2 не готова');
  expect(byTestId(renderer, 'new-name', 'onChangeText').props.value).toBe('newbie');
  await act(async () => renderer.unmount());
});

test('добавление пользователя: список ячеек не загрузился - запрос уходит как раньше, без номера', async () => {
  mockServer('admin');
  withServers();
  const sent = withPeople({cellsFail: true});
  const renderer = await mount();
  await signIn(renderer);
  await openUsers(renderer);
  await press(renderer, 'add-user');
  await flush();
  expect(textOf(renderer.toJSON())).toContain('Список ячеек не загрузился');
  await typeInto(renderer, 'new-name', 'newbie');
  await typeInto(renderer, 'new-email', 'n@example.com');
  await press(renderer, 'new-save');
  await flush();
  expect(sent[0].body).toBe(JSON.stringify({name: 'newbie', email: 'n@example.com', role: 'user'}));
  await act(async () => renderer.unmount());
});

test('добавление пользователя: нет готовой ячейки с местом - добавить нельзя', async () => {
  mockServer('admin');
  const {state} = withServers();
  state.cells = {cells: [FAILED_CELL, FULL_CELL]} as unknown as typeof state.cells;
  const sent = withPeople();
  const renderer = await mount();
  await signIn(renderer);
  await openUsers(renderer);
  await press(renderer, 'add-user');
  await flush();
  expect(stateOf(renderer, 'new-save').disabled).toBe(true);
  expect(sent).toEqual([]);
  await act(async () => renderer.unmount());
});

test('карточка пользователя: на каком он сервере, перенос в другую ячейку с подтверждением', async () => {
  mockServer('admin');
  withServers();
  const sent = withPeople();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const renderer = await mount();
  await signIn(renderer);
  await openUsers(renderer);
  await press(renderer, 'user-ivan');
  await flush();
  expect(sent).toEqual([]); // пока не спросили, про ячейки ничего не запрашивается
  await press(renderer, 'user-move-open');
  await flush();

  expect(sent).toEqual([{method: 'GET', path: '/v1/admin/cells/users'}]);
  const tree = textOf(renderer.toJSON());
  expect(tree).toContain('Сейчас в ячейке «vampn» (№1).');
  expect(tree).toContain('сейчас здесь');
  expect(rowDisabled(renderer, 'one-cell-1')).toBe(true); // туда же переносить нельзя
  expect(stateOf(renderer, 'one-move').disabled).toBe(true); // ячейку не выбрали

  await press(renderer, 'one-cell-2');
  await press(renderer, 'one-move');
  expect(lastAlert(alert)[0]).toContain('Перенести «ivan» в «vampn_2»');
  expect(lastAlert(alert)[1]).toContain('старый перестанет работать');
  expect(sent).toHaveLength(1); // без подтверждения запроса на перенос нет
  await confirmLast(alert, 'Перенести');
  expect(sent[1]).toEqual({method: 'POST', path: '/v1/admin/cells/move', body: JSON.stringify({names: ['ivan'], cell: 2, confirm: true})});
  expect(textOf(renderer.toJSON())).toContain('Сейчас в ячейке «vampn_2» (№2).');
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

test('проверка почты и тревоги: тестовое письмо уходит на почту суперадмина, адрес из приложения не задаётся', async () => {
  mockServer('admin');
  withServers();
  const sent = withPeople();
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);
  await openUsers(renderer);

  await press(renderer, 'mail-test');
  await flush();
  expect(sent).toEqual([{method: 'POST', path: '/v1/admin/mail/test'}]); // без тела: адрес берёт сервер из сессии
  expect(textOf(renderer.toJSON())).toContain('Тестовое письмо отправлено на me@example.com');

  await press(renderer, 'mail-alert');
  await flush();
  expect(sent[1]).toEqual({method: 'POST', path: '/v1/admin/mail/alert'});
  expect(textOf(renderer.toJSON())).toContain('Письмо-тревога отправлено');
  await act(async () => renderer.unmount());
});

test('проверка почты: ограничение «раз в минуту» и сбой vampn показаны с причиной', async () => {
  mockServer('admin');
  withServers();
  withPeople({
    mail: {
      '/v1/admin/mail/test': {status: 429, body: {error: 'locked', message: 'проверку можно запускать раз в минуту'}},
      '/v1/admin/mail/alert': {status: 500, body: {error: 'command_failed', message: 'не отправилось: SMTP отказал'}},
    },
  });
  const renderer = await mount();
  await signIn(renderer);
  await openServer(renderer);
  await openUsers(renderer);
  await press(renderer, 'mail-test');
  await flush();
  expect(textOf(renderer.toJSON())).toContain('раз в минуту');
  await press(renderer, 'mail-alert');
  await flush();
  expect(textOf(renderer.toJSON())).toContain('SMTP отказал');
  await act(async () => renderer.unmount());
});

// ---------- подписка ----------
const SUB_ORDER = {
  id: 77,
  account: 'amber-fox',
  months: 3,
  amount: 600,
  status: 'created',
  requisites: {bank: 'Т-Банк', holder: 'Анна П.', card: '2200700012345678', phone: '+79123456789'},
  receipt: false,
  created_at: '2026-12-09T10:00:00Z',
  receipt_at: null,
  period_from: null,
  period_until: null,
  checked_at: null,
  reject_reason: null,
};
const pending = {email: 'new@example.com', role: 'user', accounts: [{name: 'amber-fox', role: 'user', subscription: {state: 'pending', paid_until: null, exempt: false}}]};
const paidUser = {email: 'new@example.com', role: 'user', accounts: [{name: 'amber-fox', role: 'user', subscription: {state: 'active', paid_until: '2027-03-09T10:00:00Z', exempt: false}}]};

test('покупка с экрана входа: тариф, код на почту, реквизиты, скриншот чека - и приложение открывается', async () => {
  let paid = false;
  const log = mockServer('user', {
    'POST /v1/buy/request': {body: {ok: true}},
    'POST /v1/buy/verify': {body: {token: 'tok-new', expires_at: '2099-01-01T00:00:00Z', user: pending}},
    'GET /v1/me': () => ({body: paid ? paidUser : pending}),
    'POST /v1/orders': {body: SUB_ORDER},
    'POST /v1/orders/77/receipt': () => {
      paid = true;
      return {body: {order: {...SUB_ORDER, status: 'receipt_uploaded', receipt: true}, note: 'ключ отправлен на почту', user: paidUser}};
    },
  });
  const renderer = await mount();
  await act(async () => {
    byTestId(renderer, 'login-new', 'onPress').props.onPress();
  });
  await press(renderer, 'login-who-next');
  expect(textOf(renderer.toJSON())).toContain('Введите почту, пришлём на неё код');
  await act(async () => {
    byTestId(renderer, 'login-email', 'onChangeText').props.onChangeText('new@example.com');
  });
  await typeInto(renderer, 'login-password', PASSWORD);
  await act(async () => {
    byTestId(renderer, 'login-send', 'onPress').props.onPress();
  });
  await flush();
  expect(log.some(c => c.path === '/v1/buy/request' && c.body?.includes('new@example.com'))).toBe(true);
  await act(async () => {
    byTestId(renderer, 'login-code', 'onChangeText').props.onChangeText('4821');
  });
  await flush();
  await flush();
  // почта подтверждена, ключа ещё нет: выбор «подписка или ключ друга», а не приложение
  expect(textOf(renderer.toJSON())).toContain('180 ₽');
  await act(async () => {
    byTestId(renderer, 'pick-plans', 'onPress').props.onPress();
  });
  await act(async () => {
    byTestId(renderer, 'plan-3', 'onPress').props.onPress();
  });
  await flush();
  expect(log.some(c => c.path === '/v1/orders' && c.body === JSON.stringify({months: 3, kind: 'transfer'}))).toBe(true);
  expect(hasTestId(renderer, 'tab-settings')).toBe(false);
  const shown = textOf(renderer.toJSON());
  expect(shown).toContain('600 ₽');
  expect(shown).toContain('+7 912 345-67-89');
  // нажатие на номер копирует его, соседняя вкладка показывает карту
  const {setString} = jest.requireMock('@react-native-clipboard/clipboard');
  await act(async () => {
    byTestId(renderer, 'pay-phone-copy', 'onPress').props.onPress();
  });
  expect(setString).toHaveBeenLastCalledWith('+79123456789');
  await act(async () => {
    segmentedWith(renderer, 'card').props.onChange('card');
  });
  expect(textOf(renderer.toJSON())).toContain('2200 7000 1234 5678');
  await act(async () => {
    byTestId(renderer, 'pay-card-copy', 'onPress').props.onPress();
  });
  expect(setString).toHaveBeenLastCalledWith('2200700012345678');
  jest.requireMock('react-native-image-picker').launchImageLibrary.mockResolvedValueOnce({
    assets: [{base64: 'iVBORw0KGgo=', type: 'image/png', uri: 'file:///receipt.png', fileSize: 8}],
  });
  await act(async () => {
    byTestId(renderer, 'receipt-pick', 'onPress').props.onPress();
  });
  await flush();
  await act(async () => {
    byTestId(renderer, 'receipt-upload', 'onPress').props.onPress();
  });
  await flush();
  await flush();
  const upload = log.find(c => c.path === '/v1/orders/77/receipt');
  expect(upload?.body).toBe(JSON.stringify({image: 'iVBORw0KGgo=', mime: 'image/png'}));
  expect(upload?.auth).toBe('Bearer tok-new');
  expect(textOf(renderer.toJSON())).toContain('Ключ готов');
  expect(textOf(renderer.toJSON())).toContain('Ключ отправлен на почту');
  await act(async () => {
    byTestId(renderer, 'purchase-done', 'onPress').props.onPress();
  });
  await flush();
  expect(hasTestId(renderer, 'tab-settings')).toBe(true);                 // приложение открылось
  expect(hasTestId(renderer, 'purchase-screen')).toBe(false);
  await act(async () => renderer.unmount());
});

const loggedPending = (redeem: unknown, opened: () => boolean) => ({
  'POST /v1/auth/verify': {body: {token: 'tok-new', expires_at: '2099-01-01T00:00:00Z', user: pending}},
  'GET /v1/me': () => ({body: opened() ? paidUser : pending}),
  'POST /v1/codes/redeem': redeem,
});

test('код доступа вместо оплаты: ошибка видна и код остаётся в поле, верный код открывает приложение', async () => {
  let opened = false;
  const log = mockServer('user', loggedPending((body: unknown) => {
    if ((body as {code: string}).code !== 'VAMP-7K2M-9QXD') {
      return {status: 404, body: {error: 'not_found', message: 'такого кода нет: проверьте, как он написан'}};
    }
    opened = true;
    return {body: {months: null, note: 'ключ отправлен на почту', user: paidUser}};
  }, () => opened) as never);
  const renderer = await mount();
  await signIn(renderer);
  await press(renderer, 'pick-code');
  await typeInto(renderer, 'access-code', 'VAMP-0000-0000');
  await press(renderer, 'access-code-send');
  await flush();
  expect(textOf(renderer.toJSON()).toLowerCase()).toContain('такого кода нет');
  expect(propOf(renderer, 'access-code', 'value')).toBe('VAMP-0000-0000');
  await typeInto(renderer, 'access-code', ' VAMP-7K2M-9QXD ');
  expect(textOf(renderer.toJSON()).toLowerCase()).not.toContain('такого кода нет');
  await press(renderer, 'access-code-send');
  await flush();
  expect(log.filter(c => c.path === '/v1/codes/redeem').map(c => c.body)).toEqual([JSON.stringify({code: 'VAMP-0000-0000'}), JSON.stringify({code: 'VAMP-7K2M-9QXD'})]);
  expect(textOf(renderer.toJSON())).toContain('Ключ готов');
  await press(renderer, 'purchase-done');
  await flush();
  expect(hasTestId(renderer, 'tab-settings')).toBe(true);
  expect(log.some(c => c.path === '/v1/orders')).toBe(false);
  await act(async () => renderer.unmount());
});

test('вход и регистрация: «Назад» на каждом шаге, переход туда и обратно с той же почтой', async () => {
  mockServer('user', {'POST /v1/buy/request': {body: {ok: true}}});
  const renderer = await mount();
  expect(hasTestId(renderer, 'login-prev')).toBe(false);
  await press(renderer, 'login-new');
  await press(renderer, 'login-who-next');
  await typeInto(renderer, 'login-email', 'me@example.com');
  await press(renderer, 'login-to-enter');
  expect(hasTestId(renderer, 'login-forgot')).toBe(true);
  expect(propOf(renderer, 'login-email', 'value')).toBe('me@example.com');
  await press(renderer, 'login-to-new');
  await press(renderer, 'login-who-next');
  expect(hasTestId(renderer, 'step-path')).toBe(true);
  await fillLogin(renderer);
  expect(hasTestId(renderer, 'login-code')).toBe(true);
  await press(renderer, 'login-prev');
  expect(propOf(renderer, 'login-email', 'value')).toBe('me@example.com');
  await press(renderer, 'login-prev');
  expect(hasTestId(renderer, 'login-bat')).toBe(true);
  await press(renderer, 'login-prev');
  expect(hasTestId(renderer, 'login-new')).toBe(true);
  await act(async () => renderer.unmount());
});

test('код доступа с первого экрана: после подтверждения почты доступ открывается сам', async () => {
  let opened = false;
  const log = mockServer('user', {
    ...loggedPending(() => {
      opened = true;
      return {body: {months: 3, note: 'ключ отправлен на почту', user: paidUser}};
    }, () => opened),
    'POST /v1/buy/request': {body: {ok: true}},
  } as never);
  const renderer = await mount();
  await press(renderer, 'login-invite');
  await typeInto(renderer, 'access-code', 'VAMP-7K');
  await press(renderer, 'access-code-next');
  expect(textOf(renderer.toJSON())).toContain('Проверьте код');
  await typeInto(renderer, 'access-code', 'vamp 7k2m 9qxd');
  await press(renderer, 'access-code-next');
  await press(renderer, 'login-who-next');
  expect(textOf(renderer.toJSON())).toContain('Подтвердите почту, и доступ откроется');
  await press(renderer, 'login-prev');
  await press(renderer, 'login-prev');
  expect(propOf(renderer, 'access-code', 'value')).toBe('vamp 7k2m 9qxd');
  await press(renderer, 'access-code-next');
  await press(renderer, 'login-who-next');
  await fillLogin(renderer);
  await typeCode(renderer);
  await flush();
  expect(log.filter(c => c.path === '/v1/codes/redeem').map(c => c.body)).toEqual([JSON.stringify({code: 'vamp 7k2m 9qxd'})]);
  expect(textOf(renderer.toJSON())).toContain('Ключ готов');
  await act(async () => renderer.unmount());
});

test('код доступа с первого экрана: у кого ключ уже есть, тому код продлевает подписку', async () => {
  const log = mockServer('user', {
    'POST /v1/auth/verify': {body: {token: 'tok-1', expires_at: '2099-01-01T00:00:00Z', user: paidUser}},
    'GET /v1/me': {body: paidUser},
    'POST /v1/codes/redeem': {body: {months: 3, note: '', user: paidUser}},
  });
  const renderer = await mount();
  await press(renderer, 'login-invite');
  await typeInto(renderer, 'access-code', 'VAMP-7K2M-9QXD');
  await press(renderer, 'access-code-next');
  await press(renderer, 'login-who-next');
  await press(renderer, 'login-to-enter');
  await fillLogin(renderer);
  await flush();
  await flush();
  expect(log.filter(c => c.path === '/v1/codes/redeem')).toHaveLength(1);
  expect(textOf(renderer.toJSON())).toContain('Подписка продлена');
  await press(renderer, 'purchase-done');
  expect(hasTestId(renderer, 'purchase-screen')).toBe(false);
  await act(async () => renderer.unmount());
});

test('код доступа: брошенный на первом экране код потом сам не срабатывает', async () => {
  const log = mockServer('user', loggedPending({status: 500, body: {}}, () => false) as never);
  const renderer = await mount();
  await press(renderer, 'login-invite');
  await typeInto(renderer, 'access-code', 'VAMP-7K2M-9QXD');
  await press(renderer, 'access-code-next');
  await press(renderer, 'login-prev');
  await press(renderer, 'login-prev');
  await signIn(renderer);
  expect(hasTestId(renderer, 'pick-plans')).toBe(true);
  expect(log.some(c => c.path === '/v1/codes/redeem')).toBe(false);
  await act(async () => renderer.unmount());
});

test('код доступа: с тарифов «Назад» возвращает к тарифам; прежний сервер без кодов объясняет причину', async () => {
  mockServer('user', loggedPending({status: 404, body: {error: 'http_404', message: 'Not Found'}}, () => false) as never);
  const renderer = await mount();
  await signIn(renderer);
  await press(renderer, 'pick-plans');
  await press(renderer, 'plans-code');
  await typeInto(renderer, 'access-code', 'VAMP-7K2M-9QXD');
  await press(renderer, 'access-code-send');
  await flush();
  expect(textOf(renderer.toJSON())).toContain('Коды доступа пока не работают');
  await press(renderer, 'purchase-back');
  expect(hasTestId(renderer, 'plan-3')).toBe(true);
  expect(textOf(renderer.toJSON())).not.toContain('пока не работают');
  await act(async () => renderer.unmount());
});

test('старый свой сервер без входа для новых людей: код уходит прежним путём', async () => {
  const missing = {status: 404, body: {error: 'http_404', message: 'Not Found'}};
  const log = mockServer('user', {'POST /v1/buy/request': missing, 'POST /v1/buy/verify': missing, 'POST /v1/auth/login': missing});
  const renderer = await mount();
  await signIn(renderer);
  await typeCode(renderer);
  expect(log.some(c => c.path === '/v1/auth/request')).toBe(true);
  expect(log.some(c => c.path === '/v1/auth/verify')).toBe(true);
  expect(log.some(c => c.path === '/v1/buy/verify')).toBe(false);
  expect(hasTestId(renderer, 'tab-service')).toBe(true);
  await act(async () => renderer.unmount());
});

test('неверный код: поле очищается, причина на экране, вход не открывается', async () => {
  mockServer('user', {'POST /v1/auth/verify': {status: 401, body: {error: 'bad_code', message: 'Код не подошёл'}}});
  const renderer = await mount();
  await press(renderer, 'login-new');
  await press(renderer, 'login-who-next');
  await fillLogin(renderer);
  await typeCode(renderer);
  expect(propOf(renderer, 'login-code', 'value')).toBe('');
  expect(textOf(renderer.toJSON())).toContain('Код не подошёл');
  expect(hasTestId(renderer, 'tab-service')).toBe(false);
  await act(async () => renderer.unmount());
});

test('после покупки «Подключиться» открывает главный экран и сразу включает VPN', async () => {
  let paid = false;
  mockServer('user', {
    'POST /v1/auth/verify': {body: {token: 'tok-new', expires_at: '2099-01-01T00:00:00Z', user: pending}},
    'GET /v1/me': () => ({body: paid ? paidUser : pending}),
    'POST /v1/orders': {body: SUB_ORDER},
    'POST /v1/orders/77/receipt': () => {
      paid = true;
      return {body: {order: SUB_ORDER, note: 'ключ отправлен на почту', user: paidUser}};
    },
    'POST /v1/keys/amber-fox/link': {body: {link: 'vpn://x', conf: '[Interface]'}},
  });
  const tunnel = {
    prepare: jest.fn(async () => true),
    connect: jest.fn(async () => undefined),
    disconnect: jest.fn(async () => undefined),
    status: jest.fn(async () => JSON.stringify({state: 'down', handshake: 0, rx: 0, tx: 0, error: '', name: ''})),
    log: jest.fn(async () => ''),
  };
  mockTunnelModule = tunnel;
  try {
    const renderer = await mount();
    await signIn(renderer);
    await act(async () => {
      byTestId(renderer, 'pick-plans', 'onPress').props.onPress();
    });
    await act(async () => {
      byTestId(renderer, 'plan-3', 'onPress').props.onPress();
    });
    await flush();
    jest.requireMock('react-native-image-picker').launchImageLibrary.mockResolvedValueOnce({
      assets: [{base64: 'iVBORw0KGgo=', type: 'image/png', uri: 'file:///receipt.png', fileSize: 8}],
    });
    await act(async () => {
      byTestId(renderer, 'receipt-pick', 'onPress').props.onPress();
    });
    await flush();
    await act(async () => {
      byTestId(renderer, 'receipt-upload', 'onPress').props.onPress();
    });
    await flush();
    expect(tunnel.connect).not.toHaveBeenCalled();
    await act(async () => {
      byTestId(renderer, 'purchase-done', 'onPress').props.onPress();
    });
    await flush();
    await flush();
    await flush();
    expect(tunnel.connect).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  } finally {
    mockTunnelModule = null;
  }
});

test('ключ без подписки: ответ 402 открывает окно выбора подписки и оплаты', async () => {
  const unpaid = {email: 'me@example.com', role: 'user', accounts: [{name: 'griga', role: 'user', subscription: {state: 'suspended', paid_until: null, exempt: false}}]};
  const log = mockServer('user', {
    'POST /v1/auth/verify': {body: {token: 'tok-1', expires_at: '2099-01-01T00:00:00Z', user: unpaid}},
    'GET /v1/me': {body: unpaid},
    'POST /v1/keys/griga/link': {status: 402, body: {error: 'subscription_required', message: 'нужна подписка', name: 'griga', state: 'suspended'}},
    'POST /v1/keys/griga/reissue': {status: 402, body: {error: 'subscription_required', message: 'нужна подписка', name: 'griga', state: 'suspended'}},
  });
  const renderer = await mount();
  await signIn(renderer);
  expect(hasTestId(renderer, 'purchase-screen')).toBe(false);              // вход есть, приложение открыто
  await act(async () => {
    byTestId(renderer, 'tab-settings', 'onPress').props.onPress();
  });
  expect(textOf(renderer.toJSON())).toContain('Ключ отключён');
  await act(async () => {
    byTestId(renderer, 'tab-keys', 'onPress').props.onPress();
  });
  await flush();
  await press(renderer, 'more-griga');
  await act(async () => {
    byTestId(renderer, 'key-link-griga', 'onPress').props.onPress();          // «показать ключ» -> сервер ответил 402
  });
  await flush();
  expect(hasTestId(renderer, 'purchase-screen')).toBe(true);
  expect(hasTestId(renderer, 'plan-12')).toBe(true);
  await act(async () => {
    byTestId(renderer, 'purchase-close', 'onPress').props.onPress();
  });
  expect(hasTestId(renderer, 'purchase-screen')).toBe(false);
  // из личного кабинета то же окно открывается кнопкой «оплатить подписку»
  await act(async () => {
    byTestId(renderer, 'tab-settings', 'onPress').props.onPress();
  });
  await act(async () => {
    byTestId(renderer, 'pay-griga', 'onPress').props.onPress();
  });
  expect(hasTestId(renderer, 'purchase-screen')).toBe(true);
  await press(renderer, 'purchase-close');
  // экран «Подписка»: выбрал срок - второй раз его не спрашивают, счёт выставляется сразу
  await press(renderer, 'open-subscription');
  await press(renderer, 'subscribe-3');
  await flush();
  const orders = log.filter(c => c.method === 'POST' && c.path === '/v1/orders');
  expect(orders).toHaveLength(1);
  expect(JSON.parse(orders[0].body as string)).toEqual({months: 3, account: 'griga', kind: 'transfer'});
  await act(async () => renderer.unmount());
});

test('админ: оплаты - чек на проверке подтверждается; отметка «без подписки» уходит в таблицу пользователей', async () => {
  const uploaded = {...SUB_ORDER, status: 'receipt_uploaded', receipt: true, email: 'new@example.com', receipt_at: '2026-12-09T10:05:00Z'};
  const log = mockServer('admin', {
    'GET /v1/admin/orders': {body: {orders: [uploaded]}},
    'GET /v1/admin/payment-methods': {body: {methods: [{id: 3, bank: 'Т-Банк', holder_name: 'Анна П.', card_number: null, sbp_phone: '+79123456789', active: true, last_used_at: null}]}},
    'POST /v1/admin/orders/77/verify': {body: {...uploaded, status: 'verified'}},
    'GET /v1/admin/users': {body: {users: [{id: 5, name: 'legacy', email: 'legacy@example.com', role: 'user', active: true, revoked_at: null, revoked_reason: null, created_at: '2026-01-01T00:00:00Z', subscription_exempt: false, paid_until: null, subscription: {state: 'unpaid', paid_until: null, exempt: false}}]}},
    'PATCH /v1/admin/users/legacy': {body: {ok: true}},
    'GET /v1/admin/events': {body: {events: []}},
  });
  const renderer = await mount();
  await signIn(renderer);
  await act(async () => {
    byTestId(renderer, 'tab-users', 'onPress').props.onPress();
  });
  await flush();
  expect(textOf(renderer.toJSON())).toContain('подписка не оплачена');
  await act(async () => {
    byTestId(renderer, 'user-legacy', 'onPress').props.onPress();
  });
  await flush();
  await act(async () => {
    byTestId(renderer, 'user-exempt', 'onPress').props.onPress();
  });
  await flush();
  expect(log.some(c => c.method === 'PATCH' && c.path === '/v1/admin/users/legacy' && c.body === JSON.stringify({subscription_exempt: true}))).toBe(true);
  await act(async () => renderer.unmount());

  const second = await mount();
  await act(async () => {
    byTestId(second, 'tab-users', 'onPress').props.onPress();
  });
  await flush();
  const seg = second.root.findAll(n => typeof n.props.onChange === 'function' && Array.isArray(n.props.options) && n.props.options.some((o: {value: string}) => o.value === 'payments'));
  await act(async () => {
    seg[0].props.onChange('payments');
  });
  await flush();
  expect(textOf(second.toJSON())).toMatch(/№\s+77\s+·\s+amber-fox/);
  expect(textOf(second.toJSON())).toContain('чек загружен, ждёт проверки');
  await act(async () => {
    byTestId(second, 'order-77', 'onPress').props.onPress();
  });
  await act(async () => {
    byTestId(second, 'order-verify', 'onPress').props.onPress();
  });
  await flush();
  expect(log.some(c => c.method === 'POST' && c.path === '/v1/admin/orders/77/verify')).toBe(true);
  await act(async () => second.unmount());
});


test('админ: срок подписки человека - продлить, до даты, снять срок, снять подписку', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const legacy = {id: 5, name: 'legacy', email: 'legacy@example.com', role: 'user', active: true, revoked_at: null, revoked_reason: null,
    created_at: '2026-01-01T00:00:00Z', subscription_exempt: false, paid_until: '2027-01-01T00:00:00Z', subscription: {state: 'active', paid_until: '2027-01-01T00:00:00Z', exempt: false}};
  const log = mockServer('admin', {
    'GET /v1/admin/orders': {body: {orders: []}},
    'GET /v1/admin/payment-methods': {body: {methods: []}},
    'GET /v1/admin/users': {body: {users: [legacy]}},
    'PATCH /v1/admin/users/legacy': {body: {ok: true, notes: ['подписка до 01.04.2027']}},
    'GET /v1/admin/events': {body: {events: [{id: 1, name: 'legacy', event: 'subscription_changed', old_value: 'без срока', new_value: 'до 01.01.2027 03:00', source: 'app', created_at: '2026-12-21T10:00:00Z'}]}},
  });
  const renderer = await mount();
  await signIn(renderer);
  await act(async () => {
    byTestId(renderer, 'tab-users', 'onPress').props.onPress();
  });
  await flush();
  await act(async () => {
    byTestId(renderer, 'user-legacy', 'onPress').props.onPress();
  });
  await flush();
  expect(textOf(renderer.toJSON())).toContain('Срок подписки');
  const patches = () => log.filter(c => c.method === 'PATCH' && c.path === '/v1/admin/users/legacy').map(c => c.body);
  await act(async () => {
    byTestId(renderer, 'user-extend-3', 'onPress').props.onPress();
  });
  await flush();
  expect(patches()).toContain(JSON.stringify({extend_months: 3}));
  expect(textOf(renderer.toJSON())).toContain('Подписка продлена на 3 мес: подписка до 01.04.2027');
  await act(async () => {
    byTestId(renderer, 'user-until', 'onChangeText').props.onChangeText('31.13.2027');
  });
  await act(async () => {
    byTestId(renderer, 'user-until-save', 'onPress').props.onPress();
  });
  expect(textOf(renderer.toJSON())).toContain('Дата в будущем');
  await act(async () => {
    byTestId(renderer, 'user-until', 'onChangeText').props.onChangeText('31.01.2099');
  });
  await act(async () => {
    byTestId(renderer, 'user-until-save', 'onPress').props.onPress();
  });
  await flush();
  expect(patches()).toContain(JSON.stringify({paid_until: '2099-01-31'}));
  await act(async () => {
    byTestId(renderer, 'user-clear-until', 'onPress').props.onPress();
  });
  await flush();
  expect(patches()).toContain(JSON.stringify({paid_until: null}));
  await act(async () => {
    byTestId(renderer, 'user-cancel-sub', 'onPress').props.onPress();
  });
  await act(async () => {
    pressAlert(alert, 'Снять');
  });
  await flush();
  expect(patches()).toContain(JSON.stringify({cancel_subscription: true}));
  expect(textOf(renderer.toJSON())).toMatch(/срок подписки\s+·\s+приложение/);
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

// ---------- ключи: до трёх, перевыпуск с заменой, передача другу, ключ друга, Alipay ----------

function mineOf(keys: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) {
  const pool = keys.filter(k => k.in_pool !== false);
  return {limit: 3, count: pool.length, keys, incoming: [], ...extra};
}

function myKey(name: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {name, active: true, in_pool: true, state: 'exempt', created_at: new Date().toISOString(), revoked_at: null, revoked_reason: null, share: null, ...over};
}

function segmentedWith(renderer: ReactTestRenderer.ReactTestRenderer, value: string) {
  return renderer.root.findAll(
    n => typeof n.props.onChange === 'function' && Array.isArray(n.props.options) && n.props.options.some((o: {value: string}) => o.value === value),
  )[0];
}

/** Нажать кнопку в Alert с этим текстом (Alert в тестах подменён). */
function pressAlert(alert: jest.SpyInstance, text: string) {
  const buttons = alert.mock.calls[alert.mock.calls.length - 1][2] as {text: string; onPress?: () => void}[];
  buttons.find(b => b.text === text)?.onPress?.();
}

test('ключи: даты над списком, новый ключ, при трёх - выбор, какой заменить; заменённый остаётся в истории', async () => {
  let keys = [myKey('griga', {profile: 'vampn1-griga'}), myKey('old-key', {in_pool: false, active: false, created_at: '2025-11-24T10:00:00Z', revoked_at: '2025-12-01T10:00:00Z', revoked_reason: 'replaced'})];
  const log = mockServer('user', {
    'GET /v1/keys/mine': () => ({body: mineOf(keys)}),
    'POST /v1/keys/new': (body: unknown) => {
      const replace = (body as {replace?: string}).replace;
      if (replace) {
        keys = keys.map(k => (k.name === replace ? {...k, in_pool: false, active: false, revoked_reason: 'replaced'} : k));
      }
      // как на сервере: новый ключ - имя первого с номером, замена - тот же ключ перевыпущен под тем же именем
      if (!replace) {
        keys = [myKey('griga2'), ...keys];
      }
      return {body: {name: replace ?? 'griga2', note: '', replaced: replace ?? null, user: {email: 'me@example.com', role: 'user', accounts: [{name: 'griga', role: 'user'}]}}};
    },
  });
  const renderer = await mount();
  await signIn(renderer);
  await act(async () => {
    byTestId(renderer, 'tab-keys', 'onPress').props.onPress();
  });
  await flush();
  let shown = textOf(renderer.toJSON());
  expect(shown).not.toContain('заменён'); // старое - только в истории
  await press(renderer, 'key-history');
  await flush();
  shown = textOf(renderer.toJSON());
  expect(shown).toContain('1 декабря 2025');
  expect(shown).toContain('Ключ заменён новым');
  await press(renderer, 'page-back');
  await flush();
  shown = textOf(renderer.toJSON());
  expect(shown).toContain('1 из 3');
  expect(shown).toContain('vampn1-griga');               // ключ называется «ячейка-пользователь», как профиль в AmneziaVPN
  expect(shown).toContain('Ключи'); // заголовок без лозунгов
  await act(async () => {
    byTestId(renderer, 'key-new', 'onPress').props.onPress();
  });
  await flush();
  await flush();
  expect(log.some(c => c.method === 'POST' && c.path === '/v1/keys/new' && c.body === '{}')).toBe(true);
  expect(textOf(renderer.toJSON())).toContain('Ключ готов');
  // третий ключ, затем «заменить ключ»: выбор, какой отозвать
  keys = [myKey('third'), ...keys];
  await act(async () => {
    byTestId(renderer, 'tab-service', 'onPress').props.onPress();
  });
  await act(async () => {
    byTestId(renderer, 'tab-keys', 'onPress').props.onPress();
  });
  await flush();
  shown = textOf(renderer.toJSON());
  expect(shown).toContain('3 из 3');
  expect(hasTestId(renderer, 'key-new')).toBe(false); // свободных мест нет
  expect(hasTestId(renderer, 'key-full')).toBe(true); // и сказано, что делать
  await press(renderer, 'mykey-griga');
  await press(renderer, 'more-griga');
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await act(async () => {
    byTestId(renderer, 'replace-griga', 'onPress').props.onPress();
  });
  await act(async () => {
    pressAlert(alert, 'Заменить');
  });
  await flush();
  await flush();
  expect(log.some(c => c.method === 'POST' && c.path === '/v1/keys/new' && c.body === JSON.stringify({replace: 'griga'}))).toBe(true);
  expect(textOf(renderer.toJSON())).toContain('Ключ заменён');
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

test('поделиться ключом: скопировать, по почте; отозвать ключ у друга', async () => {
  let share: Record<string, unknown> | null = null;
  const future = new Date(Date.now() + 9 * 60000).toISOString();
  const log = mockServer('user', {
    'GET /v1/keys/mine': () => ({body: mineOf([myKey('griga', {share})])}),
    'POST /v1/keys/griga/share': (body: unknown) => {
      const b = body as {file?: boolean; email?: string};
      return b.file
        ? {body: {id: 5, status: 'offered', via: 'file', to_email: null, created_at: null, accepted_at: null, expires_at: future, file: {format: 'vampn-key', server: 'https://vamp.new.litewms.ru', code: 'vampn://share/AbC_def-1234567890xyz', expires_at: future}}}
        : {body: {id: 6, status: 'offered', via: 'email', to_email: b.email, created_at: null, accepted_at: null, expires_at: null}};
    },
    'POST /v1/keys/griga/recall': () => {
      share = null;
      return {body: {ok: true, reissued: true}};
    },
  });
  const renderer = await mount();
  await signIn(renderer);
  await act(async () => {
    byTestId(renderer, 'tab-keys', 'onPress').props.onPress();
  });
  await flush();
  await press(renderer, 'more-griga');
  await act(async () => {
    byTestId(renderer, 'share-griga', 'onPress').props.onPress();
  });
  await flush();
  // одно нажатие «Скопировать ключ» - и ключ уже в буфере
  const {setString} = jest.requireMock('@react-native-clipboard/clipboard');
  expect(textOf(renderer.toJSON())).not.toMatch(/Amnezia/i);
  expect(log.some(c => c.path === '/v1/keys/griga/share' && c.body === JSON.stringify({file: true}))).toBe(true);
  expect(setString).toHaveBeenCalledWith('vampn://share/AbC_def-1234567890xyz');
  expect(hasTestId(renderer, 'key-qr')).toBe(false);
  await press(renderer, 'share-copy');
  await flush();
  expect(log.filter(c => c.path === '/v1/keys/griga/share')).toHaveLength(1); // второй раз - тот же ключ
  await press(renderer, 'share-way');
  await act(async () => {
    byTestId(renderer, 'share-email', 'onChangeText').props.onChangeText('friend@example.com');
  });
  await act(async () => {
    byTestId(renderer, 'share-email-send', 'onPress').props.onPress();
  });
  await flush();
  expect(log.some(c => c.path === '/v1/keys/griga/share' && c.body === JSON.stringify({email: 'friend@example.com'}))).toBe(true);
  expect(textOf(renderer.toJSON())).toContain('Письмо отправлено');
  // друг принял: у владельца ключ «у друга», его можно забрать
  share = {id: 6, status: 'accepted', via: 'email', to_email: 'friend@example.com', created_at: null, accepted_at: '2026-12-10T10:00:00Z', expires_at: null};
  await act(async () => {
    byTestId(renderer, 'tab-service', 'onPress').props.onPress();
  });
  await act(async () => {
    byTestId(renderer, 'tab-keys', 'onPress').props.onPress();
  });
  await flush();
  expect(textOf(renderer.toJSON())).toMatch(/Передан[\s\S]*friend@example\.com/);
  expect(textOf(renderer.toJSON())).not.toMatch(/друг[ауе]?[^и]/i); // никаких друзей на экране
  expect(hasTestId(renderer, 'key-link-griga')).toBe(false);                 // пока ключ у друга, самому его не взять
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  expect(byTestId(renderer, 'recall-griga', 'onPress').props.action).toBe('Забрать');
  await act(async () => {
    byTestId(renderer, 'recall-griga', 'onPress').props.onPress();
  });
  await act(async () => {
    pressAlert(alert, 'Забрать');
  });
  await flush();
  expect(log.some(c => c.method === 'POST' && c.path === '/v1/keys/griga/recall')).toBe(true);
  expect(textOf(renderer.toJSON())).toContain('Ключ снова у вас');
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

test('ключи: отозвать свой ключ и вернуть его; отданный другу - отозвать у друга или удалить', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  // pinned приходит только от нового сервера: по нему приложение и включает ключи v2
  let second: Record<string, unknown> = myKey('griga2', {pinned: false});
  const lent = myKey('griga3', {pinned: false, share: {id: 7, status: 'accepted', via: 'qr', to_email: 'friend@example.com', created_at: null, accepted_at: '2026-12-20T10:00:00Z', expires_at: null}});
  const me = {email: 'me@example.com', role: 'user', accounts: [{name: 'griga', role: 'user'}]};
  const log = mockServer('user', {
    'GET /v1/keys/mine': () => ({body: mineOf([myKey('griga', {pinned: false}), second, lent])}),
    'POST /v1/keys/griga2/revoke': () => {
      second = myKey('griga2', {pinned: false, active: false, state: 'paused', revoked_reason: 'revoked_by_owner', revoked_at: new Date().toISOString()});
      return {body: {ok: true, name: 'griga2', user: me}};
    },
    'POST /v1/keys/griga2/restore': () => {
      second = myKey('griga2', {pinned: false});
      return {body: {ok: true, name: 'griga2', note: 'ключ придёт на почту', user: me}};
    },
    'POST /v1/keys/griga3/delete': {body: {ok: true, name: 'griga3', user: me}},
  });
  const renderer = await mount();
  await signIn(renderer);
  await act(async () => {
    byTestId(renderer, 'tab-keys', 'onPress').props.onPress();
  });
  await flush();
  // отданный другу ключ: только забрать и удалить; свой работающий - отключить
  await press(renderer, 'mykey-griga3');
  expect(hasTestId(renderer, 'delete-griga3')).toBe(true);
  expect(hasTestId(renderer, 'revoke-griga3')).toBe(false);
  expect(hasTestId(renderer, 'recall-griga3')).toBe(true);
  await press(renderer, 'mykey-griga2');
  await press(renderer, 'more-griga2');
  await act(async () => {
    byTestId(renderer, 'revoke-griga2', 'onPress').props.onPress();
  });
  await act(async () => {
    pressAlert(alert, 'Отключить');
  });
  await flush();
  expect(log.some(c => c.method === 'POST' && c.path === '/v1/keys/griga2/revoke')).toBe(true);
  expect(textOf(renderer.toJSON())).toContain('Отключён');
  expect(hasTestId(renderer, 'key-link-griga2')).toBe(false);   // не работает - ключа (токена) не показать
  await act(async () => {
    byTestId(renderer, 'restore-griga2', 'onPress').props.onPress();
  });
  await flush();
  expect(log.some(c => c.method === 'POST' && c.path === '/v1/keys/griga2/restore')).toBe(true);
  expect(textOf(renderer.toJSON())).toContain('снова работает');
  expect(hasTestId(renderer, 'restore-griga2')).toBe(false);
  // удалить ключ, который у друга: в предупреждении - что у друга он тоже перестанет работать
  await press(renderer, 'mykey-griga3');
  await act(async () => {
    byTestId(renderer, 'delete-griga3', 'onPress').props.onPress();
  });
  expect(String(alert.mock.calls[alert.mock.calls.length - 1][1])).toContain('в том числе у того, кому он передан');
  await act(async () => {
    pressAlert(alert, 'Удалить');
  });
  await flush();
  expect(log.some(c => c.method === 'POST' && c.path === '/v1/keys/griga3/delete')).toBe(true);
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

test('админ: отозвать, вернуть и удалить любой ключ; удалённые и заменённые свёрнуты', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const base = {role: 'user', revoked_at: null, revoked_reason: null, created_at: '2026-01-01T00:00:00Z', subscription_exempt: true,
    subscription: {state: 'exempt', paid_until: null, exempt: true}};
  const anna = {...base, id: 1, name: 'anna', email: 'anna@example.com', active: true};
  const boris = {...base, id: 2, name: 'boris', email: 'boris@example.com', active: false, revoked_reason: 'revoked_in_app', revoked_at: '2026-12-20T10:00:00Z'};
  const old = {...base, id: 3, name: 'vera', email: 'vera@example.com', active: false, revoked_reason: 'deleted', revoked_at: '2026-12-19T10:00:00Z'};
  const log = mockServer('admin', {
    'GET /v1/admin/orders': {body: {orders: []}},
    'GET /v1/admin/payment-methods': {body: {methods: []}},
    'GET /v1/admin/users': {body: {users: [anna, boris, old]}},
    'GET /v1/admin/events': {body: {events: []}},
    'PATCH /v1/admin/users/anna': {body: {ok: true, notes: ['ключ отозван: перестал работать на серверах; вернуть можно']}},
    'PATCH /v1/admin/users/boris': {body: {ok: true, notes: ['ключ возвращён: придёт на почту в течение минуты']}},
    'POST /v1/admin/users/anna/delete': {body: {ok: true, notes: ['ключ удалён; место у человека освободилось, запись осталась в истории']}},
  });
  const renderer = await mount();
  await signIn(renderer);
  await act(async () => {
    byTestId(renderer, 'tab-users', 'onPress').props.onPress();
  });
  await flush();
  expect(hasTestId(renderer, 'user-boris')).toBe(true);
  expect(hasTestId(renderer, 'user-vera')).toBe(false);   // удалённый - в свёрнутой истории
  await act(async () => {
    byTestId(renderer, 'users-history', 'onPress').props.onPress();
  });
  expect(hasTestId(renderer, 'user-vera')).toBe(true);
  // работающий ключ: отозвать и удалить
  await act(async () => {
    byTestId(renderer, 'user-anna', 'onPress').props.onPress();
  });
  await flush();
  await act(async () => {
    byTestId(renderer, 'user-revoke', 'onPress').props.onPress();
  });
  await act(async () => {
    pressAlert(alert, 'Отозвать');
  });
  await flush();
  expect(log.some(c => c.method === 'PATCH' && c.path === '/v1/admin/users/anna' && c.body === JSON.stringify({active: false}))).toBe(true);
  expect(textOf(renderer.toJSON())).toContain('Ключ отозван: ключ отозван');
  await act(async () => {
    byTestId(renderer, 'user-delete', 'onPress').props.onPress();
  });
  expect(String(alert.mock.calls[alert.mock.calls.length - 1][0])).toContain('Удалить ключ «anna» насовсем?');
  await act(async () => {
    pressAlert(alert, 'Удалить');
  });
  await flush();
  expect(log.some(c => c.method === 'POST' && c.path === '/v1/admin/users/anna/delete' && c.body === JSON.stringify({confirm: true}))).toBe(true);
  expect(textOf(renderer.toJSON())).toContain('место у человека освободилось');
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

const guestHeld = {id: 9, status: 'accepted', name: 'calm-otter', owner_email: 'friend@example.com', active: true, created_at: null, accepted_at: '2026-12-10T10:00:00Z'};

test('ключ друга без подписки: принять на экране оплаты, кабинет только с кнопкой VPN и статистикой, вернуть ключ', async () => {
  let accepted = false;
  const offered = {...guestHeld, status: 'offered', accepted_at: null};
  const log = mockServer('user', {
    'POST /v1/buy/request': {body: {ok: true}},
    'POST /v1/buy/verify': {body: {token: 'tok-new', expires_at: '2099-01-01T00:00:00Z', user: {...pending, offers: 1}}},
    'GET /v1/me': () => ({body: accepted ? {...pending, shared_key: guestHeld, offers: 0} : {...pending, offers: 1}}),
    'GET /v1/keys/mine': () => ({body: mineOf([], {incoming: accepted ? [guestHeld] : [offered]})}),
    'POST /v1/shares/9/accept': () => {
      accepted = true;
      return {body: guestHeld};
    },
    'POST /v1/shares/9/return': {body: {ok: true}},
    'GET /v1/stats/keys/calm-otter': {body: {...statsDetail, name: 'calm-otter'}},
  });
  const renderer = await mount();
  await signIn(renderer);
  // вошёл по почте: подписки нет, на экране оплаты - ключ, который передал друг
  expect(hasTestId(renderer, 'purchase-screen')).toBe(true);
  expect(log.some(c => c.path === '/v1/orders')).toBe(false);
  expect(textOf(renderer.toJSON())).toContain('вам передали ключ');
  await act(async () => {
    byTestId(renderer, 'pick-friend', 'onPress').props.onPress();
  });
  expect(textOf(renderer.toJSON())).toContain('friend@example.com');
  await act(async () => {
    byTestId(renderer, 'friend-accept-9', 'onPress').props.onPress();
  });
  await flush();
  await flush();
  expect(log.some(c => c.method === 'POST' && c.path === '/v1/shares/9/accept')).toBe(true);
  expect(textOf(renderer.toJSON())).toContain('Ключ у вас');
  await act(async () => {
    byTestId(renderer, 'friend-open', 'onPress').props.onPress();
  });
  await flush();
  // кабинет гостя: без ключей и людей, без управления сервером
  expect(hasTestId(renderer, 'purchase-screen')).toBe(false);
  expect(hasTestId(renderer, 'tab-service')).toBe(true);
  expect(hasTestId(renderer, 'tab-keys')).toBe(false);
  expect(hasTestId(renderer, 'rotate')).toBe(false);
  expect(textOf(renderer.toJSON())).not.toContain('friend@example.com'); // на главном только кнопка и ключ
  await openInside(renderer, 'stats');
  expect(log.some(c => c.path === '/v1/stats/keys/calm-otter')).toBe(true);
  expect(log.some(c => c.path === '/v1/stats/keys')).toBe(false);            // своих ключей у гостя нет
  expect(hasTestId(renderer, 'stat-key-calm-otter')).toBe(true);
  await press(renderer, 'tab-settings');
  expect(textOf(renderer.toJSON())).toMatch(/владелец\s+friend@example\.com/i);
  expect(hasTestId(renderer, 'guest-subscribe')).toBe(true);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await act(async () => {
    byTestId(renderer, 'foreign-return-9', 'onPress').props.onPress();
  });
  await act(async () => {
    pressAlert(alert, 'Вернуть');
  });
  await flush();
  expect(log.some(c => c.method === 'POST' && c.path === '/v1/shares/9/return')).toBe(true);
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

test('«Есть ключ»: в буфере не ключ - ошибка; скопированный ключ вставляется одним нажатием', async () => {
  let accepted = false;
  const log = mockServer('user', {
    'POST /v1/auth/verify': {body: {token: 'tok-1', expires_at: '2099-01-01T00:00:00Z', user: pending}},
    'GET /v1/me': () => ({body: accepted ? {...pending, shared_key: guestHeld} : pending}),
    'POST /v1/shares/redeem': () => {
      accepted = true;
      return {body: guestHeld};
    },
  });
  const renderer = await mount();
  await signIn(renderer);
  expect(hasTestId(renderer, 'purchase-screen')).toBe(true);
  await act(async () => {
    byTestId(renderer, 'pick-friend', 'onPress').props.onPress();
  });
  await flush();
  expect(renderer.root.findAll(n => n.props.testID === 'camera-kit')).toHaveLength(0); // камеры и картинок больше нет
  const {getString} = jest.requireMock('@react-native-clipboard/clipboard');
  await press(renderer, 'share-code-paste');
  await flush();
  expect(textOf(renderer.toJSON())).toContain('Сначала скопируйте ключ');
  getString.mockResolvedValueOnce('https://example.com/promo');
  await press(renderer, 'share-code-paste');
  await flush();
  expect(textOf(renderer.toJSON())).toContain('Скопирован не ключ vampn');
  expect(textOf(renderer.toJSON())).not.toContain('example.com');
  expect(log.some(c => c.path === '/v1/shares/redeem')).toBe(false);
  // ключ вставили в «код доступа»: срабатывает так же
  await press(renderer, 'purchase-back');
  await press(renderer, 'pick-code');
  await typeInto(renderer, 'access-code', ' vampn://share/AbC_def-1234567890xyz ');
  await press(renderer, 'access-code-send');
  await flush();
  await flush();
  expect(log.some(c => c.path === '/v1/shares/redeem' && c.body === JSON.stringify({code: 'AbC_def-1234567890xyz'}))).toBe(true);
  await act(async () => {
    byTestId(renderer, 'friend-open', 'onPress').props.onPress();
  });
  await flush();
  expect(hasTestId(renderer, 'purchase-screen')).toBe(false);                // ключ друга у меня: приложение открылось
  await act(async () => renderer.unmount());
});

test('реквизитов на сервере нет: вместо «напишите администратору» - что делать дальше', async () => {
  mockServer('user', {
    'POST /v1/auth/verify': {body: {token: 'tok-1', expires_at: '2099-01-01T00:00:00Z', user: pending}},
    'GET /v1/me': {body: pending},
    'POST /v1/orders': {status: 409, body: {error: 'conflict', message: 'оплата сейчас недоступна: нет реквизитов, напишите администратору'}},
  });
  const renderer = await mount();
  await signIn(renderer);
  await flush();
  await press(renderer, 'pick-plans');
  await press(renderer, 'plan-12');
  await flush();
  const text = textOf(renderer.toJSON());
  expect(text).toContain('Оплата пока не работает');
  expect(text).not.toContain('администратор');
  await act(async () => renderer.unmount());
});

test('оплата на Alipay: выбор способа, счёт Alipay и сумма в рублях', async () => {
  const alipayOrder = {...SUB_ORDER, id: 78, months: 1, amount: 250, requisites: {kind: 'alipay', bank: 'Alipay', holder: 'ZHANG SAN', card: null, phone: null, alipay: '+86 138 0013 8000'}};
  const log = mockServer('user', {
    'POST /v1/auth/verify': {body: {token: 'tok-1', expires_at: '2099-01-01T00:00:00Z', user: pending}},
    'GET /v1/me': {body: pending},
    'GET /v1/plans': {body: {plans: [{months: 1, per_month: 250, total: 250}], currency: 'RUB', methods: ['transfer', 'alipay']}},
    'POST /v1/orders': (body: unknown) => ({body: (body as {kind: string}).kind === 'alipay' ? alipayOrder : {...SUB_ORDER, months: 1, amount: 250}}),
  });
  const renderer = await mount();
  await signIn(renderer);
  await flush();
  await act(async () => {
    byTestId(renderer, 'pick-plans', 'onPress').props.onPress();
  });
  await act(async () => {
    byTestId(renderer, 'plan-1', 'onPress').props.onPress();
  });
  await flush();
  expect(log.some(c => c.path === '/v1/orders' && c.body === JSON.stringify({months: 1, kind: 'transfer'}))).toBe(true);
  await act(async () => {
    segmentedWith(renderer, 'alipay').props.onChange('alipay');
  });
  await flush();
  expect(log.some(c => c.path === '/v1/orders' && c.body === JSON.stringify({months: 1, kind: 'alipay'}))).toBe(true);
  const shown = textOf(renderer.toJSON());
  expect(shown).toContain('+86 138 0013 8000');
  expect(shown).toContain('ZHANG SAN');
  expect(shown).toContain('Т-Банка или СберБанк Онлайн');
  expect(shown).toContain('250 ₽');
  await act(async () => renderer.unmount());
});

test('админ: реквизиты Alipay', async () => {
  const log = mockServer('admin', {
    'GET /v1/admin/orders': {body: {orders: []}},
    'GET /v1/admin/payment-methods': {body: {methods: []}},
    'POST /v1/admin/payment-methods': {body: {id: 4, kind: 'alipay', bank: 'Alipay', holder_name: 'ZHANG SAN', card_number: null, sbp_phone: null, alipay_account: 'zhang@example.com', active: true, last_used_at: null}},
  });
  const renderer = await mount();
  await signIn(renderer);
  await act(async () => {
    byTestId(renderer, 'tab-users', 'onPress').props.onPress();
  });
  await flush();
  await act(async () => {
    segmentedWith(renderer, 'payments').props.onChange('payments');
  });
  await flush();
  await act(async () => {
    byTestId(renderer, 'pm-add', 'onPress').props.onPress();
  });
  await act(async () => {
    segmentedWith(renderer, 'alipay').props.onChange('alipay');
  });
  await act(async () => {
    byTestId(renderer, 'pm-alipay', 'onChangeText').props.onChangeText('zhang@example.com');
  });
  await act(async () => {
    byTestId(renderer, 'pm-holder', 'onChangeText').props.onChangeText('ZHANG SAN');
  });
  await act(async () => {
    byTestId(renderer, 'pm-save', 'onPress').props.onPress();
  });
  await flush();
  const sent = log.find(c => c.method === 'POST' && c.path === '/v1/admin/payment-methods');
  expect(JSON.parse(sent?.body ?? '{}')).toEqual({holder_name: 'ZHANG SAN', alipay_account: 'zhang@example.com', kind: 'alipay', active: true});
  await act(async () => renderer.unmount());
});

test('обычный пользователь: «сменить IP» - просьба администратору, видно сколько людей просят', async () => {
  const vote = {id: 7, action: 'rotate', title: 'сменить IP', cell: 2, status: 'open', presses: 1, voters: 3, active: 9, percent: 33.3,
    alert_percent: 30, window_minutes: 15, my_presses: 1, opened_at: null, last_press_at: null, alerted_at: null, decided_at: null,
    decision_note: null, job_id: null};
  const sent = mockServer('user', {
    'POST /v1/control/rotate': {body: {text: 'Запрос «сменить IP» записан и передан администратору.', vote}},
    'GET /v1/votes': {body: {votes: [vote]}},
  });
  const renderer = await mount();
  await signIn(renderer);
  await openInside(renderer, 'help');
  let tree = textOf(renderer.toJSON());
  expect(tree).toContain('Сменить адрес сервера');
  expect(tree).toContain('Просьбы на вашем сервере');
  expect(tree).toContain('просят 3 из 9 активных (33,3%)');
  await act(async () => {
    byTestId(renderer, 'rotate', 'onPress').props.onPress();
  });
  await flush();
  tree = textOf(renderer.toJSON());
  expect(tree).toContain('Просьба «сменить IP» передана администратору: просят 3 из 9 активных (33,3%).');
  expect(sent.some(r => r.path === '/v1/control/rotate')).toBe(true);
  expect(hasTestId(renderer, 'server-log')).toBe(false); // технический ответ сервера обычному человеку не показывается
  expect(hasTestId(renderer, 'ask-emergency')).toBe(true);
  await act(async () => renderer.unmount());
});

test('ключи: новый ключ сразу с именем и видом устройства; видно, где стоит ключ и на связи ли он', async () => {
  let keys = [myKey('griga', {pinned: false, label: 'Мой телефон', device: 'Samsung SM-S911B', created_at: '2026-11-07T10:00:00Z'})];
  const stat = {name: 'griga', online: true, last_seen_at: new Date().toISOString(), up_30d: 1024 ** 3, down_30d: 1024 ** 3};
  const log = mockServer('user', {
    'GET /v1/keys/mine': () => ({body: mineOf(keys)}),
    'GET /v1/stats/keys': {body: {generated_at: '', keys: [stat], totals: {}}},
    'POST /v1/keys/new': () => {
      keys = [myKey('griga2', {pinned: false}), ...keys];
      return {body: {name: 'griga2', note: '', replaced: null, user: {email: 'me@example.com', role: 'user', accounts: [{name: 'griga', role: 'user'}]}}};
    },
    'POST /v1/keys/prefs': (body: unknown) => {
      keys = keys.map(k => (k.name === (body as {name: string}).name ? {...k, ...(body as object)} : k));
      return {body: body as object};
    },
  });
  const renderer = await mount();
  await signIn(renderer);
  await press(renderer, 'tab-keys');
  await flush();
  let tree = textOf(renderer.toJSON());
  for (const text of ['Мой телефон', 'На связи', 'Samsung SM-S911B', '7 ноября', 'Скопировать']) {
    expect(tree).toContain(text);
  }
  expect(hasTestId(renderer, 'delete-griga')).toBe(true); // урна сразу в окошке
  expect(tree).not.toContain('2,00 ГБ'); // лишнее - под тремя точками
  await press(renderer, 'more-griga');
  expect(textOf(renderer.toJSON())).toContain('2,00 ГБ');
  await press(renderer, 'key-new');
  await act(async () => byTestId(renderer, 'label-text', 'onChangeText').props.onChangeText('Мама'));
  await press(renderer, 'kind-tablet');
  await press(renderer, 'label-save');
  await flush();
  await flush();
  expect(JSON.parse(log.find(c => c.path === '/v1/keys/prefs')?.body ?? '{}')).toEqual({name: 'griga2', label: 'Мама', kind: 'tablet'});
  tree = textOf(renderer.toJSON());
  expect(tree).toContain('Ключ «Мама» готов');
  expect(hasTestId(renderer, 'panel-griga2')).toBe(true); // новый ключ сразу выбран
  await act(async () => renderer.unmount());
});

test('ключи: десять ключей - список на одной нити, рамка открывается под строкой; новый ключ - на свой сервер', async () => {
  let keys = Array.from({length: 10}, (_, i) =>
    myKey(`k${i}`, {pinned: false, label: `Устройство ${i}`, created_at: `2026-11-${10 + i}T10:00:00Z`, own_cell: i < 3 ? null : 7}),
  );
  const cell = {cell: 7, name: null, ip: '203.0.113.9', owner: null, pool: false, nopool: null, state: null, fails_min: 0, pool_at: null, disqualify_at: null, keys: 7, keys_max: 30};
  const log = mockServer('user', {
    'GET /v1/keys/mine': () => ({body: mineOf(keys, {count: 3})}),
    'GET /v1/owncells': {body: {cells: [cell], requests: [], keys_max: 30, terms: {version: '1', text: ''}}},
    'GET /v1/stats/keys': {body: {generated_at: '', keys: [{name: 'k4', online: true, last_seen_at: new Date().toISOString(), up_30d: 0, down_30d: 0}], totals: {}}},
    'POST /v1/owncells/7/keys': () => {
      keys = [...keys, myKey('k10', {pinned: false, created_at: '2026-12-26T10:00:00Z', own_cell: 7})];
      return {body: {ok: true, name: 'k10', cell: 7, note: ''}};
    },
    'POST /v1/keys/prefs': (body: unknown) => ({body: body as object}),
  });
  const renderer = await mount();
  await signIn(renderer);
  await press(renderer, 'tab-keys');
  await flush();
  const tree = textOf(renderer.toJSON());
  for (let i = 0; i < 10; i++) {
    expect(tree).toContain(`Устройство ${i}`);
  }
  expect(tree).toContain('10 ключей');
  expect(tree.indexOf('Устройство 9')).toBeLessThan(tree.indexOf('Устройство 0')); // свежие сверху
  expect(hasTestId(renderer, 'panel-k4')).toBe(false); // пока не нажали - всё свёрнуто
  await press(renderer, 'mykey-k4');
  expect(hasTestId(renderer, 'panel-k4')).toBe(true);
  expect(textOf(renderer.toJSON()).split('Устройство 4').length).toBe(2); // имя один раз: в строке, рядом с карандашом
  expect(hasTestId(renderer, 'label-k4')).toBe(true);
  await press(renderer, 'mykey-k4');
  expect(hasTestId(renderer, 'panel-k4')).toBe(false);
  // обычные три заняты, но на своём сервере место есть
  await press(renderer, 'key-new');
  await press(renderer, 'label-save');
  await flush();
  await flush();
  expect(log.some(c => c.path === '/v1/owncells/7/keys')).toBe(true);
  expect(log.some(c => c.path === '/v1/keys/new')).toBe(false);
  expect(hasTestId(renderer, 'panel-k10')).toBe(true);
  await act(async () => renderer.unmount());
});

test('ключи v2: закрепить, подписать, удалить свой ключ; добавить ключ друга кодом или ссылкой', async () => {
  const keyRow = (name: string, over: Record<string, unknown> = {}) => ({
    name,
    profile: `vampn1-${name}`,
    active: true,
    in_pool: true,
    state: 'exempt',
    created_at: '2026-12-10T10:00:00Z',
    revoked_at: null,
    revoked_reason: null,
    share: null,
    pinned: false,
    label: null,
    ...over,
  });
  const log = mockServer('user', {
    'GET /v1/keys/mine': {body: {limit: 3, count: 2, keys: [keyRow('griga'), keyRow('griga2', {pinned: true, label: 'Ноутбук'})], incoming: []}},
    'POST /v1/keys/prefs': (body: unknown) => ({body: {pinned: false, label: null, ...(body as object)}}),
    'POST /v1/keys/griga/delete': {body: {ok: true, name: 'griga', user: {email: 'me@example.com', role: 'user', accounts: [{name: 'griga2', role: 'user'}]}}},
    'POST /v1/shares/redeem': {
      body: {id: 5, status: 'accepted', name: 'boris', profile: 'vampn2-boris', owner_email: 'b@example.com', active: true, created_at: null, accepted_at: null},
    },
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
    buttons?.find(b => b.style === 'destructive')?.onPress?.();
  });
  const renderer = await mount();
  await signIn(renderer);
  await act(async () => {
    byTestId(renderer, 'tab-keys', 'onPress').props.onPress();
  });
  await flush();
  const tree = textOf(renderer.toJSON());
  expect(tree).toContain('Ноутбук');   // подпись вместо имени
  expect(tree).toContain('vampn1-griga');

  await press(renderer, 'mykey-griga');
  await press(renderer, 'more-griga');
  await act(async () => byTestId(renderer, 'pin-griga', 'onPress').props.onPress());
  await flush();
  expect(JSON.parse(log.find(c => c.path === '/v1/keys/prefs')?.body ?? '{}')).toEqual({name: 'griga', pinned: true});

  await act(async () => byTestId(renderer, 'label-griga', 'onPress').props.onPress());
  await act(async () => byTestId(renderer, 'label-text', 'onChangeText').props.onChangeText('Телефон мамы'));
  await act(async () => byTestId(renderer, 'label-save', 'onPress').props.onPress());
  await flush();
  expect(JSON.parse(log.filter(c => c.path === '/v1/keys/prefs')[1]?.body ?? '{}')).toEqual({name: 'griga', label: 'Телефон мамы', kind: 'phone'});

  await act(async () => byTestId(renderer, 'delete-griga', 'onPress').props.onPress());
  await flush();
  expect(log.some(c => c.method === 'POST' && c.path === '/v1/keys/griga/delete')).toBe(true);
  expect(textOf(renderer.toJSON())).toContain('удалён');

  await act(async () => byTestId(renderer, 'key-scan', 'onPress').props.onPress());
  await act(async () => byTestId(renderer, 'add-code', 'onChangeText').props.onChangeText('https://vamp.new.litewms.ru/share/AbC_def-1234567890xyz'));
  await act(async () => byTestId(renderer, 'add-code-send', 'onPress').props.onPress());
  await flush();
  expect(JSON.parse(log.find(c => c.path === '/v1/shares/redeem')?.body ?? '{}')).toEqual({code: 'AbC_def-1234567890xyz'});
  expect(textOf(renderer.toJSON())).toContain('Ключ добавлен');
  alert.mockRestore();
  await act(async () => renderer.unmount());
});

test('персонаж: по умолчанию мальчик, девочку выбирают при регистрации, и выбор запоминается', async () => {
  mockServer('user');
  const renderer = await mount();
  await press(renderer, 'login-new');
  expect(textOf(renderer.toJSON())).toContain('Выберите Крылана');
  const checked = (id: string) => renderer.root.findAll(n => n.props.testID === id && n.props.accessibilityState)[0].props.accessibilityState.checked;
  expect([checked('bat-she'), checked('bat-he')]).toEqual([false, true]);
  expect(await AsyncStorage.getItem('@vampn/bat')).toBeNull();
  await press(renderer, 'bat-she');
  expect([checked('bat-she'), checked('bat-he')]).toEqual([true, false]);
  expect(await AsyncStorage.getItem('@vampn/bat')).toBe('she');
  await act(async () => renderer.unmount());
});

test('журнал работы лежит в «Не работает VPN?» и открывается без сервера', async () => {
  mockServer('user');
  const renderer = await mount();
  await signIn(renderer);
  await press(renderer, 'tab-settings');
  expect(hasTestId(renderer, 'diagnostics')).toBe(false);
  await press(renderer, 'open-help');
  await press(renderer, 'diagnostics');
  await flush();
  expect(hasTestId(renderer, 'diagnostics-export')).toBe(true);
  expect(textOf(renderer.toJSON())).toContain('Диагностика (UTC)');
  await act(async () => renderer.unmount());
});
