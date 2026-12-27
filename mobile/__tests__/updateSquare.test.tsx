import {act, create, type ReactTestRenderer} from 'react-test-renderer';

import {getNativeVampnDesktop} from '../specs/NativeVampnDesktop';
import {useAppUpdate} from '../src/appUpdate';
import {useIntroControl} from '../src/intro/useIntro';
import {DONE_MS, NOTCH_MS, UpdateSquare} from '../src/UpdateSquare';

jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));
const mockAct = jest.fn();
jest.mock('../specs/NativeVampnDesktop', () => ({getNativeVampnDesktop: jest.fn()}));
jest.mock('../src/appUpdate', () => ({useAppUpdate: jest.fn()}));
jest.mock('../src/intro/useIntro', () => ({useIntroControl: jest.fn()}));
jest.mock('../src/sky/Sky', () => {
  const sky = {act: (o: unknown) => mockAct(o)};
  return {useSkyHands: () => sky};
});

const updateOffer = jest.fn();
const updateNow = jest.fn(async () => undefined);
const updateSeen = jest.fn(async () => undefined);
let tree: ReactTestRenderer;

const look = (step: string, progress: number | null = null) => JSON.stringify({step, version: '0.2.6', progress});
const button = () => tree.root.findAll(n => n.props.testID === 'update-square' && !!n.props.onPress)[0];
const notch = () => tree.root.findAll(n => n.props.testID === 'update-notch')[0];
const label = () => button()?.props.accessibilityLabel;
const draw = async (offer: string | null) => {
  updateOffer.mockResolvedValue(offer);
  await act(async () => {
    tree = create(<UpdateSquare />);
  });
};
const wait = (ms: number) => act(async () => jest.advanceTimersByTime(ms));

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  (getNativeVampnDesktop as jest.Mock).mockReturnValue({updateOffer, updateNow, updateSeen});
  (useAppUpdate as jest.Mock).mockReturnValue(null);
  (useIntroControl as jest.Mock).mockReturnValue({showing: false});
});
afterEach(async () => {
  await act(async () => tree.unmount());
  jest.useRealTimers();
});

test('новой версии нет - ничего не видно', async () => {
  await draw(null);
  expect(button()).toBeUndefined();
});

test('вышла новая версия: нажатие начинает загрузку, и видно это сразу', async () => {
  await draw(look('offer'));
  expect(label()).toBe('Обновить до версии 0.2.6');
  await act(async () => button().props.onPress());
  expect(updateNow).toHaveBeenCalledTimes(1);
  expect(label()).toBe('Обновляется до версии 0.2.6, 0%');
  expect(button().props.disabled).toBe(true);
});

test('чёлка говорит о новой версии один раз и уходит сама, квадратик остаётся', async () => {
  const offer = JSON.stringify({step: 'offer', version: '0.3.1', progress: null});
  (useIntroControl as jest.Mock).mockReturnValue({showing: true});
  await draw(offer);
  expect(notch()).toBeUndefined();
  (useIntroControl as jest.Mock).mockReturnValue({showing: false});
  await act(async () => tree.update(<UpdateSquare />));
  expect(JSON.stringify(tree.toJSON())).toContain('Вышла версия 0.3.1. Скачайте ниже');
  await wait(NOTCH_MS + 3000);
  expect(notch()).toBeUndefined();
  expect(label()).toBe('Обновить до версии 0.3.1');
  expect(mockAct).not.toHaveBeenCalled();
  await act(async () => tree.unmount());
  await draw(offer);
  expect(notch()).toBeUndefined();
});

test('не получилось - можно нажать ещё раз', async () => {
  await draw(look('fail'));
  await act(async () => button().props.onPress());
  expect(updateNow).toHaveBeenCalledTimes(1);
});

test('обновилось: галочка со звуком, через три секунды исчезает и больше не показывается', async () => {
  await draw(look('done'));
  expect(label()).toBe('Обновлено до версии 0.2.6');
  expect(mockAct).toHaveBeenCalledWith({sound: 'done'});
  expect(updateSeen).not.toHaveBeenCalled();
  updateOffer.mockResolvedValue(null);
  await wait(DONE_MS + 1000);
  expect(updateSeen).toHaveBeenCalledTimes(1);
  expect(button()).toBeUndefined();
});

test('пока идёт заставка, «Обновлено» ждёт', async () => {
  (useIntroControl as jest.Mock).mockReturnValue({showing: true});
  await draw(look('done'));
  expect(button()).toBeUndefined();
  expect(mockAct).not.toHaveBeenCalled();
});

test('на Android тот же квадратик: предлагает, просит разрешение, говорит «Обновлено»', async () => {
  (getNativeVampnDesktop as jest.Mock).mockReturnValue(null);
  const phone = {phase: 'available', release: {version: '1.1.3'}, updated: null as string | null, installNow: jest.fn(), allowInstalls: jest.fn(), seen: jest.fn()};
  (useAppUpdate as jest.Mock).mockReturnValue(phone);
  await draw(null);
  expect(label()).toBe('Обновить до версии 1.1.3');
  await act(async () => button().props.onPress());
  expect(phone.installNow).toHaveBeenCalled();
  phone.phase = 'permission';
  await act(async () => tree.update(<UpdateSquare />));
  await act(async () => button().props.onPress());
  expect(phone.allowInstalls).toHaveBeenCalled();
  phone.phase = 'latest';
  await act(async () => tree.update(<UpdateSquare />));
  expect(button()).toBeUndefined();
  phone.updated = '1.1.3';
  await act(async () => tree.update(<UpdateSquare />));
  expect(label()).toBe('Обновлено до версии 1.1.3');
  await wait(DONE_MS + 1000);
  expect(phone.seen).toHaveBeenCalled();
});
