import {anticsJs} from '../src/sky/antics';
import {skyHtml} from '../src/sky/skyHtml';

type Pose = Record<string, number>;
type Antics = {DUR: Record<string, number>; next: () => string; step: (kind: string, s: number, d: number) => Pose; duck: (s: number) => number; calm: () => Pose};
const antics = new Function(`${anticsJs}; return antics;`)() as Antics;
const kinds = Object.keys(antics.DUR);

test('скрипт шара разбирается без ошибок', () => {
  const code = /<script>([\s\S]*)<\/script>/.exec(skyHtml)?.[1] ?? '';
  expect(() => new Function(code)).not.toThrow();
});

test.each(kinds)('%s: начинается и кончается в обычной позе, без скачка', kind => {
  for (const at of [0, antics.DUR[kind]]) {
    for (const [name, value] of Object.entries(antics.step(kind, at, 1))) {
      if (name === 'power') {
        continue; // взмах шар сглаживает сам
      }
      const calm = antics.calm()[name];
      // полные обороты - та же поза
      const off = name === 'spin' ? Math.sin(value / 2) : value - calm;
      expect(Math.abs(off)).toBeLessThan(0.05);
    }
  }
});

test('выходки не повторяются подряд и выпадают все', () => {
  const seen = Array.from({length: 60}, () => antics.next());
  expect(seen.every((k, i) => i === 0 || k !== seen[i - 1])).toBe(true);
  expect(new Set(seen).size).toBe(kinds.length);
});

test('нажали, пока выглядывает: прячется раньше срока', () => {
  expect(antics.duck(2.6)).toBeGreaterThan(2.6);
  expect(antics.duck(1.5)).toBe(-1);
});
