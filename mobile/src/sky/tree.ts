/**
 * Новогодняя ёлка главного экрана: стоит в глубине, справа за кнопкой VPN, в сугробе. Вставляется в skyHtml.ts.
 * Из того же мультфильма, что крылан: три пухлых меховых яруса с круглыми лапами, загнутая макушка, крупные блестящие шары, звезда. Мелочи и
 * фотографической хвои нет намеренно: владелец просил стиль самого персонажа. Ворс той же толщины, что у него (FINE), мех, бархат, блеск и свет берутся у puppet.still3d. Объёмы рисуются один раз в картинки, дальше они только качаются и светятся.
 * Огоньки тлеют, пока не включён VPN или пока крылан не ударит по ёлке крылом (light): после этого она горит всегда. Крылан носит к ней подарки (flight.ts, затея tree).
 * Снег на лапах - отдельный слой: у каждой шапки свой размер, она растёт под снегопадом (grow), а от тряски съезжает комом и рассыпается (shed).
 * Обратных кавычек и ${} внутри быть не должно.
 */
export const treeJs = String.raw`
var tree = (function () {
var TAU = Math.PI * 2, art = null, todo = 0, show = 0, glow = 0, bow = 0, lean = 0, leanV = 0, gifts = [], last = null, SLOTS = [[-.28, .040], [-.06, .058], [.17, .050]];
/* единицы: высота ёлки 100, начало - на земле под стволом. TV, GV - половина картинки ёлки и сугроба, UP - середина картинки ёлки */
var TV = 62, GV = 92, UP = 54, ID = [1, 0, 0, 0, 1, 0, 0, 0, 1], seed = 11, lamps = [], caps = [], lumps = [], dust = [], fire = -1, STEPS = 7;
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
/* по одной картинке за кадр, чтобы экран не споткнулся */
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
/* где стоит: x - середина, y - земля, h - высота. n - кнопка VPN, ground - верх нижнего меню: ёлка растёт с него, справа от надписи под кнопкой, верхушка - рядом с кнопкой; 126 - край счётчика «Отправлено» */
function spot(n, w, ground) {
  if (!n) return null; n = {x: n.x, y: n.y - 8, r: n.r + 8}; /* воздух вокруг кнопки */ var edge = n.x + n.r * 1.84, y = Math.min(ground - 9, n.y + n.r * 2 + 125), h = clamp(Math.min((w - edge) / .63, y - n.y - n.r * .4), 88, 190); return {x: Math.min(Math.max(edge + h * .27, n.x + 126 + h * .32), w - h * .33), y: y, h: h};
}

/* ---- снег на лапах ---- */
function puff(x, y, n, f) { for (var i = 0; i < n && dust.length < 170; i++) dust.push({x: x + ran(-3, 3), y: y + ran(-1.5, 1.5), vx: ran(-1, 1) * 11 * f, vy: ran(-9, 4) * f, r: ran(.7, 2.1), age: 0, life: ran(.7, 1.5)}); }
function ran(a, b) { return a + Math.random() * (b - a); }
function drop(q, late) { if (q.k < .12) return; lumps.push({cap: q, k: q.k, x: 0, y: 0, vx: (q.x < 0 ? -1 : 1) * ran(2, 9), vy: 0, turn: ran(-1.4, 1.4), a: 0, late: late}); }
function grow(dt) {
  caps.forEach(function (q) { q.k = Math.min(1, q.k + dt * q.v / 75); });
  lumps = lumps.filter(function (e) {
    if (e.late > 0) { e.late -= dt; if (e.late <= 0) { e.k = e.cap.k; e.cap.k = 0; puff(e.cap.x, e.cap.y, 5, .7); } return true; }
    e.vy += 105 * dt; e.x += e.vx * dt; e.y += e.vy * dt; e.a += e.turn * dt; e.k *= Math.exp(-dt * .9); if (Math.random() < dt * 16) puff(e.cap.x + e.x, e.cap.y - e.y, 1, .4);
    if (e.cap.y - e.y > 1) return true; puff(e.cap.x + e.x, 1.5, 7, 1.1); return false; });
  dust = dust.filter(function (p) { p.age += dt; p.vx *= Math.exp(-dt * 1.6); p.vy += 26 * dt; p.vy *= Math.exp(-dt * 1.3); p.x += p.vx * dt; p.y = Math.max(0, p.y - p.vy * dt); return p.age < p.life; });
}
/* кусок картинки со своей шапкой: s - размер, x, y - куда съехала */
function cap(c, q, s, x, y, a) { var im = art.caps[q.set], k = im.width / (TV * 2), h = q.r; c.save(); c.translate(q.x + x, -q.y + h * .35 + y); if (a) c.rotate(a); c.scale(s, s); c.drawImage(im, (q.x + TV - h) * k, (UP + TV - q.y - h) * k, h * 2 * k, h * 2 * k, -h, -h * 1.35, h * 2, h * 2); c.restore(); }

/* o: t, dt, on - стоит ли сейчас, lit 0..1, night - тёмная тема, still - без движения, load 0..1 - крылан сидит на макушке: ёлка под ним гнётся и проседает */
function draw(c, T, o) {
  show += ((T && o.on && todo >= STEPS ? 1 : 0) - show) * (o.still ? 1 : 1 - Math.exp(-o.dt * 3.2)); if (T) last = T; T = last; if (!T) return;
  if (todo < STEPS) { if (o.on) { var m = c.getTransform(); build(T.h / 100 * Math.hypot(m.a, m.b)); } return; } if (show < .01 || todo > 90) return;
  var burn = fire < 0 ? 0 : o.still ? 1 : soft((o.t - fire) / 1.1); glow += (Math.max(o.lit, burn) - glow) * (o.still ? 1 : 1 - Math.exp(-o.dt * 3)); if (!o.still) for (var left = Math.min(o.dt, .1); left > 0; left -= .02) grow(Math.min(.02, left)); var n = Math.max(1, Math.ceil(o.dt / .012)), d = o.dt / n; for (var i = 0; i < n; i++) { leanV += ((-.15 * o.load - lean) * 62 - leanV * 3.4) * d; lean += leanV * d; }
  var base = c.globalAlpha * soft(show); c.save(); c.imageSmoothingQuality = 'high'; c.globalAlpha = base; c.translate(T.x, T.y); c.scale(T.h / 100, T.h / 100);
  function put(im, v, y) { c.drawImage(im, -v, -v - y, v * 2, v * 2); }
  /* земля идёт под всей кромкой, к левому краю тает */
  c.globalAlpha = base * .62; c.drawImage(art.far, -GV * 3.1, -GV * .8 + 3, GV * 4.6, GV * 1.6); c.globalAlpha = base; put(art.snow, GV, 0); c.globalCompositeOperation = o.night ? 'lighter' : 'source-over'; patch(c, 0, 3, 40, 7, [[0, '255,176,90,' + (.05 + glow * .26)], [1, '255,150,70,0']]); c.globalCompositeOperation = 'source-over';
  /* качается от корзины: верхушка сильнее */
  var sway = lean + (o.still ? 0 : Math.sin(o.t * .9) * .006); c.save(); bow += (o.load - bow) * (1 - Math.exp(-o.dt * 40)); c.transform(1 + bow * .05, 0, -sway, 1 - bow * .10, 0, 0); put(art.fir, TV, UP); caps.forEach(function (q) { if (q.k > .02) { c.globalAlpha = base * clamp(q.k * 5, 0, 1); cap(c, q, .3 + .7 * Math.pow(q.k, .7), 0, 0, 0); } }); c.globalAlpha = base; if (o.night) { c.globalAlpha = base * (.18 - .16 * Math.min(1, glow)); put(art.dim, TV, UP); }
  c.globalCompositeOperation = 'lighter'; c.globalAlpha = base * clamp((.08 + glow * .66), 0, 1); put(art.hot, TV, UP);
  lamps.forEach(function (q) { /* зажигаются волной от места удара */ var mine = Math.max(o.lit, fire < 0 ? 0 : o.still ? 1 : soft((o.t - fire) * 2.6 - Math.hypot(q[0] + 25, q[1] - 40) / 38)), G = Math.min(glow, mine) + Math.max(0, mine - glow) * .7, b = o.still ? .7 : .5 + .5 * Math.sin(o.t * q[3] + q[2]), r = (1.3 + 1.5 * b) * (.75 + glow * .5) * q[4]; c.globalAlpha = base * clamp((.16 + G * .8) * (.3 + .7 * b), 0, 1); c.drawImage(art.spark, q[0] - r, -q[1] - r, r * 2, r * 2); });
  c.restore(); c.globalCompositeOperation = 'source-over'; c.globalAlpha = base; lumps.forEach(function (e) { if (e.late <= 0) cap(c, e.cap, .3 + .7 * Math.pow(e.k, .7), e.x + sway * e.cap.y, e.y, e.a); });
  dust.forEach(function (p) { var k = p.age / p.life, r = p.r * (1 + k); c.globalAlpha = base * (1 - k * k) * .9; c.drawImage(art.puff, p.x - r, -p.y - r, r * 2, r * 2); });
  c.globalAlpha = base * .8; put(art.lip, GV, 0); c.globalAlpha = base;
  /* подарки под ёлкой: упал, подпрыгнул, лёг и чуть утонул в снегу */
  gifts.map(function (q, i) { return [q, i]; }).sort(function (a, b) { return SLOTS[a[1]][1] - SLOTS[b[1]][1]; }).forEach(function (e) {
    var q = e[0], i = e[1], s = 13, k = o.still ? 1 : clamp((o.t - q.t) / .55, 0, 1), x = SLOTS[i][0] * 100, y = SLOTS[i][1] * 100, x0 = q.x / T.h * 100, y0 = q.y / T.h * 100, up = Math.abs(Math.cos(k * k * 4.71)) * (1 - k) * (y - y0), X = x0 + (x - x0) * soft(k * 1.4);
    patch(c, X + 2.2, y - .3, s * .85, s * .2, [[0, '16,3,22,' + .8 * k], [.5, '16,3,22,' + .5 * k], [1, '16,3,22,0']]); c.drawImage(art.box[i], X - s, y - up - s * 1.42, s * 2, s * 2);
  });
  c.restore();
}
return {
  spot: spot, draw: draw, count: function () { return gifts.length; }, full: SLOTS.length,
  /* тронули ветку: f - насколько и в какую сторону */
  nudge: function (f) { leanV += f; },
  /* крылан ударил крылом: загорелась и больше не гаснет */
  light: function (t) { if (fire < 0) fire = t; },
  /* стряхнули снег: k 0..1 - какая доля шапок сверху вниз уже должна была упасть; side - задели только ветки с этой стороны */
  shed: function (k, side) { caps.forEach(function (q, i) { if (side ? q.x * side > 14 && q.y > 25 && q.y < 60 : i < Math.ceil(caps.length * k)) drop(q, ran(.01, .28)); }); },
  lean: function () { return lean; }, snow: function () { return caps.length ? caps.reduce(function (s, q) { return s + q.k; }, 0) / caps.length : 0; },
  /* положили подарок: x, y - откуда падает, от подножия ёлки, в точках экрана */
  gift: function (x, y, t) { if (gifts.length < SLOTS.length) gifts.push({x: x, y: y, t: t}); }
};
})();
`;
