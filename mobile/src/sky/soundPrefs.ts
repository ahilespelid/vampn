import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = '@vampn/sound';

/** Звуки включены, пока человек их не выключил в «Настройках». */
export async function loadSound(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(KEY)) !== 'off';
  } catch {
    return true;
  }
}

export async function saveSound(on: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // не запомнилось - в следующий раз звук будет как раньше
  }
}
