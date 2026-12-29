import {useEffect, useRef, useState, type ReactNode} from 'react';
import {AccessibilityInfo, Animated, Easing, Pressable, Text, View} from 'react-native';

import {Icon} from '../icons';
import {ThreadEnd} from '../sky/Sky';
import {fontStyle, useTheme} from '../theme';
import {DeviceArt} from './DeviceArt';
import type {DeviceKind, DeviceLook} from './model';

export type Place = {id: string; kind: DeviceKind; look: DeviceLook; title: string; text?: string; /** Плашка для ключа, который прислали: вместо плюса стрелка вниз. */ gift?: boolean; onPress: () => void; onName?: () => void; disabled?: boolean; testID?: string};

/** Имя нити от шара к списку: заряд нового ключа и огонёк выбора приходят по ней. */
export const TRUNK = 'trunk';

const LINE_X = 7;
const ROW = 58;

/**
 * Много ключей: от шара спускается одна нить, на ней по порядку висят устройства. Нажал на строку - под ней открылась рамка,
 * по нити к строке бежит огонёк. Так 4 и 10 ключей читаются одинаково: имена целиком, состояние видно у каждого.
 */
export function DeviceList({places, open, children}: {places: Place[]; open: string | null; children: ReactNode}) {
  const t = useTheme();
  const tops = useRef(new Map<string, number>());
  const spark = useRef(new Animated.Value(0)).current;
  const [to, setTo] = useState(0);

  useEffect(() => {
    const top = open === null ? undefined : tops.current.get(open);
    if (top === undefined) {
      return undefined;
    }
    let run: Animated.CompositeAnimation | null = null;
    let gone = false;
    AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then(calm => {
        if (gone || calm) {
          return;
        }
        setTo(top + ROW / 2);
        spark.setValue(0);
        run = Animated.timing(spark, {toValue: 1, duration: 650, easing: Easing.out(Easing.cubic), useNativeDriver: true});
        run.start();
      });
    return () => {
      gone = true;
      run?.stop();
    };
  }, [open, spark]);

  const color = (look: DeviceLook) => (look === 'on' ? t.live : t.goldLine);
  return (
    <View>
      <View style={{position: 'absolute', left: LINE_X - 8, top: 0, width: 16, height: 1}}>
        <ThreadEnd tag={TRUNK} tone={places.some(p => p.look === 'busy') ? 'busy' : places.some(p => p.look === 'on') ? 'on' : 'still'}>
          <View style={{width: 16, height: 1}} />
        </ThreadEnd>
      </View>
      {places.map((p, i) => {
        const chosen = p.id === open;
        const last = i === places.length - 1;
        return (
          <View key={p.id} onLayout={e => tops.current.set(p.id, e.nativeEvent.layout.y)}>
            {/* нить идёт сквозь строку и её рамку; у последней кончается на самом устройстве */}
            <View style={{position: 'absolute', left: LINE_X, top: 0, bottom: last ? undefined : 0, height: last ? ROW / 2 : undefined, width: 1, backgroundColor: t.goldLine}} />
            <View style={{position: 'absolute', left: LINE_X, top: ROW / 2, width: 16, borderTopWidth: 1, borderStyle: p.look === 'off' || p.look === 'free' ? 'dashed' : 'solid', borderColor: color(p.look)}} />
            <View style={{position: 'absolute', left: LINE_X - 3, top: ROW / 2 - 3, width: 7, height: 7, borderRadius: 4, backgroundColor: p.look === 'off' || p.look === 'free' ? t.bg : color(p.look), borderWidth: 1, borderColor: color(p.look)}} />
            <Pressable
              testID={p.testID}
              accessibilityRole="button"
              accessibilityLabel={[p.title, p.text].filter(Boolean).join(', ')}
              accessibilityState={{expanded: p.look === 'free' ? undefined : chosen, disabled: !!p.disabled}}
              onPress={p.disabled ? undefined : p.onPress}
              style={({pressed}) => ({minHeight: ROW, paddingLeft: 30, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: pressed ? 0.6 : 1})}>
              <DeviceArt kind={p.kind} look={p.look} gift={p.gift} chosen={chosen} size={40} />
              <View style={{flex: 1, paddingRight: chosen && p.onName ? 36 : 0}}>
                <Text numberOfLines={chosen ? 2 : 1} style={{color: t.text, ...fontStyle(t, 'sans', chosen ? '600' : '400'), fontSize: 17, lineHeight: 22}}>
                  {p.title}
                </Text>
                {p.text ? <Text numberOfLines={1} style={{color: p.look === 'on' ? t.live : p.look === 'off' ? t.signalSoft : t.muted, fontFamily: t.font.sans, fontSize: 14, lineHeight: 18}}>{p.text.charAt(0).toUpperCase() + p.text.slice(1)}</Text> : null}
              </View>
              {p.look === 'free' || p.look === 'busy' ? null : (
                <View style={{transform: [{rotate: chosen ? '-90deg' : '90deg'}]}}>
                  <Icon name="next" size={18} color={t.muted} />
                </View>
              )}
            </Pressable>
            {chosen && p.onName ? (
              <Pressable
                testID={`label-${p.id}`}
                accessibilityRole="button"
                accessibilityLabel={`${p.title}. Переименовать`}
                onPress={p.onName}
                style={({pressed}) => ({position: 'absolute', right: 26, top: (ROW - 44) / 2, width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1})}>
                <Icon name="edit" size={18} color={t.muted} />
              </Pressable>
            ) : null}
            {chosen ? <View style={{paddingLeft: 26, paddingBottom: 12}}>{children}</View> : null}
          </View>
        );
      })}
      {to ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: LINE_X - 4,
            top: -4,
            width: 9,
            height: 9,
            borderRadius: 5,
            backgroundColor: t.signalSoft,
            opacity: spark.interpolate({inputRange: [0, 0.1, 0.8, 1], outputRange: [0, 1, 1, 0]}),
            transform: [{translateY: spark.interpolate({inputRange: [0, 1], outputRange: [0, to]})}],
          }}
        />
      ) : null}
    </View>
  );
}
