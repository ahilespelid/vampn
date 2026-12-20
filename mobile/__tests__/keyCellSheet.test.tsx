import React from 'react';
import ReactTestRenderer, {act} from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';

let mockModule: object | null = {};
const mockApi = {keyLink: jest.fn(), shareConf: jest.fn()};

jest.mock('../specs/NativeVampnTunnel', () => ({
  getNativeVampnTunnel: () => mockModule,
}));

jest.mock('../src/auth', () => ({
  useAuth: () => ({api: mockApi}),
}));

import {KeyCellButton} from '../src/KeyCellSheet';
import {loadKeyCells} from '../src/keyCells';

const byTestId = (tree: ReactTestRenderer.ReactTestRenderer, id: string) => tree.root.findAll(n => n.props.testID === id)[0];
const has = (tree: ReactTestRenderer.ReactTestRenderer, id: string) => tree.root.findAll(n => n.props.testID === id).length > 0;
const flush = () => act(async () => new Promise<void>(r => setTimeout(r, 0)));

const CONFS = [
  {cell: 4, ip: '192.0.2.4', primary: true, name: 'vampn_4', conf: '[Interface]\nPrivateKey = A'},
  {cell: 2, ip: '192.0.2.2', primary: false, name: 'ams-main', conf: '[Interface]\nPrivateKey = B'},
];

beforeEach(async () => {
  mockModule = {};
  mockApi.keyLink.mockReset();
  mockApi.keyLink.mockResolvedValue({name: 'anna', link: 'vpn://x', conf: CONFS[0].conf, confs: CONFS});
  mockApi.shareConf.mockReset();
  mockApi.shareConf.mockResolvedValue({name: 'anna', link: null, conf: CONFS[0].conf, confs: CONFS});
  await AsyncStorage.clear();
});

async function render(el: React.ReactElement) {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = ReactTestRenderer.create(el);
  });
  await flush();
  return tree;
}

test('ячейка у ключа: «авто» по умолчанию, список ячеек ключа, выбор запоминается на устройстве', async () => {
  const tree = await render(<KeyCellButton name="anna" title="телефон" />);
  expect(byTestId(tree, 'key-cell-anna').props.title).toBe('ячейка: авто');
  await act(async () => {
    await byTestId(tree, 'key-cell-anna').props.onPress();
  });
  expect(mockApi.keyLink).toHaveBeenCalledWith('anna');
  expect(byTestId(tree, 'key-cell-auto').props.selected).toBe(true);
  expect(has(tree, 'key-cell-pick-4')).toBe(true);
  expect(has(tree, 'key-cell-pick-2')).toBe(true);
  await act(async () => {
    await byTestId(tree, 'key-cell-pick-2').props.onPress();
  });
  await flush();
  expect(await loadKeyCells()).toEqual({anna: 2});
  expect(byTestId(tree, 'key-cell-anna').props.title).toBe('ячейка: 2 · ams-main');
  // обратно на «авто»
  await act(async () => {
    await byTestId(tree, 'key-cell-anna').props.onPress();
  });
  expect(byTestId(tree, 'key-cell-pick-2').props.selected).toBe(true);
  expect(byTestId(tree, 'key-cell-auto').props.selected).toBe(false);
  await act(async () => {
    await byTestId(tree, 'key-cell-auto').props.onPress();
  });
  await flush();
  expect(await loadKeyCells()).toEqual({});
  expect(byTestId(tree, 'key-cell-anna').props.title).toBe('ячейка: авто');
});

test('ключ друга: ячейки берутся через передачу', async () => {
  const tree = await render(<KeyCellButton name="anna" shareId={7} />);
  await act(async () => {
    await byTestId(tree, 'key-cell-anna').props.onPress();
  });
  expect(mockApi.shareConf).toHaveBeenCalledWith(7);
  expect(mockApi.keyLink).not.toHaveBeenCalled();
  expect(has(tree, 'key-cell-pick-2')).toBe(true);
});

test('без встроенного туннеля (Expo Go) выбора ячейки нет', async () => {
  mockModule = null;
  const tree = await render(<KeyCellButton name="anna" />);
  expect(has(tree, 'key-cell-anna')).toBe(false);
});
