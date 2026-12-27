/**
 * Стеклянная кнопка VPN: выключено - тёмный рубин, подключение - по кромке бежит синий огонь, включено - синий расходится из середины.
 * Рисуется живым шаром (skyHtml.ts) там, где стоит PowerButton; сама кнопка в приложении прозрачная и только ловит палец.
 * Нет WebGL или кнопка не помещается на холст - draw возвращает false, и приложение показывает рисованную (PowerToy).
 * Обратных кавычек и ${} внутри быть не должно.
 */
export const glassJs = String.raw`
var glass = (function () {
/* радиус стекла .86, поле вокруг до SPAN: туда уходят ореол и волна */
var SPAN = 1.9, R = .86, NAMES = ['uT', 'uH', 'uP', 'uB', 'uO', 'uF', 'uA', 'uX', 'uN', 'uM'];
var HEAD = ['precision highp float;', 'uniform float uT,uH,uP,uB,uO,uF,uA,uX,uN;uniform vec2 uM;varying vec2 v;',
'float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}',
'float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}',
'mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}', 'float ed(float d){return smoothstep(uX,-uX,d);}',
/* знак Power: дуга с разрывом сверху и черта */
'float gly(vec2 p,float r){vec2 q=vec2(abs(p.x),p.y),e=r*vec2(.56,.83);float d=atan(q.x,q.y)<.593?length(q-e):abs(length(p)-r);p.y-=clamp(p.y,r*.22,r*1.08);return min(d,length(p));}',
'vec4 lit(vec3 c){c=max(c,0.);return vec4(c,clamp(max(c.r,max(c.g,c.b)),0.,1.));}', 'vec4 over(vec4 a,vec4 b){return a+b*(1.-a.a);}', ''].join('\n');
/* uH палец рядом, uP нажата, uB подключается, uO включена, uF вспышка включения, uM где палец, uA ход огня, uX размер точки, uN ночь */
var BODY = document.getElementById('glass').textContent;
var cv = null, gl = null, prog = null, par = null, u = {}, state = 0, tick = 0, was = '';
var h = 0, p = 0, o = -1, b = 0, x = 0, y = 0, pop = 0, popV = 0, flash = 0, turn = 0, show = 0;
function open() {
  state = 1; cv = document.createElement('canvas'); gl = cv.getContext('webgl', {alpha: true, premultipliedAlpha: true, antialias: false}); if (!gl) { state = -1; return; }
  cv.addEventListener('webglcontextlost', function () { state = -1; }); par = gl.getExtension('KHR_parallel_shader_compile'); prog = gl.createProgram();
  [[gl.VERTEX_SHADER, 'attribute vec2 a;varying vec2 v;void main(){v=a*1.9;gl_Position=vec4(a,0.,1.);}'], [gl.FRAGMENT_SHADER, HEAD + 'vec4 paint(vec2 p){' + BODY + '}\nvoid main(){gl_FragColor=paint(v);}']].forEach(function (q) { var s = gl.createShader(q[0]); gl.shaderSource(s, q[1]); gl.compileShader(s); gl.attachShader(prog, s); });
  gl.bindAttribLocation(prog, 0, 'a'); gl.linkProgram(prog);
}
/* готовится сама, без остановки картинки: true - можно рисовать */
function warm() {
  if (!state) { open(); return false; } if (state !== 1) return state === 2;
  if (par && !gl.getProgramParameter(prog, par.COMPLETION_STATUS_KHR)) return false;
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { state = -1; return false; }
  NAMES.forEach(function (n) { u[n] = gl.getUniformLocation(prog, n); }); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.useProgram(prog); state = 2; return true;
}
function kick(v) { popV += v; }
/* X, Y - середина, r - радиус стекла на экране, d - точек экрана в точке страницы.
   q: t, dt, on, busy, hover, down, px, py (-1..1, y вниз), still - без движения, night, alpha */
function draw(c, X, Y, r, d, q) {
  if (!warm()) return false;
  function to(v, goal, w) { return q.still ? goal : v + (goal - v) * (1 - Math.exp(-w * q.dt)); }
  if (o < 0) o = q.on ? 1 : 0; else if (q.on && was === 'off' && !q.still) { flash = 1; popV += 9; } was = q.on ? 'on' : 'off';
  if (p > .5 && !q.down) popV += 7;
  h = to(h, q.hover || q.down ? 1 : 0, 13); p = to(p, q.down ? 1 : 0, 32); o = to(o, q.on ? 1 : 0, q.on ? 3.6 : 5); b = to(b, q.busy ? 1 : 0, 12); x = to(x, q.hover || q.down ? q.px : 0, 12); y = to(y, q.hover || q.down ? q.py : 0, 12); show = to(show, 1, 9);
  for (var i = 0; i < 2; i++) { popV += (-240 * pop - 13 * popV) * q.dt / 2; pop += popV * q.dt / 2; } pop = Math.max(-1, Math.min(1, pop)); flash = q.still ? 0 : Math.max(0, flash - q.dt / 1.1); turn = (turn + (q.busy ? 3.9 : .3) * q.dt) % (Math.PI * 2);
  var unit = r / R, px = Math.max(32, Math.round(unit * SPAN * 2 * d)), busy = flash > 0 || b > .01 || h > .01 || Math.abs(o - (q.on ? 1 : 0)) > .004;
  /* в покое свет только дышит: хватает каждого третьего кадра */
  if (cv.width !== px || busy || tick % 3 === 0) {
    if (cv.width !== px) { cv.width = cv.height = px; gl.viewport(0, 0, px, px); }
    var val = {uT: q.t % 600, uH: h, uP: p, uB: b, uO: o, uF: flash * flash, uA: turn, uX: SPAN * 2 / px, uN: q.night ? 1 : 0};
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); NAMES.forEach(function (n) { if (n !== 'uM') gl.uniform1f(u[n], val[n]); }); gl.uniform2f(u.uM, x, -y); gl.drawArrays(gl.TRIANGLES, 0, 3); keep(px);
  }
  tick++; var k = (1 + h * .02 - p * .06 + (q.still ? 0 : pop * .06)) * unit * SPAN; c.save(); c.globalAlpha = q.alpha * show; c.drawImage(copy, X - k, Y - k, k * 2, k * 2); c.restore(); return true;
}
/* холст WebGL после показа кадра очищается, поэтому картинка перекладывается на обычный */
var copy = document.createElement('canvas'), cc = copy.getContext('2d');
function keep(px) { if (copy.width !== px) copy.width = copy.height = px; else cc.clearRect(0, 0, px, px); cc.drawImage(cv, 0, 0); }
function away() { show = 0; h = p = 0; was = ''; o = -1; }
return {draw: draw, warm: warm, kick: kick, away: away};
})();
`;

/** Само стекло: расчёт света для одной точки. Лежит на странице отдельной вставкой. */
export const glassShader = String.raw`
vec3 red=vec3(.80,.045,.085),blu=vec3(.17,.43,1.);
float r=length(p),R=.86-.012*uP,d=r-R,q=clamp(r/R,0.,1.),z=sqrt(max(0.,1.-q*q)),a=atan(p.x,p.y);vec2 u=p/max(r,.0001);
/* синий расходится из середины, а не меняется весь разом */
float k=1.-smoothstep(uO*1.65-.45,uO*1.65,min(r,1.1));vec3 C=mix(red,blu,k),W=mix(vec3(1.,.70,.63),vec3(.86,.94,1.),k);
float e=.40+.05*sin(uT*1.15)+.30*uH+.12*uB+.30*uO+.45*uF-.10*uP;
vec2 t=p*(1.-.20*z)-uM*uH*.05;
/* толща: сверху тёмная, снизу собирается свет */
float dep=smoothstep(.85,-.95,t.y);vec3 c=mix(vec3(.020,.020,.026),C*.20,dep*.8+.15);
vec2 pc=t-vec2(uM.x*uH*.22,-.40-uM.y*uH*-.22);float pool=exp(-dot(pc,pc)*vec2(2.5).x);c+=C*pool*e*.62;
/* живые переливы, как свет на дне бокала */
vec2 cw=t*1.25+vec2(uT*.10,-uT*.07);float n1=ns(cw*1.5+ns(cw*1.7+uT*.07)*1.6);float cs=pow(1.-abs(2.*n1-1.),3.);c+=mix(C,W,.35)*cs*(pool*.30+.02)*e*(1.-.5*q);
/* свет, собранный нижним краем линзы */
vec2 ld=normalize(vec2(.12,-1.)+uM*uH*.45);float cr=pow(max(0.,dot(u,ld)),2.4)*smoothstep(.66,.94,q)*smoothstep(1.,.965,q);c+=mix(C,W,.30)*cr*e*1.15;
/* толщина стекла: тёмная кромка и две тонкие линии */
c*=1.-.42*smoothstep(.10,.0,abs(q-.90))*(1.-cr);float up=max(0.,dot(u,normalize(vec2(-.45,1.))));
c+=vec3(.80,.86,.96)*exp(-abs(q-.975)*85.)*(.10+.62*pow(up,2.2));c+=mix(C,W,.4)*exp(-abs(q-.865)*75.)*(.06+.22*pow(max(0.,-dot(u,normalize(vec2(-.45,1.)))),2.));
/* подключение: по кромке бежит синий огонь с хвостом, за ним синеет дно */
float tail=mod(a-uA,6.2832)/6.2832,hd=pow(tail,4.)*smoothstep(1.,.955,tail);float run=uB*(1.-uO);c*=1.-.92*run*min(1.,hd*1.6)*smoothstep(.55,.86,q);c+=(blu*1.1+vec3(.75,.87,1.)*pow(tail,18.))*hd*exp(-abs(q-.92)*24.)*run*1.25;c+=blu*hd*pow(q,3.)*run*.30;c+=blu*pool*run*.22*(.6+.4*sin(uT*4.6));
/* знак в толще: тень под ним, сам знак и тихий ореол */
float g=gly(t,.335*(1.-.03*uP)),gs=gly(t+vec2(-.015,.040),.335);c*=1.-.38*exp(-max(gs-.02,0.)*17.);
c+=C*exp(-max(g-.028,0.)*17.)*(.10+e*.36);vec3 gc=mix(mix(C*1.15,W,mix(.62,.42,k)),W,clamp(uH*.22+uF*.5,0.,1.))*(.70+.32*min(e,1.));c=mix(c,gc,ed(g-.029));c+=C*ed(g-.010)*.12*(uO+uH*.5);
/* отражение окна и маленький блик */
vec2 h=p-vec2(-.03,.50)-uM*uH*.035;float win=smoothstep(.60,.36,length(h*vec2(1.,2.15)))*smoothstep(.22,.62,p.y);c+=vec3(.90,.94,1.)*win*(.20+.06*uH);
vec2 s=(p-vec2(-.43,.52))*rot(.70);c+=vec3(1.)*exp(-dot(s*vec2(1.,2.6),s*vec2(1.,2.6))*130.)*.55;
c*=1.-.14*uP;float m=ed(d);
/* снаружи - только тонкий ореол, без облака; в миг включения уходит волна */
float od=max(d,0.);vec3 o=C*(exp(-od*13.)*.30+exp(-od*4.6)*.13)*e*smoothstep(1.7,1.,r)*(.75+.25*-u.y);
float wr=R+(1.-sqrt(uF))*.85;o+=blu*exp(-abs(r-wr)*16.)*uF*.55*uO*smoothstep(1.85,1.4,r);
return over(vec4(clamp(c,0.,1.)*m,m*mix(.90,.97,uN)),lit(o)*(1.-m));
`;
