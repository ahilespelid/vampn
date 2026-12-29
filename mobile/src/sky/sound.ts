/**
 * Звук vampn: всё синтезируется на месте (Web Audio), файлов и сети нет.
 *
 * Правило: сам по себе vampn молчит. Звук бывает только в ответ на нажатие: кнопка VPN (заряд и чем кончилось), касание крылана,
 * удар крылана о край экрана, когда его тянут или бросили, переключатель звука. Одно исключение по просьбе владельца: короткое «пиу» галочки «Обновлено» (обновление человек начал сам). Нот и мелодий нет (решение владельца: никакого «пианино»): только шлепки, воздух, пружина и писк.
 *
 * В skyHtml.ts вставляется при запуске. Обратных кавычек и ${} внутри быть не должно.
 */
export const soundJs = String.raw`
var sound = (function () {
var cx = null, out = null, room = null, hiss = null, on = false, quiet = false, lastAt = {}, mul = 1;
function rnd(a, b) { return a + Math.random() * (b - a); }
/* собрать пульт: общий выход с ограничителем и ночной зал с эхом */
function build(ctx) {
  cx = ctx; var lim = cx.createDynamicsCompressor(); lim.threshold.value = -16; lim.ratio.value = 9; lim.attack.value = .003; lim.release.value = .18;
  out = cx.createGain(); out.gain.value = .55; out.connect(lim); lim.connect(cx.destination);
  var n = Math.floor(cx.sampleRate * 1.7), ir = cx.createBuffer(2, n, cx.sampleRate), c, i, d;
  for (c = 0; c < 2; c++) { d = ir.getChannelData(c); for (i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2); }
  var hall = cx.createConvolver(); hall.buffer = ir; room = cx.createGain(); room.gain.value = .3; room.connect(hall); hall.connect(out);
  hiss = cx.createBuffer(1, cx.sampleRate * 2, cx.sampleRate); d = hiss.getChannelData(0); for (i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}
function wake() {
  if (!on || quiet) return false;
  if (!cx) { var A = window.AudioContext || window.webkitAudioContext; if (!A) return false; try { build(new A()); } catch (e) { return false; } }
  /* сами усыпили после тишины: будим и играем сразу, звук начнётся, как только пульт проснётся */
  if (napping) { napping = false; if (cx.resume) { var z = cx.resume(); if (z && z.catch) z.catch(function () {}); } return true; }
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
function squeak(at, gain, pan, hi) { var f = (hi || 1) * rnd(1650, 1950); tone('triangle', [f, f * 1.55, f * 1.12], at, .085, gain, pan, true); tone('sine', [f * 2, f * 3, f * 2.2], at, .07, gain * .25, pan); }

var PLAY = {
  press: function (o) { tone('sine', [250, 120], 0, .1, .28, o.pan); air(900, 300, 0, .07, .07, o.pan, .8, 'lowpass', .004); },
  /* подбросили: мягкий шлепок и взмах крыльев, через раз - писк */
  toss: function (o) { var k = rnd(.92, 1.08); tone('sine', [210 * k, 95 * k], 0, .11, .24, o.pan); air(420 * k, 1700 * k, .01, .2, .09, o.pan, .9); air(1500 * k, 380, .13, .2, .06, o.pan, .9); if (o.n % 3 === 1) squeak(.05, .07, o.pan); },
  /* шмяк о край экрана: шлепок, пружина «бо-йо-йонг» и писк; чем сильнее удар, тем ниже шлепок и дольше пружина */
  splat: function (o) {
    var f = o.force, k = rnd(.92, 1.1), w = [], i; for (i = 0; i < 9; i++) w.push(k * (210 + f * 60 + (i % 2 ? 1 : -1) * (120 + f * 40) * (1 - i / 9) + i * 16));
    tone('sine', [230 - f * 60, 58], 0, .13, .2 + f * .12, o.pan); air(1500 + f * 900, 260, 0, .1, .07 + f * .07, o.pan, .8, 'lowpass', .004);
    tone('triangle', w, .05, .26 + f * .34, .07 + f * .06, o.pan, true); if (f > .25) squeak(.03, .04 + f * .04, o.pan, .85); if (f > .6) tone('triangle', [1500 * k, 520 * k], .3, .22, .035, o.pan, true);
  },
  charge: function () { tone('triangle', [110, 880], 0, .56, .07, 0, true); air(240, 2600, 0, .58, .06, 0, 2.2, 'bandpass', .4); tone('sine', [82, 55], .55, .3, .3, 0); },
  discharge: function () { tone('triangle', [660, 130], .05, .6, .055, 0, true); air(2200, 240, .05, .6, .05, 0, 2); },
  /* включился: глубокий мягкий удар и волна воздуха, расходится; выключился: волна уходит обратно */
  on: function () { tone('sine', [120, 46], 0, .42, .34, 0, true, .012); air(260, 2400, .02, .75, .10, 0, .7, 'bandpass', .3); air(2400, 500, .6, .7, .05, 0, .7, 'bandpass', .1); },
  off: function () { air(1900, 220, 0, .6, .09, 0, .7, 'bandpass', .12); tone('sine', [95, 42], .34, .34, .26, 0, true, .012); },
  bad: function () { tone('sine', [170, 62], 0, .3, .3, 0); air(700, 160, 0, .3, .10, 0, .8, 'lowpass', .01); },
  /* обновление встало: короткое «пиу» и мягкий хлопок */
  done: function () { tone('triangle', [2300, 1100, 520], 0, .2, .09, -.5, true, .004); tone('sine', [1150, 420], 0, .16, .06, -.5); tone('sine', [190, 80], .13, .16, .2, -.4, true); air(600, 3200, .12, .26, .05, -.4, 1); },
  tick: function () { tone('sine', [240, 130], 0, .05, .12, 0); air(1400, 500, 0, .04, .05, 0, .8, 'lowpass', .003); }
};
/* одинаковые звуки не чаще */
var GAP = {press: .03, toss: .03, splat: .07};
/* выравнивание на слух */
var GAIN = {press: 4, toss: 4, splat: 4, discharge: 4, on: 2, bad: 3, done: 1.2, tick: 4.5};
function sing(name, o) { mul = (GAIN[name] || 1) * (o.vol === undefined ? 1 : o.vol); try { PLAY[name](o); } finally { mul = 1; } }
function play(name, o) {
  if (!PLAY[name] || !wake()) return false; var t = cx.currentTime; if (t - (lastAt[name] === undefined ? -9 : lastAt[name]) < (GAP[name] || .05)) return false; lastAt[name] = t;
  o = o || {}; sing(name, {vol: o.vol, pan: o.pan || 0, force: o.force || 0, n: o.n || 0}); doze(); return true;
}
/* после последнего звука и его эха (1,7 с) пульт засыпает: молчащий звук не тратит батарею */
var nap = 0, napping = false;
function doze() { clearTimeout(nap); nap = setTimeout(function () { if (cx && cx.suspend && cx.state === 'running') { napping = true; cx.suspend(); } }, 4500); }
function set(v) { on = !!v; if (!on && cx) { if (cx.suspend) cx.suspend(); } else if (on) wake(); }
function hush(v) { quiet = !!v; if (!cx) return; if (quiet && cx.state === 'running') { clearTimeout(nap); napping = true; if (cx.suspend) cx.suspend(); } }
document.addEventListener('visibilitychange', function () { hush(document.hidden); });
return {play: play, set: set, hush: hush, wake: wake, names: Object.keys(PLAY),
  /* для проверки: сыграть в запись, а не в динамик */
  into: function (ctx) { build(ctx); on = true; quiet = false; lastAt = {}; }, raw: function (name, o) { sing(name, {pan: 0, force: (o && o.force) || .5, n: (o && o.n) || 1}); }};
})();
`;
