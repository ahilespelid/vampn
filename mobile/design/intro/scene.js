/* eslint-env browser */
/* Заставка: луна над сказочным городом у воды, от луны прилетает крылан, смотрит на человека,
   встаёт надпись vampn, луна превращается в точечный шар экрана входа.
   Небо, облака, город и вода - шейдер (#night); крылан, пыльца и шар - обычный canvas (#actor). */
(function () {
'use strict';
var root = document.documentElement, box = document.getElementById('vp-intro');
var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
var TAU = Math.PI * 2;
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function mix(a, b, k) { return a + (b - a) * k; }
function soft(a, b, v) { var k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); }
function rnd(a, b) { return a + Math.random() * (b - a); }
function seeded(s) { return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }

/* ---------- стих: можно подставить, пока он не начал проступать ---------- */
window.vampnSetEpigraph = function (e) {
  if (root.classList.contains('epi-on')) return false;
  var old = box.querySelector('.vp-epi');
  if (old) old.remove();
  var lines = e && Array.isArray(e.lines) ? e.lines.map(String) : [], count = lines.filter(function (l) { return l !== ''; }).length;
  box.setAttribute('data-epi', String(count));
  if (!count) return true;
  var poem = document.createElement('div'), i = 0;
  poem.className = 'vp-epi';
  poem.style.setProperty('--n', count); poem.style.setProperty('--g', lines.length - count); poem.style.setProperty('--t', e.title ? 1 : 0);
  function add(cls, text, n) { var d = document.createElement('div'); d.className = cls; d.textContent = text; if (n !== undefined) d.style.setProperty('--i', n); poem.appendChild(d); }
  if (e.title) add('vp-epi-title', String(e.title));
  lines.forEach(function (l) { if (l === '') add('vp-epi-gap', ''); else { add(i === count - 1 ? 'vp-epi-line vp-epi-last' : 'vp-epi-line', l, i); i++; } });
  if (e.author) add('vp-epi-author', String(e.author), count + 1);
  box.insertBefore(poem, box.firstChild);
  return true;
};
window.vampnSetEpigraph(window.VAMPN_EPIGRAPH);

var sent = false;
function done() {
  if (sent) return;
  sent = true;
  try { window.ReactNativeWebView.postMessage('vampn:intro-done'); return; } catch (e) { /* другого моста нет */ }
  setTimeout(function () { location.href = 'vampn-intro://done'; }, 60);
}

/* ---------- размеры: луна стоит там же, где шар на экране входа ---------- */
var W = 0, H = 0, U = 1, moon = {x: 0, y: 0, r: 1}, hor = 0;
/* надпись стоит в небе между верхом экрана и луной, целиком, даже на низком экране */
var sign = {x: 0, y: 0, w: 1}, word = box.querySelector('.title svg'), dusk = box.querySelector('.title i'), beam = document.getElementById('beam');
var letters = [].map.call(word.querySelectorAll('g'), function (g) { return {g: g, x: Number(g.getAttribute('data-x')), halo: g.querySelector('.halo'), body: g.querySelector('.body'), beam: g.querySelector('.beam'), line: g.querySelector('.line')}; });
function placeTitle() {
  var top = Math.max(W < 600 ? 34 : 20, parseFloat(getComputedStyle(box).paddingTop) || 0), sky = moon.y - moon.r - top, h = clamp(sky * .74, 30, U * .2), w = h * 560 / 152;
  if (w > W * .72) { w = W * .72; h = w * 152 / 560; }
  sign = {x: W / 2, y: top + sky * .5, w: w}; word.style.width = w + 'px'; word.style.height = h + 'px'; word.style.top = sign.y - h * .5 + 'px'; dusk.style.height = Math.max(0, moon.y - moon.r) + 'px';
}
/* появление: буквы расходятся от середины, как раскрываются крылья; тонкий контур прорисовывается, потом его заливает лунный свет */
function drawTitle(k) {
  if (k < 0) k = 0;
  dusk.style.opacity = soft(0, .7, k);
  letters.forEach(function (q) {
    var far = (q.x - 280) / 280, a = k - Math.abs(far) * .34, open = 1 - Math.pow(1 - clamp(a / 1.15, 0, 1), 4), full = soft(.42, 1.05, a);
    q.g.setAttribute('transform', 'translate(' + ((q.x - 280) * (.075 - .46 * (1 - open))).toFixed(2) + ' ' + (26 * (1 - open)).toFixed(2) + ')');
    q.line.setAttribute('stroke-dashoffset', (1 - soft(0, .85, a)).toFixed(3)); q.line.setAttribute('opacity', (soft(0, .12, a) * (1 - soft(.9, 1.5, a))).toFixed(3));
    q.body.setAttribute('opacity', full.toFixed(3)); q.halo.setAttribute('opacity', (.22 * Math.sin(Math.PI * clamp((a - .4) / .9, 0, 1))).toFixed(3)); q.beam.setAttribute('opacity', full.toFixed(3));
  });
  /* один отблеск проходит по готовому слову */
  beam.setAttribute('gradientTransform', 'translate(' + mix(-120, 700, soft(1.35, 2.5, k)).toFixed(1) + ' 0)');
}
function measure() {
  W = innerWidth; H = innerHeight; U = Math.min(W, H * .62);
  /* на низком экране луна опускается: над ней стоит надпись */
  moon = {x: W / 2, y: Math.max(H * .355, (W < 600 ? 34 : 20) + U * .65), r: U * .39}; hor = H * .8; placeTitle();
}

/* ---------- город: три слоя силуэтов, окна - в красном канале ---------- */
function city(layer, seed) {
  var c = document.createElement('canvas'), k = Math.min(2, 1500 / (W * 1.2)), hh = H * [.24, .27, .36][layer], R = seeded(seed), g;
  c.width = Math.round(W * 1.2 * k); c.height = Math.round(hh * k); g = c.getContext('2d'); g.scale(k, k);
  var w = W * 1.2, unit = U * [.05, .078, .125][layer], lit = [];
  function windowsIn(x, y, ww, h, s) {
    for (var yy = y + s * 1.3; yy < y + h - s; yy += s * 2.5) for (var xx = x + s; xx < x + ww - s * .9; xx += s * 2) if (R() < [.3, .42, .3][layer]) lit.push([xx, yy, s, R()]);
  }
  /* крыша с лёгким прогибом - как в сказке */
  function roof(x, y, ww, h, over) { var m = x + ww / 2; g.beginPath(); g.moveTo(x - over, y); g.quadraticCurveTo(m - ww * .14, y - h * .32, m, y - h); g.quadraticCurveTo(m + ww * .14, y - h * .32, x + ww + over, y); g.closePath(); g.fill(); }
  function house(x, ww, h) {
    var y = hh - h; g.fillRect(x, y, ww, h + 2); roof(x, y + 1, ww, ww * rndR(.65, 1), ww * .09);
    if (R() < .7) { var cxx = x + ww * (R() < .5 ? .2 : .68); g.fillRect(cxx, y - ww * .55, ww * .12, ww * .5); }
    windowsIn(x, y, ww, h, unit * .1);
  }
  function rndR(a, b) { return a + R() * (b - a); }
  function tower(x, ww, h, kind) {
    var y = hh - h, m = x + ww / 2; g.fillRect(x, y, ww, h + 2); g.fillRect(x - ww * .13, y - ww * .1, ww * 1.26, ww * .2);
    if (kind === 0) { roof(x, y - ww * .08, ww, ww * rndR(2, 2.7), ww * .16); }
    else if (kind === 1) { g.beginPath(); g.moveTo(x - ww * .06, y); g.bezierCurveTo(x - ww * .3, y - ww * .75, m - ww * .1, y - ww * .85, m, y - ww * 1.7); g.bezierCurveTo(m + ww * .1, y - ww * .85, x + ww * 1.3, y - ww * .75, x + ww * 1.06, y); g.fill(); }
    else { g.fillRect(x + ww * .16, y - ww * .75, ww * .68, ww * .8); roof(x + ww * .16, y - ww * .72, ww * .68, ww * 1.7, ww * .1); for (var i = 0; i < 2; i++) roof(x + i * ww * .8, y - ww * .05, ww * .2, ww * .75, 0); }
    var top = y - ww * (kind === 0 ? 2.75 : kind === 1 ? 2 : 2.7); g.fillRect(m - ww * .02, top, ww * .04, ww * .8);
    windowsIn(x + ww * .08, y, ww * .84, h, unit * .1);
    lit.push([m - unit * .07, y + ww * .28, unit * .15, R()]);
  }
  g.fillStyle = '#000';
  /* по краям город растёт, посередине открыт: там луна отражается в воде */
  function rise(x) { return Math.pow(Math.abs(x / w * 2 - 1), layer === 2 ? 2.2 : 1.25); }
  for (var x = -unit; x < w + unit;) {
    var ww = unit * rndR(.75, 1.25), e = rise(x + ww / 2), low = layer === 2 ? .02 : .13, h = hh * (low + e * (layer === 2 ? .46 : .32)) * rndR(.8, 1.18);
    house(x, ww, h); x += ww * rndR(.72, .96);
  }
  (layer === 0 ? [.17, .27, .38, .6, .69, .82] : layer === 1 ? [.12, .24, .355, .665, .78, .9] : [.115, .205, .84, .925]).forEach(function (p, i) {
    var edge = rise(w * p), tw = unit * rndR(.5, .72); tower(w * p - tw / 2, tw, hh * clamp((layer === 2 ? .3 : .26) + edge * .42, 0, layer === 2 ? .56 : .5) * rndR(.88, 1.1), (i + layer) % 3);
  });
  if (layer === 1) { /* мост через воду: соединяет берега */
    var by = hh * .93; g.fillRect(w * .3, by, w * .4, hh * .02);
    for (var b = 0; b < 9; b++) { g.beginPath(); g.arc(w * (.322 + b * .0445), hh * 1.005, w * .019, Math.PI, 0); g.arc(w * (.322 + b * .0445), hh * 1.02, w * .016, 0, Math.PI, true); g.fill(); lit.push([w * (.302 + b * .0445), by - unit * .16, unit * .045, R()]); }
  }
  g.globalCompositeOperation = layer === 1 ? 'source-over' : 'source-atop';
  lit.forEach(function (q) {
    var s = q[2], col = 'rgb(255,' + Math.round(q[3] * 255) + ',0)'; g.fillStyle = col; g.beginPath(); g.moveTo(q[0], q[1] + s * 1.5); g.lineTo(q[0], q[1] + s * .5); g.arc(q[0] + s / 2, q[1] + s * .5, s / 2, Math.PI, 0); g.lineTo(q[0] + s, q[1] + s * 1.5); g.closePath(); g.fill();
  });
  g.globalCompositeOperation = 'source-atop'; g.globalAlpha = .13;
  lit.forEach(function (q) { var r = q[2] * 3.4, gr = g.createRadialGradient(q[0] + q[2] / 2, q[1] + q[2] * .8, 0, q[0] + q[2] / 2, q[1] + q[2] * .8, r); gr.addColorStop(0, 'rgba(255,128,0,1)'); gr.addColorStop(1, 'rgba(255,128,0,0)'); g.fillStyle = gr; g.fillRect(q[0] - r, q[1] - r, r * 2.4, r * 2.4); });
  c.hh = hh;
  return c;
}

/* ---------- шейдер ---------- */
var FRAG = [
'precision highp float;',
'uniform vec2 uRes,uSize,uMoon,uTilt; uniform float uK,uT,uU,uR,uHor,uOpen,uDim,uOut,uFlash; uniform vec3 uCity; uniform sampler2D uA,uB,uC;',
'float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}',
'float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}',
'const mat2 M=mat2(.8,.6,-.6,.8);',
'float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*ns(p);p=M*p*2.03+3.1;a*=.5;}return s/.9375;}',
'float fb3(vec2 p){float s=0.,a=.5;for(int i=0;i<3;i++){s+=a*ns(p);p=M*p*2.03+3.1;a*=.5;}return s/.875;}',
/* облака: пухлые, край к луне светится */
'vec4 cloud(vec2 p,float d,float v,float t,float thr){vec2 q=vec2(p.x*1.7+t,p.y*2.9);q+=(vec2(ns(q*1.4+t*2.),ns(q*1.4+9.-t))-.5)*.75;float f=fbm(q);',
' float de=smoothstep(thr,thr+.2,f);if(de<.004)return vec4(0.);vec2 dir=-normalize(p+1e-4);float f2=fb3(q+dir*vec2(.2,.34));float lit=clamp((f-f2)*4.2+.42,0.,1.);',
' float near=exp(-d*.42);vec3 c=mix(vec3(.13,.05,.17),vec3(.46,.16,.29),near*.8+v*.2);c=mix(c,vec3(1.,.80,.72),lit*(.35+near*.75));c+=vec3(1.,.78,.6)*de*(1.-de)*3.*near*near*.8;return vec4(c,de);}',
'vec4 row(sampler2D s,vec2 q,float hh,float par,vec3 lo,vec3 hi,float gl){float y=1.-(uHor-q.y)/hh;if(y<0.||y>1.)return vec4(0.);float x=(q.x+uTilt.x*par+uSize.x*.1)/(uSize.x*1.2);vec4 a=texture2D(s,vec2(x,y));if(a.a<.01)return vec4(0.);',
' float top=clamp(a.a-texture2D(s,vec2(x+(uMoon.x-q.x)/uU*.004,y-2.2/hh)).a,0.,1.);vec3 c=mix(hi,lo,smoothstep(.2,1.,y));c+=vec3(1.,.66,.55)*top*.6;',
' float fl=.8+.2*sin(uT*(.7+a.g*2.)+a.g*40.);c=mix(c,vec3(1.,.66+a.g*.14,.30),clamp(a.r*gl*fl,0.,1.));return vec4(c,a.a);}',
'vec3 scene(vec2 q){vec2 p=(q-uMoon-uTilt*3.)/uU;float d=length(p)*uU/uR;float v=clamp(q.y/uHor,0.,1.);',
' vec3 c=mix(vec3(.030,.018,.085),vec3(.135,.045,.175),smoothstep(0.,.5,v));c=mix(c,vec3(.46,.12,.25),smoothstep(.42,.86,v));c=mix(c,vec3(.98,.50,.40),smoothstep(.80,1.05,v)*.85);',
' c+=vec3(.98,.46,.42)*exp(-d*1.05)*.52+vec3(1.,.80,.62)*exp(-max(d-1.,0.)*4.5)*.40;',
/* звёзды */
' vec2 g=q/23.,gi=floor(g);float hs=h1(gi+3.);if(hs>.62){vec2 o=vec2(h1(gi+7.),h1(gi+13.))*.7+.15;float r=length(fract(g)-o)*23.;float tw=.55+.45*sin(uT*(.6+hs*2.2)+hs*90.);float m=step(.62,hs)*tw*smoothstep(.95,.35,v)*smoothstep(1.,1.7,d);c+=vec3(1.,.88,.80)*m*(exp(-r*r*1.3)*(.35+hs*.7)+step(.965,hs)*exp(-r*.75)*.45);}',
' vec4 k=cloud(p+uTilt*.010,d,v,uT*.012+uOpen*.35,mix(.41,.60,exp(-d*d*.5))+.13*smoothstep(.5,0.,v));c=mix(c,k.rgb,k.a*.9*smoothstep(.92,.62,v));',
/* луна: мягкие моря, тёплый край */
' if(d<1.03){vec2 s=p*uU/uR;float z=sqrt(max(0.,1.-d*d));vec2 b=s/(.55+.45*z);float m=fbm(b*1.9+vec2(4.2,1.7));float m2=ns(b*7.+2.);vec3 l=mix(vec3(1.,.965,.87),vec3(.93,.70,.62),smoothstep(.43,.72,m)*.62+m2*.05);l*=.84+.16*z;l=mix(l,vec3(1.,.86,.74),pow(1.-z,3.)*.5);c=mix(c,l,smoothstep(1.006,.985,d));}',
/* лучи */
' vec2 e=p/(length(p)+1e-4);float ra=ns(e*3.4+vec2(uT*.05,2.))*ns(e*8.+vec2(5.,-uT*.06));c+=vec3(1.,.70,.56)*pow(ra,1.4)*exp(-d*.62)*smoothstep(.98,1.5,d)*.62;',
' vec4 k2=cloud(p*.82+vec2(3.7,.22)+uTilt*.022,d,v,uT*.022-uOpen*.3,mix(.45,.66,exp(-d*d*.42))+.12*smoothstep(.6,.1,v));c=mix(c,k2.rgb*1.06,k2.a*.84*smoothstep(.92,.62,v));',
' float up=(uHor-q.y)/uU;vec3 haze=vec3(.94,.46,.42);',
' vec4 a=row(uA,q,uCity.x,3.,vec3(.72,.30,.34),vec3(.40,.13,.25),.55);c=mix(c,a.rgb,a.a*.92);',
' c=mix(c,haze,clamp(exp(-up*11.)*(.35+.7*fb3(vec2(p.x*3.+uT*.03,up*9.))),0.,1.)*.62);',
' a=row(uB,q,uCity.y,8.,vec3(.40,.13,.21),vec3(.13,.040,.115),.95);c=mix(c,a.rgb,a.a);',
' c=mix(c,haze*vec3(.86,.72,.80),clamp(exp(-up*19.)*(.2+.8*fb3(vec2(p.x*4.-uT*.05,up*13.+4.))),0.,1.)*.5);',
' a=row(uC,q,uCity.z,17.,vec3(.075,.022,.065),vec3(.045,.016,.055),1.);c=mix(c,a.rgb,a.a);',
' return c;}',
'void main(){vec2 q=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y)/uK;vec3 c;',
' if(q.y<=uHor){c=scene(q);}else{float dp=q.y-uHor,k=dp/(uSize.y-uHor),ln=log(1.+k*9.);',
'  float r1=ns(vec2(q.x/uU*5.,ln*13.-uT*.55))-.5,r2=ns(vec2(q.x/uU*15.+uT*.2,ln*30.-uT*.9))-.5;',
'  vec2 m=vec2(q.x+(r1*.055+r2*.03)*uU*(.12+k*1.6),uHor-dp*1.35-(r1*.06+r2*.03)*uU*k);m.y=min(m.y,uHor-.5);',
'  c=scene(m)*vec3(.66,.52,.64)*(1.-.45*k);c+=vec3(.02,.006,.03);',
'  float x=(q.x-uMoon.x)/(uR*(.30+k*.75));float gl=ns(vec2(q.x/uU*17.+r1*2.,ln*34.-uT*1.1))*ns(vec2(q.x/uU*41.-uT*.5,ln*52.+uT*.6));',
'  c+=vec3(1.,.74,.56)*(smoothstep(.34,.62,gl)*1.15+.10)*exp(-x*x)*(1.-.35*k);c+=vec3(1.,.62,.52)*exp(-dp/uU*90.)*.35;}',
' c*=1.+uFlash*.5;c=mix(c,c*vec3(.30,.24,.34),uDim);vec2 vg=q/uSize-.5;c*=1.-dot(vg,vg)*.55;c=c*(1.03+.12*c)/(1.+.13*c*c);',
' float d=length(q-uMoon)/uR;vec3 n=vec3(.027,.008,.039);n=mix(n,vec3(.878,.157,.290),.19*(1.-smoothstep(.6,1.9,d)));',
' c=mix(c,n,uOut);c*=smoothstep(0.,.8,uOpen+.0);c+=(h1(gl_FragCoord.xy+fract(uT)*7.)-.5)/150.;gl_FragColor=vec4(c,1.);}'
].join('\n');

var nightCv = document.getElementById('night'), gl = null, loc = {}, quality = 1;
function shader(type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }
function setup() {
  try {
    gl = nightCv.getContext('webgl', {alpha: false, antialias: false, powerPreference: 'high-performance'});
    if (!gl) return;
    var p = gl.createProgram();
    gl.attachShader(p, shader(gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}')); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link'); gl.useProgram(p);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.bindAttribLocation(p, 0, 'a');
    gl.vertexAttribPointer(gl.getAttribLocation(p, 'a'), 2, gl.FLOAT, false, 0, 0);
    ['uRes', 'uSize', 'uMoon', 'uTilt', 'uK', 'uT', 'uU', 'uR', 'uHor', 'uOpen', 'uDim', 'uOut', 'uFlash', 'uCity', 'uA', 'uB', 'uC'].forEach(function (n) { loc[n] = gl.getUniformLocation(p, n); });
  } catch (e) { if (window.console) console.error('intro', e.message); gl = null; }
}
var texs = [], heights = [1, 1, 1];
function buildCity() {
  if (!gl) return;
  [11, 47, 83].forEach(function (seed, i) {
    var c = city(i, seed * 131); heights[i] = c.hh; texs[i] = texs[i] || gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, texs[i]); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]].forEach(function (q) { gl.texParameteri(gl.TEXTURE_2D, q[0], q[1]); });
  });
}
function drawNight(t, st) {
  if (!gl) { nightCv.style.background = 'linear-gradient(#0a0518,#7a2244 70%,#e98a6c 80%,#2a0a1c)'; nightCv.style.opacity = 1 - st.out; return; }
  var k = Math.min(devicePixelRatio || 1, 1.6) * quality, w = Math.round(W * k), h = Math.round(H * k);
  if (nightCv.width !== w || nightCv.height !== h) { nightCv.width = w; nightCv.height = h; }
  gl.viewport(0, 0, w, h); gl.uniform2f(loc.uRes, w, h); gl.uniform2f(loc.uSize, W, H); gl.uniform2f(loc.uMoon, globe.x, globe.y + (1 - st.rise) * U * .22); gl.uniform2f(loc.uTilt, tilt.x, tilt.y);
  gl.uniform1f(loc.uK, k); gl.uniform1f(loc.uT, t); gl.uniform1f(loc.uU, U); gl.uniform1f(loc.uR, globe.r); gl.uniform1f(loc.uHor, hor);
  gl.uniform1f(loc.uOpen, st.open); gl.uniform1f(loc.uDim, st.dim); gl.uniform1f(loc.uOut, st.out); gl.uniform1f(loc.uFlash, st.flash);
  gl.uniform3f(loc.uCity, heights[0], heights[1], heights[2]); gl.uniform1i(loc.uA, 0); gl.uniform1i(loc.uB, 1); gl.uniform1i(loc.uC, 2);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

/* ---------- крылан ----------
   Тот же, что на экране входа: рисует его src/sky/puppet.ts, здесь только полёт и взмах. */
var cv = document.getElementById('actor'), cx = cv.getContext('2d');
/* b.pitch 0 - стоит перед нами грудью (так его ждёт экран входа), около 1.2 - летит на нас головой вперёд. b.flap - сила взмаха, b.beat - его миг. */
function drawBat(b) {
  /* s = 1 - размах 228; у шара экрана входа он равен радиусу шара / 158 */
  var s = b.s * U / 228, flap = clamp(b.flap + b.amp * .5, 0, 1);
  cx.save(); cx.translate(b.x, b.y + (Math.sin(b.beat) * b.flap * 7 - Math.sin(b.beat - .5) * b.amp * 9) * s); cx.rotate(b.roll * .6); cx.scale(s, s);
  puppet.draw(cx, {
    t: T, alive: b.alive, pose: b.pose, turn: b.yaw * 1.6, pitch: b.pitch, climb: b.climb, flap: flap, phase: b.beat, ear: -b.yaw * .3, earS: b.climb * .3 + Math.sin(b.beat - .8) * flap * .1, leg: b.yaw * .5, tilt: -b.roll * .3,
    gx: clamp(b.yaw * 1.2, -1, 1), gy: 0, shut: b.blink, happy: 0, big: 0, sad: 0, dizzy: 0, tongue: 0, hat: festive.on, swing: -b.yaw + Math.sin(T * 1.3) * b.amp * .5, lift: 0, bulbs: festive.on && festive.bulbs, lit: b.lit, run: 0
  });
  cx.restore();
}

/* ---------- пыльца ---------- */
function sprite(star) {
  var c = document.createElement('canvas'), g, r; c.width = c.height = 64; g = c.getContext('2d'); r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,250,226,1)'); r.addColorStop(.12, 'rgba(255,226,160,.95)'); r.addColorStop(.34, 'rgba(255,150,96,.30)'); r.addColorStop(1, 'rgba(255,90,90,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  if (star) { g.fillStyle = 'rgba(255,248,224,.95)'; g.beginPath(); for (var i = 0; i < 8; i++) { var a = i * Math.PI / 4, l = i % 2 ? 2.4 : 30; g.lineTo(32 + Math.cos(a) * l, 32 + Math.sin(a) * l); } g.closePath(); g.fill(); }
  return c;
}
var spark = sprite(false), star = sprite(true), dust = [];
function emit(x, y, vx, vy, size) { if (dust.length < 420) dust.push({x: x, y: y, vx: vx, vy: vy, r: size * rnd(.4, 1.25), life: rnd(.9, 2.3), a: 0, o: rnd(0, 6), star: false}); }
function drawDust(t, dt) {
  cx.save(); cx.globalCompositeOperation = 'lighter';
  dust = dust.filter(function (p) {
    p.a += dt; if (p.a > p.life) return false;
    var k = p.a / p.life; p.vx *= 1 - dt * 1.4; p.vy = p.vy * (1 - dt * 1.4) + U * .045 * dt; p.x += (p.vx + Math.sin(t * 2 + p.o) * U * .012) * dt; p.y += p.vy * dt;
    var tw = .6 + .4 * Math.sin(t * 9 + p.o * 7), r = p.r * (p.star ? 2.3 : 1.7) * (1 - k * .45); cx.globalAlpha = Math.min(1, k * 9) * (1 - k) * tw; cx.drawImage(p.star ? star : spark, p.x - r, p.y - r, r * 2, r * 2); return true;
  });
  cx.restore();
}

/* ---------- полёт: время, место от центра луны (доли ширины), размах ---------- */
/* издалека мышь растёт медленно, потом стремительно: так приближается то, что летит прямо на нас */
var PATH = [[.6, .12, -.12, .022], [1.3, -.13, -.15, .034], [1.9, -.14, -.02, .06], [2.45, .06, .07, .11], [2.95, .2, .2, .2], [3.4, .13, .34, .34], [3.85, -.06, .38, .52], [4.3, -.11, .24, .72], [4.8, -.03, .02, .86], [5.2, .0, -.035, .88], [5.9, 0, 0, .83]].map(function (p) { return [p[0], p[1], p[2], Math.log(p[3])]; });
function along(t) {
  var n = PATH.length, i = 0; t = clamp(t, PATH[0][0], PATH[n - 1][0] - 1e-4);
  while (t > PATH[i + 1][0]) i++;
  var a = PATH[i], b = PATH[i + 1], p = PATH[Math.max(0, i - 1)], q = PATH[Math.min(n - 1, i + 2)], h = b[0] - a[0], u = (t - a[0]) / h, r = [];
  for (var k = 1; k < 4; k++) { var m0 = i ? (b[k] - p[k]) / (b[0] - p[0]) * h : (b[k] - a[k]), m1 = i < n - 2 ? (q[k] - a[k]) / (q[0] - a[0]) * h : 0, u2 = u * u, u3 = u2 * u; r.push((2 * u3 - 3 * u2 + 1) * a[k] + (u3 - 2 * u2 + u) * m0 + (3 * u2 - 2 * u3) * b[k] + (u3 - u2) * m1); }
  r[2] = Math.exp(r[2]); return r;
}
/* где на экране под заставкой стоит шар: к нему сходятся луна и крылан */
var stage = null, globe = moon;
window.vampnStage = function (o) { if (o && o.h) stage = {y: o.y + o.h * .53, r: Math.max(20, Math.min(W * .39, o.h * .4)), goal: o.goal === undefined ? .26 : o.goal}; };
var tilt = {x: 0, y: 0, gx: 0, gy: 0, at: -9}, zero = null;
addEventListener('deviceorientation', function (e) { if (e.gamma === null || e.beta === null) return; if (!zero) zero = {b: e.beta, g: e.gamma}; tilt.gx = clamp((e.gamma - zero.g) / 22, -1, 1); tilt.gy = clamp((e.beta - zero.b) / 22, -1, 1); tilt.at = T; });
addEventListener('pointermove', function (e) { tilt.gx = clamp((e.clientX / W - .5) * 2, -1, 1); tilt.gy = clamp((e.clientY / H - .5) * 2, -1, 1); tilt.at = T; });

var bat = {x: 0, y: 0, s: 0, beat: 0, amp: .6, lift: .08, yaw: 0, roll: 0, blink: 0, pitch: 1.3, climb: 0, alive: 1, pose: 'fly', flap: 1, rate: 20, lit: 1}, was = null;
var T = 0, outAt = -1, outLen = 1.5, titleAt = -1, poemAt = -1, poemEnd = -1, up = 0;
/* звуковая история заставки: ветер и колокол, хлопанье крыльев всё ближе, «я здесь», тема vampn */
var CUES = [[.35, 'tower'], [3.75, 'arrive'], [5.35, 'hello']], cued = 0, airAt = 0;
window.vampnSound = function (v) { sound.set(v); };
function hear(t, pan, size, before) {
  while (cued < CUES.length && t > CUES[cued][0]) { if (t < CUES[cued][0] + .4 && outAt < 0) sound.play(CUES[cued][1]); cued++; }
  if (Math.floor((bat.beat - 1.57) / TAU) > Math.floor((before - 1.57) / TAU) && t > .6) sound.play('flap', {force: clamp(size * bat.flap * 1.15, .05, 1), pan: pan});
  if (t > airAt) { airAt = t + .4; sound.breeze(outAt < 0 ? .075 : 0); }
}
function pulse(t, at, len) { var k = (t - at) / len; return k > 0 && k < 1 ? Math.sin(Math.PI * k) : 0; }
function step(dt) {
  T += dt; var t = T, out = outAt < 0 ? 0 : clamp((t - outAt) / outLen, 0, 1), i;
  if (t - tilt.at > 2.5) { tilt.gx = Math.sin(t * .5) * .5; tilt.gy = Math.sin(t * .37 + 1) * .4; }
  tilt.x += (tilt.gx - tilt.x) * Math.min(1, dt * 3); tilt.y += (tilt.gy - tilt.y) * Math.min(1, dt * 3);
  /* сценарий */
  if (outAt < 0) {
    var lines = Number(box.getAttribute('data-epi')) || 0;
    if (poemAt < 0 && titleAt < 0 && t > 4.75) { if (lines) { poemAt = t; poemEnd = t + .9 + (lines + 1) * .34 + 1.7 + 2.8; root.classList.add('epi-on'); } else { titleAt = t; root.classList.add('title-on'); sound.play('theme'); } }
    if (poemAt > 0 && titleAt < 0 && t > poemEnd) { titleAt = t + .7; root.classList.add('epi-out'); }
    if (poemAt > 0 && titleAt > 0 && t > titleAt && !root.classList.contains('title-on')) { root.classList.add('title-on'); sound.play('theme'); }
    if (titleAt > 0 && t > titleAt + 3.5) leave(1.5);
  }
  up += ((poemAt > 0 && t < poemEnd ? 1 : 0) - up) * Math.min(1, dt * 2.2);
  var e = soft(0, .85, out), p = along(t), hover = soft(5, 6, t) * (1 - e), to = stage || moon;
  globe = {x: moon.x, y: mix(moon.y, to.y, e), r: mix(moon.r, to.r, e)};
  var size = mix(mix(p[2], .4, up), globe.r / 158 * 228 / U, e), fx = globe.x + (p[0] * (1 - e) + Math.sin(t * .9) * .022 * hover) * U + tilt.x * 9 * p[2] * (1 - e), fy = globe.y + mix(p[1], Math.min(-.2, (H * .26 - moon.y) / U), up) * (1 - e) * U + Math.sin(t * 1.35) * .014 * hover * U + tilt.y * 7 * p[2] * (1 - e);
  if (!was) was = [fx, fy];
  var vx = (fx - was[0]) / U / Math.max(dt, .004), vy = (fy - was[1]) / U / Math.max(dt, .004); was = [fx, fy];
  var f = Math.min(1, dt * 6), fast = clamp(Math.hypot(vx, vy) * 1.1, 0, 1); bat.x = fx; bat.y = fy; bat.s = size; bat.t = t;
  /* полёт: тело лежит, голова вперёд, взмахи частые. Подлетев, мышь встаёт на хвост, тормозит широкими взмахами и зависает лицом к нам */
  var brake = soft(4, 4.85, t), still = soft(4.9, 6.2, t), sweep = 1 - brake;
  bat.pitch = 1.16 * sweep - .34 * pulse(t, 4.5, 1.2) + pulse(t, 2.9, 1.1) * .06;
  bat.yaw += (clamp(vx * 1.1, -.62, .62) * mix(.35, 1, sweep) + tilt.x * .16 * still - bat.yaw) * f; bat.climb += (clamp(-vy * .5, -.6, .6) * (1 - .6 * still) - bat.climb) * f; bat.roll += (clamp(vx * .75, -.6, .6) * mix(.3, 1, sweep) - bat.roll) * f;
  var glide = pulse(t, 2.75, .5) * .7;
  bat.flap = mix(mix(1, .8, brake), .30, still) * (1 - glide); bat.amp = mix(0, .2, still); bat.lift = mix(0, .1, brake) + pulse(t, 4.3, 1.2) * .16;
  bat.rate = mix(mix(23, 15, soft(2.4, 3.8, t)), mix(13, 5.2, still), brake) * (1 - glide * .7);
  var beatWas = bat.beat; bat.beat += dt * bat.rate * (1 + .28 * Math.cos(bat.beat)); hear(t, clamp(p[0] * 2.4, -.7, .7), p[2], beatWas);
  /* прилетел - раскрыл объятия, помахал, посмеялся, а дальше ждёт и иногда машет */
  var idle = (t - 9.4) % 9; bat.alive = 1 - e; bat.pose = out > 0 ? 'rest' : t < 4.35 ? 'fly' : t < 5.3 ? 'reach' : t < 5.8 ? 'rest' : t < 7.9 ? 'wave' : t < 9.4 ? 'rest' : idle > 6 ? (Math.floor((t - 9.4) / 9) % 2 ? 'wave' : 'laugh') : 'rest';
  sound.follow(bat.pose, t, {pan: 0, vol: .7});
  bat.blink = Math.max(pulse(t, 5.75, .2), pulse(t, 8.35, .2));
  /* к выходу крылан замирает в той же позе, в какой его ждёт экран входа */
  if (out > 0) { bat.flap *= 1 - e; bat.pitch *= 1 - e; bat.amp *= 1 - e; bat.lift *= 1 - e; bat.yaw *= 1 - e; bat.climb *= 1 - e; bat.roll *= 1 - e; }
  /* гирлянда горит в полёте; на шаре под заставкой - только при включённом VPN */
  bat.lit = mix(1, stage && stage.goal >= 1 ? 1 : 0, e);
  /* пыльца летит с крыльев, чем быстрее - тем гуще */
  if (t > .9 && out < .2) { var many = (fast * 38 + 3) * dt * (.4 + size), ss = size * U; for (i = 0; i < many; i++) if (many - i > Math.random()) { var side = rnd(-.46, .46); emit(fx + side * ss * Math.cos(bat.roll), fy + side * ss * Math.sin(bat.roll) + rnd(-.03, .12) * ss, -vx * U * .13 + rnd(-.05, .05) * U, -vy * U * .10 + rnd(-.05, .03) * U, U * (.006 + size * .013)); } }
  if (titleAt > 0 && t - titleAt < 1.1 && t > titleAt) for (i = 0; i < 1; i++) emit(sign.x + rnd(-.5, .5) * sign.w, sign.y + rnd(-.1, .1) * sign.w, rnd(-.08, .08) * U, rnd(-.14, .02) * U, U * .015);
  var st = {open: calm ? 1 : clamp(t / 1.6, 0, 1), rise: soft(0, 3.2, t), dim: up * .82, out: soft(0, .85, out), flash: pulse(t, 5.2, 1.3) * .35};
  drawTitle(titleAt > 0 ? t - titleAt : -1);
  paint(t, dt, st, out);
  if (out >= 1) done();
}
var pts = []; (function () { for (var i = 0; i < 1500; i++) { var y = 1 - 2 * (i + .5) / 1500, r = Math.sqrt(1 - y * y), a = i * 2.399963; pts.push([Math.cos(a) * r, y, Math.sin(a) * r]); } })();
function paint(t, dt, st, out) {
  drawNight(t, st);
  var d = Math.min(2, devicePixelRatio || 1); if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
  cx.setTransform(d, 0, 0, d, 0, 0); cx.clearRect(0, 0, W, H);
  var snowy = festive.on && !calm, many = .75 * soft(.4, 2.4, t); if (snowy) festive.snow(cx, W, H, t, many, false, '255,246,242', tilt.x, tilt.y);
  /* стайка вдалеке */
  cx.fillStyle = 'rgba(40,8,28,' + .75 * (1 - st.out) * (1 - st.dim) + ')';
  for (var i = 0; i < 6; i++) { var fx = moon.x + (-.62 + t * .075 + (i % 3) * .055 + i * .02) * U, fy = moon.y + (.17 + Math.sin(i * 2.1) * .045 - t * .012) * U, fs = U * (.010 + (i % 3) * .003), fl = Math.sin(t * 9 + i * 1.9) * fs * .7; cx.beginPath(); cx.moveTo(fx - fs * 1.7, fy - fl); cx.quadraticCurveTo(fx - fs * .7, fy - fs * .5 - fl * .4, fx, fy); cx.quadraticCurveTo(fx + fs * .7, fy - fs * .5 - fl * .4, fx + fs * 1.7, fy - fl); cx.quadraticCurveTo(fx + fs * .6, fy + fs * .25, fx, fy + fs * .55); cx.quadraticCurveTo(fx - fs * .6, fy + fs * .25, fx - fs * 1.7, fy - fl); cx.fill(); }
  /* луна становится точечным шаром */
  if (st.out > 0) {
    var rot = (1 - st.out) * -1.2, c = Math.cos(rot), s = Math.sin(rot), ang = Math.PI * (1 - (stage ? stage.goal : .26)), lx = Math.sin(ang), lz = Math.cos(ang), low = [104, 28, 46], mid = [224, 40, 74], top = [255, 226, 196];
    cx.globalAlpha = st.out;
    pts.forEach(function (p) {
      var x = p[0] * c + p[2] * s, z = p[2] * c - p[0] * s; if (z < .02) return;
      var l = Math.min(1, Math.pow(Math.max(0, x * lx * .96 - p[1] * .2 * lx + z * lz), .75)), a = l < .5 ? low : mid, b = l < .5 ? mid : top, k = l < .5 ? l * 2 : Math.min(1, (l - .5) * 1.7);
      cx.fillStyle = 'rgb(' + a.map(function (v, n) { return Math.round(mix(v, b[n], k)); }) + ')'; cx.beginPath(); cx.arc(globe.x + x * globe.r, globe.y + p[1] * globe.r, (.75 + l * 1.6) * (.45 + z * .55) * globe.r / 140, 0, TAU); cx.fill();
    });
    cx.globalAlpha = 1;
  }
  if (t > .7 || out > 0) {
    if (bat.s < .4) { drawDust(t, dt); drawBat(bat); } else { drawBat(bat); drawDust(t, dt); }
  }
  if (snowy) festive.snow(cx, W, H, t, many, true, '255,246,242', tilt.x, tilt.y);
}
function leave(len) { if (outAt >= 0) return; outAt = T; outLen = len; root.classList.add('leave'); sound.play('leave'); }
box.addEventListener('click', function () { leave(.75); }); addEventListener('keydown', function () { leave(.75); });
/* телефон мог не успевать: тогда небо считается мельче */
var last = 0, slow = 0, seen = 0, frozen = false;
function frame(ms) {
  if (frozen || sent) return;
  requestAnimationFrame(frame);
  var dt = last ? (ms - last) / 1000 : .016; last = ms; seen++;
  if (seen > 8 && dt < .5) { slow += (dt > .026 ? 1 : -1); slow = Math.max(0, slow); if (slow > 14 && quality > .45) { quality *= .72; slow = 0; } }
  /* уход идёт по настоящему времени: нажатие срабатывает сразу и на медленном телефоне */
  step(clamp(dt, 0, outAt < 0 ? .1 : 1));
}
addEventListener('resize', function () { measure(); buildCity(); was = null; });
/* кадр по времени - чтобы разглядывать сцену: vampnIntroAt(5.2) */
window.vampnIntroAt = function (t) { frozen = true; T = 0; outAt = titleAt = poemAt = -1; was = null; dust = []; up = 0; root.className = ''; while (T < t) step(.033); };
measure(); globe = moon; setup(); buildCity();
if (calm) { frozen = true; titleAt = 1; T = 6; root.classList.add('title-on'); step(.016); setTimeout(done, 2600); } else requestAnimationFrame(frame);
try { window.ReactNativeWebView.postMessage('vampn:intro-ready'); } catch (e) { /* открыта не в приложении */ }
})();
