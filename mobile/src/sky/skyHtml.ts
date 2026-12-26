import {anticsJs} from './antics';
import {festiveJs} from './festive';

/**
 * Страница с живым шаром и крыланом: точки, нити между ними, редкие сигналы, наклон телефона, полёт.
 * Рисуется на canvas внутри WebView под экраном; управляет ею SkyHost через window.vampnSky(...).
 * К сети не обращается. Внутри нет обратных кавычек и ${}, кроме вставок festiveJs (наряд) и anticsJs (выходки): весь скрипт лежит в String.raw.
 */
export const skyHtml = String.raw`<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<style>html,body{margin:0;height:100%;overflow:hidden;background:#07020a}canvas{display:block;width:100%;height:100%}</style></head>
<body><canvas id="sky"></canvas><script>${festiveJs}${anticsJs}
(function () {
var cv = document.getElementById('sky'), cx = cv.getContext('2d');
var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
var PAL = {
  dark: {bg: '#07020a', bat: '#07020a', low: [104, 28, 46], mid: [224, 40, 74], top: [255, 226, 196], line: '255,150,140', sig: '255,196,172', glow: '224,40,74', dust: '255,190,170', thread: '161,60,80', snow: '255,246,242', safe: '242,182,92'},
  light: {bg: '#f3eef0', bat: '#1b0710', low: [214, 178, 188], mid: [206, 52, 84], top: [122, 12, 40], line: '150,30,60', sig: '150,20,50', glow: '224,40,74', dust: '160,60,80', thread: '176,70,96', snow: '170,128,146', safe: '176,112,28'}
};
var pal = PAL.dark;
var N = 1500, pts = [];
for (var i = 0; i < N; i++) { var py = 1 - 2 * (i + .5) / N, pr = Math.sqrt(1 - py * py), pa = i * 2.399963; pts.push([Math.cos(pa) * pr, py, Math.sin(pa) * pr]); }
function rnd(a, b) { return a + Math.random() * (b - a); }
function soft(k) { return k * k * (3 - 2 * k); }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
function mix(a, b, k) { return [Math.round(a[0] + (b[0] - a[0]) * k), Math.round(a[1] + (b[1] - a[1]) * k), Math.round(a[2] + (b[2] - a[2]) * k)]; }

/* контур крыла точками: в полёте крыло гнётся от плеча к кончику */
var WING = 'M110 52C96 40 84 26 70 20C52 18 26 26 6 40C18 44 26 52 30 64C38 58 46 60 50 70C58 62 66 64 72 76C84 66 96 66 106 74L120 60';
var wing = [];
(function () {
  var at = [0, 0], re = /([MCL])([^MCL]*)/g, m;
  while ((m = re.exec(WING))) {
    var n = m[2].trim().split(/\s+/).map(Number);
    if (m[1] !== 'C') { at = [n[0], n[1]]; wing.push(at); continue; }
    for (var i = 0; i < n.length; i += 6) {
      for (var k = 1; k <= 7; k++) { var u = k / 7, v = 1 - u;
        wing.push([v * v * v * at[0] + 3 * v * v * u * n[i] + 3 * v * u * u * n[i + 2] + u * u * u * n[i + 4], v * v * v * at[1] + 3 * v * v * u * n[i + 1] + 3 * v * u * u * n[i + 3] + u * u * u * n[i + 5]]); }
      at = [n[i + 4], n[i + 5]];
    }
  }
})();
var bodyP = new Path2D('M120 44C130 44 134 56 132 72C130 86 125 94 120 96C115 94 110 86 108 72C106 56 110 44 120 44ZM106 32L104 10L116 26H124L136 10L134 32C134 41 128 49 120 55C112 49 106 41 106 32Z');

/* нити между точками шара */
var hubs = [], near = [], web = [];
for (i = 0; i < 150; i++) hubs.push(pts[(i * 10 + (i * 7) % 9) % N]);
near = hubs.map(function (a, i) {
  return hubs.map(function (b, j) { return [Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), j]; }).filter(function (q) { return q[1] !== i; })
    .sort(function (a, b) { return a[0] - b[0]; }).slice(0, 5).map(function (q) { return q[1]; });
});
near.forEach(function (n, i) { n.slice(0, 3).forEach(function (j) { if (i < j || near[j].slice(0, 3).indexOf(i) < 0) web.push({a: i, b: j, w: rnd(.18, .45), o: rnd(0, 6.28)}); }); });

/* состояние, которым управляет приложение */
var S = {goal: .26, rest: false, busy: false, flow: 0, live: false, lens: false, paused: false, x: .5, y: 0, h: 0, nodes: []};
/* пока сверху заставка, крылан ждёт в одной позе (sway 0): её последний кадр совпадает с этим */
var sway = 1, phase = 0, flash = 0, hurt = 0, blink = 0, dim = 1, reg = null, last = 0, waves = [], sigs = [], nextSig = 1.5;
var tilt = {x: 0, y: 0, vx: 0, vy: 0, gx: 0, gy: 0, at: -9e9}, zero = null, spin = 0, spinV = 0, dragging = false;
/* vx, vy, vz - скорость: крылан разгоняется и тормозит, а не едет по линейке; look - повёрнут ли к нам лицом */
function still() { return {x: 0, y: 0, z: 1, vx: 0, vy: 0, vz: 0, yaw: 0, roll: 0, look: 1}; }
/* gag - выходка после нажатия, fx - что с крыланом в этот миг, puffs - облачка там, откуда он рванул */
var bat = still(), gag = null, fx = antics.calm(), puffs = [], wingAt = 0, beat = 0, fly = null, nextFly = 9, nodeSig = [];
/* включение VPN: rush - шар раскручен, live - защитный круг, charges - заряд по нити, rings - круги от шара */
var rush = 0, live = 0, charges = [], rings = [], CHARGE = .6;

function now() { return performance.now() / 1000; }
function aim(x, y) { tilt.gx = clamp(x, -1, 1); tilt.gy = clamp(y, -1, 1); tilt.at = performance.now(); }
addEventListener('deviceorientation', function (e) {
  if (e.gamma === null || e.beta === null) return;
  if (!zero) zero = {b: e.beta, g: e.gamma};
  zero.b += (e.beta - zero.b) * .004; zero.g += (e.gamma - zero.g) * .004;
  aim((e.gamma - zero.g) / 24, (e.beta - zero.b) / 24);
});
function wave(p, a) { if (calm) return; waves = waves.slice(-2); waves.push({p: p, a: a, t0: now()}); }
function flight(kind) {
  if (calm || (fly && fly.kind !== 'orbit')) return;
  gag = null;
  var dur = {'in': 3.4, orbit: rnd(5.6, 7), swoop: 2.6, scare: 1.1}[kind];
  if (dur) fly = {kind: kind, t0: now(), dur: dur, dir: Math.random() < .5 ? 1 : -1, r: rnd(.98, 1.1), lift: rnd(-.4, .4)};
  if (kind === 'in') { bat = still(); bat.x = Math.sin(5) * 1.15 * fly.dir; bat.y = -.75; bat.z = -1.6; }
}
function puff(t) { for (var i = 0; i < 7; i++) puffs.push({x: bat.x + rnd(-.16, .16), y: bat.y + rnd(-.1, .14), vx: rnd(-.25, .25), vy: rnd(-.2, .06), r: rnd(.05, .12), t0: t + rnd(0, .1)}); }
/* нажали: попали ли в крылана - начинает дурачиться */
function poke(x, y) {
  var t = now(), sc = 1 / (1 - (bat.z - 1) * .32), dx = Math.abs(x - bat.x) / sc, dy = Math.abs(y - bat.y) / sc;
  if (calm || S.rest || S.lens || dx > .62 || dy > .42) return false;
  if (gag) { var s = t - gag.t0, k = gag.kind === 'hide' ? antics.duck(s) : -1; if (k > 0) { gag.t0 = t - k; return true; } if (gag.kind === 'hide' || s < antics.DUR[gag.kind] * .6) return true; }
  else if (bat.z < .5 || (fly && fly.kind !== 'orbit')) return false;
  var kind = antics.next(), side = x > bat.x ? -1 : 1;
  fly = null; gag = {kind: kind, t0: t, d: side, gone: false}; if (kind === 'tease') puff(t);
  return true;
}
function pilot(t, dt) {
  if (S.rest) { sway = 0; fly = null; nextFly = t + 9; gag = null; puffs = []; fx = antics.calm(); beat = 0; wingAt = 0; spin = -t * .12; spinV = 0; tilt.x = tilt.y = tilt.vx = tilt.vy = 0; bat = still(); return; }
  sway = Math.min(1, sway + dt * .6);
  var p = {x: Math.sin(t * .47) * .05 + Math.sin(t * .83) * .025, y: Math.sin(t * 1.05) * .035, z: 1 + Math.sin(t * .39) * .1}, power = S.busy ? .5 : 0, e, a;
  p.x *= sway; p.y *= sway; p.z = 1 + (p.z - 1) * sway;
  fx = antics.calm();
  if (gag) {
    var s = t - gag.t0;
    if (s >= antics.DUR[gag.kind]) { gag = null; nextFly = t + rnd(9, 17); }
    else { fx = antics.step(gag.kind, Math.max(0, s), gag.d); p = {x: p.x + fx.x, y: p.y + fx.y, z: p.z + fx.z - 1}; power = Math.max(power, fx.power); if (gag.kind === 'hide' && s > .55 && !gag.gone) { gag.gone = true; puff(t); } }
  }
  if (fly) {
    var k = Math.max(0, (t - fly.t0) / fly.dur), d = fly.dir;
    if (k >= 1) { fly = null; nextFly = t + rnd(9, 17); }
    /* облёт: присел перед рывком, разогнался взмахами, за глобусом планирует, на подлёте снова машет и тормозит */
    else if (fly.kind === 'orbit') { var u = clamp((k - .09) / .91, 0, 1), crouch = Math.sin(Math.PI * clamp(k / .15, 0, 1)); a = soft(u) * Math.PI * 2; e = Math.sin(Math.PI * u);
      p = {x: p.x * (1 - e) + (Math.sin(a) * fly.r - crouch * .07) * d, y: p.y + Math.sin(a) * fly.lift + crouch * .08 - e * .2 - Math.sin(a * 2) * .07, z: Math.cos(a) * (1 + e * .15) + crouch * .07};
      power = u < .36 ? .35 + .6 * soft(clamp(u / .12, 0, 1)) : u < .62 ? .1 : .3 + .5 * Math.sin(Math.PI * (u - .62) / .38); }
    else if (fly.kind === 'in') { a = 1 - soft(k); p = {x: p.x + Math.sin(a * 5) * a * 1.15 * d, y: p.y - a * .75, z: 1 - a * 2.6}; power = .3 + a * .6; }
    else if (fly.kind === 'swoop') { e = Math.pow(Math.sin(Math.PI * k), 2); p = {x: p.x + Math.sin(k * 6.28) * .16 * d, y: p.y + e * .12, z: 1 + e * 1.75}; power = .4 + e * .5; }
    else { e = Math.sin(Math.PI * k); p = {x: p.x + Math.sin(k * 26) * .06 * (1 - k), y: p.y - e * .16, z: 1 - e * .3}; power = 1 - k * .7; }
  } else if (!gag && t > nextFly && !S.lens) flight('orbit');
  /* пружина ведёт крылана к цели: резких остановок и скачков нет. Шаг мелкий - на медленном телефоне не раскачает */
  var stiff = gag ? 260 : 120, damp = Math.sqrt(stiff) * 1.7, steps = Math.max(1, Math.ceil(dt / .012)), h = dt / steps;
  for (var i = 0; i < steps; i++) ['x', 'y', 'z'].forEach(function (c) { bat['v' + c] += ((p[c] - bat[c]) * stiff - bat['v' + c] * damp) * h; bat[c] += bat['v' + c] * h; });
  var vx = clamp(bat.vx * .55, -1.1, 1.1), f = 1 - Math.exp(-dt * 7);
  bat.look += ((bat.vz < -.35 && (!gag || gag.kind === 'hide') ? 0 : 1) - bat.look) * f;
  bat.yaw += (vx * .8 + tilt.x * .55 - bat.yaw) * f; bat.roll += (vx * .42 + tilt.x * .1 - bat.roll) * f;
  beat += (power - beat) * (1 - Math.exp(-dt * 2.6));
  wingAt += dt * (2.6 + beat * 11) * (1 + .25 * beat * Math.cos(wingAt));
  if (Math.random() < .004) blink = 1;
  blink *= .85; puffs = puffs.filter(function (q) { return t - q.t0 < .8; });
}
/* за глобусом крылана почти не видно: сквозь точки - тень, целиком - только то, что за краем */
function drawBehind(X, Y, R, d, t) {
  var solid = clamp(-bat.z * 3, 0, 1), a = cx.globalAlpha;
  cx.save(); cx.globalAlpha = a * (1 - solid * (gag ? .92 : .7)); cx.beginPath(); cx.arc(X, Y, R, 0, 7); cx.clip(); drawBat(X, Y, R, d, t); cx.restore();
  cx.save(); cx.beginPath(); cx.rect(-9, -9, innerWidth + 18, innerHeight + 18); cx.moveTo(X + R, Y); cx.arc(X, Y, R, 0, Math.PI * 2); cx.clip('evenodd'); drawBat(X, Y, R, d, t); cx.restore();
}
function drawPuffs(X, Y, R, t) {
  puffs.forEach(function (q) { var k = (t - q.t0) / .8; if (k < 0 || k > 1) return; cx.fillStyle = 'rgba(' + pal.snow + ',' + .5 * (1 - k) + ')'; cx.beginPath(); cx.arc(X + (q.x + q.vx * k) * R, Y + (q.y + q.vy * k) * R, R * q.r * (.5 + k), 0, 7); cx.fill(); });
}
function drawBat(X, Y, R, d, t) {
  var sc = 1 / (1 - (bat.z - 1) * .32), s = R / 158 * sc, amp = calm ? 0 : .13 * sway + beat * .62, away = clamp(Math.abs(bat.x) * 1.3 + (1 - bat.z) * .5, 0, 1);
  var cy = Math.cos(bat.yaw), sy = Math.sin(bat.yaw);
  cx.save(); cx.translate(X + bat.x * R + tilt.x * 13 * sc, Y + bat.y * R + tilt.y * 10 * sc - Math.sin(wingAt - .5) * amp * 9 * s); cx.rotate(bat.roll + fx.spin); cx.scale(s * fx.sx, s * fx.sy * (1 - .2 * clamp(Math.abs(bat.vz) * .5, 0, 1)));
  cx.fillStyle = pal.bat; cx.strokeStyle = 'rgba(236,78,98,' + away * .6 + ')'; cx.lineWidth = 1.3 / sc; cx.lineJoin = 'round';
  function bend(m, wx, wy) {
    /* на подъёме крыло подбирается, вниз бьёт расправленным */
    var r = 120 - wx, u = r / 114; r *= 1 - .4 * beat * Math.max(0, Math.cos(wingAt - .35)) * u;
    var a = Math.sin(wingAt - u * 1.15) * amp * (.4 + .6 * u) + m * tilt.x * .05;
    var x = r * Math.cos(a) * m, y = wy - 56 - r * Math.sin(a) * .8, q = 1 / (1 - x * sy * .0024);
    return [x * cy * q, y * q];
  }
  [-1, 1].forEach(function (m) {
    cx.beginPath();
    wing.forEach(function (w, i) { var p = bend(m, w[0], w[1]); if (i) cx.lineTo(p[0], p[1]); else cx.moveTo(p[0], p[1]); });
    cx.closePath(); cx.fill(); if (away > .04) cx.stroke();
    /* гирлянда горит, пока VPN включён; пока включается - по ней бегут огоньки */
    if (festive.on) festive.lights(cx, m, bend, t, live, rush);
  });
  cx.save(); cx.scale(.72 + .28 * cy, 1); cx.translate(-120, -56); cx.fill(bodyP); if (away > .04) { cx.stroke(bodyP); cx.fill(bodyP); }
  if (festive.on) { festive.scarf(cx, .22 - bat.yaw * 1.1 + Math.sin(t * 1.7) * .1 * sway); cx.translate(0, -fx.hat); festive.hat(cx, .95 - bat.yaw * 1.7 + (Math.sin(t * 1.3) - 1) * .05 * sway); }
  cx.restore();
  var face = Math.max(fx.peek, clamp((bat.z + .1) * 3, 0, 1) * bat.look), odd = fx.eye > .02 || fx.dizzy > .02 || fx.tongue > .02;
  if (odd && face > 0) { cx.save(); cx.globalAlpha *= face; antics.face(cx, fx, '#f5c542', sy * 3.4, .8 + .2 * cy, Math.sin(t * 7)); antics.stars(cx, fx, t); cx.restore(); }
  else if (face > 0) {
    cx.globalAlpha *= face; cx.fillStyle = hurt > .15 ? '#ff5a70' : '#f5c542'; cx.shadowColor = cx.fillStyle; cx.shadowBlur = 14 * d;
    [-6, 6].forEach(function (ex) { cx.beginPath(); cx.ellipse(ex * (.8 + .2 * cy) + sy * 3.4, -22 + tilt.y * 1.6, 2.9, 2.9 * (1 - blink * .95), 0, 0, 7); cx.fill(); });
  }
  cx.restore();
}
function spawn(t, H, R) {
  var free = []; H.forEach(function (h, i) { if (h[2] > .35 && sigs.every(function (q) { var o = H[q.p[0]]; return Math.hypot(h[0] - o[0], h[1] - o[1]) > R * .7; })) free.push(i); });
  if (!free.length) return;
  var p = [pick(free)], hops = Math.random() < .55 ? 1 : 2;
  while (p.length <= hops) p.push(pick(near[p[p.length - 1]].filter(function (j) { return p.indexOf(j) < 0; })));
  sigs.push({p: p, t0: t, life: rnd(3.2, 4.2) + hops * rnd(1, 1.8), a: rnd(.35, .75)});
}
var dust = []; for (i = 0; i < 34; i++) dust.push({x: Math.random(), y: Math.random(), z: rnd(.25, 1.6), o: rnd(0, 6.28)});
function place(w, h) {
  var top = reg ? reg.y : 0, hh = reg ? reg.h : h * .56;
  return {R: Math.max(20, Math.min(w * .39, hh * .4)), X: w / 2, Y: top + hh * .53};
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
    if (n.r && a > 0 && a < 1) ring(n.x, n.y + n.r, n.r * (q.dir > 0 ? 1 + a * .55 : 1.55 - a * .55), pal.sig, q.dir > 0 ? .8 * (1 - a) : 2.4 * a * (1 - a), 1.6);
    if (k < 0 || k > 1) return;
    var pos = q.dir > 0 ? 1 - soft(k) : soft(k), env = Math.min(1, Math.sin(Math.PI * k) * 2.4), head = at(b, pos), r = 17;
    for (var j = 0; j < 20; j++) { var kk = pos + q.dir * j * .024; if (kk < 0 || kk > 1) continue; var p = at(b, kk);
      cx.fillStyle = 'rgba(' + pal.sig + ',' + env * (1 - j / 20) + ')'; cx.beginPath(); cx.arc(p[0], p[1], .7 + 2.4 * (1 - j / 20), 0, 7); cx.fill(); }
    var g = cx.createRadialGradient(head[0], head[1], 0, head[0], head[1], r); g.addColorStop(0, 'rgba(' + pal.sig + ',' + env * .75 + ')'); g.addColorStop(1, 'rgba(' + pal.glow + ',0)');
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
    var safe = n.tone === 'on', quiet = n.tone === 'still' || n.tone === 'free', sig = safe ? pal.safe : pal.sig;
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
  raf = requestAnimationFrame(draw);
  var w = innerWidth, h = innerHeight, d = Math.min(2.5, devicePixelRatio || 1);
  if (!w || !h) return;
  if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
  var t = calm ? 0 : ms / 1000, dt = calm ? 0 : clamp(t - last, 0, .05); last = t;
  if (S.h) { if (!reg || calm) reg = {y: S.y, h: S.h}; else { var f = 1 - Math.exp(-dt * 8); reg.y += (S.y - reg.y) * f; reg.h += (S.h - reg.h) * f; } }
  if (!calm) {
    if (ms - tilt.at > 2600) { tilt.gx = Math.sin(t * .43) * .55 + Math.sin(t * .19) * .25; tilt.gy = Math.sin(t * .31 + 1) * .5; }
    tilt.vx += ((tilt.gx - tilt.x) * 26 - tilt.vx * 7.5) * dt; tilt.x += tilt.vx * dt;
    tilt.vy += ((tilt.gy - tilt.y) * 26 - tilt.vy * 7.5) * dt; tilt.y += tilt.vy * dt;
    rush += ((S.busy && S.flow ? 1 : 0) - rush) * (1 - Math.exp(-dt * 2.4)); live += ((S.live ? 1 : 0) - live) * (1 - Math.exp(-dt * 1.8));
    charges.forEach(function (q) { if (q.dir > 0 && !q.hit && t - q.t0 > CHARGE * .9) { q.hit = true; wave([0, .95, .31], 1.5); flash = Math.max(flash, .4); spinV += 2.4; beat = Math.max(beat, .9); } });
    charges = charges.filter(function (q) { return t - q.t0 < 1.5; }); rings = rings.filter(function (q) { return t - q < 1.7; });
    if (!dragging) { spin += S.flow * rush * 1.7 * dt; spin += spinV * dt; spinV *= Math.exp(-dt * 1.5); }
    pilot(t, dt); waves = waves.filter(function (q) { return t - q.t0 < 2; });
  }
  if (calm) live = S.live ? 1 : 0;
  phase += (S.goal - phase) * (calm ? 1 : .06); flash *= .95; hurt *= .93; dim += ((S.lens ? .22 : 1) - dim) * (calm ? 1 : .1);
  cx.setTransform(d, 0, 0, d, 0, 0); cx.globalAlpha = 1; cx.fillStyle = pal.bg; cx.fillRect(0, 0, w, h);
  var G = place(w, h), R = G.R, X = G.X - tilt.x * 5, Y = G.Y - tilt.y * 4, full = phase, pulse = S.busy && !calm ? .5 + .5 * Math.sin(t * 3.4) : 0;
  cx.globalAlpha = dim;
  var g = cx.createRadialGradient(X - tilt.x * 22, Y - tilt.y * 18, R * .6, X, Y, R * 1.9);
  g.addColorStop(0, 'rgba(' + pal.glow + ',' + clamp(.1 + full * .34 + flash * .3 + pulse * .1, 0, 1) + ')'); g.addColorStop(1, 'rgba(' + pal.glow + ',0)');
  cx.fillStyle = g; cx.fillRect(0, 0, w, h);
  var ang = Math.PI * (1 - full), lx = Math.sin(ang), lz = Math.cos(ang), rot = t * .12 + spin + tilt.x * .75, cr = Math.cos(rot), sr = Math.sin(rot), cp = Math.cos(tilt.y * .5), sp = Math.sin(tilt.y * .5);
  function turn(p) { var x = p[0] * cr + p[2] * sr, z = p[2] * cr - p[0] * sr; return [x, p[1] * cp + z * sp, z * cp - p[1] * sp]; }
  if (!calm) dust.forEach(function (q) { var y = (q.y + 1 - t * .006 * q.z % 1) % 1;
    cx.fillStyle = 'rgba(' + pal.dust + ',' + (.1 + .16 * Math.pow(Math.sin(t * .5 + q.o), 2)) * (.4 + full * .6) + ')'; cx.beginPath(); cx.arc(q.x * w + tilt.x * q.z * 22, y * h + tilt.y * q.z * 18, .5 + q.z * .6, 0, 7); cx.fill(); });
  /* VPN включён: вокруг шара дышит тонкий защитный круг; в миг включения от него расходятся волны */
  if (live > .02) {
    var br = calm ? .5 : .5 + .5 * Math.sin(t * 1.1), sg = cx.createRadialGradient(X, Y, R * .98, X, Y, R * 1.26);
    sg.addColorStop(0, 'rgba(' + pal.safe + ',0)'); sg.addColorStop(.36, 'rgba(' + pal.safe + ',' + live * (.13 + br * .07) + ')'); sg.addColorStop(1, 'rgba(' + pal.safe + ',0)');
    cx.fillStyle = sg; cx.beginPath(); cx.arc(X, Y, R * 1.26, 0, 7); cx.fill(); ring(X, Y, R * 1.08, pal.safe, live * (.42 + br * .2), 1.1);
  }
  rings.forEach(function (q) { var k = (t - q) / 1.6; if (k > 0 && k < 1) ring(X, Y, R * (1.05 + soft(k) * 1.5), pal.safe, .75 * Math.pow(1 - k, 1.6), 2.4 - k * 1.8); });
  var band = S.flow * (1.35 - 2.7 * ((t * .62) % 1));
  if (festive.on && !calm) festive.snow(cx, w, h, t, .55 + live * .45, false, pal.snow, tilt.x, tilt.y);
  if (bat.z < 0) drawBehind(X, Y, R, d, t);
  for (var n = 0; n < N; n++) {
    var c = turn(pts[n]), x = c[0], y = c[1], z = c[2], up = 0; if (z < .02) continue;
    for (var j = 0; j < waves.length; j++) { var q = waves[j], k = Math.max(0, t - q.t0), dd = Math.hypot(x - q.p[0], y - q.p[1], z - q.p[2]) - k * 1.25; up += Math.exp(-dd * dd * 42) * q.a * (1 - k / 2); }
    if (rush > .02) up += Math.exp(-(y - band) * (y - band) * 26) * rush * 1.15;
    var l = Math.max(0, x * lx * .96 - y * .2 * lx + z * lz); l = Math.min(1, Math.pow(l, .75) * (1 - hurt * .8) + flash * .4 + up * .5 + pulse * .08);
    var col = l < .5 ? mix(pal.low, pal.mid, l * 2) : mix(pal.mid, pal.top, Math.min(1, (l - .5) * 1.7)), big = 1 + flash * .08 + up * .05;
    cx.fillStyle = 'rgb(' + col + ')'; cx.beginPath(); cx.arc(X + x * R * big, Y + y * R * big, (.75 + l * 1.6) * (.45 + z * .55) * R / 140, 0, 7); cx.fill();
  }
  var H = hubs.map(function (p) { var q = turn(p); return [X + q[0] * R, Y + q[1] * R, q[2]]; });
  cx.lineCap = 'round';
  web.forEach(function (q) { var z = Math.min(H[q.a][2], H[q.b][2]), br = calm ? .5 : Math.max(0, Math.sin(t * q.w + q.o)); if (z < .03 || br < .02) return;
    cx.strokeStyle = 'rgba(' + pal.line + ',' + br * (.2 + full * .16) * Math.min(1, z * 2) * (1 - hurt * .7) + ')'; cx.lineWidth = .8; cx.beginPath(); cx.moveTo(H[q.a][0], H[q.a][1]); cx.lineTo(H[q.b][0], H[q.b][1]); cx.stroke(); });
  if (!calm) {
    sigs = sigs.filter(function (q) { return t - q.t0 < q.life; });
    if (t > nextSig) { if (sigs.length < 3) spawn(t, H, R); nextSig = t + rnd(.9, 3.6); }
    sigs.forEach(function (q) {
      var k = clamp((t - q.t0) / q.life, 0, 1), env = Math.pow(Math.sin(Math.PI * k), 1.5) * q.a * (1 - hurt * .8), pos = soft(k) * (q.p.length - 1), hx = 0, hy = 0, hz = 0;
      if (!(env > 0)) return;
      for (var i = 0; i < q.p.length - 1 && i <= pos; i++) {
        var a = H[q.p[i]], b = H[q.p[i + 1]], e = Math.min(1, pos - i); hx = a[0] + (b[0] - a[0]) * e; hy = a[1] + (b[1] - a[1]) * e; hz = a[2] + (b[2] - a[2]) * e;
        cx.strokeStyle = 'rgba(' + pal.sig + ',' + env * .55 * clamp(hz * 2.5, 0, 1) + ')'; cx.lineWidth = 1; cx.beginPath(); cx.moveTo(a[0], a[1]); cx.lineTo(hx, hy); cx.stroke();
      }
      var o = env * clamp(hz * 2.5, 0, 1), r = R * .075, gl = cx.createRadialGradient(hx, hy, 0, hx, hy, r);
      gl.addColorStop(0, 'rgba(' + pal.sig + ',' + o + ')'); gl.addColorStop(.25, 'rgba(' + pal.line + ',' + o * .45 + ')'); gl.addColorStop(1, 'rgba(' + pal.line + ',0)');
      cx.fillStyle = gl; cx.beginPath(); cx.arc(hx, hy, r, 0, 7); cx.fill();
    });
  }
  drawPuffs(X, Y, R, t);
  if (bat.z >= 0) drawBat(X, Y, R, d, t);
  if (festive.on && !calm) festive.snow(cx, w, h, t, .55 + live * .45, true, pal.snow, tilt.x, tilt.y);
  cx.globalAlpha = 1; drawNodes({X: X, Y: Y, R: R}, t, dt);
}
var raf = 0;
function wake() { if (!raf && !S.paused) { last = performance.now() / 1000; raf = requestAnimationFrame(draw); } }

/* приказы приложения: каждое поле необязательно */
window.vampnSky = function (o) {
  if (o.dark !== undefined) { pal = o.dark ? PAL.dark : PAL.light; document.body.style.background = pal.bg; }
  if (S.rest && o.rest === false) nextFly = now() + rnd(5, 9);
  ['rest', 'goal', 'busy', 'flow', 'live', 'lens', 'paused', 'y', 'h'].forEach(function (k) { if (o[k] !== undefined) S[k] = o[k]; });
  if (o.nodes) { if (o.nodes.length !== S.nodes.length) nodeSig = []; S.nodes = o.nodes; }
  if (o.fly) { flight(o.fly); if (o.fly === 'scare') hurt = 1; }
  if (o.flash) { flash = 1; wave([0, 0, 1], 1.3); }
  if (o.charge && !calm) { charges = charges.slice(-1); if (o.charge < 0) { wave([0, -.95, .31], 1.3); spinV -= 1.8; } charges.push({t0: now() + (o.charge < 0 ? .5 : 0), dir: o.charge, to: o.to}); }
  if (o.ping) S.nodes.forEach(function (n, i) { if (n.tag === o.ping && nodeSig[i]) { nodeSig[i].k = 0; nodeSig[i].ping = true; } });
  if (o.shield && !calm) rings = [now(), now() + .22];
  if (o.ripple) { wave([0, 0, 1], o.ripple); beat = Math.max(beat, .55); }
  if (o.aim) aim(o.aim[0], o.aim[1]);
  if (o.drag !== undefined) { dragging = true; spin += o.drag * .007; spinV = o.drag * .35; }
  if (o.drop) dragging = false;
  if (o.tap) { var G = place(innerWidth, innerHeight), x = (o.tap[0] - G.X) / G.R, y = (o.tap[1] - G.Y) / G.R, m = x * x + y * y;
    if (poke(x, y)) wave([clamp(x, -.7, .7), clamp(y, -.7, .7), .2], .6);
    else if (m < 1) { wave([x, y, Math.sqrt(1 - m)], 1); beat = Math.max(beat, .8); } }
  wake();
};
flight('in'); wake();
if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage('sky:ready');
})();
</script></body></html>`;
