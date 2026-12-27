import {useEffect, useState} from 'react';
import {Keyboard, Platform} from 'react-native';

/** Открыта ли клавиатура: экран убирает лишнее, чтобы было видно, что человек вводит. */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const subs = [
      Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => setOpen(true)),
      Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setOpen(false)),
    ];
    return () => subs.forEach(sub => sub.remove());
  }, []);
  return open;
}
