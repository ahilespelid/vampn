/**
 * Выходки крылана, когда на него нажали: мультяшные, как у кота Тома. Вставляется в skyHtml.ts.
 * step говорит, где крылан и что с ним в миг age; рисует его сам шар. Координаты лица - контура крылана, глаза в (±6, -22).
 * Обратных кавычек и ${} внутри быть не должно.
 */
export const anticsJs = String.raw`
var antics = (function () {
var TAU = Math.PI * 2, bag = [], before = '';
/* bonk - сплющило, как сковородой; pop - глаза на лоб; spin - закрутило; tease - увернулся и дразнится; hide - удрал за глобус и выглядывает */
var DUR = {bonk: 2.7, pop: 2, spin: 2.8, tease: 3, hide: 7.4};
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function soft(a, b, v) { var k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); }
/* держится от a до b, плавно входит и выходит за r */
function hold(a, b, r, v) { return soft(a, a + r, v) * (1 - soft(b - r, b, v)); }
function calm() { return {x: 0, y: 0, z: 1, power: 0, sx: 1, sy: 1, spin: 0, eye: 0, dizzy: 0, tongue: 0, hat: 0, peek: 0}; }
function way(v, path) { for (var i = 1; i < path.length; i++) if (v <= path[i][0]) { var a = path[i - 1], b = path[i], k = soft(a[0], b[0], v); return [1, 2, 3].map(function (n) { return a[n] + (b[n] - a[n]) * k; }); } return path[path.length - 1].slice(1); }
/* по кругу без повторов подряд: каждая выходка выпадает, пока не кончатся все */
function next() {
  if (!bag.length) { bag = Object.keys(DUR); for (var i = bag.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), q = bag[i]; bag[i] = bag[j]; bag[j] = q; } if (bag[bag.length - 1] === before) bag.unshift(bag.pop()); }
  return before = bag.pop();
}
/* когда крылан выглядывает из-за глобуса: [начало, конец] */
var PEEKS = [[2.15, 3.5], [4.1, 5.5]];
function step(kind, s, d) {
  var o = calm(), q, p;
  if (kind === 'bonk') {
    q = s < .09 ? s / .09 : s < .5 ? 1 : Math.exp(-(s - .5) * 3) * Math.cos((s - .5) * 17) * (1 - soft(1.8, 2.7, s));
    o.sy = 1 - .66 * q; o.sx = 1 + .34 * q; o.y = .16 * q; o.dizzy = hold(.05, 2.4, .12, s); o.spin = Math.sin(s * 5) * .15 * hold(.6, 2.6, .4, s); o.hat = 20 * Math.sin(Math.PI * clamp((s - .5) / .7, 0, 1)); o.power = .25 * hold(.6, 2.6, .3, s);
  } else if (kind === 'pop') {
    q = hold(0, .2, .08, s); p = Math.sin(Math.PI * clamp((s - .16) / .95, 0, 1));
    o.sy = 1 - .3 * q + .2 * p; o.sx = 1 + .2 * q - .1 * p; o.y = -.5 * p; o.z = 1 + .3 * p; o.eye = hold(.12, 1.6, .12, s); o.hat = 34 * p; o.x = Math.sin(s * 46) * .025 * o.eye; o.power = p;
  } else if (kind === 'spin') {
    q = clamp(s / 1.4, 0, 1); q = 1 - Math.pow(1 - q, 2.4); o.spin = d * TAU * 3 * q; p = hold(1.15, 2.75, .25, s);
    o.y = -.18 * Math.sin(Math.PI * q); o.dizzy = p; o.x = Math.sin(s * 5.5) * .12 * p; o.spin += Math.sin(s * 4.6) * .24 * p; o.power = .7 * (1 - q);
  } else if (kind === 'tease') {
    p = way(s, [[0, 0, 0, 1], [.12, -.06 * d, .06, 1.04], [.45, .56 * d, -.3, .9], [2.3, .5 * d, -.24, 1], [3, 0, 0, 1]]);
    o.x = p[0]; o.y = p[1]; o.z = p[2]; o.tongue = hold(.6, 2.2, .15, s); o.spin = Math.sin(s * 11) * .13 * o.tongue; o.y += Math.sin(s * 11) * .03 * o.tongue; o.power = .9 * hold(0, .7, .1, s) + .25 * hold(.6, 3, .3, s);
  } else if (kind === 'hide') {
    /* перебирает крыльями на месте, глаза на лоб - и за глобус; выглядывает сбоку, потом сверху с языком, и возвращается с другой стороны */
    p = way(s, [[0, 0, 0, 1], [.5, -.1 * d, .04, 1.05], [.95, 1.02 * d, -.1, 0], [1.4, .1 * d, 0, -.8], [2.15, .3 * d, -.1, -.7], [2.5, .98 * d, -.3, -.4], [3.15, .98 * d, -.3, -.4], [3.45, .2 * d, -.3, -.7], [4.1, 0, -.4, -.7], [4.45, 0, -1.02, -.4], [5.15, 0, -1.02, -.4], [5.5, -.2 * d, -.3, -.7], [6.2, -1.04 * d, -.2, 0], [7.4, 0, 0, 1]]);
    o.x = p[0]; o.y = p[1]; o.z = p[2]; q = hold(.04, .62, .1, s); o.eye = q; o.x += Math.sin(s * 60) * .03 * q; o.sx = 1 + .08 * q;
    o.peek = Math.max(hold(2.2, 3.4, .15, s), hold(4.15, 5.4, .15, s)); o.spin = .42 * d * hold(2.3, 3.4, .25, s) + Math.sin(s * 10) * .12 * hold(4.5, 5.2, .15, s); o.tongue = hold(4.5, 5.2, .15, s);
    o.power = Math.max(q, .9 * hold(.5, 1.5, .1, s), .3 * o.peek, .75 * hold(5.4, 7.3, .3, s));
  }
  return o;
}
/* нажали, пока выглядывает: прячется обратно сразу. Возвращает новое время выходки или -1 */
function duck(s) { for (var i = 0; i < PEEKS.length; i++) if (s > PEEKS[i][0] + .3 && s < PEEKS[i][1] - .35) return PEEKS[i][1] - .35; return -1; }
/* глаза, язык и звёздочки над головой; look - куда смотрят зрачки (-1..1) */
function face(c, o, ink, shift, narrow, look) {
  c.save(); c.lineCap = 'round'; c.lineJoin = 'round';
  if (o.tongue > .02) { c.fillStyle = '#ff6f8b'; c.strokeStyle = '#7d1230'; c.lineWidth = .7; var l = 15 * o.tongue; c.beginPath(); c.moveTo(shift - 2.8, -11); c.lineTo(shift - 2.8, -11 + l * .7); c.quadraticCurveTo(shift, -11 + l * 1.35, shift + 2.8, -11 + l * .7); c.lineTo(shift + 2.8, -11); c.closePath(); c.fill(); c.stroke(); c.beginPath(); c.moveTo(shift, -10); c.lineTo(shift, -11 + l * .7); c.stroke(); }
  [-6, 6].forEach(function (e) {
    var x = e * narrow * (1 + o.eye * .35) + shift, y = -22 - o.eye * 3;
    if (o.dizzy > .3) { c.strokeStyle = ink; c.lineWidth = 1.5; c.beginPath(); c.moveTo(x - 2.7, y - 2.7); c.lineTo(x + 2.7, y + 2.7); c.moveTo(x + 2.7, y - 2.7); c.lineTo(x - 2.7, y + 2.7); c.stroke(); return; }
    var rx = 2.9 + o.eye * 4, ry = 2.9 + o.eye * 7; c.fillStyle = '#fff4d8'; c.strokeStyle = '#2a040c'; c.lineWidth = .8; c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, TAU); c.fill(); c.stroke();
    c.fillStyle = '#16040a'; c.beginPath(); c.arc(x + look * rx * .4, y + ry * .15, 1.7, 0, TAU); c.fill();
  });
  c.restore();
}
function stars(c, o, t) {
  if (o.dizzy < .02) return;
  c.save(); var base = c.globalAlpha;
  for (var i = 0; i < 5; i++) { var a = t * 4.2 + i * TAU / 5, z = Math.sin(a), x = Math.cos(a) * 31, y = -44 + z * 8, r = 5.6 + z * 1.4; c.globalAlpha = base * o.dizzy * (.65 + z * .35); c.fillStyle = '#ffd766'; c.strokeStyle = '#3a0a14'; c.lineWidth = 1; c.beginPath(); for (var n = 0; n < 10; n++) { var v = n * Math.PI / 5 - 1.57 + t, w = n % 2 ? r * .45 : r; c.lineTo(x + Math.cos(v) * w, y + Math.sin(v) * w); } c.closePath(); c.fill(); c.stroke(); }
  c.restore();
}
return {DUR: DUR, next: next, step: step, duck: duck, calm: calm, face: face, stars: stars};
})();
`;
