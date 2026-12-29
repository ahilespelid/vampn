import {useEffect, useId, useRef, useState, type ReactNode} from 'react';
import {ActivityIndicator, Animated, Easing, Pressable, StyleSheet, Text, View} from 'react-native';
import Svg, {Defs, LinearGradient, Path, RadialGradient, Rect, Stop} from 'react-native-svg';

import {ThreadEnd} from './sky/Sky';
import {fontStyle, useTheme} from './theme';

/** Толщина серпа света у левого края. */
const CRESCENT = 15;

function End({loose, children}: {loose?: boolean; children: ReactNode}) {
  return loose ? <View>{children}</View> : <ThreadEnd>{children}</ThreadEnd>;
}

/** Свет, который под пальцем заливает кнопку слева направо. */
function Fill({on, width, color}: {on: boolean; width: number; color: string}) {
  const move = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const run = Animated.timing(move, {toValue: on ? 1 : 0, duration: on ? 160 : 260, easing: Easing.out(Easing.cubic), useNativeDriver: true});
    run.start();
    return () => run.stop();
  }, [move, on]);
  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, {borderRadius: 99, backgroundColor: color, transform: [{translateX: move.interpolate({inputRange: [0, 1], outputRange: [-width - 2, 0]})}]}]}
    />
  );
}

/**
 * Главная кнопка приложения, «Фаза»: графитовая, слева серп света, как у молодой луны; под пальцем свет заливает её целиком.
 * К кнопке от шара тянется нить. side - второй выбор: серп серебряный, а не красный.
 * half - кнопка стоит в ряду с другой и делит с ней ширину; иначе она по ширине слова, посередине.
 * loose - без нити от шара: в окнах и там, где нити уже заняты.
 */
export function PhaseBtn({title, note, onPress, busy, disabled, side, half, loose, testID}: {
  title: string;
  note?: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  side?: boolean;
  half?: boolean;
  loose?: boolean;
  testID?: string;
}) {
  const t = useTheme();
  const id = `phase${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [width, setWidth] = useState(0);
  const height = note ? 60 : 50;
  const r = height / 2;
  const reach = r + CRESCENT;
  const off = disabled || busy;
  const [top, bottom] = t.dark ? ['#2a2a32', '#19191e'] : ['#ffffff', '#e6e6ec'];
  const [edge, glow] = side ? (t.dark ? ['#d2d2dc', '#8a8a98'] : ['#80808e', '#a6a6b4']) : t.dark ? ['#ff5f7a', '#e0284a'] : ['#d02a4c', '#e8395a'];
  const fill = side ? (t.dark ? '#5a5a67' : '#6a6a77') : t.dark ? '#d42a4b' : '#c01f40';
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[title, note].filter(Boolean).join(' ')}
      accessibilityState={{disabled: !!off, busy: !!busy}}
      onPress={off ? undefined : onPress}
      style={[half ? {flex: 1, maxWidth: 144} : {alignSelf: 'center', minWidth: 190}, {opacity: disabled && !busy ? 0.5 : 1}]}>
      {({pressed}) => {
        const lit = pressed && !off;
        const ink = lit ? '#ffffff' : t.text;
        return (
          <End loose={loose}>
            <View
              onLayout={e => setWidth(e.nativeEvent.layout.width)}
              style={{height, borderRadius: r, overflow: 'hidden', paddingHorizontal: half ? 12 : 30, alignItems: 'center', justifyContent: 'center'}}>
              {width ? (
                <>
                  <Svg width={width + 1} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
                    <Defs>
                      <LinearGradient id={`${id}b`} x1="0" y1="0" x2="0" y2="1">
                        <Stop offset="0" stopColor={top} />
                        <Stop offset="1" stopColor={bottom} />
                      </LinearGradient>
                      {/* центр сдвинут вправо от скругления: полоса света сама сходит на нет сверху и снизу */}
                      <RadialGradient id={`${id}c`} gradientUnits="userSpaceOnUse" cx={reach} cy={r} r={reach} fx={reach} fy={r}>
                        <Stop offset={r / reach} stopColor={glow} stopOpacity={0} />
                        <Stop offset={(r + CRESCENT * 0.45) / reach} stopColor={glow} stopOpacity={0.4} />
                        <Stop offset={(r + CRESCENT * 0.72) / reach} stopColor={edge} stopOpacity={0.95} />
                        <Stop offset="1" stopColor={edge} />
                      </RadialGradient>
                    </Defs>
                    <Rect width={width + 1} height={height} fill={`url(#${id}b)`} />
                    <Path d={`M${reach} 0H${r}A${r} ${r} 0 0 0 ${r} ${height}H${reach}Z`} fill={`url(#${id}c)`} />
                  </Svg>
                  {/* контур отдельным слоем: ширина приходит округлённой, и нарисованный край мог обрезаться */}
                  <View pointerEvents="none" style={[StyleSheet.absoluteFill, {borderRadius: r, borderWidth: 1, borderColor: t.goldLine, opacity: 0.6}]} />
                  <View pointerEvents="none" style={[StyleSheet.absoluteFill, {borderRadius: r, overflow: 'hidden'}]}>
                    <Fill on={lit} width={width} color={fill} />
                  </View>
                </>
              ) : null}
              <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, maxWidth: '100%', alignSelf: half ? 'stretch' : 'center'}}>
                {busy ? <ActivityIndicator size="small" color={ink} /> : null}
                {/* всегда одной строкой: при крупном шрифте в телефоне слово сжимается, а не переносится */}
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                  maxFontSizeMultiplier={1.2}
                  style={{color: ink, ...fontStyle(t, 'sans', '600'), fontSize: half ? 16 : 18, lineHeight: 24, textAlign: 'center', flexShrink: 1, flexGrow: half && !busy ? 1 : 0}}>
                  {title}
                </Text>
              </View>
              {note ? <Text numberOfLines={1} adjustsFontSizeToFit style={{color: ink, opacity: 0.88, fontFamily: t.font.sans, fontSize: half ? 13 : 14, lineHeight: 18, textAlign: 'center'}}>{note}</Text> : null}
            </View>
          </End>
        );
      }}
    </Pressable>
  );
}
