/* Ночной город на входе в админку: пролёт над проспектом. Чистый WebGL2 без библиотек и сборки.
   Дома, окна и машины считает видеокарта: один вызов на дома, один на землю, один на небо.
   Не мешает форме: до 30 кадров в секунду, стоит в скрытой вкладке, при «меньше движения» - один неподвижный кадр. */
(function () {
  'use strict';
  var host = document.getElementById('vp-city');
  if (!host) return;
  var canvas = document.createElement('canvas');
  var gl = canvas.getContext('webgl2', {antialias: true, alpha: false, powerPreference: 'low-power'});
  if (!gl) return;   // останется спокойный фон из CSS

  var still = window.matchMedia('(prefers-reduced-motion: reduce)');
  var NX = 22, NZ = 34, BLOCK = 16;

  var COMMON = '#version 300 es\nprecision highp float;precision highp int;\n' +
    'uniform vec3 uCam;uniform float uTime,uOn;\n' +
    'float h1(vec2 p){p=mod(p,512.);vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}\n' +
    'vec3 sky(float y){vec3 c=mix(vec3(.074,.084,.112),vec3(.030,.033,.046),smoothstep(0.,.26,y));' +
    'c=mix(c,vec3(.016,.016,.022),smoothstep(.2,.75,y));return c+vec3(.115,.072,.058)*exp(-max(y,0.)*26.);}\n' +
    'vec3 fog(vec3 c,vec3 w){vec3 d=w-uCam;float l=length(d);float f=1.-exp(-pow(l/270.,1.7));return mix(c,sky(max(d.y/l,0.)),f);}\n' +
    'vec3 tone(vec3 c){c=1.-exp(-c*1.55);return pow(c,vec3(.94));}\n';

  var HOUSE_V = COMMON +
    'layout(location=0) in vec3 aPos;layout(location=1) in vec3 aNor;layout(location=2) in vec3 aCell;\n' +
    'uniform mat4 uVP;uniform float uRow;out vec3 vW;out vec3 vN;flat out vec3 vB;\n' +
    'void main(){vec2 id=vec2(aCell.x,aCell.y+uRow);float k=aCell.z,r=h1(id+7.),side=aCell.x+.5;\n' +
    'float dist=abs(side);float town=smoothstep(.25,.85,h1(floor(id/3.)+91.));\n' +
    'bool one=r<.42;vec2 c=vec2(side,-id.y-.5)*16.;c.x+=sign(side)*3.;vec2 s=vec2(5.7);float ht;\n' +
    'if(one){float tall=10.+34.*town*(.45+.55*h1(id+3.))+10.*smoothstep(1.,6.,dist)*h1(id+5.);\n' +
    ' if(k<.5){ht=tall*(h1(id+11.)<.5?.62:1.);s=vec2(5.4,5.4);}\n' +
    ' else if(k<1.5&&h1(id+11.)<.5){ht=tall;s=vec2(3.6,3.9);}\n' +
    ' else{ht=0.;s=vec2(0.);}}\n' +
    'else{vec2 q=vec2(mod(k,2.),floor(k/2.))*2.-1.;c+=q*2.95;s=vec2(2.35+.4*h1(id+k*5.),2.35+.4*h1(id+k*9.));\n' +
    ' ht=3.5+9.*h1(id+k*13.)+17.*town*pow(h1(id+k*17.),2.);}\n' +
    'vec3 w=vec3(c.x+aPos.x*s.x,aPos.y*ht,c.y+aPos.z*s.y);vW=w;vN=aNor;vB=vec3(h1(id+k*21.),h1(id+k*23.),ht);gl_Position=uVP*vec4(w,1.);}';

  var HOUSE_F = COMMON +
    'in vec3 vW;in vec3 vN;flat in vec3 vB;out vec4 o;\n' +
    'void main(){vec3 c;float up=step(.5,vN.y);\n' +
    'float glass=step(.52,vB.x);float lit=vN.z>.5?.8:.5;vec3 wall=vec3(.034,.036,.048)*lit*(.7+.6*vB.x)+vec3(.030,.036,.054)*pow(clamp(vW.y/max(vB.z,1.),0.,1.),2.)*lit*(.5+glass);\n' +
    'if(up>.5){c=vec3(.026,.028,.037);}\n' +
    'else{vec2 uv=vec2(abs(vN.x)>.5?vW.z:vW.x,vW.y)/mix(vec2(.62,.92),vec2(1.05,.80),glass);vec2 fw=max(fwidth(uv),1e-4);\n' +
    ' vec2 id=floor(uv),f=fract(uv);float seed=vB.x*311.+vN.x*17.;\n' +
    ' float occ=.14+.30*vB.y;float fl=h1(vec2(id.y+5.,seed));occ=fl>.93?.85:occ*(.5+fl);\n' +
    ' float r=h1(id+floor(seed));float on=step(r,occ)*smoothstep(0.,.12,uOn*1.15-h1(id+3.+floor(seed)));\n' +
    ' vec2 lo=mix(vec2(.24,.24),vec2(.04,.16),glass),hi=mix(vec2(.76,.78),vec2(.96,.74),glass);vec2 a=smoothstep(lo-fw,lo+fw,f)*(1.-smoothstep(hi-fw,hi+fw,f));\n' +
    ' float far=smoothstep(.35,1.1,max(fw.x,fw.y));\n' +
    ' float w=mix(a.x*a.y*on,occ*.33*uOn,far);\n' +
    ' float t=h1(id*1.7+floor(seed)+9.);vec3 tint=mix(vec3(1.,.74,.45),vec3(.80,.88,1.),step(.70,mix(t,vB.y,.7)));\n' +
    ' w*=step(1.2,vW.y)*step(vW.y,vB.z-.5)*mix(.62+.5*f.y,1.,far);c=wall+tint*w*(.55+.75*t);\n' +
    ' c+=vec3(.32,.19,.10)*exp(-vW.y*.42)*.34*uOn;}\n' +
    'o=vec4(tone(fog(c,vW)),1.);}';

  var GROUND_V = COMMON + 'layout(location=0) in vec2 aPos;uniform mat4 uVP;out vec3 vW;' +
    'void main(){vec3 w=vec3(aPos.x*520.,0.,uCam.z-300.+aPos.y*420.);vW=w;gl_Position=uVP*vec4(w,1.);}';

  // машины: полоса, ячейка вдоль дороги, свет фар навстречу и красные огни от нас
  var GROUND_F = COMMON +
    'in vec3 vW;out vec4 o;\n' +
    'vec3 cars(float across,float along,float lane,float key,float dens){\n' +
    ' float sgn=across<0.?-1.:1.;float x=abs(across)-lane;float sp=(3.6+2.*h1(vec2(key,lane*3.)))*sgn;\n' +
    ' float z=(along-sp*uTime)/5.2;float id=floor(z);float on=step(h1(vec2(id,key*7.+lane*5.+sgn)),dens);\n' +
    ' float p=(fract(z)-.3-.4*h1(vec2(id+3.,key)))*5.2;float wx=max(fwidth(x),.001),wz=max(fwidth(along),.001);\n' +
    ' float pair=abs(abs(x)-.32);pair=mix(pair,abs(x)*.6,smoothstep(.15,.5,wx));\n' +
    ' float s=exp(-pow(pair/(.13+wx*.7),2.))*exp(-pow(p/(.22+wz*.7),2.));float fade=min(1.,.24/(.13+wx*.7)*1.2)*min(1.,.5/(.22+wz*.7)*1.6);\n' +
    ' float q=p*sgn;float beam=exp(-x*x*2.2)*smoothstep(-.1,.5,q)*exp(-max(q,0.)*.55)*.16;\n' +
    ' vec3 col=sgn>0.?vec3(1.,.93,.80):vec3(1.,.09,.13);\n' +
    ' return on*(col*s*fade*2.6+vec3(1.,.9,.74)*beam);}\n' +
    'void main(){vec2 p=vW.xz;float ax=abs(p.x);bool ave=ax<5.;\n' +
    'float sx=ave?p.x:ax-3.;float gx=ave?p.x:sx-16.*floor(sx/16.+.5);float kx=ave?0.:floor(sx/16.+.5)*sign(p.x);\n' +
    'float gz=p.y-16.*floor(p.y/16.+.5),kz=floor(p.y/16.+.5);\n' +
    'float rx=ave?4.6:2.1;vec2 fw=fwidth(p);\n' +
    'float road=max(1.-smoothstep(rx-fw.x,rx+fw.x,abs(gx)),1.-smoothstep(2.1-fw.y,2.1+fw.y,abs(gz)));\n' +
    'vec3 c=mix(vec3(.024,.025,.032),vec3(.040,.041,.052),road);\n' +
    'float lamp=exp(-pow(abs(gx)-rx,2.)*.75)*(.45+.55*pow(.5+.5*cos(p.y*.785),3.));\n' +
    'float lamp2=exp(-pow(abs(gz)-2.1,2.)*.9)*(.45+.55*pow(.5+.5*cos(p.x*.785),3.));\n' +
    'c+=vec3(1.,.60,.30)*(lamp*(ave?.20:.13)+lamp2*.11)*uOn;\n' +
    'vec3 t=vec3(0.);\n' +
    'if(ave){t+=cars(gx,p.y,1.1,1.,.62)+cars(gx,p.y,2.5,2.,.55)+cars(gx,p.y,3.8,3.,.40);}\n' +
    'else if(abs(gx)<2.1)t+=cars(gx,p.y,1.,kx+20.,.30);\n' +
    'if(!ave&&abs(gz)<2.1)t+=cars(gz,p.x,1.,kz+60.,.28);\n' +
    'o=vec4(tone(fog(c+t*uOn,vW)),1.);}';

  var SKY_V = '#version 300 es\nlayout(location=0) in vec2 aPos;out vec2 vP;void main(){vP=aPos;gl_Position=vec4(aPos,1.,1.);}';
  var SKY_F = COMMON + 'in vec2 vP;uniform vec4 uRay;out vec4 o;void main(){float Y=vP.y*uRay.y;vec3 d=normalize(vec3(vP.x*uRay.x,Y*uRay.z+uRay.w,Y*uRay.w-uRay.z));' +
    'float n=h1(floor(gl_FragCoord.xy))-.5;o=vec4(tone(sky(max(d.y,0.)))+n*.006,1.);}';

  function program(v, f) {
    var p = gl.createProgram();
    [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]].forEach(function (x) {
      var s = gl.createShader(x[0]); gl.shaderSource(s, x[1]); gl.compileShader(s); gl.attachShader(p, s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn('vampn city:', gl.getShaderInfoLog(s));
    });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
    var u = {};
    ['uCam', 'uTime', 'uOn', 'uVP', 'uRow', 'uRay'].forEach(function (n) { u[n] = gl.getUniformLocation(p, n); });
    return {p: p, u: u};
  }
  var house = program(HOUSE_V, HOUSE_F), ground = program(GROUND_V, GROUND_F), air = program(SKY_V, SKY_F);
  if (!house || !ground || !air) return;

  function attrib(loc, size, data, div) {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0); if (div) gl.vertexAttribDivisor(loc, div);
  }
  // дом: четыре стены и крыша; низ не виден никогда
  var pos = [], nor = [];
  [[[-1, 0, 1], [1, 0, 1], [1, 1, 1], [-1, 1, 1], [0, 0, 1]], [[1, 0, -1], [-1, 0, -1], [-1, 1, -1], [1, 1, -1], [0, 0, -1]],
   [[1, 0, 1], [1, 0, -1], [1, 1, -1], [1, 1, 1], [1, 0, 0]], [[-1, 0, -1], [-1, 0, 1], [-1, 1, 1], [-1, 1, -1], [-1, 0, 0]],
   [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1], [0, 1, 0]]].forEach(function (q) {
    [0, 1, 2, 0, 2, 3].forEach(function (i) { pos.push.apply(pos, q[i]); nor.push.apply(nor, q[4]); });
  });
  var cells = [];
  for (var z = 0; z < NZ; z++) for (var x = -NX / 2; x < NX / 2; x++) for (var k = 0; k < 4; k++) cells.push(x, z, k);   // ближние первыми
  var vHouse = gl.createVertexArray(); gl.bindVertexArray(vHouse);
  attrib(0, 3, pos); attrib(1, 3, nor); attrib(2, 3, cells, 1);
  var vQuad = gl.createVertexArray(); gl.bindVertexArray(vQuad);
  attrib(0, 2, [-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]);
  gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);

  function mul(a, b) {
    var o = new Float32Array(16);
    for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) for (var i = 0; i < 4; i++) o[c * 4 + r] += a[i * 4 + r] * b[c * 4 + i];
    return o;
  }

  var scale = Math.min(window.devicePixelRatio || 1, 1.5), w = 0, h = 0;
  function resize() {
    w = Math.max(1, Math.round(host.clientWidth * scale)); h = Math.max(1, Math.round(host.clientHeight * scale));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }

  function draw(sec) {
    var t = still.matches ? 6 : sec, on = Math.min(1, t / 2.4), ease = 1 - Math.pow(1 - Math.min(1, t / 4.5), 3);
    var asp = w / h, f = 1 / Math.tan((asp < .8 ? 62 : 50) * Math.PI / 360);
    var cam = [Math.sin(t * .05) * 1.6, 44 - 15 * ease, -(40 + t * 2.4) % 8192];
    var pitch = -.30 + .11 * ease, cp = Math.cos(pitch), sp = Math.sin(pitch), n = .8, r = 640;
    var proj = new Float32Array([f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, (r + n) / (n - r), -1, 0, 0, 2 * r * n / (n - r), 0]);
    var view = new Float32Array([1, 0, 0, 0, 0, cp, -sp, 0, 0, sp, cp, 0,
      -cam[0], -(cp * cam[1] + sp * cam[2]), sp * cam[1] - cp * cam[2], 1]);
    var vp = mul(proj, view);
    gl.viewport(0, 0, w, h); gl.clear(gl.DEPTH_BUFFER_BIT);
    function use(o) {
      gl.useProgram(o.p); gl.uniform3f(o.u.uCam, cam[0], cam[1], cam[2]); gl.uniform1f(o.u.uTime, t); gl.uniform1f(o.u.uOn, on);
      if (o.u.uVP) gl.uniformMatrix4fv(o.u.uVP, false, vp);
    }
    use(house); gl.uniform1f(house.u.uRow, Math.floor(-cam[2] / BLOCK)); gl.bindVertexArray(vHouse); gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, cells.length / 3);
    use(ground); gl.bindVertexArray(vQuad); gl.drawArrays(gl.TRIANGLES, 0, 6);
    use(air); gl.uniform4f(air.u.uRay, asp / f, 1 / f, cp, sp); gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  var raf = 0, last = 0, clock = 0, count = 0, dot = new Uint8Array(4), lost = false;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    var d = now - last;
    if (d < 31) return;
    if (last) clock += Math.min(d, 1000) / 1000;
    last = now;
    // слабый компьютер: раз в две секунды меряем сам рисунок и, если он тяжёл, считаем меньше точек
    if (++count % 60 === 30 && scale > .6) {
      sync(); var t0 = performance.now(); draw(clock); sync();
      if (performance.now() - t0 > 14) { scale *= .75; resize(); draw(clock); }
    } else draw(clock);
  }
  function sync() { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, dot); }
  function run() {
    cancelAnimationFrame(raf); last = 0;
    if (lost) return;
    resize();
    if (still.matches) draw(0); else if (!document.hidden) raf = requestAnimationFrame(frame);
  }
  canvas.addEventListener('webglcontextlost', function () { lost = true; cancelAnimationFrame(raf); canvas.remove(); });
  document.addEventListener('visibilitychange', run);
  still.addEventListener('change', run);
  new ResizeObserver(function () { resize(); if (!lost) draw(clock); }).observe(host);
  host.appendChild(canvas);
  run();
})();
