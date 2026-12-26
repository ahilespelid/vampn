/**
 * Искры живого шара: звёзды, снежинки, сердечки, конфетти, круги и ветер, который сдувает снег.
 * Вставляется в skyHtml.ts. Места и скорости - доли радиуса шара. Обратных кавычек и ${} внутри быть не должно.
 */
export const sparksJs = String.raw`
var sparks = (function () {
var TAU = Math.PI * 2, list = [], gusts = [], MAX = 190, GAY = ['255,92,108', '255,205,96', '120,226,170', '130,196,255', '255,160,220', '255,246,236'];
function rnd(a, b) { return a + Math.random() * (b - a); }
function add(o) { if (list.length >= MAX) list.shift(); o.age = 0; list.push(o); }
/* kind: star, flake, heart, gay (конфетти), glint; force - размах */
function burst(kind, x, y, n, force) {
  for (var i = 0; i < n; i++) { var a = kind === 'heart' ? rnd(-2.3, -.8) : i / n * TAU + rnd(-.3, .3), v = force * rnd(.45, 1.1);
    add({kind: kind, x: x + Math.cos(a) * .06, y: y + Math.sin(a) * .06, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: {star: rnd(.022, .045), flake: rnd(.02, .04), heart: rnd(.04, .06), gay: rnd(.018, .032), glint: rnd(.012, .026)}[kind], life: {star: rnd(.5, .95), flake: rnd(.9, 1.7), heart: rnd(1.1, 1.7), gay: rnd(1, 1.8), glint: rnd(.35, .8)}[kind], turn: rnd(-6, 6), o: rnd(0, 6), ink: GAY[Math.floor(Math.random() * GAY.length)]}); }
}
function ring(x, y, r, ink, late) { add({kind: 'ring', x: x, y: y, vx: 0, vy: 0, r: r, life: .7, ink: ink, late: late || 0}); }
/* штрихи воздуха за тем, кто резко ушёл */
function streak(x, y, vx, vy) { for (var i = 0; i < 5; i++) add({kind: 'streak', x: x + rnd(-.12, .12), y: y + rnd(-.16, .16), vx: vx * rnd(.5, 1), vy: vy * rnd(.5, 1), r: rnd(.12, .3), life: rnd(.22, .4)}); }
function gust(x, y, a) { gusts.push({x: x, y: y, a: a, age: 0}); if (gusts.length > 6) gusts.shift(); }
/* куда ветер сдвинул снежинку; всё в точках экрана */
function blow(X, Y, R) {
  if (!gusts.length) return null;
  return function (x, y) { var dx = 0, dy = 0; gusts.forEach(function (g) { var ex = x - X - g.x * R, ey = y - Y - g.y * R, l = Math.hypot(ex, ey) || 1, w = g.a * R * .3 * Math.exp(-l * l / (R * R * .5)) * Math.sin(Math.PI * Math.min(1, Math.pow(g.age / 1.5, .45))); dx += ex / l * w; dy += ey / l * w; }); return [dx, dy]; };
}
function step(dt) {
  gusts = gusts.filter(function (g) { g.age += dt; return g.age < 1.5; });
  list = list.filter(function (p) { p.age += dt; if (p.age > p.life + (p.late || 0)) return false; var drag = Math.exp(-dt * 2.4); p.vx *= drag; p.vy *= drag;
    p.vy += ({star: .5, flake: .55, gay: .95, heart: -.35, glint: .2}[p.kind] || 0) * dt; p.x += (p.vx + (p.kind === 'heart' || p.kind === 'flake' ? Math.sin(p.age * 5 + p.o) * .12 : 0)) * dt; p.y += p.vy * dt; return true; });
}
function draw(c, X, Y, R, snow) {
  c.save(); c.lineCap = 'round'; var base = c.globalAlpha;
  list.forEach(function (p) {
    var age = p.age - (p.late || 0), k = age / p.life; if (k < 0 || k > 1) return;
    var x = X + p.x * R, y = Y + p.y * R, r = p.r * R, i, a; c.globalAlpha = base * Math.min(1, k * 14) * (1 - k * k);
    if (p.kind === 'ring') { c.globalAlpha = base * .8 * Math.pow(1 - k, 1.5); c.strokeStyle = 'rgb(' + p.ink + ')'; c.lineWidth = 2.6 * (1 - k) + .4; c.beginPath(); c.arc(x, y, r * (.25 + 1.3 * (1 - Math.pow(1 - k, 2.4))), 0, TAU); c.stroke(); return; }
    if (p.kind === 'streak') { var l = Math.hypot(p.vx, p.vy) || 1; c.globalAlpha *= .5; c.strokeStyle = 'rgb(' + snow + ')'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(x, y); c.lineTo(x - p.vx / l * r * (1 - k), y - p.vy / l * r * (1 - k)); c.stroke(); return; }
    c.translate(x, y);
    if (p.kind === 'flake') { c.strokeStyle = 'rgb(' + snow + ')'; c.lineWidth = 1; c.beginPath(); for (i = 0; i < 3; i++) { a = p.o + age * p.turn * .4 + i * Math.PI / 3; c.moveTo(-Math.cos(a) * r, -Math.sin(a) * r); c.lineTo(Math.cos(a) * r, Math.sin(a) * r); } c.stroke(); }
    else if (p.kind === 'heart') { r *= .6 + Math.min(1, k * 5) * .4; c.fillStyle = '#ff6f8b'; c.beginPath(); c.moveTo(0, r * .9); c.bezierCurveTo(-r * 1.5, -r * .1, -r * .8, -r * 1.1, 0, -r * .35); c.bezierCurveTo(r * .8, -r * 1.1, r * 1.5, -r * .1, 0, r * .9); c.fill(); }
    else if (p.kind === 'gay') { a = p.o + age * p.turn; c.rotate(a); c.fillStyle = 'rgb(' + p.ink + ')'; c.fillRect(-r, -r * .5 * Math.abs(Math.cos(age * 7 + p.o)) - .4, r * 2, r * Math.abs(Math.cos(age * 7 + p.o)) + .8); c.rotate(-a); }
    else { r *= 1 - k * .4; c.fillStyle = p.kind === 'star' ? '#ffd766' : 'rgb(' + p.ink + ')'; c.beginPath(); for (i = 0; i < 8; i++) { a = p.o + age * p.turn * .3 + i * Math.PI / 4; var w = i % 2 ? r * .34 : r * 1.25; c.lineTo(Math.cos(a) * w, Math.sin(a) * w); } c.closePath(); c.fill(); }
    c.translate(-x, -y);
  });
  c.restore();
}
return {burst: burst, ring: ring, streak: streak, gust: gust, blow: blow, step: step, draw: draw, clear: function () { list = []; gusts = []; }, count: function () { return list.length; }};
})();
`;
