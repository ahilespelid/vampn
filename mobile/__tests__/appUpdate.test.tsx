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

import {CHECK_EVERY_MS, FIRST_CHECK_MS, newerVersion, updateLabel, UpdateProvider, useAppUpdate} from '../src/appUpdate';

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

test('с автообновлением новая версия качается сама и ставится, когда приложение свернули', async () => {
  await AsyncStorage.setItem('@vampn/update', '{"auto":true}');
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
  await act(async () => control?.installNow());
  expect(control?.phase).toBe('permission');
  await act(async () => control?.allowInstalls());
  expect(mockNative.openInstallSettings).toHaveBeenCalled();
  mockNative.info.mockImplementation(async () => JSON.stringify({version: '1.1.0', code: 1010000, canInstall: true, silent: false, sdk: 30, pending: ''}));
  await act(async () => appState?.('active'));
  await act(async () => {
    await Promise.resolve();
  });
  expect(mockNative.install).toHaveBeenCalled();   // нажал уже один раз - этого достаточно
  await act(async () => r.unmount());
});

test('само ничего не качается: ждёт нажатия, после перезапуска говорит, что обновилось', async () => {
  const info = (version: string) => async () => JSON.stringify({version, code: 1, canInstall: true, silent: true, sdk: 34, pending: ''});
  mockNative.info.mockImplementation(info('1.1.0'));
  let r = await mount(api('1.2.0'));
  expect(control?.phase).toBe('available');
  expect(mockNative.download).not.toHaveBeenCalled();
  await act(async () => appState?.('background'));
  expect(mockNative.install).not.toHaveBeenCalled();
  await act(async () => control?.installNow());
  expect(mockNative.install).toHaveBeenCalled();
  await act(async () => appState?.('active'));   // система спросила, человек отказался
  expect(control?.phase).toBe('ready');
  await act(async () => r.unmount());

  r = await mount(api('1.2.0'));   // не встало - ничего не говорим
  expect(control?.updated).toBeNull();
  await act(async () => r.unmount());

  mockNative.info.mockImplementation(info('1.2.0'));
  r = await mount(api('1.2.0'));
  expect(control?.updated).toBe('1.2.0');
  await act(async () => control?.seen());
  expect(control?.updated).toBeNull();
  await act(async () => r.unmount());
  r = await mount(api('1.2.0'));
  expect(control?.updated).toBeNull();
  await act(async () => r.unmount());
});

test('новая версия найдена, а следующая проверка не удалась - предложение остаётся', async () => {
  const client = api('1.2.0');
  mockNative.info.mockImplementation(async () => JSON.stringify({version: '1.1.0', code: 1, canInstall: true, silent: true, sdk: 34, pending: ''}));
  const r = await mount(client);
  (client.appLatest as jest.Mock).mockRejectedValue(new Error('нет сети'));
  await act(async () => {
    jest.advanceTimersByTime(CHECK_EVERY_MS + 10);
  });
  await act(async () => {
    await Promise.resolve();
  });
  expect(client.appLatest).toHaveBeenCalledTimes(2);
  expect(control?.phase).toBe('available');
  await act(async () => r.unmount());
});

test('проверка из настроек только смотрит: ничего не качает, две сразу - одна', async () => {
  const client = api('1.3.0');
  const r = await mount(client);
  (client.appLatest as jest.Mock).mockClear();
  let answers: string[] = [];
  await act(async () => {
    answers = await Promise.all([control!.look(), control!.look()]);
  });
  expect(answers).toEqual(['offer', 'offer']);
  expect(client.appLatest).toHaveBeenCalledTimes(1);
  expect(mockNative.download).not.toHaveBeenCalled();
  expect(control?.phase).toBe('available');
  (client.appLatest as jest.Mock).mockResolvedValueOnce({platform: 'android', version: '1.1.0'});
  await act(async () => {
    answers = [await control!.look()];
  });
  expect(answers).toEqual(['latest']);
  await act(async () => r.unmount());
});
