/* eslint-env browser */
/* global puppet */
/* Лепит ёлку мехом и светом крылана (puppet.still3d). На телефоне не запускается: картинки готовит design/tree/build.js и кладёт в src/sky/treeArt.js. */
var TAU = Math.PI * 2, art = null, todo = 0, TV = 62, GV = 92, UP = 54, ID = [1, 0, 0, 0, 1, 0, 0, 0, 1], seed = 11, lamps = [], caps = [], STEPS = 7;
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function soft(k) { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); }
function rnd(a, b) { seed = seed * 16807 % 2147483647; return a + (b - a) * seed / 2147483647; }
/* ---- сама ёлка ---- как персонаж: несколько больших пухлых форм, его ворс, его блеск. hot - вариант в свете своих огоньков */
/* ярус - меховая юбка с круглыми лапами: x - сдвиг, y - край, R - радиус, H - высота, n - сколько лап, bend - куда загнута верхушка */
var FINE = 2.3, TIERS = [{x: 0, y: 17, R: 28, H: 44, n: 8, ph: .16, bend: 0}, {x: -1, y: 41, R: 22, H: 38, n: 7, ph: .5, bend: 1.5}, {x: .4, y: 64, R: 14.5, H: 35, n: 6, ph: -.12, bend: 12}];
function at(T, a, v) {
  var rr = T.R * .15, k = clamp(v / .62, 0, 1), q = clamp((v - .62) / .38, 0, 1), th = .9 - q * 3.3, r, y;
  if (v < .62) { r = (T.R + rr * Math.cos(.9)) * (k * .82 + .18 * k * k); y = T.H + (rr * Math.sin(.9) - T.H) * k; } else { r = (T.R + rr * Math.cos(th)) * (1 - soft((q - .72) / .28) * .8); y = rr * Math.sin(th); }
  var L = Math.pow(Math.abs(Math.cos(T.n * (a - T.ph) / 2)), .6), w = soft(k * 1.05 - .1), up = clamp(y / T.H, 0, 1); r = r * (1 + .20 * (L - .62) * w) + .35; y -= T.R * .17 * L * w;
  return [T.x + Math.sin(a) * r + T.bend * up * up, T.y + y, Math.cos(a) * r];
}
/* set 0 или 1 - только снежные шапки, через одну (соседние не попадают в чужую картинку), сама ёлка при этом их лишь заслоняет */
function fir(q, hot, set) {
  var snow = set !== undefined, later = []; if (snow) q.hide(true);
  seed = 11; lamps = []; var i, ink = hot ? [.16, .12, .02] : [.010, .055, .056], tip = hot ? [.62, .50, .16] : [.062, .345, .265], RUBY = [.62, .035, .075], GILT = [.86, .58, .20], PLUM = [.36, .13, .62], CREAM = [.86, .78, .74];
  function warm(c) { return hot ? c.map(function (v, n) { return v * 1.2 + [.12, .07, .01][n]; }) : c; }
  function ball(p, r, col, gloss) { q.paint(q.solid('ball', q.size(ID, r), p), 3, 0, 0, null, warm(col), gloss); }
  /* толстый короткий ствол */
  q.paint(q.tube([0, 5, 0], [0, 12, 0], [0, 26, 0], 7.6, 5.8, 0, 30), 0, .9, 7, hot ? [.16, .08, .03] : [.060, .030, .036], hot ? [.42, .24, .10] : [.215, .125, .115], 0, [0, -.5, 0]);
  TIERS.forEach(function (T, n) {
    q.skin('fir' + n, 18 * T.n, 30, function (a, v) { var p = at(T, a, v); return [p[0] * FINE, (p[1] - T.y) * FINE, p[2] * FINE]; }); q.fade(n < 2 ? -1 : -.2);
    q.paint(q.solid('fir' + n, q.size(ID, 1 / FINE), [0, T.y, 0]), 0, 2.1, 14, ink, tip.map(function (v) { return v * (.92 + n * .07); }), 0, [0, -.75, 0]); q.fade(0);
    /* снег на лапах: белый мех, как опушка на шубке; шапка сползает по лапе */
    for (i = 0; i < T.n; i++) { var a = T.ph + i / T.n * TAU; if (Math.cos(a) < -.2) continue; var p = at(T, a, .555), z = T.R * .0195 * [1, .62, .84, .7][(i * 3 + n) % 4]; q.mesh('firSnow', [[[0, 0, 0], [12, 4.6, 9]], [[-7, -1, 4], [6.5, 4, 7]], [[6, -1, 5], [7, 4, 8]], [[0, .8, -4], [8, 4, 6]]], 5, 16); if (snow && i % 2 === set) later.push([q.size(q.mul(q.rotY(a), q.rotX(.72)), z), [p[0] + Math.sin(a) * .3, p[1] + .6, p[2] + Math.cos(a) * .3], 14 * z + 2]); }
  });
  /* крупные шары висят между лапами, блеск как у его носа */
  [[0, 0, RUBY, 4.7], [0, -1, GILT, 4.3], [0, 1, PLUM, 4.4], [0, -2, PLUM, 3.8], [1, 0, GILT, 4], [1, -1, RUBY, 4.2], [1, 1, CREAM, 3.5], [1, -2, CREAM, 3.4], [2, 0, RUBY, 3.4], [2, -1, PLUM, 3.2]].forEach(function (e) {
    var T = TIERS[e[0]], a = T.ph + (e[1] + .5) / T.n * TAU, p = at(T, a, .70), r = e[3], c = [p[0] + Math.sin(a) * r * .55, p[1] - r * .55, p[2] + Math.cos(a) * r * .55]; ball(c, r, e[2], .9); ball([c[0], c[1] + r * .98, c[2]], r * .3, GILT, .6);
  });
  /* пухлая звезда на загнутой макушке */
  var U = TIERS[2], O = at(U, 0, 0), g; O = [O[0] + 2.6, O[1] + 3.4, 1.5]; for (i = 0; i < 5; i++) { g = i / 5 * TAU + .34; q.paint(q.tube([O[0], O[1], O[2]], [O[0] + Math.sin(g) * 3, O[1] + Math.cos(g) * 3, O[2] + .4], [O[0] + Math.sin(g) * 6.6, O[1] + Math.cos(g) * 6.6, O[2]], 3.7, 1.1, 0, 8), 3, 0, 0, null, warm([.98, .68, .22]), .8); }
  lamps.push([O[0], O[1], 0, .7, 3.4]);
  /* лампочки: немного и крупные; где стоят - помним, сияние рисуется поверх */
  TIERS.forEach(function (T, n) { for (i = 0; i < 7 - n * 2; i++) { var a = (i - (6 - n * 2) / 2) * (2.5 / (7 - n * 2)) + (n % 2 ? .2 : -.12), p = at(T, a, n < 2 ? .46 + .05 * (i % 2) : .26 + .16 * (i % 2)); p = [p[0] + Math.sin(a) * 1.6, p[1] + .8, p[2] + Math.cos(a) * 1.6]; q.paint(q.solid('ball', q.mul(q.size(ID, 1.6), [.85, 0, 0, 0, 1.2, 0, 0, 0, .85]), p), 3, 0, 0, null, hot ? [1.7, 1.35, .75] : [.80, .56, .28], .6); var w = 1 - p[2] / 416; lamps.push([p[0] / w, (p[1] - UP) / w + UP, rnd(0, TAU), rnd(.8, 1.9), 1.7]); } });
  if (snow) { q.hide(false); later.forEach(function (e) { q.paint(q.solid('firSnow', e[0], e[1]), 0, 1, 10, q.SNOW[0], q.SNOW[1], 0, [0, -.4, 0]); var p = e[1], w = 1 - p[2] / 416; caps.push({x: p[0] / w, y: (p[1] - UP) / w + UP, r: e[2] / w, set: set, k: rnd(.8, 1), v: rnd(.7, 1.3)}); }); caps.sort(function (a, b) { return b.y - a.y; }); }
}
/* ---- снег ---- бугры, пологие к краям; front - ближний гребень, он прикрывает низ корзины */
function drift(q, front) {
  q.mesh('drift', [[[0, -9, 0], [50, 9.5, 22]], [[-31, -9, 3], [23, 11.5, 15]], [[29, -9, 4], [27, 12.5, 16]], [[6, -11, 15], [30, 10, 13]], [[-14, -11, 14], [20, 10.5, 12]]], 7, 26);
  var C = [[.20, .145, .245], [.66, .60, .72]]; if (front) [[-13, .17, 9], [-4, .15, 14], [5, .19, 13], [14, .15, 8]].forEach(function (e) { q.cloth(q.solid('drift', [e[1], 0, 0, 0, e[1] * 1.15, 0, 0, 0, e[1]], [e[0], -2.5, e[2]]), .1, C); });
  else q.cloth(q.solid('drift', q.mul(q.rotX(.16), [1.35, 0, 0, 0, 1, 0, 0, 0, 1]), [0, 0, 0]), .1, C);
}
function sheet(px) { var c = document.createElement('canvas'); c.width = c.height = px; return c; }
/* c - круги на холсте в единицах картинки: v - её половина, y - середина */
function units(c, v, y) { var k = c.canvas.width / (v * 2); c.setTransform(k, 0, 0, k, c.canvas.width / 2, c.canvas.width / 2 + y * k); }
function patch(c, x, y, rx, ry, stops) { c.save(); c.translate(x, y); c.scale(1, ry / rx); var g = c.createRadialGradient(0, 0, 0, 0, 0, rx); stops.forEach(function (q) { g.addColorStop(q[0], 'rgba(' + q[1] + ')'); }); c.fillStyle = g; c.beginPath(); c.arc(0, 0, rx, 0, TAU); c.fill(); c.restore(); }
function build(k) {
  var P = window.puppet || puppet, S = Math.min(900, k * TV * 2 * 1.5), c, i; art = art || {}; todo++;
  if (todo === 1) { art.fir = P.still3d(S, TV, -UP, function (q) { fir(q, false); }); if (!art.fir) { todo = 99; return; }
    art.dim = sheet(art.fir.width); c = art.dim.getContext('2d'); c.drawImage(art.fir, 0, 0); c.globalCompositeOperation = 'source-in'; c.fillStyle = '#0d0410'; c.fillRect(0, 0, S, S); }
  else if (todo === 2) { /* свет огоньков: та же ёлка, освещённая ими, но только вокруг каждого */
    art.hot = P.still3d(S, TV, -UP, function (q) { fir(q, true); }); var m = sheet(art.hot.width); c = m.getContext('2d'); units(c, TV, UP); c.globalCompositeOperation = 'lighter'; lamps.forEach(function (q) { patch(c, q[0], -q[1], 8 + q[4] * 2, 8 + q[4] * 2, [[0, '255,255,255,.62'], [.25, '255,255,255,.26'], [1, '255,255,255,0']]); });
    c = art.hot.getContext('2d'); c.globalCompositeOperation = 'destination-in'; c.drawImage(m, 0, 0); }
  else if (todo === 3) { S = Math.min(1000, k * GV * 2 * 1.2); art.snow = P.still3d(S, GV, 0, function (q) { drift(q, false); }); c = art.snow.getContext('2d'); units(c, GV, 0);
    /* дальний снег: тот же сугроб без теней, растянутый вдоль всей земли */
    art.far = sheet(art.snow.width); var f = art.far.getContext('2d'); f.drawImage(art.snow, 0, 0); units(f, GV, 0); f.globalCompositeOperation = 'destination-in'; patch(f, 0, 0, 66, 15, [[0, '0,0,0,1'], [.35, '0,0,0,.8'], [.7, '0,0,0,.3'], [1, '0,0,0,0']]);
    /* тени на снегу: мягкая от всей ёлки, вправо от света кнопки, и плотная под корзиной; низ сугроба уходит в темноту */
    c.globalCompositeOperation = 'source-atop'; patch(c, 15, 2, 48, 6.5, [[0, '26,6,34,.80'], [.45, '26,6,34,.52'], [1, '26,6,34,0']]); patch(c, 3, 0, 23, 3.4, [[0, '10,1,14,.95'], [.62, '10,1,14,.75'], [1, '10,1,14,0']]);
    c.globalCompositeOperation = 'destination-in'; patch(c, 0, 0, 68, 16, [[0, '0,0,0,1'], [.4, '0,0,0,.95'], [.68, '0,0,0,.5'], [.88, '0,0,0,.12'], [1, '0,0,0,0']]); }
  else if (todo === 4) { art.lip = P.still3d(S = Math.min(1000, k * GV * 2 * 1.2), GV, 0, function (q) { drift(q, true); }); c = art.lip.getContext('2d'); units(c, GV, 0); c.globalCompositeOperation = 'destination-in'; patch(c, 0, 2, 26, 6, [[0, '0,0,0,1'], [.55, '0,0,0,.9'], [1, '0,0,0,0']]); }
  else if (todo < STEPS) { if (todo === 5) { caps = []; art.caps = []; } art.caps.push(P.still3d(S, TV, -UP, function (q) { fir(q, false, todo - 5); }) || art.fir); }
  else { art.puff = sheet(32); c = art.puff.getContext('2d'); patch(c, 16, 16, 16, 16, [[0, '250,247,255,.95'], [.4, '244,238,252,.6'], [1, '240,234,250,0']]); art.box = [0, 1, 2].map(function (i) { return P.still3d(Math.max(64, k * 100 * .15 * 3), 20, 2, function (q) { q.present(q.mul(q.rotX(.24), q.rotY([.5, -.45, .3][i])), [0, 0, 0], 1, i); }); });
    art.spark = sheet(32); c = art.spark.getContext('2d'); patch(c, 16, 16, 16, 16, [[0, '255,250,225,1'], [.14, '255,224,150,.7'], [.4, '255,190,100,.18'], [1, '255,170,80,0']]); }
}

/* всё сразу: картинки webp и места лампочек и снежных шапок */
function bake(k) {
  while (todo < STEPS) build(k);
  function out(c, q) { return c.toDataURL('image/webp', q); }
  function round(o) { return JSON.parse(JSON.stringify(o, function (n, v) { return typeof v === 'number' ? Math.round(v * 1000) / 1000 : v; })); }
  return JSON.stringify({fir: out(art.fir, .86), hot: out(art.hot, .8), snow: out(art.snow, .8), far: out(art.far, .7), lip: out(art.lip, .8), caps: art.caps.map(function (c) { return out(c, .84); }), box: art.box.map(function (c) { return out(c, .86); }), lamps: round(lamps), snowcaps: round(caps)});
}
