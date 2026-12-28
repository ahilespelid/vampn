/* Живой фон: туннель из потоков, портал в его конце и крылан.
   Портал и крылан садятся туда, где на открытом экране стоит .perch; вход в кабинет - полёт сквозь портал. */
(function () {
  const flow = document.getElementById('flow');
  const actor = document.getElementById('actor');
  const pen = actor.getContext('2d');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = k => k * k * (3 - 2 * k);

  /* ---------- туннель ---------- */
  const VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  const FRAG = `precision highp float;
uniform vec2 uRes, uC; uniform float uR, uT, uRun, uRush, uDay;
float h1(float n) { return fract(sin(n * 91.345) * 47453.5453); }
vec3 ink(float h) {
  vec3 c = mix(vec3(.13, .30, 1.), vec3(.35, .74, 1.), smoothstep(.0, .55, h));
  c = mix(c, vec3(.88, .97, 1.), smoothstep(.55, .85, h));
  c = mix(c, vec3(1., .46, .62), step(.90, h));
  return mix(c, vec3(1., .80, .28), step(.965, h));
}
/* ось туннеля изгибается: у зрителя - середина экрана, вдали - портал */
vec2 axis(float s) {
  float f = 1. - s;
  return uC * pow(s, .45) + f * f * vec2(sin(uT * .13) * .10, cos(uT * .11) * .06) + f * s * vec2(sin(s * 5. - uT * .21), cos(s * 4. - uT * .17)) * .055;
}
vec3 shell(vec2 p, float k, float n, float seed) {
  float s = .4; vec2 q;
  for (int i = 0; i < 4; i++) { q = p - axis(s); s = clamp(k * uR / max(length(q), 1e-4), .02, 1.); }
  float r = length(q), a = atan(q.y, q.x) / 6.2831853 + .5 + s * .20 * (mod(seed, 2.) < .5 ? 1. : -1.) + uT * .004;
  float x = a * n, id = mod(floor(x), n), h = h1(id + seed * 57.), h2 = h1(id * 1.7 + seed * 31.);
  float d = abs(fract(x) - .5 - (h2 - .5) * .5) / n * 6.2831853 * r;
  float w = .0005 + r * .0016 * (.5 + h2), line = exp(-d * d / (w * w)) + .16 * w / (d + w);
  float u = fract(s * (2.4 + h * 2.) + uRun * (.35 + h2 * .5) + h * 19.);
  float comet = pow(1. - u, mix(9., 2.2, uRush));
  float far = smoothstep(1., .82, s) * smoothstep(.02, .10, s);
  return ink(h) * line * (.10 + comet * (1.5 + uRush)) * far * step(.18, h2);
}
vec3 sky(vec2 p, float r) {
  float v = clamp(p.y * mix(1. / max(uR, .01) * .5, 1., uDay) + .5, 0., 1.);
  vec3 c = mix(vec3(.80, .94, 1.), vec3(.20, .58, 1.), pow(v, .85));
  float m = sin(p.x * 3.1 + sin(p.y * 4. + uT * .10) * 1.4 + uT * .07) * sin(p.y * 5.3 - p.x * 1.7 - uT * .09);
  c += .07 * m;
  for (int i = 0; i < 9; i++) {
    float f = float(i), z = h1(f + 3.), y = fract(h1(f * 2.3) + uT * (.006 + z * .010)) * 1.5 - .75;
    vec2 b = vec2((h1(f * 5.1) - .5) * uRes.x / uRes.y * 1.1 + sin(uT * .2 + f) * .02, y);
    float R = .018 + z * z * .085, d = length(p - b);
    float rim = smoothstep(R, R - .004, d) * (.10 + .75 * pow(clamp(d / R, 0., 1.), 7.));
    float hi = smoothstep(R * .20, R * .05, length(p - b - vec2(-.42, .45) * R));
    c = mix(c, vec3(1.), (rim * .55 + hi * .8) * uDay);
  }
  return c;
}
void main() {
  vec2 p = (gl_FragCoord.xy - .5 * uRes) / uRes.y;
  float r = length(p - uC), near = clamp(uR / max(r, 1e-3), 0., 1.);
  vec3 c = mix(vec3(.030, .038, .066), vec3(.035, .13, .46), pow(near, 1.35));
  if (r > uR * .98) {
    c += shell(p, 1., 74., 1.) + shell(p, 1.22, 58., 2.) + shell(p, 1.55, 46., 3.);
    c += vec3(.20, .55, 1.) * exp(-(r - uR) / (uR * .30 + .01)) * .75;
  }
  float px = 1.5 / uRes.y, in_ = smoothstep(uR + px, uR - px, r);
  if (in_ > 0.) {
    float e = clamp(r / uR, 0., 1.), an = atan(p.y - uC.y, p.x - uC.x);
    vec3 s = sky(p - uC * (1. - uDay), r);
    vec3 film = .5 + .5 * cos(vec3(0., 2.1, 4.2) + an * 2. + e * 9. + uT * .3);
    float rim = pow(e, 16.) * (1. - uDay);
    s = mix(s, film * .5 + .5, rim * .55) + rim * .30;
    s += (1. - uDay) * .75 * smoothstep(.03, .0, abs(e - .90)) * smoothstep(.55, .2, abs(an - 2.35));
    c = mix(c, s, in_);
  }
  c += (h1(dot(gl_FragCoord.xy, vec2(.071, .113))) - .5) / 255.;
  gl_FragColor = vec4(c, 1.);
}`;
  const gl = flow.getContext('webgl', {alpha: false, antialias: false, powerPreference: 'high-performance'});
  let U = null;
  function build() {
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      U = null; // остаётся рисованный фон из стилей
      return;
    }
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    U = Object.fromEntries(['uRes', 'uC', 'uR', 'uT', 'uRun', 'uRush', 'uDay'].map(n => [n, gl.getUniformLocation(prog, n)]));
    document.documentElement.classList.add('live');
  }
  if (gl) {
    build();
    flow.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      U = null;
    });
    flow.addEventListener('webglcontextrestored', build);
  }

  /* ---------- где что стоит ---------- */
  let W = 0, H = 0, dpr = 1, soft = 1;
  const goal = {x: 0, y: 0, r: 100, day: 0};
  const cam = {x: 0, y: 0, r: 0, day: 0, rush: 0, boost: 0, run: 0};
  let view = 'home', trip = null;
  function measure() {
    const perch = document.querySelector(`[data-screen="${view}"] .perch`);
    const b = perch.getBoundingClientRect();
    goal.x = b.left + b.width / 2;
    goal.y = b.top + b.height / 2;
    goal.r = Math.min(b.width, b.height) / 2;
    goal.day = view === 'cabinet' ? 1 : 0;
  }
  function resize() {
    W = innerWidth;
    H = innerHeight;
    dpr = Math.min(devicePixelRatio || 1, 2);
    actor.width = Math.round(W * dpr);
    actor.height = Math.round(H * dpr);
    flow.width = Math.round(W * Math.min(dpr, 1.5) * soft);
    flow.height = Math.round(H * Math.min(dpr, 1.5) * soft);
    measure();
    if (calm) {
      snap();
    }
    ask();
  }
  const cover = () => Math.hypot(W, H) * 1.05;
  function snap() {
    Object.assign(cam, {x: goal.x, y: goal.y, r: goal.day ? cover() : goal.r, day: goal.day, rush: 0});
    Object.assign(bat, {x: goal.x, y: goal.y, s: goal.r / 100, vx: 0, vy: 0});
  }

  /* ---------- крылан ---------- */
  const bat = {x: 0, y: 0, s: 0, vx: 0, vy: 0, gx: 0, gy: 0, pose: 'rest', till: 0, turn: 0, pitch: 0, flap: .12, beat: 0, shut: 0, next: 5};
  const eye = {x: 0, y: 0, at: -99};
  let mood = ''; // что делает, пока открыт этот экран или поле
  const ACTS = ['flex', 'neck', 'proud', 'think', 'laugh', 'wave'];
  const has = typeof puppet !== 'undefined';
  if (has) {
    puppet.be('he');
  }
  let time = 0;
  function act(pose, seconds) {
    bat.pose = pose;
    bat.till = time + (seconds || 1.8);
    ask();
  }
  function drawBat(dt) {
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.clearRect(0, 0, actor.width, actor.height);
    if (!has || !puppet.warm(calm)) {
      return;
    }
    const looking = time - eye.at < 4;
    const lx = looking ? clamp((eye.x - bat.x) / (W * .32), -1, 1) : Math.sin(time * .45) * .5;
    const ly = looking ? clamp((eye.y - bat.y) / (H * .4), -1, 1) : Math.sin(time * .31) * .25;
    const k = calm ? 1 : 1 - Math.exp(-dt * 6);
    bat.gx += (lx - bat.gx) * k;
    bat.gy += (ly - bat.gy) * k;
    if (time >= bat.till && bat.pose !== (mood || 'rest')) {
      bat.pose = mood || 'rest';
      bat.next = time + 5 + Math.random() * 5;
    }
    if (!calm && !mood && !trip && bat.pose === 'rest' && time > bat.next) {
      act(ACTS[Math.floor(Math.random() * ACTS.length)], 2.6);
    }
    const speed = Math.hypot(bat.vx, bat.vy) / H;
    const flap = clamp(bat.flap + speed * .7, 0, 1);
    bat.beat += dt * (4.6 + flap * 7);
    const s = bat.s;
    pen.setTransform(dpr, 0, 0, dpr, 0, 0);
    pen.translate(bat.x, bat.y + (calm ? 0 : Math.sin(time * 1.5) * 4 + Math.sin(bat.beat) * flap * 7 * s) + 14 * s);
    pen.rotate(clamp(bat.vx / W * .5, -.4, .4));
    pen.scale(s, s);
    puppet.draw(pen, {
      t: time, alive: calm ? 0 : 1, pose: bat.pose, turn: bat.turn + bat.gx * .28, pitch: bat.pitch, climb: 0, flap, phase: bat.beat,
      ear: clamp(-bat.vx / W, -.4, .4), earS: 0, leg: clamp(bat.vx / W, -.5, .5), splay: 0, tilt: 0, gx: bat.gx, gy: bat.gy,
      shut: bat.pose === 'shy' ? 1 : calm ? 0 : clamp((Math.sin(time * 1.1) - .985) / .011, 0, 1), happy: 0, big: 0, sad: 0, dizzy: 0, tongue: 0,
      coat: festive.on, swing: calm ? 0 : Math.sin(time * 1.3) * .1 - bat.vx / W, lift: 0, gift: 0, wrap: 0,
    });
  }

  /* ---------- кадр ---------- */
  let asked = false, before = 0, slow = 0, frames = 0;
  function ask() {
    if (!asked && !document.hidden) {
      asked = true;
      requestAnimationFrame(frame);
    }
  }
  function frame(ms) {
    asked = false;
    const gap = before ? (ms - before) / 1000 : 1 / 60;
    const dt = clamp(gap, 0, .05);
    before = ms;
    time += dt;
    /* слабой видеокарте - меньше точек: сначала фон, потом мех */
    if (!calm && gap < .5) {
      frames++;
      slow += gap > .027 ? 1 : 0;
      if (frames === 90) {
        if (slow > 45) {
          if (soft > .45) {
            soft *= .72;
            resize();
          }
          if (has) {
            puppet.slower();
          }
        }
        frames = slow = 0;
      }
    }
    step(dt);
    if (U) {
      const q = flow.height / H;
      gl.viewport(0, 0, flow.width, flow.height);
      gl.uniform2f(U.uRes, flow.width, flow.height);
      gl.uniform2f(U.uC, (cam.x * q - flow.width / 2) / flow.height, (flow.height / 2 - cam.y * q) / flow.height);
      gl.uniform1f(U.uR, Math.max(cam.r / H, .001));
      gl.uniform1f(U.uT, time);
      gl.uniform1f(U.uRun, cam.run);
      gl.uniform1f(U.uRush, clamp(cam.rush, 0, 1));
      gl.uniform1f(U.uDay, cam.day);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    drawBat(dt);
    if (!calm || (has && !puppet.warm(true))) {
      ask();
    }
  }
  function step(dt) {
    if (calm) {
      snap();
      return;
    }
    const k = 1 - Math.exp(-dt * 4.2);
    cam.boost += (0 - cam.boost) * (1 - Math.exp(-dt * 1.4));
    cam.run += dt * (.42 + cam.boost * 1.3 + cam.rush * 3.4);
    let tx = goal.x, ty = goal.y, ts = goal.r / 100;
    if (trip) {
      /* полёт сквозь портал: туда (в кабинет) или обратно */
      trip.t = Math.min(1, trip.t + dt / 1.5);
      const u = trip.t, open = trip.into ? ease(clamp((u - .18) / .62, 0, 1)) : 1 - ease(clamp(u / .7, 0, 1));
      const small = trip.into ? trip.r : goal.r;
      cam.r = small + (cover() - small) * Math.pow(open, trip.into ? 2.6 : 2.2);
      cam.day = ease(clamp((open - .35) / .65, 0, 1));
      cam.rush = Math.sin(Math.PI * clamp(u / .9, 0, 1));
      if (!trip.into || u > .6) {
        cam.x += (goal.x - cam.x) * k;
        cam.y += (goal.y - cam.y) * k;
      }
      const away = trip.into ? Math.sin(Math.PI * clamp(u / .92, 0, 1)) : 0;
      if (trip.into && u < .55) {
        tx = trip.x;
        ty = trip.y;
        ts = trip.r / 100;
      }
      ts *= 1 - away * .62;
      bat.turn = trip.into ? Math.PI * 2 * ease(u) : 0;
      bat.pitch = away * .9;
      bat.flap = .12 + away * .8;
      if (u === 1) {
        trip = null;
        bat.turn = bat.pitch = 0;
        bat.flap = .12;
      }
    } else {
      cam.x += (goal.x - cam.x) * k;
      cam.y += (goal.y - cam.y) * k;
      cam.r += ((goal.day ? cover() : goal.r) - cam.r) * k;
      cam.day += (goal.day - cam.day) * k;
      cam.rush += (0 - cam.rush) * k;
    }
    /* крылан догоняет своё место пружиной */
    bat.vx += ((tx - bat.x) * 26 - bat.vx * 8.5) * dt;
    bat.vy += ((ty - bat.y) * 26 - bat.vy * 8.5) * dt;
    bat.x += bat.vx * dt;
    bat.y += bat.vy * dt;
    bat.s += (ts - bat.s) * (1 - Math.exp(-dt * 5));
  }

  /* ---------- что видно страницам ---------- */
  window.scene = {
    show(next) {
      const was = view;
      view = next;
      mood = '';
      bat.till = 0;
      measure();
      if (calm) {
        snap();
      } else if ((was === 'cabinet') !== (next === 'cabinet')) {
        trip = {into: next === 'cabinet', t: 0, x: cam.x, y: cam.y, r: cam.r};
      }
      ask();
    },
    act,
    /** Держит позу, пока не снимут: '' - обычное поведение. */
    mood(pose) {
      mood = pose;
      ask();
    },
    boost(v) {
      cam.boost = Math.max(cam.boost, v);
    },
    measure,
  };
  addEventListener('resize', resize);
  addEventListener('pointermove', e => {
    eye.x = e.clientX;
    eye.y = e.clientY;
    eye.at = time;
  }, {passive: true});
  addEventListener('pointerdown', e => {
    if (Math.hypot(e.clientX - bat.x, e.clientY - bat.y) < 80 * bat.s && !e.target.closest('a, button, input, label, summary, dialog')) {
      act(['laugh', 'flex', 'dance', 'scratch', 'cheer'][Math.floor(Math.random() * 5)], 2.4);
    }
  });
  document.addEventListener('visibilitychange', () => {
    before = 0;
    ask();
  });
  view = document.body.dataset.view || 'home';
  resize();
  snap();
  if (!calm && view !== 'cabinet') {
    /* первый кадр: портал раскрывается, крылан вылетает из него */
    cam.r = 0;
    bat.s = .02;
    cam.boost = 2.4;
    act('cheer', 2.2);
  }
})();
