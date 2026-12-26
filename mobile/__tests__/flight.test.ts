import {anticsJs} from '../src/sky/antics';
import {flightJs} from '../src/sky/flight';
import {soundJs} from '../src/sky/sound';
import introHtml from '../src/intro/introHtml';

type Bat = Record<'x' | 'y' | 'z' | 'spin' | 'sq' | 'flap' | 'phase' | 'pet', number>;
type Event = {name: string; kind?: string; how?: string; n?: number};
type Brain = {
  b: Bat;
  reset: (t: number) => void;
  point: (x: number, y: number, t: number) => void;
  press: (x: number, y: number, t: number) => boolean;
  release: (t: number) => void;
  step: (t: number, dt: number, env: object) => void;
  take: () => Event[];
  mode: () => string;
};
const make = new Function(`${anticsJs}${flightJs}; return flight.make;`)() as () => Brain;
const ENV = {busy: false, lens: false, tiltX: 0, tiltY: 0};
const DT = 1 / 60;

/** Крылан, провисевший секунду на месте, и часы к нему. */
function hovering() {
  const bat = make();
  let t = 100;
  const seen: Event[] = [];
  const run = (seconds: number, each?: (t: number) => void) => {
    for (let i = 0; i < Math.round(seconds / DT); i += 1) {
      t += DT;
      each?.(t);
      bat.step(t, DT, ENV);
      for (const v of Object.values(bat.b)) {
        if (typeof v === 'number' && !Number.isFinite(v)) {
          throw new Error('крылан потерялся: не число');
        }
      }
      seen.push(...bat.take());
    }
  };
  bat.reset(t);
  run(1);
  return {bat, run, seen, now: () => t};
}
const far = (b: Bat) => Math.hypot(b.x, b.y);

afterEach(() => jest.restoreAllMocks());

test('в начале крылан замер в покое: последний кадр заставки совпадает с шаром', () => {
  const bat = make();
  bat.reset(5);
  expect(bat.b).toMatchObject({x: 0, y: 0, z: 1, heading: 0, pitch: 0, climb: 0, flap: 0, ear: 0, earS: 0, leg: 0, sway: 0, pose: 'rest'});
});

test('на месте не стоит столбом: позы меняются, но не во время работы', () => {
  const {bat, run} = hovering();
  const poses = new Set<string>();
  run(60, () => poses.add((bat.b as unknown as {pose: string}).pose));
  expect(poses.size).toBeGreaterThan(6);
});

test.each([0.45, 0.5, 0.55, 0.7, 0.95])('нажали (случай %s): отлетает и возвращается домой', chance => {
  const {bat, run, seen, now} = hovering();
  jest.spyOn(Math, 'random').mockReturnValue(chance);
  expect(bat.press(bat.b.x + 0.15, bat.b.y, now())).toBe(true);
  run(0.08);
  bat.release(now());
  let most = 0;
  run(1.6, () => {
    most = Math.max(most, far(bat.b));
  });
  expect(seen.some(e => e.name === 'toss')).toBe(true);
  expect(most).toBeGreaterThan(0.45);
  run(4.5);
  expect(far(bat.b)).toBeLessThan(0.2);
  expect(bat.b.z).toBeGreaterThan(0.8);
  expect(Math.abs(Math.sin(bat.b.spin / 2))).toBeLessThan(0.1);
});

test('много быстрых нажатий: каждое попадание отвечает сразу, счёт растёт', () => {
  const {bat, run, seen, now} = hovering();
  for (let i = 0; i < 25; i += 1) {
    expect(bat.press(bat.b.x, bat.b.y, now())).toBe(true);
    run(0.05);
    bat.release(now());
    run(0.15);
  }
  const press = seen.filter(e => e.name === 'press');
  expect(press).toHaveLength(25);
  expect(press[24].n).toBe(25);
  expect(far(bat.b)).toBeLessThan(1.6);
  run(12);
  expect(far(bat.b)).toBeLessThan(1.5);
});

test('курсор пролетает быстро - крылан уступает дорогу и возвращается', () => {
  const {bat, run, seen, now} = hovering();
  const start = now();
  let gap = 9;
  run(0.7, t => {
    const x = -1.6 + (t - start) * 4.6;
    bat.point(x, 0.05, t);
    gap = Math.min(gap, Math.hypot(x - bat.b.x, 0.05 - bat.b.y));
  });
  expect(seen.some(e => e.name === 'dodge')).toBe(true);
  expect(gap).toBeGreaterThan(0.2);
  run(3);
  expect(far(bat.b)).toBeLessThan(0.2);
});

test('курсор подводят медленно - не убегает, его можно погладить', () => {
  const {bat, run, seen, now} = hovering();
  const start = now();
  run(2.5, t => bat.point(Math.sin((t - start) * 4) * 0.15, 0, t));
  expect(seen.some(e => e.name === 'dodge')).toBe(false);
  expect(bat.b.pet).toBeGreaterThan(0.6);
});

test('на медленном телефоне (10 кадров в секунду) не раскачивается', () => {
  const bat = make();
  bat.reset(0);
  bat.press(0, 0, 0.1);
  bat.release(0.2);
  for (let t = 0.3; t < 14; t += 0.05) {
    bat.step(t, 0.05, ENV);
    expect(Math.abs(bat.b.x) + Math.abs(bat.b.y)).toBeLessThan(3);
  }
});

test('у каждой позы на месте есть звук, и он идёт в такт, пока поза не прервана', () => {
  const win = {document: {addEventListener: () => undefined}};
  const sound = new Function('window', 'document', `${soundJs}; return sound;`)(win, win.document) as {names: string[]; score: Record<string, {start?: string; beat?: string; later?: [number, string]}>};
  const moods = new Function(`${anticsJs}${flightJs}; return flight.moods;`)() as string[];
  for (const mood of [...moods, 'dizzy', 'reach', 'flail']) {
    const cues = [sound.score[mood]?.start, sound.score[mood]?.beat, sound.score[mood]?.later?.[1]].filter(Boolean);
    expect(cues.length).toBeGreaterThan(0);
    expect(sound.names).toEqual(expect.arrayContaining(cues));
  }
});

test('у каждой выходки есть свой звук, заставка собрана с тем же звуком', () => {
  const win = {document: {addEventListener: () => undefined}};
  const names = (new Function('window', 'document', `${soundJs}; return sound.names;`)(win, win.document) as string[]);
  const kinds = new Function(`${anticsJs}; return Object.keys(antics.DUR);`)() as string[];
  expect(names).toEqual(expect.arrayContaining(kinds));
  expect(introHtml).toContain(soundJs.replace(/\r\n/g, '\n'));
});
