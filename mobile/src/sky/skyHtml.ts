import {anticsJs} from './antics';
import batArt from './batArt';
import {treeJs} from './tree';
import {festiveJs} from './festive';
import {flightJs} from './flight';
import {glassJs, glassShader} from './glass';
import {globeJs} from './globe';
import {puppetJs} from './puppet';
import {soundJs} from './sound';
import {sparksJs} from './sparks';
import treeArt from './treeArt';

/**
 * Страница с живым шаром и крыланом: Земля с серверами (globe.ts), сигналы между ними, наклон телефона, полёт.
 * Рисуется на canvas внутри WebView под экраном; управляет ею SkyHost через window.vampnSky(...).
 * К сети не обращается. Внутри нет обратных кавычек и ${}, кроме вставок: globe (шар), festive (наряд), tree (ёлка), puppet (сам крылан), antics (выходки), flight (полёт), sparks (искры), sound (звук): весь скрипт лежит в String.raw.
 */
export const skyHtml = String.raw`<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<style>html,body{margin:0;height:100%;overflow:hidden;background:#08080b}canvas{display:block;width:100%;height:100%}</style></head>
<body><canvas id="sky"></canvas><script id="glass" type="x-shader">${glassShader}</script><script>var BAT_ART = ${JSON.stringify(batArt)};var TREE_ART = ${JSON.stringify(treeArt)};${festiveJs}${treeJs}${puppetJs}${anticsJs}${flightJs}${globeJs}${glassJs}${sparksJs}${soundJs}
(function () {
var cv = document.getElementById('sky'), cx = cv.getContext('2d');
var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
var PAL = {
  dark: {bg: '#08080b', bat: '#08080b', low: [48, 49, 58], mid: [132, 134, 148], top: [246, 240, 230], line: '176,178,194', sig: '255,206,190', hot: '232,48,82', glow: '118,122,142', dust: '206,206,218', thread: '116,117,132', snow: '250,250,252', bone: '70,70,82', safe: '242,182,92', idle: '235,62,82', lamp: '126,166,255', cool: '190,214,255', calm: '226,228,242'},
  light: {bg: '#f1f1f4', bat: '#17171c', low: [196, 197, 208], mid: [116, 118, 132], top: [38, 38, 48], line: '92,94,110', sig: '150,20,50', hot: '208,40,72', glow: '132,136,156', dust: '110,112,128', thread: '136,138,152', snow: '146,148,168', bone: '74,74,88', safe: '176,112,28', idle: '192,31,64', lamp: '58,98,204', cool: '40,84,190', calm: '70,72,92'}
};
/* цвета VPN: idle - выключен (красный), lamp - включён (синий), cool - огоньки при включённом */
var pal = PAL.dark, touch = null, glassy = null;
function spark() { return live > .5 ? pal.cool : pal.sig; }
function rnd(a, b) { return a + Math.random() * (b - a); }
function soft(k) { return k * k * (3 - 2 * k); }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function pick(a) { return a[Math.floor(Math.random() * a.length)]; }


/* серверы на шаре: в один из них крылан и улетает */
var hubs = globe.nodes, ANDROID = /Android/.test(navigator.userAgent);

/* состояние, которым управляет приложение */
var S = {goal: .26, rest: false, busy: false, flow: 0, live: false, idle: false, lens: false, corner: false, paused: false, floor: 0, duo: false, work: false, bat: 'he', perchKey: null, perchSound: null, perch: null, word: null, x: .5, y: 0, h: 0, nodes: []};
/* пока сверху заставка, крылан ждёт в одной позе (sway 0): её последний кадр совпадает с этим */
/* clock - свои часы страницы: пока она спит или телефон запнулся, они стоят, поэтому крылан продолжает с того же места, а не перескакивает. stir - заставка уходит, пора просыпаться; begun - крылан уже прилетел */
var clock = 0, stir = false, begun = false, sharp = ANDROID ? (puppet.weak ? 1.5 : 2) : 2.5, late = 0, stall = 0, warmAt = 0;
var phase = 0, flash = 0, hurt = 0, dim = 1, reg = null, last = 0, waves = [], sigs = [], nextSig = 1.5;
var tilt = {x: 0, y: 0, vx: 0, vy: 0, gx: 0, gy: 0, at: -9e9}, zero = null, spin = 0, spinV = 0, dragging = false;
/* fl - мозг крылана (flight.ts), bat - где он и что с ним; flare - огоньки ёлки вспыхивают от нажатия; asked - когда человек нажал кнопку VPN */
puppet.be(S.bat);
var fl = flight.make(), bat = fl.b, flare = 0, asked = -99, nodeSig = [];
/* включение VPN: rush - шар раскручен, live - защитный круг, charges - заряд по нити, rings - круги от шара */
/* port - точка-сервер, в которую крылан сейчас летит; glow и suck - насколько она ярче соседних и как закручивает вокруг себя соседние точки; tail - светящийся след */
var port = -1, P = null, glow = 0, suck = 0, tail = [], nova = -99, NOVA = 1.25;
var rush = 0, live = 0, idle = 0, charges = [], rings = [], CHARGE = .6;

function now() { return clock; }
function aim(x, y) { tilt.gx = clamp(x, -1, 1); tilt.gy = clamp(y, -1, 1); tilt.at = performance.now(); }
/* наклон телефона слушаем, только пока небо рисуется: свёрнутое приложение датчик не держит */
function lean(e) {
  if (e.gamma === null || e.beta === null) return;
  if (!zero) zero = {b: e.beta, g: e.gamma};
  zero.b += (e.beta - zero.b) * .004; zero.g += (e.gamma - zero.g) * .004;
  aim((e.gamma - zero.g) / 24, (e.beta - zero.b) / 24);
}
var leaning = false, poked = 0, drawnAt = 0;
function listen(on) { if (on === leaning) return; leaning = on; if (on) addEventListener('deviceorientation', lean); else removeEventListener('deviceorientation', lean); }
listen(true);
function wave(p, a) { if (calm) return; waves = waves.slice(-2); waves.push({p: p, a: a, t0: now()}); }
/* место на экране - в долях радиуса шара */
function local(px, py) { var G = place(innerWidth, innerHeight); return [(px - G.X) / G.R, (py - G.Y) / G.R]; }
/* что случилось с крыланом - то и видно; слышно только то, что сделал сам человек */
function react(e) {
  var pan = clamp(e.x * .7, -.8, .8), x = e.x, y = e.y, n = e.n || 1, a = Math.atan2(bat.vy, bat.vx);
  if (e.name === 'flap') { if (e.force > .62) { sparks.gust(x, y + .2, .22); if (festive.on) sparks.burst('glint', x, y + .1, 1, .3); } return; }
  if (e.name === 'gag') { flare = 1; if (e.kind === 'bonk') { sparks.ring(x, y, .5, '255,215,102'); sparks.burst('star', x, y, 9, 1.5); } else if (e.kind === 'tease') { sparks.streak(x, y, -2, 0); } else if (e.kind === 'pop') sparks.burst('glint', x, y - .1, 12, 1.5); else if (e.kind === 'spin') sparks.burst('flake', x, y, 14, 1.7); return; }
  if (e.name === 'press') { sound.play('press', {pan: pan}); flare = Math.max(flare, .6); return; }
  if (e.name === 'toss') {
    sound.play('toss', {n: n, pan: pan}); flare = 1; flash = Math.max(flash, .16 + Math.min(.3, n * .03)); sparks.gust(x, y, .9); if (e.how !== 'throw') sparks.ring(x, y, .42 + Math.min(.4, n * .04), n > 4 ? '255,205,96' : pal.sig);
    sparks.burst('star', x, y, 5 + Math.min(7, n), 1.2 + n * .05); sparks.burst(festive.on ? 'flake' : 'glint', x, y, 7, 1.1); if (n > 2) sparks.burst('gay', x, y, Math.min(14, n + 2), 1.5);
    wave([clamp(x, -.7, .7), clamp(y, -.7, .7), .3], .9); spinV += clamp(bat.vx * .35, -1.6, 1.6);
    if (n % 10 === 0) { flash = 1; [-.6, 0, .6].forEach(function (q) { sparks.burst('gay', q, -.45 - Math.random() * .3, 20, 1.9); sparks.burst('star', q, -.5, 8, 1.6); }); sparks.ring(0, 0, 1.1, '255,205,96'); sparks.ring(0, 0, 1.3, pal.sig, .12); }
    else if (n % 5 === 0) { sparks.ring(x, y, .9, '255,205,96', .06); sparks.burst('gay', x, y, 14, 2); }
    return;
  }
  if (e.name === 'bump') { wave([x * .9, y * .9, .3], 1.2); sparks.burst('glint', x * 1.08, y * 1.08, 9, .9); sparks.ring(x, y, .26, pal.safe); return; }
  /* врезался в край экрана: искры из места удара (без кругов: у края они смотрятся чужими), весь шар вздрагивает в ту же сторону */
  if (e.name === 'wall') {
    var f = e.force, ex = e.cx, ey = e.cy; sound.play('splat', {force: f, pan: pan}); flare = 1; flash = Math.max(flash, .1 + f * .35);
    sparks.burst('star', ex - e.nx * .06, ey - e.ny * .06, 3 + Math.round(f * 9), 1 + f * 1.3); sparks.burst(festive.on ? 'flake' : 'glint', ex, ey, 5 + Math.round(f * 9), .9 + f); if (f > .6) sparks.burst('gay', ex, ey, 12, 2);
    sparks.gust(ex, ey, .5 + f); wave([clamp(ex, -.9, .9), clamp(ey, -.9, .9), .3], .5 + f); tilt.vx += e.nx * (1.5 + f * 5); tilt.vy += e.ny * (1.5 + f * 5); return;
  }
  /* ухватился за верхнюю кнопку, дёргает надпись: сами они в приложении, пусть и качнутся там */
  if (e.name === 'perch') { tell('bat:' + e.on); sparks.gust(x, y, .3); return; }
  if (e.name === 'thump') { tell('bat:thump'); glass.kick(-9); sparks.gust(x, y + .3, .3); if (festive.on) sparks.burst('flake', x, y + .4, 6, .6); return; }
  if (e.name === 'tug') { tell(e.last ? 'bat:snap' : 'bat:tug'); sparks.gust(x - .3, y, .3); return; }
  /* у ёлки: положил подарок, ударил крылом - загорелась, сидит на макушке и трясёт - снег сыплется сверху вниз. Без звука: это он сам */
  if (e.name === 'gift' || e.name === 'light' || e.name === 'shake') {
    var G = place(innerWidth, innerHeight), T = treeAt(innerWidth); if (!T) return;
    if (e.name === 'gift') { tree.gift(G.X + x * G.R - T.x, G.Y + (y + .5) * G.R - T.y, now()); return; }
    var hit = e.name === 'light', tx = (T.x - (hit ? T.h * .24 : 0) - G.X) / G.R, ty = (T.y - T.h * (hit ? .4 : .93) - G.Y) / G.R;
    if (hit) { tree.light(now()); tree.nudge(.8); tree.shed(0, -1); sparks.burst('glint', tx, ty, 14, .7); sparks.burst('star', tx, ty, 5, .5); return; }
    tree.nudge(e.n % 2 ? .9 : -.9); tree.shed(e.n / e.of); sparks.burst('flake', tx, ty, 5, .5); return;
  }
  if (e.name === 'slip') { sparks.burst('star', x, y - .2, 7, 1.1); return; }
  /* нырнул в точку-сервер: вспышка, искры и рябь по самим точкам; вылетает тихо, издалека. Без кругов и без звука: это он сам */
  if (e.name === 'dive') { nova = now(); flash = Math.max(flash, .45); wave([x, y, Math.sqrt(Math.max(0, 1 - x * x - y * y))], 1.7); sparks.burst('star', x, y, 10, 1); sparks.burst('glint', x, y, 16, 1.4); return; }
  if (e.name === 'emerge') { sparks.burst('glint', x, y, 8, .5); return; }
  if (e.name === 'dodge') { sparks.streak(x, y, e.d * 1.6, 0); sparks.gust(x, y, .4); return; }
  if (e.name === 'dash') { sparks.streak(x, y, Math.cos(a) * 2.6, Math.sin(a) * 2.6); return; }
  if (e.name === 'twinkle') { sparks.burst('star', x, y, 5, .5); sparks.ring(x, y, .16, '255,246,236'); }
  if (e.name === 'heart') sparks.burst('heart', x + (Math.random() - .5) * .3, y - .2, 1, .4);
  if (e.name === 'home' && festive.on) sparks.burst('glint', x, y - .2, 6, .6);
}
/* ёлка стоит только там, где есть кнопка VPN с надписью под ней, - на главном экране */
/* висит только на двух плашках: «Мой телефон» слева и «Другие серверы» справа (решение владельца 29.12.2026) */
var PERCHES = ['perchKey', 'perch'];
function button() { var n = null; if (S.word) S.nodes.forEach(function (q) { if (q.r && !q.tone) n = q; }); return n; }
function treeAt(w) { var n = festive.on ? button() : null; return tree.spot(n, w, innerHeight - S.floor); }
var bedAt = null;
/* что вокруг крылана, в долях шара */
function around() {
  /* стены для крылана - края экрана, пол - верх нижнего меню */
  var G = place(innerWidth, innerHeight), walls = {l: -G.X / G.R, r: (innerWidth - G.X) / G.R, t: -G.Y / G.R, b: (innerHeight - S.floor - G.Y) / G.R};
  /* за что можно ухватиться (perches - низ верхних кнопок: ключ, громкость, страна) и что подёргать (word - надпись под кнопкой VPN) */
  function spot(o, low) { return o && o.w ? {x: (o.x + o.w / 2 - G.X) / G.R, y: (o.y + (low ? o.h : o.h / 2) - G.Y) / G.R, w: o.w / G.R} : null; }
  var K = button(), T = S.lens || S.duo ? null : treeAt(innerWidth);
  var o = {tree: T && {x: (T.x - G.X) / G.R, y: (T.y - G.Y) / G.R, h: T.h / G.R, lean: tree.lean(), gifts: tree.count() < tree.full}, power: K && !S.lens && !S.duo && {x: (K.x - G.X) / G.R, y: (K.y - G.Y) / G.R}, servers: true, work: S.work, port: P && {x: P[0], y: P[1]}, guy: S.bat === 'he', perches: PERCHES.map(function (id) { var q = spot(S[id], true); if (q) q.id = id; return q; }).filter(Boolean), word: spot(S.word), walls: walls, busy: S.busy, live: S.live, lens: S.lens || S.duo, tiltX: tilt.x, tiltY: tilt.y};
  /* VPN выключен, и он на главном экране: сонный */
  o.off = !!(o.power && !S.live && !S.busy && o.perches.some(function (q) { return q.id === 'perch'; })); return o;
}
function pilot(t, dt) {
  var env = around(); if (!S.rest) bedAt = null;
  /* шар в углу: крылана нет, а вернётся он сразу на своё место */
  if (nook && !S.rest) { port = -1; P = null; glow = suck = 0; tail = []; nova = -99; fl.reset(t); fl.bed(t, env); fl.take(); sparks.step(dt); flare *= Math.exp(-dt * 1.5); return; }
  if (S.rest) { port = -1; P = null; glow = suck = 0; tail = []; nova = -99; fl.reset(t); sparks.clear(); flare = 0; spin = -t * .12; spinV = 0; tilt.x = tilt.y = tilt.vx = tilt.vy = 0;
    /* под заставкой он уже спит на своём месте: заставка узнаёт где и приводит своего крылана ровно туда */
    var G0 = place(innerWidth, innerHeight), at = fl.bed(t, env) ? Math.round(G0.X + bat.x * G0.R) + ' ' + Math.round(G0.Y + bat.y * G0.R) : ''; if (at !== bedAt) { bedAt = at; tell('sky:bed ' + at); } return; }
  /* долгий кадр считается мелкими шагами: движение то же, что и на быстром телефоне */
  for (var left = dt, tt = t - dt, h; left > 1e-5; left -= h) { h = Math.min(left, .034); tt += h; fl.step(tt, h, env); } fl.take().forEach(react);
  glow += (bat.open - glow) * (1 - Math.exp(-dt * 9)); if (bat.gone) glow *= Math.exp(-dt * 14); suck += (bat.suck - suck) * (1 - Math.exp(-dt * 26));
  /* пока он летит в точку, шар придерживает вращение: точка остаётся на виду */
  if (port >= 0) spin -= .12 * dt * (bat.gone ? 1 : clamp(glow * 1.5, 0, 1));
  tail = tail.filter(function (q) { return t - q.t < .6; }); if (bat.look < .5 && bat.zoom < .97 && fl.doing() === 'warp') { if (!bat.gone) { tail.push({x: bat.x, y: bat.y, z: bat.zoom, t: t}); if (Math.random() < dt * 34) sparks.burst('glint', bat.x, bat.y, 1, .25); } }
  sparks.step(dt); flare *= Math.exp(-dt * 1.5);
}
/* выбрать точку-сервер: спереди, в стороне от крылана, не у самого края и не внизу, где нить к кнопке */
function choose(turn) {
  var best = 0, top = -99; hubs.forEach(function (h, i) { var q = turn(h), m = Math.hypot(q[0], q[1]), v = (m > .6 && m < .8 ? 2 : -Math.abs(m - .7) * 4) - (q[1] > .3 ? 3 : 0) - (q[2] < .4 ? 6 : 0) + Math.random(); if (v > top) { top = v; best = i; } });
  return best;
}
/* точка закручивает соседние точки вокруг себя, как воронка; на вылете - расталкивает */
function bend(x, y) {
  if (!P || Math.abs(suck) < .01) return [x, y, 0];
  var dx = x - P[0], dy = y - P[1], m = Math.hypot(dx, dy); if (m > .62) return [x, y, 0];
  var f = Math.pow(1 - m / .62, 1.6) * suck, a = f * 2.4, k = 1 - f * .5, c = Math.cos(a), s = Math.sin(a); return [P[0] + (dx * c - dy * s) * k, P[1] + (dx * s + dy * c) * k, Math.abs(f)];
}
/* сама точка-сервер: пока крылан летит к ней - чуть ярче соседних, белым. Поглотила его - сверхновая: звезда вспыхивает и схлопывается в точку */
function drawPort(X, Y, R, t) {
  if (!P) return;
  var x = X + P[0] * R, y = Y + P[1] * R, hot = pal === PAL.light ? pal.top : '255,255,255', k = (t - nova) / NOVA, r, g, i, a, l;
  if (glow > .02) {
    r = R * .1; g = cx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, 'rgba(' + hot + ',' + glow * .5 + ')'); g.addColorStop(1, 'rgba(' + hot + ',0)'); cx.fillStyle = g; cx.beginPath(); cx.arc(x, y, r, 0, 7); cx.fill();
    cx.fillStyle = 'rgba(' + hot + ',' + glow * .9 + ')'; cx.beginPath(); cx.arc(x, y, R * .017, 0, 7); cx.fill();
  }
  if (!(k >= 0 && k < 1)) return;
  /* рывком раскрылась, чуть подержалась и всё быстрее сжимается; в конце - последний белый укол */
  var open = Math.min(1, k / .1), shut = clamp((k - .26) / .58, 0, 1), big = (1 - Math.pow(1 - open, 3)) * (1 - shut * shut * shut) * (1 + .06 * Math.sin(k * 60) * (1 - shut)), pin = Math.exp(-Math.pow((k - .88) / .05, 2));
  r = R * .62 * big;
  if (r > .5) {
    g = cx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, 'rgba(255,252,240,1)'); g.addColorStop(.14, 'rgba(255,236,190,.95)'); g.addColorStop(.3, 'rgba(' + pal.safe + ',.42)'); g.addColorStop(.6, 'rgba(' + pal.safe + ',.12)'); g.addColorStop(.82, 'rgba(' + pal.safe + ',.03)'); g.addColorStop(1, 'rgba(' + pal.safe + ',0)'); cx.fillStyle = g; cx.beginPath(); cx.arc(x, y, r, 0, 7); cx.fill();
    [[pal.safe, 1.2, .1], ['255,250,235', .75, .07]].forEach(function (q) { cx.fillStyle = 'rgb(' + q[0] + ')'; cx.beginPath();
      for (i = 0; i < 16; i++) { a = i * Math.PI / 8 + .2 + shut * shut * 1.6; l = r * q[1] * (i % 2 ? q[2] : i % 4 ? .45 : 1); cx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); } cx.closePath(); cx.fill(); });
  }
  if (pin > .03) { r = R * .13; g = cx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, 'rgba(' + hot + ',' + pin + ')'); g.addColorStop(1, 'rgba(' + hot + ',0)'); cx.fillStyle = g; cx.beginPath(); cx.arc(x, y, r, 0, 7); cx.fill(); }
}
function drawTail(X, Y, R, t) {
  if (tail.length < 2) return; cx.save(); cx.lineCap = 'round';
  [[pal.safe, .17, .5], ['255,246,225', .06, .85]].forEach(function (q) { for (var i = 1; i < tail.length; i++) { var a = tail[i - 1], b = tail[i], k = 1 - (t - b.t) / .6; if (k <= 0) continue; cx.strokeStyle = 'rgba(' + q[0] + ',' + q[2] * k * k + ')'; cx.lineWidth = Math.max(.6, R * q[1] * k * (.12 + b.z)); cx.beginPath(); cx.moveTo(X + a.x * R, Y + a.y * R); cx.lineTo(X + b.x * R, Y + b.y * R); cx.stroke(); } });
  cx.restore();
}
/* again - та же фигурка ещё раз, без нового расчёта */
function drawBat(X, Y, R, d, t, again) {
  if (!puppet.warm() || nook > .98) return;
  if (calm ? S.work : bat.gone) return;
  var fx = bat.fx, sc = fl.size(), s = R / 158 * sc, up = fl.bob();
  /* loose - вдали от шара наклон телефона его не сдвигает: у края он стоит ровно на краю. Сплющенный остаётся прижат к стене боком */
  /* о стену плющит только стена: своё сжатие (pinch) на это время уходит, иначе вышел бы блин */
  var loose = clamp(1.7 - Math.hypot(bat.x, bat.y) * 1.7, 0, 1), wx = bat.wx, wy = bat.wy, px = bat.x + bat.sideX * fl.body.x * sc * wx, py = bat.y + bat.sideY * (bat.sideY > 0 ? fl.body.b : fl.body.t) * sc * wy, pinch = 1 - clamp(Math.max(wx, wy) * 3, 0, 1), sx = 1 + (Math.min(fx.sx, 1.4) - 1) * pinch, sy = 1 + (Math.max(fx.sy, .46) - 1) * pinch;
  cx.save(); cx.globalAlpha *= 1 - nook; cx.translate(X + px * R + tilt.x * 13 * sc * loose, Y + py * R + (tilt.y * 10 * sc + up * s) * loose); if (bat.pull > .01) { cx.rotate(bat.pullA); cx.scale(1 + bat.pull * 1.1, 1 - bat.pull * .5); cx.rotate(-bat.pullA); } cx.scale((1 - wx) * (1 + Math.max(0, wy) * .55), (1 - wy) * (1 + Math.max(0, wx) * .55)); cx.rotate(bat.roll * .5 + bat.spin + fx.spin); cx.scale(s * sx, s * sy * (1 - .2 * clamp(Math.abs(bat.vz) * .5, 0, 1)));
  if (again) puppet.again(cx); else puppet.draw(cx, {
    t: t, alive: calm ? 0 : bat.sway, pose: bat.pose, turn: bat.heading, pitch: bat.pitch, climb: bat.climb, flap: bat.flap, phase: bat.phase, ear: bat.ear, earS: bat.earS, leg: bat.leg, splay: Math.max(bat.slam, Math.abs(wx), Math.abs(wy)), tilt: bat.headTilt,
    gx: bat.gazeX, gy: clamp(bat.gazeY + tilt.y * .3, -1, 1), shut: bat.blink, happy: fx.happy, big: fx.eye, sad: clamp(hurt * 1.4, 0, 1), dizzy: fx.dizzy, tongue: fx.tongue,
    coat: festive.on, swing: Math.sin(t * 1.3) * .1 * bat.sway - bat.vx * .5 - bat.roll, lift: fx.hat, gift: bat.gift, wrap: tree.count()
  });

  cx.translate(0, -8); antics.stars(cx, fx, t);
  cx.restore();
}
/* свет побежал по дуге: только по той, что видна целиком, и не рядом с уже идущим */
function spawn(t, H) {
  var free = []; globe.links.forEach(function (l, i) { if (H[l.a][2] > .25 && H[l.b][2] > .25 && sigs.every(function (q) { return q.l !== i; })) free.push(i); });
  if (free.length) sigs.push({l: pick(free), back: Math.random() < .5, t0: t, life: rnd(2, 3.2), a: rnd(.7, 1)});
}
/* экран выбора: девочка сверху, мальчик снизу, каждого крутят пальцем. turn - поворот, v - скорость, hold - палец на нём, mood - что делает */
var duo = 0, pair = {she: {turn: 0, v: 0, at: -9, sel: 0, mood: 'wave', end: 0, n: 0, y: 0}, he: {turn: 0, v: 0, at: -9, sel: 0, mood: 'flex', end: 0, n: 0, y: 0}};
var DO = {she: ['wave', 'rest', 'flirt', 'rest', 'laugh', 'rest'], he: ['flex', 'rest', 'wave', 'rest', 'proud', 'rest']};
function drawDuo(w, t, dt) {
  var top = reg ? reg.y : 0, hh = reg ? reg.h : innerHeight * .7, r = Math.min(hh * .5 / .98, w * .56), s = r / 158, G = place(w, innerHeight);
  cx.save(); cx.globalAlpha = duo; cx.fillStyle = 'rgba(' + pal.thread + ',.55)'; cx.fillRect(w * .12, top + hh / 2 - .5, w * .76, 1);
  ['she', 'he'].forEach(function (who, i) {
    var q = pair[who], near, on = S.bat === who; q.y = top + hh * (i ? .77 : .27); q.sel += ((on ? 1 : 0) - q.sel) * (calm ? 1 : 1 - Math.exp(-dt * 7));
    /* отпустили - докручивается по инерции, потом сам поворачивается лицом */
    if (!q.held) { q.turn += q.v * dt; q.v *= Math.exp(-dt * 1.7); if (t - q.at > 1.5 || calm) { near = Math.round(q.turn / (Math.PI * 2)) * Math.PI * 2; q.v += ((near - q.turn) * 12 - q.v * 5) * dt; if (calm) q.turn = q.turn; } }
    if (t > q.end) { q.n++; q.mood = DO[who][q.n % 6]; q.end = t + (q.mood === 'rest' ? rnd(2, 3.4) : 2.6); }
    var x = w / 2, k = s * (.9 + q.sel * .1) * (.85 + duo * .15), g = cx.createRadialGradient(x, q.y, 0, x, q.y, r * .8), ink = i ? '150,165,190' : '150,96,235';
    g.addColorStop(0, 'rgba(' + ink + ',' + (.08 + q.sel * .3) + ')'); g.addColorStop(1, 'rgba(' + ink + ',0)'); cx.fillStyle = g; cx.fillRect(0, i ? top + hh / 2 : top - 60, w, hh / 2 + 60);
    cx.save(); cx.globalAlpha = duo * (.72 + q.sel * .28); cx.translate(x, q.y + (calm ? 0 : Math.sin(t * 1.5 + i * 2) * 4)); cx.scale(k, k); puppet.be(who);
    puppet.draw(cx, {t: t, alive: calm ? 0 : 1, pose: calm ? 'rest' : q.mood, turn: q.turn, pitch: 0, climb: 0, flap: calm ? 0 : .13, phase: t * 5 + i, ear: clamp(-q.v * .05, -.4, .4), earS: 0, leg: clamp(q.v * .06, -.6, .6), splay: 0, tilt: 0,
      gx: Math.sin(t * .7 + i) * .4, gy: 0, shut: soft(clamp((Math.sin(t * 1.1 + i * 2) - .985) / .011, 0, 1)), happy: 0, big: 0, sad: 0, dizzy: clamp((Math.abs(q.v) - 9) / 6, 0, 1), tongue: 0, coat: festive.on, swing: clamp(-q.v * .12, -1.2, 1.2), lift: 0});
    cx.restore();
  });
  cx.restore(); puppet.be(S.bat);
}
/* nook - шар уменьшается и уезжает в правый верхний угол (вкладка «Ключи»), 0…1; крылана там нет */
var nook = 0;
var dust = []; for (i = 0; i < 34; i++) dust.push({x: Math.random(), y: Math.random(), z: rnd(.25, 1.6), o: rnd(0, 6.28)});
function place(w, h) {
  var top = reg ? reg.y : 0, hh = reg ? reg.h : h * .56;
  var G = {R: Math.max(20, Math.min(w * .35, hh * .36)), X: w / 2, Y: top + hh * .53}, r = 38; if (!nook) return G;
  return {R: G.R + (r - G.R) * nook, X: G.X + (w - 30 - r - G.X) * nook, Y: G.Y + (top + hh - 12 - r - G.Y) * nook};
}
/* нить от шара к кнопке: мягкая дуга, по ней изредка проходит свет */
function bezier(n, G) {
  var side = clamp((n.x - G.X) / G.R, -1, 1), a = Math.PI / 2 - side * .42;
  var x0 = G.X + Math.cos(a) * G.R * 1.01, y0 = G.Y + Math.sin(a) * G.R * 1.01, m = (n.y - y0) * .5;
  return [x0, y0, x0, y0 + m, n.x, n.y - m, n.x, n.y];
}
function at(b, k) { var v = 1 - k; return [v * v * v * b[0] + 3 * v * v * k * b[2] + 3 * v * k * k * b[4] + k * k * k * b[6], v * v * v * b[1] + 3 * v * v * k * b[3] + 3 * v * k * k * b[5] + k * k * k * b[7]]; }
function ring(x, y, r, ink, a, wide) { if (!(r > 0) || !(a > 0)) return; cx.strokeStyle = 'rgba(' + ink + ',' + Math.min(1, a) + ')'; cx.lineWidth = wide; cx.beginPath(); cx.arc(x, y, r, 0, 7); cx.stroke(); }
/* заряд: комета по нити и круг у кнопки, из которой он вышел или в которую вернулся */
function drawCharge(b, n, t) {
  charges.forEach(function (q) {
    if (q.to && q.to !== n.tag) return;
    var age = t - q.t0, k = age / CHARGE, a = (q.dir > 0 ? age : age - CHARGE) / .7;
    if (n.r && !n.power && a > 0 && a < 1) ring(n.x, n.y + n.r, n.r * (q.dir > 0 ? 1 + a * .55 : 1.55 - a * .55), spark(), q.dir > 0 ? .8 * (1 - a) : 2.4 * a * (1 - a), 1.6);
    if (k < 0 || k > 1) return;
    var pos = q.dir > 0 ? 1 - soft(k) : soft(k), env = Math.min(1, Math.sin(Math.PI * k) * 2.4), head = at(b, pos), r = 17;
    for (var j = 0; j < 20; j++) { var kk = pos + q.dir * j * .024; if (kk < 0 || kk > 1) continue; var p = at(b, kk);
      cx.fillStyle = 'rgba(' + spark() + ',' + env * (1 - j / 20) + ')'; cx.beginPath(); cx.arc(p[0], p[1], .7 + 2.4 * (1 - j / 20), 0, 7); cx.fill(); }
    var g = cx.createRadialGradient(head[0], head[1], 0, head[0], head[1], r); g.addColorStop(0, 'rgba(' + spark() + ',' + env * .75 + ')'); g.addColorStop(1, 'rgba(' + pal.glow + ',0)');
    cx.fillStyle = g; cx.beginPath(); cx.arc(head[0], head[1], r, 0, 7); cx.fill();
  });
}
/* ключ отключён: нить оборвана, верхний конец покачивается, от нижнего остался хвостик */
function drawCut(b, n, t, show) {
  var sway = calm ? 0 : Math.sin(t * 1.3 + n.x) * 3.5, e = at(b, .42), m = at(b, .2);
  cx.strokeStyle = 'rgba(' + pal.thread + ',' + .8 * show + ')'; cx.lineWidth = 1;
  cx.beginPath(); cx.moveTo(b[0], b[1]); cx.quadraticCurveTo(m[0], m[1], e[0] + sway, e[1]); cx.stroke();
  cx.beginPath(); cx.moveTo(n.x, n.y); cx.quadraticCurveTo(n.x, n.y - 9, n.x + 5 + sway * .4, n.y - 13); cx.stroke();
}
function drawNodes(G, t, dt) {
  cx.lineCap = 'round';
  S.nodes.forEach(function (n, i) {
    if (n.y - (G.Y + G.R) < 6) return;
    var q = nodeSig[i] = nodeSig[i] || {show: 0, k: 1, wait: t + rnd(.6, 3)}; q.show += (1 - q.show) * Math.min(1, dt * 3 + (calm ? 1 : 0));
    var b = bezier(n, G), edge = reg ? reg.y + reg.h : 0, len = n.y - b[1], ink = 'rgba(' + pal.thread + ',' + .9 * q.show + ')', words = n.y - edge > 44 && edge > b[1];
    /* между шаром и кнопкой стоят слова: за ними нить гаснет */
    if (n.tone === 'cut') { drawCut(b, n, t, q.show); return; }
    var safe = n.tone === 'on', quiet = n.tone === 'still' || n.tone === 'free', sig = safe ? pal.safe : spark();
    if (safe) ink = 'rgba(' + pal.safe + ',' + .8 * q.show + ')';
    cx.setLineDash(n.tone === 'free' ? [2, 6] : []);
    if (words) { var dim = 'rgba(' + pal.thread + ',0)', lg = cx.createLinearGradient(0, b[1], 0, n.y); lg.addColorStop(0, ink); lg.addColorStop(clamp((edge - b[1]) / len, 0, 1), dim); lg.addColorStop(clamp(1 - 26 / len, 0, 1), dim); lg.addColorStop(1, ink); cx.strokeStyle = lg; } else cx.strokeStyle = ink; cx.lineWidth = 1; cx.beginPath(); cx.moveTo(b[0], b[1]); cx.bezierCurveTo(b[2], b[3], b[4], b[5], b[6], b[7]); cx.stroke(); cx.setLineDash([]);
    if (calm) return;
    drawCharge(b, n, t);
    var work = n.tone ? n.tone === 'busy' : S.busy;
    if (q.k >= 1 && t > q.wait && !quiet) q.k = 0;
    if (q.k < 1) {
      q.k += dt / (q.ping ? .7 : work ? 1.1 : 3.4); if (q.k >= 1) { q.ping = false; q.wait = t + (work ? .1 : rnd(3, 8)); }
      for (var j = 0; j < 9; j++) { var k = q.k - j * .014; if (k < 0 || k > 1) continue; var p = at(b, work && S.flow > 0 ? 1 - soft(k) : soft(k)); if (words && p[1] > edge && p[1] < n.y - 26) continue;
        cx.fillStyle = 'rgba(' + sig + ',' + Math.sin(Math.PI * k) * (q.ping ? 1 : .8) * (1 - j / 9) + ')'; cx.beginPath(); cx.arc(p[0], p[1], q.ping ? 2.1 : 1.3, 0, 7); cx.fill(); }
    }
  });
}
function draw(ms) {
  if (S.paused) { raf = 0; return; }
  /* в покое (крылан спит или сидит, никто не трогает, VPN не переключается) хватает 30 кадров: вдвое меньше работы */
  var calmNow = !S.busy && !stir && !S.duo && performance.now() - poked > 3000 && /^(rest|doze|peek|sleep|hang)$/.test(fl.b.pose || '');
  if (calmNow && raf && ms - drawnAt < 30) { raf = requestAnimationFrame(draw); return; }
  drawnAt = ms;
  /* под заставкой рисовать незачем: один кадр на случай, если она уйдёт, и спать. Крылан в это время лепится мелкими порциями */
  var covered = S.rest && !stir; raf = covered ? 0 : requestAnimationFrame(draw);
  var w = innerWidth, h = innerHeight, d = Math.min(sharp, devicePixelRatio || 1);
  if (!w || !h) return;
  if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
  var gap = ms / 1000 - last, dt = calm || covered ? 0 : gap > .25 ? .034 : clamp(gap, 0, .25); last = ms / 1000; clock += dt; var t = calm ? 0 : clock; pace(calmNow ? gap / 2 : gap);
  /* пока крылан не готов, шар уже на экране, а он прилетит, когда сможет лететь без остановок */
  if (!covered && !puppet.warm() && !S.rest) fl.reset(t); else if (!begun && !S.rest) { begun = true; if (!calm) fl.start('in', t); }
  if (S.h) { if (!reg || calm || covered) reg = {y: S.y, h: S.h}; else { var f = 1 - Math.exp(-dt * 8); reg.y += (S.y - reg.y) * f; reg.h += (S.h - reg.h) * f; } }
  nook += ((S.corner ? 1 : 0) - nook) * (calm || covered ? 1 : 1 - Math.exp(-dt * 8)); if (Math.abs(nook - (S.corner ? 1 : 0)) < .004) nook = S.corner ? 1 : 0;
  if (!calm) {
    var ds = Math.min(dt, .05);
    if (ms - tilt.at > 2600) { tilt.gx = Math.sin(t * .43) * .55 + Math.sin(t * .19) * .25; tilt.gy = Math.sin(t * .31 + 1) * .5; }
    tilt.vx += ((tilt.gx - tilt.x) * 26 - tilt.vx * 7.5) * ds; tilt.x += tilt.vx * ds;
    tilt.vy += ((tilt.gy - tilt.y) * 26 - tilt.vy * 7.5) * ds; tilt.y += tilt.vy * ds;
    rush += ((S.busy && S.flow ? 1 : 0) - rush) * (1 - Math.exp(-dt * 2.4)); live += ((S.live ? 1 : 0) - live) * (1 - Math.exp(-dt * 1.8)); idle += ((S.idle ? 1 : 0) - idle) * (1 - Math.exp(-dt * 1.8));
    charges.forEach(function (q) { if (q.dir > 0 && !q.hit && t - q.t0 > CHARGE * .9) { q.hit = true; wave([0, .95, .31], 1.5); flash = Math.max(flash, .4); spinV += 2.4; bat.scared = Math.max(bat.scared, .5); } });
    charges = charges.filter(function (q) { return t - q.t0 < 1.5; }); rings = rings.filter(function (q) { return t - q < 1.7; });
    if (!dragging) { spin += S.flow * rush * 1.7 * dt; spin += spinV * dt; spinV *= Math.exp(-dt * 1.5); }
    pilot(t, dt); waves = waves.filter(function (q) { return t - q.t0 < 2; });
  }
  if (covered) { phase = S.goal; dim = S.lens ? .22 : 1; }
  if (calm || covered) { live = S.live ? 1 : 0; idle = S.idle ? 1 : 0; }
  phase += (S.goal - phase) * (calm ? 1 : 1 - Math.exp(-dt * 3.7)); flash *= Math.exp(-dt * 3.1); hurt *= Math.exp(-dt * 4.4); dim += ((S.lens ? .22 : 1) - dim) * (calm ? 1 : 1 - Math.exp(-dt * 6.3));
  if (covered && !puppet.warm()) { cx.setTransform(1, 0, 0, 1, 0, 0); cx.fillStyle = pal.bg; cx.fillRect(0, 0, cv.width, cv.height); return; }
  cx.setTransform(d, 0, 0, d, 0, 0); cx.globalAlpha = 1; cx.fillStyle = pal.bg; cx.fillRect(0, 0, w, h);
  var G = place(w, h), R = G.R, X = G.X - tilt.x * 5, Y = G.Y - tilt.y * 4, full = phase, pulse = S.busy && !calm ? .5 + .5 * Math.sin(t * 3.4) : 0;
  duo += ((S.duo ? 1 : 0) - duo) * (calm ? 1 : 1 - Math.exp(-dt * 7)); if (duo < .004) duo = 0;
  var globeA = dim * (1 - duo * .93);
  cx.globalAlpha = dim;
  var g = cx.createRadialGradient(X - tilt.x * 22, Y - tilt.y * 18, R * .6, X, Y, R * 1.9);
  g.addColorStop(0, 'rgba(' + pal.glow + ',' + clamp(.08 + full * .16 + flash * .26 + pulse * .08, 0, 1) + ')'); g.addColorStop(1, 'rgba(' + pal.glow + ',0)');
  cx.fillStyle = g; cx.fillRect(X - R * 2, Y - R * 2, R * 4, R * 4);
  var turn = globe.turner(t * .12 + spin + tilt.x * .75, tilt.y * .5);
  if (bat.away) port = -1; /* на работе: шар крутится сам по себе, а вернётся он из новой точки */ else if (fl.doing() === 'warp') { if (port < 0) port = choose(turn); } else if (glow < .02) port = -1;
  P = port < 0 ? null : turn(hubs[port]);
  if (!calm) dust.forEach(function (q) { var y = (q.y + 1 - t * .006 * q.z % 1) % 1;
    cx.fillStyle = 'rgba(' + pal.dust + ',' + (.1 + .16 * Math.pow(Math.sin(t * .5 + q.o), 2)) * (.4 + full * .6) + ')'; cx.beginPath(); cx.arc(q.x * w + tilt.x * q.z * 22, y * h + tilt.y * q.z * 18, .5 + q.z * .6, 0, 7); cx.fill(); });
  /* VPN выключен: вокруг шара тихо дышит тонкий красный круг; в миг включения он гаснет, и от шара расходятся синие волны */
  if (idle > .02) {
    var br = calm ? .5 : .5 + .5 * Math.sin(t * 1.1), sg = cx.createRadialGradient(X, Y, R * .98, X, Y, R * 1.26);
    sg.addColorStop(0, 'rgba(' + pal.idle + ',0)'); sg.addColorStop(.36, 'rgba(' + pal.idle + ',' + idle * (.07 + br * .04) + ')'); sg.addColorStop(1, 'rgba(' + pal.idle + ',0)');
    cx.fillStyle = sg; cx.beginPath(); cx.arc(X, Y, R * 1.26, 0, 7); cx.fill(); ring(X, Y, R * 1.08, pal.idle, idle * (.26 + br * .14), 1.1);
  }
  rings.forEach(function (q) { var k = (t - q) / 1.6; if (k > 0 && k < 1) ring(X, Y, R * (1.05 + soft(k) * 1.5), pal.lamp, .75 * Math.pow(1 - k, 1.6), 2.4 - k * 1.8); });
  var wind = calm ? null : sparks.blow(X, Y, R);
  var band = S.flow * (1.35 - 2.7 * ((t * .62) % 1));
  if (festive.on && !calm) festive.snow(cx, w, h, t, .55 + live * .45, false, pal.snow, tilt.x, tilt.y, wind);
  /* нить к кнопке - раньше крылана, где бы он ни летел: он всегда целиком перед ней */
  cx.globalAlpha = 1 - duo; if (duo < .98) drawNodes({X: X, Y: Y, R: R}, t, dt);
  cx.globalAlpha = globeA;
  /* улетел за шар: Земля его закрывает, видно то, что за краем. У самого края (z около нуля) он плавно выходит вперёд */
  var back = bat.z < 0 && duo < .5; if (back) drawBat(X, Y, R, d, t);
  if (!calm) { sigs = sigs.filter(function (q) { return t - q.t0 < q.life; }); if (t > nextSig) { if (sigs.length < 3 && hubsAt) spawn(t, hubsAt); nextSig = t + rnd(.7, 2.4); } }
  /* серверы: VPN выключен - красные, включён - синие, на прочих экранах - белые */
  hubsAt = globe.draw(cx, X, Y, R, {turn: turn, night: pal === PAL.dark, full: full, flash: flash + pulse * .16, hurt: hurt, lamp: live > .5 ? pal.lamp : idle > .5 ? pal.idle : pal.calm, on: Math.max(live, rush * .8), sig: spark(), t: t, band: band, rush: rush,
    waves: waves.map(function (q) { return {p: q.p, k: t - q.t0, a: q.a}; }), bend: P && Math.abs(suck) > .01 ? bend : null, sigs: sigs.map(function (q) { return {l: q.l, back: q.back, k: soft(clamp((t - q.t0) / q.life, 0, 1)), a: q.a}; })});
  if (back && bat.z > -.3) { cx.globalAlpha = globeA * (1 + bat.z / .3); drawBat(X, Y, R, d, t, true); cx.globalAlpha = globeA; }
  drawPort(X, Y, R, t); drawTail(X, Y, R, t);
  /* ёлка в глубине; крылан то перед ней, то за ней */
  var T = treeAt(w), front = bat.z >= 0 && duo < .9; if (front && bat.behind) { cx.globalAlpha = dim * (1 - duo); drawBat(X, Y, R, d, t); }
  cx.globalAlpha = 1 - duo; tree.draw(cx, T, {t: t, dt: dt, on: !S.rest && !S.duo, lit: S.lens ? 0 : Math.min(1.25, Math.max(live, flare, rush * (.55 + .45 * Math.sin(t * 5)))), night: pal === PAL.dark, still: calm, load: bat.load || 0});
  if (front && !bat.behind) { cx.globalAlpha = dim * (1 - duo); drawBat(X, Y, R, d, t); }
  cx.globalAlpha = dim; if (duo) drawDuo(w, t, dt);
  sparks.draw(cx, X, Y, R, pal.snow);
  if (festive.on && !calm) festive.snow(cx, w, h, t, .55 + live * .45, true, pal.snow, tilt.x, tilt.y, wind);
  cx.globalAlpha = 1; drawGlass(t, dt, w, h, d);
}
/* стеклянная кнопка поверх всего. Приложение узнаёт, нарисована ли она: если нет, показывает свою */
function drawGlass(t, dt, w, h, d) {
  var n = null; S.nodes.forEach(function (q) { if (q.power) n = q; }); if (!n || S.duo) { glass.away(); return; }
  var r = n.r - 2, Y = n.y + n.r, ok = Y + r <= h && glass.draw(cx, n.x, Y, r, Math.min(d, ANDROID ? 1.75 : 2.5), {t: t, dt: Math.min(dt, .05), on: S.live, busy: S.busy && S.flow > 0, hover: !!touch, down: !!touch && !!touch[2], px: touch ? clamp((touch[0] - n.x) / r, -1, 1) : 0, py: touch ? clamp((touch[1] - Y) / r, -1, 1) : 0, still: calm, night: pal === PAL.dark, alpha: 1});
  if (ok !== glassy) { glassy = ok; tell('sky:glass ' + (ok ? 1 : 0)); }
}
/* телефон не успевает (дольше 26 мс на кадр) - картинка чуть проще: сначала крылан, потом резкость. Обратно не возвращаемся, чтобы вид не мигал */
function pace(gap) { var once = gap > .25 && !(stall > .25); stall = gap; if (once || !begun) return; late = clamp(late + (gap > .026 ? Math.min(gap * 30, 8) : -1.5), 0, 60); if (late > 45) { late = 0; if (puppet.slower() > 1) sharp = Math.max(1.25, sharp - .25); } }
/* под заставкой крылан готовится понемногу и не сразу: первые секунды телефон нужен ей */
function prepare() { if (warmAt || !S.rest) return; warmAt = setTimeout(function step() { warmAt = 0; if (!S.rest || stir) return; glass.warm(); if (puppet.warm()) { if (festive.on) tree.load(); wake(); } else warmAt = setTimeout(step, 90); }, 5200); }
var hubsAt = null, raf = 0, seenBat = false;
function wake() { if (!raf && !S.paused) { last = performance.now() / 1000; raf = requestAnimationFrame(draw); } }

function tell(what) { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(what); }
/* приказы приложения: каждое поле необязательно */
window.vampnSky = function (o) {
  poked = performance.now();
  if (o.dark !== undefined) { pal = o.dark ? PAL.dark : PAL.light; document.body.style.background = pal.bg; }
  /* звук: VPN включился или выключился по нажатию человека; переподключился сам - молчим */
  if (o.quiet !== undefined) sound.hush(o.quiet);
  if (o.sound === true || o.sound === false) sound.set(o.sound); else if (o.sound) sound.play(o.sound);
  if (o.charge && !o.to) asked = now(); var mine = now() - asked < 60;
  if (mine && o.live && !S.live && S.busy) sound.play('on'); else if (mine && o.live === false && S.live && o.busy && o.flow < 0) sound.play('off');
  if (o.bat && o.bat !== S.bat) { puppet.be(o.bat); if (S.duo && !calm) { var ch = pair[o.bat], G0 = place(innerWidth, innerHeight), dy = (ch.y - G0.Y) / G0.R; ch.mood = 'cheer'; ch.end = now() + 2.2; sparks.burst('star', 0, dy, 12, 1.9); sparks.burst('glint', 0, dy, 12, 1.6); } else if (seenBat && !calm && !S.rest && !bat.gone) { fl.greet(o.bat === 'he' ? 'flex' : 'flirt'); sparks.burst('star', bat.x, bat.y, 9, 1.4); sparks.burst('glint', bat.x, bat.y, 12, 1.2); flare = 1; } } if (o.bat) seenBat = true;
  if (o.stir) { stir = true; puppet.warm(true); } if (o.rest !== undefined) stir = false; ['rest', 'goal', 'busy', 'flow', 'live', 'idle', 'lens', 'corner', 'paused', 'floor', 'duo', 'work', 'bat', 'perchKey', 'perchSound', 'perch', 'word', 'y', 'h'].forEach(function (k) { if (o[k] !== undefined) S[k] = o[k]; });
  if (o.paused !== undefined) listen(!o.paused);
  /* приложение свернули и открыли снова: он опять на своём месте - спит, а при включённом VPN - посреди шара */
  if (o.dawn && !calm) { port = -1; P = null; glow = suck = 0; tail = []; sparks.clear(); fl.reset(now()); fl.bed(now(), around()); }
  if (o.nodes) { if (o.nodes.length !== S.nodes.length) nodeSig = []; S.nodes = o.nodes; }
  if (o.fly) { if (!calm) fl.start(o.fly, now()); if (o.fly === 'scare') { hurt = 1; if (mine) sound.play('bad'); } }
  if (o.flash) { flash = 1; wave([0, 0, 1], 1.3); }
  if (o.charge && !o.to) sound.play(o.charge > 0 ? 'charge' : 'discharge');
  if (o.charge && !calm) { charges = charges.slice(-1); if (o.charge < 0) { wave([0, -.95, .31], 1.3); spinV -= 1.8; } charges.push({t0: now() + (o.charge < 0 ? .5 : 0), dir: o.charge, to: o.to}); }
  if (o.ping) S.nodes.forEach(function (n, i) { if (n.tag === o.ping && nodeSig[i]) { nodeSig[i].k = 0; nodeSig[i].ping = true; } });
  if (o.shield && !calm) { rings = [now(), now() + .22]; flare = 1; sparks.burst('gay', 0, -.3, 22, 1.9); sparks.burst('star', 0, 0, 14, 1.8); }
  if (o.ripple) { wave([0, 0, 1], o.ripple); bat.scared = Math.max(bat.scared, .4); }
  /* крутят персонажа на экране выбора: [кто, на сколько точек сдвинут палец], [кто, 0, скорость] - отпустили */
  if (o.twirl) { var tw = pair[o.twirl[0]]; tw.at = now(); if (o.twirl.length > 2) { tw.held = false; tw.v = clamp(o.twirl[2] * 14, -16, 16); } else { tw.held = true; tw.v = 0; tw.turn += o.twirl[1] * .014; } }
  if (o.touch !== undefined) touch = o.touch;
  if (o.aim) aim(o.aim[0], o.aim[1]);
  var at2 = o.pointer || o.press || o.tap, q = at2 && local(at2[0], at2[1]);
  if (o.pointer && !calm && !S.corner) fl.drag(q[0], q[1], now());
  if (o.drag !== undefined && fl.mode() !== 'hold') { dragging = true; spin += o.drag * .007; spinV = o.drag * .35; }
  if (o.drop) { tell('bat:free'); dragging = false; fl.release(now()); }
  /* нажали: попали в крылана - он в руке, мимо - по шару идёт волна, молча */
  if (o.press || o.tap) {
    var m = q[0] * q[0] + q[1] * q[1], held = !calm && !S.rest && !S.lens && !S.corner && fl.press(q[0], q[1], now());
    if (held && o.press) tell('bat:held');
    if (!held && m < 1.02) { wave([q[0], q[1], Math.sqrt(Math.max(0, 1 - m))], 1); if (!calm) { sparks.ring(q[0], q[1], .2, pal.sig); sparks.burst(festive.on ? 'flake' : 'glint', q[0], q[1], 6, .8); sparks.gust(q[0], q[1], .5); bat.scared = Math.max(bat.scared, .32); } }
    if (o.tap) fl.release(now());
  }
  if (S.rest) { begun = true; prepare(); } wake();
};
wake(); tell('sky:ready');
})();
</script></body></html>`;
