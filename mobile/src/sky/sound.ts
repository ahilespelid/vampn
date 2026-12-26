/**
 * Звук vampn: всё синтезируется на месте (Web Audio), файлов и сети нет. Один и тот же код в живом шаре и в заставке.
 *
 * История: зимняя ночь - ветер и далёкий колокол, хлопанье крыльев приближается, крылан пищит «я здесь», звенит тема vampn
 * (ля, ре, фа, ля). Включаем VPN: заряд, тихие колокольчики ожидания, и та же тема, но в мажоре - дома и под защитой. Выключаем: тема вниз.
 * Крылан живёт в той же тональности: каждое нажатие подряд - следующая нота, поэтому любая игра складывается в мелодию.
 *
 * В skyHtml.ts вставляется при запуске, в заставку - сборкой mobile/design/intro/build.js (после правки пересобрать).
 * Обратных кавычек и ${} внутри быть не должно.
 */
export const soundJs = String.raw`
var sound = (function () {
var cx = null, out = null, room = null, hiss = null, on = false, quiet = false, lastAt = {}, mul = 1, wind = null, purr = null, TAU = Math.PI * 2;
/* ре минор без резких нот: что ни нажми, звучит складно */
var SCALE = [293.66, 349.23, 392, 440, 523.25, 587.33, 698.46, 783.99, 880, 1046.5, 1174.66, 1396.91, 1567.98, 1760];
function rnd(a, b) { return a + Math.random() * (b - a); }
function note(n) { return SCALE[Math.max(0, Math.min(SCALE.length - 1, Math.round(n)))]; }
/* собрать пульт: общий выход с ограничителем и ночной зал с эхом */
function build(ctx) {
  cx = ctx; wind = purr = null; var lim = cx.createDynamicsCompressor(); lim.threshold.value = -16; lim.ratio.value = 9; lim.attack.value = .003; lim.release.value = .18;
  out = cx.createGain(); out.gain.value = .55; out.connect(lim); lim.connect(cx.destination);
  var n = Math.floor(cx.sampleRate * 1.7), ir = cx.createBuffer(2, n, cx.sampleRate), c, i, d;
  for (c = 0; c < 2; c++) { d = ir.getChannelData(c); for (i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2); }
  var hall = cx.createConvolver(); hall.buffer = ir; room = cx.createGain(); room.gain.value = .3; room.connect(hall); hall.connect(out);
  hiss = cx.createBuffer(1, cx.sampleRate * 2, cx.sampleRate); d = hiss.getChannelData(0); for (i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}
function wake() {
  if (!on || quiet) return false;
  if (!cx) { var A = window.AudioContext || window.webkitAudioContext; if (!A) return false; try { build(new A()); } catch (e) { return false; } }
  /* браузер разрешает звук только после первого нажатия: до него молчим, а не копим */
  if (cx.state === 'suspended' && cx.resume) { var r = cx.resume(); if (r && r.catch) r.catch(function () {}); }
  return cx.state !== 'suspended';
}
function voice(gain, pan, wet) { var g = cx.createGain(), p = cx.createStereoPanner ? cx.createStereoPanner() : null; if (p) { p.pan.value = Math.max(-.8, Math.min(.8, pan || 0)); g.connect(p); p.connect(out); if (wet) p.connect(room); } else { g.connect(out); if (wet) g.connect(room); } g.gain.value = 0; g.peak = gain * mul; return g; }
function shape(g, t, up, len) { g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(.0002, g.peak), t + up); g.gain.exponentialRampToValueAtTime(.0001, t + up + len); }
/* тон, который скользит по списку частот */
function tone(type, freqs, at, len, gain, pan, wet, up) {
  var t = cx.currentTime + (at || 0), o = cx.createOscillator(), g = voice(gain, pan, wet); o.type = type; o.frequency.setValueAtTime(freqs[0], t);
  for (var i = 1; i < freqs.length; i++) o.frequency.exponentialRampToValueAtTime(freqs[i], t + len * i / (freqs.length - 1));
  shape(g, t, up || .006, len); o.connect(g); o.start(t); o.stop(t + len + (up || .006) + .05);
}
function air(from, to, at, len, gain, pan, q, type, up) {
  var t = cx.currentTime + (at || 0), s = cx.createBufferSource(), f = cx.createBiquadFilter(), g = voice(gain, pan, false); s.buffer = hiss; f.type = type || 'bandpass'; f.Q.value = q || 1;
  f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + len); shape(g, t, up || len * .3, len * .7); s.connect(f); f.connect(g); s.start(t, Math.random()); s.stop(t + len + (up || 0) + .1);
}
/* колокольчик: основной тон и негармоничные призвуки, каждый гаснет быстрее */
function bell(freq, at, gain, pan, len) { len = len || 1.3; [[1, 1, 1], [2.01, .42, .62], [2.98, .2, .4], [5.4, .09, .18]].forEach(function (q) { if (freq * q[0] < 9000) tone('sine', [freq * q[0], freq * q[0] * .999], at, len * q[2], gain * q[1], pan, q[0] < 3, .003); }); }
function squeak(at, gain, pan, hi) { var f = (hi || 1) * rnd(1650, 1950); tone('triangle', [f, f * 1.55, f * 1.12], at, .085, gain, pan, true); tone('sine', [f * 2, f * 3, f * 2.2], at, .07, gain * .25, pan); }

/* голосок крылана: мягкий, с дрожанием; f - по каким нотам ведёт */
function coo(f, at, len, gain, pan, up) { tone('triangle', f, at, len, gain, pan, true, up || .03); tone('sine', f.map(function (v) { return v * 2.01; }), at, len * .8, gain * .22, pan, false, up || .03); }
function jingle(at, gain, pan) { [3520, 4430, 5270].forEach(function (f, i) { tone('sine', [f, f * .998], at + i * .006, .16, gain * (1 - i * .25), pan, true, .002); }); }

var PLAY = {
  /* --- настроение: крылан сам по себе --- */
  hey: function (o) { coo([700, 1050], 0, .11, .12, o.pan); coo([880, 1320, 1180], .15, .17, .12, o.pan); },
  swish: function (o) { air(420, 900, 0, .16, .05, o.pan, 1.1); },
  ha: function (o) { var f = 940 - (o.n % 6) * 55; coo([f, f * 1.22, f * .8], 0, .12, .13, o.pan, .01); air(1500, 800, 0, .07, .03, o.pan, 1, 'bandpass', .01); },
  proud: function (o) { [3, 5, 8].forEach(function (n, i) { bell(note(n), i * .12, .06, o.pan, .9); }); coo([520, 610, 500], .42, .38, .1, o.pan, .06); },
  yawn: function (o) { air(300, 1100, 0, .8, .045, o.pan, 1.2, 'bandpass', .45); coo([430, 760, 700, 300], .45, 1.25, .12, o.pan, .3); coo([330, 260], 1.85, .16, .05, o.pan); },
  think: function (o) { coo([430, 455, 420], 0, .5, .09, o.pan, .08); coo([400, 520], .75, .32, .08, o.pan, .06); },
  idea: function (o) { bell(note(9), 0, .09, o.pan, 1.2); bell(note(12), .09, .08, o.pan, 1.4); coo([800, 1250], .05, .12, .08, o.pan); },
  cheer: function (o) { coo([620, 1240, 1100], 0, .38, .13, o.pan); [5, 7, 8, 10].forEach(function (n, i) { bell(note(n), .08 + i * .07, .06, (i - 1.5) * .3, 1.1); }); },
  hop: function (o) { tone('sine', [300, 620], 0, .09, .09, o.pan); jingle(.02, .02, o.pan); },
  dance: function (o) { var n = [5, 8, 7, 10, 8, 7, 5, 3][o.n % 8]; bell(note(n), 0, .08, o.pan, .6); jingle(0, .035, o.pan); if (o.n % 2) jingle(.24, .018, o.pan); else tone('sine', [130, 62], 0, .11, .16, o.pan); },
  shy: function (o) { coo([980, 860], 0, .1, .07, o.pan); coo([1040, 820, 900], .2, .26, .07, o.pan); },
  lullaby: function (o) { [8, 7, 5, 3].forEach(function (n, i) { bell(note(n), i * .3, .045 - i * .006, o.pan, 1.3); }); },
  snore: function (o) { for (var i = 0; i < 9; i++) air(210, 160, .05 + i * .085, .075, .02 + i * .006, o.pan, 2.6, 'bandpass', .02); tone('sine', [1150, 820], 1.3, .7, .03, o.pan, true, .2); },
  wakeup: function (o) { squeak(0, .1, o.pan, 1.15); coo([600, 900], .12, .12, .08, o.pan); },
  joy: function (o) { coo([480, 980, 1180], 0, .5, .12, o.pan, .06); air(300, 1500, 0, .6, .06, o.pan, .9); },
  dizzy: function (o) { [0, .3, .6].forEach(function (a, i) { coo([560 - i * 70, 720 - i * 80, 520 - i * 70], a, .28, .08 - i * .015, i % 2 ? .3 : -.3); }); for (var i = 0; i < 5; i++) bell(note(9 + (i * 2) % 5), .1 + i * .2, .022, i % 2 ? .4 : -.4, .5); },
  stretch: function (o) { tone('sine', [210, 560], 0, .24, .13, o.pan); coo([800, 1300, 1150], .06, .26, .09, o.pan); },
  flyin: function (o) { air(200, 1100, 0, 1.5, .07, o.pan, .8, 'bandpass', .9); bell(note(5), 1, .04, .3, 1.2); bell(note(8), 1.2, .04, -.3, 1.4); },
  /* --- крылан --- */
  flap: function (o) { var f = o.force; air(330 + f * 260, 120, 0, .15 + f * .05, .05 + f * .13, o.pan, .7, 'lowpass', .03); },
  press: function (o) { tone('sine', [250, 120], 0, .1, .28, o.pan); air(900, 300, 0, .07, .07, o.pan, .8, 'lowpass', .004); },
  toss: function (o) { var n = Math.min(13, o.n + 2); tone('sine', [190, 520 + n * 22], 0, .16, .22, o.pan); bell(note(n), .012, .17, o.pan, .9 + n * .03); if (o.n % 3 === 1) squeak(.05, .07, o.pan); if (o.n > 3) bell(note(n + 2), .07, .07, -o.pan, .7); air(500, 1900, .02, .24, .06, o.pan, 1.2); },
  bump: function (o) { var g = Math.min(.2, .07 + o.force * .035); tone('sine', [170, 95], 0, .12, g * 1.5, o.pan); bell(note(6 + o.force * 1.4), 0, g * .7, o.pan, .8); },
  dodge: function (o) { air(360, 1500, 0, .13, .13, o.pan, 1.6); air(1500, 320, .11, .2, .09, o.pan * 1.6, 1.4); if (Math.random() < .4) squeak(.14, .045, o.pan, 1.1); },
  back: function (o) { tone('sine', [520, 640], .1, .09, .03, o.pan, true); },
  takeoff: function (o) { air(260, 900, 0, .5, .08, o.pan, .9); },
  dash: function (o) { tone('square', [180, 940], 0, .16, .028, o.pan); air(500, 3000, .02, .3, .13, o.pan, 1.4); },
  duck: function (o) { tone('sine', [620, 240], 0, .13, .13, o.pan); squeak(.02, .05, o.pan, 1.2); },
  twinkle: function (o) { bell(2349, 0, .1, o.pan, 1.6); bell(3136, .09, .06, o.pan, 1.3); },
  home: function (o) { squeak(0, .045, o.pan, .9); bell(note(5), .1, .05, o.pan, .8); },
  content: function (o) { tone('sine', [480, 600, 520], 0, .22, .06, o.pan, true); },
  heart: function (o) { bell(note(rnd(7, 11)), 0, .035, o.pan, .9); },
  scare: function (o) { squeak(0, .12, o.pan, 1.25); squeak(.11, .09, o.pan, 1.05); squeak(.21, .06, o.pan, .95); },
  bonk: function (o) { tone('triangle', [330, 180], 0, .3, .3, o.pan, true); bell(415, 0, .16, o.pan, 1.1); air(2400, 700, 0, .06, .1, o.pan, .7, 'lowpass', .002); for (var i = 0; i < 5; i++) tone('sine', [140 + i * 22, 260 + i * 16, 150 + i * 22], .5 + i * .16, .15, .1 - i * .015, o.pan); for (i = 0; i < 6; i++) bell(note(9 + (i * 2) % 5), .62 + i * .22, .03, i % 2 ? .4 : -.4, .5); },
  pop: function (o) { tone('sine', [300, 1500], .1, .1, .22, o.pan); squeak(.17, .13, o.pan, 1.3); tone('sine', [500, 1250, 420], .2, .75, .06, o.pan, true); tone('sine', [420, 170], 1.12, .12, .16, o.pan); },
  spin: function (o) { for (var i = 0; i < 9; i++) air(500 + (i % 2) * 500, 1300, i * i * .012 + i * .05, .12, .08 - i * .005, i % 2 ? .5 : -.5, 1.8); tone('sine', [300, 900, 500, 700, 330], .1, 1.3, .05, o.pan, true); for (i = 0; i < 5; i++) bell(note(8 + (i * 2) % 5), 1.3 + i * .24, .03, i % 2 ? .4 : -.4, .5); },
  tease: function (o) { air(400, 2200, 0, .2, .11, o.pan, 1.4); [0, .17, .34, .51].forEach(function (a, i) { tone('triangle', i % 2 ? [587, 560] : [784, 750], .6 + a, .13, .075, o.pan, true); }); for (var i = 0; i < 9; i++) air(170, 120, 1.36 + i * .045, .04, .1, o.pan, 2.5, 'bandpass', .004); },
  hide: function (o) { squeak(0, .13, o.pan, 1.35); squeak(.12, .1, o.pan, 1.2); for (var i = 0; i < 6; i++) tone('triangle', [420 + (i % 2) * 90, 380], .1 + i * .065, .05, .06, o.pan); tone('sine', [392, 523], 2.55, .16, .055, .5, true); tone('sine', [523, 440, 587], 4.5, .24, .055, 0, true); },
  /* каждые пять нажатий подряд - перезвон, каждые десять - салют */
  chime: function () { [5, 7, 8, 10].forEach(function (n, i) { bell(note(n), i * .055, .09, (i - 1.5) * .3, 1.4); }); },
  salute: function () { tone('sine', [260, 1300], 0, .34, .06, 0, true); [0, .13, .29].forEach(function (a, i) { air(3200, 260, .34 + a, .5, .15, (i - 1) * .6, .6, 'lowpass', .004); tone('sine', [120, 48], .34 + a, .25, .25, (i - 1) * .5); }); [5, 7, 8, 10, 12, 13].forEach(function (n, i) { bell(note(n), .4 + i * .07, .085, (i % 3 - 1) * .5, 1.9); }); },
  /* сам шар - инструмент: выше точка - выше нота */
  globe: function (o) { bell(note(o.n), 0, .12, o.pan, 1.2); air(1400, 500, 0, .1, .025, o.pan, .8, 'lowpass', .004); },
  /* --- приложение --- */
  charge: function () { tone('triangle', [110, 880], 0, .56, .07, 0, true); air(240, 2600, 0, .58, .06, 0, 2.2, 'bandpass', .4); tone('sine', [82, 55], .55, .3, .3, 0); },
  discharge: function () { tone('triangle', [660, 130], .05, .6, .055, 0, true); air(2200, 240, .05, .6, .05, 0, 2); },
  wait: function (o) { bell(note([3, 5, 6, 5, 8, 6][o.n % 6]), 0, .045, o.n % 2 ? .35 : -.35, .9); },
  on: function () { [440, 587.33, 739.99, 880, 1174.66].forEach(function (f, i) { bell(f, i * .115, .15 - i * .012, (i - 2) * .22, 2.4); }); [146.83, 220, 369.99].forEach(function (f) { tone('triangle', [f, f * 1.002], .42, 2.1, .06, 0, true, .25); }); air(300, 1800, .1, .9, .07, 0, .8); },
  off: function () { [880, 698.46, 587.33, 440].forEach(function (f, i) { bell(f, i * .13, .1 - i * .012, (1.5 - i) * .2, 1.4); }); tone('triangle', [220, 146.83], .4, .9, .06, 0, true, .1); },
  bad: function () { tone('triangle', [349, 330], 0, .2, .13, 0, true); tone('triangle', [277, 247], .19, .42, .13, 0, true); },
  good: function () { bell(587.33, 0, .11, -.2, 1.1); bell(880, .1, .11, .2, 1.5); },
  soft: function () { bell(note(4), 0, .05, 0, .8); },
  ping: function () { bell(note(8), 0, .07, 0, .8); },
  tap: function () { tone('sine', [520, 360], 0, .045, .075, 0); },
  tick: function () { tone('sine', [440, 680], 0, .06, .08, 0); bell(note(8), .03, .03, 0, .5); },
  /* --- заставка --- */
  tower: function () { [[146.83, .13], [174.61, .035], [293.66, .07], [349.23, .045], [440, .03]].forEach(function (q, i) { tone('sine', [q[0], q[0] * .998], 0, 4.2 - i * .6, q[1], -.35, true, .008); }); },
  hello: function (o) { squeak(0, .11, o.pan); squeak(.13, .13, o.pan, 1.18); },
  arrive: function () { air(180, 1300, 0, .9, .16, 0, .7, 'bandpass', .55); tone('sine', [70, 42], .5, .7, .22, 0); for (var i = 0; i < 7; i++) bell(note(7 + i % 6), .55 + i * .08, .028, (i % 2 ? 1 : -1) * .5, .9); },
  theme: function () { [440, 587.33, 698.46, 880].forEach(function (f, i) { bell(f, i * .27, .13, (i - 1.5) * .3, 2.8); }); [146.83, 220, 349.23].forEach(function (f) { tone('triangle', [f, f * 1.001], .1, 3, .045, 0, true, .7); }); bell(1760, 1.15, .04, .3, 2); },
  leave: function () { air(1500, 200, 0, 1, .09, 0, .8, 'bandpass', .3); [880, 698.46, 587.33].forEach(function (f, i) { bell(f, i * .14, .05, 0, 1.2); }); }
};
/* одинаковые звуки не чаще: дробь из десятка хлопков не нужна никому */
var GAP = {ha: .2, dance: .2, hop: .2, swish: .3, flap: .09, press: .03, toss: .03, globe: .035, bump: .06, dodge: .16, heart: .3, wait: .1};
/* выравнивание на слух: шумы и писки сами по себе тише колокольчиков */
var GAIN = {hey: 1.6, swish: 8, ha: 4, proud: 1.2, yawn: .85, think: 1.6, idea: .8, hop: 3.5, dance: 2.3, shy: 2, lullaby: 1.5, snore: 2, wakeup: 1.8, joy: 1.3, dizzy: 2, stretch: 1.8, flyin: 1.4, flap: 6, press: 4, toss: 1.5, bump: 2.8, dodge: 6, back: 2, takeoff: 4, dash: 5.5, duck: 5, content: 6, heart: 2.2, scare: 2.2, bonk: 1.7, pop: 1.3, spin: 2.6, tease: 2.6, hide: 2, globe: 2.4, discharge: 4, wait: 2, ping: 2.4, soft: 2.6, tap: 6, tick: 4.5, hello: 1.8, home: 1.6, twinkle: 1.3, salute: .9};
function sing(name, o) { mul = (GAIN[name] || 1) * (o.vol === undefined ? 1 : o.vol); try { PLAY[name](o); } finally { mul = 1; } }
function play(name, o) {
  if (!PLAY[name] || !wake()) return false; var t = cx.currentTime; if (t - (lastAt[name] === undefined ? -9 : lastAt[name]) < (GAP[name] || .05)) return false; lastAt[name] = t;
  o = o || {}; sing(name, {vol: o.vol, pan: o.pan || 0, force: o.force || 0, n: o.n || 0}); return true;
}
/* какая поза как звучит: start - когда начал, later - через сколько секунд ещё, beat - в такт движению (та же частота, что у позы в puppet.ts) */
var SCORE = {wave: {start: 'hey', beat: 'swish', w: 5}, laugh: {beat: 'ha', w: 9}, proud: {start: 'proud'}, yawn: {start: 'yawn'}, think: {start: 'think', later: [2.3, 'idea']}, cheer: {start: 'cheer', beat: 'hop', w: 7},
  dance: {beat: 'dance', w: 6.5}, shy: {start: 'shy'}, nap: {start: 'lullaby', beat: 'snore', w: .7}, reach: {start: 'joy'}, dizzy: {start: 'dizzy'}, flail: {start: 'stretch'}}, now = {pose: '', t: 0, n: 0};
/* звать каждый кадр. Звук идёт вместе с позой, поэтому прерванный танец или сон сразу замолкает */
function follow(pose, t, o) {
  var q = SCORE[pose], k;
  if (pose !== now.pose) { if (now.pose === 'nap' && pose) play('wakeup', o); now = {pose: pose, at: t, t: t, n: 0}; if (q && q.start) play(q.start, o); return; }
  if (q && q.beat) { k = Math.floor(t * q.w / Math.PI); if (k > Math.floor(now.t * q.w / Math.PI)) play(q.beat, {pan: o.pan, vol: o.vol, n: now.n++}); }
  if (q && q.later && t - now.at >= q.later[0] && now.t - now.at < q.later[0]) play(q.later[1], o);
  now.t = t;
}
/* ветер: ровный шум с медленными порывами; level 0 - тихо гаснет */
function breeze(level) {
  if (!cx || cx.state === 'suspended' || !on || quiet) { if (!level || !wake()) return; }
  if (!wind) { if (!level) return; var s = cx.createBufferSource(), f = cx.createBiquadFilter(), l = cx.createOscillator(), lg = cx.createGain(); wind = cx.createGain(); wind.gain.value = 0; s.buffer = hiss; s.loop = true; f.type = 'bandpass'; f.frequency.value = 330; f.Q.value = 1.1; l.frequency.value = .11; lg.gain.value = 150; l.connect(lg); lg.connect(f.frequency); s.connect(f); f.connect(wind); wind.connect(out); s.start(); l.start(); wind.want = 0; }
  if (Math.abs(level - wind.want) > .004 || (!level && wind.want)) { wind.want = level; wind.gain.cancelScheduledValues(cx.currentTime); wind.gain.setTargetAtTime(level, cx.currentTime, level ? 1.2 : 1.8); }
}
/* мурчание, пока гладят */
function purring(level) {
  if (!cx || (!purr && level < .05)) return; if (cx.state === 'suspended' || !on || quiet) level = 0;
  if (!purr) { var o = cx.createOscillator(), a = cx.createOscillator(), ag = cx.createGain(), am = cx.createGain(), f = cx.createBiquadFilter(); purr = cx.createGain(); purr.gain.value = 0; o.type = 'sawtooth'; o.frequency.value = 74; a.frequency.value = 23; ag.gain.value = .5; am.gain.value = .5; f.type = 'lowpass'; f.frequency.value = 330; a.connect(ag); ag.connect(am.gain); o.connect(am); am.connect(f); f.connect(purr); purr.connect(out); o.start(); a.start(); purr.want = 0; }
  if (Math.abs(level - purr.want) > .03 || (!level && purr.want)) { purr.want = level; purr.gain.setTargetAtTime(level * .2, cx.currentTime, .15); }
}
function set(v) { on = !!v; if (!on && cx) { if (cx.suspend) cx.suspend(); } else if (on) wake(); }
function hush(v) { quiet = !!v; if (!cx) return; if (quiet) { if (cx.suspend) cx.suspend(); } else wake(); }
document.addEventListener('visibilitychange', function () { hush(document.hidden); });
return {play: play, follow: follow, score: SCORE, breeze: breeze, purr: purring, set: set, hush: hush, wake: wake, names: Object.keys(PLAY),
  /* для проверки: сыграть в запись, а не в динамик */
  into: function (ctx) { build(ctx); on = true; quiet = false; lastAt = {}; }, raw: function (name, o) { sing(name, {pan: 0, force: (o && o.force) || .5, n: (o && o.n) || 1}); }};
})();
`;
