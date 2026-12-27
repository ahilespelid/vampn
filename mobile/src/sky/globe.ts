/**
 * Шар: Земля с объёмными материками, а светящиеся точки на ней - только серверы, между ними дуги, по дугам бежит свет.
 * Раньше шар был из полутора тысяч мелких точек: владельцу не нравилось, и телефон на них терял половину времени.
 * Один на живой шар и на заставку: её последний кадр (t = 0, поворот 0) должен совпасть с шаром под ней.
 * Вставляется в skyHtml.ts при запуске, в заставку - сборкой mobile/design/intro/build.js (после правки пересобрать).
 * Оси: x - вправо, y - вниз, z - на нас, радиус 1. Обратных кавычек и ${} внутри быть не должно.
 */
export const globeJs = String.raw`
var globe = (function () {
var TAU = Math.PI * 2, RAD = Math.PI / 180, FACE = 28, LEAN = .36;
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function mix(a, b, k) { return 'rgb(' + [0, 1, 2].map(function (i) { return Math.round(a[i] + (b[i] - a[i]) * clamp(k, 0, 1)); }) + ')'; }
/* FACE - какая долгота смотрит на нас вначале, LEAN - шар чуть наклонён к нам северным полюсом */
function spotOf(lon, lat) { var a = (lon - FACE) * RAD, b = lat * RAD; return [Math.cos(b) * Math.sin(a), -Math.sin(b), Math.cos(b) * Math.cos(a)]; }
/* берега: долгота, широта. Упрощены нарочно: материки - мягкие крупные формы */
var LAND = [
  /* Евразия */
  [-9,37,-9,43,-2,43.5,-1,46,-5,48.5,2,51,5,53,9,54,8,57,11,57,11,54,14,54,19,54.5,21,57,24,59,30,60,25,60.2,21.5,61,22,63,25,65.5,22,65.8,17,62,19,60,16,57,13,55.5,11,59,6,58.5,5,62,12,66,19,70,28,71,40,67.5,41,66,33,66.5,38,64,44,66,44,68.5,54,68.5,60,69,68,68.5,67,72,72,73,75,68,74,72,81,73.5,90,75.5,104,77.7,113,74,128,72.5,140,72.5,160,69.7,170,70,180,69,190,66,178,62.3,170,60,163,58,162,55,157,51,155.5,57,163,62,155,59.3,142,59,135,54.5,141,52.5,140,48,135,43.5,130,42.5,127.5,39.5,129.3,36,126.5,34.5,125,38,121.5,39.5,118,39,122,37,119.5,35,122,30.5,119,25.5,114,22.3,108,21.5,106,19,109,13,105,9,102,13.3,100,13.5,99.5,10,103.5,3.5,103.5,1.5,101,3,98.5,8.5,97.5,16.5,94,17,91.5,22.5,87,21.3,80,15.5,80,12,77.5,8,74.5,14,72.8,20,70,21,67,25,61,25.2,57,26.5,54,26.8,50.5,30,48,30,50,26,54.5,24.2,56.5,26,59.5,22.5,55,17.5,45,13,43,13,39,21,35,28,34.5,31.5,36,36,30.5,36.7,27,37,26.5,40,33,42,41,41.3,37.5,45,35,45,31,46.5,28,43.5,28.5,41.2,23.5,40.5,23.5,38,21.5,37,19.5,41.5,14,45.2,13,44,18.3,40,16,38.2,12,42,9,44.3,4,43.4,0,40,-2,37,-5.5,36.1],
  /* Африка, Мадагаскар */
  [-6,35.8,10,37.2,11,33.5,20,31,23,32.7,32,31,33,28.5,37,21,39.5,15.5,43,11.7,51,11.8,47,4.5,40.5,-2.5,39.5,-7,40.7,-15,35,-20,35.3,-24,32.5,-28.5,27,-33.8,19,-34.6,17,-30,12,-17.5,13.5,-9,9,-1,9.5,4,4,6.3,-7.5,4.4,-13,8.5,-17,14.6,-16.5,21,-13,27.8,-9.6,31],
  [49,-12,50,-16,47,-25,44,-24.5,44,-17],
  /* Северная и Южная Америка */
  [-168,65.7,-162,66.5,-166,68.5,-156,71.2,-141,69.7,-128,70,-115,68,-95,68,-94,72,-86,69.5,-81,68,-86,66,-94,61,-94.5,58.7,-88,56.7,-82.5,55,-80,51.3,-79,54.5,-77,57.5,-78,62.3,-70,61,-65,58.7,-61.5,56.5,-56,52.5,-60,50,-66.5,50,-65,47.5,-61,45.8,-66,43.8,-70.5,43,-70,41.6,-74,40.5,-76,36,-81,31.5,-80,26.5,-81.5,25.8,-83,29.5,-89.5,29.6,-97,28,-97.7,22.5,-95,18.7,-91,18.7,-90.3,21,-87,21.3,-88.5,16,-83.5,15,-83.5,10.5,-79.5,9.4,-77.3,8.2,-80,7.5,-85.5,10,-92,14.5,-96,15.8,-105.5,20,-109,26,-113,31,-109.6,23,-115,30,-117.5,33.5,-121,35,-124.2,40.5,-124,47,-130,54.5,-137,58.5,-146,60.8,-152,59,-163,54.8,-157,58.7,-165,61.5,-161,64.5],
  [-77.5,8.4,-71.5,12.3,-62,10.6,-52,5,-50,0,-44,-2.7,-35.2,-5.5,-39,-13,-41,-22,-48.5,-26,-53.5,-34,-57,-36,-57.5,-38.2,-62.3,-39,-65,-45,-69,-51,-68,-55,-74.5,-52,-75,-46,-73.5,-38,-71.5,-30,-70.2,-18.4,-76.2,-14,-81,-6,-80,-2.5,-80,1,-77.3,4],
  /* Гренландия, север Канады, Новая Земля */
  [-73,78,-60,82,-30,83.5,-18,80,-20,74,-25,70.5,-40,65,-44,60,-49,62.5,-53,67,-55,71,-62,76], [-62,66.5,-78,73,-90,73.5,-72,66,-66,62], [-117,73,-104,73,-102,69,-115,69.5], [-62,82.5,-90,81,-88,76.5,-78,76.5], [52,71,60,76,68,77,57,71],
  /* Австралия, Новая Зеландия, острова */
  [114,-22,122,-18,126,-14,131,-11.7,136,-12,136,-15.5,140,-17.5,142.3,-11,146,-19,153,-25.5,150.5,-35,147,-38.5,140.5,-38,138,-34.5,132,-32,124,-33.5,118,-35,115,-34], [173,-35,178,-38,174.5,-41.5,168,-46.5,171,-42.5],
  [-5.5,50,1.3,51.5,0,53.5,-2,57.5,-5,58.5,-5.5,55.5,-3,54,-4.7,52], [-10,52,-6.3,52.3,-6,54.8,-9.5,54], [-24,65.5,-15,66.3,-14,64.6,-20,63.5], [130.5,32,135,34,140,35.3,141.8,39.5,145,43.3,141.7,45.3,140,42,139,38,133,35.6],
  [109,1.5,117,6.8,118,1,114.5,-3.7,110,-2.7], [95.5,5.5,104,-2,106,-6,114,-8,106,-7.2,101,-2], [131,-1,141,-2.8,150.5,-10.5,143,-8.5,138,-8], [121,18,124,12.5,126,7,122,8,120,15], [-84,22,-75,20,-80,23]
].map(function (q) { var o = []; for (var i = 0; i < q.length; i += 2) o.push(spotOf(q[i], q[i + 1])); return o; });
/* серверы на карте: крупные города, разнесённые так, чтобы с любой стороны шара их было видно. Это рисунок, а не настоящий список */
var nodes = [[0,51.5],[18,59],[38,56],[16,47],[-4,40],[29,41],[-22,64],[31,30],[3,7],[37,-1],[19,-33],[55,25],[77,43],[83,55],[73,19],[104,2],[114,23],[116,40],[139,36],[130,62],[116,-31],[151,-34],[175,-38],[-157,21],[-150,61],[-118,34],[-88,42],[-74,41],[-80,26],[-99,19],[-74,5],[-47,-23],[-58,-34],[-50,65]].map(function (q) { return spotOf(q[0], q[1]); });
function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }
/* дуги: от каждого к двум соседям и несколько дальних. Дуга поднята над землёй, чем длиннее - тем выше */
var links = [], STEPS = 12;
function link(i, j) {
  if (i === j || links.some(function (l) { return (l.a === i && l.b === j) || (l.a === j && l.b === i); })) return;
  var a = nodes[i], b = nodes[j], w = Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1)), p = [];
  for (var n = 0; n <= STEPS; n++) { var k = n / STEPS, s = Math.sin((1 - k) * w) / Math.sin(w), q = Math.sin(k * w) / Math.sin(w), up = 1.03 + Math.sin(Math.PI * k) * Math.min(.17, w * .16); p.push([(a[0] * s + b[0] * q) * up, (a[1] * s + b[1] * q) * up, (a[2] * s + b[2] * q) * up]); }
  links.push({a: i, b: j, p: p, o: i * 1.7});
}
nodes.forEach(function (a, i) { nodes.map(function (b, j) { return [dist(a, b), j]; }).sort(function (x, y) { return x[0] - y[0]; }).slice(1, 3).forEach(function (q) { link(i, q[1]); }); });
[[0, 27], [2, 13], [13, 19], [11, 14], [8, 31], [18, 23], [23, 25], [15, 20], [6, 33], [10, 9]].forEach(function (q) { link(q[0], q[1]); });
var INK = {
  dark: {sea: [[42, 44, 54], [23, 24, 31], [11, 11, 15]], land: [[214, 212, 214], [122, 124, 138], [50, 51, 61]], edge: [16, 16, 21], line: '190,194,214', rim: '170,178,206'},
  light: {sea: [[252, 252, 254], [226, 227, 234], [190, 192, 204]], land: [[96, 98, 114], [128, 130, 146], [158, 160, 174]], edge: [112, 114, 130], line: '92,94,110', rim: '110,114,136'}
};
/* сияние точки готовится один раз на цвет: дальше это просто маленькая картинка */
var glows = {};
function glowOf(ink) {
  if (glows[ink]) return glows[ink]; var c = document.createElement('canvas'); c.width = c.height = 64; var x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(' + ink + ',.9)'); g.addColorStop(.22, 'rgba(' + ink + ',.42)'); g.addColorStop(.55, 'rgba(' + ink + ',.1)'); g.addColorStop(1, 'rgba(' + ink + ',0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return glows[ink] = c;
}
/* поворот шара: rot - вокруг оси, nod - к нам и от нас */
function turner(rot, nod) { var a = Math.cos(rot), b = Math.sin(rot), c = Math.cos(nod + LEAN), d = Math.sin(nod + LEAN); return function (p) { var x = p[0] * a + p[2] * b, z = p[2] * a - p[0] * b; return [x, p[1] * c + z * d, z * c - p[1] * d]; }; }
/* мягкий берег: кривая идёт через середины между точками. То, что за краем шара, прижато к его краю */
function coast(path, poly, turn, bend, R) {
  var n = poly.length, q = [], seen = false, i, p, m, e;
  for (i = 0; i < n; i++) { p = turn(poly[i]); if (p[2] > 0) { seen = true; e = bend ? bend(p[0], p[1]) : p; q.push(e[0] * R, e[1] * R); } else { m = R / (Math.hypot(p[0], p[1]) || 1); q.push(p[0] * m, p[1] * m); } }
  if (!seen) return; path.moveTo((q[n * 2 - 2] + q[0]) / 2, (q[n * 2 - 1] + q[1]) / 2);
  for (i = 0; i < n; i++) { e = (i + 1) % n; path.quadraticCurveTo(q[i * 2], q[i * 2 + 1], (q[i * 2] + q[e * 2]) / 2, (q[i * 2 + 1] + q[e * 2 + 1]) / 2); }
  path.closePath();
}
/* круг на поверхности вокруг точки p, a - насколько разошёлся (в радианах) */
function wave(c, R, p, a, ink, alpha) {
  var u = Math.abs(p[1]) > .9 ? [1, 0, 0] : [0, 1, 0], v = [p[1] * u[2] - p[2] * u[1], p[2] * u[0] - p[0] * u[2], p[0] * u[1] - p[1] * u[0]], l = Math.hypot(v[0], v[1], v[2]) || 1, ca = Math.cos(a), sa = Math.sin(a), on = false, i; v = [v[0] / l, v[1] / l, v[2] / l]; u = [v[1] * p[2] - v[2] * p[1], v[2] * p[0] - v[0] * p[2], v[0] * p[1] - v[1] * p[0]];
  c.beginPath(); for (i = 0; i <= 40; i++) { var s = Math.sin(i / 40 * TAU) * sa, k = Math.cos(i / 40 * TAU) * sa, z = p[2] * ca + u[2] * k + v[2] * s; if (z < 0) { on = false; continue; } var x = (p[0] * ca + u[0] * k + v[0] * s) * R, y = (p[1] * ca + u[1] * k + v[1] * s) * R; if (on) c.lineTo(x, y); else c.moveTo(x, y); on = true; }
  c.strokeStyle = 'rgba(' + ink + ',' + alpha * .22 + ')'; c.lineWidth = R * .07; c.stroke(); c.strokeStyle = 'rgba(' + ink + ',' + alpha * .8 + ')'; c.lineWidth = 1.2; c.stroke();
}
/* o: turn (turner), night, full 0..1 - насколько шар освещён, flash, hurt, lamp - цвет серверов, on 0..1 - насколько они горят, sig и hot - цвета сигнала, t (0 - замер);
   waves: [{p, k - сколько секунд идёт, a}], band и rush - полоса света при включении, bend(x, y) - воронка у точки, sigs: [{l, back, k 0..1, a}] */
function draw(c, X, Y, R, o) {
  var N = o.night ? INK.dark : INK.light, ang = Math.PI * (1 - o.full), lx = Math.sin(ang), dim = 1 - o.hurt * .55, gx = lx * R * .62, gy = -R * (.38 + .1 * o.full), base = c.globalAlpha, up = o.flash * .45, g, i, j, p;
  c.save(); c.translate(X, Y); c.lineCap = c.lineJoin = 'round';
  /* вода */
  g = c.createRadialGradient(gx, gy, 0, gx * .4, gy * .4, R * 1.32); g.addColorStop(0, mix(N.sea[0], N.land[0], up * .5)); g.addColorStop(.45 + o.full * .15, mix(N.sea[1], N.land[1], up * .5)); g.addColorStop(1, mix(N.sea[2], N.sea[1], up)); c.fillStyle = g; c.beginPath(); c.arc(0, 0, R, 0, TAU); c.fill();
  /* суша: снизу тёмный бок, сверху светлая плита - видно, что она выступает */
  var path = new Path2D(); LAND.forEach(function (q) { coast(path, q, o.turn, o.bend, R); });
  c.save(); c.beginPath(); c.arc(0, 0, R * 1.006, 0, TAU); c.clip(); c.translate(0, R * .013); c.fillStyle = mix(N.edge, N.land[1], up * .4); c.fill(path); c.translate(0, -R * .013);
  g = c.createRadialGradient(gx, gy, 0, gx, gy, R * (1.2 + o.full * .75)); g.addColorStop(0, mix(N.land[2], N.land[0], (.62 + o.full * .3 + up) * dim)); g.addColorStop(.4, mix(N.land[2], N.land[1], (.75 + o.full * .35 + up) * dim)); g.addColorStop(1, mix(N.land[2], N.land[1], (o.full * .3 + up) * dim)); c.fillStyle = g; c.fill(path);
  /* волна от касания и полоса света идут по самой поверхности */
  if (o.rush > .02) { var by = o.band * R; g = c.createLinearGradient(0, by - R * .34, 0, by + R * .34); g.addColorStop(0, 'rgba(' + o.sig + ',0)'); g.addColorStop(.5, 'rgba(' + o.sig + ',' + .34 * o.rush + ')'); g.addColorStop(1, 'rgba(' + o.sig + ',0)'); c.fillStyle = g; c.fillRect(-R, by - R * .34, R * 2, R * .68); }
  o.waves.forEach(function (q) { if (q.k > 0 && q.k < 2) wave(c, R, q.p, .08 + q.k * 1.25, o.sig, clamp(q.a, 0, 1.4) * Math.pow(1 - q.k / 2, 1.5) * .6); });
  /* воздух между нами и Землёй: она стоит в глубине, а крылан - перед ней */
  c.fillStyle = o.night ? 'rgba(8,8,11,.2)' : 'rgba(241,241,244,.24)'; c.fillRect(-R, -R, R * 2, R * 2);
  c.restore();
  /* тонкий светлый край с той стороны, откуда светит */
  g = c.createLinearGradient(gx - R * .2, -R, -gx * .6, R * .7); g.addColorStop(0, 'rgba(' + N.rim + ',' + (.38 + o.full * .3) * dim + ')'); g.addColorStop(1, 'rgba(' + N.rim + ',.05)'); c.strokeStyle = g; c.lineWidth = 1.2; c.beginPath(); c.arc(0, 0, R - .6, 0, TAU); c.stroke();
  function put(q) { q = o.turn(q); if (!o.bend || q[2] < 0) return [q[0] * R, q[1] * R, q[2]]; var e = o.bend(q[0], q[1]); return [e[0] * R, e[1] * R, q[2]]; }
  /* дуги */
  var arcs = links.map(function (l) { return l.p.map(put); }); c.lineWidth = Math.max(.8, R * .006);
  arcs.forEach(function (q, n) {
    var a = (.20 + .14 * o.on + .1 * Math.sin(o.t * .5 + links[n].o)) * dim, on = false; c.beginPath();
    for (i = 0; i <= STEPS; i++) { if (q[i][2] < .04) { on = false; continue; } if (on) c.lineTo(q[i][0], q[i][1]); else c.moveTo(q[i][0], q[i][1]); on = true; } c.strokeStyle = 'rgba(' + N.line + ',' + a + ')'; c.stroke();
  });
  /* серверы: лампочка на короткой ножке. Дальние у края меньше и бледнее */
  var halo = glowOf(o.lamp), H = nodes.map(function (n) { return o.turn(n); });
  H.forEach(function (n, k) {
    var z = n[2]; if (z < -.02) return; var lift = 1.05, e = o.bend && z > 0 ? o.bend(n[0], n[1]) : n, x = e[0] * R, y = e[1] * R, tx = x * lift, ty = y * lift - R * .008, s = .62 + z * .38, hit = 0, beat = .5 + .5 * Math.sin(o.t * 1.3 + k * 2.1), show = clamp((z + .02) * 7, 0, 1);
    o.waves.forEach(function (q) { var d = dist(n, q.p) - q.k * 1.25; hit += Math.exp(-d * d * 30) * q.a * (1 - q.k / 2); }); if (o.rush > .02) hit += Math.exp(-(n[1] - o.band) * (n[1] - o.band) * 18) * o.rush; hit = clamp(hit + o.flash * .5, 0, 1.3);
    var power = clamp((.42 + .4 * o.on + .16 * beat + hit * .6) * dim, 0, 1), r = R * (.085 + .03 * o.on + .05 * hit) * s;
    c.globalAlpha = base * show * power; c.drawImage(halo, tx - r, ty - r, r * 2, r * 2); c.globalAlpha = base * show;
    c.strokeStyle = 'rgba(' + o.lamp + ',.55)'; c.lineWidth = Math.max(1, R * .009 * s); c.beginPath(); c.moveTo(x, y); c.lineTo(tx, ty); c.stroke();
    r = R * .021 * s * (1 + hit * .35); c.fillStyle = 'rgb(' + o.lamp + ')'; c.beginPath(); c.arc(tx, ty, r, 0, TAU); c.fill(); c.fillStyle = 'rgba(255,255,255,' + (.6 + .35 * power) + ')'; c.beginPath(); c.arc(tx - r * .25, ty - r * .28, r * .5, 0, TAU); c.fill();
  });
  c.globalAlpha = base;
  /* свет бежит по дуге от сервера к серверу */
  var spark = glowOf(o.sig); o.sigs.forEach(function (q) {
    var a = arcs[q.l], pos = (q.back ? 1 - q.k : q.k) * STEPS, env = Math.sin(Math.PI * clamp(q.k, 0, 1)) * q.a * dim, d = q.back ? 1 : -1;
    for (j = 0; j < 9; j++) { var at = pos + d * j * .32; if (at < 0 || at > STEPS) continue; i = Math.min(STEPS - 1, Math.floor(at)); var f = at - i, A = a[i], B = a[i + 1], z = A[2] + (B[2] - A[2]) * f; if (z < .02) continue; var r = R * (j ? .030 : .062) * (1 - j / 11); p = [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f]; c.globalAlpha = base * clamp(env * (1 - j / 9), 0, 1); c.drawImage(spark, p[0] - r, p[1] - r, r * 2, r * 2); }
  });
  c.restore(); return H;
}
return {draw: draw, turner: turner, nodes: nodes, links: links};
})();
`;
