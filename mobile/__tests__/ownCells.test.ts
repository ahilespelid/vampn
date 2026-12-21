import {ApiClient} from '../src/api';
import type {OwnCell} from '../src/api';
import {ownCellProblem, ownCellState, ownRequestText} from '../src/ownCells';

const cell = (over: Partial<OwnCell> = {}): OwnCell => ({
  cell: 7,
  name: 'vampn_7',
  ip: '93.184.216.7',
  owner: 'ivan@example.com',
  pool: false,
  nopool: '',
  state: 'активна',
  fails_min: 0,
  pool_at: null,
  disqualify_at: null,
  keys: 2,
  keys_max: 30,
  ...over,
});

const form = {ip: '93.184.216.5', port: '22', login: 'root', auth: 'password' as const, password: 'pw', key: '', accept: true};

describe('своя ячейка: состояние', () => {
  test('в пуле, вне пула с причиной, ждёт пула', () => {
    expect(ownCellState(cell({pool: true})).text).toMatch(/в общем пуле/);
    expect(ownCellState(cell({nopool: 'выход в России'})).text).toBe('только для вас: выход в России');
    expect(ownCellState(cell({pool_at: 1765086400})).text).toMatch(/в общий пул - \d\d\.\d\d \d\d:\d\d/);
    expect(ownCellState(cell()).warning).toBe(false);
  });

  test('нет связи и срок дисквалификации - предупреждение', () => {
    const s = ownCellState(cell({fails_min: 45, disqualify_at: 1765259200}));
    expect(s.warning).toBe(true);
    expect(s.text).toMatch(/нет связи 45 мин/);
    expect(s.text).toMatch(/будет убрана из системы/);
  });

  test('ход заявки', () => {
    expect(ownRequestText({ip: 'x', state: 'queued', text: '', at: null, created_at: null})).toEqual({text: 'ждёт разбора', failed: false});
    expect(ownRequestText({ip: 'x', state: 'refused', text: 'на сервере сайт', at: null, created_at: null})).toEqual({text: 'не взят: на сервере сайт', failed: true});
    expect(ownRequestText({ip: 'x', state: 'running', text: 'разбор сервера', at: null, created_at: null}).text).toBe('разбор сервера');
  });
});

describe('своя ячейка: форма', () => {
  test('годится', () => {
    expect(ownCellProblem(form)).toBeNull();
    expect(ownCellProblem({...form, auth: 'key', password: '', key: '-----BEGIN OPENSSH PRIVATE KEY-----\nx\n'})).toBeNull();
  });

  test('адрес, порт, логин, пароль, ключ, условие', () => {
    expect(ownCellProblem({...form, ip: '192.168.1.5'})).toMatch(/IPv4/);
    expect(ownCellProblem({...form, port: '70000'})).toMatch(/Порт/);
    expect(ownCellProblem({...form, login: 'root;id'})).toMatch(/Логин/);
    expect(ownCellProblem({...form, password: ''})).toMatch(/пароль/);
    expect(ownCellProblem({...form, auth: 'key', key: 'ssh-ed25519 AAAA'})).toMatch(/приватный ключ/);
    expect(ownCellProblem({...form, accept: false})).toMatch(/условием/);
  });
});

describe('своя ячейка: запросы', () => {
  test('заявка: пароль только в теле, в журнал запросов не попадает', async () => {
    const traces: unknown[] = [];
    const calls: {url: string; body: string}[] = [];
    const api = new ApiClient({
      baseUrl: 'https://api.example.com',
      getToken: () => 'tok',
      onTrace: e => traces.push(e),
      fetchImpl: (async (url: string, init: RequestInit) => {
        calls.push({url, body: String(init.body)});
        return {ok: true, status: 200, text: async () => '{"ok":true,"ip":"93.184.216.5","job":3,"text":"ушёл на разбор"}', headers: {get: () => null}};
      }) as unknown as typeof fetch,
    });
    const r = await api.ownCellRequest({ip: '93.184.216.5', port: 22, login: 'root', password: 'secret-pass'}, '1');
    expect(r.text).toBe('ушёл на разбор');
    expect(calls[0].url).toBe('https://api.example.com/v1/owncells');
    expect(JSON.parse(calls[0].body)).toEqual({ip: '93.184.216.5', port: 22, login: 'root', password: 'secret-pass', terms: true, terms_version: '1'});
    expect(JSON.stringify(traces)).not.toContain('secret-pass');
  });

  test('ключ вместо пароля, закрепление и снятие', async () => {
    const calls: {url: string; body: string}[] = [];
    const api = new ApiClient({
      baseUrl: 'https://api.example.com',
      getToken: () => 'tok',
      fetchImpl: (async (url: string, init: RequestInit) => {
        calls.push({url, body: String(init.body)});
        return {ok: true, status: 200, text: async () => '{"ok":true,"text":"ок"}', headers: {get: () => null}};
      }) as unknown as typeof fetch,
    });
    await api.ownCellRequest({ip: '93.184.216.5', port: 2222, login: 'debian', key: '-----BEGIN OPENSSH PRIVATE KEY-----'}, '1');
    expect(JSON.parse(calls[0].body).password).toBeUndefined();
    await api.adminPinKey('boss', 7);
    expect(calls[1].url).toBe('https://api.example.com/v1/admin/keys/boss/pin');
    expect(JSON.parse(calls[1].body)).toEqual({cell: 7});
    await api.adminPinKey('boss', null);
    expect(JSON.parse(calls[2].body)).toEqual({});
  });
});
