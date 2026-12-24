import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';

type MockTunnel = {
  prepare: jest.Mock;
  connect: jest.Mock;
  disconnect: jest.Mock;
  status: jest.Mock;
  log: jest.Mock;
};

let mockModule: MockTunnel | null = null;
let mockState = 'down';

jest.mock('../src/auth', () => ({
  useAuth: () => ({apiUrl:'https://test.invalid', user:{email:'block@test.invalid',accounts:[{name:'vampn'}]}}),
}));

jest.mock('../specs/NativeVampnTunnel', () => ({
  getNativeVampnTunnel: () => mockModule,
}));

import {TunnelBlock} from '../src/TunnelBlock';

function makeModule(): MockTunnel {
  return {
    prepare: jest.fn(async () => true),
    connect: jest.fn(async () => {
      mockState = 'up';
    }),
    disconnect: jest.fn(async () => {
      mockState = 'down';
    }),
    status: jest.fn(async () =>
      JSON.stringify({state: mockState, handshake: Date.now() - 5000, rx: 2048, tx: 1024, error: '', name: 'vampn'}),
    ),
    log: jest.fn(async () => 'D/Tun/vampn: peer(abc) - Sending handshake initiation'),
  };
}

function texts(tree: ReactTestRenderer.ReactTestRenderer): string {
  return tree.root
    .findAll(n => (n.type as unknown) === 'Text')
    .map(n => n.children.join(''))
    .join('|');
}

async function mount(props = {name: 'vampn', conf: '[Interface]\nPrivateKey = x'}) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = ReactTestRenderer.create(<TunnelBlock {...props} />);
  });
  return tree;
}

beforeEach(() => {
  mockState = 'down';
  mockModule = null;
});

test('в Expo Go (нет модуля) блок объясняет, что делать, и кнопок подключения нет', async () => {
  const tree = await mount();
  expect(texts(tree)).toContain('Expo Go');
  expect(tree.root.findAllByProps({testID: 'tunnel-connect'})).toHaveLength(0);
  await act(async () => tree.unmount());
});

test('кнопка «подключить» просит разрешение, поднимает туннель с .conf ключа и сменяется на «отключить»', async () => {
  mockModule = makeModule();
  const tree = await mount();
  expect(tree.root.findAllByProps({testID: 'tunnel-disconnect'})).toHaveLength(0);

  await act(async () => {
    tree.root.findAllByProps({testID: 'tunnel-connect'})[0].props.onPress();
  });
  expect(mockModule.prepare).toHaveBeenCalledTimes(1);
  expect(mockModule.connect).toHaveBeenCalledWith('vampn', '[Interface]\nPrivateKey = x');

  expect(tree.root.findAllByProps({testID: 'tunnel-disconnect'}).length).toBeGreaterThan(0);
  expect(tree.root.findAllByProps({testID: 'tunnel-connect'})).toHaveLength(0);
  expect(texts(tree)).toContain('подключено: vampn');
  expect(texts(tree)).toContain('2,0 КБ / 1,0 КБ');

  await act(async () => {
    tree.root.findAllByProps({testID: 'tunnel-disconnect'})[0].props.onPress();
  });
  expect(mockModule.disconnect).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByProps({testID: 'tunnel-connect'}).length).toBeGreaterThan(0);
  await act(async () => tree.unmount());
});

test('ошибка подключения показывается на экране и не роняет блок', async () => {
  mockModule = makeModule();
  mockModule.connect.mockRejectedValueOnce(new Error('VPN_NOT_AUTHORIZED'));
  const tree = await mount();
  await act(async () => {
    tree.root.findAllByProps({testID: 'tunnel-connect'})[0].props.onPress();
  });
  expect(texts(tree)).toContain('VPN_NOT_AUTHORIZED');
  expect(tree.root.findAllByProps({testID: 'tunnel-connect'}).length).toBeGreaterThan(0);
  await act(async () => tree.unmount());
});

test('без .conf кнопка подключения заблокирована', async () => {
  mockModule = makeModule();
  const tree = await mount({name: 'vampn', conf: ''});
  expect(tree.root.findAllByProps({testID: 'tunnel-connect'})[0].props.disabled).toBe(true);
  await act(async () => tree.unmount());
});

test('журнал туннеля: кнопка показывает строки, «скрыть журнал» убирает их', async () => {
  mockModule = makeModule();
  const tree = await mount();
  await act(async () => {
    tree.root.findByProps({testID: 'tunnel-log'}).props.onPress();
  });
  expect(mockModule.log).toHaveBeenCalledTimes(1);
  expect(texts(tree)).toContain('Sending handshake initiation');
  expect(tree.root.findAllByProps({testID: 'tunnel-log-share'}).length).toBeGreaterThan(0);
  await act(async () => {
    tree.root.findAllByProps({testID: 'tunnel-log-hide'})[0].props.onPress();
  });
  expect(texts(tree)).not.toContain('Sending handshake initiation');
  await act(async () => tree.unmount());
});

test('журнал туннеля: ошибка чтения показывается текстом, экран не падает', async () => {
  mockModule = makeModule();
  mockModule.log.mockRejectedValueOnce(new Error('logcat недоступен'));
  const tree = await mount();
  await act(async () => {
    tree.root.findByProps({testID: 'tunnel-log'}).props.onPress();
  });
  expect(texts(tree)).toContain('logcat недоступен');
  await act(async () => tree.unmount());
});
