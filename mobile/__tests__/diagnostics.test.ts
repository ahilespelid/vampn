import AsyncStorage from '@react-native-async-storage/async-storage';
import {record, report, clearJournal} from '../src/diagnostics';

beforeEach(() => AsyncStorage.clear());

test('concurrent writes retain the last 100 events and clear removes history', async () => {
  record('start');
  for (let n = 0; n < 100; n++) record('connect');
  const text = await report();
  expect(text.match(/VPN: подключение/g)).toHaveLength(100);
  expect(text).not.toContain('Запуск');
  await clearJournal();
  expect(await report()).not.toContain('подключение');
});

test('no exception messages, extra fields or unrecognized events in export', async () => {
  const secret = 'PrivateKey=secret user@example.com';
  await AsyncStorage.setItem('diagnostics.v1', JSON.stringify([
    {time: 123, event: 'start', extra: secret}, {time: 123, event: secret}, null,
  ]));
  record('connectError', new TypeError(secret));
  record('login', Object.assign(new Error(secret), {name: 'ApiError', status: 403, code: secret}));
  const text = await report();
  expect(text).toContain('HTTP 403');
  expect(text).toContain('Запуск');
  expect(text).toContain('TypeError');
  expect(text).not.toContain('secret');
  expect(await AsyncStorage.getItem('diagnostics.v1')).not.toContain('secret');
});
