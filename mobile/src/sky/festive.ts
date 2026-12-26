/**
 * Новогодний наряд крылана: колпак, гирлянда на крыльях и снег. Один на заставку и на живой шар:
 * последний кадр заставки должен совпасть с шаром под ней.
 * В skyHtml.ts вставляется при запуске, в заставку - сборкой mobile/design/intro/build.js (после правки пересобрать).
 * Сам надевается 15 декабря и снимается после 14 января по часам устройства.
 * Колпак и гирлянду - провод с лампочками на крыльях и вокруг тельца - рисует сам крылан (puppet.ts), здесь - когда их надеть, цвета огоньков и снег. Обратных кавычек и ${} внутри быть не должно.
 */
export const festiveJs = String.raw`
var festive = (function () {
var TAU = Math.PI * 2, bulbs = [[255, 190, 60], [255, 58, 78], [56, 214, 140], [92, 178, 255]], flakes = [];
for (var i = 0; i < 84; i++) flakes.push({x: Math.random(), y: Math.random(), z: .3 + Math.pow(Math.random(), 2) * 1.5, o: Math.random() * TAU});
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function season(d) { var m = d.getMonth(), n = d.getDate(); return (m === 11 && n >= 15) || (m === 0 && n <= 14); }
/* снег: near - хлопья перед крыланом, иначе за ним; many от 0 до 1 - насколько густо, blow - куда сдул ветер */
function snow(c, w, h, t, many, near, ink, tx, ty, blow) {
  c.save(); c.fillStyle = c.strokeStyle = 'rgb(' + ink + ')'; c.lineCap = 'round'; var alpha = c.globalAlpha;
  flakes.forEach(function (q, i) {
    var a = clamp(many * flakes.length - i, 0, 1); if (!a || (q.z > 1.15) !== near) return;
    var y = ((q.y + t * .035 * (.5 + q.z)) % 1) * (h + 24) - 12, x = ((q.x + Math.sin(t * .5 + q.o) * .02 + t * .006 * q.z) % 1 + 1) % 1 * (w + 24) - 12 + tx * q.z * 14, r = .6 + q.z * 1.1; y += ty * q.z * 10; if (blow) { var b = blow(x, y); x += b[0] * (.5 + q.z * .5); y += b[1] * (.5 + q.z * .5); }
    c.globalAlpha = alpha * a * (.3 + Math.min(.5, q.z * .32));
    if (!near) { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); return; }
    c.lineWidth = .8; c.beginPath(); for (var k = 0; k < 3; k++) { var v = t * .4 + q.o + k * Math.PI / 3, dx = Math.cos(v) * r * 2.1, dy = Math.sin(v) * r * 2.1; c.moveTo(x - dx, y - dy); c.lineTo(x + dx, y + dy); } c.stroke();
  });
  c.restore();
}
return {on: season(new Date()), season: season, bulbs: bulbs, snow: snow};
})();
`;
