// 20 значков vampn без мыши: node make.js -> 01.svg ... 20.svg и sheet.html
const fs = require('fs'), path = require('path');
const lin = (id, a, b, x1 = 0, y1 = 0, x2 = 0, y2 = 1) => `<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
const user = (id, a, b, x1, y1, x2, y2) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
const rad = (id, stops, cx = .5, cy = .5, r = .5) => `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</radialGradient>`;
const drop = (id, y, s, c, o) => `<filter id="${id}" x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="0" dy="${y}" stdDeviation="${s}" flood-color="${c}" flood-opacity="${o}"/></filter>`;
const blur = (id, s) => `<filter id="${id}" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="${s}"/></filter>`;
const icon = (defs, bg, art) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs>${defs}<clipPath id="tile"><rect width="512" height="512" rx="118"/></clipPath></defs><g clip-path="url(#tile)"><rect width="512" height="512" fill="${bg}"/>${art}</g></svg>`;
const deg = a => a * Math.PI / 180;
const P = (cx, cy, r, a) => `${(cx + r * Math.cos(deg(a))).toFixed(1)} ${(cy + r * Math.sin(deg(a))).toFixed(1)}`;
const WORD = 'M0 -8L21 5L45 73L69 5L90 -8L49 104L45 110L41 104ZM192 106V50A46 50 0 1 0 146 100C157 100 167 96.5 175 90ZM146 17A29 33 0 1 1 146 83A29 33 0 1 1 146 17ZM210 106V39A39 39 0 0 1 280 15.5A39 39 0 0 1 350 39V106L333 86V39A22 22 0 0 0 289 39V78L280 96L271 78V39A22 22 0 0 0 227 39V86ZM368 144V50A46 50 0 1 1 414 100C403 100 393 96.5 385 90V122ZM414 17A29 33 0 1 1 414 83A29 33 0 1 1 414 17ZM476 106V42A42 42 0 0 1 560 42V106L543 86V42A25 25 0 0 0 493 42V86Z';
const S = [];
const add = (name, idea, svg) => S.push({name, idea, svg});

add('Грани', 'V, сложенная из двух плоскостей', icon(
  lin('b', '#2a63ff', '#0a1c86') + lin('l', '#ffffff', '#c9dcff') + lin('r', '#8fb6ff', '#3d73f0') + drop('d', 14, 16, '#030a3c', .5), 'url(#b)',
  `<g filter="url(#d)"><path d="M84 108H198L256 282V424Z" fill="url(#l)"/><path d="M428 108H314L256 282V424Z" fill="url(#r)"/></g>`));

add('Туннель', 'поток уходит вглубь, к свету', icon('', '#050b22',
  Array.from({length: 11}, (_, i) => { const k = 660 * .78 ** i, t = i / 10, c = [6 + t ** 1.6 * 200, 24 + t ** .9 * 225, 78 + t ** .6 * 177].map(Math.round); return `<rect x="${256 - k / 2}" y="${256 - k / 2}" width="${k}" height="${k}" rx="${k * .27}" fill="rgb(${c})" transform="rotate(${i * 9} 256 256)"/>`; }).join('')));

add('Неон', 'V из светящейся трубки', icon(
  rad('b', [[0, '#2b2540'], [1, '#101018']], .5, .55, .7) + user('n', '#ff4fa0', '#7d5cff', 130, 130, 382, 380) + blur('g', 26), 'url(#b)',
  `<g fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M132 134L256 382L380 134" stroke="url(#n)" stroke-width="66" filter="url(#g)" opacity=".85"/><path d="M132 134L256 382L380 134" stroke="url(#n)" stroke-width="60"/><path d="M132 134L256 382L380 134" stroke="#ffe9fb" stroke-width="18"/></g>`));

const SH = 'M256 74C312 114 372 128 420 130V262C420 356 348 414 256 446C164 414 92 356 92 262V130C140 128 200 114 256 74Z';
add('Щит', 'V прорезана в щите насквозь', icon(
  lin('b', '#19c98a', '#04724f') + lin('s', '#ffffff', '#c8f7e2') + drop('d', 14, 16, '#013322', .45) + `<mask id="m"><path d="${SH}" fill="#fff"/><path d="M156 96L256 344L356 96" fill="none" stroke="#000" stroke-width="58" stroke-linejoin="miter"/></mask>`, 'url(#b)',
  `<g filter="url(#d)"><path d="${SH}" fill="url(#s)" mask="url(#m)"/></g>`));

const KH = 'M256 84A94 94 0 0 1 312 253L346 428H166L200 253A94 94 0 0 1 256 84Z';
add('Скважина', 'туннель внутри замочной скважины', icon(
  lin('b', '#ffc233', '#f58a07'), 'url(#b)',
  [['#3a1600', 1], ['#7d2f00', .78], ['#d86a00', .57], ['#ffc94a', .37], ['#fffbe6', .19]].map(([c, k]) => `<path d="${KH}" fill="${c}" transform="translate(256 262) scale(${k}) translate(-256 -262)"/>`).join('')));

add('Замок', 'стеклянный замок с V', icon(
  lin('b', '#ffffff', '#cbd8ec') + lin('g', '#4b95ff', '#1140d8') + lin('k', '#33415f', '#141d33') + drop('d', 16, 16, '#0b2a8c', .42), 'url(#b)',
  `<path d="M170 262V186A86 86 0 0 1 342 186V262" fill="none" stroke="url(#k)" stroke-width="46"/><g filter="url(#d)"><rect x="98" y="218" width="316" height="222" rx="62" fill="url(#g)" fill-opacity=".94"/></g><rect x="102" y="222" width="308" height="214" rx="58" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="5"/><path d="M194 278L256 384L318 278" fill="none" stroke="#fff" stroke-width="42" stroke-linecap="round" stroke-linejoin="round"/>`));

add('Кнопка', 'знак включения, внутри клык из буквы V', icon(
  rad('b', [[0, '#ff5468'], [.6, '#d3122f'], [1, '#6d0216']], .5, .3, .85) + drop('d', 10, 12, '#3d000b', .5), 'url(#b)',
  `<g filter="url(#d)"><path d="M${P(256, 278, 150, -48)}A150 150 0 1 1 ${P(256, 278, 150, -132)}" fill="none" stroke="#fff" stroke-width="48" stroke-linecap="round"/><path transform="translate(182 82) scale(1.65 2.02)" d="M0 -8L23 5L45 58L67 5L90 -8L49 104L45 110L41 104Z" fill="#fff"/></g>`));

add('Включено', 'переключатель в положении «включено»', icon(
  lin('b', '#ffffff', '#dbe6fa') + lin('p', '#0b49dc', '#33a0ff') + lin('k', '#ffffff', '#dfeaff') + drop('d', 10, 11, '#04206e', .45) + drop('e', 14, 16, '#1a55c8', .35), 'url(#b)',
  `<g filter="url(#e)"><rect x="52" y="146" width="408" height="220" rx="110" fill="url(#p)"/></g><g filter="url(#d)"><circle cx="350" cy="256" r="88" fill="url(#k)"/></g><path d="M118 222L152 292L186 222" fill="none" stroke="#fff" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/>`));

add('Маршрут', 'путь от вас через сервер к сайту', icon(
  lin('b', '#12265c', '#070f2a') + user('l', '#38f2b8', '#3d8bff', 110, 130, 400, 130), 'url(#b)',
  `<path d="M126 144L256 374L386 144" fill="none" stroke="url(#l)" stroke-width="36" stroke-linejoin="round"/><circle cx="126" cy="144" r="50" fill="#38f2b8"/><circle cx="386" cy="144" r="50" fill="#3d8bff"/><circle cx="256" cy="374" r="66" fill="#fff"/><circle cx="256" cy="374" r="27" fill="#0b1738"/>`));

add('Название', 'слово vampn буквами с сайта', icon(
  lin('b', '#23262f', '#0c0e14') + rad('g', [[0, '#3f8dff'], [1, 'rgba(63,141,255,0)']]) + lin('t', '#ffffff', '#bcd6ff'), 'url(#b)',
  `<ellipse cx="256" cy="372" rx="280" ry="96" fill="url(#g)" opacity=".75"/><rect x="0" y="368" width="512" height="7" fill="#bfe0ff"/><path transform="translate(38 196) scale(.779)" d="${WORD}" fill="url(#t)" fill-rule="evenodd"/>`));

add('VPN', 'три буквы во всю плитку', icon(lin('b', '#ffe14a', '#ffc400'), 'url(#b)',
  `<g fill="none" stroke="#14120a" stroke-width="50" stroke-linejoin="miter" stroke-miterlimit="8"><path d="M52 150L112 340L172 150"/><path d="M216 362V175H262A47 47 0 0 1 262 281H216"/><path d="M356 362V190L442 322V150"/></g>`));

add('Сигнал', 'волны связи складываются в V', icon(
  lin('b', '#8a4dff', '#3a10b8') + lin('w', '#ffffff', '#d9c8ff'), 'url(#b)',
  `<g fill="none" stroke="url(#w)" stroke-width="58">${[126, 218, 310].map(r => `<path stroke="#fff" d="M${P(256, 424, r, -124)}A${r} ${r} 0 0 1 ${P(256, 424, r, -56)}"/>`).join('')}</g><path d="M256 424L${P(256, 424, 72, -124)}A72 72 0 0 1 ${P(256, 424, 72, -56)}Z" fill="#fff" stroke="#fff" stroke-width="10" stroke-linejoin="round"/>`));

const V7 = [[0, 6], [0, 6], [1, 5], [1, 5], [2, 4], [2, 4], [3]];
add('Шифр', 'V проступает из точек шифра', icon(
  lin('b', '#062a2e', '#02090c') + user('v', '#7dffe0', '#00b3c7', 88, 88, 424, 424), 'url(#b)',
  V7.map((on, y) => [0, 1, 2, 3, 4, 5, 6].map(x => `<circle cx="${88 + x * 56}" cy="${88 + y * 56}" r="${on.includes(x) ? 27 : 8}" fill="${on.includes(x) ? 'url(#v)' : '#1f6a70'}"/>`).join('')).join('')));

const LINK = '<rect x="-62" y="-122" width="124" height="244" rx="62" fill="none" stroke-width="50"/>';
add('Звенья', 'связь, которую не разорвать', icon(
  lin('b', '#7fd0ff', '#2b8df0') + drop('d', 8, 8, '#04306b', .4) + '<clipPath id="c"><rect x="-140" y="0" width="140" height="150"/></clipPath>', 'url(#b)',
  `<g transform="translate(256 256) rotate(45)"><g transform="translate(0 -78)" stroke="#fff" filter="url(#d)">${LINK}</g><g transform="translate(0 78)" stroke="#0c2c66" filter="url(#d)">${LINK}</g><g transform="translate(0 -78)" stroke="#fff" clip-path="url(#c)">${LINK}</g></g>`));

add('Затмение', 'вас не видно, свет остаётся', icon(
  rad('g', [[0, '#ff8a1f'], [.55, '#ff5a00'], [.75, 'rgba(255,80,0,.35)'], [1, 'rgba(255,80,0,0)']]) + blur('f', 7) + user('r', '#fff3d6', '#ff6a00', 400, 120, 150, 400), '#08070a',
  `<circle cx="276" cy="238" r="246" fill="url(#g)"/><circle cx="256" cy="256" r="152" fill="none" stroke="url(#r)" stroke-width="16" filter="url(#f)"/><circle cx="250" cy="262" r="150" fill="#08070a"/><circle cx="364" cy="150" r="30" fill="#fff" filter="url(#f)"/><circle cx="364" cy="150" r="20" fill="#fff"/>`));

add('Куб', 'данные внутри закрытого блока', icon(
  lin('b', '#c9fff3', '#4fdcc8') + lin('t', '#ffffff', '#e2fffa') + lin('l', '#12a598', '#0a7f7a') + lin('r', '#075157', '#033339') + drop('d', 14, 14, '#02504f', .35), 'url(#b)',
  `<g filter="url(#d)" stroke-linejoin="round" stroke-width="14"><path d="M256 78L408 164L256 250L104 164Z" fill="url(#t)" stroke="url(#t)"/><path d="M96 192L244 276V440L96 356Z" fill="url(#l)" stroke="url(#l)"/><path d="M416 192L268 276V440L416 356Z" fill="url(#r)" stroke="url(#r)"/></g>`));

add('Портал', 'стрелка проходит сквозь кольцо', icon(
  lin('b', '#ff9a5a', '#f2316c', 0, 0, 1, 1), 'url(#b)',
  `<g transform="rotate(-45 256 256)" fill="none"><path d="M226 78A80 178 0 0 0 226 434" stroke="#ffd3bd" stroke-width="40"/><path d="M50 256H440M330 146L440 256L330 366" stroke="#fff" stroke-width="46" stroke-linecap="round" stroke-linejoin="round"/><path d="M226 78A80 178 0 0 1 226 434" stroke="#5c0a3c" stroke-width="40"/></g>`));

const FANG = 'M62 -20H234C240 120 228 250 196 356C128 270 70 130 62 -20Z';
add('Клыки', 'намёк на имя vampn, без персонажа', icon(
  lin('b', '#3a0713', '#12030a') + user('t', '#ffffff', '#cfd4e2', 0, 40, 0, 356) + lin('q', '#ff4a63', '#d40a30') + drop('d', 14, 16, '#000', .55), 'url(#b)',
  `<g filter="url(#d)"><path d="${FANG}" fill="url(#t)"/><path d="${FANG}" fill="url(#t)" transform="matrix(-1 0 0 1 512 0)"/></g><path d="M316 366C342 404 356 424 356 444A40 40 0 0 1 276 444C276 424 290 404 316 366Z" fill="url(#q)"/>`));

add('Лента', 'две прозрачные ленты сходятся в V', icon(
  lin('a', '#6a3dff', '#1fb6ff') + lin('c', '#ffb300', '#ff3d77'), '#ffffff',
  `<g style="mix-blend-mode:multiply"><rect x="-54" y="-352" width="108" height="352" rx="54" transform="translate(246 430) rotate(-25)" fill="url(#a)"/></g><g style="mix-blend-mode:multiply"><rect x="-54" y="-352" width="108" height="352" rx="54" transform="translate(266 430) rotate(25)" fill="url(#c)"/></g>`));

add('Скорость', 'V, разогнанная в полосы', icon(lin('b', '#d4ff3f', '#9be80a') + '<clipPath id="c"><rect x="0" y="100" width="512" height="66"/><rect x="0" y="182" width="512" height="66"/><rect x="0" y="264" width="512" height="66"/><rect x="0" y="346" width="512" height="66"/></clipPath>', 'url(#b)',
  `<g fill="#0c2a12" clip-path="url(#c)"><path d="M150 100H262L272 268L352 100H470L298 412H188Z"/><path d="M52 182H200V248H84Z"/><path d="M112 264H200V330H144Z"/></g>`));

const n = i => String(i + 1).padStart(2, '0');
S.forEach((s, i) => fs.writeFileSync(path.join(__dirname, n(i) + '.svg'), s.svg));
const im = (i, w) => `<img src="${n(i)}.svg" width="${w}" height="${w}">`;
fs.writeFileSync(path.join(__dirname, 'sheet.html'), `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:P;src:url(../../../../../site/fonts/IBMPlexSans-Regular.ttf)}@font-face{font-family:P;font-weight:600;src:url(../../../../../site/fonts/IBMPlexSans-SemiBold.ttf)}
body{margin:0;padding:36px;width:1528px;background:#e6e9ef;color:#12151d;font:400 16px/1.35 P;display:grid;grid-template-columns:repeat(5,1fr);gap:36px 26px}
b{display:block;font-size:20px;margin-top:14px}p{margin:2px 0 12px;color:#4a5263;min-height:44px}.big{display:block}
.s{display:flex;align-items:center;gap:16px;padding:10px 14px;height:68px;box-sizing:border-box}.s+.s{background:#120a2c;border-radius:0 0 14px 14px}.s{background:#fff;border-radius:14px 14px 0 0}</style>
${S.map((s, i) => `<div>${im(i, 236).replace('<img', '<img class="big"')}<b>${i + 1}. ${s.name}</b><p>${s.idea}</p>${[0, 1].map(() => `<div class="s">${im(i, 48)}${im(i, 32)}${im(i, 24)}${im(i, 16)}</div>`).join('')}</div>`).join('')}`);
console.log(S.length);
