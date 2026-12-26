import {useEffect, useRef, useState} from 'react';
import {Animated, Easing, Pressable, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Defs, LinearGradient, Path, RadialGradient, Rect, Stop} from 'react-native-svg';

import {Icon} from './icons';
import {useSkyHands} from './sky/Sky';
import type {TabId, tabsFor} from './tabs';
import {fontStyle, useTheme} from './theme';

const HEIGHT = 70;
/** Свет с клыками над выбранным разделом. */
const BEAM = 120;

/** Нижнее меню: над выбранным разделом два клыка и красный свет, при переходе они переезжают к новому. */
export function TabBar({tabs, active, badges, onOpen}: {
  tabs: ReturnType<typeof tabsFor>;
  active: TabId;
  /** Сколько в разделе ждёт ответа. */
  badges: Partial<Record<TabId, number>>;
  onOpen: (id: TabId) => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const sky = useSkyHands();
  const [width, setWidth] = useState(0);
  const x = useRef(new Animated.Value(0)).current;
  const placed = useRef('');
  const index = Math.max(0, tabs.findIndex(item => item.id === active));
  const target = (width / tabs.length) * (index + 0.5) - BEAM / 2;

  useEffect(() => {
    if (!width) {
      return undefined;
    }
    const size = `${width}/${tabs.length}`;
    if (placed.current !== size) {
      placed.current = size;   // первый показ и смена ширины окна - сразу на место
      x.setValue(target);
      return undefined;
    }
    const move = Animated.timing(x, {toValue: target, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true});
    move.start();
    return () => move.stop();
  }, [target, tabs.length, width, x]);

  // о меню крылан ударяется, как о пол
  useEffect(() => {
    sky.pose({floor: HEIGHT + insets.bottom});
    return () => sky.pose({floor: 0});
  }, [sky, insets.bottom]);

  return (
    <View
      accessibilityRole="tablist"
      onLayout={e => setWidth(Math.round(e.nativeEvent.layout.width))}
      style={{flexDirection: 'row', backgroundColor: t.bg, paddingBottom: insets.bottom}}>
      <Svg width="100%" height={HEIGHT} style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <LinearGradient id="tab-floor" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={t.dark ? '#17171c' : '#ffffff'} />
            <Stop offset="1" stopColor={t.bg} />
          </LinearGradient>
          <LinearGradient id="tab-edge" x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={t.goldLine} stopOpacity={0.1} />
            <Stop offset="0.5" stopColor={t.goldLine} stopOpacity={0.9} />
            <Stop offset="1" stopColor={t.goldLine} stopOpacity={0.1} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height={HEIGHT} fill="url(#tab-floor)" />
        <Rect width="100%" height={1} fill="url(#tab-edge)" />
      </Svg>

      {width ? (
        <Animated.View testID="tab-beam" pointerEvents="none" style={{position: 'absolute', left: 0, top: 0, transform: [{translateX: x}]}}>
          <Svg width={BEAM} height={HEIGHT} viewBox={`0 0 ${BEAM} ${HEIGHT}`}>
            <Defs>
              <RadialGradient id="tab-light" cx="50%" cy="0%" rx="50%" ry="100%" fx="50%" fy="0%">
                <Stop offset="0" stopColor={t.signal} stopOpacity={t.dark ? 0.2 : 0.12} />
                <Stop offset="0.5" stopColor={t.signal} stopOpacity={t.dark ? 0.06 : 0.04} />
                <Stop offset="1" stopColor={t.signal} stopOpacity={0} />
              </RadialGradient>
              <LinearGradient id="tab-lip" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={t.signal} stopOpacity={0} />
                <Stop offset="0.3" stopColor={t.signal} />
                <Stop offset="0.7" stopColor={t.signal} />
                <Stop offset="1" stopColor={t.signal} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Rect width={BEAM} height={HEIGHT} fill="url(#tab-light)" />
            <Rect width={BEAM} height={2} fill="url(#tab-lip)" />
            <Path d="M44 1H56Q52 5 51 12Q45 7 44 1ZM76 1H64Q68 5 69 12Q75 7 76 1Z" fill={t.dark ? '#ff4d6a' : t.signal} />
          </Svg>
        </Animated.View>
      ) : null}

      {tabs.map(item => {
        const on = item.id === active;
        const badge = badges[item.id] ?? 0;
        return (
          <Pressable
            key={item.id}
            testID={`tab-${item.id}`}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            accessibilityState={{selected: on}}
            onPress={() => onOpen(item.id)}
            style={({pressed}) => ({flex: 1, height: HEIGHT, paddingTop: 10, alignItems: 'center', justifyContent: 'center', gap: 4, transform: [{scale: pressed ? 0.94 : 1}]})}>
            <View style={{width: 48, height: 26, alignItems: 'center', justifyContent: 'center'}}>
              <Icon name={item.icon} size={on ? 24 : 21} color={on ? t.signalSoft : t.muted} knob={t.bg} />
              {badge > 0 ? (
                <View
                  style={{
                    position: 'absolute',
                    top: -2,
                    right: 2,
                    minWidth: 16,
                    height: 16,
                    borderRadius: 8,
                    paddingHorizontal: 4,
                    backgroundColor: t.signal,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  <Text style={{color: t.signalText, fontFamily: t.font.mono, fontSize: 10, lineHeight: 12}}>{badge}</Text>
                </View>
              ) : null}
            </View>
            <Text numberOfLines={1} style={{color: on ? t.text : t.muted, ...fontStyle(t, 'sans', on ? '600' : '400'), fontSize: 12, lineHeight: 16}}>
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
