import {useId} from 'react';
import {ActivityIndicator, StyleSheet, Text, View} from 'react-native';
import Svg, {Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop} from 'react-native-svg';

import {Icon} from '../icons';
import {fontStyle, useTheme} from '../theme';
import type {DeviceKind, DeviceLook} from './model';

/** Середина экрана устройства (в сетке 72): там стоит плюс, ожидание или знак «передан». */
const MIDDLE: Record<DeviceKind, number> = {phone: 32, tablet: 32, laptop: 20, tv: 22, router: 32};

/** Устройство, висящее на нити: силуэт с экраном. Золотой экран - на связи, пунктир - отключено или место свободно. */
export function DeviceArt({kind, look, chosen, size = 72}: {kind: DeviceKind; look: DeviceLook; chosen?: boolean; size?: number}) {
  const t = useTheme();
  const id = `dev${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const on = look === 'on';
  const empty = look === 'free' || look === 'off';
  const [top, bottom] = on ? ['#e0a040', '#4a2410'] : t.dark ? ['#3a3a45', '#16161b'] : ['#ffffff', '#d9d9e2'];
  const edge = {
    stroke: on ? (t.dark ? '#ffd896' : t.live) : chosen ? t.signalSoft : t.goldLine,
    strokeWidth: chosen || on ? 1.8 : 1.3,
    strokeLinejoin: 'round' as const,
    strokeLinecap: 'round' as const,
    strokeDasharray: empty ? '3 5' : undefined,
    fill: empty ? 'none' : t.dark ? '#111115' : '#ffffff',
  };
  const glass = empty ? null : `url(#${id})`;
  const line = {...edge, fill: 'none'};
  return (
    <View
      style={{width: size, height: size}}>
      <Svg width={size} height={size} viewBox="0 0 72 72" pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={top} />
            <Stop offset="1" stopColor={bottom} />
          </LinearGradient>
          <RadialGradient id={`${id}glow`} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={t.live} stopOpacity={0.55} />
            <Stop offset="1" stopColor={t.live} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        {on ? <Circle cx={36} cy={36} r={36} fill={`url(#${id}glow)`} /> : null}
        {kind === 'phone' ? (
          <>
            <Rect x={19} y={1} width={34} height={62} rx={7} {...edge} />
            {glass ? <Rect x={23} y={5} width={26} height={54} rx={4} fill={glass} /> : null}
          </>
        ) : null}
        {kind === 'tablet' ? (
          <>
            <Rect x={12} y={1} width={48} height={62} rx={6} {...edge} />
            {glass ? <Rect x={17} y={6} width={38} height={52} rx={2} fill={glass} /> : null}
          </>
        ) : null}
        {kind === 'laptop' ? (
          <>
            <Rect x={9} y={1} width={54} height={38} rx={4} {...edge} />
            {glass ? <Rect x={13} y={5} width={46} height={30} rx={2} fill={glass} /> : null}
            <Path d="M3 43H69L64 50H8Z" {...edge} />
          </>
        ) : null}
        {kind === 'tv' ? (
          <>
            <Rect x={2} y={1} width={68} height={43} rx={4} {...edge} />
            {glass ? <Rect x={6} y={5} width={60} height={35} rx={2} fill={glass} /> : null}
            <Path d="M24 44 19 53M48 44 53 53" {...line} />
          </>
        ) : null}
        {kind === 'router' ? (
          <>
            <Path d="M36 1V22M18 22V7M54 22V7" {...line} />
            <Rect x={6} y={22} width={60} height={21} rx={6} {...edge} />
            {glass ? <Rect x={10} y={26} width={52} height={13} rx={3} fill={glass} /> : null}
            {glass ? <Circle cx={18} cy={32.5} r={2} fill={on ? '#fff1d0' : t.goldLine} /> : null}
          </>
        ) : null}
      </Svg>
      <View style={{position: 'absolute', left: 0, right: 0, top: ((MIDDLE[kind] - 14) * size) / 72, height: (28 * size) / 72, alignItems: 'center', justifyContent: 'center'}}>
        {look === 'busy' ? <ActivityIndicator size="small" color={t.signalSoft} /> : null}
        {look === 'lent' ? <Icon name="users" size={18} color={t.text} /> : null}
        {look === 'free' ? <Text style={{color: t.signalSoft, ...fontStyle(t, 'sans', '400'), fontSize: 26, lineHeight: 28}}>+</Text> : null}
      </View>
    </View>
  );
}
