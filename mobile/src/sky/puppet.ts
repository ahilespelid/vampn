/**
 * Крылан: объёмная фигурка на WebGL. Голова, пушистое тельце, уши и крылья - настоящие объёмы с шерстью, поэтому его видно с любой
 * стороны, а позы и лицо живые. Рук нет: машет, обнимает и прячется он крыльями; снизу болтаются две тонкие когтистые лапки. Глаза и рот рисуются на холсте и натягиваются на мордочку.
 * Персонажей двое, выбирает человек (puppet.be): she - фиолетовая, с ресничками; he - графитовый крепыш с тяжёлым взглядом и своими повадками.
 * Один на живой шар и на заставку: последний кадр заставки должен совпасть с шаром под ней (покой: alive = 0, поза rest).
 * Обратных кавычек и ${} внутри быть не должно.
 *
 * Оси фигурки: x - вправо, y - вверх, z - на нас. Единицы - как у контура на шаре: размах около 220. Начало - основание шеи.
 */
export const puppetJs = String.raw`
var puppet = (function () {
var TAU = Math.PI * 2, VIEW = 150, GS = 1.32, OY = -15, cv = null, gl = null, L = {}, mesh = {}, dead = false, faceCv, fc, faceTex, noiseTex, wingBuf, still = null, guy = false;
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function mix(a, b, k) { return a + (b - a) * k; }
function soft(a, b, v) { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); }
/* ---- векторы и повороты (матрица 3x3 по столбцам) ---- */
function mul(a, b) { var o = []; for (var c = 0; c < 3; c++) for (var r = 0; r < 3; r++) o.push(a[r] * b[c * 3] + a[r + 3] * b[c * 3 + 1] + a[r + 6] * b[c * 3 + 2]); return o; }
function rotX(a) { var c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, s, 0, -s, c]; }
function rotY(a) { var c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 1, 0, s, 0, c]; }
function rotZ(a) { var c = Math.cos(a), s = Math.sin(a); return [c, s, 0, -s, c, 0, 0, 0, 1]; }
function size(m, k) { return m.map(function (v) { return v * k; }); }
function go(m, p, o) { return [m[0] * p[0] + m[3] * p[1] + m[6] * p[2] + (o ? o[0] : 0), m[1] * p[0] + m[4] * p[1] + m[7] * p[2] + (o ? o[1] : 0), m[2] * p[0] + m[5] * p[1] + m[8] * p[2] + (o ? o[2] : 0)]; }
function bez(a, b, c, k) { var v = 1 - k; return [0, 1, 2].map(function (i) { return v * v * a[i] + 2 * v * k * b[i] + k * k * c[i]; }); }

/* ---- шейдеры ---- */
var VS = ['attribute vec3 aP, aN; attribute vec2 aU; uniform mat3 uM; uniform vec3 uT, uA, uB, uC, uFlow; uniform vec4 uR; uniform float uMode, uH, uFur, uG, uY, uV, uJaw, uShort;',
'varying vec3 vN, vO, vS; varying vec2 vU;',
'void main() { vec3 p, n; vU = aU;',
'if (uMode < .5) { vec3 q = aP; q.y -= uJaw * smoothstep(-7., -15., aP.y) * smoothstep(0., 8., aP.z); p = uM * q + uT; n = normalize(uM * aN); vO = aP; vS = aN; }',
'else { float v = aP.z, e = v < .14 ? (v - .14) / .14 : v > .86 ? (v - .86) / .14 : 0., k = clamp((v - .14) / .72, 0., 1.), i = 1. - k, r = mix(uR.x, uR.y, k) + uR.z * sin(3.1416 * k);',
'vec3 T = normalize(2. * i * (uB - uA) + 2. * k * (uC - uB) + vec3(.0001)), X = normalize(cross(abs(T.z) > .9 ? vec3(0., 1., 0.) : vec3(0., 0., 1.), T)), Y = cross(T, X), ring = X * aP.x + Y * aP.y; float s = sqrt(max(0., 1. - e * e));',
'p = i * i * uA + 2. * i * k * uB + k * k * uC + ring * r * s + T * e * r; n = normalize(ring * s + T * e); vO = vec3(aP.xy * r, k * uR.w); vS = vec3(aP.xy, .001); }',
'p += (n + uFlow * uH * .9) * uH * uFur * (1. - uShort * smoothstep(3., 13., aP.z)); vN = n; vec3 g = p * uG; g.y += uY; float w = 1. - g.z / 416.; gl_Position = vec4(g.xy / uV, -g.z / 400. * w, w); }'].join('\n');
var FS = ['precision highp float; varying vec3 vN, vO, vS; varying vec2 vU; uniform sampler2D uNoise, uFace; uniform float uKind, uH, uLit, uGuy, uCloth, uFade, uFrost; uniform vec2 uCut; uniform vec3 uInk, uTip, uHot;',
'void main() { vec3 n = normalize(vN), a = abs(vS); if (uKind > 3.5 && n.z < 0.) n = -n; if (uKind < .5 && (vO.y < uCut.x || vO.y > uCut.y)) discard;',
/* складки ткани: у него под поясом глубже; у неё платье гладкое, лёгкая волна только у самого подола */
'if (uCloth > .9) { float an = atan(vO.x, vO.z), dp = uGuy > .5 ? smoothstep(-4., -15., vO.y) + .35 * smoothstep(0., 7., vO.y) : .6 * smoothstep(-8., -20., vO.y); n = normalize(n + vec3(cos(an), 0., -sin(an)) * sin(an * 11. + sin(vO.y * .22) * 1.6) * .34 * dp); }',
'vec2 q = a.z >= a.x && a.z >= a.y ? vO.xy : a.x > a.y ? vO.zy : vO.xz; float s = texture2D(uNoise, q * (uKind > .5 && uKind < 1.5 ? vec2(.062, .020) : vec2(.036))).r, big = texture2D(uNoise, q * .0061 + .3).r * .5 + texture2D(uNoise, q * .0137).r * .5; vec4 f = vec4(0.);',
'if (uKind > .5 && uKind < 1.5 && vS.z > 0. && vO.z > 2.) { f = texture2D(uFace, vec2((vO.x + 25.) / 50., (24. - vO.y) / 50.)) * smoothstep(.02, .2, vS.z); if (uH > 0. && f.a > .25) discard; }',
'if (uKind < 1.5 && uCloth < .1 && uH > 0. && s < .27 + .46 * uH) discard;',
'float key = dot(n, normalize(vec3(-.35, .75, .62))) * .5 + .5, edge = pow(1. - clamp(n.z, 0., 1.), 2.4); vec3 col;',
'if (uKind < 1.5) { float belly = uKind < .5 ? uLit * smoothstep(1.05, .45, length(vec2(vO.x / 11.5, (vO.y + 4.) / 15.))) * step(0., vS.z) : 0.; vec3 tip = mix(uTip, uHot, belly), ink = mix(uInk, uHot * .55, belly);',
'  col = mix(ink, tip, .34 + .66 * uH) * (.80 + .40 * big) * (.88 + .24 * s);',
/* бархат: сплошной, по краю светлее; у ворота, пояса и подола - тень от опушки */
'  if (uCloth > .1) { col = mix(uInk, uTip, .55 + .45 * key) * (.82 + .22 * s + .22 * big) + uTip * pow(1. - clamp(n.z, 0., 1.), 1.6) * .55; if (uCloth > .9) col *= 1. - .55 * exp(-max(0., 7.5 - vO.y) * .42) - .45 * uGuy * exp(-abs(vO.y + 6.5) * .55) - .45 * exp(-max(0., vO.y + 18.) * .42); }',
/* ярус ёлки (uFade от -1 до 0): под верхним ярусом и с изнанки темно; иней сверху */
'  col = mix(col, vec3(.80, .78, .88) * (.55 + .45 * uH), uFrost * smoothstep(.25, .85, n.y + s * .3)); if (uFade < 0.) col *= mix(1., mix(.16, 1., smoothstep(.22, .66, vU.y)), -uFade) * (1. - .8 * smoothstep(.80, .92, vU.y)); }',
/* ухо изнутри: розовое у корня, сиреневое к краю, по краю - шерсть */
'else if (uKind < 2.5) { float r = abs(vU.x); col = mix(vec3(.86, .46, .50), vec3(.72, .40, .74), clamp(r * .7 + vU.y * .45, 0., 1.)); col *= .72 + .34 * smoothstep(.0, .75, r) + .06 * sin(vU.y * 26. + r * 5.) * (1. - r); col = mix(col, uTip * .8, smoothstep(.84, 1., max(r, vU.y * .97))); col *= mix(.42, 1., smoothstep(0., .34, vU.y)); }',
'else if (uKind < 3.5) { col = uTip; float sp = pow(max(0., dot(n, normalize(vec3(-.3, .62, .8)))), 28.); col += sp * uLit; }',
/* перепонка: светится фиолетовым, у пальцев темнее */
'else { float m = sin(3.1416 * vU.x); float vein = smoothstep(.80, 1., sin(vU.y * 21. + sin(vU.x * 9.) * 1.3)) * .10 + smoothstep(.9, 1., sin(vU.x * 31.)) * .06; col = mix(vec3(.13, .085, .20), vec3(.45, .27, .66), pow(m, .8) * (.30 + .70 * vU.y)); col *= .94 + .12 * big - vein * (1. - vU.y * .5); col += vec3(.42, .24, .72) * pow(vU.y, 12.) * .55; }',
/* он графитовый: фиолетовый и розовый уходят в серую сталь */
'if (uKind > 1.5 && uKind < 2.5) col = mix(col, vec3(dot(col, vec3(.4, .4, .2))) * vec3(.92, .80, .80), uGuy * .8); if (uKind > 3.5) col = mix(col, vec3(dot(col, vec3(.34, .36, .3))) * vec3(.76, .82, .96) + vec3(.028, .008, .022) * sin(3.1416 * vU.x) * vU.y, uGuy);',
'float wrap = .40 + .78 * key * key; if (uKind > 3.5) wrap = .72 + .36 * abs(n.z); col *= wrap; col = col * (1. - f.a) + f.rgb * (.62 + .46 * key);',
'float rim = edge * (uKind > 3.5 ? .1 : 1.) * (1. - f.a) * (1. - uFade * .4) * (.35 + .65 * uH + (uKind > 1.5 ? .3 : 0.)); col += mix(vec3(.52, .30, .98), vec3(.62, .70, .90), uGuy) * rim * (.45 + .55 * abs(n.x)); gl_FragColor = vec4(col, 1.); }'].join('\n');
var prog;
function build(v, f) { var p = gl.createProgram(), all = []; [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]].forEach(function (q) { var s = gl.createShader(q[0]); gl.shaderSource(s, q[1]); gl.compileShader(s); gl.attachShader(p, s); all.push(s); }); gl.linkProgram(p); return {p: p, s: all}; }

/* ---- объёмы ---- */
/* расстояние до слитых вместе шаров; q - середина и радиусы, k - насколько мягко слиты. Считается тысячи раз при запуске, поэтому без лишних массивов */
function melt(list, k) {
  var B = list.map(function (q) { return [q[0][0], q[0][1], q[0][2], 1 / q[1][0], 1 / q[1][1], 1 / q[1][2], q[1][0]]; }), n = B.length;
  return function (px, py, pz) {
    var d = 1e3; for (var i = 0; i < n; i++) {
      var b = B[i], x = (px - b[0]) * b[3], y = (py - b[1]) * b[4], z = (pz - b[2]) * b[5], l = Math.sqrt(x * x + y * y + z * z), u = x * b[3], v = y * b[4], w = z * b[5], g = Math.sqrt(u * u + v * v + w * w), e = g < 1e-6 ? -b[6] : l * (l - 1) / g, h = k - Math.abs(d - e);
      if (e < d) d = e; if (h > 0) { h /= k; d -= h * h * k * .25; }
    } return d;
  };
}
var BODY_HE = [[[0, 8, 0], [24, 12.5, 14.5]], [[0, -4, 2], [20, 14, 15.5]], [[0, -14, 0], [12.5, 9.5, 10]], [[-6.4, -14.5, -6.5], [7.6, 7.8, 7.4]], [[6.4, -14.5, -6.5], [7.6, 7.8, 7.4]]], BODY_SHE = [[[0, 8, 0], [15, 12, 12.5]], [[0, -4, 1.5], [17.5, 14, 14.5]], [[0, -15, 0], [10.5, 9, 9.5]]];
/* её платье: ровный колокольчик от ворота к подолу, без талии и выпуклостей - она ещё подросток */
var DRESS = [[[0, -22, 0], [20.5, 44, 17.5]]];
/* края шубки поверх тельца: воротник, пояс, подол - кольцами, и полоса спереди */
var coatHe = null, coatShe = null;
function trims(f, hem, neck) {
  function at(a, y, far) { var x = Math.sin(a), z = Math.cos(a), r = 40; while (r > 2 && f(x * r, y, z * r) > 0) r -= .2; return [x * (r + far), y, z * (r + far)]; }
  function loop(y, far) { var o = []; for (var i = -1; i <= 13; i++) o.push(at((i + .5) / 13 * TAU, y, far)); return o; }
  var front = []; for (var i = 0; i <= 5; i++) front.push(at(0, neck + (hem - neck) * i / 5, 1.6)); return {neck: loop(neck, 1.2), belt: loop(-6.5, 1.9), hem: loop(hem, 1.2), front: front};
}
/* объём, видный из своей середины целиком: куб, раздутый до поверхности */
function blob(f, n) {
  var P = [], N = [], U = [], I = [];
  for (var s = 0; s < 6; s++) { var at = P.length / 3; for (var j = 0; j <= n; j++) for (var i = 0; i <= n; i++) {
    var a = Math.tan((i / n * 2 - 1) * .7854), b = Math.tan((j / n * 2 - 1) * .7854), x = s === 0 ? a : s === 1 ? -a : s === 2 ? 1 : s === 3 ? -1 : a, y = s < 4 ? b : s === 4 ? 1 : -1, z = s === 0 ? 1 : s === 1 ? -1 : s === 2 ? -a : s === 3 ? a : s === 4 ? -b : b, l = Math.sqrt(x * x + y * y + z * z), r = 60, k, e = .05, v, r0 = 0, v0 = 0, step;
    x /= l; y /= l; z /= l;
    /* первые шаги осторожные, дальше по секущей: сходится за 5-8 проб */
    for (k = 0; k < 40; k++) { v = f(x * r, y * r, z * r); if (Math.abs(v) < .01) break; step = k > 2 && v !== v0 ? v * (r - r0) / (v - v0) : v * .8; if (!(Math.abs(step) < Math.abs(v) * 2.5)) step = v * .8; r0 = r; v0 = v; r -= step; }
    x *= r; y *= r; z *= r; var gx = f(x + e, y, z) - f(x - e, y, z), gy = f(x, y + e, z) - f(x, y - e, z), gz = f(x, y, z + e) - f(x, y, z - e); l = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
    P.push(x, y, z); N.push(gx / l, gy / l, gz / l); U.push(i / n, j / n);
    if (i < n && j < n) { var q = at + j * (n + 1) + i; I.push(q, q + 1, q + n + 1, q + 1, q + n + 2, q + n + 1); }
  } }
  return pack(P, N, U, I);
}
function sheetOf(nu, nv, f) { var P = [], N = [], U = [], I = []; for (var j = 0; j <= nv; j++) for (var i = 0; i <= nu; i++) { var q = f(i / nu, j / nv); P.push(q[0], q[1], q[2]); N.push(q[3], q[4], q[5]); U.push(q[6], q[7]); if (i < nu && j < nv) { var a = j * (nu + 1) + i; I.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1); } } return pack(P, N, U, I); }
function pack(P, N, U, I) {
  var V = new Float32Array(P.length / 3 * 8); for (var i = 0, q = 0; i < P.length / 3; i++) { V[q++] = P[i * 3]; V[q++] = P[i * 3 + 1]; V[q++] = P[i * 3 + 2]; V[q++] = N[i * 3]; V[q++] = N[i * 3 + 1]; V[q++] = N[i * 3 + 2]; V[q++] = U[i * 2]; V[q++] = U[i * 2 + 1]; }
  var m = {v: gl.createBuffer(), i: gl.createBuffer(), n: I.length}; gl.bindBuffer(gl.ARRAY_BUFFER, m.v); gl.bufferData(gl.ARRAY_BUFFER, V, gl.STATIC_DRAW); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.i); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(I), gl.STATIC_DRAW); return m;
}
/* ухо: лист, свёрнутый желобком; side 1 - внутренность, -1 - спинка */
function earOf(m, side) {
  function at(u, v) { var w = 15 * Math.pow(Math.sin(Math.PI * Math.min(1, .20 + .80 * v)), .98); return [u * w + m * (6.5 * v * v), 41 * v, 5.5 * u * u * (1 - v * .4) - 4.5 * v * v + 2]; }
  return sheetOf(14, 16, function (a, b) { var u = a * 2 - 1, v = Math.min(b, .99), p = at(u, v), x = at(u + .02, v), y = at(u, v + .004), A = [x[0] - p[0], x[1] - p[1], x[2] - p[2]], B = [y[0] - p[0], y[1] - p[1], y[2] - p[2]], n = [A[1] * B[2] - A[2] * B[1], A[2] * B[0] - A[0] * B[2], A[0] * B[1] - A[1] * B[0]], l = Math.hypot(n[0], n[1], n[2]) || 1, t = side > 0 ? .35 : 1.1; n = n.map(function (q) { return q / l * side; }); return [p[0] + n[0] * t, p[1] + n[1] * t, p[2] + n[2] * t, n[0], n[1], n[2], u, b]; });
}
var WU = 8, WV = 10, wingI = null, wingV = new Float32Array(3 * (WU + 1) * (WV + 1) * 8);
/* ---- подготовка ---- порциями: warm() за один зов делает одно небольшое дело, поэтому экран не замирает; warm(true) - всё сразу. Отвечает, готов ли крылан */
var todo = null, parallel = null, KEEP = /^(box|drift|fir)/;
/* части, которые нужны только одному из двоих, лепятся, когда он понадобился */
var SHAPES = {
  /* голова: череп, щёки, мордочка, выпуклые глазницы, подбородок */
  head: function () { return blob(melt([[[0, 0, 0], [24, 21, 20]], [[-14.5, -7.5, 6], [12.5, 10, 11]], [[14.5, -7.5, 6], [12.5, 10, 11]], [[-10.6, 4, 10], [10.5, 10.5, 10]], [[10.6, 4, 10], [10.5, 10.5, 10]], [[0, -4.5, 13], [12, 8.5, 9]], [[0, -13, 7], [10, 7, 9]]], 7), 22); },
  /* он: челюсть квадратная, грудь колесом, сзади - две половинки, есть что почесать */
  headHe: function () { return blob(melt([[[0, 0, 0], [24, 20.5, 20]], [[-16, -9, 5], [12.5, 10.5, 11]], [[16, -9, 5], [12.5, 10.5, 11]], [[-10.6, 4, 10], [10.5, 10.5, 10]], [[10.6, 4, 10], [10.5, 10.5, 10]], [[0, -4.5, 13], [12, 8.5, 9]], [[0, -14.5, 7], [14.5, 7.5, 9.5]]], 7), 22); },
  bodyHe: function () { return blob(melt(BODY_HE, 5), 20); },
  /* тельце: пушистая груша, книзу сходит на нет */
  body: function () { return blob(melt(BODY_SHE, 9), 18); },
  dress: function () { return blob(melt(DRESS, 12), 20); },
  ball: function () { return blob(melt([[[0, 0, 0], [1, 1, 1]]], .01), 8); },
  nose: function () { return blob(melt([[[-2.3, -.2, 0], [2.7, 2.6, 2.2]], [[2.3, -.2, 0], [2.7, 2.6, 2.2]], [[0, .6, .2], [3.4, 2.5, 2.4]]], 1.6), 8); },
  ring: function () { return sheetOf(28, 10, function (a, b) { var A = a * TAU, B = b * TAU, r = 8.4 + Math.cos(B) * 2.1; return [Math.cos(A) * r, Math.sin(B) * 2, Math.sin(A) * r, Math.cos(A) * Math.cos(B), Math.sin(B), Math.sin(A) * Math.cos(B), a, b]; }); },
  tube: function () { return sheetOf(14, 22, function (a, b) { return [Math.cos(a * TAU), Math.sin(a * TAU), b, 0, 0, 1, a, b]; }); }
};
[-1, 1].forEach(function (m) { SHAPES['earIn' + m] = function () { return earOf(m, 1); }; SHAPES['earOut' + m] = function () { return earOf(m, -1); }; });
function shape(name) { return mesh[name] || (mesh[name] = SHAPES[name]()); }
function trim() { if (guy) coatHe = coatHe || trims(melt(BODY_HE, 5), -20, 9); else coatShe = coatShe || trims(melt(DRESS, 12), -20, 8.5); }
function open() {
  cv = document.createElement('canvas'); cv.width = cv.height = 64;
  try { gl = cv.getContext('webgl', {alpha: true, antialias: !level, /* на телефоне края сглаживает уменьшение картинки: это вдвое дешевле */ premultipliedAlpha: true}); } catch (e) { gl = null; }
  if (!gl) { dead = true; todo = []; return; }
  cv.addEventListener('webglcontextlost', function (e) { e.preventDefault(); dead = true; }); cv.addEventListener('webglcontextrestored', function () { dead = false; try { plan(); warm(true); } catch (e) { dead = true; } });
  plan();
}
function plan() {
  mesh = {}; faceKey = ''; parallel = gl.getExtension('KHR_parallel_shader_compile');
  /* шейдер собирается в стороне, пока лепятся объёмы: спрашивать о нём раньше времени нельзя - всё встанет и будет ждать */
  todo = [function () { prog = build(VS, FS); }, function () { shape('tube'); shape('ball'); }, function () { shape('nose'); shape('ring'); }, function () { shape('earIn-1'); shape('earIn1'); shape('earOut-1'); shape('earOut1'); }, function () { shape(guy ? 'headHe' : 'head'); }, function () { shape(guy ? 'bodyHe' : 'body'); }, function () { trim(); if (!guy) shape('dress'); }, stuff, link];
}
function warm(all) {
  try { if (!cv) { open(); if (!all) return dead; }
    while (todo.length) { if (todo.length === 1 && !all && parallel && !gl.getProgramParameter(prog.p, parallel.COMPLETION_STATUS_KHR)) return false; todo.shift()(); if (!all) return !todo.length; }
  } catch (e) { dead = true; todo = []; if (window.console) console.error('puppet', e); }
  return true;
}
function init() { if (!cv || todo.length) warm(true); }
function link() {
  prog.s.forEach(function (s) { if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s)); }); prog = prog.p;
  ['uM', 'uT', 'uA', 'uB', 'uC', 'uFlow', 'uR', 'uMode', 'uH', 'uFur', 'uG', 'uY', 'uV', 'uJaw', 'uShort', 'uNoise', 'uFace', 'uKind', 'uLit', 'uInk', 'uTip', 'uHot', 'uGuy', 'uCloth', 'uFade', 'uFrost', 'uCut'].forEach(function (n) { L[n] = gl.getUniformLocation(prog, n); }); ['aP', 'aN', 'aU'].forEach(function (n) { L[n] = gl.getAttribLocation(prog, n); });
}
/* крылья, шерсть и лист для лица */
function stuff() {
  var I = [], w = WU + 1; for (var p = 0; p < 3; p++) for (var j = 0; j < WV; j++) for (var i = 0; i < WU; i++) { var a = p * w * (WV + 1) + j * w + i; I.push(a, a + 1, a + w, a + 1, a + w + 1, a + w); }
  wingI = {b: gl.createBuffer(), n: I.length}; gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wingI.b); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(I), gl.STATIC_DRAW); wingBuf = gl.createBuffer();
  /* шерсть: пятнышки, каждое - кончик волоска */
  var N = 128, px = new Uint8Array(N * N * 4), seed = 9; for (var k = 0; k < N * N; k++) { seed = seed * 16807 % 2147483647; px[k * 4] = px[k * 4 + 1] = px[k * 4 + 2] = seed % 256; px[k * 4 + 3] = 255; }
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  noiseTex = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, noiseTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  faceCv = document.createElement('canvas'); faceCv.width = faceCv.height = FACE; fc = faceCv.getContext('2d'); faceTex = gl.createTexture(); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, faceTex); [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(function (q) { gl.texParameteri(gl.TEXTURE_2D, q, gl.CLAMP_TO_EDGE); }); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
}

/* ---- лицо ---- единицы головы, y вниз, начало - середина головы */
/* глаз: сверху круглый, снизу подпёрт щекой; наружный угол ниже. u - наружу от носа */
function socket(c, x, y, m, lift) { c.beginPath(); c.moveTo(x - m * 6.7, y + 3.4 - lift); c.bezierCurveTo(x - m * 7.5, y - 2, x - m * 4.8, y - 7.1, x - m * .2, y - 7.2); c.bezierCurveTo(x + m * 4.6, y - 7.2, x + m * 7.7, y - 1.6, x + m * 7.3, y + 5); c.bezierCurveTo(x + m * 4, y + 3.7 - lift, x - m * 2, y + 2.9 - lift, x - m * 6.7, y + 3.4 - lift); c.closePath(); }
function eye(c, m, F, t) {
  var x = m * 11.7, y = -4.7, lift = F.cheer * 1.6 - .1, shut = clamp(Math.max(F.shut, F.sad * .4, F.happy * 1.9), 0, 1), k = 1 - F.big * .32, gx = x - m * 2 + F.gx * 2.4, gy = y - .2 + F.gy * 1.9 + F.sad * .8, g, i;
  if (F.guy) { k *= .86; gy += .5; }
  /* сиреневые тени: на них видны ресницы */
  if (!F.guy) { c.save(); g = c.createRadialGradient(x + m * 1.5, y - 3, 4, x + m * 1.5, y - 3, 12.5); g.addColorStop(0, 'rgba(190,120,240,.95)'); g.addColorStop(.62, 'rgba(168,96,222,.62)'); g.addColorStop(1, 'rgba(150,80,210,0)'); c.fillStyle = g; c.beginPath(); c.ellipse(x + m * 1.2, y - 3.4, 11.5, 8.6, m * .16, 0, TAU); c.fill(); c.restore(); }
  c.save(); c.translate(x, y); c.scale(1.13 + F.big * .03, 1.13 + F.big * .1); c.translate(-x, -y); c.lineCap = c.lineJoin = 'round';
  /* жмурится от удовольствия - дужка вверх; спит или моргнул до конца - ресницы вниз, шерсть на веке видна */
  if (shut > .9) {
    /* веко сначала закрывается, потом дужка плавно выгибается вверх */
    var d = soft(.5, .95, F.happy); c.strokeStyle = '#0c0910'; c.lineWidth = 1.7; c.beginPath(); c.moveTo(x - 6.2, y + mix(.8, 2.8, d)); c.quadraticCurveTo(x, y + mix(6.6, -7.4, d), x + 6.2, y + mix(.8, 2.8, d)); c.stroke();
    if (!F.guy) { c.lineWidth = 1.05; for (i = 0; i < 3; i++) { var lx = x + m * (2.4 + i * 1.9), l0 = y + mix(3.2 - i * .9, -1.3 + i * 1.5, d); c.beginPath(); c.moveTo(lx, l0); c.quadraticCurveTo(lx + m * 1.6, l0 + mix(1.6, -.8, d), lx + m * 2.6, l0 + mix(2.7, -2.7, d)); c.stroke(); } }
    c.restore(); return;
  }
  c.save(); socket(c, x, y, m, lift); c.clip(); g = c.createLinearGradient(0, y - 7, 0, y + 5); g.addColorStop(0, '#8f88b4'); g.addColorStop(.26, '#dcd8ee'); g.addColorStop(.55, '#ffffff'); g.addColorStop(1, '#f4f1fb'); c.fillStyle = g; c.fillRect(x - 11, y - 11, 22, 22);
  if (F.dizzy > .3) { c.strokeStyle = F.guy ? '#b4630c' : '#5a2aa8'; c.lineWidth = 1.05; c.beginPath(); for (i = 0; i < 48; i++) { var a = i * .36 + t * 7 * m, r = i * .14; c.lineTo(x + Math.cos(a) * r, y - 1 + Math.sin(a) * r); } c.stroke(); }
  else {
    /* радужка: внизу светлее, к краю темнее, с тонкими лучиками */
    var R = 5.5 * k; g = c.createLinearGradient(0, gy - R, 0, gy + R); g.addColorStop(0, F.guy ? '#6b3205' : '#3c1a78'); g.addColorStop(.55, F.guy ? '#c2700f' : '#6a35b4'); g.addColorStop(1, F.guy ? '#ffbe45' : '#9a5ce2'); c.fillStyle = g; c.beginPath(); c.arc(gx, gy, R, 0, TAU); c.fill();
    c.lineWidth = .22; for (i = 0; i < 44; i++) { var v = i * TAU / 44, q = .66 + .2 * Math.abs(Math.sin(i * 7.3)); c.strokeStyle = F.guy ? (i % 2 ? 'rgba(255,226,140,.30)' : 'rgba(70,28,0,.30)') : i % 2 ? 'rgba(200,150,255,.26)' : 'rgba(30,8,70,.30)'; c.beginPath(); c.moveTo(gx + Math.cos(v) * R * q, gy + Math.sin(v) * R * q); c.lineTo(gx + Math.cos(v) * R * .96, gy + Math.sin(v) * R * .96); c.stroke(); }
    c.strokeStyle = F.guy ? 'rgba(44,18,2,.9)' : 'rgba(28,12,58,.85)'; c.lineWidth = .55; c.beginPath(); c.arc(gx, gy, R - .2, 0, TAU); c.stroke();
    c.fillStyle = '#06030a'; c.beginPath(); c.arc(gx, gy, 3.55 * k, 0, TAU); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.arc(gx - 1.6, gy - 1.9, 1.5, 0, TAU); c.fill(); c.fillStyle = F.guy ? 'rgba(255,232,190,.6)' : 'rgba(225,200,255,.65)'; c.beginPath(); c.arc(gx + 1.7, gy + 2.1, .75, 0, TAU); c.fill();
  }
  /* тень от века на белке, само веко - только когда оно опускается */
  /* у него веки всегда тяжёлые и к носу ниже - взгляд исподлобья; испугался - распахнул */
  var heavy = F.guy ? clamp(1 - F.big * 1.2 - F.brow * .25, 0, 1) : 0;
  if (shut > .02 || F.sly > .1 || F.sad > .1 || heavy > .05) { var ly = y - 7.6 + Math.max(shut * .93, F.sly * .20 + heavy * .20) * 13.6, tip = F.sad * 2.2 * m - Math.max(F.sly, heavy * 1.25) * 1.5 * m; g = c.createLinearGradient(0, ly - 10, 0, ly); g.addColorStop(0, F.guy ? '#17181b' : '#332e39'); g.addColorStop(1, F.guy ? '#2c2e33' : '#433c4b'); c.fillStyle = g; c.strokeStyle = '#0c0910'; c.lineWidth = 1.2;
    c.beginPath(); c.moveTo(x - 11, ly - 22); c.lineTo(x + 11, ly - 22); c.lineTo(x + 11, ly + tip); c.quadraticCurveTo(x, ly + 1.2 - shut, x - 11, ly - tip); c.closePath(); c.fill(); c.stroke(); }
  c.restore(); c.strokeStyle = '#0c0910'; c.lineWidth = .34; socket(c, x, y, m, lift); c.stroke();
  /* тёмный край века: сверху толще */
  c.lineWidth = .95; c.beginPath(); c.moveTo(x - m * 6.9, y + 1); c.bezierCurveTo(x - m * 7.2, y - 3, x - m * 4.8, y - 7.3, x - m * .2, y - 7.4); c.bezierCurveTo(x + m * 4.7, y - 7.4, x + m * 7.8, y - 1.6, x + m * 7.5, y + 4.8); c.stroke();
  /* реснички: три, от наружного края века, загнуты вверх */
  if (!F.guy) { c.fillStyle = '#0a060e'; [[3, -6.9, 1.5, -4.3], [5.6, -5, 3, -3.5], [7.2, -2.2, 3.5, -2]].forEach(function (q) { var ax = x + m * q[0], ay = y + q[1], bx = ax + m * q[2], by = ay + q[3]; c.beginPath(); c.moveTo(ax - m * .9, ay - .1); c.quadraticCurveTo(ax + m * q[2] * .75, ay + q[3] * .25, bx, by); c.quadraticCurveTo(ax + m * (q[2] * .8 + .6), ay + q[3] * .2 + .5, ax + m * .7, ay + .7); c.closePath(); c.fill(); }); }
  c.restore();
}
function mouth(c, F, t) {
  var w = mix(14.2, 4.8, F.round) * (.66 + .34 * F.wide), open = Math.max(F.open, F.tongue * .45), y = 6.9 - F.round * 1.4, s = F.smile * (1 - F.round), cy = y - s * 3.3, i;
  /* верхняя губа: посередине почти ровная, к уголкам поднимается; u от -1 до 1 */
  function lip(u) { var a = Math.abs(u); return mix(y - s * 3.6 * Math.pow(a, 2.1) + F.round * 2.6 * a * a, y + Math.sin(u * 11 + t * 7) * 1.5, clamp(F.wavy, 0, 1)); }
  function upper() { c.moveTo(-w, lip(-1)); for (i = 1; i <= 24; i++) c.lineTo(-w + w * i / 12, lip(i / 12 - 1)); }
  var deep = y + open * (9 + F.round * 1.4) + s * .4, edge = lip(1);
  function lower() { c.bezierCurveTo(w * mix(.84, 1.05, F.round), mix(edge, deep, .66), w * .60, deep, 0, deep); c.bezierCurveTo(-w * .60, deep, -w * mix(.84, 1.05, F.round), mix(edge, deep, .66), -w, edge); }
  c.lineCap = c.lineJoin = 'round';
  if (open > .06) {
    c.save(); c.beginPath(); upper(); lower(); c.closePath();
    var g = c.createLinearGradient(0, y - 3, 0, deep); g.addColorStop(0, '#16050a'); g.addColorStop(.6, '#3d0d16'); g.addColorStop(1, '#5e1823'); c.fillStyle = g; c.fill(); c.clip();
    /* язык: мягкий, с ложбинкой посередине */
    var tw = w * mix(.56, .7, F.round), th = open * mix(6, 4, F.round), top = deep - th; g = c.createLinearGradient(0, top, 0, deep); g.addColorStop(0, '#ef9a9f'); g.addColorStop(.5, '#d97a84'); g.addColorStop(1, '#b85a68'); c.fillStyle = g;
    c.beginPath(); c.moveTo(-tw, deep + 2); c.bezierCurveTo(-tw * 1.12, top + th * .1, -tw * .5, top - th * .16, 0, top + th * .16); c.bezierCurveTo(tw * .5, top - th * .16, tw * 1.12, top + th * .1, tw, deep + 2); c.closePath(); c.fill();
    c.strokeStyle = 'rgba(140,50,68,.45)'; c.lineWidth = .5; c.beginPath(); c.moveTo(0, top + th * .2); c.quadraticCurveTo(.25, top + th * .5, 0, top + th * .8); c.stroke(); c.restore();
    c.strokeStyle = '#0f080d'; c.lineWidth = .7; c.beginPath(); upper(); lower(); c.closePath(); c.stroke();
  } else { c.save(); c.translate(0, 1.1); c.strokeStyle = 'rgba(150,136,160,.55)'; c.lineWidth = 1; c.beginPath(); upper(); c.stroke(); c.restore(); c.strokeStyle = '#0b070e'; c.lineWidth = 1.4; c.beginPath(); upper(); c.stroke(); }
  /* ямочки у уголков улыбки */
  if (s > .15 && F.wavy < .3) { c.strokeStyle = 'rgba(12,8,16,.75)'; c.lineWidth = .85; [-1, 1].forEach(function (m) { c.beginPath(); c.moveTo(m * (w - .3), edge + .1); c.quadraticCurveTo(m * (w + .8), edge - .3, m * (w + 1), edge - 1.2 * s); c.stroke(); }); }
  /* клычки: крепкие, скруглённые, цвета слоновой кости; растут из верхней губы и чуть смотрят наружу */
  var at = mix(.50, .46, F.round), fw = mix(1.4, 1.05, F.round) * (open > .06 ? 1 : .72), fl = (open > .06 ? 2.3 + open * .4 : 1.6) * (F.guy ? 1.3 : 1); if (F.guy) fw *= 1.2;
  [-1, 1].forEach(function (m) { var fx = m * w * at, a = lip(m * (at - fw / w)) - .15, b = lip(m * (at + fw / w)) - .15, g = c.createLinearGradient(0, a, 0, a + fl); g.addColorStop(0, '#e6dcd8'); g.addColorStop(.4, '#fffdf8'); g.addColorStop(1, '#ffffff'); c.fillStyle = g; c.strokeStyle = 'rgba(50,20,34,.6)'; c.lineWidth = .3;
    c.beginPath(); c.moveTo(fx - m * fw, a); c.bezierCurveTo(fx - m * fw * .8, a + fl * .55, fx - m * fw * .1, a + fl * .96, fx + m * fw * .22, a + fl); c.bezierCurveTo(fx + m * fw * .55, a + fl * .96, fx + m * fw * .95, a + fl * .5, fx + m * fw, b); c.closePath(); c.fill(); c.stroke(); });
  if (F.tongue > .05) { var l = 6.5 * F.tongue; c.fillStyle = '#e4838d'; c.strokeStyle = '#8b3346'; c.lineWidth = .5; c.beginPath(); c.moveTo(-3.4, deep - 2.4); c.lineTo(-3.5, deep - 2 + l * .7); c.quadraticCurveTo(0, deep - 1 + l * 1.4, 3.5, deep - 2 + l * .7); c.lineTo(3.4, deep - 2.4); c.closePath(); c.fill(); c.stroke(); c.beginPath(); c.moveTo(0, deep - 2); c.lineTo(0, deep - 2 + l * .8); c.stroke(); }
}
/* перерисовывается, только когда выражение заметно изменилось: разглядеть сотую долю взгляда всё равно нельзя, а отдавать лист видеокарте дорого */
var faceKey = '', FACE = 384;
function face(F, t) {
  var key = (F.dizzy > .3 || F.wavy > .01 ? t : 0) + '', n; for (n in F) key += ',' + (typeof F[n] === 'number' ? Math.round(F[n] * 40) : F[n]); if (key === faceKey) return; faceKey = key;
  var c = fc, k = FACE / 50; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, FACE, FACE); c.setTransform(k, 0, 0, k, FACE / 2, 24 * k);
  /* её румянец */
  if (!F.guy) [-1, 1].forEach(function (m) { var g = c.createRadialGradient(m * 16.5, 4.6, 0, m * 16.5, 4.6, 5.4); g.addColorStop(0, 'rgba(240,96,150,' + (.42 + F.happy * .25) + ')'); g.addColorStop(1, 'rgba(240,96,150,0)'); c.fillStyle = g; c.beginPath(); c.arc(m * 16.5, 4.6, 5.4, 0, TAU); c.fill(); });
  eye(c, -1, F.wink > 0 ? Object.assign({}, F, {shut: Math.max(F.shut, F.wink)}) : F, t); eye(c, 1, F, t); mouth(c, F, t);
  c.strokeStyle = '#15111a'; c.lineCap = 'round'; c.lineWidth = 1.9; /* у него брови густые и сдвинуты к носу, у неё - тонкие дужки */
  var bt = F.guy ? 2.3 : .8; [-1, 1].forEach(function (m) { var y = -14.6 - F.brow * 1.7 - F.big * .8 + (F.guy ? 1.1 : -.9), a = [m * (F.guy ? 3.2 : 5), y + F.tilt * 2.4 + (F.guy ? 2.3 : .6)], b = [m * 10, y - 2.8], d = [m * 16, y - F.tilt * 1.8 + 2.6]; c.fillStyle = F.guy ? '#050506' : '#17121c'; c.beginPath(); c.moveTo(a[0], a[1] - bt * .4); c.quadraticCurveTo(b[0] - m, b[1] - .7 - bt * .3, d[0], d[1]); c.quadraticCurveTo(b[0] - m, b[1] + .9 + bt * 1.5, a[0], a[1] + bt); c.closePath(); c.fill(); });
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, faceTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, faceCv);
}

/* ---- позы ---- крыло: [поднято (рад), обнимает вперёд 0..1, сложено 0..1]; L - левое от нас, R - правое */
var REST = {L: [0, 0, 0], R: [0, 0, 0], open: .78, smile: 1, wide: 1, round: 0, brow: .2, tilt: 0, happy: 0, shut: 0, cheer: .3, sly: 0, wavy: 0, head: 0, nod: 0, flip: 0, twist: 0, hop: 0, gy: 0, splay: .1, kick: 0, wink: 0};
function S(t, w, p) { return Math.sin(t * w + (p || 0)); }
/* мягкая волна 0..1 без изломов: на |sin| поза спотыкалась бы каждый взмах */
function W(t, w, p) { return .5 - .5 * Math.cos(t * w + (p || 0)); }
var POSES = {
  /* спит вниз головой, закутался в крылья; k = 0 - замер: так его передаёт заставка */
  doze: function (t, k) { return {L: [-.05, 1, 0], R: [-.05, 1, 0], open: (.10 + .10 * S(t, 1.2)) * k, smile: .6, wide: .5, shut: 1, wink: 1, flip: 1, nod: S(t, 1.2) * .06 * k}; },
  /* приоткрыл один глаз; потом оба, осмотрелся, ещё закутанный */
  peek: function () { return {L: [-.05, 1, 0], R: [-.05, 1, 0], open: 0, smile: .3, wide: .5, wink: 1, brow: .5, tilt: .2, flip: 1, head: .1}; },
  awake: function (t) { return {L: [-.08, .92, .1], R: [-.08, .92, .1], open: .15, smile: .9, wide: .8, brow: .9, flip: 1, head: S(t, 3.1) * .22, twist: S(t, 3.1) * .16}; },
  /* висит вниз головой, зацепившись лапами, крылья скрестил */
  hang: function (t) { return {L: [-.12, .85, .15], R: [-.12, .85, .15], open: .35 * soft(0, .5, S(t, .9)), smile: .9, wide: .8, sly: .7, brow: .4, flip: 1, splay: -.05, head: S(t, 1.2) * .12}; },
  rest: function (t, k) { var talk = soft(-.3, .7, S(t, .53) + S(t, .29, 1) * .6); return {L: [S(t, 1.1) * .045 * k, 0, 0], R: [S(t, 1.1, -.35) * .045 * k, 0, 0], open: mix(.78, .82 * talk, k), wide: mix(1, .8 + .2 * talk, k), head: S(t, .7) * .07 * k, twist: S(t, .43) * .07 * k, hop: S(t, 1.1, -.6) * .7 * k, kick: .06 * k}; },
  fly: function () { return {open: .35, brow: -.1, tilt: .25, sly: .5, splay: .02, kick: .15}; },
  wave: function (t) { return {R: [.92 + S(t, 6.4) * .25, .06, .26 + S(t, 6.4, -1) * .08], L: [-.12 + S(t, 3.2) * .05, 0, .12], open: .75, brow: .9, head: -.14 + S(t, 3.2, -.5) * .05, twist: S(t, 3.2) * .07}; },
  laugh: function (t) { var h = W(t, 11); return {L: [-.25 + h * .10, .62, .25], R: [-.25 + h * .10, .62, .25], open: .72 + .26 * h, happy: 1, brow: .8, nod: -.20 + S(t, 2.6) * .07, head: S(t, 1.9) * .08, hop: h * 2.2, splay: .3, kick: .5}; },
  proud: function (t) { return {L: [-.5, .1, .5], R: [-.5, .1, .5], open: 0, sly: 1, tilt: .5, wide: .8, nod: -.12, twist: S(t, 1.5) * .3, head: S(t, 1.5, -.7) * .06}; },
  yawn: function (t) { return {L: [.62 + S(t, 1.9) * .05, 0, 0], R: [.62 + S(t, 1.9, -.4) * .05, 0, 0], open: 1, round: .85, smile: 0, shut: 1, brow: .9, nod: -.28, hop: 2}; },
  think: function (t) { return {R: [.18, .95, .35], L: [-.3, .3, .4], open: 0, smile: .35, wide: .55, brow: .6, tilt: .15, sly: .3, gy: -.8, head: .16 + S(t, 1) * .05}; },
  cheer: function (t) { var h = W(t, 8); return {L: [.32 + h * .55, 0, 0], R: [.32 + h * .55, 0, 0], open: 1, brow: 1, cheer: 1, hop: W(t, 8, -.6) * 6, head: S(t, 4) * .07, splay: .15 + h * .4}; },
  dance: function (t) { var a = S(t, 4.4); return {L: [a * .5, .1, .1], R: [-a * .5, .1, .1], twist: S(t, 4.4, -.5) * .42, head: S(t, 4.4, -1) * .14, hop: W(t, 8.8) * 3.4, open: .6, happy: 1, brow: .6, splay: .25, kick: .5}; },
  shy: function (t) { return {L: [.10, .92, .2], R: [.10, .92, .2], open: 0, smile: .8, wide: .7, brow: .9, tilt: -.5, head: .2 + S(t, 1.6, -.6) * .05, nod: .2, gy: -.2, twist: S(t, 1.6) * .2}; },
  bliss: function (t) { return {L: [-.15, .4, .2], R: [-.15, .4, .2], open: .25, happy: 1, brow: .7, tilt: -.3, head: S(t, 1.6) * .16, twist: S(t, 1.6, -.7) * .08}; },
  flail: function (t) { return {L: [.35 + S(t, 12) * .42, 0, .1], R: [.35 + S(t, 10.6, 1) * .42, 0, .1], open: 1, round: .55, smile: .1, brow: 1.2, tilt: -.6, splay: .5, kick: 1}; },
  shock: function () { return {L: [.55, 0, 0], R: [.55, 0, 0], open: .9, round: 1, smile: 0, brow: 1.6, tilt: -.3, splay: .9}; },
  dizzy: function (t) { return {L: [-.45 + S(t, 2.7) * .14, 0, .3], R: [-.45 + S(t, 2.7, 2) * .14, 0, .3], open: 0, wavy: 1, smile: 0, brow: .5, tilt: -.5, head: S(t, 2.7) * .24, twist: S(t, 2.7, -.8) * .12}; },
  tease: function (t) { return {L: [.92 + S(t, 8) * .14, .1, .45], R: [.92 + S(t, 8, -.5) * .14, .1, .45], open: .4, wide: .9, sly: .8, brow: .8, head: S(t, 4.6) * .17}; },
  reach: function () { return {L: [.1, .28, 0], R: [.1, .28, 0], open: 1, brow: 1, cheer: .8}; },
  ole: function () { return {L: [.4, 0, 0], R: [-.3, .75, .2], open: .2, sly: 1, tilt: .4, brow: .4, head: -.2}; },
  /* у ёлки: замахнулся крылом, ударил; сидит на макушке и колотит крыльями по веткам */
  /* сидит, свесив лапы, и болтает ими; крыльями опирается */
  sit: function (t) { return {L: [-.62 + S(t, 1.3) * .04, .12, .45], R: [-.62 + S(t, 1.3, 1) * .04, .12, .45], open: .3 * soft(0, .6, S(t, .9)), smile: 1, wide: .9, brow: .3, head: S(t, 1.1) * .22, twist: S(t, .8) * .16, splay: .55, kick: .5}; },
  windup: function () { return {R: [1, 0, 0], L: [-.3, .2, .2], open: .3, sly: 1, brow: .5, tilt: .3, twist: -.45, head: .12}; },
  smack: function () { return {R: [-.35, .6, 0], L: [.35, 0, 0], open: 1, brow: 1, cheer: .8, twist: .5, head: -.12, splay: .6}; },
  shake: function (t) { var j = S(t, 15); return {L: [-.25 + j * .62, .12, .1], R: [-.25 - j * .62, .12, .1], open: .95, brow: .7, happy: soft(.2, .9, S(t, 2.1)), head: S(t, 7.5) * .16, twist: S(t, 7.5, .6) * .24, hop: W(t, 15) * 3, splay: .7, kick: .3}; },
  sad: function () { return {L: [-.4, .3, .4], R: [-.4, .3, .4], open: 0, smile: -.7, wide: .7, brow: .6, tilt: -1, nod: .25}; }
};
/* его повадки. Общие позы ему тоже годятся, а эти - только его или заменяют общие */
var HIS = {
  rest: function (t, k) { var talk = soft(-.1, .9, S(t, .53) + S(t, .29, 1) * .6); return {L: [-.20 + S(t, .8) * .035 * k, .06, .10], R: [-.20 + S(t, .8, -.35) * .035 * k, .06, .10], open: mix(.42, .5 * talk, k), wide: .86, splay: .34, head: S(t, .5) * .06 * k, twist: S(t, .37) * .08 * k, hop: S(t, .8, -.6) * .7 * k, kick: .04 * k}; },
  fly: function () { return {open: 0, smile: .6, brow: -.2, tilt: .2, splay: .1, kick: .15}; },
  /* играет мускулами: то одним крылом, то другим, то обоими */
  flex: function (t) { var a = S(t, 2.3), p = W(t, 9) * .05; return {L: [.95 * soft(-.75, .8, -a) + p, .30, .62], R: [.95 * soft(-.75, .8, a) + p, .30, .62], open: .25, smile: 1, wide: .9, sly: .5, brow: .5, head: S(t, 2.3, -.5) * .2, twist: S(t, 2.3, -.3) * .28, splay: .6}; },
  /* повернулся спиной и чешет зад, поглядывая через плечо */
  scratch: function (t) { var j = S(t, 12.5); return {L: [.12, 0, .95], R: [-1.72 + j * .13, 0, .80], twist: 2.8 + S(t, 2.1) * .06, head: .12 + S(t, 1.3) * .05, nod: -.05, open: .15, smile: .9, wide: .8, happy: soft(0, .5, S(t, 1.3)), sly: .6, brow: .5, splay: .5, kick: .08, hop: W(t, 12.5) * .7}; },
  /* рыгнул: набрал воздуха, выдал, доволен */
  burp: function (t) { return {L: [-.45, .55, .4], R: [-.45, .55, .4], open: .95, round: .75, smile: .2, brow: 1, nod: -.2 + S(t, 17) * .035, hop: S(t, 17, 1) * .5, splay: .5, shut: .75}; },
  relief: function (t) { return {L: [-.6, .75, .4], R: [-.6 + S(t, 4.2) * .1, .75, .4], open: .2, smile: 1, sly: .9, happy: 1, nod: .06, splay: .5}; },
  /* разминает шею */
  neck: function (t) { return {L: [-.45, .1, .45], R: [-.45, .1, .45], open: 0, smile: .4, wide: .7, head: S(t, 2.2) * .5, nod: Math.cos(t * 2.2) * .16, shut: .6, splay: .45}; },
  /* упёрся и тянет левым крылом */
  tug: function (t) { return {L: [.10 + S(t, 14) * .025, .05, 0], R: [-.55, .1, .55], open: .55, smile: -.1, wide: .95, brow: -.3, tilt: .7, shut: .35, splay: .8, twist: -.35}; },
  proud: function (t) { return {L: [-.62, .35, .6], R: [-.62, .35, .6], open: 0, sly: .8, tilt: .4, wide: .85, nod: -.16, twist: S(t, 1.2) * .22, splay: .7}; },
  cheer: function (t) { var h = W(t, 7); return {L: [.78 + h * .25, .2, .5], R: [.78 + h * .25, .2, .5], open: .95, brow: .8, hop: W(t, 7, -.6) * 3.6, splay: .6}; }
};
/* её: подмигнула и поправила ушко */
POSES.flirt = function (t) { return {R: [.98 + S(t, 3.6) * .07, .10, .42], L: [-.30, .25, .30], open: .35, smile: 1, wide: .85, brow: .8, head: -.26 + S(t, 1.9) * .05, twist: S(t, 1.9, -.4) * .22, wink: soft(-.05, .3, S(t, 1.9, 1.2)), splay: 0}; };
/* Поза сменилась - ничего не прыгает: разница между тем, как он стоял, и новой позой мягко тает вместе со своей скоростью: трогается с нуля и так же останавливается, а сама новая поза
   идёт без отставания. У каждой части свой темп: сначала лицо, за ним голова и крылья, последним поворачивается тельце */
var now = null, vel = null, off = null, offV = null, was = null, since = 0, last = -99, SPAN = 5.4, drag = [0, 0], minds = {};
var RATE = flatten({L: [6.2, 5.4, 4.6], R: [5.6, 5, 4.3], open: 11, smile: 9, wide: 9, round: 9, brow: 8, tilt: 8, happy: 9, shut: 9, cheer: 8, sly: 7, wavy: 8, head: 6, nod: 6, flip: 5, twist: 4.6, hop: 7, gy: 8, splay: 6, kick: 6, wink: 12}), QUICK = {doze: 1.5, smack: 4, windup: 1.6, shake: 2, shock: 1.8, flail: 1.7, ole: 1.5};
function flatten(p) { var o = []; Object.keys(REST).forEach(function (k) { var v = p[k] === undefined ? REST[k] : p[k]; if (v.length) o.push(v[0], v[1], v[2]); else o.push(v); }); return o; }
function lift(a) { var o = {}, i = 0; Object.keys(REST).forEach(function (k) { if (REST[k].length) { o[k] = a.slice(i, i + 3); i += 3; } else o[k] = a[i++]; }); o.L.push(drag[0]); o.R.push(drag[1]); return o; }
function posture(name, t, alive) {
  var f = guy && HIS[name] || POSES[name] || (guy ? HIS : POSES).rest, aim = flatten(f(t, alive)), dt = t - last, i, w, j, e, q; last = t;
  if (!now || dt < 0 || dt > .6 || !(alive > 0)) { now = aim; vel = aim.map(function () { return 0; }); off = vel.slice(); offV = vel.slice(); drag = [0, 0]; was = f; return lift(now); }
  if (!(dt > 0)) return lift(now);
  if (f !== was) { var back = flatten(f(t - dt, alive)); for (i = 0; i < aim.length; i++) { off[i] = now[i] - back[i]; offV[i] = clamp(vel[i] - (aim[i] - back[i]) / dt, -14, 14); } was = f; since = t - dt; }
  for (i = 0; i < aim.length; i++) { w = SPAN / RATE[i] / (QUICK[name] || 1); e = Math.min(1, (t - since) / w); j = e * e * e; q = aim[i] + off[i] * (1 - j * (10 - 15 * e + 6 * e * e)) + offV[i] * w * (e - j * (6 - 8 * e + 3 * e * e)); vel[i] = (q - now[i]) / dt; now[i] = q; }
  /* кончик крыла гибкий: тянется следом за рукой */
  [0, 3].forEach(function (n, k) { drag[k] += (clamp(-vel[n] * .085, -.42, .42) - drag[k]) * (1 - Math.exp(-dt * 10)); });
  return lift(now);
}

/* ---- крыло ---- точки от плеча: наружу, вверх, вперёд */
var small = function (p) { return p.map(function (v) { return v * .88; }); };
var ELB = [22, 0, -1], WR = [38, 23, -2], TIP = [[90, 0, -5], [68, -31, -3], [41, -39, 0]], CTL = [[74, 33, -4], [66, 4, -3], [46, -4, -1]], HIP = [2, -32, 5];
ELB = small(ELB); WR = small(WR); TIP = TIP.map(small); CTL = CTL.map(small);
function wingAt(m, o, w) {
  var F = o.flap * (1 - .85 * Math.min(1, Math.max(0, w[1]) + Math.abs(w[0]) * .35)), ph = o.phase, up = Math.pow(.5 + .5 * Math.cos(ph - .35), 2), a1 = F * (.10 + .74 * Math.sin(ph)), a2 = a1 + F * (.70 * Math.sin(ph - 1.05) - .10 - .22 * up), cp = Math.cos(o.pitch), sp = Math.sin(o.pitch), hug = clamp(w[1], 0, 1), fold = clamp(w[2], 0, 1);
  return function (p, billow) {
    var r = Math.hypot(p[0], p[1]), u = clamp(r / 90, 0, 1), k = soft(18, 74, r), a = (mix(a1, a2, k) + w[0] * (.75 + .25 * k) + (w[3] || 0) * k * k) * soft(0, 14, p[0]), x = p[0] * (1 - .34 * F * up * u) * (1 - .42 * fold * u), y = p[1] - 8 * F * up * u - fold * u * 5, z = p[2] - (billow || 0) * (5 + 13 * F * Math.cos(ph - .5)), X, Y, Z;
    /* обнимает: крыло сворачивается вперёд вокруг тельца */
    if (hug > .01) { var q = mix(170, 21, Math.pow(hug, .45)), b = Math.min(3.75, x / q); x = q * Math.sin(b); z += q * (1 - Math.cos(b)) * (1 + .25 * hug) + m * hug * .9; }
    var ca = Math.cos(a), sa = Math.sin(a); X = x * ca - y * sa * cp; Y = y * (1 - (1 - ca) * cp) + (hug > .01 ? Math.min(60, p[0]) * sa : x * sa * cp); Z = z - x * sa * sp;
    /* поднятое до головы крыло уходит назад, за уши: иначе оно проходило бы сквозь них. Когда обнимает - остаётся спереди */
    var high = soft(4, 22, Y) * (1 - soft(.4, .75, hug)); if (Z > -22) Z = mix(Z, -22, high);
    return [m * X, Y, Z];
  };
}

/* ---- рисование частей ---- */
var HERS = [[.105, .092, .125], [.305, .275, .335], [.60, .54, .67], [.25, .215, .29], [.40, .33, .43]], GRAPHITE = [[.040, .042, .048], [.165, .172, .190], [.30, .31, .335], [.15, .155, .175], [.27, .27, .29]];
var cur = null, INK = HERS[0], TIPC = HERS[1], HOT = HERS[2], BONE = HERS[3], SKIN = HERS[4], shells = 12;
function bind(v, idx) { if (cur === v) return; cur = v; gl.bindBuffer(gl.ARRAY_BUFFER, v); gl.vertexAttribPointer(L.aP, 3, gl.FLOAT, false, 32, 0); gl.vertexAttribPointer(L.aN, 3, gl.FLOAT, false, 32, 12); gl.vertexAttribPointer(L.aU, 2, gl.FLOAT, false, 32, 24); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx); }
function paint(m, kind, fur, n, ink, tip, lit, flow) {
  gl.uniform1f(L.uKind, kind); gl.uniform1f(L.uFur, fur); gl.uniform3fv(L.uInk, ink || INK); gl.uniform3fv(L.uTip, tip || TIPC); gl.uniform3fv(L.uHot, HOT); gl.uniform1f(L.uLit, lit || 0); gl.uniform3fv(L.uFlow, flow || [0, -.6, 0]);
  n = Math.round(n * shells / 12); for (var i = 0; i <= n; i++) { gl.uniform1f(L.uH, n ? i / n : 0); gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, 0); }
}
/* у замкнутых объёмов изнанку не рисуем: её не видно, а это четверть всей работы. Уши, крылья, трубки - листы, у них нужны обе стороны */
var CLOSED = /^(head|body|ball|nose|dress)/;
function solid(name, M, T, jaw) { if (CLOSED.test(name)) gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE); if (!mesh[name]) { cur = null; shape(name); } bind(mesh[name].v, mesh[name].i); gl.uniform1f(L.uMode, 0); gl.uniformMatrix3fv(L.uM, false, M); gl.uniform3fv(L.uT, T); gl.uniform1f(L.uJaw, jaw || 0); return mesh[name]; }
function tube(a, b, c, r0, r1, belly, len) { gl.disable(gl.CULL_FACE); bind(mesh.tube.v, mesh.tube.i); gl.uniform1f(L.uMode, 1); gl.uniform3fv(L.uA, a); gl.uniform3fv(L.uB, b); gl.uniform3fv(L.uC, c); gl.uniform4f(L.uR, r0, r1, belly || 0, len || 20); return mesh.tube; }

/* опушка: мягкий меховой жгут; pts - точки по кругу или вдоль края, r - толщина */
var SNOW = [[.62, .575, .655], [.93, .905, .925]], RED = [[.15, .006, .018], [.52, .030, .062]], ICE = [[.05, .09, .26], [.27, .41, .76]], GOLD = [.86, .60, .24];
/* ткань: сплошной слой поверх объёма; far - толщина, body - 1, если это шубка с тенями и складками */
function cloth(m, far, q, body) { gl.uniform1f(L.uCloth, body || .5); paint(m, 0, far, 1, q[0], q[1], 0, [0, 0, 0]); gl.uniform1f(L.uCloth, 0); }
/* подарок: коробка в бархатной бумаге, крышка, лента и бант; k - половина ширины / 10, i - обёртка */
var WRAPS = [RED, [[.012, .06, .045], [.05, .27, .17]], [[.13, .03, .20], [.40, .17, .55]]];
function box10(x, y, z) { x = Math.abs(x) - 8.4; y = Math.abs(y) - 7; z = Math.abs(z) - 8.4; return Math.hypot(Math.max(x, 0), Math.max(y, 0), Math.max(z, 0)) + Math.min(Math.max(x, y, z), 0) - 1.6; }
function present(M, T, k, i) {
  if (!mesh.box) { cur = null; mesh.box = blob(box10, 10); } var D = size(M, k), at = function (x, y, z) { return go(D, [x, y, z], T); }, part = function (a, b, c, y) { return solid('box', mul(D, [a, 0, 0, 0, b, 0, 0, 0, c]), at(0, y, 0)); }, q = WRAPS[i % WRAPS.length];
  cloth(part(1, 1, 1, 0), .1, q); cloth(part(1.07, .24, 1.07, 7.4), .1, q); [[.17, 1.02, 1.03, 0], [1.03, 1.02, .17, 0], [.17, .27, 1.11, 7.4], [1.11, .27, .17, 7.4]].forEach(function (b) { paint(part(b[0], b[1], b[2], b[3]), 3, 0, 0, null, GOLD, .5); });
  [[1, 0], [-1, 0], [.35, .9], [-.35, -.9]].forEach(function (d) { var x = d[0] * 9, z = d[1] * 9; paint(tube(at(0, 9.6, 0), at(x * .5, 18, z * .5), at(x, 13.5, z), 1.3 * k, 1.9 * k, 0, 8), 3, 0, 0, null, GOLD, .5); paint(tube(at(x, 13.5, z), at(x * .8, 9.4, z * .8), at(0, 9.6, 0), 1.9 * k, 1.2 * k, 0, 8), 3, 0, 0, null, GOLD, .5); });
  paint(solid('ball', size(D, 2.3), at(0, 10.6, 0)), 3, 0, 0, null, GOLD, .7);
}
function half(a, b) { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]; }
function fluff(pts, r, fur, n) { for (var i = 1; i < pts.length - 1; i++) paint(tube(half(pts[i - 1], pts[i]), pts[i], half(pts[i], pts[i + 1]), r, r, 0, 12), 0, fur, n, SNOW[0], SNOW[1], 0, [0, -.25, 0]); }
function strap(pts, r, ink) { for (var i = 1; i < pts.length - 1; i++) paint(tube(half(pts[i - 1], pts[i]), pts[i], half(pts[i], pts[i + 1]), r, r, 0, 12), 3, 0, 0, null, ink, .35); }

function begin(g, y, v) {
  gl.useProgram(prog); cur = null; [L.aP, L.aN, L.aU].forEach(function (a) { gl.enableVertexAttribArray(a); }); gl.uniform1f(L.uG, g); gl.uniform1f(L.uY, y); gl.uniform1f(L.uV, v); [L.uCloth, L.uFade, L.uFrost, L.uShort].forEach(function (q) { gl.uniform1f(q, 0); }); gl.uniform2f(L.uCut, -99, 99);
}
/* вещи из мира крылана (ёлка, снег, подарки) тем же мехом, светом и блеском - один раз в картинку. px - сторона картинки, view - сколько единиц от середины до края, y - сдвиг вверх, paintAll(кисти) */
function still3d(px, view, y, paintAll) {
  init(); if (dead) return null; px = Math.min(1000, Math.ceil(px)); if (cv.width < px) cv.width = cv.height = px; shells = 12;
  gl.viewport(0, cv.height - px, px, px); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  begin(1, y, view); gl.uniform1f(L.uGuy, 1); gl.uniform1i(L.uNoise, 0); gl.uniform1i(L.uFace, 1); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, noiseTex);
  paintAll({paint: paint, solid: solid, tube: tube, cloth: cloth, present: present, /* hide(true) - дальше рисуем только глубину: видно не будет, но то, что за этим, закроет */
    hide: function (v) { gl.colorMask(!v, !v, !v, !v); }, fade: function (k, frost) { gl.uniform1f(L.uFade, k); gl.uniform1f(L.uFrost, frost || 0); }, mesh: function (name, balls, k, n) { if (!mesh[name]) mesh[name] = blob(melt(balls, k), n); }, 
    /* мягкая поверхность вокруг оси: f(угол, v) - точка, v от макушки к изнанке */
    skin: function (name, nu, nv, f) { if (!mesh[name]) mesh[name] = sheetOf(nu, nv, function (a, v) { var A = a * TAU, p = f(A, v), x = f(A + .01, v), y = f(A, Math.min(1, v + .004)), z = f(A, Math.max(0, v - .004)), d = [x[0] - p[0], x[1] - p[1], x[2] - p[2]], e = [y[0] - z[0], y[1] - z[1], y[2] - z[2]], n = [e[1] * d[2] - e[2] * d[1], e[2] * d[0] - e[0] * d[2], e[0] * d[1] - e[1] * d[0]], l = Math.hypot(n[0], n[1], n[2]); n = l < 1e-7 ? [0, 1, 0] : [n[0] / l, n[1] / l, n[2] / l]; return [p[0], p[1], p[2], n[0], n[1], n[2], a, v]; }); },
    size: size, mul: mul, rotX: rotX, rotY: rotY, rotZ: rotZ, SNOW: SNOW, RED: RED, GOLD: GOLD});
  [L.aP, L.aN, L.aU].forEach(function (a) { gl.disableVertexAttribArray(a); }); var o = document.createElement('canvas'); o.width = o.height = px; o.getContext('2d').drawImage(cv, 0, 0, px, px, 0, 0, px, px); return o;
}

/* o: t, alive (0 - замер в покое), pose; turn - поворот (0 анфас, 3.14 спина), pitch - наклон вперёд по полёту, climb; flap, phase - взмах; ear, earS, leg - отставание ушей, тельца и лапок; splay - лапки в стороны от удара;
   gx, gy, shut, happy, big, sad, dizzy, tongue - лицо; tilt - голова вбок; coat - новогодний наряд: он - Дед Мороз, она - Снегурочка; swing, lift - как качается шапка; gift 0..1 - подарок в лапах, wrap - какая обёртка */
/* сила телефона: сторона картинки и слои шерсти. На Android начинаем со второй ступени, а не успевает - страница сама просит следующую (slower) */
var LEVELS = [[1080, 14], [740, 9], [540, 8], [400, 6]], level = typeof navigator !== 'undefined' && /Android/.test(navigator.userAgent) ? (weak() ? 2 : 1) : 0, shot = 0;
/* слабое устройство (4 ГБ памяти и меньше или до 4 ядер, как Galaxy Tab A8): сразу простая ступень, а не ждать, пока начнёт тормозить */
function weak() { var n = navigator, mem = n.deviceMemory, cores = n.hardwareConcurrency; return (mem > 0 && mem <= 4) || (cores > 0 && cores <= 4); }
function slower() { if (level < LEVELS.length - 1) level++; return level; }
/* ещё раз та же картинка: ничего заново не считается */
function again(c) { if (shot && !dead) c.drawImage(cv, 0, 0, shot, shot, -VIEW, -VIEW, VIEW * 2, VIEW * 2); }
function draw(c, o) {
  init(); var P = posture(o.pose || 'rest', o.t, o.alive);
  if (dead) { if (!still && window.BAT_ART) { still = new Image(); still.src = BAT_ART.still; } if (still && still.complete && still.naturalWidth) { c.save(); if (guy) c.filter = 'grayscale(1) brightness(.75)'; c.drawImage(still, -VIEW, -VIEW, VIEW * 2, VIEW * 2); c.restore(); } return; }
  var tr = c.getTransform(), scale = Math.sqrt(Math.abs(tr.a * tr.d - tr.b * tr.c)), S0 = Math.max(48, Math.min(LEVELS[level][0], Math.ceil(VIEW * 2 * scale * (scale > 2 ? 1.15 : 1.7)))); if (!(scale > .01)) return;
  /* один лист на всё время: менять его размер на лету - это заминка */
  if (cv.width < S0) cv.width = cv.height = LEVELS[level][0]; shells = S0 > 520 ? LEVELS[level][1] : S0 > 240 ? Math.min(10, LEVELS[level][1]) : 6; var px = S0 / (VIEW * 2);
  face({gx: clamp(o.gx, -1, 1), gy: clamp(o.gy + P.gy, -1, 1), shut: clamp(Math.max(P.shut, o.shut), 0, 1), happy: Math.max(P.happy, o.happy || 0), big: o.big, sad: o.sad, dizzy: o.dizzy, tongue: o.tongue, open: clamp(P.open, 0, 1), smile: P.smile * (1 - o.sad * 1.5), wide: P.wide, round: clamp(P.round, 0, 1), brow: P.brow, tilt: P.tilt, cheer: clamp(P.cheer, 0, 1), sly: P.sly, wavy: clamp(P.wavy, 0, 1), wink: clamp(P.wink, 0, 1), guy: guy}, o.t);
  gl.viewport(0, cv.height - S0, S0, S0); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  begin(GS, OY, VIEW); gl.uniform1f(L.uGuy, guy ? 1 : 0); gl.uniform1i(L.uNoise, 0); gl.uniform1i(L.uFace, 1); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, noiseTex);

  var flip = rotZ(P.flip * Math.PI), B = mul(flip, mul(rotZ(-o.leg * .5), mul(rotY(o.turn + P.twist), rotX(o.pitch)))), O = go(flip, [0, 4 + P.hop - P.flip * 14, 0]), H = mul(flip, mul(rotY(o.turn + o.gx * .32 + P.twist * .3), mul(rotX(o.pitch * .28 + P.nod + o.gy * .22 - (o.climb || 0) * .3), rotZ(-(P.head + o.tilt))))), HO = go(H, [0, 16, 2 + Math.sin(o.pitch) * 7], O), down = go(B, [0, -.7, 0]);
  var puff = 1 + .016 * Math.sin(o.t * 1.6) * clamp(o.alive, 0, 1);
  var CO = guy ? RED : ICE, BC = go(B, [0, -18, 0], O), body = size(B, puff);
  if (!o.coat) paint(solid(guy ? 'bodyHe' : 'body', body, BC), 0, 3.2, 13, null, null, 1, down);
  else {
    /* шубка-безрукавка: только на тельце, крылья выходят из своей шерсти. Бархат, белая опушка по вороту и подолу; у него - складки, полоса спереди и пояс с пряжкой, у неё - гладкое платье */
    trim(); var TR = guy ? coatHe : coatShe, put = function (q) { return go(body, q, BC); }, ty, bm = solid(guy ? 'bodyHe' : 'body', body, BC);
    gl.uniform2f(L.uCut, 8.5, 99); paint(bm, 0, 3, 13, null, null, 0, down); gl.uniform2f(L.uCut, -99, -20); paint(bm, 0, 2.4, 13, null, null, 0, down);
    gl.uniform2f(L.uCut, -20.5, 9.5); cloth(guy ? bm : solid('dress', body, BC), guy ? 1.5 : .6, CO, 1); gl.uniform2f(L.uCut, -99, 99);
    fluff(TR.hem.map(put), 1.9, 1.3, 9); fluff(TR.neck.map(put), 2.3, 1.6, 9); if (guy) fluff(TR.front.map(put), 1.1, .9, 7);
    if (guy) { strap(TR.belt.map(function (q) { return put([q[0], q[1] + .9, q[2]]); }), 1.25, [.07, .055, .06]); strap(TR.belt.map(function (q) { return put([q[0], q[1] - .9, q[2]]); }), 1.25, [.07, .055, .06]); ty = TR.belt[7]; var bz = Math.hypot(ty[0], ty[2]) + 4.6, k = [[-3.1, -9], [-3.1, -4], [3.1, -4], [3.1, -9], [-3.1, -9]].map(function (q) { return put([q[0], q[1], bz]); }); for (ty = 0; ty < 4; ty++) paint(tube(k[ty], half(k[ty], k[ty + 1]), k[ty + 1], .95, .95, 0, 6), 3, 0, 0, null, GOLD, .8); }
  }
  /* лапки: болтаются с отставанием от тельца, брыкаются по очереди (kick), от испуга и удара растопыриваются (splay);
     висит вниз головой (grip) - лапки замирают вместе, прямо вверх, пальцы крючком обхватывают край кнопки */
  var grip = clamp(P.flip, 0, 1);
  [-1, 1].forEach(function (m) {
    var sp = clamp(P.splay + (o.splay || 0), -.2, 1.1) * (1 - grip), run = Math.sin(o.t * 8.5 + m * 1.57) * P.kick * (1 - grip), sway = Math.sin(o.t * 1.7 + m) * .07 * o.alive * (1 - grip), LG = mul(B, mul(rotZ(m * (.08 + sp * .8) * (1 - grip * .6) + o.leg * .8 * (1 - grip) + sway), rotX(-run * .7 + o.pitch * .5 * (1 - grip)))), hip = go(B, [m * 7.5, -35, 3], O);
    var heel = go(LG, [m * .5, -11.5, 1], hip); paint(tube(hip, go(LG, [m * 1.1, -6, 2], hip), heel, guy ? 2.6 : 1.9, guy ? 1.25 : .95, 0, 12), 0, .35, 2, null, SKIN, 0, down);
    /* три пальца веером вперёд и один назад; каждый загнут вниз и кончается острым когтем */
    var FT = mul(LG, mul(rotY(m * .2 * (1 - grip)), rotX(.35 - sp * .9 + run * .5 + grip * 1.15))), fan = .42 + sp * .3 - grip * .12;
    if (grip > .5) {
      /* держится: пальцы тянутся вверх к краю плашки, когти загнуты крючком через край */
      [-1, 0, 1].forEach(function (k) {
        var g = function (side, up, out) { return go(LG, [m * 1.2 + k * side + (k || m) * out, -up, 1.5], heel); }, tip = g(2.5, 6.8, 0);
        paint(tube(heel, g(1.4, 3.6, 0), tip, 1.35, 1, 0, 6), 3, 0, 0, null, SKIN, .1);
        /* коготь: из кончика пальца вверх и крючком наружу-вниз, через край плашки */
        paint(tube(tip, g(2.5, 9.6, .9), g(2.5, 8.4, 2.2), 1, .18, 0, 6), 3, 0, 0, null, [.90, .86, .90], .5);
      });
      return;
    }
    [-1, 0, 1, 2].forEach(function (k) {
      var back = k > 1, a = back ? Math.PI : k * fan, l = back ? 1.6 : 3.1 - Math.abs(k) * .3, x = Math.sin(a), z = Math.cos(a), pt = function (r, y) { return go(FT, [x * r, y, z * r], heel); }, tip = pt(l, -1.3);
      paint(tube(heel, pt(l * .6, .5), tip, .85, .62, 0, 5), 3, 0, 0, null, SKIN, .1); paint(tube(tip, pt(l + 1.5, -1.5), pt(l + 1.7, -3.7), .6, .08, 0, 3), 3, 0, 0, null, [.80, .75, .80], .5);
    });
  });
  /* подарок в лапах */
  if (o.gift > .02) present(mul(B, mul(rotX(.2), rotY(.55))), go(B, [0, -50 - 9 * o.gift, 3], O), o.gift, o.wrap || 0);
  /* голова, уши, нос */
  gl.uniform1f(L.uShort, .74); paint(solid(guy ? 'headHe' : 'head', H, HO, Math.max(P.open, o.tongue * .4) * 3), 1, 2.8, 12, null, null, 0, go(H, [0, -.55, -.2])); gl.uniform1f(L.uShort, 0);
  [-1, 1].forEach(function (m) {
    var E = mul(H, mul(rotZ(-m * (.40 + o.earS) - o.ear), mul(rotX(-.10 - o.pitch * .25), rotY(m * .16)))), at = go(H, [m * (guy ? 15 : 14), 10, -1], HO); if (guy) E = mul(E, [.92, 0, 0, 0, .74, 0, 0, 0, .9]);
    paint(solid('earIn' + m, E, at), 2, 0, 0); paint(solid('earOut' + m, E, at), 0, 1.1, 7, null, null, 0, go(E, [0, .8, 0]));
  });
  var NT = go(H, [0, -.6, 22.3], HO); paint(solid('nose', H, NT), 3, 0, 0, null, [.80, .42, .46], .35); [-1, 1].forEach(function (m) { paint(solid('ball', mul(H, [.78, 0, 0, 0, 1.05, 0, 0, 0, .7]), go(H, [m * 2.35, -.75, 1.75], NT)), 3, 0, 0, null, [.24, .07, .10], 0); });
  /* чубчик из-под колпака: у него торчит вихрами, у неё - мягкий завиток. Качается вместе с ушами */
  (guy ? [[-3.5, 18.6, 7, -7, 26, 8, -11.5, 27.5, 8, 2.3], [-.5, 19, 8, -2.5, 27.5, 10, -5.5, 30.5, 10.5, 2.5], [-6.5, 17.6, 6, -11, 22.5, 7, -15, 22.5, 7, 1.9]] : [[-1, 18.6, 9, -7, 25, 13, -10.5, 18.5, 17, 2.4], [-2.5, 18.8, 7, -10.5, 24.5, 9, -14, 18, 13, 2]]).forEach(function (q, i) {
    var sw = (o.ear * 5 + Math.sin(o.t * 1.4 + i) * .5 * clamp(o.alive, 0, 1)); paint(tube(go(H, [q[0], q[1], q[2]], HO), go(H, [q[3] - sw * .4, q[4], q[5]], HO), go(H, [q[6] - sw, q[7] - Math.abs(o.ear) * 2, q[8]], HO), q[9], .25, .3, 26), 0, 1.1, 5, null, null, 0, go(H, [0, .1, 0]));
  });
  /* колпак: маленький, набекрень, кончик висит и качается */
  if (o.coat) {
    var hb = go(H, [9.5, 18.5 + o.lift * .25, 2], HO), HM = mul(H, mul(rotZ(-.42), rotX(-.08))), HI = CO[0], HT = CO[1], h1 = go(HM, [-1, 15, 0], hb), sw = clamp(o.swing, -1.4, 1.4), h2 = go(HM, [11 + sw * 5, 11, 1], hb); if (P.flip > .5) h2 = [hb[0] + 5, hb[1] - 21, hb[2]];
    cloth(tube(go(HM, [0, -1.5, 0], hb), h1, h2, 8.2, 1.8, .4, 20), .1, [HI, HT]); paint(solid('ring', HM, hb), 0, 1.4, 9, SNOW[0], SNOW[1], 0, [0, -.3, 0]); paint(solid('ball', size(H, 2.5), h2), 0, .75, 9, SNOW[0], SNOW[1], 0, [0, -.3, 0]);
  }
  /* крылья */
  [-1, 1].forEach(function (m) {
    var w = wingAt(m, o, m < 0 ? P.L : P.R), root = go(B, [m * (guy ? 11 : 7), guy ? -6 : -7, -7], O), arm = guy ? 1.55 : 1, at = function (p, b) { return go(B, w(p, b), root); }, SH = [0, 0, 0], i, j, n = 0;
    function finger(k, b) { return bez(WR, CTL[k], TIP[k], b); }
    function inner(b) { return b < .62 ? bez(WR, ELB, SH, b / .62) : [0, 1, 2].map(function (q) { return mix(SH[q], HIP[q], (b - .62) / .38); }); }
    for (var p = 0; p < 3; p++) { var G = []; for (j = 0; j <= WV; j++) for (i = 0; i <= WU; i++) { var a = i / WU, b = j / WV, s = Math.sin(Math.PI * a), bb = b * (1 - .20 * s), A = finger(p, bb), Z = p < 2 ? finger(p + 1, bb) : inner(bb); G.push(at([0, 1, 2].map(function (q) { return mix(A[q], Z[q], a); }), s * b)); }
      for (j = 0; j <= WV; j++) for (i = 0; i <= WU; i++) { var g0 = G[j * (WU + 1) + i], x0 = G[j * (WU + 1) + Math.max(0, i - 1)], x1 = G[j * (WU + 1) + Math.min(WU, i + 1)], y0 = G[Math.max(0, j - 1) * (WU + 1) + i], y1 = G[Math.min(WV, j + 1) * (WU + 1) + i], ax = x1[0] - x0[0], ay = x1[1] - x0[1], az = x1[2] - x0[2], bx = y1[0] - y0[0], by = y1[1] - y0[1], bz = y1[2] - y0[2];
        wingV.set([g0[0], g0[1], g0[2], ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx + .0001, i / WU, j / WV], n); n += 8; } }
    gl.disable(gl.CULL_FACE); cur = null; gl.bindBuffer(gl.ARRAY_BUFFER, wingBuf); gl.bufferData(gl.ARRAY_BUFFER, wingV, gl.DYNAMIC_DRAW); bind(wingBuf, wingI.b); gl.uniform1f(L.uMode, 0); gl.uniformMatrix3fv(L.uM, false, [1, 0, 0, 0, 1, 0, 0, 0, 1]); gl.uniform3fv(L.uT, [0, 0, 0]); gl.uniform1f(L.uJaw, 0); paint(wingI, 4, 0, 0);
    /* рука крыла; у него - с бицепсом */
    paint(tube(at(SH), at([17.6, -2.6, -1]), at(WR), 3.8 * arm, 2.3 * (guy ? 1.25 : 1), guy ? 1.6 : 0, 45), 0, 1.2, 5, null, null, 0, down);
    TIP.forEach(function (q, k) { paint(tube(at(WR), at(CTL[k]), at(q), 1.8, .45, 0, 50), 0, .4, 2, null, BONE, 0, down); }); paint(tube(at(WR), at([32.6, 23.8, 0]), at([30.5, 27, 1]), 1.1, .3, 0, 6), 3, 0, 0, null, [.55, .50, .60], .3);
  });
  [L.aP, L.aN, L.aU].forEach(function (a) { gl.disableVertexAttribArray(a); });
  shot = S0; c.imageSmoothingQuality = level ? 'low' : 'high'; c.drawImage(cv, 0, 0, S0, S0, -VIEW, -VIEW, VIEW * 2, VIEW * 2);
}
/* who: 'he' или 'she'. У каждого своя память о позе: на экране выбора они рисуются оба, по очереди */
function be(who) { if ((who === 'he') === guy) return; minds[guy] = {now: now, vel: vel, off: off, offV: offV, was: was, since: since, drag: drag, last: last}; var c = (guy = who === 'he') ? GRAPHITE : HERS; INK = c[0]; TIPC = c[1]; HOT = c[2]; BONE = c[3]; SKIN = c[4]; var m = minds[guy] || {now: null, vel: null, off: null, offV: null, was: null, since: 0, drag: [0, 0], last: -99}; now = m.now; vel = m.vel; off = m.off; offV = m.offV; was = m.was; since = m.since; drag = m.drag; last = m.last; }
return {draw: draw, again: again, warm: warm, slower: slower, weak: level > 1, be: be, still3d: still3d, poses: {she: Object.keys(POSES), he: Object.keys(POSES).concat(Object.keys(HIS))}};
})();
`;
