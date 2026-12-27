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
  main: 'acc:grigo',
  keys: [
    {id: 'acc:grigo', name: 'grigo', account: 'grigo', countries: ['NL', 'DE']},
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

const onBack = jest.fn();
let view: ReactTestRenderer;
const node = (id: string) => view.root.findAll(n => n.props.testID === id && !!(n.props.onPress ?? n.props.onValueChange ?? n.props.onChangeText))[0];
const press = (id: string) => act(async () => node(id).props.onPress());

beforeEach(async () => {
  jest.useFakeTimers();
  onBack.mockReset();
  mockRoutes.mockReset();
  mockRoutes.mockImplementation(async (what: string) => JSON.stringify(what in answers ? answers[what] : start));
  await act(async () => {
    view = create(
      <SafeAreaProvider initialMetrics={metrics}>
        <RoutesScreen onBack={onBack} />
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

test('у программы своя страна: видна в списке, выбирается в записи и при добавлении', async () => {
  await press('rule-Claude');
  await press('route-country-DE');
  expect(calls('rule')).toEqual([{id: '1', way: 'vpn', country: 'DE'}]);
  await act(async () => node('route-country-main').props.onPress());   // и так «как весь VPN» - менять нечего
  expect(calls('rule')).toHaveLength(1);
  mockRoutes.mockResolvedValueOnce(JSON.stringify({...start, other: false, rules: [{...start.rules[0], key: null, country: 'DE'}]}));
  await press('way-vpn');
  expect(shows('Через VPN, Германия')).toBe(true);
  await press('routes-add-app');
  await press('app-Telegram');
  await press('route-country-NL');
  await press('apps-add');
  expect(calls('addApps')).toEqual([{apps: [{name: 'Telegram', path: 'C:\\T.exe'}], way: 'vpn', country: 'NL'}]);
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

test('без правок сохранять нечего, «назад» просто уходит', async () => {
  expect(node('routes-save').props.disabled).toBe(true);
  await press('page-back');
  expect(onBack).toHaveBeenCalledTimes(1);
});

test('правка ждёт «Сохранить», после него сказано, что VPN переподключился', async () => {
  mockRoutes.mockResolvedValueOnce(JSON.stringify({...start, dirty: true}));
  await act(async () => node('switch-Claude').props.onValueChange(false));
  expect(calls('save')).toHaveLength(0);
  mockRoutes.mockResolvedValueOnce(JSON.stringify({...start, dirty: false, vpn: 'applied'}));
  await press('routes-save');
  expect(calls('save')).toHaveLength(1);
  expect(shows('Сохранено. VPN переподключился и работает по новым настройкам.')).toBe(true);
});

test('уход с несохранёнными правками спрашивает, «Не сохранять» их бросает', async () => {
  mockRoutes.mockResolvedValueOnce(JSON.stringify({...start, dirty: true}));
  await act(async () => node('switch-Claude').props.onValueChange(false));
  await press('page-back');
  expect(onBack).not.toHaveBeenCalled();
  await press('leave-drop');
  expect(calls('reset')).toHaveLength(1);
  expect(onBack).toHaveBeenCalledTimes(1);
});

test('VPN не переподключился - видна причина, экран не закрывается', async () => {
  mockRoutes.mockResolvedValueOnce(JSON.stringify({...start, dirty: true}));
  await act(async () => node('switch-Claude').props.onValueChange(false));
  await press('page-back');
  mockRoutes.mockResolvedValueOnce(JSON.stringify({...start, vpn: 'failed', problem: 'Служба не ответила.'}));
  await press('leave-save');
  expect(shows('Сохранено, но VPN не переподключился. Служба не ответила.')).toBe(true);
  expect(onBack).not.toHaveBeenCalled();
});
