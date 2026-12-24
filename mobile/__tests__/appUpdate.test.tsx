import AsyncStorage from '@react-native-async-storage/async-storage';
import {AppState, Text} from 'react-native';
import ReactTestRenderer, {act} from 'react-test-renderer';

import type {ApiClient} from '../src/api';

const mockNative = {
  info: jest.fn(async () => JSON.stringify({version: '1.1.0', code: 1010000, canInstall: true, silent: true, sdk: 34, pending: ''})),
  download: jest.fn(async () => '/data/cache/update/vampn-update.apk'),
  install: jest.fn(async () => 'installing'),
  openInstallSettings: jest.fn(async () => undefined),
};
jest.mock('../specs/NativeVampnUpdate', () => ({getNativeVampnUpdate: () => mockNative}));

import {FIRST_CHECK_MS, newerVersion, updateLabel, UpdateProvider, useAppUpdate} from '../src/appUpdate';

let appState: ((s: string) => void) | null = null;
jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, h: (s: string) => void) => {
  appState = h;
  return {remove: () => {}};
}) as never);

let control: ReturnType<typeof useAppUpdate> = null;
function Probe() {
  control = useAppUpdate();
  return <Text>{control?.phase}</Text>;
}

function api(version: string | null) {
  return {
    appLatest: jest.fn(async () =>
      version
        ? {platform: 'android', version, url: `https://srv/v1/app/download/mobile-v${version}/vampn-${version}.apk`, sha256: 'ab'.repeat(32), size: 1234, notes: 'что нового'}
        : {platform: 'android', version: null},
    ),
  } as unknown as ApiClient;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.useFakeTimers();
  jest.clearAllMocks();
  control = null;
});
afterEach(() => jest.useRealTimers());

async function mount(client: ApiClient) {
  let r!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    r = ReactTestRenderer.create(<UpdateProvider api={client}><Probe /></UpdateProvider>);
  });
  await act(async () => {
    jest.advanceTimersByTime(FIRST_CHECK_MS + 10);
  });
  await act(async () => {
    await Promise.resolve();
  });
  return r;
}

test('версии: X.Y.Z, недостающие части - нули', () => {
  expect(newerVersion('1.1.0', '1.0')).toBe(true);
  expect(newerVersion('1.1.0', '0.0.57')).toBe(true);
  expect(newerVersion('1.10.0', '1.9.9')).toBe(true);
  expect(newerVersion('1.1.0', '1.1.0')).toBe(false);
  expect(newerVersion('1.0.9', '1.1')).toBe(false);
});

test('v_ease_lo получает только свой APK и не отправляет токен vampn на диск', async () => {
  const client = api('5.0.0');
  const original = globalThis.fetch;
  const request = jest.fn(async () => ({
    ok: true, json: async () => ({version: '0.1.12-veaselo', size: 1234, sha256: 'ab'.repeat(32), url: 'https://other.invalid/app.apk'}),
  }));
  globalThis.fetch = request as unknown as typeof fetch;
  mockNative.info.mockResolvedValueOnce(JSON.stringify({version: '0.1.11-veaselo', code: 10011, canInstall: true, channelSigned: true}));
  try {
    const r = await mount(client);
    expect(client.appLatest).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledWith('https://share.litewms.ru/vampn-ota/v_ease_lo/latest.json',
      expect.objectContaining({credentials: 'omit'}));
    expect(mockNative.download).toHaveBeenCalledWith('https://share.litewms.ru/vampn-ota/v_ease_lo/12.apk', 'ab'.repeat(32), 1234);
    await act(async () => r.unmount());
  } finally {
    globalThis.fetch = original;
  }
});

test('v_ease_lo отклоняет манифест другого канала', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = jest.fn(async () => ({
    ok: true, json: async () => ({version: '2.0.0', size: 1234, sha256: 'ab'.repeat(32)}),
  })) as unknown as typeof fetch;
  mockNative.info.mockResolvedValueOnce(JSON.stringify({version: '0.1.11-veaselo', code: 10011, channelSigned: true}));
  try {
    const r = await mount(api('2.0.0'));
    expect(mockNative.download).not.toHaveBeenCalled();
    expect(control?.phase).toBe('error');
    await act(async () => r.unmount());
  } finally {
    globalThis.fetch = original;
  }
});

test('тестовый APK ветки не проверяет канал с другой подписью', async () => {
  const client = api('5.0.0');
  mockNative.info.mockResolvedValueOnce(JSON.stringify({version: '0.1.11-veaselo', code: 10011, channelSigned: false}));
  const r = await mount(client);
  expect(control?.phase).toBe('off');
  expect(client.appLatest).not.toHaveBeenCalled();
  await act(async () => r.unmount());
});

test('новая версия качается сама и ставится, когда приложение свернули', async () => {
  const client = api('1.2.0');
  const r = await mount(client);
  expect(client.appLatest).toHaveBeenCalledWith('android');
  expect(mockNative.download).toHaveBeenCalledWith('https://srv/v1/app/download/mobile-v1.2.0/vampn-1.2.0.apk', 'ab'.repeat(32), 1234);
  expect(control?.phase).toBe('ready');
  expect(updateLabel(control!)).toContain('1.2.0');
  expect(mockNative.install).not.toHaveBeenCalled();   // пока приложение на экране - не мешаем
  await act(async () => appState?.('background'));
  expect(mockNative.install).toHaveBeenCalledWith('/data/cache/update/vampn-update.apk');
  expect(control?.phase).toBe('installing');
  await act(async () => r.unmount());
});

test('стоит последняя версия - ничего не качается; автообновление выключено - только по кнопке', async () => {
  const r1 = await mount(api('1.1.0'));
  expect(control?.phase).toBe('latest');
  expect(mockNative.download).not.toHaveBeenCalled();
  await act(async () => r1.unmount());

  const client = api('1.3.0');
  let r!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    r = ReactTestRenderer.create(<UpdateProvider api={client}><Probe /></UpdateProvider>);
  });
  await act(async () => control?.setAuto(false));
  await act(async () => {
    jest.advanceTimersByTime(FIRST_CHECK_MS + 10);
  });
  await act(async () => {
    await Promise.resolve();
  });
  expect(mockNative.download).not.toHaveBeenCalled();
  await act(async () => control?.check());
  expect(mockNative.download).toHaveBeenCalled();
  expect(mockNative.install).toHaveBeenCalled();   // по кнопке - сразу
  await act(async () => r.unmount());
});

test('нет разрешения ставить приложения - просьба разрешить, потом установка', async () => {
  mockNative.info.mockImplementation(async () => JSON.stringify({version: '1.1.0', code: 1010000, canInstall: false, silent: false, sdk: 30, pending: ''}));
  const r = await mount(api('1.2.0'));
  expect(control?.phase).toBe('permission');
  await act(async () => control?.allowInstalls());
  expect(mockNative.openInstallSettings).toHaveBeenCalled();
  mockNative.info.mockImplementation(async () => JSON.stringify({version: '1.1.0', code: 1010000, canInstall: true, silent: false, sdk: 30, pending: ''}));
  await act(async () => appState?.('active'));
  await act(async () => {
    await Promise.resolve();
  });
  expect(control?.phase).toBe('ready');
  await act(async () => r.unmount());
});
