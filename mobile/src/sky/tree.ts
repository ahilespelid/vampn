/**
 * Новогодняя ёлка главного экрана: стоит в глубине, справа за кнопкой VPN, на заснеженном бугорке, с тенью. Вставляется в skyHtml.ts.
 * Картинка и места её огоньков - TREE_ART (treeArt.js собирает design/intro/build.js из design/tree). Ставится и убирается вместе с нарядом (festive).
 * VPN выключен - ёлка в полумраке и огоньки тлеют, включён - горит. Крылан носит к ней подарки (flight.ts, затея tree).
 * Обратных кавычек и ${} внутри быть не должно.
 */
export const treeJs = String.raw`
var tree = (function () {
var TAU = Math.PI * 2, img = null, dimmed = null, spark = null, show = 0, glow = 0, lean = 0, leanV = 0, gifts = [], last = null;
var WRAPS = [['#b3122b', '#ffd98a'], ['#1d6b46', '#f4e6c8'], ['#c9973a', '#8e1030']], SLOTS = [[.27, .035], [.11, .072], [-.25, .04]];
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function soft(k) { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); }
function load() {
  if (img || !window.TREE_ART) return; img = new Image();
  img.onload = function () {
    /* та же ёлка ночью: темнее, а левый бок и низ уходят в тень */
    dimmed = document.createElement('canvas'); dimmed.width = img.naturalWidth; dimmed.height = img.naturalHeight; var c = dimmed.getContext('2d'), w = dimmed.width, h = dimmed.height, g;
    c.drawImage(img, 0, 0); c.globalCompositeOperation = 'source-atop'; c.fillStyle = 'rgba(16,4,20,.46)'; c.fillRect(0, 0, w, h);
    g = c.createLinearGradient(0, h * .55, 0, h); g.addColorStop(0, 'rgba(10,2,12,0)'); g.addColorStop(1, 'rgba(10,2,12,.55)'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    spark = document.createElement('canvas'); spark.width = spark.height = 32; c = spark.getContext('2d'); g = c.createRadialGradient(16, 16, 0, 16, 16, 16); g.addColorStop(0, 'rgba(255,250,225,1)'); g.addColorStop(.18, 'rgba(255,222,140,.75)'); g.addColorStop(1, 'rgba(255,180,80,0)'); c.fillStyle = g; c.fillRect(0, 0, 32, 32);
  };
  img.src = TREE_ART.src;
}
/* где стоит: x - середина, y - земля, h - высота. n - кнопка VPN; ёлка чуть заходит за её край */
function spot(n, w) {
  if (!n) return null; var h = clamp(n.r * 2.2, 88, 128), x = Math.min(n.x + n.r + h * .36, w - h * .36);
  return {x: x, y: n.y + n.r * 2 - 4, h: h};
}
/* подарок: коробочка с лентой и бантом; s - сторона, i - какая обёртка. x, y - низ коробочки */
function box(c, x, y, s, i, a) {
  var q = WRAPS[i % WRAPS.length], h = s * .82, g; c.save(); c.translate(x, y); if (a) c.rotate(a);
  c.fillStyle = q[0]; c.fillRect(-s / 2, -h, s, h); g = c.createLinearGradient(-s / 2, 0, s / 2, 0); g.addColorStop(0, 'rgba(0,0,0,.34)'); g.addColorStop(.5, 'rgba(255,255,255,.10)'); g.addColorStop(1, 'rgba(0,0,0,.12)'); c.fillStyle = g; c.fillRect(-s / 2, -h, s, h);
  c.fillStyle = 'rgba(255,255,255,.14)'; c.fillRect(-s * .54, -h - s * .02, s * 1.08, s * .2); c.fillStyle = q[1]; c.fillRect(-s * .08, -h, s * .16, h); c.fillRect(-s / 2, -h * .56, s, s * .12);
  c.strokeStyle = q[1]; c.lineWidth = s * .09; c.beginPath(); c.ellipse(-s * .17, -h - s * .11, s * .16, s * .09, .5, 0, TAU); c.ellipse(s * .17, -h - s * .11, s * .16, s * .09, -.5, 0, TAU); c.stroke(); c.restore();
}
/* o: t, dt, on - стоит ли сейчас, lit 0..1, night - тёмная тема, still - без движения, guest - крылан рядом {x, y, w}: от него тень на снегу */
function draw(c, T, o) {
  show += ((T && o.on ? 1 : 0) - show) * (o.still ? 1 : 1 - Math.exp(-o.dt * 3.2)); if (T) last = T; T = last; if (!T || show < .01) return; load(); if (!dimmed) { if (!o.still) show = Math.min(show, .02); return; }
  glow += (o.lit - glow) * (o.still ? 1 : 1 - Math.exp(-o.dt * 3)); var n = Math.max(1, Math.ceil(o.dt / .012)), d = o.dt / n; for (var i = 0; i < n; i++) { leanV += (-lean * 62 - leanV * 3.4) * d; lean += leanV * d; }
  var h = T.h, w = h * dimmed.width / dimmed.height, base = c.globalAlpha * soft(show), g; c.save(); c.globalAlpha = base; c.translate(T.x, T.y);
  /* бугорок: тёмная земля, на ней снег; края сходят на нет, свет от огоньков лежит на снегу */
  function patch(x, y, rx, ry, stops) { c.save(); c.translate(x, y); c.scale(1, ry / rx); g = c.createRadialGradient(0, 0, 0, 0, 0, rx); stops.forEach(function (q) { g.addColorStop(q[0], 'rgba(' + q[1] + ')'); }); c.fillStyle = g; c.fillRect(-rx, -rx, rx * 2, rx * 2); c.restore(); }
  patch(0, h * .055, h * .74, h * .135, o.night ? [[0, '30,12,20,.95'], [.62, '26,9,17,.8'], [1, '16,4,12,0']] : [[0, '150,120,132,.55'], [.6, '160,130,142,.35'], [1, '170,140,152,0']]);
  /* сугроб: гребень неровный, сверху светлее, книзу уходит в тень, к краям тает */
  var ridge = [[-.72, .03], [-.5, -.018], [-.3, -.052], [-.08, -.035], [.14, -.03], [.34, -.058], [.54, -.02], [.74, .032]]; c.save(); c.beginPath(); c.moveTo(-h * .8, h * .06); ridge.forEach(function (q, i) { var e = ridge[i + 1] || [.8, .06]; c.quadraticCurveTo(q[0] * h, q[1] * h, (q[0] + e[0]) / 2 * h, (q[1] + e[1]) / 2 * h); }); c.quadraticCurveTo(h * .5, h * .125, 0, h * .125); c.quadraticCurveTo(-h * .5, h * .125, -h * .8, h * .06); c.closePath(); c.clip();
  patch(0, h * .02, h * .74, h * .15, o.night ? [[0, '206,188,212,.95'], [.45, '160,136,166,.86'], [.76, '104,74,104,.5'], [1, '70,36,62,0']] : [[0, '255,255,255,1'], [.55, '250,246,250,.95'], [1, '236,226,234,0']]);
  g = c.createLinearGradient(0, -h * .05, 0, h * .125); g.addColorStop(0, 'rgba(60,24,58,0)'); g.addColorStop(.45, 'rgba(60,24,58,' + (o.night ? .12 : .02) + ')'); g.addColorStop(1, 'rgba(24,6,26,' + (o.night ? .8 : .16) + ')'); c.fillStyle = g; c.fillRect(-h, -h * .08, h * 2, h * .24);
  /* снег искрится */
  for (i = 0; i < 16; i++) { var gx = Math.sin(i * 2.4) * .55 * h, gy = (.015 + .06 * ((i * .37) % 1)) * h; c.globalAlpha = base * (.25 + .6 * Math.pow(o.still ? .5 : .5 + .5 * Math.sin(o.t * 1.3 + i * 1.9), 3)); c.fillStyle = '#fff'; c.fillRect(gx, gy, 1, 1); } c.globalAlpha = base; c.restore();
  patch(h * .02, h * .008, h * .5, h * .08, [[0, '255,196,110,' + (.10 + glow * .5)], [1, '255,170,90,0']]);
  /* тень: плотная под корзиной и мягкая, от света кнопки - вправо */
  patch(h * .17, h * .028, h * .42, h * .055, [[0, '14,2,14,' + (o.night ? .66 : .3)], [.5, '14,2,14,' + (o.night ? .4 : .16)], [1, '14,2,14,0']]);
  patch(0, h * .004, h * .22, h * .034, [[0, '8,0,8,.85'], [.7, '8,0,8,.6'], [1, '8,0,8,0']]);
  if (o.guest) patch(o.guest.x, h * .03, o.guest.w, o.guest.w * .16, [[0, '10,0,10,' + .5 * o.guest.a], [1, '10,0,10,0']]);
  /* сама ёлка качается от корзины: верхушка сильнее */
  var sway = lean + (o.still ? 0 : Math.sin(o.t * .9) * .006); c.save(); c.transform(1, 0, -sway, 1, 0, 0); c.imageSmoothingQuality = 'high';
  c.drawImage(dimmed, -w / 2, -h + h * .012, w, h); c.globalAlpha = base * (o.night ? .16 + glow * .8 : .7 + glow * .3); c.drawImage(img, -w / 2, -h + h * .012, w, h);
  if (o.night) c.globalCompositeOperation = 'lighter';
  TREE_ART.lights.forEach(function (q, i) { var b = o.still ? .7 : .5 + .5 * Math.sin(o.t * (1.1 + i % 5 * .23) + i * 2.3), r = h * (.020 + .014 * b) * (.8 + glow * .5); c.globalAlpha = base * (.22 + glow * .78) * (.35 + .65 * b); c.drawImage(spark, (q[0] - .5) * w - r, (q[1] - 1) * h - r, r * 2, r * 2); });
  c.restore(); c.globalAlpha = base;
  /* подарки под ёлкой: упал, подпрыгнул, лёг */
  gifts.forEach(function (q, i) {
    var s = h * .115, k = o.still ? 1 : clamp((o.t - q.t) / .55, 0, 1), x = SLOTS[i][0] * h, y = SLOTS[i][1] * h, up = Math.abs(Math.cos(k * k * 4.71)) * (1 - k) * (y - q.y); c.save();
    patch(x + s * .12, y, s * .8, s * .2, [[0, '8,0,8,' + .6 * k], [1, '8,0,8,0']]); c.restore(); box(c, q.x + (x - q.x) * soft(k * 1.4), y - up, s, i, 0);
  });
  c.restore();
}
return {
  spot: spot, draw: draw, box: box, count: function () { return gifts.length; }, full: SLOTS.length,
  /* тронули ветку: f - насколько и в какую сторону */
  nudge: function (f) { leanV += f; },
  /* положили подарок: x, y - откуда падает, от подножия ёлки, в точках экрана */
  gift: function (x, y, t) { if (gifts.length < SLOTS.length) gifts.push({x: x, y: y, t: t}); }
};
})();
`;
