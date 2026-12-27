/**
 * Новогодняя ёлка главного экрана: стоит в глубине, справа за кнопкой VPN, в сугробе. Вставляется в skyHtml.ts.
 * Из того же мультфильма, что крылан: три пухлых меховых яруса с круглыми лапами, загнутая макушка, крупные блестящие шары, звезда. Мелочи и
 * фотографической хвои нет намеренно: владелец просил стиль самого персонажа. Ворс той же толщины, что у него (FINE), мех, бархат, блеск и свет берутся у puppet.still3d. Картинки готовятся заранее (design/tree/build.js), здесь они только качаются и светятся.
 * Огоньки тлеют, пока не включён VPN или пока крылан не ударит по ёлке крылом (light): после этого она горит всегда. Крылан носит к ней подарки (flight.ts, затея tree).
 * Снег на лапах - отдельный слой: у каждой шапки свой размер, она растёт под снегопадом (grow), а от тряски съезжает комом и рассыпается (shed).
 * Обратных кавычек и ${} внутри быть не должно.
 */
export const treeJs = String.raw`
var tree = (function () {
var TAU = Math.PI * 2, art = null, show = 0, glow = 0, bow = 0, lean = 0, leanV = 0, gifts = [], last = null, SLOTS = [[-.28, .040], [-.06, .058], [.17, .050]];
/* единицы: высота ёлки 100, начало - на земле под стволом. TV, GV - половина картинки ёлки и сугроба, UP - середина картинки ёлки */
var TV = 62, GV = 92, UP = 54, lamps = [], caps = [], lumps = [], dust = [], fire = -1;
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function soft(k) { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); }

function sheet(px) { var c = document.createElement('canvas'); c.width = c.height = px; return c; }
/* c - круги на холсте в единицах картинки: v - её половина, y - середина */
function units(c, v, y) { var k = c.canvas.width / (v * 2); c.setTransform(k, 0, 0, k, c.canvas.width / 2, c.canvas.width / 2 + y * k); }
function patch(c, x, y, rx, ry, stops) { c.save(); c.translate(x, y); c.scale(1, ry / rx); var g = c.createRadialGradient(0, 0, 0, 0, 0, rx); stops.forEach(function (q) { g.addColorStop(q[0], 'rgba(' + q[1] + ')'); }); c.fillStyle = g; c.beginPath(); c.arc(0, 0, rx, 0, TAU); c.fill(); c.restore(); }
/* картинки готовы заранее (treeArt.js): телефон их только раскрывает, по одной и в стороне, поэтому экран не замирает */
var NAMES = ['fir', 'hot', 'snow', 'far', 'lip', 'caps0', 'caps1', 'box0', 'box1', 'box2'], pics = {}, wait = 0, queue = [];
/* раскрытая картинка перекладывается на свой лист, по одной за раз: иначе телефон раскрывал бы все разом в миг, когда ёлка появляется */
function copy(im) { var c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; c.getContext('2d').drawImage(im, 0, 0); return c; }
function next() { queue[0](); queue.shift(); if (queue.length) setTimeout(next, 60); }
function load() {
  if (wait || typeof TREE_ART === 'undefined') return; wait = NAMES.length; lamps = TREE_ART.lamps;
  NAMES.forEach(function (n) { var im = new Image(), m = /^(caps|box)(\d)$/.exec(n); function done() { queue.push(function () { pics[n] = im.width ? copy(im) : im; if (!--wait) ready(); }); if (queue.length === 1) setTimeout(next, 60); } im.onerror = function () { wait = -1; }; im.src = m ? TREE_ART[m[1]][m[2]] : TREE_ART[n]; if (im.decode) im.decode().then(done, im.onerror); else im.onload = done; });
}
function ready() {
  var c; art = {fir: pics.fir, hot: pics.hot, snow: pics.snow, far: pics.far, lip: pics.lip, caps: [pics.caps0, pics.caps1], box: [pics.box0, pics.box1, pics.box2]}; caps = TREE_ART.snowcaps.map(function (q) { return {x: q.x, y: q.y, r: q.r, set: q.set, k: q.k, v: q.v}; });
  art.dim = sheet(256); c = art.dim.getContext('2d'); c.drawImage(art.fir, 0, 0, 256, 256); c.globalCompositeOperation = 'source-in'; c.fillStyle = '#0d0410'; c.fillRect(0, 0, 256, 256);
  art.puff = sheet(32); c = art.puff.getContext('2d'); patch(c, 16, 16, 16, 16, [[0, '250,247,255,.95'], [.4, '244,238,252,.6'], [1, '240,234,250,0']]);
  art.spark = sheet(32); c = art.spark.getContext('2d'); patch(c, 16, 16, 16, 16, [[0, '255,250,225,1'], [.14, '255,224,150,.7'], [.4, '255,190,100,.18'], [1, '255,170,80,0']]);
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
  show += ((T && o.on && art ? 1 : 0) - show) * (o.still ? 1 : 1 - Math.exp(-o.dt * 3.2)); if (T) last = T; T = last; if (!T) return;
  if (!art) { load(); return; } if (show < .01) return;
  var burn = fire < 0 ? 0 : o.still ? 1 : soft((o.t - fire) / 1.1); glow += (Math.max(o.lit, burn) - glow) * (o.still ? 1 : 1 - Math.exp(-o.dt * 3)); if (!o.still) for (var left = Math.min(o.dt, .1); left > 0; left -= .02) grow(Math.min(.02, left)); var n = Math.max(1, Math.ceil(o.dt / .012)), d = o.dt / n; for (var i = 0; i < n; i++) { leanV += ((-.15 * o.load - lean) * 62 - leanV * 3.4) * d; lean += leanV * d; }
  var base = c.globalAlpha * soft(show); c.save(); c.globalAlpha = base; c.translate(T.x, T.y); c.scale(T.h / 100, T.h / 100);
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
  spot: spot, draw: draw, load: load, count: function () { return gifts.length; }, full: SLOTS.length,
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
