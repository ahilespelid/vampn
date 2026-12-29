import {ApiError, type KeyToken} from '../src/api';
import {FRESH_WAIT_MS, forgetTokens, rememberedToken, tokenFor} from '../src/keyCache';

jest.mock('react-native-keychain', () => {
  const box: Record<string, string> = {};
  return {
    ACCESSIBLE: {AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'x'},
    getGenericPassword: async ({service}: {service: string}) => (box[service] ? {username: 'confs', password: box[service]} : false),
    setGenericPassword: async (_: string, password: string, {service}: {service: string}) => {
      box[service] = password;
      return true;
    },
    resetGenericPassword: async ({service}: {service: string}) => {
      delete box[service];
      return true;
    },
  };
});

const OLD: KeyToken = {name: 'anna', link: null, conf: '[Interface]\nPrivateKey = OLD'};
const NEW: KeyToken = {name: 'anna', link: null, conf: '[Interface]\nPrivateKey = NEW'};

afterEach(async () => {
  await forgetTokens();
  jest.useRealTimers();
});

test('сервер ответил - свежие настройки, и они запоминаются', async () => {
  expect(await tokenFor('anna', async () => NEW)).toEqual(NEW);
  expect(await rememberedToken('anna')).toEqual(NEW);
});

test('наш сервер недоступен - VPN включается по запомненным настройкам', async () => {
  await tokenFor('anna', async () => OLD);
  expect(await tokenFor('anna', async () => Promise.reject(new ApiError(0, 'network', 'Нет связи')))).toEqual(OLD);
  expect(await tokenFor('anna', async () => Promise.reject(new ApiError(502, 'bad_gateway', 'x')))).toEqual(OLD);
});

test('сервер сказал «нет» (ключ занят, удалён) - запомненное не используется', async () => {
  await tokenFor('anna', async () => OLD);
  await expect(tokenFor('anna', async () => Promise.reject(new ApiError(409, 'key_busy', 'занят')))).rejects.toThrow('занят');
});

test('сервер долго думает - через несколько секунд включаемся по запомненным', async () => {
  await tokenFor('anna', async () => OLD);
  const t0 = Date.now();
  expect(await tokenFor('anna', () => new Promise<KeyToken>(() => undefined))).toEqual(OLD);
  expect(Date.now() - t0).toBeGreaterThanOrEqual(FRESH_WAIT_MS - 50);
}, 10000);

test('без запомненного и без сервера - обычная ошибка; выход из аккаунта всё стирает', async () => {
  await expect(tokenFor('bob', async () => Promise.reject(new ApiError(0, 'network', 'Нет связи')))).rejects.toThrow('Нет связи');
  await tokenFor('anna', async () => OLD);
  await forgetTokens();
  expect(await rememberedToken('anna')).toBeNull();
});
