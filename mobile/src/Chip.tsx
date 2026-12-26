import type {ReactNode} from 'react';
import {Pressable, Text} from 'react-native';

import {frameBg} from './keys/Frame';
import {fontStyle, useTheme} from './theme';

/** Маленькая кнопка над шаром: слева ключ, справа страна. Без onPress - просто подпись. */
export function Chip({mark, title, label, onPress, testID}: {mark: ReactNode; title: string; label: string; onPress?: () => void; testID: string}) {
  const t = useTheme();
  return (
    <Pressable
      testID={testID}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={9}
      style={({pressed}) => ({
        flexShrink: 1,
        minHeight: 28,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 8,
        borderWidth: 1,
        borderColor: t.goldLine,
        borderRadius: 9,
        backgroundColor: `${frameBg(t)}d9`,
        opacity: pressed ? 0.7 : 1,
      })}>
      {mark}
      <Text numberOfLines={1} style={{flexShrink: 1, color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 12.5, lineHeight: 17}}>{title}</Text>
    </Pressable>
  );
}
