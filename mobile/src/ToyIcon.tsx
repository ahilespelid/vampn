import {useId} from 'react';
import Svg, {Circle, Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Rect, Stop} from 'react-native-svg';

import {useTheme} from './theme';

/** guard - щит с кольцом затмения, как на значке приложения; home - крылан здесь, нажатие отправит его на планету; away - он на планете, нажатие позовёт обратно. */
export type ToyName = 'trash' | 'copy' | 'edit' | 'guard' | 'users' | 'server' | 'sliders' | 'key' | 'sound' | 'mute' | 'home' | 'away' | 'globe' | 'tunnel' | 'qr' | 'mail' | 'done' | 'save' | 'send';

const EVEN = {fillRule: 'evenodd' as const, clipRule: 'evenodd' as const};
const ROUND = {strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none'};
/** Два блока сервера: щель и лампа - прорези, сквозь них виден фон. */
const RACKS = [7, 26].map(y => ({
  y,
  d: `M10 ${y}h28a5 5 0 0 1 5 5v5a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5v-5a5 5 0 0 1 5-5zM12.500 ${y + 5.5}a2 2 0 0 0 0 4h9a2 2 0 0 0 0-4z`,
}));

/** Сплошные значки: металл и одна цветная деталь, без контуров, бликов и лиц. Вырезы сквозные, поэтому годятся на любом фоне. Сетка 48. */
export function ToyIcon({name, size = 26, dull = false}: {name: ToyName; size?: number; /** Не выбран: тот же значок, но серый. */ dull?: boolean}) {
  const t = useTheme();
  const id = useId().replace(/\W/g, '');
  const body = `url(#${id}body)`;
  const back = `url(#${id}back)`;
  const hot = `url(#${id}hot)`;
  const [top, low, far, farLow] = dull
    ? t.dark ? ['#8b8b97', '#62626d', '#5a5a65', '#42424b'] : ['#8a8a96', '#6c6c78', '#b0b0ba', '#9a9aa5']
    : t.dark ? ['#ffffff', '#b4b4c0', '#7d7d8a', '#565661'] : ['#4b4b57', '#1b1b21', '#9a9aa6', '#7c7c88'];
  const [glow, ember] = dull ? [top, low] : t.dark ? ['#ff7286', '#e0284a'] : ['#d93a58', '#a81835'];
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" pointerEvents="none">
      <Defs>
        {[['body', top, low], ['back', far, farLow], ['hot', glow, ember]].map(([key, from, to]) => (
          <LinearGradient key={key} id={id + key} gradientUnits="userSpaceOnUse" x1="0" y1="5" x2="0" y2="43">
            <Stop offset="0" stopColor={from} />
            <Stop offset="1" stopColor={to} />
          </LinearGradient>
        ))}
      </Defs>

      {name === 'guard' ? (
        <>
          <Path d="M24 3.500 41 9.500V23c0 10.500-7 18-17 21.500C14 41 7 33.500 7 23V9.500zM24 13a10.500 10.500 0 1 0 0 21 10.500 10.500 0 0 0 0-21z" {...EVEN} fill={body} />
          <Circle cx={24} cy={23.500} r={6.200} stroke={hot} strokeWidth={3.200} fill="none" />
        </>
      ) : null}

      {name === 'key' ? (
        <G transform="rotate(-45 24 24)">
          <Path d="M22 21.200h22a2 2 0 0 1 2 2v7.300a2 2 0 0 1-2 2h-1.600a2 2 0 0 1-2-2v-3.500h-3.900v1.800a2 2 0 0 1-2 2h-1.600a2 2 0 0 1-2-2v-1.800H22z" fill={body} />
          <Circle cx={12.500} cy={24} r={8.700} stroke={hot} strokeWidth={5.200} fill="none" />
        </G>
      ) : null}

      {name === 'users' ? (
        <>
          <Circle cx={33} cy={15} r={6.500} fill={back} />
          <Path d="M35.500 39.500H42a3 3 0 0 0 3-3.300C44.300 29.500 39.500 25 33 25c-1.300 0-2.500.2-3.600.5 3.900 2.900 6.300 7.300 6.500 12.300 0 .6-.1 1.200-.4 1.700z" fill={back} />
          <Circle cx={18} cy={14.500} r={8} fill={hot} />
          <Path d="M18 26c8 0 13.700 4.800 14.400 11.800a3.500 3.500 0 0 1-3.500 3.700H7.100a3.500 3.500 0 0 1-3.500-3.700C4.300 30.800 10 26 18 26z" fill={body} />
        </>
      ) : null}

      {name === 'server' ? RACKS.map(({y, d}) => (
        <G key={y}>
          <Path d={d + `M35 ${y + 3.7}a3.800 3.800 0 1 0 0 7.600 3.800 3.800 0 0 0 0-7.600z`} {...EVEN} fill={body} />
          <Circle cx={35} cy={y + 7.5} r={2.300} fill={hot} />
        </G>
      )) : null}

      {name === 'sliders' ? [[14.500, 32], [33.500, 16]].map(([y, x]) => (
        <G key={y}>
          <Path d={`M6 ${y}H${x - 10.5}M${x + 10.5} ${y}H42`} stroke={body} strokeWidth={4.600} {...ROUND} />
          <Circle cx={x} cy={y} r={5.600} stroke={hot} strokeWidth={4.200} fill="none" />
        </G>
      )) : null}

      {name === 'sound' || name === 'mute' ? (
        <>
          <Path d="M8 17h5.700l8.600-7.700c1.700-1.500 4.200-.3 4.200 1.900v25.600c0 2.200-2.500 3.400-4.200 1.900L13.700 31H8a3.500 3.500 0 0 1-3.500-3.500v-7A3.500 3.500 0 0 1 8 17z" fill={name === 'sound' ? body : back} />
          <Path d={name === 'sound' ? 'M32.500 18.500a8.500 8.500 0 0 1 0 11M37.700 13a16.500 16.500 0 0 1 0 22' : 'm33 19.500 9 9m0-9-9 9'} stroke={hot} strokeWidth={3.800} {...ROUND} />
        </>
      ) : null}

      {/* крылан и планета: home - крылан здесь (точка вверху слева), нажатие отправит его по дуге на планету;
          away - он на планете (точка на ней), дуга ведёт обратно */}
      {name === 'home' || name === 'away' ? (
        <>
          <Circle cx={31} cy={31} r={13} fill={body} />
          <Path d={name === 'home' ? 'M11 11C19 9 25 12 27.500 18.500' : 'M25.500 17.500C23 12 18 9.500 11 11'} stroke={hot} strokeWidth={3.400} strokeDasharray="3.400 4" {...ROUND} />
          <Circle cx={name === 'home' ? 8.500 : 31} cy={name === 'home' ? 11.500 : 21.500} r={name === 'home' ? 4.600 : 4} fill={hot} />
        </>
      ) : null}

      {name === 'tunnel' ? (
        <>
          <Path d="M3.500 42V24.500a20.500 20.500 0 0 1 41 0V42h-8.600V25.500a11.900 11.900 0 0 0-23.800 0V42z" fill={body} />
          <Path d="M17.500 42v-9.500a6.500 6.500 0 0 1 13 0V42z" fill={hot} />
        </>
      ) : null}

      {name === 'globe' ? (
        <>
          <Circle cx={24} cy={24} r={17.500} stroke={body} strokeWidth={3.600} fill="none" />
          <Ellipse cx={24} cy={24} rx={7.500} ry={17.500} stroke={hot} strokeWidth={3.200} fill="none" />
          <Path d="M8 24h32" stroke={body} strokeWidth={3.200} {...ROUND} />
        </>
      ) : null}

      {name === 'edit' ? (
        <G transform="rotate(45 24 24)">
          <Path d="M21 2.500h6A3.500 3.500 0 0 1 30.500 6v3.500h-13V6A3.500 3.500 0 0 1 21 2.500z" fill={hot} />
          <Path d="M17.500 12.500h13V35l-5 9.300a1.700 1.700 0 0 1-3 0l-5-9.300z" fill={body} />
        </G>
      ) : null}

      {name === 'copy' ? (
        <>
          <Path d="M20 4h17a6 6 0 0 1 6 6v19a6 6 0 0 1-6 6h-1V19a8 8 0 0 0-8-8H14v-1a6 6 0 0 1 6-6z" fill={back} />
          <Rect x={5} y={14} width={28} height={30} rx={6} fill={body} />
        </>
      ) : null}

      {name === 'qr' ? (
        <>
          {[[5, 5], [27, 5], [5, 27]].map(([x, y]) => (
            <Path key={`${x}-${y}`} d={`M${x + 3.5} ${y}h9a3.500 3.500 0 0 1 3.500 3.500v9a3.500 3.500 0 0 1-3.500 3.500h-9a3.500 3.500 0 0 1-3.500-3.500v-9A3.500 3.500 0 0 1 ${x + 3.5} ${y}zM${x + 5} ${y + 5}v6h6v-6z`} {...EVEN} fill={body} />
          ))}
          <Path d="M27 27h7v7h-7zM36 36h7v7h-7zM37 27h6v6h-6zM27 37h6v6h-6z" fill={hot} />
        </>
      ) : null}

      {name === 'mail' ? (
        <>
          <Path d="M4 17.500 21.400 28a5 5 0 0 0 5.200 0L44 17.500V35a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" fill={body} />
          <Path d="M9 8h30a5 5 0 0 1 5 5v.5L24.800 25a1.600 1.600 0 0 1-1.600 0L4 13.500V13a5 5 0 0 1 5-5z" fill={hot} />
        </>
      ) : null}

      {name === 'save' ? (
        <>
          <Path d="M24 6v20M14.500 17.500 24 27l9.500-9.500" stroke={hot} strokeWidth={5.500} {...ROUND} />
          <Path d="M7 32v5.500a4 4 0 0 0 4 4h26a4 4 0 0 0 4-4V32" stroke={body} strokeWidth={5.500} {...ROUND} />
        </>
      ) : null}

      {name === 'send' ? (
        <>
          <Path d="M42.500 5.500 5 19.500a1.500 1.500 0 0 0 0 2.800L18 27z" fill={body} />
          <Path d="M42.500 5.500 28.500 43a1.500 1.500 0 0 1-2.800 0L21 30z" fill={hot} />
        </>
      ) : null}

      {name === 'done' ? <Path d="m9 25.500 10 10L39.500 14" stroke={body} strokeWidth={6} {...ROUND} /> : null}

      {name === 'trash' ? (
        <>
          <Path d="M19.500 4h9A3.500 3.500 0 0 1 32 7.500V9h8a2.500 2.500 0 0 1 0 5H8a2.500 2.500 0 0 1 0-5h8V7.500A3.500 3.500 0 0 1 19.500 4z" fill={hot} />
          <Path d="M10.500 17.500h27l-1.700 22a5 5 0 0 1-5 4.500H17.200a5 5 0 0 1-5-4.500zM18.700 23a1.800 1.800 0 0 0-1.800 1.900l.8 12a1.800 1.800 0 1 0 3.600-.2l-.8-12a1.800 1.800 0 0 0-1.800-1.700zM29.300 23a1.800 1.800 0 0 0-1.800 1.700l-.8 12a1.800 1.800 0 1 0 3.600.2l.8-12a1.800 1.800 0 0 0-1.800-1.900z" {...EVEN} fill={body} />
        </>
      ) : null}
    </Svg>
  );
}

/** Большая кнопка VPN без WebGL: то же тёмное стекло, что в sky/glass.ts, но рисунком. Красная - выключено, синяя - включено. */
export function PowerToy({size, on, pressed, busy}: {size: number; on: boolean; pressed: boolean; busy: boolean}) {
  const id = useId().replace(/\W/g, '');
  const [light, mid, deep] = on ? ['#8fb8ff', '#2b6eff', '#0b1c42'] : ['#ff7d78', '#cc0c1c', '#2a060b'];
  const round = {strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none'};
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120" pointerEvents="none">
      <Defs>
        <RadialGradient id={id + 'pool'} cx="0.5" cy="0.98" r="0.85">
          <Stop offset="0" stopColor={mid} />
          <Stop offset="0.55" stopColor={deep} />
          <Stop offset="1" stopColor="#08080c" />
        </RadialGradient>
        <LinearGradient id={id + 'shine'} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#ffffff" stopOpacity={0.34} />
          <Stop offset="1" stopColor="#ffffff" stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <G transform={pressed ? 'translate(1.800 3) scale(0.970)' : undefined}>
        <Circle cx={60} cy={60} r={58} fill={`url(#${id}pool)`} stroke={light} strokeOpacity={0.35} strokeWidth={1.500} />
        <Ellipse cx={58} cy={27} rx={34} ry={16} fill={`url(#${id}shine)`} />
        <Path d="M27 97a50 50 0 0 0 66 0" stroke={light} strokeOpacity={0.6} strokeWidth={3} {...round} />
        {busy ? null : <Path d="M60 37v18M47.500 43a21.500 21.500 0 1 0 25 0" stroke={light} strokeWidth={5} {...round} />}
      </G>
    </Svg>
  );
}
