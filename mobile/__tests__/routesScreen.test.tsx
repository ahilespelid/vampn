import {act, create, type ReactTestRenderer} from 'react-test-renderer';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {RoutesScreen} from '../src/screens/RoutesScreen';

const mockRoutes = jest.fn();
const mockAuth = {user: {email: 'a@b.ru', role: 'user', accounts: [{name: 'grigo', role: 'user', label: 'Мой компьютер'}]}, link: 'ok'};
jest.mock('../specs/NativeVampnDesktop', () => ({getNativeVampnDesktop: () => ({routes: mockRoutes})}));
jest.mock('../src/auth', () => ({useAuth: () => mockAuth}));

const start = {
  other: true,
  kill: true,
  lan: true,
  keys: [
    {id: 'acc:grigo', name: 'grigo', account: 'grigo'},
    {id: 'x', name: 'Чужой', account: ''},
  ],
  rules: [
    {id: '1', app: 'C:\\Claude.exe', title: 'Claude', way: 'vpn', key: 'acc:grigo'},
    {id: '2', app: null, title: 'bank.ru', way: 'direct', key: null},
  ],
};
const answers: Record<string, unknown> = {
  icon: null,
  browse: null,
  apps: [
    {name: 'Telegram', path: 'C:\\T.exe'},
    {name: 'Claude', path: 'c:\\claude.EXE'},
  ],
};
const metrics = {frame: {x: 0, y: 0, width: 440, height: 860}, insets: {top: 0, left: 0, right: 0, bottom: 0}};
const calls = (what: string) => mockRoutes.mock.calls.filter(c => c[0] === what).map(c => JSON.parse(c[1]));

let view: ReactTestRenderer;
const node = (id: string) => view.root.findAll(n => n.props.testID === id && !!(n.props.onPress ?? n.props.onValueChange ?? n.props.onChangeText))[0];
const press = (id: string) => act(async () => node(id).props.onPress());

beforeEach(async () => {
  jest.useFakeTimers();
  mockRoutes.mockReset();
  mockRoutes.mockImplementation(async (what: string) => JSON.stringify(what in answers ? answers[what] : start));
  await act(async () => {
    view = create(
      <SafeAreaProvider initialMetrics={metrics}>
        <RoutesScreen onBack={jest.fn()} />
      </SafeAreaProvider>,
    );
  });
});
afterEach(async () => {
  await act(async () => view.unmount());
  jest.useRealTimers();
});

const shows = (text: string) => view.root.findAll(n => n.props.children === text).length > 0;

test('ключ записи показан именем, которое дал человек', () => {
  expect(shows('Через VPN, ключ Мой компьютер')).toBe(true);
});

test('выключатель ведёт запись напрямую, «Все через VPN» - весь список', async () => {
  await act(async () => node('switch-Claude').props.onValueChange(false));
  expect(calls('rule')).toEqual([{id: '1', way: 'direct'}]);
  await press('routes-all');
  expect(calls('all')).toEqual([{via: true}]);
});

test('в записи меняются дорога и ключ, запись убирается', async () => {
  await press('rule-Claude');
  await press('way-block');
  await press('key-x');
  await press('key-main');
  await press('rule-remove');
  expect(calls('rule')).toEqual([
    {id: '1', way: 'block'},
    {id: '1', way: 'vpn', key: 'x'},
    {id: '1', way: 'vpn', key: null},
  ]);
  expect(calls('remove')).toEqual([{id: '1'}]);
});

test('добавленной программы в выборе нет, новая добавляется напрямую', async () => {
  await press('routes-add-app');
  expect(node('app-Claude')).toBeUndefined();
  await press('app-Telegram');
  await press('apps-add');
  expect(calls('addApps')).toEqual([{apps: [{name: 'Telegram', path: 'C:\\T.exe'}], way: 'direct'}]);
});

test('непонятый сайт остаётся в поле с объяснением', async () => {
  await press('routes-add-site');
  await act(async () => node('site-text').props.onChangeText('ya.ru ерунда'));
  mockRoutes.mockResolvedValueOnce(JSON.stringify({...start, bad: ['ерунда']}));
  await press('site-add');
  expect(calls('add')).toEqual([{text: 'ya.ru ерунда', way: 'direct'}]);
  expect(node('site-text').props.value).toBe('ерунда');
});
