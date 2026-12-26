import type {ReactNode} from 'react';
import {Text, View} from 'react-native';

import {type AppTheme, fontStyle, useTheme} from '../theme';

/** Фон рамки: непрозрачный, чтобы за словами не мелькали нити и звёзды. */
export const frameBg = (t: AppTheme) => (t.dark ? '#111115' : t.surface);

/** Окошко со сведениями о ключе. Уголок, которым оно держится за устройство, рисует само устройство (Pointer). */
export function Frame({children, testID}: {children: ReactNode; testID?: string}) {
  const t = useTheme();
  return (
    <View testID={testID} style={{borderWidth: 1, borderColor: t.goldLine, borderRadius: 16, backgroundColor: frameBg(t), paddingHorizontal: 14, paddingVertical: 10, gap: 8, overflow: 'hidden'}}>
      {children}
    </View>
  );
}

/** Уголок рамки под выбранным устройством: лежит поверх её верхнего края. */
export function Pointer() {
  const t = useTheme();
  return (
    <View
      pointerEvents="none"
      style={{position: 'absolute', bottom: -8, width: 14, height: 14, borderTopWidth: 1, borderLeftWidth: 1, borderColor: t.goldLine, backgroundColor: frameBg(t), transform: [{rotate: '45deg'}]}}
    />
  );
}

/** Одно сведение в строку: что это и сразу значение. */
export function Fact({k, v}: {k: string; v: string}) {
  const t = useTheme();
  return (
    <Text style={{color: t.muted, fontFamily: t.font.sans, fontSize: 14, lineHeight: 20}}>
      {`${k} `}
      <Text style={{color: t.text, ...fontStyle(t, 'sans', '600')}}>{v}</Text>
    </Text>
  );
}
