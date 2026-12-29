import {memo} from 'react';
import {StyleSheet, useWindowDimensions, View} from 'react-native';
import Svg, {Circle, Defs, Path, RadialGradient, Rect, Stop} from 'react-native-svg';

import {useTheme} from './theme';

// Знак vampn - тот же крылан, что летает у шара: силуэт и два глаза.
export const BAT =
  'M110 52C96 40 84 26 70 20C52 18 26 26 6 40C18 44 26 52 30 64C38 58 46 60 50 70C58 62 66 64 72 76C84 66 96 66 106 74L120 96L134 74C144 66 156 66 168 76C174 64 182 62 190 70C194 60 202 58 210 64C214 52 222 44 234 40C214 26 188 18 170 20C156 26 144 40 130 52L134 32L136 10L124 26H116L104 10L106 32Z';

/** Крылан vampn; ширина задаётся, высота по пропорции знака (240 × 106). */
export function BatMark({width = 44, color}: {width?: number; /** Цвет силуэта; без него - красный знака. */ color?: string}) {
  const t = useTheme();
  return (
    <Svg width={width} height={Math.round((width * 106) / 240)} viewBox="0 0 240 106" pointerEvents="none">
      <Path d={BAT} fill={color ?? t.signal} />
      <Circle cx={114} cy={34} r={3.6} fill={t.dark ? '#ffe08a' : '#ffffff'} />
      <Circle cx={126} cy={34} r={3.6} fill={t.dark ? '#ffe08a' : '#ffffff'} />
    </Svg>
  );
}

// Звёзды каждый раз одни и те же: случайности с постоянным зерном, как город на сайте.
function stars(n: number): {x: number; y: number; r: number; o: number}[] {
  let seed = 1984;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  return Array.from({length: n}, () => ({x: rnd(), y: rnd() * 0.7, r: 0.4 + rnd() * 1.1, o: 0.15 + rnd() * 0.45}));
}
const STARS = stars(46);

/**
 * Ночное небо под экраном, как фон сайта: холодный лунный свет справа сверху, серая дымка слева снизу, редкие звёзды.
 * Только в ночной теме; в светлой - ничего.
 */
export const NightBackdrop = memo(function NightSky() {
  const t = useTheme();
  const {width, height} = useWindowDimensions();
  if (!t.dark) {
    return null;
  }
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width={width} height={height}>
        <Defs>
          <RadialGradient id="moonlight" cx="85%" cy="-8%" rx="95%" ry="55%" fx="85%" fy="-8%">
            <Stop offset="0" stopColor="#6a6f86" stopOpacity="0.2" />
            <Stop offset="1" stopColor="#6a6f86" stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="haze" cx="-10%" cy="108%" rx="80%" ry="45%" fx="-10%" fy="108%">
            <Stop offset="0" stopColor="#4a4d60" stopOpacity="0.2" />
            <Stop offset="1" stopColor="#4a4d60" stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width={width} height={height} fill="url(#moonlight)" />
        <Rect x="0" y="0" width={width} height={height} fill="url(#haze)" />
        {STARS.map((s, i) => (
          <Circle key={i} cx={s.x * width} cy={s.y * height} r={s.r} fill="#fff0c8" opacity={s.o} />
        ))}
      </Svg>
    </View>
  );
});
