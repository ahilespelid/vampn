import {memo} from 'react';
import {StyleSheet, useWindowDimensions, View} from 'react-native';
import Svg, {Circle, Defs, RadialGradient, Rect, Stop, SvgXml} from 'react-native-svg';

import {useTheme} from './theme';

// Знак vampn - крылан, как на сайте (server/backend/public/vampn/mark.svg).
const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 132">
<defs>
<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f1d27a"/><stop offset="1" stop-color="#a8761c"/></linearGradient>
<linearGradient id="w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7a0f1f"/><stop offset="1" stop-color="#2a0309"/></linearGradient>
</defs>
<circle cx="120" cy="56" r="40" fill="none" stroke="url(#g)" stroke-width="2" opacity=".55"/>
<g stroke="url(#g)" stroke-width="1.6" stroke-linejoin="round">
<path d="M110 52 C96 40 84 26 70 20 C52 18 26 26 6 40 C18 44 26 52 30 64 C38 58 46 60 50 70 C58 62 66 64 72 76 C84 66 96 66 106 74 Z" fill="url(#w)"/>
<path d="M130 52 C144 40 156 26 170 20 C188 18 214 26 234 40 C222 44 214 52 210 64 C202 58 194 60 190 70 C182 62 174 64 168 76 C156 66 144 66 134 74 Z" fill="url(#w)"/>
<path d="M70 20 L30 64 M70 20 L50 70 M70 20 L72 76 M170 20 L210 64 M170 20 L190 70 M170 20 L168 76" fill="none" opacity=".8"/>
</g>
<path d="M120 44 C130 44 134 56 132 72 C130 86 125 94 120 96 C115 94 110 86 108 72 C106 56 110 44 120 44 Z" fill="#1a0306" stroke="url(#g)" stroke-width="1.6"/>
<path d="M106 30 L104 12 L115 26 Z M134 30 L136 12 L125 26 Z" fill="#1a0306" stroke="url(#g)" stroke-width="1.6" stroke-linejoin="round"/>
<path d="M106 30 C106 22 134 22 134 30 C134 40 128 48 120 54 C112 48 106 40 106 30 Z" fill="#240509" stroke="url(#g)" stroke-width="1.6"/>
<circle cx="114.5" cy="33" r="2.2" fill="#f5c542"/><circle cx="125.5" cy="33" r="2.2" fill="#f5c542"/>
<path d="M117.4 49 L118.6 53.6 L119.6 49.6 Z M120.4 49.6 L121.4 53.6 L122.6 49 Z" fill="#fff6e6"/>
<path d="M120 100 L120 120 M114 116 L120 124 L126 116" stroke="url(#g)" stroke-width="1.4" fill="none" opacity=".7"/>
</svg>`;

/** Крылан vampn; ширина задаётся, высота по пропорции знака (240 × 132). */
export function BatMark({width = 44}: {width?: number}) {
  return <SvgXml xml={MARK} width={width} height={Math.round((width * 132) / 240)} />;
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
 * Ночное небо под экраном, как фон сайта: багровое зарево справа сверху, лиловое слева снизу, редкие звёзды.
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
          <RadialGradient id="blood" cx="85%" cy="-8%" rx="95%" ry="55%" fx="85%" fy="-8%">
            <Stop offset="0" stopColor="#c41e3a" stopOpacity="0.26" />
            <Stop offset="1" stopColor="#c41e3a" stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="violet" cx="-10%" cy="108%" rx="80%" ry="45%" fx="-10%" fy="108%">
            <Stop offset="0" stopColor="#78143c" stopOpacity="0.26" />
            <Stop offset="1" stopColor="#78143c" stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width={width} height={height} fill="url(#blood)" />
        <Rect x="0" y="0" width={width} height={height} fill="url(#violet)" />
        {STARS.map((s, i) => (
          <Circle key={i} cx={s.x * width} cy={s.y * height} r={s.r} fill="#fff0c8" opacity={s.o} />
        ))}
      </Svg>
    </View>
  );
});
