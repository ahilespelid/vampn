/**
 * Новогодняя ёлка главного экрана: стоит в глубине, справа за кнопкой VPN, в сугробе. Вставляется в skyHtml.ts.
 * Слеплена по фотографии владельца (плетёная корзина, шары, жёлуди, бусы, бородатый гномик на макушке), но из того же, из чего крылан:
 * мех, бархат, блеск и свет берутся у puppet.still3d. Объёмы рисуются один раз в картинки, дальше они только качаются и светятся.
 * VPN выключен - ёлка в полумраке и огоньки тлеют, включён - горит. Крылан носит к ней подарки (flight.ts, затея tree).
 * Обратных кавычек и ${} внутри быть не должно.
 */
export const treeJs = String.raw`
var tree = (function () {
var TAU = Math.PI * 2, art = null, todo = 0, show = 0, glow = 0, lean = 0, leanV = 0, gifts = [], last = null, SLOTS = [[-.31, .036], [-.49, .046], [.17, .050]];
/* единицы: высота ёлки 100, начало - на земле под стволом. TV, GV - половина картинки ёлки и сугроба, UP - середина картинки ёлки */
var TV = 62, GV = 92, UP = 54, ID = [1, 0, 0, 0, 1, 0, 0, 0, 1], seed = 11, lamps = [];
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function soft(k) { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); }
function rnd(a, b) { seed = seed * 16807 % 2147483647; return a + (b - a) * seed / 2147483647; }
function wide(y) { return 32 * Math.pow(clamp((95 - y) / 82, 0, 1), .86) + 1.5; }
function onto(y, a, k) { var r = wide(y) * (k || .92); return [Math.sin(a) * r, y, Math.cos(a) * r]; }

/* ---- сама ёлка ---- hot - вариант в свете своих огоньков */
function fir(q, hot) {
  seed = 11; lamps = []; var i, j, y, a, ink = hot ? [.10, .075, .012] : [.008, .030, .022], tip = hot ? [.52, .40, .11] : [.060, .190, .105];
  function ball(p, r, col, gloss) { q.paint(q.solid('ball', q.size(ID, r), p), 3, 0, 0, null, hot ? col.map(function (v, n) { return v * 1.15 + [.10, .06, .01][n]; }) : col, gloss); }
  /* корзина: ряды прутьев, переплетённые через один */
  for (j = 0; j < 6; j++) for (i = 0; i < 20; i++) { var R0 = 12.2 + j * .55, A = function (k) { var g = (i + k) / 20 * TAU, rr = R0 + ((i + j) % 2 ? .75 : -.15) * (k === .5 ? 1 : 0); return [Math.sin(g) * rr, 1 + j * 1.75, Math.cos(g) * rr]; }; if (Math.cos((i + .5) / 20 * TAU) > -.2) q.paint(q.tube(A(-.08), A(.5), A(1.08), 1, 1, 0, 6), 3, 0, 0, null, (i + j) % 2 ? [.40, .27, .17] : [.29, .185, .12], .12); }
  /* тёмная сердцевина и ветки ярусами: каждая от ствола наружу и вниз, с двумя боковыми */
  q.paint(q.tube([0, 25, 0], [0, 60, 0], [0, 96, 0], 14, 1, 0, 60), 0, 3, 5, [.004, .012, .012], [.016, .05, .036], 0, [0, -.5, 0]);
  for (j = 0; j < 17; j++) { y = 20 + 72 * Math.pow(j / 16, .92); var n = Math.round(8 + 10 * (1 - j / 16)); for (i = 0; i < n; i++) {
    a = (i + (j % 2) * .5 + rnd(-.22, .22)) / n * TAU; if (Math.cos(a) < -.45) continue; var r = wide(y) * rnd(.92, 1.10), s = Math.sin(a), c = Math.cos(a), th = .6 + .7 * (1 - j / 16), dip = r * rnd(.20, .30), at = function (k, side, dy) { return [s * r * k + c * side, y + r * .26 * (1 - k) - dip * k * k + dy, c * r * k - s * side]; }, tone = rnd(.8, 1.22), T = tip.map(function (v) { return v * tone; }), fr = rnd(0, 1) < .3 ? rnd(.2, .5) : .04, flow = [s * .8, -.12, c * .8];
    q.fade(1, hot ? 0 : fr); q.paint(q.tube(at(.05, 0, 0), at(.55, 0, .8), at(1, 0, 0), th, .25, 0, 20), 0, 2.7, 10, ink, T, 0, flow);
    if (j < 15) [[.34, .60, .80, .25], [.58, .78, .97, .17]].forEach(function (e) { [-1, 1].forEach(function (m) { q.paint(q.tube(at(e[0], 0, 0), at(e[1], m * r * e[3] * .5, .3), at(e[2], m * r * e[3], -.7), th * .7, .2, 0, 30), 0, 2.1, 8, ink, T, 0, flow); }); });
  } }
  q.fade(0);
  /* игрушки с его фотографии: красное, вишнёвое и бутылочное стекло, золото, жёлуди в бархатных шапочках, бархатные цветы, бусы */
  var RUBY = [.60, .035, .075], WINE = [.26, .02, .075], GLASS = [.025, .17, .085], GILT = [.74, .52, .22];
  for (i = 0; i < 52; i++) { y = 18 + 70 * Math.pow((i + .5) / 52, 1.2); a = Math.sin(i * 2.399) * 1.45 + rnd(-.12, .12); var p = onto(y - 2, a, 1.03), b = rnd(2.3, 3.3) * (1 - y / 230), k = i % 7;
    if (k === 3) { ball(p, b * .85, GILT, .5); q.cloth(q.solid('ball', q.mul(q.size(ID, b * .95), [1, 0, 0, 0, .62, 0, 0, 0, 1]), [p[0], p[1] + b * .55, p[2] + .1]), .1, [[.10, .01, .03], WINE]); }
    else if (k === 5 && y < 74) { for (j = 0; j < 7; j++) { var g = j / 7 * TAU, C = q.mul(q.rotY(a), q.mul(q.rotZ(g), q.rotX(-.35))), o = [C[3] * b * .95, C[4] * b * .95, C[5] * b * .95]; q.cloth(q.solid('ball', q.mul(q.size(C, b), [.42, 0, 0, 0, 1, 0, 0, 0, .2]), [p[0] + o[0], p[1] + o[1], p[2] + o[2]]), .05, [[.16, .005, .02], [.50, .02, .06]]); } ball([p[0] + Math.sin(a) * .8, p[1], p[2] + Math.cos(a) * .8], .6, GILT, .6); }
    else { ball(p, b, [RUBY, GILT, WINE, null, GLASS, null, RUBY][k] || RUBY, .75); ball([p[0], p[1] + b * 1.02, p[2]], b * .26, GILT, .5); } }
  [[-.55, 62], [.10, 47], [.62, 40], [-.28, 30]].forEach(function (d) { for (j = 0; j < 11; j++) { y = d[1] - j * 1.75; ball(onto(y, d[0] + Math.sin(j * .5) * .02, 1.07), .8, [.62, .03, .06], .5); } });
  /* гномик на макушке */
  var G = [.4, 96, 2], ivory = [[.40, .34, .30], [.90, .82, .70]]; q.cloth(q.solid('ball', q.mul(q.size(ID, 4), [.82, 0, 0, 0, 1, 0, 0, 0, .8]), G), .1, ivory); ball([G[0], G[1] + 5, G[2] + 1.6], 2.9, [.80, .50, .42], .15);
  q.paint(q.tube([G[0], G[1] + 2.6, G[2] + 3], [G[0], G[1] + .5, G[2] + 4.4], [G[0] - .3, G[1] - 2.6, G[2] + 3.6], 1.7, .3, .3, 8), 0, .6, 8, q.SNOW[0], q.SNOW[1], 0, [0, -.6, 0]);
  q.cloth(q.tube([G[0], G[1] + 7, G[2] + .4], [G[0], G[1] + 11.5, G[2]], [G[0] + 3.4, G[1] + 11, G[2]], 2.9, .5, 0, 8), .05, q.RED); q.paint(q.tube([G[0] - 2.4, G[1] + 7, G[2] + 1.8], [G[0], G[1] + 6.9, G[2] + 5], [G[0] + 2.4, G[1] + 7, G[2] + 1.8], .7, .7, 0, 5), 0, .5, 6, q.SNOW[0], q.SNOW[1]); q.paint(q.solid('ball', ID, [G[0] + 3.6, G[1] + 10.6, G[2]]), 0, .5, 6, q.SNOW[0], q.SNOW[1]);
  /* лампочки: где стоят - помним, сияние рисуется поверх */
  for (i = 0; i < 64; i++) { y = 17 + 75 * Math.pow((i + .5) / 64, 1.2); p = onto(y, Math.sin(i * 2.399 + 1) * 1.5, 1.04); ball(p, .5, hot ? [1.7, 1.35, .75] : [.72, .52, .26], .4); var w = 1 - p[2] / 416; lamps.push([p[0] / w, (p[1] - UP) / w + UP, rnd(0, TAU), rnd(.8, 1.9)]); }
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
    art.hot = P.still3d(S, TV, -UP, function (q) { fir(q, true); }); var m = sheet(art.hot.width); c = m.getContext('2d'); units(c, TV, UP); c.globalCompositeOperation = 'lighter'; lamps.forEach(function (q) { patch(c, q[0], -q[1], 9, 9, [[0, '255,255,255,.62'], [.25, '255,255,255,.26'], [1, '255,255,255,0']]); });
    c = art.hot.getContext('2d'); c.globalCompositeOperation = 'destination-in'; c.drawImage(m, 0, 0); }
  else if (todo === 3) { S = Math.min(1000, k * GV * 2 * 1.2); art.snow = P.still3d(S, GV, 0, function (q) { drift(q, false); }); c = art.snow.getContext('2d'); units(c, GV, 0);
    /* дальний снег: тот же сугроб без теней, растянутый вдоль всей земли */
    art.far = sheet(art.snow.width); var f = art.far.getContext('2d'); f.drawImage(art.snow, 0, 0); units(f, GV, 0); f.globalCompositeOperation = 'destination-in'; patch(f, 0, 0, 66, 15, [[0, '0,0,0,1'], [.35, '0,0,0,.8'], [.7, '0,0,0,.3'], [1, '0,0,0,0']]);
    /* тени на снегу: мягкая от всей ёлки, вправо от света кнопки, и плотная под корзиной; низ сугроба уходит в темноту */
    c.globalCompositeOperation = 'source-atop'; patch(c, 15, 2, 48, 6.5, [[0, '26,6,34,.80'], [.45, '26,6,34,.52'], [1, '26,6,34,0']]); patch(c, 3, 0, 23, 3.4, [[0, '10,1,14,.95'], [.62, '10,1,14,.75'], [1, '10,1,14,0']]);
    c.globalCompositeOperation = 'destination-in'; patch(c, 0, 0, 68, 16, [[0, '0,0,0,1'], [.4, '0,0,0,.95'], [.68, '0,0,0,.5'], [.88, '0,0,0,.12'], [1, '0,0,0,0']]); }
  else if (todo === 4) { art.lip = P.still3d(S = Math.min(1000, k * GV * 2 * 1.2), GV, 0, function (q) { drift(q, true); }); c = art.lip.getContext('2d'); units(c, GV, 0); c.globalCompositeOperation = 'destination-in'; patch(c, 0, 2, 26, 6, [[0, '0,0,0,1'], [.55, '0,0,0,.9'], [1, '0,0,0,0']]); }
  else { art.box = [0, 1, 2].map(function (i) { return P.still3d(Math.max(64, k * 100 * .15 * 3), 20, 2, function (q) { q.present(q.mul(q.rotX(.24), q.rotY([.5, -.45, .3][i])), [0, 0, 0], 1, i); }); });
    art.spark = sheet(32); c = art.spark.getContext('2d'); patch(c, 16, 16, 16, 16, [[0, '255,250,225,1'], [.14, '255,224,150,.7'], [.4, '255,190,100,.18'], [1, '255,170,80,0']]); }
}
/* где стоит: x - середина, y - земля, h - высота. n - кнопка VPN, ground - верх нижнего меню: ёлка растёт с него, справа от надписи под кнопкой, верхушка - рядом с кнопкой */
function spot(n, w, ground) {
  if (!n) return null; var edge = n.x + n.r * 1.84, y = Math.min(ground - 9, n.y + n.r * 2 + 125), h = clamp(Math.min((w - edge) / .63, y - n.y - n.r * .4), 88, 190); return {x: Math.min(edge + h * .27, w - h * .33), y: y, h: h};
}

/* o: t, dt, on - стоит ли сейчас, lit 0..1, night - тёмная тема, still - без движения, guest - крылан рядом {x, y, w}: от него тень на снегу */
function draw(c, T, o) {
  show += ((T && o.on && todo >= 5 ? 1 : 0) - show) * (o.still ? 1 : 1 - Math.exp(-o.dt * 3.2)); if (T) last = T; T = last; if (!T) return;
  if (todo < 5) { if (o.on) { var m = c.getTransform(); build(T.h / 100 * Math.hypot(m.a, m.b)); } return; } if (show < .01 || todo > 90) return;
  glow += (o.lit - glow) * (o.still ? 1 : 1 - Math.exp(-o.dt * 3)); var n = Math.max(1, Math.ceil(o.dt / .012)), d = o.dt / n; for (var i = 0; i < n; i++) { leanV += (-lean * 62 - leanV * 3.4) * d; lean += leanV * d; }
  var base = c.globalAlpha * soft(show); c.save(); c.imageSmoothingQuality = 'high'; c.globalAlpha = base; c.translate(T.x, T.y); c.scale(T.h / 100, T.h / 100);
  function put(im, v, y) { c.drawImage(im, -v, -v - y, v * 2, v * 2); }
  /* земля идёт под всей кромкой, к левому краю тает */
  c.globalAlpha = base * .62; c.drawImage(art.far, -GV * 3.1, -GV * .8 + 3, GV * 4.6, GV * 1.6); c.globalAlpha = base; put(art.snow, GV, 0); c.globalCompositeOperation = o.night ? 'lighter' : 'source-over'; patch(c, 0, 3, 40, 7, [[0, '255,176,90,' + (.05 + glow * .26)], [1, '255,150,70,0']]); c.globalCompositeOperation = 'source-over';
  if (o.guest) patch(c, o.guest.x / T.h * 100, 4, o.guest.w / T.h * 100, o.guest.w / T.h * 14, [[0, '14,2,18,' + .5 * o.guest.a], [1, '14,2,18,0']]);
  /* качается от корзины: верхушка сильнее */
  var sway = lean + (o.still ? 0 : Math.sin(o.t * .9) * .006); c.save(); c.transform(1, 0, -sway, 1, 0, 0); put(art.fir, TV, UP); if (o.night) { c.globalAlpha = base * (.36 - .26 * Math.min(1, glow)); put(art.dim, TV, UP); }
  c.globalCompositeOperation = 'lighter'; c.globalAlpha = base * clamp((.08 + glow * .66), 0, 1); put(art.hot, TV, UP);
  lamps.forEach(function (q) { var b = o.still ? .7 : .5 + .5 * Math.sin(o.t * q[3] + q[2]), r = (1.3 + 1.5 * b) * (.75 + glow * .5); c.globalAlpha = base * clamp((.16 + glow * .8) * (.3 + .7 * b), 0, 1); c.drawImage(art.spark, q[0] - r, -q[1] - r, r * 2, r * 2); });
  c.restore(); c.globalAlpha = base * .8; put(art.lip, GV, 0); c.globalAlpha = base;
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
  /* положили подарок: x, y - откуда падает, от подножия ёлки, в точках экрана */
  gift: function (x, y, t) { if (gifts.length < SLOTS.length) gifts.push({x: x, y: y, t: t}); }
};
})();
`;
