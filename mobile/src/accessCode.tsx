import {TextInput} from 'react-native';

import {shareCodeFrom} from './keysModel';
import {useTheme} from './theme';

/** Код доступа, введённый до входа: ждёт, пока человек подтвердит почту. Только в памяти, на диск не пишется. */
let held = '';
export const heldCode = () => held;
export const holdCode = (code: string) => {
  held = code;
};

/** Код дописан: VAMP и восемь знаков, регистр, пробелы и чёрточки не важны (сервер понимает так же). */
export const codeLooksWhole = (text: string) => /^(VAMP)?[A-Z0-9]{8}$/.test(text.toUpperCase().replace(/[^A-Z0-9]/g, ''));

/** Вместо кода доступа вставили скопированный ключ (vampn://share/…): люди их путают, поэтому принимаем и его. */
export const isSharedKey = (text: string) => !codeLooksWhole(text) && shareCodeFrom(text) !== null;

export function AccessCodeField({value, onChange, onSubmit}: {value: string; onChange: (v: string) => void; onSubmit: () => void}) {
  const t = useTheme();
  return (
    <TextInput
      testID="access-code"
      accessibilityLabel="Код доступа"
      value={value}
      onChangeText={onChange}
      onSubmitEditing={onSubmit}
      placeholder="VAMP-XXXX-XXXX"
      placeholderTextColor={t.dark ? '#85838d' : '#85858f'}
      autoCapitalize="characters"
      autoCorrect={false}
      autoComplete="off"
      returnKeyType="done"
      maxLength={400}
      style={{color: t.text, fontFamily: t.font.sans, fontSize: 23, height: 58, padding: 0, textAlign: 'center', borderBottomWidth: 1, borderBottomColor: t.goldLine}}
    />
  );
}
