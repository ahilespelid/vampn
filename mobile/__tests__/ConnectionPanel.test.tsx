import React from 'react';
import {AppState, Platform, Text} from 'react-native';
import Renderer, {act} from 'react-test-renderer';
import {TUNNEL_DOWN} from '../src/tunnel';
import {ConnectionPanel} from '../src/ConnectionPanel';

const now = 1700000000000;
const up = {...TUNNEL_DOWN, state: 'up' as const, name: 'one', handshakeAt: now, rx: 3000000, tx: 1000000};
const props = {status: up, phase: 'on' as const, label: 'VPN включён', now, upSince: now, refresh: 0};
let tree: Renderer.ReactTestRenderer;
const request = jest.fn();
const original = globalThis.fetch;
const response = (ip: string) => ({ok: true, text: async () => ip});
const text = () =>
  tree.root
    .findAllByType(Text)
    .map(node => node.props.children)
    .flat()
    .join(' ');
const press = async (id: string) => {
  await act(async () => tree.root.findByProps({testID: id}).props.onPress());
};

beforeEach(async () => {
  jest.useFakeTimers();
  globalThis.fetch = request.mockReset();
  await act(async () => {
    tree = Renderer.create(<ConnectionPanel {...props} />);
  });
});
afterEach(() => {
  act(() => tree?.unmount());
  globalThis.fetch = original;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('sums tunnel bytes but averages only observed traffic, resetting on counter rollback', () => {
  expect(text()).toContain('4,00 МБ');
  act(() => tree.update(<ConnectionPanel {...props} now={now + 10000} status={{...up, rx: 5000000, tx: 4000000}} />));
  expect(text()).toContain('9,00 МБ');
  expect(text()).toContain('4,00 Мбит/с');
  expect(text()).toContain('00:00:10');
  act(() => tree.update(<ConnectionPanel {...props} now={now + 11000} status={{...up, rx: 1, tx: 9000000}} />));
  expect(text()).toContain('00:00:00');
  expect(text()).not.toContain('4,00 Мбит/с');
});

it('retains the session average when the service screen is opened later', () => {
  act(() => tree.update(<ConnectionPanel {...props} status={{...up, rx: 6000000, tx: 2000000, elapsedMs: 16000}} />));
  expect(text()).toContain('4,00 Мбит/с');
  expect(text()).toContain('00:00:16');
  expect(text()).toContain('Время подключения');
});

it('shows which keys were actually started, independent of edited preferences', () => {
  act(() => tree.update(<ConnectionPanel {...props} status={{...up, name: 'alpha', extraNames: ['beta']}} />));
  expect(text()).toContain('alpha · beta');
});

it('distinguishes stale handshakes and disconnection from server health', () => {
  act(() => tree.update(<ConnectionPanel {...props} now={now + 210000} />));
  expect(text()).toContain('Нет свежего рукопожатия');
  act(() => tree.update(<ConnectionPanel {...props} phase="off" label="VPN выключен" status={TUNNEL_DOWN} />));
  expect(text()).toContain('VPN выключен');
  expect(text()).not.toContain('4,00 МБ');
});

it.each(['android', 'ios'] as const)('explains the application route on %s', os => {
  jest.replaceProperty(Platform, 'OS', os);
  act(() => tree.update(<ConnectionPanel {...props} />));
  expect(text()).toContain(os === 'android' ? 'обычно вне VPN' : 'зависит от маршрута');
});

it('checks only on demand without credentials, refreshes and hides the address', async () => {
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(response('8.8.8.8\n')).mockResolvedValueOnce(response('2606:4700:4700::1111'));
  await press('phone-ip-check');
  expect(request).toHaveBeenCalledWith(
    'https://api64.ipify.org',
    expect.objectContaining({credentials: 'omit', headers: {'Cache-Control': 'no-store'}}),
  );
  expect(text()).toContain('8.8.8.8');
  await act(async () => tree.update(<ConnectionPanel {...props} refresh={1} />));
  expect(text()).toContain('2606:4700:4700::1111');
  await press('phone-ip-hide');
  expect(text()).not.toContain('2606:4700:4700::1111');
});

it('forgets the previous IP when a tunnel restarts under the same name', async () => {
  request.mockResolvedValueOnce(response('8.8.8.8'));
  await press('phone-ip-check');
  act(() => tree.update(<ConnectionPanel {...props} now={now + 2000} status={{...up, rx: 100}} />));
  expect(text()).not.toContain('8.8.8.8');
  expect(request).toHaveBeenCalledTimes(1);
});

it.each(['192.168.1.1', '999.2.3.4', 'fe80::1', '2001:::1', '<html>'])('rejects invalid or local address %s', async ip => {
  request.mockResolvedValueOnce(response(ip));
  await press('phone-ip-check');
  expect(text()).toContain('IP недоступен');
});

it('aborts on timeout even if the transport ignores cancellation', async () => {
  request.mockReturnValueOnce(new Promise(() => {}));
  await press('phone-ip-check');
  act(() => jest.advanceTimersByTime(3500));
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  expect(text()).toContain('IP недоступен');
});

it('discards a late reply from another tunnel and cancels in background', async () => {
  let finish!: (value: ReturnType<typeof response>) => void;
  request.mockReturnValueOnce(
    new Promise(resolve => {
      finish = resolve;
    }),
  );
  const listener = jest.spyOn(AppState, 'addEventListener');
  act(() => tree.update(<ConnectionPanel {...props} phase="off" status={TUNNEL_DOWN} />));
  await press('phone-ip-check');
  act(() => tree.update(<ConnectionPanel {...props} />));
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => finish(response('8.8.8.8')));
  expect(text()).not.toContain('8.8.8.8');
  request.mockResolvedValueOnce(response('1.1.1.1'));
  await press('phone-ip-check');
  expect(text()).toContain('1.1.1.1');
  act(() => listener.mock.calls.at(-1)![1]('background'));
  expect(text()).not.toContain('1.1.1.1');
});
