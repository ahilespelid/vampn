let mockModule: Record<string, jest.Mock> | null = null;

jest.mock('../specs/NativeVampnTunnel', () => ({
  getNativeVampnTunnel: () => mockModule,
}));

import {
  HANDSHAKE_WAIT_MS,
  TUNNEL_DOWN,
  formatBytes,
  handshakeAge,
  parseTunnelStatus,
  tunnelAvailable,
  tunnelConnect,
  tunnelDisconnect,
  tunnelLog,
  tunnelStatus,
  tunnelWarning,
} from '../src/tunnel';

function fakeModule(overrides: Record<string, jest.Mock> = {}) {
  return {
    prepare: jest.fn(async () => true),
    connect: jest.fn(async () => undefined),
    disconnect: jest.fn(async () => undefined),
    status: jest.fn(async () => JSON.stringify({state: 'down'})),
    log: jest.fn(async () => '  12-09 D/Tun/vampn: Sending handshake initiation\n'),
    ...overrides,
  };
}

beforeEach(() => {
  mockModule = null;
});

test('разбор ответа модуля: нормальный ответ', () => {
  expect(parseTunnelStatus('{"state":"up","elapsedMs":20000}').elapsedMs).toBe(20000);
  const status = parseTunnelStatus(
    JSON.stringify({state: 'up', handshake: 1700000000000, rx: 2048, tx: 512, error: '', name: 'vampn'}),
  );
  expect(status).toEqual({state: 'up', handshakeAt: 1700000000000, rx: 2048, tx: 512, error: '', name: 'vampn'});
});

test('разбор ответа модуля: мусор и странные значения не роняют экран', () => {
  expect(parseTunnelStatus('не json')).toEqual(TUNNEL_DOWN);
  expect(parseTunnelStatus('{"state":"летит"}').state).toBe('down');
  const odd = parseTunnelStatus('{"state":"up","handshake":-5,"rx":"много","tx":null,"error":7}');
  expect(odd).toEqual({state: 'up', handshakeAt: null, rx: 0, tx: 0, error: '', name: ''});
});

test('без нативного модуля: недоступно, статус «выключено», команды объясняют причину', async () => {
  expect(tunnelAvailable()).toBe(false);
  await expect(tunnelStatus()).resolves.toEqual(TUNNEL_DOWN);
  await expect(tunnelConnect('vampn', '[Interface]')).rejects.toThrow('Expo Go');
  await expect(tunnelDisconnect()).rejects.toThrow('Expo Go');
});

test('disconnect cancels a connection still waiting for Android permission', async () => {
  let allow!: (ok: boolean) => void;
  const mod = fakeModule({prepare: jest.fn(() => new Promise<boolean>(resolve => {allow = resolve;}))});
  mockModule = mod;
  const waiting = tunnelConnect('vpn','[Interface]');
  await tunnelDisconnect();
  allow(true);
  await expect(waiting).rejects.toThrow('отменено');
  expect(mod.connect).not.toHaveBeenCalled();
});

test('подключение: сначала разрешение системы, потом туннель с именем и текстом .conf', async () => {
  mockModule = fakeModule();
  expect(tunnelAvailable()).toBe(true);
  await tunnelConnect('vampn', '[Interface]\nPrivateKey = x');
  expect(mockModule.prepare).toHaveBeenCalledTimes(1);
  expect(mockModule.connect).toHaveBeenCalledWith('vampn', '[Interface]\nPrivateKey = x');
  expect(mockModule.prepare.mock.invocationCallOrder[0]).toBeLessThan(mockModule.connect.mock.invocationCallOrder[0]);
});

test('подключение: отказ системы в разрешении не доходит до туннеля', async () => {
  mockModule = fakeModule({prepare: jest.fn(async () => false)});
  await expect(tunnelConnect('vampn', '[Interface]')).rejects.toThrow('не разрешила');
  expect(mockModule.connect).not.toHaveBeenCalled();
});

test('подключение: пустой .conf отклоняется сразу', async () => {
  mockModule = fakeModule();
  await expect(tunnelConnect('vampn', '   ')).rejects.toThrow('.conf');
  expect(mockModule.prepare).not.toHaveBeenCalled();
});

test('статус берётся из модуля, отключение вызывает disconnect', async () => {
  mockModule = fakeModule({status: jest.fn(async () => JSON.stringify({state: 'connecting', name: 'a'}))});
  await expect(tunnelStatus()).resolves.toMatchObject({state: 'connecting', name: 'a'});
  await tunnelDisconnect();
  expect(mockModule.disconnect).toHaveBeenCalledTimes(1);
});

test('размеры в байтах читаются по-русски', () => {
  expect(formatBytes(0)).toBe('0 Б');
  expect(formatBytes(-4)).toBe('0 Б');
  expect(formatBytes(900)).toBe('900 Б');
  expect(formatBytes(1536)).toBe('1,5 КБ');
  expect(formatBytes(5 * 1024 * 1024)).toBe('5,0 МБ');
  expect(formatBytes(300 * 1024 * 1024)).toBe('300 МБ');
});

test('возраст рукопожатия: секунды, минуты, часы и «ещё не было»', () => {
  const now = 1_000_000_000_000;
  expect(handshakeAge(null, now)).toBe('ещё не было');
  expect(handshakeAge(now - 4000, now)).toBe('4 с назад');
  expect(handshakeAge(now - 3 * 60_000, now)).toBe('3 мин назад');
  expect(handshakeAge(now - 2 * 3600_000, now)).toBe('2 ч назад');
  expect(handshakeAge(now + 5000, now)).toBe('0 с назад');
});

test('журнал: строки из модуля без лишних пробелов, без модуля - пусто', async () => {
  await expect(tunnelLog()).resolves.toBe('');
  mockModule = fakeModule();
  await expect(tunnelLog()).resolves.toBe('12-09 D/Tun/vampn: Sending handshake initiation');
});

test('предупреждение: нет рукопожатия дольше 15 секунд после включения VPN', () => {
  const up = {...TUNNEL_DOWN, state: 'up' as const};
  const t0 = 1_000_000;
  expect(tunnelWarning(up, t0, t0 + 3000)).toBe('');
  expect(tunnelWarning(up, t0, t0 + HANDSHAKE_WAIT_MS)).toContain('Сервер не ответил на рукопожатие');
  expect(tunnelWarning(up, null, t0 + 60000)).toBe('');
  expect(tunnelWarning({...up, state: 'down'}, t0, t0 + 60000)).toBe('');
});

test('предупреждение: рукопожатие было, но данных от сервера нет; с данными - тишина', () => {
  const t0 = 1_000_000;
  const shook = {...TUNNEL_DOWN, state: 'up' as const, handshakeAt: t0 + 1000};
  expect(tunnelWarning(shook, t0, t0 + HANDSHAKE_WAIT_MS)).toContain('ни одного байта');
  expect(tunnelWarning({...shook, rx: 4096, tx: 900}, t0, t0 + 60000)).toBe('');
});
