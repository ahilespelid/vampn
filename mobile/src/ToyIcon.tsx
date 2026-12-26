import {useId, type ReactNode} from 'react';
import Svg, {Circle, Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Rect, Stop} from 'react-native-svg';

import type {BatKind} from './sky/batPrefs';

/** guard - щит с ушами и глазами крылана: защита VPN; home - крылан на экране, в каске, готов работать; away - он уже в сервере, наружу торчат уши. */
export type ToyName = 'trash' | 'copy' | 'edit' | 'guard' | 'users' | 'server' | 'sliders' | 'key' | 'sound' | 'mute' | 'home' | 'away' | 'globe';

/** Мех, край меха, ухо внутри и глаза - те же, что у самого крылана (sky/puppet.ts). */
const FUR = {
  he: {top: '#5b606d', low: '#1b1d23', rim: '#8a909e', ear: '#a08a92', eye: '#ffb52e', iris: '#c2700f'},
  she: {top: '#62507e', low: '#231a30', rim: '#a678f0', ear: '#f08bb0', eye: '#c79bff', iris: '#6a35b4'},
};
const INK = '#0d0d12';

/** Объёмные значки верхней строки: пухлые, с бликом, из того же мультфильма, что и крылан. Сетка 48. */
export function ToyIcon({name, size = 32, bat = 'he', dull = false}: {name: ToyName; size?: number; bat?: BatKind; /** Не выбран: тот же значок, но серый. */ dull?: boolean}) {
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
        {dull ? down('gold', '#a5a5b2', '#5c5c69') : down('gold', '#ffe489', '#e08a1c')}
        {down('grey', '#a99db0', '#5d5266')}
        {down('fur', f.top, f.low)}
        {dull ? down('box', '#8d8d9b', '#494955') : down('box', '#a99ae0', '#51437f')}
        <RadialGradient id={id + 'ball'} cx="0.35" cy="0.28" r="0.85">
          <Stop offset="0" stopColor={dull ? '#b4b4c0' : '#ff9db0'} />
          <Stop offset="0.5" stopColor={dull ? '#7a7a88' : '#d8345c'} />
          <Stop offset="1" stopColor={dull ? '#40404b' : '#6d0f2c'} />
        </RadialGradient>
      </Defs>

      {name === 'key' ? (
        <G transform="rotate(42 24 24)">
          <Path d="M22 20.200h20.500a3.800 3.800 0 0 1 3.800 3.800v7.200a2.400 2.400 0 0 1-2.400 2.400h-1.800a2.400 2.400 0 0 1-2.400-2.400v-3.400h-3v2a2.400 2.400 0 0 1-2.400 2.400h-1.800a2.400 2.400 0 0 1-2.400-2.400v-2H22z" fill={fill('gold')} {...edge} />
          <Path d="M13 11.500a12.500 12.500 0 1 0 .01 0zM13 19.500a4.500 4.500 0 1 1-.01 0z" fillRule="evenodd" fill={fill('gold')} {...edge} />
          <Path d="M5.500 20a8.800 8.800 0 0 1 6-5" stroke={dull ? '#dcdce4' : '#fff6d6'} strokeWidth={2.4} fill="none" {...round} />
        </G>
      ) : null}

      {name === 'trash' ? (
        <>
          <Path d="M10.500 17h27l-2.400 22a5 5 0 0 1-5 4.500H17.900a5 5 0 0 1-5-4.500z" fill={fill('ball')} {...edge} />
          <Path d="M18.500 23.500l1 13M24 23.500v13M29.500 23.500l-1 13" stroke={INK} strokeOpacity={0.55} strokeWidth={2.8} fill="none" {...round} />
          <Path d="M18.500 9.500V8A3.500 3.500 0 0 1 22 4.500h4A3.500 3.500 0 0 1 29.500 8v1.500" stroke="#d8345c" strokeWidth={3.400} fill="none" {...round} />
          <Rect x={5.500} y={9.500} width={37} height={8} rx={4} fill={fill('ball')} {...edge} />
          <Path d="M10.500 12.500h13" stroke="#fff" strokeOpacity={0.6} strokeWidth={2} {...round} />
        </>
      ) : null}

      {name === 'copy' ? (
        <>
          <Rect x={16} y={4} width={27} height={31} rx={6} fill={fill('grey')} {...edge} />
          <Rect x={5} y={12.500} width={27} height={31} rx={6} fill={fill('gold')} {...edge} />
          <Path d="M11.500 22.500h14M11.500 29h14M11.500 35.500h8" stroke={INK} strokeOpacity={0.7} strokeWidth={3} fill="none" {...round} />
        </>
      ) : null}

      {name === 'edit' ? (
        <G transform="rotate(45 24 24)">
          <Path d="M17.500 11h13v24L24 46l-6.500-11z" fill={fill('gold')} {...edge} />
          <Path d="M20.800 40.500 24 46l3.200-5.500z" fill={INK} />
          <Path d="M17.500 11V6A3.500 3.500 0 0 1 21 2.500h6A3.500 3.500 0 0 1 30.500 6v5z" fill={fill('ball')} {...edge} />
          <Path d="M21.500 15v17" stroke="#fff" strokeOpacity={0.55} strokeWidth={2.4} {...round} />
        </G>
      ) : null}

      {name === 'guard' ? (
        <>
          {ears('M10 21C5.500 15 5 7 8 2c6 2.500 10.500 8 11.500 15z', 'M12 17.500C9.500 13.500 9 9.500 10 6.500c3.200 2.200 5.800 5.500 6.600 9.500z')}
          <Path d="M24 11c5 3.200 10 4.500 16 4.500V27c0 9.500-7 15.500-16 19C15 42.500 8 36.500 8 27V15.500C14 15.500 19 14.200 24 11z" fill={fill('ball')} {...edge} />
          <Path d="M12.500 27v-7.500c4-.3 7.500-1.300 11-3.200" stroke="#fff" strokeOpacity={0.55} strokeWidth={2.4} fill="none" {...round} />
          {[17.500, 30.500].map(x => (
            <G key={x}>
              <Ellipse cx={x} cy={27.500} rx={4.800} ry={5.200} fill={dull ? '#d5d5dd' : '#fff'} />
              <Circle cx={x + (x < 24 ? 0.7 : -0.7)} cy={28} r={2.800} fill={INK} />
            </G>
          ))}
          <Path d="m19.500 36 1.700 3.600L23 36zm9 0-1.700 3.600L25 36z" fill={dull ? '#d5d5dd' : '#fff'} />
        </>
      ) : null}

      {name === 'sliders'
        ? [[14, 32], [34, 17]].map(([y, x]) => (
            <G key={y}>
              <Rect x={4} y={y - 3.500} width={40} height={7} rx={3.500} fill={fill('grey')} {...edge} />
              <Circle cx={x} cy={y} r={8.500} fill={fill('gold')} {...edge} />
              <Path d={`M${x - 4.800} ${y - 1.500}a5 5 0 0 1 4-3.600`} stroke="#fff" strokeOpacity={0.75} strokeWidth={2.2} fill="none" {...round} />
            </G>
          ))
        : null}

      {name === 'users'
        ? ['translate(18 1) scale(0.62)', 'translate(-1 10) scale(0.78)'].map(place => (
            <G key={place} transform={place}>
              {ears('M13.500 23C6 20 1.500 11.500 3 4.500 10 6 15.500 11 17.500 17z', 'M12.500 18.500C8.500 16.500 6 12.500 5.800 8.500c3.700 1.500 6.700 4.500 8.200 8z')}
              <Ellipse cx={24} cy={29} rx={17} ry={16} fill={fill('fur')} stroke={f.rim} strokeWidth={1.6} />
              {[17, 31].map(x => (
                <G key={x}>
                  <Ellipse cx={x} cy={29} rx={5.800} ry={6} fill={dull ? '#d5d5dd' : '#fff'} />
                  <Circle cx={x} cy={29.500} r={3.400} fill={dull ? '#3a3a45' : f.iris} />
                </G>
              ))}
            </G>
          ))
        : null}

      {name === 'server'
        ? [7, 25].map(y => (
            <G key={y}>
              <Rect x={3.500} y={y} width={41} height={16} rx={6} fill={fill('box')} {...edge} />
              <Path d={`M9.500 ${y + 3}h29`} stroke="#fff" strokeOpacity={0.5} strokeWidth={2} {...round} />
              <Path d={`M10.500 ${y + 9.5}h12`} stroke="#1d1833" strokeWidth={3.600} {...round} />
              <Circle cx={36} cy={y + 9} r={3.200} fill={dull ? '#c9c9d3' : '#6dffa5'} stroke={INK} strokeWidth={1.2} />
            </G>
          ))
        : null}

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
          <Path d="M14.500 17.500c.6-3 2-4.800 4-5.800" stroke={dull ? '#dcdce4' : '#fff6d6'} strokeWidth={2.2} fill="none" {...round} />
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

/** Большая кнопка VPN: тёмный обод и глянцевый купол с вдавленным знаком в тон, голубой - выключено, красный - включено. busy - вместо знака крутится ожидание. */
export function PowerToy({size, on, pressed, busy}: {size: number; on: boolean; pressed: boolean; busy: boolean}) {
  const id = useId().replace(/\W/g, '');
  const [light, mid, deep, sign] = on ? ['#ff8da2', '#dc2f55', '#7a1230', '#560a20'] : ['#c4d8ff', '#7199f3', '#2b4ca8', '#172f74'];
  const round = {strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none'};
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120" pointerEvents="none">
      <Defs>
        <LinearGradient id={id + 'rim'} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#2e2e37" />
          <Stop offset="1" stopColor="#131318" />
        </LinearGradient>
        <RadialGradient id={id + 'dome'} cx="0.42" cy="0.26" r="0.8">
          <Stop offset="0" stopColor={light} />
          <Stop offset="0.48" stopColor={mid} />
          <Stop offset="1" stopColor={deep} />
        </RadialGradient>
      </Defs>
      <Circle cx={60} cy={60} r={59} fill={`url(#${id}rim)`} />
      <Circle cx={60} cy={61} r={52} fill={INK} />
      <G transform={`translate(${-4.8} ${pressed ? -2 : -5}) scale(1.08)`}>
        <Circle cx={60} cy={59} r={44.500} fill={`url(#${id}dome)`} />
        {/* отсвет снизу и блик сверху, как на глазах крылана */}
        <Path d="M28 80a38.500 38.500 0 0 0 64 0" stroke={light} strokeOpacity={0.4} strokeWidth={4} {...round} />
        <Path d="M25 47C29 34 38 25.500 50 22.500" stroke="#fff" strokeOpacity={0.55} strokeWidth={6} {...round} />
        <Circle cx={62} cy={21.500} r={3.400} fill="#fff" fillOpacity={0.55} />
        {busy ? null : (
          <>
            <Path d="M60 39v20M45.500 47a21.500 21.500 0 1 0 29 0" stroke={light} strokeOpacity={0.55} strokeWidth={10} transform="translate(0 2)" {...round} />
            <Path d="M60 39v20M45.500 47a21.500 21.500 0 1 0 29 0" stroke={sign} strokeWidth={10} {...round} />
          </>
        )}
      </G>
    </Svg>
  );
}
