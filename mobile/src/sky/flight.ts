/**
 * «Мозг» крылана на живом шаре: как он держится в воздухе, машет, уворачивается от курсора, отлетает от нажатия и возвращается.
 * Вставляется в skyHtml.ts после antics.ts. Только расчёт: рисует шар, звуки и искры он же заводит по событиям (events).
 * Координаты - доли радиуса шара от его середины: x вправо, y вниз, z = 1 перед шаром, меньше 0 - за ним.
 * Обратных кавычек и ${} внутри быть не должно.
 */
export const flightJs = String.raw`
var flight = (function () {
var TAU = Math.PI * 2;
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function soft(k) { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); }
function rnd(a, b) { return a + Math.random() * (b - a); }
function ease(rate, dt) { return 1 - Math.exp(-rate * dt); }
function way(s, path) { return {x: antics.glide(path, s, 1), y: antics.glide(path, s, 2), z: antics.glide(path, s, 3)}; }

/* части тела на своих пружинах: имя, жёсткость, трение. Каждая догоняет полёт по-своему, поэтому движение живое */
/* FEET - от середины крылана до края плашки, когда висит вниз головой: свои пальцы уходят за край, а спереди
   на плашке их рисует само приложение (grip в skyHtml, лапки в BatSpot) */
var FEET = .42;
/* края экрана, если шар их ещё не сказал; BODY - сколько от середины крылана до бока, до ушей и до когтей: этим он и бьётся */
var WALLS = {l: -1.28, r: 1.28, t: -1.3, b: 2.4}, BODY = {x: .46, t: .42, b: .47};
/* полёт в точку-сервер (warp): помахал - развернулся - нырнул - сидит внутри - вылетел - дома */
var WARP = {turn: 1.7, go: 2.25, 'in': 3.5, out: 5, flight: 4.2, end: 10.6};
/* на сколько секунд пропадает в точке: чтобы успели соскучиться; 7 - изредка */
var AWAY = [3, 3, 3, 5, 5, 7];
/* он живёт сразу за стеклом экрана: у ёлки и на кнопке VPN такой же большой, как всегда.
   tree: взял подарок - бросил под ёлку - ударил крылом, она загорелась - два широких круга вокруг (справа вылетает за край экрана) - плюхнулся на макушку позади звезды: ёлка гнётся под ним,
   а он колотит крыльями и стряхивает снег (SHAKES) - домой */
var TREE = {off: .5, there: 2.2, gift: 3, hit: 4.4, round: 5, up: 11.6, sit: 12.8, leave: 17.6, end: 19.4}, SHAKES = [13.5, 14.2, 14.9, 16, 16.7];
/* power: сел на кнопку VPN, болтает лапами, подпрыгивает на ней (THUMPS - приземлился), сидит дальше - домой */
var POWER = {off: .3, sit: 1.8, leave: 8.6, end: 10.2}, THUMPS = [1.8, 4.6, 5.3, 6];
/* пока VPN выключен (env.off), он сонный: спит вниз головой на кнопке страны - проснулся (peek, awake) - сидит на кнопке VPN и ждёт нажатия.
   LAZY - чем занят дальше по кругу, около минуты, и снова спать; NAP - сколько спит: при запуске и потом. SIT и HOPS - посадка на кнопку VPN: когда улетает и когда подпрыгивает */
var LAZY = {he: ['sit', 'warp', 'sit', 'tug', 'warp', 'sleep'], she: ['sit', 'warp', 'sit', 'warp', 'sleep']}, NAP = {first: 1e9, next: 1e9, peek: .9, look: 2.3, go: 3, every: 13, eye: 1.4}, SIT = {sit: 1.8, leave: 16}, HOPS = [1.8, 3.4, 4.1, 11];
var LIMBS = [['ear', 74, 7.4], ['earS', 70, 8], ['leg', 34, 4.8]];
/* повороты и наклоны: не догоняют цель рывком, а плавно разгоняются и плавно останавливаются (S - скорость каждого) */
var SMOOTH = ['look', 'yaw', 'roll', 'turn', 'heading', 'climb', 'pitch', 'beat', 'gazeX', 'gazeY', 'headX', 'headY', 'headTilt'];
function make() {
  var hook = Math.floor(Math.random() * 3), b = {}, events = [], ptr = {x: 9, y: 9, vx: 0, vy: 0, at: -9}, mode, act, gag, stiff, mood, bag, nextMood, liveWas, nextFly, dodges, combo, petFor, bout, calmFor, hits, goal = null, goalV, trick = 0, lazy = 0, greet = '';
  function say(name, more) { var e = more || {}; e.name = name; e.x = b.x; e.y = b.y; e.z = b.z; events.push(e); }
  function reset(t) {
    b.x = b.y = b.vx = b.vy = b.vz = b.ax = b.ay = b.az = 0; b.z = 1;
    b.wx = b.wy = b.wxV = b.wyV = b.sideX = b.sideY = b.slam = 0; hits = {x: -9, y: -9};
    b.yaw = b.roll = b.spin = b.spinV = b.sq = b.sqV = b.beat = b.phase = b.flap = b.turn = 0; b.look = 1;
    b.heading = b.climb = b.pitch = 0; b.side = 1; b.pose = 'rest'; mood = null; bag = []; nextMood = t + rnd(3, 4.5); liveWas = null; LIMBS.forEach(function (q) { b[q[0]] = b[q[0] + 'V'] = 0; });
    SMOOTH.forEach(function (n) { b[n + 'S'] = 0; }); b.blinkT = 9;
    b.headX = b.headY = b.headTilt = b.gazeX = b.gazeY = b.pet = b.dizzy = b.scared = b.blink = 0; b.sway = 0; b.zoom = 1; b.pull = b.pullA = b.open = b.suck = 0; b.gone = false; b.fx = antics.calm();
    mode = 'hover'; act = gag = goal = null; lazy = 0; stiff = 60; nextFly = t + 9; dodges = []; combo = {n: 0, at: -9}; petFor = 0; bout = 0; calmFor = 0; events.length = 0;
  }
  reset(0);
  function ride(n, to, w, dt) { var d = b[n] - to, v = b[n + 'S'], j = v + w * d, e = Math.exp(-w * dt); b[n] = to + (d + j * dt) * e; b[n + 'S'] = (v - w * j * dt) * e; }
  function size() { return b.zoom / (1 - (b.z - 1) * .32); }
  /* попали ли в крылана: с запасом, чтобы по игрушке было легко попасть */
  function hit(x, y, wide) { var s = size() * (wide || 1), dx = (x - b.x) / s, dy = (y - b.y) / s; return !b.gone && b.z > -.6 && (dx * dx) / .46 + (dy * dy) / .2 < 1; }
  /* где он висит: под кнопкой страны, a - насколько качнулся */
  function bunk(env, a) { var q = (env.perches || []).filter(function (o) { return o.id === 'perch'; })[0], room = span('x', env); return q && {x: clamp(q.x, room[0] - .1, room[1] + .1) - Math.sin(a) * FEET, y: q.y + Math.cos(a) * FEET * size()}; }
  /* уже спит на своём месте: таким его застают при запуске */
  function bed(t, env) {
    var q = env.off && bunk(env, 0); if (!q) return false;
    b.x = q.x; b.y = q.y; b.z = 1; b.vx = b.vy = b.vz = b.sway = 0; b.pose = 'doze'; gag = null; mode = 'fly'; act = {kind: 'sleep', t0: t, dur: 1e9, d: 1, at: 0, len: NAP.first, near: true, wake: -1, snap: true}; return true;
  }
  function start(kind, t) {
    if (mode !== 'hover' && act && act.kind !== 'orbit') return; /* в покое act - только пауза после прыжка: лететь она не мешает */
    if (mode === 'hold') return;
    var dur = {'in': 3.8, orbit: rnd(7, 8.6), swoop: 3.4, scare: 1.1, hang: rnd(45, 75), tug: 8.2, warp: WARP.end, tree: TREE.end, power: POWER.end, sit: SIT.leave + 1.6, sleep: 1e9}[kind]; if (!dur) return;
    gag = null; mode = 'fly'; act = {kind: kind, t0: t, dur: dur, d: Math.random() < .5 ? 1 : -1, r: rnd(.98, 1.1), lift: rnd(-.4, .4)};
    if (kind === 'in') { b.x = Math.sin(5) * 1.15 * act.d; b.y = -.75; b.z = -1.6; b.vx = b.vy = b.vz = 0; }
    say(kind === 'in' ? 'flyin' : kind === 'scare' ? 'scare' : 'takeoff');
  }
  function point(x, y, t) {
    var dt = t - ptr.at; if (dt > .15) { ptr.vx = ptr.vy = 0; } else if (dt > .001) { var k = ease(38, dt); ptr.vx += ((x - ptr.x) / dt - ptr.vx) * k; ptr.vy += ((y - ptr.y) / dt - ptr.vy) * k; } else return;
    ptr.x = x; ptr.y = y; ptr.at = t;
  }
  function press(x, y, t) {
    if (!hit(x, y, 1.12)) return false;
    if (gag && gag.kind === 'hide') { var s = t - gag.t0, k = antics.duck(s); if (k > 0) { gag.t0 = t - k; say('duck'); return true; } if (s > 1.2 && s < 5.6) return false; }
    combo.n = t - combo.at < 1.5 ? combo.n + 1 : 1; combo.at = t;
    /* цель стоит: удерживаемая точка тела остаётся под пальцем */
    act = {t0: t, gx: b.x - x, gy: b.y - y, px: x, py: y, far: 0}; mode = 'hold'; gag = null; petFor = 0;
    ptr.x = x; ptr.y = y; ptr.vx = ptr.vy = 0; ptr.at = t; b.sqV += 7.5; b.scared = Math.max(b.scared, .35);
    say('press', {n: combo.n}); return true;
  }
  function drag(x, y, t) { point(x, y, t); if (mode === 'hold') act.far = Math.max(act.far, Math.hypot(x - act.px, y - act.py)); return mode === 'hold'; }
  function release(t) {
    if (mode !== 'hold') return;
    var fast = t - ptr.at < .12 ? Math.hypot(ptr.vx, ptr.vy) : 0, held = t - act.t0, dx = act.gx, dy = act.gy, l;
    combo.at = t; b.sqV -= 9;
    /* бросили рукой: летит, куда бросили */
    if (act.far > .16) { l = Math.min(1, 8.5 / (fast || 1)); toss(t, ptr.vx * l, ptr.vy * l, 'throw'); return; }
    /* погладили, подержав: никуда не улетает */
    if (held > .7) { mode = 'hover'; act = null; say('content'); return; }
    /* обычное нажатие: иногда выходка, чаще отлетает от пальца. Подряд - всегда отлетает, чтобы игрушка отвечала сразу */
    if (combo.n === 1 && Math.random() < .42) { gag = {kind: antics.next(), t0: t, d: dx < 0 ? -1 : 1}; mode = 'gag'; act = null; say('gag', {kind: gag.kind}); return; }
    l = Math.hypot(dx, dy); if (l < .07) { var a = rnd(-2.7, -.45); dx = Math.cos(a); dy = Math.sin(a); l = 1; }
    var v = rnd(3, 3.8) + Math.min(6, combo.n) * .13; toss(t, dx / l * v, dy / l * v * .8 - .9, combo.n > 1 ? 'bounce' : Math.random() < .5 ? 'bounce' : Math.random() < .62 ? 'around' : 'far');
  }
  function toss(t, vx, vy, how) {
    goal = null; mode = 'toss'; act = {t0: t, how: how, d: vx < 0 ? -1 : 1, len: how === 'throw' ? .75 + Math.min(.5, Math.hypot(vx, vy) * .06) : .5, bumps: 0}; gag = null;
    b.vx = vx; b.vy = vy; b.spinV = (vx < 0 ? -1 : 1) * (5 + Math.hypot(vx, vy) * 1.7); b.scared = 1; say('toss', {n: combo.n, how: how});
  }
  /* курсор пролетает рядом: крылан пропускает его, как тореадор. Медленный курсор не пугает - можно подвести и погладить */
  function dodge(t) {
    if (mode !== 'hover' && !(mode === 'fly' && act.kind === 'orbit' && b.z > .6)) return;
    if (t - ptr.at > .06 || (act && act.wait > t) || petFor > .2 || b.pet > .3) return;
    var sp = Math.hypot(ptr.vx, ptr.vy), rx = b.x - ptr.x, ry = b.y - ptr.y, dot = rx * ptr.vx + ry * ptr.vy; if (sp < 2.6 || dot <= 0) return;
    var soon = dot / (sp * sp), cross = (ptr.vx * ry - ptr.vy * rx) / sp; if (soon > .3 || Math.abs(cross) > .5) return;
    var side = Math.abs(cross) < .06 ? (Math.random() < .5 ? 1 : -1) : cross < 0 ? -1 : 1, nx = -ptr.vy / sp * side, ny = ptr.vx / sp * side;
    /* места с этой стороны мало - уходит в другую */
    if (Math.abs(b.x + nx * .7) > 1.05 || Math.abs(b.y + ny * .7) > 1) { nx = -nx; ny = -ny; }
    dodges = dodges.filter(function (q) { return t - q < 5; }); dodges.push(t);
    if (dodges.length > 4) { dodges = []; gag = {kind: 'tease', t0: t, d: nx < 0 ? -1 : 1}; mode = 'gag'; act = null; say('gag', {kind: 'tease'}); return; }
    var how = ['slip', 'bow', 'back', 'roll'][Math.floor(Math.random() * 4)];
    act = {t0: t, how: how, d: ptr.vx < 0 ? -1 : 1, x: clamp(b.x + nx * (how === 'back' ? .34 : rnd(.62, .78)), -1, 1), y: clamp(b.y + ny * (how === 'back' ? .3 : rnd(.55, .7)), -.95, .8), z: how === 'back' ? .15 : how === 'bow' ? 1.25 : 1};
    if (how === 'roll') b.spinV += act.d * 13; mode = 'dodge'; b.scared = Math.max(b.scared, .45); say('dodge', {how: how, d: nx < 0 ? -1 : 1});
  }
  /* между какими местами может быть середина крылана, чтобы он касался края экрана, а не вылезал за него */
  function span(c, env) { var w = env.walls || WALLS, k = size(); return c === 'x' ? [Math.min(-.05, w.l + BODY.x * k), Math.max(.05, w.r - BODY.x * k)] : [Math.min(-.05, w.t + BODY.t * k), Math.max(.05, w.b - BODY.b * k)]; }
  /* врезался в край экрана: чем быстрее летел, тем сильнее сплющило. Брошенный прилипает на миг и отскакивает, в руке - остаётся прижат */
  function crash(c, t, env) {
    var lim = span(c, env), side = b[c] > lim[1] ? 1 : b[c] < lim[0] ? -1 : 0, v = b['v' + c] * side; if (!side) return;
    b[c] = lim[side > 0 ? 1 : 0]; if (v <= 0) return;
    var held = mode === 'hold', C = c.toUpperCase(), force = clamp((v - .8) / 7, 0, 1); b['side' + C] = side; b['v' + c] = -v * (held ? .12 : .62);
    if (v < 1.3 || t - hits[c] < .16) return;
    hits[c] = t; b['w' + c + 'V'] += 4 + 12 * force; b.slam = Math.max(b.slam, force); b.scared = 1; if (force > .3) b.dizzy = 1;
    if (!held) { act.bumps++; act.stuck = t + .04 + .16 * force; act.press = {c: c, k: .2 + .35 * force}; b.spinV *= -.7; }
    say('wall', {force: force, nx: c === 'x' ? side : 0, ny: c === 'y' ? side : 0, cx: b.x + (c === 'x' ? side * BODY.x * size() : 0), cy: b.y + (c === 'y' ? side * (side > 0 ? BODY.b : BODY.t) * size() : 0)});
  }
  function home(t) { return {x: (Math.sin(t * .47) * .05 + Math.sin(t * .83) * .025) * b.sway, y: (Math.sin(t * .9) * .03 + bout * -.03 + .012) * b.sway, z: 1 + Math.sin(t * .39) * .1 * b.sway}; }

  /* что он сейчас делает: в деле - поза по делу, на месте - то помашет, то зевнёт, то потанцует, без повторов подряд */
  /* повадки: MOODS - её, HIS - его. После burp ему сразу легчает (relief) */
  var HIS = {flex: 3.9, scratch: 3.8, burp: 1.5, neck: 2.5, proud: 2.6, yawn: 2.4, laugh: 2.2}, LONG = {relief: 1.6, cheer: 2.4};
  var MOODS = {flirt: 2.6, wave: 2.4, laugh: 2.2, proud: 2.6, yawn: 2.4, think: 3.2, cheer: 2, dance: 3.4, shy: 2.8};
  function posing(t, env) {
    var s = act ? t - act.t0 : 0, g = gag ? t - gag.t0 : 0, at = mode;
    if (at === 'hold') return b.pet > .3 ? 'bliss' : act.far > .16 ? 'flail' : 'shock';
    if (at === 'toss') return 'flail'; if (at === 'back') return s < .5 ? 'flail' : 'fly'; if (at === 'dodge') return act.how === 'roll' || act.how === 'back' ? 'shock' : 'ole';
    /* висит вниз головой - закутался в крылья и дремлет, изредка подсматривает одним глазом; будит только нажатие */
    if (at === 'fly' && act.kind === 'hang') return act.near && s < act.dur - 2.1 ? (s < 2.6 ? 'hang' : s % NAP.every > NAP.every - NAP.eye ? 'peek' : 'doze') : 'fly';
    if (at === 'fly' && act.kind === 'sleep') return !act.near || act.wake > NAP.look ? 'fly' : act.wake < 0 ? (s % NAP.every > NAP.every - NAP.eye ? 'peek' : 'doze') : act.wake < NAP.peek ? 'peek' : 'awake';
    if (at === 'fly' && act.kind === 'sit') return s < SIT.sit - .2 || s > SIT.leave ? 'fly' : s > HOPS[1] - .6 && s < HOPS[2] + .2 ? 'cheer' : 'sit';
    if (at === 'fly' && act.kind === 'tug') return s > 1.3 && s < 5.85 ? 'tug' : s >= 5.85 && s < 6.7 ? 'flail' : 'fly';
    if (at === 'fly' && act.kind === 'warp') return s < WARP.turn ? 'wave' : s < WARP.out ? 'fly' : s < WARP.out + WARP.flight ? 'fly' : 'cheer';
    if (at === 'fly' && act.kind === 'power') return s < POWER.sit - .2 || s > POWER.leave ? 'fly' : s > THUMPS[1] - .6 && s < THUMPS[3] + .2 ? 'cheer' : 'sit';
    if (at === 'fly' && act.kind === 'tree') return s < TREE.off + .3 || s > TREE.gift - .5 && s < TREE.gift + .25 ? 'reach' : s > TREE.gift + .6 && s < TREE.hit - .1 ? 'windup' : s >= TREE.hit - .1 && s < TREE.round ? 'smack' : s > SHAKES[0] - .3 && s < SHAKES[2] + .4 || s > SHAKES[3] - .3 && s < SHAKES[4] + .3 ? 'shake' : s > TREE.sit - .3 && s < TREE.leave ? 'laugh' : 'fly';
    if (at === 'fly') return act.kind === 'swoop' ? 'reach' : act.kind === 'scare' ? 'sad' : 'fly';
    if (at === 'gag') return gag.kind === 'bonk' ? (g < .5 ? 'shock' : 'dizzy') : gag.kind === 'spin' ? (g < 1.15 ? 'flail' : 'dizzy') : gag.kind === 'pop' ? 'shock' : gag.kind === 'tease' ? 'tease' : b.fx.peek > .3 ? 'wave' : 'fly';
    if (b.pet > .3) return 'bliss'; if (b.dizzy > .3) return 'dizzy'; if (b.scared > .45) return 'shock';
    /* VPN включился - радуется */
    if (liveWas === false && env.live) mood = {name: 'cheer', end: t + 2.4}; liveWas = !!env.live;
    if (mood && t > mood.end) { if (mood.name === 'burp') mood = {name: 'relief', end: t + LONG.relief}; else { mood = null; nextMood = t + rnd(2.4, 5); } }
    if (greet) { mood = {name: greet, end: t + 2.6}; greet = ''; nextFly = Math.max(nextFly, mood.end + 1.5); }
    var OWN = env.guy ? HIS : MOODS; if (bag.own !== OWN) { bag = []; bag.own = OWN; }
    if (!mood && t > nextMood && !env.lens && !env.busy && !env.off && b.sway >= 1) {
      if (!bag.length) { bag = Object.keys(OWN); bag.own = OWN; for (var i = bag.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), q = bag[i]; bag[i] = bag[j]; bag[j] = q; } }
      var name = bag.pop(); mood = {name: name, end: t + OWN[name]}; nextFly = Math.max(nextFly, mood.end + 1.5);
    }
    return mood ? mood.name : 'rest';
  }

  /* один кадр. env: busy - идёт работа, lens - шар притушен, live - VPN включён, tiltX/tiltY - наклон телефона */
  function step(t, dt, env) {
    if (!(dt > 0)) return;
    b.sway = Math.min(1, b.sway + dt * .6);
    var p = home(t), want = 30, s = act ? t - act.t0 : 0, k, a, e, u, d, i, spinHome = true, push = {x: 0, y: 0}, stuck = false, glue = 0, port = env.port; b.fx = antics.calm(); b.grip = null; b.gone = false; b.pull = b.open = b.suck = 0; b.behind = false; b.gift = b.load = 0;
    /* приложение открыли без заставки: он ещё только вылетает из-за шара - значит, застали спящим */
    if (env.off && mode === 'fly' && act.kind === 'in' && s < 1.2) bed(t, env);
    if (env.live) lazy = 0;
    /* env.work - человек отправил его работать на серверы: улетает в точку и не показывается, пока не позовут (shift). Из руки не вырывается */
    b.away = false;
    if (act && act.shift) { act.away = 0; if (!env.work && s < WARP.go) { mode = 'hover'; act = null; stiff = 24; nextFly = t + 3; } }
    else if (env.work && mode !== 'hold' && mode !== 'toss') {
      if (!(mode === 'fly' && act.kind === 'warp')) { var late = b.pose === 'hang' || act && act.kind === 'sleep' && act.near ? .9 : 0; gag = null; mode = 'fly'; act = {kind: 'warp', t0: t + late, late: late, dur: WARP.end, d: Math.random() < .5 ? 1 : -1, shift: true, away: 0, from: {x: b.x, y: b.y}}; say('takeoff'); }
      else if (s < WARP.out) { act.shift = true; act.away = 0; }
    }
    dodge(t); s = act ? t - act.t0 : 0;
    if (mode === 'fly') {
      k = s / act.dur; d = act.d; want = 84;
      if (k >= 1) { if (act.kind === 'orbit') say('home'); mode = 'hover'; act = null; nextFly = t + (env.off ? rnd(1, 2) : rnd(9, 17)); }
      else if (act.kind === 'orbit') { u = clamp((k - .09) / .91, 0, 1); e = Math.sin(Math.PI * u); var crouch = Math.sin(Math.PI * clamp(k / .15, 0, 1)); a = soft(u) * TAU;
        p = {x: p.x * (1 - e) + (Math.sin(a) * act.r - crouch * .07) * d, y: p.y + Math.sin(a) * act.lift + crouch * .08 - e * .2 - Math.sin(a * 2) * .07, z: Math.cos(a) * (1 + e * .15) + crouch * .07}; }
      /* hang: подлетел под одну из верхних кнопок (ключ, громкость, страна - по очереди), зацепился лапами и качается вниз головой; больше нигде он так не висит. tug: внизу дёргает надпись, пока не сорвётся */
      else if (act.kind === 'hang' || act.kind === 'tug') {
        if (act.kind === 'hang' && !act.on && env.perches && env.perches.length) act.on = env.perches[hook++ % env.perches.length].id;
        var spot = act.kind === 'hang' ? (env.perches || []).filter(function (q) { return q.id === act.on; })[0] : env.word, room = span('x', env), tx, ty;
        if (!spot || env.busy) { mode = 'hover'; act = null; stiff = 24; nextFly = t + rnd(5, 8); }
        else if (act.kind === 'hang') {
          e = soft(s / 1.5) * (1 - soft((s - act.dur + 1.5) / 1.5)); a = Math.sin((s - 1.6) * 1.3) * .10 * soft((s - 1.5) / 1.2) * soft((act.dur - 1.3 - s) / .9);
          tx = clamp(spot.x, room[0] - .1, room[1] + .1) - Math.sin(a) * FEET; ty = spot.y + Math.cos(a) * FEET * size(); b.fx.spin = a;
          p = {x: p.x * (1 - e) + tx * e, y: p.y * (1 - e) + ty * e, z: 1}; want = 170;
          /* переворачивается только у самой кнопки, сколько бы он до неё ни летел: на медленном телефоне тело отстаёт от часов */
          act.near = Math.hypot(b.x - tx, b.y - ty) < .3; if (s > 1.35 && act.near && !act.got) { act.got = true; say('perch', {on: act.on}); }
          /* grip - за что и где держится (x лапок), пока висит на месте: по нему приложение рисует пальцы на плашке */
          if (act.got && e > .97) b.grip = {on: act.on, x: tx + Math.sin(a) * FEET};
        } else {
          e = soft(s / 1.4) * (1 - soft((s - 6.7) / 1.5)); u = (s - 1.7) / 1; i = Math.floor(u); k = u - i; a = s > 1.7 && i < 4 ? soft(k / .3) * (1 - soft((k - .55) / .35)) : 0;
          tx = Math.min(spot.x + spot.w / 2 + .40, room[1]) + a * .10; ty = spot.y; b.fx.spin = a * .26;
          if (i >= 0 && i < 4 && k > .12 && act.pull !== i) { act.pull = i; say('tug', {n: i + 1, last: i === 3}); }
          /* сорвался: кувырок назад и звёздочки */
          if (s > 5.75) { u = clamp((s - 5.75) / .8, 0, 1); b.fx.spin = TAU * (1 - Math.pow(1 - u, 2)); tx += Math.sin(Math.PI * u) * .12; ty -= Math.sin(Math.PI * u) * .22; if (!act.slip) { act.slip = true; b.dizzy = 1; b.scared = .8; say('slip'); } }
          p = {x: p.x * (1 - e) + tx * e, y: p.y * (1 - e) + ty * e, z: 1}; want = 190;
        }
      }
      /* warp: закручивается в точку-сервер на шаре, пропадает в ней и вылетает из неё же прямо на нас */
      else if (act.kind === 'warp') {
        /* включают VPN: до нырка - бросает затею, из точки - вылетает сразу */
        if (!act.shift && (env.busy && s < WARP.go || !port && s > WARP.turn)) { mode = 'hover'; act = null; stiff = 24; nextFly = t + rnd(5, 8); }
        else {
          if (env.busy && s < WARP.out && !act.shift) { act.t0 = t - WARP.out; s = WARP.out; }
          /* отправили прямо с места: сперва машет там, где был, потом выходит на середину */
          if (act.from) { e = soft((s + act.late * .3) / 1.3); p.x = act.from.x * (1 - e) + p.x * e; p.y = act.from.y * (1 - e) + p.y * e; }
          if (act.shift && !port && s >= WARP.go) { act.t0 += dt; s = t - act.t0; port = {x: b.x, y: b.y}; }
          b.open = soft((s - .3) / 1.2) * (1 - soft((s - WARP.out - .6) / 1.6));
          if (s < WARP.go) { e = soft((s - WARP.turn) / .5); if (port) p = {x: p.x - port.x * .12 * e, y: p.y - port.y * .12 * e, z: p.z + .3 * e}; }
          else if (s < WARP['in']) {
            u = (s - WARP.go) / (WARP['in'] - WARP.go); e = Math.pow(u, 1.7); a = d * TAU * .8 * u * u;
            var dx = (p.x - port.x * 1.12) * (1 - e), dy = (p.y - port.y * 1.12) * (1 - e); want = 240; glue = soft(u * 1.15);
            p = {x: port.x + dx * Math.cos(a) - dy * Math.sin(a), y: port.y + dx * Math.sin(a) + dy * Math.cos(a), z: 1.3 - e * .8};
            b.zoom = Math.max(.03, 1 - Math.pow(u, 1.35) * .97); b.fx.power = 1; b.suck = e; b.pull = soft((u - .45) / .5); b.pullA = Math.atan2(port.y - b.y, port.x - b.x);
          } else if (s < WARP.out) {
            if (!act.dove) { act.dove = true; act.away = act.shift ? 0 : AWAY[Math.floor(Math.random() * AWAY.length)] - (WARP.out - WARP['in']); b.x = port.x; b.y = port.y; say('dive'); }
            /* вспышка отгорела - время полёта стоит, пока он внутри */
            if (s > WARP.out - .2 && (act.away > 0 || act.shift && (env.work || !env.port))) { b.away = act.shift && env.work; act.away -= dt; act.t0 += dt; s = t - act.t0; }
            u = s - WARP['in']; b.gone = true; b.zoom = .03; glue = 1; p = {x: port.x, y: port.y, z: .5}; /* сверхновая: точки сначала разлетаются, потом их стягивает обратно */ b.suck = -.9 * soft(u / .08) * (1 - soft((u - .12) / .3)) + soft((u - .4) / .45) * (1 - soft((u - .95) / .25));
          } else {
            if (!act.out) { act.out = true; b.x = port.x; b.y = port.y; b.vx = b.vy = b.vz = 0; b.heading = b.headingS = 0; say('emerge'); }
            /* летит к нам издалека по-настоящему: far - во сколько раз он дальше обычного места, размер - из дали, как в жизни. Лежит головой вперёд, гребёт крыльями,
               идёт змейкой и кренится в повороты; у места встаёт на дыбы и тормозит крыльями */
            i = s - WARP.out; u = clamp(i / WARP.flight, 0, 1); var far = 1 + 14 * Math.pow(1 - u, 2.1), snake = TAU * 1.35 * u, wide = .5 * Math.sin(Math.PI * Math.pow(u, .8)) * d; e = soft((u - .05) / .9); want = 230; glue = 1 - soft(i / .7);
            p = {x: port.x * (1 - e) + p.x * e + Math.sin(snake) * wide, y: port.y * (1 - e) + p.y * e + Math.sin(snake * .5) * .2 * Math.sin(Math.PI * u), z: .5 * (1 - e) + p.z * e};
            b.zoom = 1 / far * (1 - .05 * Math.cos(b.phase) * (1 - u)); b.fx.power = 1 - soft((u - .9) / .1) * .6; b.fx.spin = Math.cos(snake) * wide * 1.1; b.suck = -.22 * Math.sin(Math.PI * clamp(i / 1.6, 0, 1));
            act.lean = 1.2 * (1 - soft((u - .83) / .1)) - .42 * soft((u - .86) / .07) * (1 - soft((u - .95) / .05));
          }
        }
      }
      /* tree: у самой ёлки все размеры - в её высотах от подножия: q[0] - вбок, q[1] - вверх */
      else if (act.kind === 'tree') {
        var T = env.tree;
        if (!T || env.busy) { mode = 'hover'; act = null; stiff = 24; nextFly = t + rnd(5, 8); }
        else {
          e = soft((s - TREE.off) / (TREE.there - TREE.off)) * (1 - soft((s - TREE.leave) / (TREE.end - TREE.leave))); want = 130;
          /* места в долях шара. a - где он на круге: слева - перед ёлкой - справа - за ней; переходит за неё и обратно только там, где её не касается */
          var far2 = .98, lim2 = T.x - far2, top2 = T.y - T.h, sat = soft((s - TREE.sit + .3) / .4) * (1 - soft((s - TREE.leave) / .4)); a = Math.PI + TAU * 2 * soft((s - TREE.round) / (TREE.up - TREE.round));
          var tx2 = antics.glide([[0, T.x - T.h * .42], [TREE.gift, T.x - T.h * .42], [TREE.hit - .45, lim2 - .05], [TREE.hit, T.x - .64], [TREE.round, lim2], [TREE.up, lim2], [TREE.sit, T.x + T.h * .13], [TREE.end, T.x + T.h * .13]], s, 1) + (Math.cos(a) + 1) * far2,
            ty2 = antics.glide([[0, T.y - 1.25], [TREE.there, T.y - 1.12], [TREE.gift, T.y - 1.06], [TREE.hit - .45, top2 - .06], [TREE.hit, top2 + .06], [TREE.round, top2 + .04], [TREE.up, top2 - .72], [TREE.sit, top2 - .36], [TREE.end, top2 - .36]], s, 1) + Math.sin(a) * .1;
          /* сидит: ёлка гнётся и пружинит под ним, он - вместе с ней */
          k = SHAKES.some(function (q) { return Math.abs(s - q) < .42; }) ? 1 : 0; act.wild = (act.wild || 0) + (k - (act.wild || 0)) * ease(9, dt); u = Math.sin(t * 15) * act.wild; b.load = sat * (.8 + .3 * u);
          tx2 += (T.lean || 0) * T.h * sat; ty2 += T.h * .10 * b.load * sat; glue = sat * .9;
          p = {x: p.x * (1 - e) + tx2 * e, y: p.y * (1 - e) + ty2 * e, z: 1}; b.fx.spin = (T.lean || 0) * 1.4 * sat; b.fx.power = .3 * e * (1 - sat); b.behind = -Math.sin(a) < -.05 || sat > .02;
          if (T.gifts && s < TREE.gift) b.gift = soft((s - .2) / .5);
          if (T.gifts && s >= TREE.gift && !act.gave) { act.gave = true; say('gift'); }
          if (s > TREE.hit && !act.hit) { act.hit = true; say('light'); }
          i = act.shook || 0; if (s > SHAKES[i]) { act.shook = ++i; say('shake', {n: i, of: SHAKES.length}); }
        }
      }
      /* sleep: спит вниз головой, просыпается и летит на кнопку VPN */
      else if (act.kind === 'sleep') {
        a = Math.sin((s - 1.6) * 1.25) * .06 * soft((s - 1.6) / 1.5); var q3 = env.off && bunk(env, a);
        if (!q3) { mode = 'hover'; act = null; stiff = 24; nextFly = t + rnd(3, 5); }
        else {
          e = act.snap ? 1 : soft(s / 1.7); p = {x: p.x * (1 - e) + q3.x * e, y: p.y * (1 - e) + q3.y * e, z: 1}; want = 170; b.fx.spin = a;
          act.near = Math.hypot(b.x - q3.x, b.y - q3.y) < .3; if (act.near && act.at === undefined && s > 1.3) { act.at = s; say('perch', {on: 'perch'}); }
          if (act.at !== undefined && e > .97 && act.wake < NAP.look) b.grip = {on: 'perch', x: q3.x + Math.sin(a) * FEET};
          act.wake = act.at === undefined ? -1 : s - act.at - (act.len || NAP.next);
          if (act.wake > NAP.go) { act = null; start('sit', t); act.from = {x: b.x, y: b.y}; lazy = 1; }
        }
      }
      /* power: сидит на верхнем краю кнопки; прыгнул - кнопка под ним просела */
      else if (act.kind === 'power' || act.kind === 'sit') {
        /* sit - то же, но сонно и дольше: ждёт, пока нажмут */
        var K = env.power, idle3 = act.kind === 'sit', leave = idle3 ? SIT.leave : POWER.leave, hops = idle3 ? HOPS : THUMPS, from = act.from && s < 5 ? act.from : p; if (!K || env.busy || idle3 && !env.off) { mode = 'hover'; act = null; stiff = 24; nextFly = t + rnd(5, 8); }
        else {
          e = soft((s - POWER.off) / (POWER.sit - POWER.off)) * (1 - soft((s - leave) / 1.6)); want = 150; u = 0;
          for (i = 1; i < hops.length; i++) { k = (s - hops[i] + .52) / .52; if (k > 0 && k < 1) u = 4 * k * (1 - k); }
          sat = soft((s - POWER.sit + .25) / .25) * (1 - soft((s - leave) / .35)); glue = sat * .9; b.fx.power = .3 * e * (1 - sat);
          p = {x: from.x * (1 - e) + K.x * e, y: from.y * (1 - e) + (K.y - .36 - u * .2 - Math.sin(Math.PI * soft((s - POWER.off) / (POWER.sit - POWER.off))) * .16) * e, z: 1};
          i = act.hops || 0; if (s > hops[i]) { act.hops = i + 1; b.sqV += 6; say('thump'); }
        }
      }
      else if (act.kind === 'in') { a = 1 - soft(k); p = {x: p.x + Math.sin(a * 5) * a * 1.15 * d, y: p.y - a * .75, z: 1 - a * 2.6}; }
      else if (act.kind === 'swoop') { e = Math.pow(Math.sin(Math.PI * k), 2); p = {x: p.x + Math.sin(k * TAU) * .16 * d, y: p.y + e * .12, z: 1 + e * 1.75}; }
      else { e = Math.sin(Math.PI * k); b.scared = 1; p = {x: p.x + Math.sin(k * 26) * .06 * (1 - k), y: p.y - e * .16, z: 1 - e * .3}; }
    } else if (mode === 'gag') {
      s = t - gag.t0; want = 170; spinHome = true;
      if (s >= antics.DUR[gag.kind]) { gag = null; mode = 'hover'; nextFly = t + rnd(9, 17); }
      else { b.fx = antics.step(gag.kind, Math.max(0, s), gag.d); p = {x: p.x + b.fx.x, y: p.y + b.fx.y, z: p.z + b.fx.z - 1}; if (gag.kind === 'hide' && s > .55 && !gag.gone) { gag.gone = true; say('dash'); } }
    } else if (mode === 'hold') {
      /* летит за пальцем до самых краёв экрана; тянут дальше края - вдавливается в него */
      p = {x: ptr.x + act.gx, y: ptr.y + act.gy + .02, z: 1.12}; want = 330;
      ['x', 'y'].forEach(function (c) { var q = span(c, env), over = p[c] > q[1] ? p[c] - q[1] : p[c] < q[0] ? p[c] - q[0] : 0; if (!over) return;
        push[c] = Math.min(.34, Math.abs(over) * .8); p[c] = q[over > 0 ? 1 : 0] + clamp(over, -.35, .35); });
      if (s > .7 && act.far < .16) b.pet += (1 - b.pet) * ease(3, dt);
    } else if (mode === 'dodge') {
      p = {x: act.x, y: act.y, z: act.z}; want = 150;
      var gap = Math.hypot(ptr.x - b.x, ptr.y - b.y), idle = t - ptr.at > .12;
      if (act.how === 'bow') b.fx.spin = act.d * .42 * soft(s / .2);
      if (s > .34 && (idle || gap > .75 || s > 1.3)) { mode = 'hover'; act = {t0: t, wait: t + .22}; stiff = 24; nextFly = Math.max(nextFly, t + 5); say('back'); }
    } else if (mode === 'back') {
      p = way(s, act.path); want = 60;
      if (act.how === 'far' && !act.star && s > .95) { act.star = true; say('twinkle'); }
      if (s >= act.path[act.path.length - 1][0]) { mode = 'hover'; act = null; stiff = 34; nextFly = t + rnd(9, 17); say('home'); }
    }
    /* гладят: курсор медленно ходит по нему */
    var over = t - ptr.at < 1.2 && hit(ptr.x, ptr.y, .95), slow = Math.hypot(ptr.vx, ptr.vy);
    if (mode === 'hover' && over && t - ptr.at < .25 && slow > .04 && slow < 2.4) petFor += dt; else petFor = Math.max(0, petFor - dt * .8);
    if (mode !== 'hold') b.pet += ((petFor > .45 && mode === 'hover' ? 1 : 0) - b.pet) * ease(petFor > .45 ? 3.5 : 1.8, dt); petFor = Math.min(petFor, 1.4);
    if (mode === 'hover') { if (over) { p.x += clamp(ptr.x - b.x, -.3, .3) * .22; p.y += clamp(ptr.y - b.y, -.3, .3) * .18; nextFly = Math.max(nextFly, t + 3); } if (env.off) {
        /* сонный: между делами почти не ждёт и лишнего не затевает */
        nextFly = Math.min(nextFly, t + 5); if (t > nextFly) { var day = LAZY[env.guy ? 'he' : 'she'], does = day[lazy++ % day.length]; if (does === 'warp' ? env.servers : does === 'tug' ? env.word : true) start(does, t); }
      } else if (t > nextFly && !env.lens) { var can = (env.guy ? ['hang', 'power', 'tree', 'hang', 'warp', 'power', 'tug'] : ['hang', 'power', 'tree', 'hang', 'warp', 'power']).filter(function (q) { return q === 'tree' ? env.tree : q === 'power' ? env.power : q === 'hang' ? env.perches && env.perches.length : q === 'warp' ? env.servers : q === 'tug' ? env.word : true; }); start(env.busy ? 'orbit' : can[trick++ % can.length], t); } }

    var ox = b.vx, oy = b.vy, oz = b.vz;
    if (mode === 'toss') {
      /* кувыркается по инерции: воздух тормозит, вниз тянет. От нажатия отскакивает о край шара, брошенный рукой - о края экрана */
      stuck = act.stuck > t; if (stuck) { push[act.press.c] = act.press.k; act.t0 += dt; }
      else { b.vx *= Math.exp(-dt * 1.5); b.vy = b.vy * Math.exp(-dt * 1.5) + 2.6 * dt; b.x += b.vx * dt; b.y += b.vy * dt; if (act.how === 'throw') { crash('x', t, env); crash('y', t, env); } } b.z += (1 - b.z) * ease(4, dt);
      var rim = Math.hypot(b.x, b.y), nx = b.x / (rim || 1), ny = b.y / (rim || 1), out = b.vx * nx + b.vy * ny;
      if (rim > .9 && out > 0 && act.how === 'bounce') { b.vx -= 1.72 * out * nx; b.vy -= 1.72 * out * ny; b.x = nx * .9; b.y = ny * .9; b.spinV *= -.7; b.sqV += 3 + out * 2; act.bumps++; say('bump', {force: out}); }
      spinHome = false;
      if (s > act.len) {
        b.dizzy = Math.abs(b.spinV) > 9 || act.bumps ? 1 : 0; d = act.d;
        if (act.how === 'around') { act = {t0: t, how: 'around', path: [[0, b.x, b.y, b.z], [.65, 1.05 * d, b.y * .4 - .15, .05], [1.6, 0, -.12, -1], [2.55, -1.04 * d, -.18, 0], [4, 0, 0, 1]]}; mode = 'back'; }
        else if (act.how === 'far') { act = {t0: t, how: 'far', path: [[0, b.x, b.y, b.z], [.95, .86 * d, -.92, -2.8], [1.5, .88 * d, -.95, -3], [3.8, 0, 0, 1]]}; mode = 'back'; }
        else { mode = 'hover'; act = {t0: t, wait: t + .5}; nextFly = Math.max(nextFly, t + 6); }
        stiff = 14;
      }
    } else {
      /* цель тоже смягчена: новая затея не дёргает с места. В руке, в увороте и на пути в точку отвечает сразу */
      if (mode === 'hold' || mode === 'dodge' || glue || !goal) { goal = {x: p.x, y: p.y, z: p.z}; goalV = {x: 0, y: 0, z: 0}; }
      else { ['x', 'y', 'z'].forEach(function (c) { var o = goal[c] - p[c], j = goalV[c] + 15 * o, q = Math.exp(-15 * dt); goal[c] = p[c] + (o + j * dt) * q; goalV[c] = (goalV[c] - 15 * j * dt) * q; }); p = goal; }
      /* пружина ведёт к цели, жёсткость меняется плавно: ни рывков, ни остановок по линейке */
      stiff += (want - stiff) * ease(want > stiff ? (mode === 'hover' ? 1.4 : mode === 'hold' || mode === 'dodge' || glue ? 26 : 9) : 6, dt);
      var damp = Math.sqrt(stiff) * 1.9, n = Math.max(1, Math.ceil(dt / .01)), h = dt / n;
      for (i = 0; i < n; i++) ['x', 'y', 'z'].forEach(function (c) { b['v' + c] += ((p[c] - b[c]) * stiff - b['v' + c] * damp) * h; b[c] += b['v' + c] * h; if (mode === 'hold' && c !== 'z') crash(c, t, env); });
      if (glue) ['x', 'y', 'z'].forEach(function (c) { b[c] += (p[c] - b[c]) * glue; if (b.gone) b['v' + c] = 0; });
    }
    var warp = mode === 'fly' && act && act.kind === 'warp' ? t - act.t0 : -1; if (warp < WARP.go) b.zoom += (1 - b.zoom) * ease(9, dt);
    k = ease(14, dt); b.ax += ((b.vx - ox) / dt - b.ax) * k; b.ay += ((b.vy - oy) / dt - b.ay) * k; b.az += ((b.vz - oz) / dt - b.az) * k;

    /* ---- тело ---- */
    if (spinHome) { var near = Math.round(b.spin / TAU) * TAU; b.spinV += ((near - b.spin) * 27 - b.spinV * 9) * Math.min(dt, .03); } else b.spinV *= Math.exp(-dt * .9);
    if (!stuck) b.spin += b.spinV * dt; if (Math.abs(b.spin) > 60 * TAU) b.spin %= TAU;
    var sub = Math.max(1, Math.ceil(dt / .008)), g = dt / sub, press0 = mode === 'hold' ? .3 : 0;
    for (i = 0; i < sub; i++) { b.sqV += ((press0 - b.sq) * 430 - b.sqV * 12) * g; b.sq += b.sqV * g; } b.sq = clamp(b.sq, -.42, .6);
    /* сплющен о край: wx - о боковой, wy - о пол или потолок; отлипнув, дрожит, как желе */
    ['x', 'y'].forEach(function (c) { var n = 'w' + c; for (var j = 0; j < sub; j++) { b[n + 'V'] += ((push[c] - b[n]) * 420 - b[n + 'V'] * 12) * g; b[n] = clamp(b[n] + b[n + 'V'] * g, -.2, .5); } }); b.slam *= Math.exp(-dt * 1.4);
    var speed = Math.hypot(b.vx, b.vy, b.vz), away = b.vz < -.35 && b.z < 1.05 && mode !== 'gag' || gag && gag.kind === 'hide' && b.vz < -.35; if (warp > WARP.turn) away = warp < WARP.out;
    ride('look', away ? 0 : 1, 11, dt);
    ride('yaw', clamp(b.vx * .5, -.95, .95) + env.tiltX * .4, 9, dt);
    ride('roll', clamp(b.vx * .2 + b.ax * .02, -.6, .6) + env.tiltX * .08, 8.5, dt);
    ride('turn', clamp(b.ax * .07, -1, 1), 9, dt);
    /* куда повёрнут: летит вбок - почти в профиль, улетает - спиной к нам, через тот же бок, каким начал */
    if (!away && Math.abs(b.vx) > .3) b.side = b.vx < 0 ? -1 : 1;
    ride('heading', away ? b.side * 2.85 : clamp(b.vx * 1.25, -1.1, 1.1) + env.tiltX * .25, away ? 9 : 7, dt);
    ride('climb', clamp(-b.vy * 1.1, -1, 1), 9, dt);
    /* чем быстрее летит, тем сильнее ложится вперёд; вниз - ныряет головой */
    b.pose = posing(t, env); ride('pitch', clamp(Math.abs(b.vx) * .75 + Math.max(0, b.vy) * .55 - Math.max(0, -b.vy) * .25 + (away ? .55 : 0), -.35, 1.15) * (mode === 'toss' || mode === 'gag' ? .4 : 1), 8, dt); if (warp >= WARP.out && warp < WARP.out + WARP.flight) b.pitch += (act.lean - b.pitch) * ease(16, dt);
    var wild = mode === 'toss' ? 1 : mode === 'hold' && act.far > .16 ? .5 : 0, twitch = Math.pow(Math.max(0, Math.sin(t * .83)), 40) * Math.sin(t * 17) * .15 * b.sway, aims = {
      ear: clamp(-b.vx * .16 - b.ax * .012, -.45, .45) + wild * Math.sin(t * 10) * .18,
      earS: clamp(-b.vy * .24, -.22, .5) + Math.cos(b.phase - .8) * b.flap * .09 + b.scared * .22 + b.pet * .16 + twitch,
      leg: clamp(b.vx * .3 + b.ax * .015, -.7, .7) + Math.sin(t * 1.9) * .05 * b.sway + wild * Math.sin(t * 8.5) * .45};
    LIMBS.forEach(function (q) { var n = q[0], c = Math.max(1, Math.ceil(dt / .012)), z = dt / c; for (var j = 0; j < c; j++) { b[n + 'V'] += ((aims[n] - b[n]) * q[1] - b[n + 'V'] * q[2]) * z; b[n] = clamp(b[n] + b[n + 'V'] * z, -1.3, 1.3); } });

    /* ---- крылья ----
       Сила взмаха - из того, что нужно телу: разгон, подъём и торможение требуют работы, на снижении и по инерции он планирует. */
    var need = clamp(Math.hypot(b.ax, b.ay * .6, b.az * .7) * .085 + Math.max(0, -b.ay) * .05 + Math.max(0, -b.vy) * .22 + speed * .07 - Math.max(0, b.vy) * .18, 0, 1);
    if (mode === 'toss') need = .75; if (mode === 'hold') need = b.pet > .3 ? 0 : act.far > .16 ? .75 : .3; if (env.busy) need = Math.max(need, .42); need = Math.max(need, b.fx.power * .9, b.scared * .5); need *= 1 - b.pet * .85;
    ride('beat', need, need > b.beat ? 9 : 3.6, dt); b.beat = clamp(b.beat, 0, 1);
    /* в покое - несколько ленивых взмахов, потом парит на расправленных крыльях */
    calmFor += dt; a = calmFor % 6.4; bout += (.12 + .88 * (soft(a / 1.2) - soft((a - 3.2) / 1.6)) - bout) * ease(3, dt);
    var idle2 = (.075 + .15 * bout) * b.sway * (1 - b.pet * .6);
    b.flap = Math.min(1, idle2 + b.beat * .9);
    /* он тяжелее: машет реже и шире */
    var before = b.phase, rate = (4.3 + 2 * bout + b.beat * 15) * (env.guy ? .8 : 1);
    /* вниз крыло бьёт быстрее, чем поднимается */
    b.phase += dt * rate * (1 - .28 * Math.cos(b.phase) * Math.min(1, b.flap * 2));
    if (Math.floor((b.phase - Math.PI / 2) / TAU) > Math.floor((before - Math.PI / 2) / TAU) && !b.gone) say('flap', {force: b.flap});

    /* ---- голова ---- держится ровнее тела и смотрит за курсором; глаза успевают раньше головы */
    var see = t - ptr.at < 2.6 && Math.hypot(ptr.x - b.x, ptr.y - b.y) < 3, gx = see ? clamp((ptr.x - b.x) * 1.5, -1, 1) : Math.sin(t * .31) * Math.sin(t * .13) * .9, gy = see ? clamp((ptr.y - b.y + .1) * 1.5, -1, 1) : Math.sin(t * .23 + 2) * .4;
    /* перед отлётом косится на свою точку */
    if (port && warp > 1.05 && warp < WARP.go) { gx = clamp(port.x * 1.8, -1, 1); gy = clamp(port.y * 1.8, -1, 1); }
    gx *= b.sway; gy *= b.sway; ride('gazeX', gx, 17, dt); ride('gazeY', gy, 17, dt);
    ride('headX', b.gazeX * 1.5 - b.vx * .5, 7.5, dt); ride('headY', b.gazeY * 1.1, 7.5, dt);
    ride('headTilt', clamp(b.gazeX * .1 - b.roll * .55 + b.pet * Math.sin(t * 1.9) * .16, -.45, .45), 7, dt);
    b.scared *= Math.exp(-dt * 1.5); b.dizzy *= mode === 'toss' ? 1 : Math.exp(-dt * .75); if (b.dizzy < .25) b.dizzy *= Math.exp(-dt * 6);
    /* веки: закрылись мягко, открылись ещё мягче */
    b.blinkT += dt; if (b.blinkT > .6 && Math.random() < dt * .24) b.blinkT = 0; b.blink = soft(b.blinkT / .09) * (1 - soft((b.blinkT - .12) / .2));
    var x = b.fx; x.dizzy = Math.max(x.dizzy, mode === 'back' && b.look < .5 ? 0 : clamp(b.dizzy * 1.6, 0, 1)); x.eye = Math.max(x.eye, clamp(mode === 'toss' ? .8 : mode === 'hold' && b.pet < .3 ? .55 : (b.scared - .3) * .9, 0, 1)); if (mode === 'toss') x.dizzy = 0; x.tongue = Math.max(x.tongue, clamp(b.slam * 2 - .4, 0, 1));
    x.happy = b.pet; x.mouth = clamp(mode === 'toss' ? 1 : mode === 'hold' ? .5 : b.scared - .5, 0, 1) * (1 - b.pet); x.sx *= 1 + b.sq * .85; x.sy *= 1 - b.sq; x.hat += clamp(-b.sq * 26 + b.ay * .35, 0, 26);
    if (b.pet > .6 && Math.random() < dt * 1.6) say('heart');
  }

  /* тело ходит навстречу крыльям: крылья вниз - его подбрасывает */
  function bob() { return -Math.cos(b.phase) * b.flap * 8.5; }
  return {b: b, body: BODY, feet: FEET, reset: reset, bed: bed, start: start, point: point, press: press, drag: drag, release: release, step: step, bob: bob, size: size, hit: hit,
    take: function () { var e = events; events = []; return e; }, mode: function () { return mode; },
    /* его или её только что выбрали: показывается */
    greet: function (name) { greet = name; }, doing: function () { return act && act.kind || ''; }, gag: function () { return gag; }, combo: function () { return combo.n; }};
}
return {make: make, moods: ['wave', 'laugh', 'proud', 'yawn', 'think', 'cheer', 'dance', 'shy']};
})();
`;
