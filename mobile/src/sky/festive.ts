/**
 * Новогодний наряд крылана: колпак, шарф, гирлянда на крыльях и снег. Один на заставку и на живой шар:
 * последний кадр заставки должен совпасть с шаром под ней.
 * В skyHtml.ts вставляется при запуске, в заставку - сборкой mobile/design/intro/build.js (после правки пересобрать).
 * Сам надевается 15 декабря и снимается после 14 января по часам устройства.
 * Координаты - контура крылана (WING и BODY): середина тела x = 120, глаза y = 34. Обратных кавычек и ${} внутри быть не должно.
 */
export const festiveJs = String.raw`
var festive = (function () {
var TAU = Math.PI * 2, BULBS = ['255,76,92', '255,205,96', '92,226,150', '110,186,255', '255,142,214'];
/* гирлянда висит на переднем крае крыла: от плеча через кисть к кончику */
var HOOKS = [[104, 51], [87, 32], [69, 23], [47, 21], [26, 26], [10, 38]], wire = [], glows = null, flakes = [];
for (var i = 0; i < HOOKS.length - 1; i++) for (var k = 0; k < 6; k++) { var u = k / 6, a = HOOKS[i], b = HOOKS[i + 1];
  wire.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u + Math.sin(Math.PI * u) * (i > 3 ? 5 : 8), k % 2 ? 1 : 0]); }
wire.push([HOOKS[5][0], HOOKS[5][1], 0]);
for (i = 0; i < 84; i++) flakes.push({x: Math.random(), y: Math.random(), z: .3 + Math.pow(Math.random(), 2) * 1.5, o: Math.random() * TAU});
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function season(d) { var m = d.getMonth(), n = d.getDate(); return (m === 11 && n >= 15) || (m === 0 && n <= 14); }
function glow(n) {
  if (!glows) glows = BULBS.map(function (ink) { var c = document.createElement('canvas'), g, r; c.width = c.height = 48; g = c.getContext('2d'); r = g.createRadialGradient(24, 24, 0, 24, 24, 24);
    r.addColorStop(0, 'rgba(' + ink + ',.85)'); r.addColorStop(.3, 'rgba(' + ink + ',.32)'); r.addColorStop(1, 'rgba(' + ink + ',0)'); g.fillStyle = r; g.fillRect(0, 0, 48, 48); return c; });
  return glows[n];
}
/* bend - куда сгиб крыла увёл точку контура; lit - горит ли гирлянда (0..1); run - огонёк бежит, пока VPN включается */
function lights(c, m, bend, t, lit, run) {
  var p = wire.map(function (q) { return bend(m, q[0], q[1]); });
  c.save(); c.lineWidth = .7; c.lineCap = c.lineJoin = 'round'; c.strokeStyle = 'rgba(126,168,132,.75)'; c.beginPath();
  p.forEach(function (q, i) { if (i) c.lineTo(q[0], q[1]); else c.moveTo(q[0], q[1]); }); c.stroke();
  var n = 0;
  wire.forEach(function (q, i) {
    if (!q[2]) return;
    var id = n++, ink = id % BULBS.length, x = p[i][0], y = p[i][1] + 1.6, on = lit * (.62 + .38 * Math.sin(t * 2.6 + id * 2.1 + m)), chase = run * Math.pow(.5 + .5 * Math.sin(t * 9 - id * .8), 4), k = clamp(Math.max(on, chase), 0, 1);
    if (k > .03) { var a = c.globalAlpha, r = 6 + k * 5; c.globalAlpha = a * k; c.drawImage(glow(ink), x - r, y - r, r * 2, r * 2); c.globalAlpha = a; }
    c.fillStyle = 'rgba(' + BULBS[ink] + ',' + (.42 + .58 * k) + ')'; c.beginPath(); c.ellipse(x, y, 1.5, 2.1, 0, 0, TAU); c.fill();
    if (k > .3) { c.fillStyle = 'rgba(255,255,255,' + k * .8 + ')'; c.beginPath(); c.arc(x, y - .3, .7, 0, TAU); c.fill(); }
  });
  c.restore();
}
/* полосатый шарф: петля под подбородком и конец, который относит в сторону; a - угол этого конца */
function scarf(c, a) {
  var ex = 126 + Math.sin(a) * 23, ey = 57 + Math.cos(a) * 23, mx = 127.5 + Math.sin(a * .4) * 11, my = 57 + Math.cos(a * .4) * 11;
  function band(w, path) { c.lineCap = 'butt'; c.setLineDash([]); c.lineWidth = w + 1.2; c.strokeStyle = '#1a060c'; path(); c.stroke(); c.lineWidth = w; c.strokeStyle = '#f6e9e0'; path(); c.stroke(); c.setLineDash([3.2, 3.6]); c.strokeStyle = '#c9182f'; path(); c.stroke(); c.setLineDash([]); }
  c.save();
  band(6.4, function () { c.beginPath(); c.moveTo(126, 56); c.quadraticCurveTo(mx, my, ex, ey); });
  var dx = ex - mx, dy = ey - my, l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
  c.strokeStyle = '#f6e9e0'; c.lineWidth = .8; for (var i = -2; i <= 2; i++) { c.beginPath(); c.moveTo(ex - dy * i * 1.35, ey + dx * i * 1.35); c.lineTo(ex - dy * i * 1.6 + dx * 3, ey + dx * i * 1.6 + dy * 3); c.stroke(); }
  band(6.6, function () { c.beginPath(); c.moveTo(108.6, 52); c.quadraticCurveTo(120, 60.5, 131.4, 52); });
  c.restore();
}
/* колпак между ушами; f от -1 до 1 - куда свесился кончик */
function hat(c, f) {
  f = clamp(f, -1, 1);
  var s = f * f, x = 120 + 21 * f, y = -15 + 17 * s, g = c.createLinearGradient(109, 0, 131, 4), i;
  c.save(); c.lineJoin = 'round';
  g.addColorStop(0, '#f0304a'); g.addColorStop(.55, '#cf1430'); g.addColorStop(1, '#8c0a20'); c.fillStyle = g; c.strokeStyle = '#2a040c'; c.lineWidth = .9;
  c.beginPath(); c.moveTo(110, 23); c.bezierCurveTo(111, 6, 116 + (f > 0 ? 8 : 7) * f, f > 0 ? -8 - 4 * s : -8 + 8 * s, x, y); c.bezierCurveTo(124 + (f > 0 ? 7 : 8) * f, f > 0 ? -8 + 8 * s : -8 - 4 * s, 129, 6, 130, 23); c.closePath(); c.fill(); c.stroke();
  c.strokeStyle = 'rgba(70,4,18,.5)'; c.lineWidth = 1; c.beginPath(); c.moveTo(120 + 6 * f, 1); c.quadraticCurveTo(120 + 8 * f, 7, 120 + 5 * f, 12); c.stroke();
  /* опушка и помпон: сначала тень, сверху белый пух */
  [['#c9b3b4', .8], ['#fff6f0', 0]].forEach(function (q) {
    c.fillStyle = q[0]; for (i = 0; i < 9; i++) { var v = (i - 4) / 4; c.beginPath(); c.arc(120 + v * 11.6, 23.4 - v * v * 1.3 + q[1], 2.7 + (i % 2) * .4 - q[1] * .1, 0, TAU); c.fill(); }
    c.beginPath(); for (i = 0; i < 8; i++) { var w = i * TAU / 8; c.moveTo(x, y); c.arc(x + Math.cos(w) * 2.3, y + Math.sin(w) * 2.3 + q[1], 2.1, 0, TAU); } c.fill();
  });
  c.restore();
}
/* снег: near - хлопья перед крыланом, иначе за ним; many от 0 до 1 - насколько густо */
function snow(c, w, h, t, many, near, ink, tx, ty) {
  c.save(); c.fillStyle = c.strokeStyle = 'rgb(' + ink + ')'; c.lineCap = 'round'; var alpha = c.globalAlpha;
  flakes.forEach(function (q, i) {
    var a = clamp(many * flakes.length - i, 0, 1); if (!a || (q.z > 1.15) !== near) return;
    var y = ((q.y + t * .035 * (.5 + q.z)) % 1) * (h + 24) - 12, x = ((q.x + Math.sin(t * .5 + q.o) * .02 + t * .006 * q.z) % 1 + 1) % 1 * (w + 24) - 12 + tx * q.z * 14, r = .6 + q.z * 1.1; y += ty * q.z * 10;
    c.globalAlpha = alpha * a * (.3 + Math.min(.5, q.z * .32));
    if (!near) { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); return; }
    c.lineWidth = .8; c.beginPath(); for (var k = 0; k < 3; k++) { var v = t * .4 + q.o + k * Math.PI / 3, dx = Math.cos(v) * r * 2.1, dy = Math.sin(v) * r * 2.1; c.moveTo(x - dx, y - dy); c.lineTo(x + dx, y + dy); } c.stroke();
  });
  c.restore();
}
return {on: season(new Date()), season: season, lights: lights, scarf: scarf, hat: hat, snow: snow};
})();
`;
