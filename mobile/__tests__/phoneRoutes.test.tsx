import {Platform} from 'react-native';
import {act, create, type ReactTestRenderer} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {phoneRoutes} from '../src/phoneRoutes';
import {RoutesScreen} from '../src/screens/RoutesScreen';

const mockTunnel = {appRoutes: jest.fn(), setAppRoutes: jest.fn(), appList: jest.fn(), appIcon: jest.fn()};
const mockAuth = {user: {email: 'a@b.ru', role: 'user', accounts: []}, link: 'ok'};
jest.mock('../specs/NativeVampnTunnel', () => ({getNativeVampnTunnel: () => mockTunnel}));
jest.mock('../specs/NativeVampnDesktop', () => ({getNativeVampnDesktop: () => null}));
jest.mock('../src/auth', () => ({useAuth: () => mockAuth}));

const metrics = {frame: {x: 0, y: 0, width: 390, height: 800}, insets: {top: 0, left: 0, right: 0, bottom: 0}};
let view: ReactTestRenderer;
const all = (id: string) => view.root.findAll(n => n.props.testID === id && !!(n.props.onPress ?? n.props.onValueChange ?? n.props.onChange));
const press = (id: string) => act(async () => all(id)[0].props.onPress());
const shows = (text: string) => view.root.findAll(n => n.props.children === text).length > 0;
const sent = () => mockTunnel.setAppRoutes.mock.calls.map(c => JSON.parse(c[0]));
const everything = (label: string) =>
  act(async () => view.root.findAll(n => n.props.accessibilityRole === 'tab' && n.props.onPress && n.findAll(x => x.props.children === label).length > 0)[0].props.onPress());

const open = async (stored: object) => {
  mockTunnel.appRoutes.mockResolvedValue(JSON.stringify(stored));
  await act(async () => {
    view = create(
      <SafeAreaProvider initialMetrics={metrics}>
        <RoutesScreen onBack={() => undefined} />
      </SafeAreaProvider>,
    );
  });
};

beforeEach(() => {
  jest.useFakeTimers();
  Object.values(mockTunnel).forEach(f => f.mockReset());
  mockTunnel.setAppRoutes.mockResolvedValue('off');
  mockTunnel.appIcon.mockResolvedValue(null);
  mockTunnel.appList.mockResolvedValue(JSON.stringify([{name: 'Банк', path: 'ru.bank'}, {name: 'Видео', path: 'com.video'}]));
});
afterEach(async () => {
  await act(async () => view?.unmount());
  jest.useRealTimers();
});

const bank = {pkg: 'ru.bank', title: 'Банк', way: 'direct'};

test('приложение добавляется напрямую и уходит в телефон только после «Сохранить»', async () => {
  await open({other: true, apps: []});
  await press('routes-add-app');
  await press('app-Банк');
  await press('apps-add');
  expect(sent()).toEqual([]);
  await press('routes-save');
  expect(sent()).toEqual([{other: true, apps: [bank]}]);
  expect(shows('Сохранено. Заработает, когда включите VPN.')).toBe(true);
});

test('того, что умеет только компьютер, на телефоне нет', async () => {
  await open({other: true, apps: [bank]});
  await press('rule-Банк');
  for (const id of ['routes-add-site', 'routes-more', 'way-block', 'apps-browse']) {
    expect(all(id)).toHaveLength(0);
  }
  await press('way-vpn');
  await press('routes-save');
  expect(sent()).toEqual([{other: true, apps: [{...bank, way: 'vpn'}]}]);
});

test('«всё напрямую» без единого приложения через VPN не сохраняется', async () => {
  await open({other: true, apps: [bank]});
  await everything('Напрямую');
  await press('routes-save');
  expect(sent()).toEqual([]);
  expect(shows('Добавьте хотя бы одно приложение, которое пойдёт через VPN.')).toBe(true);
});

test('VPN не переподключился: правила сохранены, причина видна', async () => {
  await open({other: true, apps: [bank]});
  await press('rule-Банк');
  await press('rule-remove');
  mockTunnel.setAppRoutes.mockResolvedValue('failed:нет разрешения');
  await press('routes-save');
  expect(sent()).toEqual([{other: true, apps: []}]);
  expect(shows('Сохранено, но VPN не переподключился. нет разрешения')).toBe(true);
});

test('строка в настройках - только на Android', () => {
  const os = Platform.OS;
  Platform.OS = 'android';
  expect(phoneRoutes()).toBe(true);
  Platform.OS = 'ios';
  expect(phoneRoutes()).toBe(false);
  Platform.OS = os;
});
