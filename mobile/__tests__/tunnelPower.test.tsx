import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';

type MockTunnel = {
  prepare: jest.Mock;
  connect: jest.Mock;
  disconnect: jest.Mock;
  status: jest.Mock;
  log: jest.Mock;
};

let mockModule: MockTunnel | null = null;
let mockState = 'down';
let mockHandshake = 0;
const mockApi = {keyLink: jest.fn(), shareConf: jest.fn()};

jest.mock('../specs/NativeVampnTunnel', () => ({
  getNativeVampnTunnel: () => mockModule,
}));

jest.mock('../src/auth', () => ({
  useAuth: () => ({api: mockApi}),
}));

import {TUNNEL_DOWN} from '../src/tunnel';
import {dropTunnel, lastTunnelKey, pickTunnelKey, powerLabel, powerPhase, rememberTunnelKey, switchToNewKey} from '../src/tunnelSession';
import {PowerButton, useTunnelPower} from '../src/TunnelPower';

function makeModule(): MockTunnel {
  return {
    prepare: jest.fn(async () => true),
    connect: jest.fn(async () => {
      mockState = 'up';
      mockHandshake = Date.now();
    }),
    disconnect: jest.fn(async () => {
      mockState = 'down';
      mockHandshake = 0;
    }),
    status: jest.fn(async () => JSON.stringify({state: mockState, handshake: mockHandshake, rx: 10, tx: 10, error: '', name: 'anna'})),
    log: jest.fn(async () => ''),
  };
}

type Power = ReturnType<typeof useTunnelPower>;
let power: Power;

type Foreign = {id: number; name: string} | null;

function Probe({names, known = true, foreign = null, lent = []}: {names: string[]; known?: boolean; foreign?: Foreign; lent?: string[]}) {
  power = useTunnelPower(names, known, foreign ? [foreign] : [], lent);
  return power.visible ? <PowerButton phase={power.phase} onPress={power.press} /> : null;
}

const mounted: ReactTestRenderer.ReactTestRenderer[] = [];

async function mount(names: string[], known = true, foreign: Foreign = null, lent: string[] = []) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = ReactTestRenderer.create(<Probe names={names} known={known} foreign={foreign} lent={lent} />);
  });
  mounted.push(tree);
  return tree;
}

// кнопка из прошлого теста не должна отвечать на события этого (смена ячейки ключа оповещает всех подписчиков)
afterEach(async () => {
  for (const tree of mounted.splice(0)) {
    await act(async () => {
      try {
        tree.unmount();
      } catch {
        // уже снят самим тестом
      }
    });
  }
});

beforeEach(async () => {
  mockModule = null;
  mockState = 'down';
  mockHandshake = 0;
  mockApi.keyLink.mockReset();
  mockApi.keyLink.mockResolvedValue({name: 'anna', link: 'vpn://x', conf: '[Interface]\nPrivateKey = x'});
  mockApi.shareConf.mockReset();
  mockApi.shareConf.mockResolvedValue({name: 'anna', link: null, conf: '[Interface]\nPrivateKey = friend'});
  await AsyncStorage.clear();
});

test('выбор ключа: последний подключённый, иначе первый; без ключей - никакого', () => {
  expect(pickTunnelKey([], 'anna')).toBeNull();
  expect(pickTunnelKey(['anna', 'boris'], null)).toBe('anna');
  expect(pickTunnelKey(['anna', 'boris'], 'boris')).toBe('boris');
  expect(pickTunnelKey(['anna', 'boris'], 'удалённый')).toBe('anna');
});

test('фазы кнопки: зелёная только после рукопожатия', () => {
  const up = {...TUNNEL_DOWN, state: 'up' as const};
  expect(powerPhase(TUNNEL_DOWN, '', false)).toBe('off');
  expect(powerPhase(TUNNEL_DOWN, '', true)).toBe('starting');
  expect(powerPhase(TUNNEL_DOWN, 'connect', false)).toBe('starting');
  expect(powerPhase(up, '', false)).toBe('starting');
  expect(powerPhase({...up, handshakeAt: 1}, '', false)).toBe('on');
  expect(powerPhase({...up, handshakeAt: 1}, 'disconnect', false)).toBe('stopping');
  expect(powerLabel('starting', true)).toBe('нет связи с VPN');
  expect(powerLabel('on', false)).toBe('VPN включён');
  expect(powerLabel('off', false)).toBe('VPN выключен');
});

test('выход из аккаунта: туннель разрывается и ключ кнопки забывается', async () => {
  mockModule = makeModule();
  await rememberTunnelKey('anna');
  await dropTunnel();
  expect(mockModule.disconnect).toHaveBeenCalledTimes(1);
  await expect(lastTunnelKey()).resolves.toBeNull();
});

test('выход из аккаунта без встроенного туннеля (Expo Go) ничего не ломает', async () => {
  await expect(dropTunnel()).resolves.toBeUndefined();
});

test('кнопки нет без ключей и без нативного модуля', async () => {
  mockModule = makeModule();
  let tree = await mount([]);
  expect(tree.toJSON()).toBeNull();
  await act(async () => tree.unmount());
  mockModule = null;
  tree = await mount(['anna']);
  expect(tree.toJSON()).toBeNull();
  await act(async () => tree.unmount());
});

test('красная кнопка берёт .conf ключа с сервера, подключает и становится зелёной; повторное нажатие разрывает', async () => {
  mockModule = makeModule();
  const tree = await mount(['anna']);
  expect(tree.root.findAllByProps({testID: 'tunnel-power-off'}).length).toBeGreaterThan(0);

  await act(async () => {
    await power.press();
  });
  expect(mockApi.keyLink).toHaveBeenCalledWith('anna');
  expect(mockModule.connect).toHaveBeenCalledWith('anna', '[Interface]\nPrivateKey = x');
  expect(power.phase).toBe('on');
  expect(tree.root.findAllByProps({testID: 'tunnel-power-on'}).length).toBeGreaterThan(0);
  await expect(lastTunnelKey()).resolves.toBe('anna');

  await act(async () => {
    await power.press();
  });
  expect(mockModule.disconnect).toHaveBeenCalledTimes(1);
  expect(power.phase).toBe('off');
  await act(async () => tree.unmount());
});

test('сервер не отдал .conf: туннель не трогаем, показываем понятную ошибку', async () => {
  mockModule = makeModule();
  mockApi.keyLink.mockResolvedValueOnce({name: 'anna', link: 'vpn://x', conf: null});
  const tree = await mount(['anna']);
  await act(async () => {
    await power.press();
  });
  expect(mockModule.connect).not.toHaveBeenCalled();
  expect(power.error).toContain('файл настроек');
  expect(power.phase).toBe('off');
  await act(async () => tree.unmount());
});

test('все ключи удалены при включённом туннеле: туннель разрывается, кнопка пропадает', async () => {
  mockModule = makeModule();
  mockState = 'up';
  mockHandshake = Date.now();
  const tree = await mount([]);
  expect(mockModule.disconnect).toHaveBeenCalled();
  expect(tree.toJSON()).toBeNull();
  await act(async () => tree.unmount());
});

test('пока пользователь не загружен, пустой список ключей туннель не разрывает', async () => {
  mockModule = makeModule();
  mockState = 'up';
  mockHandshake = Date.now();
  const tree = await mount([], false);
  expect(mockModule.disconnect).not.toHaveBeenCalled();
  await act(async () => tree.unmount());
});

test('ключ друга: кнопка берёт настройки через передачу, а не как свой ключ', async () => {
  mockModule = makeModule();
  const tree = await mount(['anna'], true, {id: 41, name: 'anna'});
  await act(async () => {
    await power.press();
  });
  expect(mockApi.shareConf).toHaveBeenCalledWith(41);
  expect(mockApi.keyLink).not.toHaveBeenCalled();
  expect(mockModule.connect).toHaveBeenCalledWith('anna', '[Interface]\nPrivateKey = friend');
  await act(async () => tree.unmount());
});

test('ключ ушёл к другу: туннель на нём разрывается, на другом своём ключе - нет', async () => {
  mockModule = makeModule();
  mockState = 'up';
  mockHandshake = Date.now();
  // туннель поднят на anna (см. makeModule), anna теперь у друга
  let tree = await mount(['boris'], true, null, ['anna']);
  expect(mockModule.disconnect).toHaveBeenCalledTimes(1);
  await act(async () => tree.unmount());
  mockState = 'up';
  mockHandshake = Date.now();
  mockModule.disconnect.mockClear();
  tree = await mount(['anna', 'boris'], true, null, []);
  expect(mockModule.disconnect).not.toHaveBeenCalled();
  await act(async () => tree.unmount());
});

test('чужой ключ забрали: туннель на нём разрывается', async () => {
  mockModule = makeModule();
  mockState = 'up';
  mockHandshake = Date.now();
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = ReactTestRenderer.create(<Probe names={['anna']} foreign={{id: 41, name: 'anna'}} />);
  });
  expect(mockModule.disconnect).not.toHaveBeenCalled();
  await act(async () => {
    tree.update(<Probe names={['boris']} foreign={null} />);
  });
  expect(mockModule.disconnect).toHaveBeenCalled();
  await act(async () => tree.unmount());
});

test('у ключа два сервера: основной молчит 10 с - туннель сам переходит на запасной того же ключа', async () => {
  jest.useFakeTimers();
  try {
    mockModule = makeModule();
    mockModule.connect.mockImplementation(async (_name: string, conf: string) => {
      mockState = 'up';
      mockHandshake = conf.includes('PrivateKey = B') ? Date.now() : 0;   // отвечает только запасной
    });
    const confs = [
      {cell: 4, ip: '192.0.2.4', primary: true, conf: '[Interface]\nPrivateKey = A'},
      {cell: 2, ip: '192.0.2.2', primary: false, country: 'DE', conf: '[Interface]\nPrivateKey = B'},
    ];
    mockApi.keyLink.mockResolvedValue({name: 'anna', link: 'vpn://x', conf: confs[0].conf, confs});
    await mount(['anna']);
    await act(async () => {
      await power.press();
    });
    expect(mockModule.connect).toHaveBeenLastCalledWith('anna', expect.stringContaining('PrivateKey = A'));
    for (let i = 0; i < 8; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    expect(mockModule.connect).toHaveBeenCalledTimes(1);   // 8 с - ещё ждём рукопожатия
    for (let i = 0; i < 8; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    expect(mockModule.connect).toHaveBeenLastCalledWith('anna', expect.stringContaining('PrivateKey = B'));
    expect(power.phase).toBe('on');
    expect(power.server).toBe('Германия');
    expect(power.label).toBe('VPN включён · Германия');
    expect(power.error).toBe('');
    const calls = mockModule.connect.mock.calls.length;
    for (let i = 0; i < 60; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    expect(mockModule.connect).toHaveBeenCalledTimes(calls);   // запасной отвечает - больше не переключается
  } finally {
    jest.useRealTimers();
  }
});

test('ни один сервер ключа не отвечает: туннель снят, интернет напрямую, «нет связи», через полминуты проба', async () => {
  jest.useFakeTimers();
  try {
    mockModule = makeModule();
    mockModule.connect.mockImplementation(async () => {
      mockState = 'up';
      mockHandshake = 0;
    });
    const confs = [
      {cell: 4, ip: '192.0.2.4', primary: true, conf: '[Interface]\nPrivateKey = A'},
      {cell: 2, ip: '192.0.2.2', primary: false, conf: '[Interface]\nPrivateKey = B'},
    ];
    mockApi.keyLink.mockResolvedValue({name: 'anna', link: 'vpn://x', conf: confs[0].conf, confs});
    await mount(['anna']);
    await act(async () => {
      await power.press();
    });
    for (let i = 0; i < 35; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    expect(mockModule.connect).toHaveBeenCalledTimes(2);   // основной, запасной - и туннель снят
    expect(mockModule.disconnect).toHaveBeenCalled();
    expect(power.stalled).toBe(true);
    expect(power.phase).toBe('starting');
    expect(power.error).toBe('');
    for (let i = 0; i < 32; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    expect(mockModule.connect.mock.calls.length).toBeGreaterThanOrEqual(3);   // полминуты напрямую - и проба
    await act(async () => {
      await power.press();
    });
    expect(power.stalled).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});

// ---------- ячейка, выбранная у ключа на этом устройстве ----------

const WORLD = [
  {cell: 4, ip: '192.0.2.4', primary: true, country: 'NL', conf: '[Interface]\nPrivateKey = A'},
  {cell: 2, ip: '192.0.2.2', primary: false, country: 'DE', conf: '[Interface]\nPrivateKey = B'},
];

test('выбранная страна замолчала - VPN переходит в другую и говорит об этом', async () => {
  jest.useFakeTimers();
  try {
    mockModule = makeModule();
    mockModule.connect.mockImplementation(async (_name: string, conf: string) => {
      mockState = 'up';
      mockHandshake = conf.includes('PrivateKey = A') ? Date.now() : 0;
    });
    mockApi.keyLink.mockResolvedValue({name: 'anna', link: 'vpn://x', conf: WORLD[0].conf, confs: WORLD});
    await AsyncStorage.setItem('@vampn/key-cells', JSON.stringify({anna: 2}));
    await mount(['anna']);
    await act(async () => {
      await power.press();
    });
    expect(mockModule.connect).toHaveBeenLastCalledWith('anna', expect.stringContaining('PrivateKey = B'));
    expect(power.notice).toBe('');
    for (let i = 0; i < 16; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    expect(mockModule.connect).toHaveBeenLastCalledWith('anna', expect.stringContaining('PrivateKey = A'));
    expect(power.label).toBe('VPN включён · Нидерланды');
    expect(power.notice).toBe('Германия: серверы сейчас не отвечают. Пока подключили через страну Нидерланды.');
    await act(async () => {
      await power.press();
    });
    expect(power.notice).toBe('');
  } finally {
    jest.useRealTimers();
  }
});

test('туннель меняет серверы сам: экран VPN не трогает, только показывает новую страну', async () => {
  jest.useFakeTimers();
  try {
    let cell = 4;
    const setServers = jest.fn(async () => undefined);
    mockModule = Object.assign(makeModule(), {setServers});
    mockModule.status.mockImplementation(async () => JSON.stringify({state: mockState, handshake: 0, rx: 0, tx: 9999, name: 'anna', auto: true, cell}));
    mockApi.keyLink.mockResolvedValue({name: 'anna', link: 'vpn://x', conf: WORLD[0].conf, confs: WORLD});
    await mount(['anna']);
    await act(async () => {
      await power.press();
    });
    expect(setServers).toHaveBeenCalledWith(JSON.stringify(WORLD.map(({cell: c, conf}) => ({cell: c, conf}))));
    expect(power.server).toBe('Нидерланды');
    cell = 2;
    for (let i = 0; i < 40; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    expect(power.server).toBe('Германия');
    expect(mockModule.connect).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('выбранной ячейки у ключа сейчас нет: подключается автоматически и говорит об этом', async () => {
  mockModule = makeModule();
  const confs = [
    {cell: 4, ip: '192.0.2.4', primary: true, name: 'vampn_4', conf: '[Interface]\nPrivateKey = A'},
    {cell: 2, ip: '192.0.2.2', primary: false, name: 'ams-main', conf: '[Interface]\nPrivateKey = B'},
  ];
  mockApi.keyLink.mockResolvedValue({name: 'anna', link: 'vpn://x', conf: confs[0].conf, confs});
  await AsyncStorage.setItem('@vampn/key-cells', JSON.stringify({anna: 7}));
  await mount(['anna']);
  await act(async () => {
    await power.press();
  });
  expect(mockModule.connect).toHaveBeenLastCalledWith('anna', expect.stringContaining('PrivateKey = A'));
  expect(power.notice).toContain('Выбранный сервер сейчас не отвечает');
});

test('ячейку у ключа включённого VPN сменили - VPN переподключается на неё сам', async () => {
  jest.useFakeTimers();
  try {
    mockModule = makeModule();
    const confs = [
      {cell: 4, ip: '192.0.2.4', primary: true, name: 'vampn_4', conf: '[Interface]\nPrivateKey = A'},
      {cell: 2, ip: '192.0.2.2', primary: false, name: 'ams-main', conf: '[Interface]\nPrivateKey = B'},
    ];
    mockApi.keyLink.mockResolvedValue({name: 'anna', link: 'vpn://x', conf: confs[0].conf, confs});
    const tree = await mount(['anna']);
    await act(async () => {
      await power.press();
    });
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    expect(power.phase).toBe('on');
    expect(mockModule.connect).toHaveBeenLastCalledWith('anna', expect.stringContaining('PrivateKey = A'));
    const {saveKeyCell} = require('../src/keyCells');
    await act(async () => {
      await saveKeyCell('anna', 2);
    });
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    expect(mockModule.disconnect).toHaveBeenCalledTimes(1);
    expect(mockModule.connect).toHaveBeenCalledTimes(2);
    expect(mockModule.connect).toHaveBeenLastCalledWith('anna', expect.stringContaining('PrivateKey = B'));
    await act(async () => {
      await saveKeyCell('boris', 4);   // другой ключ - VPN не трогаем
    });
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    expect(mockModule.connect).toHaveBeenCalledTimes(2);
    expect(mockModule.disconnect).toHaveBeenCalledTimes(1);
    await act(async () => tree.unmount());
  } finally {
    jest.useRealTimers();
  }
});

test('вставили новый ключ: кнопка включает его, а не прежний; прочие ключи остаются', async () => {
  mockModule = makeModule();
  await rememberTunnelKey('anna');
  await switchToNewKey('boris');              // вставили на вкладке «Ключи», главный экран ещё не открыт
  await mount(['anna', 'boris'], true, {id: 7, name: 'boris'});
  expect(power.keyName).toBe('boris');
  await act(async () => {
    await power.press();
  });
  expect(mockApi.shareConf).toHaveBeenCalledWith(7);
  expect(mockApi.keyLink).not.toHaveBeenCalled();
});

test('вставили новый ключ при включённом VPN: он переподключается через новый ключ один раз', async () => {
  mockModule = makeModule();
  mockState = 'up';
  mockHandshake = Date.now();
  await rememberTunnelKey('anna');
  await mount(['anna', 'boris'], true, {id: 7, name: 'boris'});
  expect(power.phase).toBe('on');
  await act(async () => {
    await switchToNewKey('boris');
  });
  await act(async () => {});
  expect(mockModule.disconnect).toHaveBeenCalledTimes(1);
  expect(mockApi.shareConf).toHaveBeenCalledTimes(1);
  expect(mockModule.connect).toHaveBeenCalledTimes(1);
  expect(mockModule.connect.mock.calls[0][0]).toBe('boris');
});
