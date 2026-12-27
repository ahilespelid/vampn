import {act, create, type ReactTestRenderer} from 'react-test-renderer';

import {getNativeVampnDesktop} from '../specs/NativeVampnDesktop';
import {useAppUpdate} from '../src/appUpdate';
import {ANSWER_MS, VersionLine} from '../src/VersionLine';

jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));
jest.mock('../specs/NativeVampnDesktop', () => ({getNativeVampnDesktop: jest.fn()}));
jest.mock('../src/appUpdate', () => ({useAppUpdate: jest.fn()}));
jest.mock('../src/intro/useIntro', () => ({useIntroControl: () => ({showing: false})}));
jest.mock('../src/sky/Sky', () => ({useSkyHands: () => ({act: () => undefined})}));

const desktop = {
  version: jest.fn(async () => '0.2.8'),
  updateOffer: jest.fn(async (): Promise<string | null> => null),
  updateCheck: jest.fn(async () => 'latest'),
  updateNow: jest.fn(async () => undefined),
  updateSeen: jest.fn(async () => undefined),
};
let tree: ReactTestRenderer;
const text = () => [tree.root.findAll(n => n.props.testID === 'version')[0]?.props.children].flat().join('');
const button = (id: string) => tree.root.findAll(n => n.props.testID === id && !!n.props.onPress)[0];
const draw = () => act(async () => { tree = create(<VersionLine />); });

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  desktop.updateOffer.mockResolvedValue(null);
  (getNativeVampnDesktop as jest.Mock).mockReturnValue(desktop);
  (useAppUpdate as jest.Mock).mockReturnValue(null);
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.useRealTimers();
});

test('стоит последняя: ответ виден несколько секунд, потом снова просто версия', async () => {
  await draw();
  expect(text()).toBe('Версия 0.2.8');
  await act(async () => button('version-check').props.onPress());
  expect(desktop.updateCheck).toHaveBeenCalledTimes(1);
  expect(text()).toBe('Версия 0.2.8, последняя');
  await act(async () => jest.advanceTimersByTime(ANSWER_MS + 10));
  expect(text()).toBe('Версия 0.2.8');
});

test('есть новая: сразу кнопка, нажатие ставит её', async () => {
  await draw();
  desktop.updateCheck.mockResolvedValueOnce('offer');
  desktop.updateOffer.mockResolvedValue(JSON.stringify({step: 'offer', version: '0.2.9', progress: null}));
  await act(async () => button('version-check').props.onPress());
  expect(button('version-check')).toBeUndefined();
  await act(async () => button('version-update').props.onPress());
  expect(desktop.updateNow).toHaveBeenCalledTimes(1);
  expect(text()).toBe('Скачиваем 0.2.9, 0%');
  expect(button('version-update')).toBeUndefined();
});

test('проверить не вышло - так и сказано, можно нажать ещё раз', async () => {
  await draw();
  desktop.updateCheck.mockRejectedValueOnce(new Error('нет связи'));
  await act(async () => button('version-check').props.onPress());
  expect(text()).toBe('Не получилось проверить');
  expect(button('version-check').props.disabled).toBe(false);
});

test('на телефоне проверка только смотрит, ставит нажатие', async () => {
  (getNativeVampnDesktop as jest.Mock).mockReturnValue(null);
  const phone = {phase: 'latest', installed: {version: '1.1.5'}, release: null as {version: string} | null, updated: null, look: jest.fn(async () => 'latest'), installNow: jest.fn()};
  (useAppUpdate as jest.Mock).mockReturnValue(phone);
  await draw();
  await act(async () => button('version-check').props.onPress());
  expect(phone.look).toHaveBeenCalledTimes(1);
  expect(phone.installNow).not.toHaveBeenCalled();
  (useAppUpdate as jest.Mock).mockReturnValue({...phone, phase: 'available', release: {version: '1.1.6'}});
  await act(async () => tree.update(<VersionLine />));
  await act(async () => button('version-update').props.onPress());
  expect(phone.installNow).toHaveBeenCalledTimes(1);
});
