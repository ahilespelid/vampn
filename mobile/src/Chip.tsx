import type {ReactNode} from 'react';
import {Pressable, Text} from 'react-native';

import {fontStyle, useTheme} from './theme';

/** Маленькая кнопка над шаром: слева ключ, справа работа крылана, звук и страна. Без названия почти всё место занимает значок (ToyIcon, 32), рядом с названием он мельче (22). Без onPress - просто подпись. */
export function Chip({mark, title, label, onPress, testID}: {mark: ReactNode; title?: string; label: string; onPress?: () => void; testID: string}) {
  const t = useTheme();
  return (
    <Pressable
      testID={testID}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={{top: 5, bottom: 5, left: 3, right: 3}}
      style={({pressed}) => ({
        flexShrink: title ? 1 : 0,
        height: 38,
        minWidth: 38,
        justifyContent: 'center',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingLeft: title ? 9 : 3,
        paddingRight: title ? 11 : 3,
        borderRadius: 15,
        backgroundColor: t.dark ? '#212128eb' : '#ffffffe6',
        transform: [{scale: pressed ? 0.92 : 1}],
      })}>
      {mark}
      {title ? <Text numberOfLines={1} style={{flexShrink: 1, color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 13.5, lineHeight: 18}}>{title}</Text> : null}
    </Pressable>
  );
}
