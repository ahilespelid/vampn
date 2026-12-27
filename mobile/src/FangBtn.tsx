import {useId, useState, type ReactNode} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, View} from 'react-native';
import Svg, {Defs, LinearGradient, Path, Stop} from 'react-native-svg';

import {ThreadEnd} from './sky/Sky';
import {fontStyle, useTheme} from './theme';

/** Длина клыков под нижней кромкой. */
const BITE = 16;

/** Кнопка с «укусом», та же, что на сайте: ровная плашка и два клыка на нижней кромке. Под пальцем клыки раскрываются. */
function bite(w: number, h: number, open: boolean) {
  const b = h - BITE - 1;
  const r = 3;
  const half = open ? 13 : 8;
  // клык: снаружи выпуклый, изнутри вогнутый, остриё чуть смотрит к середине
  const m = w / 2;
  const y = b + BITE * 0.55;
  const right = `L${m + 18 + half} ${b}Q${m + 18 + half * 0.62} ${y} ${m + 15} ${b + BITE}Q${m + 17 - half * 0.35} ${y} ${m + 18 - half} ${b}`;
  const left = `L${m - 18 + half} ${b}Q${m - 17 + half * 0.35} ${y} ${m - 15} ${b + BITE}Q${m - 18 - half * 0.62} ${y} ${m - 18 - half} ${b}`;
  return `M${1 + r} 1H${w - 1 - r}Q${w - 1} 1 ${w - 1} ${1 + r}V${b - r}Q${w - 1} ${b} ${w - 1 - r} ${b}${right}${left}L${1 + r} ${b}Q1 ${b} 1 ${b - r}V${1 + r}Q1 1 ${1 + r} 1Z`;
}

function End({loose, children}: {loose?: boolean; children: ReactNode}) {
  return loose ? <View>{children}</View> : <ThreadEnd>{children}</ThreadEnd>;
}

/**
 * Действие на экранах шага. К кнопке от шара тянется нить. side - второй выбор: тёмная с контуром.
 * half - кнопка стоит в ряду с другой и делит с ней ширину; иначе она по ширине слова, посередине.
 * loose - без нити от шара: в окнах и там, где нити уже заняты.
 */
export function FangBtn({title, note, onPress, busy, disabled, side, half, loose, testID}: {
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
  const id = `fang${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [width, setWidth] = useState(0);
  const height = (note ? 58 : 47) + BITE;
  const off = disabled || busy;
  const ink = side ? t.text : t.signalText;
  const [top, bottom] = side ? (t.dark ? ['#2c2c35', '#1a1a20'] : ['#ffffff', '#e9e9ef']) : t.dark ? ['#e8395a', '#c41f41'] : ['#d02a4c', '#b01c3c'];
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[title, note].filter(Boolean).join(' ')}
      accessibilityState={{disabled: !!off, busy: !!busy}}
      onPress={off ? undefined : onPress}
      style={[half ? {flex: 1, maxWidth: 144} : {alignSelf: 'center', minWidth: 171}, {opacity: disabled && !busy ? 0.5 : 1}]}>
      {({pressed}) => (
        <End loose={loose}>
          <View
            onLayout={e => setWidth(Math.round(e.nativeEvent.layout.width))}
            style={{height, paddingBottom: BITE, paddingHorizontal: half ? 4 : 26, alignItems: 'center', justifyContent: 'center'}}>
            {width ? (
              <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
                <Defs>
                  <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor={top} />
                    <Stop offset="1" stopColor={bottom} />
                  </LinearGradient>
                </Defs>
                <Path d={bite(width, height, pressed && !off)} fill={`url(#${id})`} stroke={side ? t.goldLine : 'none'} strokeWidth={1} strokeLinejoin="round" />
              </Svg>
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
            {note ? <Text numberOfLines={1} adjustsFontSizeToFit style={{color: ink, opacity: 0.88, fontFamily: t.font.sans, fontSize: 14, lineHeight: 18, textAlign: 'center'}}>{note}</Text> : null}
          </View>
        </End>
      )}
    </Pressable>
  );
}
