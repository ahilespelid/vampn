import Svg, {Circle, Ellipse, Path} from 'react-native-svg';

export type IconName = 'shield' | 'key' | 'bars' | 'users' | 'sliders' | 'globe' | 'refresh' | 'arrow' | 'zap' | 'power' | 'qr' | 'upload' | 'download' | 'check' | 'copy' | 'edit' | 'close' | 'eye' | 'eyeOff' | 'next' | 'back' | 'sound' | 'mute' | 'camera';

type Props = {
  name: IconName;
  size?: number;
  color: string;
  /** Заливка кружков у значка «настройки»: цвет фона, на котором он стоит. */
  knob?: string;
};

/** Линейные значки из макета (сетка 24, линия 1.6). */
export function Icon({name, size = 20, color, knob = 'none'}: Props) {
  const line = {
    stroke: color,
    strokeWidth: 1.6,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    fill: 'none',
  };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" pointerEvents="none">
      {name === 'shield' ? (
        <>
          <Path d="M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6z" {...line} />
          <Path d="m8 12 3 3 5-6" {...line} />
        </>
      ) : null}
      {name === 'eye' || name === 'eyeOff' ? (
        <>
          <Path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" {...line} />
          <Circle cx={12} cy={12} r={3} {...line} />
          {name === 'eyeOff' ? <Path d="m4.5 4.5 15 15" {...line} /> : null}
        </>
      ) : null}
      {name === 'key' ? (
        <>
          <Circle cx={8} cy={9} r={5} {...line} />
          <Path d="m12 13 8 8m-4-4 3-3m-6 0 3-3" {...line} />
        </>
      ) : null}
      {name === 'bars' ? <Path d="M4 20V10m8 10V4m8 16v-7" {...line} /> : null}
      {name === 'users' ? (
        <>
          <Circle cx={9} cy={7} r={3} {...line} />
          <Path d="M3 21v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6m3 11v-3a6 6 0 0 0-2-4" {...line} />
        </>
      ) : null}
      {name === 'sliders' ? (
        <>
          <Path d="M4 7h16M4 17h16" {...line} />
          <Circle cx={9} cy={7} r={2} {...line} fill={knob} />
          <Circle cx={15} cy={17} r={2} {...line} fill={knob} />
        </>
      ) : null}
      {name === 'globe' ? (
        <>
          <Circle cx={12} cy={12} r={9} {...line} />
          <Ellipse cx={12} cy={12} rx={4} ry={9} {...line} />
          <Path d="M3 12h18" {...line} />
        </>
      ) : null}
      {name === 'refresh' ? <Path d="M20 8a8 8 0 1 0 0 8M20 3v5h-5" {...line} /> : null}
      {name === 'arrow' ? <Path d="M5 12h14m-5-5 5 5-5 5" {...line} /> : null}
      {name === 'power' ? <Path d="M12 3v9M6.8 6.8a7.5 7.5 0 1 0 10.4 0" {...line} /> : null}
      {name === 'camera' ? (
        <>
          <Path d="M4 8.500A2.500 2.500 0 0 1 6.500 6h1.800l1.400-2h4.600l1.400 2h1.800A2.500 2.500 0 0 1 20 8.500v9a2.500 2.500 0 0 1-2.500 2.500h-11A2.500 2.500 0 0 1 4 17.500z" {...line} />
          <Circle cx={12} cy={13} r={3.500} {...line} />
        </>
      ) : null}
      {name === 'qr' ? <Path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5M9 9h2v2H9zM14 9h1M9 14h1M13 13h2v2h-2z" {...line} /> : null}
      {name === 'upload' ? <Path d="M6.500 3h11A2.500 2.500 0 0 1 20 5.500v13a2.500 2.500 0 0 1-2.500 2.500h-11A2.500 2.500 0 0 1 4 18.500v-13A2.500 2.500 0 0 1 6.500 3zM12 16V8M8.500 11.500 12 8l3.500 3.500" {...line} /> : null}
      {name === 'download' ? <Path d="M12 4v11M7.500 10.500 12 15l4.500-4.500M5 20h14" {...line} /> : null}
      {name === 'check' ? <Path d="m5 12.500 4.500 4.500L19 7.500" {...line} /> : null}
      {name === 'copy' ? <Path d="M11 9h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM5 15V6a2 2 0 0 1 2-2h8" {...line} /> : null}
      {name === 'edit' ? <Path d="m4 20 1-5L16 4l4 4L9 19z" {...line} /> : null}
      {name === 'close' ? <Path d="M6 6l12 12M18 6 6 18" {...line} /> : null}
      {name === 'next' ? <Path d="m9 5 7 7-7 7" {...line} /> : null}
      {name === 'sound' || name === 'mute' ? <Path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500z" {...line} /> : null}
      {name === 'sound' ? <Path d="M15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a7.800 7.800 0 0 1 0 11" {...line} /> : null}
      {name === 'mute' ? <Path d="m15.500 9.500 5 5m0-5-5 5" {...line} /> : null}
      {name === 'back' ? <Path d="m15 5-7 7 7 7" {...line} /> : null}
      {name === 'zap' ? <Path d="m13 2-9 12h7l-1 8 10-12h-7z" {...line} /> : null}
    </Svg>
  );
}
