import type {ReactNode} from 'react';
import {Text, View} from 'react-native';
import Svg, {Circle, Path, Rect} from 'react-native-svg';

import {fontStyle, useTheme} from './theme';

/** Страны, где бывают серверы: название по-русски. Нет в списке - показываем две буквы кода. */
const NAMES: Record<string, string> = {
  AE: 'ОАЭ', AL: 'Албания', AR: 'Аргентина', AU: 'Австралия', AZ: 'Азербайджан', BA: 'Босния и Герцеговина', BR: 'Бразилия', BY: 'Беларусь',
  CA: 'Канада', CN: 'Китай', CY: 'Кипр', GR: 'Греция', HR: 'Хорватия', ID: 'Индонезия', IL: 'Израиль', IN: 'Индия', IS: 'Исландия', KG: 'Киргизия',
  KR: 'Южная Корея', LU: 'Люксембург', MX: 'Мексика', MY: 'Малайзия', PT: 'Португалия', SI: 'Словения', SK: 'Словакия', TH: 'Таиланд',
  UZ: 'Узбекистан', VN: 'Вьетнам', ZA: 'ЮАР', AM: 'Армения', AT: 'Австрия', BE: 'Бельгия', BG: 'Болгария', CH: 'Швейцария', CZ: 'Чехия', DE: 'Германия', DK: 'Дания',
  EE: 'Эстония', ES: 'Испания', FI: 'Финляндия', FR: 'Франция', GB: 'Великобритания', GE: 'Грузия', HK: 'Гонконг', HU: 'Венгрия',
  IE: 'Ирландия', IT: 'Италия', JP: 'Япония', KZ: 'Казахстан', LT: 'Литва', LV: 'Латвия', MD: 'Молдова', NL: 'Нидерланды', NO: 'Норвегия',
  PL: 'Польша', RO: 'Румыния', RS: 'Сербия', RU: 'Россия', SE: 'Швеция', SG: 'Сингапур', TR: 'Турция', UA: 'Украина', US: 'США',
};

export const countryName = (code: string) => NAMES[code] ?? code;

/** Полосы сверху вниз (h) или слева направо (v): цвет и, если не поровну, доля. */
const ROWS: Record<string, [string, number?][]> = {
  AM: [['#d90012'], ['#0033a0'], ['#f2a800']], AT: [['#ed2939'], ['#ffffff'], ['#ed2939']], BG: [['#ffffff'], ['#00966e'], ['#d62612']],
  DE: [['#000000'], ['#dd0000'], ['#ffce00']], EE: [['#0072ce'], ['#000000'], ['#ffffff']], ES: [['#aa151b'], ['#f1bf00', 2], ['#aa151b']],
  HU: [['#ce2939'], ['#ffffff'], ['#477050']], LT: [['#fdb913'], ['#006a44'], ['#c1272d']], LV: [['#9e3039', 2], ['#ffffff'], ['#9e3039', 2]],
  NL: [['#ae1c28'], ['#ffffff'], ['#21468b']], PL: [['#ffffff'], ['#dc143c']], RU: [['#ffffff'], ['#0039a6'], ['#d52b1e']], UA: [['#0057b7'], ['#ffd700']],
};
const COLUMNS: Record<string, string[]> = {
  BE: ['#000000', '#fdda24', '#ef3340'], FR: ['#0055a4', '#ffffff', '#ef4135'], IE: ['#169b62', '#ffffff', '#ff883e'],
  IT: ['#009246', '#ffffff', '#ce2b37'], RO: ['#002b7f', '#fcd116', '#ce1126'],
};
/** Скандинавский крест: поле, крест и, если есть, внутренний крест. */
const CROSS: Record<string, [string, string, string?]> = {
  DK: ['#c8102e', '#ffffff'], FI: ['#ffffff', '#003580'], NO: ['#ba0c2f', '#ffffff', '#00205b'], SE: ['#006aa7', '#fecc00'],
};

const STAR = 'M0-1 .2245-.309 .9511-.309 .3633.118 .5878.809 0 .382-.5878.809-.3633.118-.9511-.309-.2245-.309z';
const star = (x: number, y: number, r: number, color: string, turn = 0) => (
  <Path key={`${x}-${y}`} d={STAR} fill={color} transform={`translate(${x} ${y}) rotate(${turn}) scale(${r})`} />
);

const DRAWN: Record<string, () => ReactNode> = {
  AE: () => (
    <>
      <Rect width={30} height={20} fill="#ffffff" />
      <Rect width={30} height={6.67} fill="#00732f" />
      <Rect y={13.33} width={30} height={6.67} fill="#000000" />
      <Rect width={7.5} height={20} fill="#ff0000" />
    </>
  ),
  CH: () => (
    <>
      <Rect width={30} height={20} fill="#da291c" />
      <Path d="M13 4h4v4h4v4h-4v4h-4v-4H9V8h4z" fill="#ffffff" />
    </>
  ),
  CN: () => (
    <>
      <Rect width={30} height={20} fill="#ee1c25" />
      {star(5, 5, 3, '#ffff00')}
      {star(10, 2, 1, '#ffff00', 23)}
      {star(12, 4, 1, '#ffff00', 46)}
      {star(12, 7, 1, '#ffff00', 70)}
      {star(10, 9, 1, '#ffff00', 21)}
    </>
  ),
  CZ: () => (
    <>
      <Rect width={30} height={10} fill="#ffffff" />
      <Rect y={10} width={30} height={10} fill="#d7141a" />
      <Path d="M0 0 15 10 0 20z" fill="#11457e" />
    </>
  ),
  GB: () => (
    <>
      <Rect width={30} height={20} fill="#012169" />
      <Path d="M0 0 30 20M30 0 0 20" stroke="#ffffff" strokeWidth={4} />
      <Path d="M0 0 30 20M30 0 0 20" stroke="#c8102e" strokeWidth={1.5} />
      <Path d="M15 0v20M0 10h30" stroke="#ffffff" strokeWidth={6.6} />
      <Path d="M15 0v20M0 10h30" stroke="#c8102e" strokeWidth={4} />
    </>
  ),
  JP: () => (
    <>
      <Rect width={30} height={20} fill="#ffffff" />
      <Circle cx={15} cy={10} r={6} fill="#bc002d" />
    </>
  ),
  KZ: () => (
    <>
      <Rect width={30} height={20} fill="#00afca" />
      <Circle cx={15.5} cy={8.5} r={3.6} fill="#fec50c" />
      <Path d="M8.5 10.5c2 4.6 12 4.6 14 0-1 6.4-13 6.4-14 0z" fill="#fec50c" />
      <Rect x={1.2} width={1.5} height={20} fill="#fec50c" />
    </>
  ),
  SG: () => (
    <>
      <Rect width={30} height={20} fill="#ffffff" />
      <Rect width={30} height={10} fill="#ee2536" />
      <Circle cx={6.5} cy={5} r={3.6} fill="#ffffff" />
      <Circle cx={8.2} cy={5} r={3.6} fill="#ee2536" />
      {[0, 1, 2, 3, 4].map(i => star(9.4 + 2 * Math.sin(i * 1.2566), 5 - 2 * Math.cos(i * 1.2566), 0.75, '#ffffff'))}
    </>
  ),
  TR: () => (
    <>
      <Rect width={30} height={20} fill="#e30a17" />
      <Circle cx={10.5} cy={10} r={5} fill="#ffffff" />
      <Circle cx={11.8} cy={10} r={4} fill="#e30a17" />
      {star(17, 10, 2.5, '#ffffff', -90)}
    </>
  ),
  US: () => (
    <>
      <Rect width={30} height={20} fill="#ffffff" />
      {[0, 2, 4, 6, 8, 10, 12].map(i => <Rect key={i} y={(i * 20) / 13} width={30} height={20 / 13} fill="#b22234" />)}
      <Rect width={13} height={(20 * 7) / 13} fill="#3c3b6e" />
      {[0, 1, 2].flatMap(y => [0, 1, 2, 3].map(x => star(2 + x * 3, 2.2 + y * 3.2, 0.85, '#ffffff')))}
    </>
  ),
};

function picture(code: string): ReactNode {
  const rows = ROWS[code];
  if (rows) {
    const total = rows.reduce((sum, r) => sum + (r[1] ?? 1), 0);
    let y = 0;
    return rows.map(([color, share = 1], i) => {
      const top = y;
      y += (share * 20) / total;
      return <Rect key={i} y={top} width={30} height={20 - top} fill={color} />;
    });
  }
  const columns = COLUMNS[code];
  if (columns) {
    return columns.map((color, i) => <Rect key={i} x={i * 10} width={30 - i * 10} height={20} fill={color} />);
  }
  const cross = CROSS[code];
  if (cross) {
    return (
      <>
        <Rect width={30} height={20} fill={cross[0]} />
        <Path d="M10.5 0v20M0 10h30" stroke={cross[1]} strokeWidth={cross[2] ? 5 : 4} />
        {cross[2] ? <Path d="M10.5 0v20M0 10h30" stroke={cross[2]} strokeWidth={2.4} /> : null}
      </>
    );
  }
  return DRAWN[code]?.() ?? null;
}

/** Флаг страны. Нарисован сам: Windows флажков-эмодзи не показывает. Незнакомая страна - табличка с кодом. */
export function Flag({code, width = 30, plump = false}: {code: string; width?: number; /** Пухлый, с бликом: рядом с объёмными значками (ToyIcon). */ plump?: boolean}) {
  const t = useTheme();
  const height = plump ? width * 0.78 : (width * 2) / 3;
  const art = picture(code);
  return (
    <View testID={`flag-${code}`} style={{width, height, borderRadius: plump ? 5 : 4, overflow: 'hidden', borderWidth: 1, borderColor: t.dark ? '#ffffff2e' : '#0000002e', alignItems: 'center', justifyContent: 'center'}}>
      {art ? (
        <Svg width={width} height={height} viewBox="0 0 30 20" preserveAspectRatio="xMidYMid slice" pointerEvents="none">
          {art}
        </Svg>
      ) : (
        <Text style={{color: t.text, ...fontStyle(t, 'sans', '600'), fontSize: 11, lineHeight: 14}}>{code}</Text>
      )}
      {plump ? <View style={{position: 'absolute', left: 3, right: 3, top: 1.5, height: 3, borderRadius: 2, backgroundColor: '#ffffff59'}} /> : null}
    </View>
  );
}
