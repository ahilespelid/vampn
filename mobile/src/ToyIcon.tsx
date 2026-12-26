import {useId, type ReactNode} from 'react';
import Svg, {Circle, Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Rect, Stop} from 'react-native-svg';

import type {BatKind} from './sky/batPrefs';

/** home - крылан на экране, в каске, готов работать; away - он уже в сервере, наружу торчат уши. */
export type ToyName = 'key' | 'sound' | 'mute' | 'home' | 'away' | 'globe';

/** Мех, край меха, ухо внутри и глаза - те же, что у самого крылана (sky/puppet.ts). */
const FUR = {
  he: {top: '#5b606d', low: '#1b1d23', rim: '#8a909e', ear: '#a08a92', eye: '#ffb52e', iris: '#c2700f'},
  she: {top: '#62507e', low: '#231a30', rim: '#a678f0', ear: '#f08bb0', eye: '#c79bff', iris: '#6a35b4'},
};
const INK = '#0d0d12';

/** Объёмные значки верхней строки: пухлые, с бликом, из того же мультфильма, что и крылан. Сетка 48. */
export function ToyIcon({name, size = 32, bat = 'he'}: {name: ToyName; size?: number; bat?: BatKind}) {
  const id = useId().replace(/\W/g, '');
  const f = FUR[bat];
  const fill = (key: string) => `url(#${id}${key})`;
  const down = (key: string, top: string, low: string) => (
    <LinearGradient id={id + key} x1="0" y1="0" x2="0" y2="1">
      <Stop offset="0" stopColor={top} />
      <Stop offset="1" stopColor={low} />
    </LinearGradient>
  );
  const round = {strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const};
  const edge = {stroke: INK, strokeWidth: 1.6, ...round};
  const ears = (d: string, inner: string): ReactNode =>
    [undefined, 'matrix(-1 0 0 1 48 0)'].map(flip => (
      <G key={flip ?? 'left'} transform={flip}>
        <Path d={d} fill={fill('fur')} stroke={f.rim} strokeWidth={1.6} {...round} />
        <Path d={inner} fill={f.ear} />
      </G>
    ));

  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" pointerEvents="none">
      <Defs>
        {down('gold', '#ffe489', '#e08a1c')}
        {down('grey', '#a99db0', '#5d5266')}
        {down('fur', f.top, f.low)}
        {down('box', '#a99ae0', '#51437f')}
        <RadialGradient id={id + 'ball'} cx="0.35" cy="0.28" r="0.85">
          <Stop offset="0" stopColor="#ff9db0" />
          <Stop offset="0.5" stopColor="#d8345c" />
          <Stop offset="1" stopColor="#6d0f2c" />
        </RadialGradient>
      </Defs>

      {name === 'key' ? (
        <G transform="rotate(42 24 24)">
          <Path d="M22 20.200h20.500a3.800 3.800 0 0 1 3.800 3.800v7.200a2.400 2.400 0 0 1-2.400 2.400h-1.800a2.400 2.400 0 0 1-2.400-2.400v-3.400h-3v2a2.400 2.400 0 0 1-2.400 2.400h-1.800a2.400 2.400 0 0 1-2.400-2.400v-2H22z" fill={fill('gold')} {...edge} />
          <Path d="M13 11.500a12.500 12.500 0 1 0 .01 0zM13 19.500a4.500 4.500 0 1 1-.01 0z" fillRule="evenodd" fill={fill('gold')} {...edge} />
          <Path d="M5.500 20a8.800 8.800 0 0 1 6-5" stroke="#fff6d6" strokeWidth={2.4} fill="none" {...round} />
        </G>
      ) : null}

      {name === 'sound' || name === 'mute' ? (
        <>
          <Path d="M7.500 17.500h5.800l9-7.600c1.900-1.600 4.700-.3 4.700 2.200v23.800c0 2.500-2.800 3.800-4.700 2.200l-9-7.600H7.500A3.500 3.500 0 0 1 4 27v-6a3.500 3.500 0 0 1 3.500-3.500z" fill={fill(name === 'sound' ? 'gold' : 'grey')} {...edge} />
          <Path d="M8.500 21h5.500l7.500-6.200" stroke="#ffffff" strokeOpacity={name === 'sound' ? 0.75 : 0.35} strokeWidth={2.2} fill="none" {...round} />
          {name === 'sound' ? (
            <Path d="M32.500 18.500c2.700 3.300 2.700 7.700 0 11M38 12.500c6 6.700 6 16.300 0 23" stroke={fill('gold')} strokeWidth={4.200} fill="none" {...round} />
          ) : (
            <Path d="m33 19 10 10m0-10L33 29" stroke="#ff5470" strokeWidth={4.600} fill="none" {...round} />
          )}
        </>
      ) : null}

      {name === 'home' ? (
        <>
          {ears('M13.500 23C6 20 1.500 11.500 3 4.500 10 6 15.500 11 17.500 17z', 'M12.500 18.500C8.500 16.500 6 12.500 5.800 8.500c3.700 1.500 6.700 4.500 8.200 8z')}
          <Ellipse cx={24} cy={30.500} rx={17} ry={14.500} fill={fill('fur')} stroke={f.rim} strokeWidth={1.6} />
          {[17, 31].map(x => (
            <G key={x}>
              <Ellipse cx={x} cy={31} rx={5.800} ry={6} fill="#fff" />
              <Circle cx={x + (x < 24 ? 0.8 : -0.8)} cy={31.500} r={3.900} fill={f.iris} />
              <Circle cx={x + (x < 24 ? 0.8 : -0.8)} cy={31.500} r={2.200} fill="#0b0508" />
              <Circle cx={x - 0.800} cy={29.800} r={1.300} fill="#fff" />
            </G>
          ))}
          <Path d="M18 39.500c3.500 2.600 8.500 2.600 12 0" stroke="#0b0508" strokeWidth={1.800} fill="none" {...round} />
          <Path d="m19.500 40.300 1.200 2.700 1.500-2zm9 0-1.200 2.700-1.500-2z" fill="#fff" />
          <Ellipse cx={24} cy={36.600} rx={2.600} ry={1.900} fill="#ff8f96" />
          {/* каска */}
          <Path d="M10.500 22.500C10.500 12.500 16 7.500 24 7.500s13.500 5 13.500 15z" fill={fill('gold')} {...edge} />
          <Rect x={21} y={5} width={6} height={13} rx={3} fill={fill('gold')} {...edge} />
          <Rect x={7} y={20.500} width={34} height={5.600} rx={2.800} fill={fill('gold')} {...edge} />
          <Path d="M14.500 17.500c.6-3 2-4.800 4-5.800" stroke="#fff6d6" strokeWidth={2.2} fill="none" {...round} />
        </>
      ) : null}

      {name === 'away' ? (
        <>
          {ears('M9.500 20C5.500 13.500 6 6 9 2c5.500 3 9.500 9.500 10 18z', 'M12 18C9.500 13.500 9 9.500 10.200 6.500c3 2.800 5.300 7 5.800 11.500z')}
          {[15.5, 30.5].map(y => (
            <G key={y}>
              <Rect x={3.500} y={y} width={41} height={14} rx={5.500} fill={fill('box')} {...edge} />
              <Path d={`M9 ${y + 2.6}h30`} stroke="#ffffff" strokeOpacity={0.5} strokeWidth={1.8} {...round} />
            </G>
          ))}
          {/* в щель сервера смотрят его глаза, лампочки горят: работает */}
          <Rect x={8} y={20} width={20.500} height={7} rx={3.500} fill="#0b0508" />
          <Ellipse cx={14} cy={23.500} rx={2.500} ry={2.700} fill={f.eye} />
          <Ellipse cx={22.500} cy={23.500} rx={2.500} ry={2.700} fill={f.eye} />
          <Path d="M9.500 38.500h11" stroke="#2c2249" strokeWidth={3.200} {...round} />
          <Circle cx={36} cy={23.500} r={3} fill="#6dffa5" stroke={INK} strokeWidth={1.2} />
          <Circle cx={28.500} cy={38.500} r={3} fill="#ffd35c" stroke={INK} strokeWidth={1.2} />
          <Circle cx={36.500} cy={38.500} r={3} fill="#6dffa5" stroke={INK} strokeWidth={1.2} />
        </>
      ) : null}

      {name === 'globe' ? (
        <>
          <Circle cx={24} cy={24} r={19} fill={fill('ball')} {...edge} />
          <Path d="M9 18c4-1 6 2 10 1s3-5 7-6 4-4 2-6.500C18 5 11 10 9 18zM27 25c4-3 10-3 14.500-1-.3 6-3.500 11.500-8.500 14.500-3-1-2-4-4-6s-4-5-2-7.500zM10 29c3 0 6 1.500 6.500 4.500S19 38 18.500 41C14 39 11 34.500 10 29z" fill="#ffd9a6" />
          <Path d="M10.500 16.500C12.500 12 16 9 20 8" stroke="#fff" strokeOpacity={0.7} strokeWidth={2.4} fill="none" {...round} />
        </>
      ) : null}
    </Svg>
  );
}
