import {anticsJs} from '../src/sky/antics';
import {flightJs} from '../src/sky/flight';
import {puppetJs} from '../src/sky/puppet';
import {skyHtml} from '../src/sky/skyHtml';
import {soundJs} from '../src/sky/sound';
import introHtml from '../src/intro/introHtml';

type Bat = Record<'x' | 'y' | 'z' | 'spin' | 'sq' | 'flap' | 'phase' | 'pet' | 'wx' | 'wy', number>;
type Event = {name: string; kind?: string; how?: string; n?: number; force?: number; nx?: number; ny?: number};
type Brain = {
  b: Bat;
  reset: (t: number) => void;
  point: (x: number, y: number, t: number) => void;
  press: (x: number, y: number, t: number) => boolean;
  drag: (x: number, y: number, t: number) => boolean;
  release: (t: number) => void;
  step: (t: number, dt: number, env: object) => void;
  take: () => Event[];
  mode: () => string;
  doing: () => string;
  greet: (name: string) => void;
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

const EDGE = {l: -1.28, r: 1.28, t: -1.3, b: 2.4};
/** Взяли крылана и тянут в сторону (dx, dy) со скоростью speed, пока не упрутся далеко за край. */
function pull(dx: number, dy: number, speed: number) {
  const it = hovering();
  const {bat, run, now} = it;
  const from = {x: bat.b.x, y: bat.b.y, t: now()};
  bat.press(from.x, from.y, from.t);
  let most = 0;
  run(2.6 / speed + 0.3, t => {
    const way = Math.min(2.6, (t - from.t) * speed);
    bat.drag(from.x + dx * way, from.y + dy * way, t);
    most = Math.max(most, Math.abs(dx) ? bat.b.wx : bat.b.wy);
  });
  return {...it, most: () => most, walls: it.seen.filter(e => e.name === 'wall')};
}

test.each([[1, 0], [-1, 0], [0, 1], [0, -1]])('тянут к краю экрана (%s, %s): бьётся о него и дальше не уходит', (dx, dy) => {
  const {bat, run, walls, most, now} = pull(dx, dy, 7);
  expect(walls).toHaveLength(1);
  expect(walls[0]).toMatchObject({nx: dx, ny: dy});
  expect(most()).toBeGreaterThan(0.35);
  expect(bat.b.x).toBeGreaterThan(EDGE.l);
  expect(bat.b.x).toBeLessThan(EDGE.r);
  expect(bat.b.y).toBeGreaterThan(EDGE.t);
  expect(bat.b.y).toBeLessThan(EDGE.b);
  // подержали у края и отпустили - расправился и вернулся домой
  run(0.3);
  bat.release(now());
  run(6);
  expect(far(bat.b)).toBeLessThan(0.2);
  expect(Math.abs(bat.b.wx) + Math.abs(bat.b.wy)).toBeLessThan(0.02);
});

test('чем быстрее тянут, тем сильнее удар; медленно - просто прижимается', () => {
  const slow = pull(1, 0, 3).walls[0]?.force ?? 0;
  const fast = pull(1, 0, 9).walls[0].force ?? 0;
  expect(fast).toBeGreaterThan(slow + 0.2);
  expect(pull(1, 0, 0.8).walls).toHaveLength(0);
});

test('бросили с размаху: отскакивает от краёв экрана и возвращается', () => {
  const {bat, run, seen, now} = hovering();
  const start = now();
  bat.press(bat.b.x, bat.b.y, start);
  run(0.09, t => bat.drag((t - start) * 9, 0, t));
  bat.release(now());
  let most = 0;
  run(1.6, () => {
    most = Math.max(most, Math.abs(bat.b.x));
  });
  expect(seen.some(e => e.name === 'wall' && e.nx === 1)).toBe(true);
  expect(most).toBeLessThan(EDGE.r);
  run(6);
  expect(far(bat.b)).toBeLessThan(0.2);
});

const HE = {...ENV, guy: true, live: false, perches: [{id: 'perchKey', x: -0.8, y: -1.25, w: 0.8}, {id: 'perchSound', x: 0.24, y: -1.25, w: 0.2}, {id: 'perch', x: 0.8, y: -1.25, w: 0.6}], word: {x: 0, y: 2.1, w: 1}};
/** Прожить столько секунд с такой обстановкой: что делал, какие позы принимал, что сообщал. */
function live(env: object, seconds: number) {
  const bat = make();
  bat.reset(100);
  const seen = {acts: new Set<string>(), poses: new Set<string>(), events: [] as string[], low: 0, high: 0};
  for (let t = 100 + DT; t < 100 + seconds; t += DT) {
    bat.step(t, DT, env);
    seen.acts.add(bat.doing());
    seen.poses.add((bat.b as unknown as {pose: string}).pose);
    seen.events.push(...bat.take().map(e => e.name));
    seen.low = Math.max(seen.low, bat.b.y);
    seen.high = Math.min(seen.high, bat.b.y);
  }
  return {bat, ...seen};
}

test('мальчик: виснет на верхних кнопках, четыре раза дёргает надпись, чешется и возвращается домой', () => {
  const he = live(HE, 900); // висит подолгу (до минуты с лишним), поэтому до надписи доходит не сразу
  expect([...he.acts]).toEqual(expect.arrayContaining(['hang', 'tug'])); // кругами вокруг шара больше не носится: меньше мельтешит
  expect([...he.poses]).toEqual(expect.arrayContaining(['hang', 'tug', 'scratch', 'flex', 'burp', 'relief', 'neck']));
  expect(he.poses.has('flirt')).toBe(false);
  expect(he.events).toEqual(expect.arrayContaining(['perch', 'slip']));
  expect(he.events.filter(e => e === 'tug').length).toBeGreaterThanOrEqual(4);
  expect(he.low).toBeGreaterThan(1.8); // долетел до надписи
  expect(he.high).toBeLessThan(-0.75); // и до кнопки
});

test('девочка: свои повадки, надпись не дёргает; нет кнопок на экране - никто на них не виснет', () => {
  const she = live({...HE, guy: false}, 600);
  expect(she.poses.has('flirt')).toBe(true);
  expect(she.poses.has('scratch')).toBe(false);
  expect(she.acts.has('tug')).toBe(false);
  for (const guy of [true, false]) {
    const alone = live({...HE, guy, perches: [], word: null}, 90);
    expect(alone.acts.has('hang') || alone.acts.has('tug')).toBe(false);
  }
});

test.each([
  [true, DT],
  [false, DT],
  [true, 0.14],
  [false, 0.14],
])('вниз головой (мальчик: %s, кадр %s с) - только на верхних кнопках, на всех трёх по очереди', (guy, frame) => {
  const bat = make();
  bat.reset(0);
  const used = new Set<string>();
  for (let t = frame; t < 300; t += frame) {
    bat.step(t, Math.min(frame, 0.05), {...HE, guy}); // шар тоже ограничивает шаг: тело отстаёт от часов
    bat.take().forEach(e => e.name === 'perch' && used.add((e as unknown as {on: string}).on));
    const pose = (bat.b as unknown as {pose: string}).pose;
    expect(pose).not.toBe('nap');
    if (pose === 'hang') {
      expect(bat.doing()).toBe('hang');
      // уже у кнопки, не посреди шара
      expect(Math.min(...HE.perches.map(p => Math.hypot(bat.b.x - p.x, bat.b.y - p.y)))).toBeLessThan(0.85);
    }
  }
  expect([...used].sort()).toEqual(['perch', 'perchKey', 'perchSound']);
});

test('включают VPN, пока он висит: бросает дурачиться и летит домой', () => {
  const bat = make();
  bat.reset(0);
  let t = 0;
  while (bat.doing() !== 'hang' && t < 60) {
    t += DT;
    bat.step(t, DT, HE);
  }
  for (const until = t + 3; t < until; t += DT) {
    bat.step(t, DT, HE);
  }
  for (const until = t + 5; t < until; t += DT) {
    bat.step(t, DT, {...HE, busy: true});
  }
  expect(bat.doing()).toBe('');
  expect(far(bat.b)).toBeLessThan(0.2);
});

const NET = {...HE, servers: true, port: {x: -0.5, y: -0.45}};
test.each([true, false])('полёт в сервер (мальчик: %s): машет, ныряет точно в точку, пропадает и вылетает из неё же домой', guy => {
  const bat = make();
  bat.reset(0);
  let t = 0;
  const step = (env: object) => {
    t += DT;
    bat.step(t, DT, env);
  };
  while (bat.doing() !== 'warp' && t < 600) {
    step({...NET, guy});
  }
  expect(bat.doing()).toBe('warp');
  const b = bat.b as unknown as {x: number; y: number; zoom: number; pitch: number; flap: number; phase: number; gone: boolean; pose: string; look: number};
  const poses = new Set<string>();
  const events: Event[] = [];
  let hidden = 0;
  let back = 1;
  let grown = 0;
  let was = 0;
  let flat = 0;
  let flap = 0;
  let beats = 0;
  let phase = 0;
  bat.take();
  while (bat.doing() === 'warp') {
    step({...NET, guy});
    poses.add(b.pose);
    events.push(...bat.take());
    if (b.gone) {
      phase = b.phase;
      hidden += DT;
      expect(Math.hypot(b.x + 0.5, b.y + 0.45)).toBeLessThan(0.02);
      expect(bat.press(b.x, b.y, t)).toBe(false); // спрятался - не схватить
    } else if (hidden === 0) {
      back = b.look;
    } else {
      grown = Math.max(grown, b.zoom - (was || b.zoom));
      expect(was || b.zoom).toBeLessThanOrEqual(b.zoom + 0.03);
      expect(was ? 0 : b.zoom).toBeLessThan(0.075);
      was = b.zoom;
      if (b.zoom < 0.7) {
        flat = Math.max(flat, b.pitch);
        flap = Math.max(flap, b.flap);
        beats += b.phase - phase;
        phase = b.phase;
      }
    }
  }
  expect([...poses]).toEqual(expect.arrayContaining(['wave', 'fly', 'cheer']));
  expect(back).toBeLessThan(0.1); // улетал спиной к нам
  expect([3, 5, 7].some(n => Math.abs(hidden - n) < 0.1)).toBe(true); // успели соскучиться
  expect(grown).toBeLessThan(0.05); // появляется издалека и растёт плавно, а не выскакивает
  // летит к нам, а не растёт на месте: головой вперёд и с сильными взмахами
  expect(flat).toBeGreaterThan(1);
  expect(flap).toBeGreaterThan(0.8);
  expect(beats / (2 * Math.PI)).toBeGreaterThan(4);
  expect(events.map(e => e.name).filter(n => n === 'dive' || n === 'emerge')).toEqual(['dive', 'emerge']);
  for (const until = t + 1; t < until; ) {
    step({...NET, guy});
  }
  expect(b.zoom).toBeCloseTo(1, 2);
  expect(far(bat.b)).toBeLessThan(0.2);
});

test('пропадает в сервере случайно на 3, 5 или 7 секунд', () => {
  const lost = [0, 0.6, 0.95].map(chance => {
    jest.spyOn(Math, 'random').mockReturnValue(chance);
    const bat = make() as unknown as Brain & {start: (kind: string, t: number) => void; b: Bat & {gone: boolean}};
    bat.reset(0);
    bat.start('warp', 0);
    let hidden = 0;
    for (let t = DT; t < 20; t += DT) {
      bat.step(t, DT, NET);
      hidden += bat.b.gone ? DT : 0;
    }
    expect(bat.doing()).not.toBe('warp');
    return Math.round(hidden);
  });
  expect(lost).toEqual([3, 5, 7]);
});

test('включают VPN, пока крылан в сервере: сразу вылетает и возвращается', () => {
  const bat = make();
  bat.reset(0);
  let t = 0;
  const b = bat.b as unknown as {gone: boolean};
  while (!b.gone && t < 120) {
    t += DT;
    bat.step(t, DT, {...NET, guy: false});
  }
  t += DT;
  bat.step(t, DT, {...NET, guy: false, busy: true});
  expect(b.gone).toBe(false);
  for (const until = t + 5; t < until; t += DT) {
    bat.step(t, DT, {...NET, guy: false, busy: true});
  }
  expect(far(bat.b)).toBeLessThan(0.2);
});

const FIR = {x: 0.7, y: 1.9, h: 0.85, gifts: true};
test.each([true, false])('полёт к ёлке (мальчик: %s): кладёт подарок слева, зажигает ударом крыла, облетает вокруг, трясёт с макушки снег и возвращается', guy => {
  const bat = make();
  bat.reset(0);
  let t = 0;
  const step = (env: object) => {
    t += DT;
    bat.step(t, DT, env);
  };
  while (bat.doing() !== 'tree' && t < 300) {
    step({...HE, guy, tree: FIR});
  }
  const b = bat.b as unknown as {x: number; y: number; zoom: number; behind: boolean; gift: number};
  const at: Record<string, {x: number; y: number}> = {};
  let behind = 0;
  let small = 1;
  let carried = 0;
  bat.take();
  while (bat.doing() === 'tree') {
    step({...HE, guy, tree: FIR});
    behind += b.behind ? DT : 0;
    small = Math.min(small, b.zoom);
    carried = Math.max(carried, b.gift);
    for (const e of bat.take()) {
      at[e.name] = {x: b.x, y: b.y};
    }
  }
  expect(carried).toBe(1);
  expect(behind).toBeGreaterThan(0.5);
  // живёт сразу за стеклом: у ёлки такой же большой, как всегда
  expect(small).toBeGreaterThan(0.98);
  expect(at.gift.x).toBeLessThan(FIR.x);
  // бросает сверху: лапы с подарком над снегом, но ниже верхушки
  expect(at.gift.y + 0.5).toBeGreaterThan(FIR.y - FIR.h);
  expect(at.gift.y + 0.5).toBeLessThan(FIR.y);
  expect(Object.keys(at).filter(name => ['gift', 'light', 'shake'].includes(name))).toEqual(['gift', 'light', 'shake']);
  expect(at.light.x).toBeLessThan(FIR.x);
  // сидит на макушке, а не рядом с ней
  expect(at.shake.y).toBeLessThan(FIR.y - FIR.h);
  expect(Math.abs(at.shake.x - FIR.x)).toBeLessThan(FIR.h * 0.25);
  for (const until = t + 1.5; t < until; ) {
    step({...HE, guy, tree: FIR});
  }
  expect(b.zoom).toBeCloseTo(1, 2);
  expect(far(bat.b)).toBeLessThan(0.2);
});

test('включают VPN, пока он у ёлки: бросает и возвращается в свой размер; нет ёлки - не летит', () => {
  const bat = make();
  bat.reset(0);
  let t = 0;
  const b = bat.b as unknown as {zoom: number};
  while (bat.doing() !== 'tree' && t < 60) {
    t += DT;
    bat.step(t, DT, {...HE, tree: FIR});
  }
  for (const until = t + 3; t < until; t += DT) {
    bat.step(t, DT, {...HE, tree: FIR});
  }
  expect(far(bat.b)).toBeGreaterThan(0.5);
  for (const until = t + 5; t < until; t += DT) {
    bat.step(t, DT, {...HE, tree: FIR, busy: true});
  }
  expect(b.zoom).toBeCloseTo(1, 2);
  expect(far(bat.b)).toBeLessThan(0.2);
  expect(live(HE, 120).acts.has('tree')).toBe(false);
});

test('садится на кнопку VPN в полный рост, прыгает на ней и возвращается; включают VPN - слетает', () => {
  const env = {...HE, power: {x: 0, y: 1.5}};
  const bat = make();
  bat.reset(0);
  let t = 0;
  const step = (more = {}) => {
    t += DT;
    bat.step(t, DT, {...env, ...more});
  };
  const wait = () => {
    while (bat.doing() !== 'power' && t < 240) {
      step();
    }
    bat.take();
  };
  wait();
  const landed: number[] = [];
  while (bat.doing() === 'power') {
    step();
    if (bat.take().some(e => e.name === 'thump')) {
      landed.push(bat.b.y);
    }
  }
  expect(landed).toHaveLength(4);
  landed.slice(1).forEach(y => expect(Math.abs(y - (1.5 - 0.36))).toBeLessThan(0.06));
  wait();
  for (const until = t + 3; t < until; ) {
    step();
  }
  for (const until = t + 4; t < until; ) {
    step({busy: true});
  }
  expect(far(bat.b)).toBeLessThan(0.25);
});

test('все позы обоих нарисованы', () => {
  const {poses} = new Function(`${puppetJs}; return puppet;`)() as {poses: {he: string[]; she: string[]}};
  // у каждого свой список: поза, нарисованная только у него, для неё не годится
  expect([...live(HE, 240).poses].filter(name => !poses.he.includes(name))).toEqual([]);
  expect([...live({...HE, guy: false}, 240).poses].filter(name => !poses.she.includes(name))).toEqual([]);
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

test('сам по себе vampn молчит: звуки только в ответ на нажатие, заставка без звука', () => {
  const win = {document: {addEventListener: () => undefined}};
  const {names} = new Function('window', 'document', `${soundJs}; return sound;`)(win, win.document) as {names: string[]};
  expect([...names].sort()).toEqual(['bad', 'charge', 'discharge', 'done', 'off', 'on', 'press', 'splat', 'tick', 'toss']);
  // всё, что шар просит сыграть, существует, и других просьб нет
  const asked = [...skyHtml.matchAll(/sound\.play\(([^{};]*)/g)].flatMap(m => [...m[1].matchAll(/'(\w+)'/g)].map(q => q[1]));
  expect([...new Set(asked)].sort()).toEqual(names.filter(n => n !== 'tick' && n !== 'done').sort());
  expect(introHtml).not.toContain('AudioContext');
});

describe('пока VPN выключен, крылан сонный', () => {
  const OFF = {...HE, off: true, servers: true, port: {x: -0.5, y: -0.45}, power: {x: 0, y: 1.3}};
  type Sleeper = Brain & {bed: (t: number, env: object) => boolean; b: Bat & {pose: string}};
  const asleep = (guy: boolean) => {
    const bat = make() as unknown as Sleeper;
    const env = {...OFF, guy};
    bat.reset(0);
    expect(bat.bed(0, env)).toBe(true);
    let t = 0;
    const run = (seconds: number, now: object = env, each?: () => void) => {
      for (const until = t + seconds; t < until; ) {
        t += DT;
        bat.step(t, DT, now);
        each?.();
      }
    };
    return {bat, env, run, now: () => t};
  };

  test.each([true, false])('спит вниз головой под «Другими серверами», закутан в крылья, изредка подсматривает одним глазом и сам не просыпается (мальчик: %s)', guy => {
    const {bat, run} = asleep(guy);
    const start = {x: bat.b.x, y: bat.b.y};
    expect(bat.b.pose).toBe('doze');
    const poses = new Set<string>();
    run(180, undefined, () => poses.add(bat.b.pose));
    expect([...poses].sort()).toEqual(['doze', 'peek']);
    expect(bat.doing()).toBe('sleep');
    expect(Math.hypot(bat.b.x - start.x, bat.b.y - start.y)).toBeLessThan(0.08);
    expect((bat.b as unknown as {grip: {on: string} | null}).grip?.on).toBe('perch'); // держится: приложение рисует пальцы на плашке
  });

  test.each([true, false])('разбудили нажатием: улетает, живёт по кругу и снова засыпает (мальчик: %s)', guy => {
    const {bat, run, now} = asleep(guy);
    run(5);
    expect(bat.press(bat.b.x, bat.b.y, now())).toBe(true);
    bat.release(now() + 0.05);
    const acts: string[] = [];
    run(150, undefined, () => bat.doing() && acts[acts.length - 1] !== bat.doing() && acts.push(bat.doing()));
    expect(acts[0]).not.toBe('sleep');
    expect(acts).toContain('sit');
    expect(acts[acts.length - 1]).toBe('sleep');
    expect(acts).not.toContain('tree');
  });

  test('нажали кнопку: слетает с неё и живёт как обычно', () => {
    const {bat, env, run} = asleep(true);
    run(9);
    expect(bat.doing()).toBe('sleep');
    run(3, {...env, off: false, busy: true});
    expect(bat.doing()).toBe('');
    expect(far(bat.b)).toBeLessThan(0.3);
    const acts = new Set<string>();
    run(90, {...env, off: false, live: true}, () => acts.add(bat.doing()));
    expect(acts.has('sleep') || acts.has('sit')).toBe(false);
    expect(acts.has('hang')).toBe(true);
  });

  test.each([0.5, 4.3, 9, 27])('отправили работать на %s-й секунде: улетает и не показывается, пока не позовут', at => {
    const {bat, env, run} = asleep(true);
    const b = bat.b as unknown as {gone: boolean; zoom: number; pose: string};
    run(at);
    run(16, {...env, work: true});
    expect(b.gone).toBe(true);
    // включают и выключают VPN, проходит время - его всё нет
    run(4, {...env, work: true, off: false, busy: true}, () => expect(b.gone).toBe(true));
    run(120, {...env, work: true, off: false, live: true, port: null}, () => expect(b.gone).toBe(true));
    run(8);
    expect(b.gone).toBe(false);
    expect(b.zoom).toBeCloseTo(1, 1);
    const acts = new Set<string>();
    run(40, undefined, () => acts.add(bat.doing()));
    expect(acts.has('sit')).toBe(true);
  });

  test('позвали, пока он ещё машет: остаётся', () => {
    const {bat, env, run} = asleep(false);
    run(9);
    run(1, {...env, work: true});
    expect(bat.doing()).toBe('warp');
    run(1);
    expect(bat.doing()).not.toBe('warp');
  });

  test('нажали на спящего: просыпается в руке, потом сам летит на кнопку', () => {
    // от пальца он уходит по-разному (выходка, прыжок, круг): на кнопку должен сесть после любого
    for (let n = 0; n < 30; n++) {
      const {bat, env, run, now} = asleep(false);
      run(0.5);
      expect(bat.press(bat.b.x, bat.b.y, now())).toBe(true);
      run(0.1);
      bat.release(now());
      let sat = false;
      run(20, env, () => {
        sat = sat || bat.doing() === 'sit';
      });
      expect(sat).toBe(true);
    }
  });
});
