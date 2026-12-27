/* Живые части главной: затмение (WebGL), нити маршрутов, облако точек, коммутатор, правила, луна цен.
   Без WebGL и при «уменьшить движение» страница остаётся рабочей: рисуется один неподвижный кадр. */
const still = matchMedia('(prefers-reduced-motion: reduce)');
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = v => v * v * (3 - 2 * v);

/** Крутит кадры, только пока элемент виден; при «уменьшить движение» рисует один. */
function whileVisible(el, frame) {
  let id = 0;
  let visible = false;
  const loop = t => { frame(t / 1000); id = visible && !still.matches ? requestAnimationFrame(loop) : 0; };
  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible && !id) id = requestAnimationFrame(loop);
  }).observe(el);
  return () => { if (!id) id = requestAnimationFrame(loop); };
}

/* ---------- затмение ---------- */
(function sky() {
  const canvas = $('#sky');
  const gl = canvas.getContext('webgl', {alpha: true, antialias: false, premultipliedAlpha: false});
  if (!gl) return;
  const vertex = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  const fragment = `precision highp float;
uniform vec2 size, moon, mouse; uniform float R, t;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*noise(p);p=p*2.03+vec2(17.,9.);a*=.5;}return s;}
void main(){
  vec2 px=vec2(gl_FragCoord.x,size.y-gl_FragCoord.y);
  vec2 d=(px-moon)/R; float r=length(d); vec2 n=d/max(r,.001);
  vec3 night=vec3(.078,.020,.055);
  vec3 col=night;
  float haze=fbm(px/size.y*3.2+vec2(t*.012,-t*.008));
  col+=vec3(.17,.035,.075)*haze*smoothstep(4.6,.6,r);
  vec2 g=floor(px/74.); vec2 at=vec2(hash(g+1.7),hash(g+9.1))*.86+.07; float big=hash(g+5.3);
  float star=(1.-smoothstep(.5,1.3+big*big*1.3,length(px-(g+at)*74.)))*step(.35,big);
  col+=star*vec3(1.,.86,.72)*(.42+.3*sin(t*.8+big*40.))*smoothstep(1.2,2.4,r);
  float rays=fbm(n*3.1+vec2(t*.05,-t*.035)+r*.22);
  float fine=fbm(n*9.+vec2(-t*.06,t*.04)+r*.7);
  float body=max(r-1.,0.);
  float corona=exp(-body*mix(6.5,1.25,smoothstep(.28,.74,rays)))*(.35+.95*fine);
  float side=.5+.5*dot(n,normalize(vec2(.75,-.65)+mouse*.35));
  vec3 fire=mix(vec3(.72,.05,.16),vec3(1.,.62,.32),clamp(exp(-body*5.)*side*1.25,0.,1.));
  float outside=smoothstep(.985,1.008,r);
  col+=fire*corona*outside*(.42+.85*side);
  float rim=exp(-abs(r-1.)*52.);
  col+=vec3(1.,.78,.58)*rim*(.12+1.25*pow(side,4.));
  float bead=exp(-length(d-normalize(vec2(.75,-.65)+mouse*.35))*9.);
  col+=vec3(1.,.88,.72)*bead*1.1;
  float crust=fbm(d*3.4+4.);
  vec3 disc=night*.42+vec3(.10,.018,.04)*crust*smoothstep(1.,.2,r)+vec3(.30,.05,.09)*pow(clamp(r,0.,1.),9.)*side;
  col=mix(disc+vec3(1.,.78,.58)*rim*.5*pow(side,3.),col,outside);
  float fade=smoothstep(size.y,size.y*.72,px.y);
  col=mix(night,col,fade)+(hash(px+fract(t))-.5)*.014;
  gl_FragColor=vec4(col,1.);
}`;
  const program = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) { console.error(gl.getShaderInfoLog(shader)); return; }
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.bindAttribLocation(program, 0, 'p');
  gl.vertexAttribPointer(gl.getAttribLocation(program, 'p'), 2, gl.FLOAT, false, 0, 0);
  const u = name => gl.getUniformLocation(program, name);
  const [uSize, uMoon, uMouse, uR, uT] = ['size', 'moon', 'mouse', 'R', 't'].map(u);
  const aim = [0, 0];
  const now = [0, 0];
  addEventListener('pointermove', e => { aim[0] = e.clientX / innerWidth * 2 - 1; aim[1] = e.clientY / innerHeight * 2 - 1; }, {passive: true});

  let scale = 1;
  let quality = 1;   // на медленном компьютере затмение рисуется мельче и растягивается: оно мягкое, разница не видна
  let last = 0;
  let slow = 0;
  const resize = () => {
    scale = Math.min(devicePixelRatio || 1, 1.5) * quality;
    canvas.width = Math.round(canvas.clientWidth * scale);
    canvas.height = Math.round(canvas.clientHeight * scale);
    gl.viewport(0, 0, canvas.width, canvas.height);
    kick();
  };
  const kick = whileVisible(canvas, t => {
    const gap = t - last;
    last = t;
    slow = gap > .021 && gap < .3 ? slow + 1 : Math.max(0, slow - 1);
    if (slow > 20 && quality > .4) { quality *= .7; slow = 0; resize(); }
    const a = canvas.getBoundingClientRect();
    const b = $('#moon').getBoundingClientRect();
    now[0] += (aim[0] - now[0]) * .04;
    now[1] += (aim[1] - now[1]) * .04;
    gl.uniform2f(uSize, canvas.width, canvas.height);
    gl.uniform2f(uMoon, (b.left + b.width / 2 - a.left) * scale, (b.top + b.height / 2 - a.top) * scale);
    gl.uniform2f(uMouse, now[0], now[1]);
    gl.uniform1f(uR, b.width / 2 * scale);
    gl.uniform1f(uT, still.matches ? 12 : t);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  });
  canvas.classList.add('live');
  new ResizeObserver(resize).observe(canvas);
})();

/* ---------- нити: из затмения в коммутатор, из него в облако, после правил в луну цен ---------- */
(function threads() {
  const svg = $('#threads');
  const main = $('main');
  const names = ['dev', 'china', 'office', 'direct'];
  const paths = names.map(route => [0, 1, 2].map(() => ['base', 'pulse', 'pulse glow'].map(kind => {
    const p = document.createElementNS(svg.namespaceURI, 'path');
    p.setAttribute('class', kind);
    p.dataset.route = route;
    return svg.appendChild(p);
  })));
  // импульсы бегут только у нитей, которые сейчас на экране
  const seen = new IntersectionObserver(list => list.forEach(e => e.target.classList.toggle('on', e.isIntersecting)));
  $$('.pulse', svg).forEach(p => seen.observe(p));
  const draw = () => {
    const o = main.getBoundingClientRect();
    const box = el => { const b = el.getBoundingClientRect(); return {x: b.left - o.left, y: b.top - o.top, w: b.width, h: b.height}; };
    const curve = (x1, y1, x2, y2) => `M${x1} ${y1}C${x1} ${y1 + (y2 - y1) * .55} ${x2} ${y1 + (y2 - y1) * .45} ${x2} ${y2}`;
    const moon = box($('#moon'));
    const bay = box($('.bay'));
    const cloud = box($('.story'));
    const wide = innerWidth > 900;
    const cloudX = wide ? cloud.x + parseFloat(getComputedStyle($('.story')).paddingLeft) + box($('.cloud')).w / 2 : cloud.w / 2;
    const phase = box($('.phase'));
    const gates = box($('.gate-list'));
    names.forEach((route, i) => {
      const lane = box($(`.lanes [data-route="${route}"]`));
      const x = lane.x + lane.w / 2;
      const spread = (i - 1.5) / 1.5;
      const angle = spread * .5;
      const segments = [
        wide ? curve(moon.x + moon.w / 2 + Math.sin(angle) * moon.w / 2, moon.y + moon.h / 2 + Math.cos(angle) * moon.h / 2, x, bay.y) : '',
        curve(x, bay.y + bay.h, cloudX, cloud.y + (wide ? 110 : 20)),
        curve(gates.x + 22, gates.y + gates.h - 6, phase.x + phase.w / 2 + spread * phase.w * .2, phase.y + phase.h * .1),
      ];
      segments.forEach((d, s) => paths[i][s].forEach((p, k) => {
        p.setAttribute('d', d);
        if (k) p.style.animationDelay = `${-(i * 1.3 + s * .7)}s`;
      }));
    });
  };
  new ResizeObserver(draw).observe(main);
  document.fonts.ready.then(draw);
})();

/* ---------- облако точек: скобки, посылка, сеть ---------- */
(function cloud() {
  const canvas = $('#cloud');
  const ctx = canvas.getContext('2d');
  const chapters = $$('.chapters article');
  const count = innerWidth > 900 ? 2800 : 1300;
  const colors = [[141, 185, 255], [245, 197, 66], [92, 208, 162]];
  const seed = Array.from({length: count}, () => [Math.random(), Math.random(), Math.random()]);

  const sample = paint => {
    const c = document.createElement('canvas');
    c.width = c.height = 300;
    const g = c.getContext('2d', {willReadFrequently: true});
    g.strokeStyle = g.fillStyle = '#fff';
    g.lineCap = g.lineJoin = 'round';
    paint(g);
    const data = g.getImageData(0, 0, 300, 300).data;
    const lit = [];
    for (let i = 3; i < data.length; i += 4) if (data[i] > 120) lit.push(i >> 2);
    return seed.map(() => {
      const k = lit[Math.floor(Math.random() * lit.length)];
      return [(k % 300 + Math.random()) / 150 - 1, (Math.floor(k / 300) + Math.random()) / 150 - 1];
    });
  };
  const line = (g, w, ...pts) => { g.lineWidth = w; g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(...p) : g.moveTo(...p)); g.stroke(); };
  const shapes = [
    g => {
      g.lineWidth = 15;
      for (const s of [1, -1]) {
        g.save(); g.translate(150, 150); g.scale(s, 1); g.beginPath();
        g.moveTo(-68, -108); g.bezierCurveTo(-112, -108, -96, -62, -98, -34); g.bezierCurveTo(-100, -10, -112, 0, -130, 0);
        g.bezierCurveTo(-112, 0, -100, 10, -98, 34); g.bezierCurveTo(-96, 62, -112, 108, -68, 108); g.stroke(); g.restore();
      }
      line(g, 13, [172, 88], [128, 212]);
    },
    g => {
      line(g, 7, [150, 32], [258, 88], [258, 206], [150, 266], [42, 206], [42, 88], [150, 32]);
      line(g, 7, [42, 88], [150, 146], [258, 88]);
      line(g, 7, [150, 146], [150, 266]);
      line(g, 16, [96, 60], [204, 117], [204, 158]);
    },
    g => {
      const ring = Array.from({length: 7}, (_, i) => [150 + 112 * Math.cos(i / 7 * 6.283 - 1.57), 150 + 112 * Math.sin(i / 7 * 6.283 - 1.57)]);
      ring.forEach((p, i) => { line(g, 3, p, [150, 150]); line(g, 2.5, p, ring[(i + 2) % 7]); });
      ring.forEach(p => { g.beginPath(); g.arc(...p, 15, 0, 7); g.fill(); });
      g.beginPath(); g.arc(150, 150, 30, 0, 7); g.fill();
    },
  ].map(sample);

  let w = 0;
  let h = 0;
  const kick = whileVisible(canvas, t => {
    const mid = innerWidth > 900 ? innerHeight / 2 : innerHeight * .72;
    let at = 0;
    chapters.forEach((el, i) => {
      if (!i) return;
      const top = el.getBoundingClientRect().top;
      at += smooth(clamp((mid - top) / (innerHeight * .5) + .5));
    });
    const from = Math.min(1, Math.floor(at));
    const mix = at - from;
    const size = Math.min(w, h) * .43;
    ctx.clearRect(0, 0, w, h);
    const color = colors[from].map((v, i) => Math.round(v + (colors[from + 1][i] - v) * mix));
    ctx.fillStyle = `rgb(${color})`;
    const wild = Math.sin(mix * Math.PI);
    for (let i = 0; i < count; i++) {
      const [a, b, c] = seed[i];
      const m = smooth(clamp(mix * 1.6 - a * .6));
      const p = shapes[from][i];
      const q = shapes[from + 1][i];
      const breathe = .012 * Math.sin(t * (.6 + b) + c * 6.283);
      const x = p[0] + (q[0] - p[0]) * m + breathe + wild * (b - .5) * .9;
      const y = p[1] + (q[1] - p[1]) * m + breathe + wild * (c - .5) * .9;
      const r = 1 + c * c * 2.6;
      ctx.globalAlpha = .35 + .65 * Math.abs(Math.sin(t * .5 + a * 6.283));
      ctx.fillRect(w / 2 + x * size, h / 2 + y * size, r, r);
    }
  });
  new ResizeObserver(() => {
    const s = Math.min(devicePixelRatio || 1, 2);
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    canvas.width = w * s;
    canvas.height = h * s;
    ctx.setTransform(s, 0, 0, s, 0, 0);
    kick();
  }).observe(canvas);
  addEventListener('scroll', () => { if (still.matches) kick(); }, {passive: true});
})();

/* ---------- коммутатор ---------- */
const VIA = {dev: 'через «Разработку»', china: 'через «Закупки»', office: 'через «Офис»', direct: 'напрямую'};
for (const row of $$('.plug')) {
  row.addEventListener('change', e => {
    row.dataset.route = e.target.value;
    row.style.setProperty('--sel', Object.keys(VIA).indexOf(e.target.value));
    $('.bay-said').textContent = `Теперь ${row.dataset.say} ${VIA[e.target.value]}.`;
  });
}

/* ---------- правила ---------- */
(function gates() {
  const buttons = $$('.packets button');
  const items = $$('.gate-list li');
  const hints = items.map(li => $('span', li).textContent);
  const list = $('.gate-list');
  const show = button => {
    const n = Number(button.dataset.gate) - 1;
    buttons.forEach(b => b.setAttribute('aria-pressed', b === button));
    list.dataset.route = button.dataset.route;
    items.forEach((li, i) => {
      li.className = i < n ? 'past' : i === n ? 'caught' : 'after';
      $('span', li).textContent = i === n ? button.dataset.to : hints[i];
    });
    list.style.setProperty('--y', `${items[n].offsetTop + 28}px`);
  };
  buttons.forEach(b => b.addEventListener('click', () => show(b)));
  const current = () => show(buttons.find(b => b.getAttribute('aria-pressed') === 'true'));
  document.fonts.ready.then(current);
  addEventListener('resize', current);
})();

/* ---------- луна цен ---------- */
(function prices() {
  const plans = {
    1: {sum: 250, full: .22, note: 'Попробовать без обязательств'},
    3: {sum: 600, full: .56, note: 'На 150 ₽ дешевле, чем платить помесячно'},
    12: {sum: 2160, full: 1, note: 'На 840 ₽ дешевле, чем платить помесячно'},
  };
  const path = $('#phase');
  let full = 1;
  let sum = 2160;
  let id = 0;
  const paint = () => {
    const x = 92 * (1 - 2 * full);
    const d = `M0 -92A92 92 0 0 1 0 92A${Math.abs(x)} 92 0 0 ${x > 0 ? 0 : 1} 0 -92Z`;
    path.setAttribute('d', d);
    $('#phase-cut path').setAttribute('d', d);
    $('.phase').style.setProperty('--full', full);
    $('#sum').textContent = `${Math.round(sum)} ₽`;
  };
  $('.terms').addEventListener('change', e => {
    const to = plans[e.target.value];
    const from = {full, sum};
    const start = performance.now();
    $('#saving').textContent = to.note;
    cancelAnimationFrame(id);
    const step = now => {
      const k = still.matches ? 1 : clamp((now - start) / 650);
      full = from.full + (to.full - from.full) * smooth(k);
      sum = from.sum + (to.sum - from.sum) * smooth(k);
      paint();
      if (k < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
  });
  paint();
})();

for (const b of $$('.btn')) {
  b.addEventListener('pointermove', e => {
    const r = b.getBoundingClientRect();
    b.style.setProperty('--mx', `${e.clientX - r.left}px`);
    b.style.setProperty('--my', `${e.clientY - r.top}px`);
  });
}

/* после первого экрана шапка становится плотной, чтобы текст под ней не просвечивал */
const dense = () => document.body.classList.toggle('scrolled', scrollY > innerHeight * .5);
addEventListener('scroll', dense, {passive: true});
dense();
