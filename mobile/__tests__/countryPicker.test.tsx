import AsyncStorage from '@react-native-async-storage/async-storage';
import {act, create, type ReactTestRenderer} from 'react-test-renderer';

const mockApi = {keyLink: jest.fn(), shareConf: jest.fn()};
jest.mock('../src/auth', () => ({useAuth: () => ({api: mockApi})}));

import {choices, placesOf, savePlaces, withKnownCountries} from '../src/countries';
import {CountryPicker} from '../src/CountryPicker';
import {loadKeyCells} from '../src/keyCells';

const conf = (cell: number, country: string | null, primary = false) => ({cell, country, primary, ip: null, conf: `[Interface]\nPrivateKey = ${cell}`});
const tap = async (tree: ReactTestRenderer, id: string) => {
  await act(async () => {
    tree.root.findAll(n => n.props.testID === id && n.props.onPress)[0].props.onPress();
  });
};
const words = (tree: ReactTestRenderer) => JSON.stringify(tree.toJSON());
const mount = async (props: {name: string; shareId?: number}) => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(<CountryPicker {...props} />);
  });
  return tree;
};

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
});

test('страны по алфавиту, основной сервер первым; без страны - одной строкой в конце', () => {
  const list = choices([{cell: 3, country: 'NL', primary: false}, {cell: 1, country: 'NL', primary: true}, {cell: 9, country: null, primary: false}, {cell: 2, country: 'DE', primary: false}]);
  expect(list.map(c => [c.title, c.cells])).toEqual([['Германия', [2]], ['Нидерланды', [1, 3]], ['Другие серверы', [9]]]);
});

test('выбрал страну - запомнилась и видна с флагом, в том числе после перезапуска; «Авто» возвращает как было', async () => {
  mockApi.keyLink.mockResolvedValue({name: 'anna', link: null, confs: [conf(1, 'NL', true), conf(2, 'DE')]});
  const tree = await mount({name: 'anna'});
  expect(words(tree)).toContain('Страна: Авто');
  await tap(tree, 'home-country');
  await tap(tree, 'country-DE');
  expect(await loadKeyCells()).toEqual({anna: 2});
  await act(async () => tree.unmount());

  const again = await mount({name: 'anna'});
  expect(words(again)).toContain('Германия');
  expect(words(again)).toContain('flag-DE');
  expect(await AsyncStorage.getItem('@vampn/places')).not.toContain('PrivateKey');
  await tap(again, 'home-country');
  await tap(again, 'country-auto');
  expect(await loadKeyCells()).toEqual({});
  await act(async () => again.unmount());
});

test('страна не пришла, а раньше была известна - остаётся прежняя; сервер сменили - нет', async () => {
  const at = (cell: number, country: string | null, ip: string) => ({...conf(cell, country), ip});
  await savePlaces('anna', placesOf([at(1, 'NL', '192.0.2.1'), at(2, 'DE', '192.0.2.2')]));
  const now = await withKnownCountries('anna', [at(1, null, '192.0.2.1'), at(2, null, '192.0.2.9')]);
  expect(now.map(c => c.country)).toEqual(['NL', null]);
});

test('чужой ключ - через передачу; нет связи - понятная ошибка, «Авто» остаётся', async () => {
  mockApi.shareConf.mockRejectedValue(new Error('нет связи'));
  const tree = await mount({name: 'boris', shareId: 7});
  await tap(tree, 'home-country');
  expect(mockApi.shareConf).toHaveBeenCalledWith(7);
  expect(words(tree)).toContain('нет связи');
  expect(words(tree)).toContain('country-auto');
  await act(async () => tree.unmount());
});
