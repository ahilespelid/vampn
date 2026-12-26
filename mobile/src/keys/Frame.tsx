import type {ReactNode} from 'react';
import {Text, View} from 'react-native';

import {type AppTheme, fontStyle, useTheme} from '../theme';

/** Фон рамки: непрозрачный, чтобы за словами не мелькали нити и звёзды. */
export const frameBg = (t: AppTheme) => (t.dark ? '#13060c' : t.surface);

/**
 * Рамка со сведениями о ключе. Уголок, которым она держится за устройство, рисует само устройство (Pointer).
 * bare - без имени сверху (оно в строке списка): черта первого сведения прячется под край рамки.
 */
export function Frame({children, testID, bare}: {children: ReactNode; testID?: string; bare?: boolean}) {
  const t = useTheme();
  return (
    <View testID={testID} style={{borderWidth: 1, borderColor: t.goldLine, borderRadius: 18, backgroundColor: frameBg(t), paddingHorizontal: 16, paddingTop: bare ? 0 : 6, paddingBottom: 6, overflow: 'hidden'}}>
      {bare ? <View style={{marginTop: -1}}>{children}</View> : children}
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

/** Одно сведение: слева что это, справа значение; сверху тонкая черта. */
export function Fact({k, v, good}: {k: string; v: string; good?: boolean}) {
  const t = useTheme();
  return (
    <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 16, minHeight: 42, paddingVertical: 8, borderTopWidth: 1, borderTopColor: t.border}}>
      <Text style={{color: t.muted, fontFamily: t.font.sans, fontSize: 15, lineHeight: 20}}>{k}</Text>
      <Text style={{color: good ? t.live : t.text, ...fontStyle(t, 'sans', '600'), fontSize: 15, lineHeight: 20, flexShrink: 1, textAlign: 'right'}}>{v.includes('@') ? v : v.charAt(0).toUpperCase() + v.slice(1)}</Text>
    </View>
  );
}
