import AsyncStorage from '@react-native-async-storage/async-storage';

import {cellTitle, loadKeyCells, normalizeKeyCells, onKeyCellChange, pickConfs, saveKeyCell} from '../src/keyCells';

const CONFS = [
  {cell: 4, ip: '192.0.2.4', primary: true, name: 'vampn_4', conf: '[Interface]\nPrivateKey = A'},
  {cell: 2, ip: '192.0.2.2', primary: false, name: 'ams-main', conf: '[Interface]\nPrivateKey = B'},
];

beforeEach(async () => {
  await AsyncStorage.clear();
});

test('выбор ячейки хранится по ключу; «авто» - записи нет; мусор не берётся', async () => {
  expect(await loadKeyCells()).toEqual({});
  await saveKeyCell('anna', 2);
  await saveKeyCell('boris', 4);
  expect(await loadKeyCells()).toEqual({anna: 2, boris: 4});
  await saveKeyCell('anna', null);
  expect(await loadKeyCells()).toEqual({boris: 4});
  expect(normalizeKeyCells({anna: 2, 'плохое имя': 3, boris: 0, cid: 2.5, dan: '3', eve: 1000, fil: 7})).toEqual({anna: 2, fil: 7});
  await AsyncStorage.setItem('@vampn/key-cells', 'не json');
  expect(await loadKeyCells()).toEqual({});
});

test('смена выбора оповещает подписчиков (включённый VPN переподключается сам)', async () => {
  const seen: string[] = [];
  const off = onKeyCellChange(name => seen.push(name));
  await saveKeyCell('anna', 2);
  off();
  await saveKeyCell('anna', 4);
  expect(seen).toEqual(['anna']);
});

test('что поднимать: выбранная ячейка первой; её нет - все, как «авто», с предупреждением', () => {
  expect(pickConfs(CONFS, undefined)).toEqual({confs: CONFS, pinned: null, notice: ''});
  const hit = pickConfs(CONFS, 2);
  expect(hit.confs[0]).toBe(CONFS[1]);
  expect(hit.confs).toHaveLength(CONFS.length);
  expect(hit.pinned).toBe(CONFS[1]);
  expect(hit.notice).toBe('');
  const miss = pickConfs(CONFS, 7);
  expect(miss.confs).toEqual(CONFS);
  expect(miss.pinned).toBeNull();
  expect(miss.notice).toContain('Выбранный сервер сейчас не отвечает');
  const legacy = [{cell: 0, ip: null, primary: true, conf: '[Interface]\nPrivateKey = L'}];
  expect(pickConfs(legacy, 2).notice).toContain('Выбрать страну сейчас нельзя');
  expect(pickConfs(legacy, 2).confs).toEqual(legacy);
});

test('страна: замолчал выбранный сервер - следующий в той же стране, молчит вся страна - остальные', () => {
  const at = (cell: number, country: string) => ({...CONFS[0], cell, country});
  const all = [at(1, 'NL'), at(2, 'DE'), at(3, 'NL'), at(4, 'DE')];
  expect(pickConfs(all, 4).confs.map(c => c.cell)).toEqual([4, 2, 1, 3]);
});

test('подпись ячейки: номер и имя; без имени (старый сервер) - «ячейка N»', () => {
  expect(cellTitle(CONFS[1])).toBe('2 · ams-main');
  expect(cellTitle({cell: 3, name: null})).toBe('ячейка 3');
  expect(cellTitle({cell: 3})).toBe('ячейка 3');
});
