import AsyncStorage from '@react-native-async-storage/async-storage';

/** Кто живёт на шаре: he - графитовый мальчик, он главный и стоит по умолчанию; she - фиолетовая девочка. Выбирают при регистрации и в «Настройках». */
export type BatKind = 'she' | 'he';

export const BATS: {value: BatKind; label: string}[] = [
  {value: 'she', label: 'девочка'},
  {value: 'he', label: 'мальчик'},
];

const KEY = '@vampn/bat';

export async function loadBat(): Promise<BatKind> {
  try {
    return (await AsyncStorage.getItem(KEY)) === 'she' ? 'she' : 'he';
  } catch {
    return 'he';
  }
}

export async function saveBat(bat: BatKind): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, bat);
  } catch {
    // не запомнилось - после перезапуска вернётся прежний
  }
}
