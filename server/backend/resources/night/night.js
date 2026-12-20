// Ночная сцена веб-админки vampn (three.js): небо, луна, город, туман, золотая пыль, стая летучих мышей и крылан-вампир.
// Вход: крылан летит от луны прямо на зрителя и проносится мимо, затем открывается страница.
// Потом сцена живёт событиями журнала: голоса - алые волны над ячейкой, задания - золотые кометы к луне,
// тесты VPN - светлые круги, кто в сети - светлячки у луны; критическая масса - крылан снова пикирует.
import * as THREE from 'three';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {Reflector} from 'three/addons/objects/Reflector.js';

import {VampireDog} from './creature.js';

const CFG = Object.assign({page: 'inner', pulse: null}, window.VAMPN_NIGHT || {});
// page 'app' - заставка в приложении (public/vampn/intro.html): после надписи vampn страница говорит приложению «готово»
const APP = CFG.page === 'app';
const HOST_DONE = 'vampn:intro-done';
function hostDone() {
  if (!APP || hostDone.sent) {
    return;
  }
  hostDone.sent = true;
  const tries = [
    () => window.ReactNativeWebView.postMessage(HOST_DONE),   // мобильное приложение
    () => window.chrome.webview.postMessage(HOST_DONE),       // Windows (WebView2)
    () => window.webkit.messageHandlers.vampn.postMessage(HOST_DONE),   // macOS (WKWebView)
    () => window.invokeCSharpAction(HOST_DONE),
  ];
  for (const t of tries) {
    try {
      t();
    } catch {
      // этого моста нет в этом приложении
    }
  }
  // запасной путь для любого окна: переход по адресу, который приложение перехватывает и отменяет
  setTimeout(() => {
    location.href = 'vampn-intro://done';
  }, 60);
}
// #vp-manual: кадры по команде (для проверки сцены без живого цикла)
const MANUAL = location.hash.includes('vp-manual');
const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const small = Math.min(window.innerWidth, window.innerHeight) < 700;

// город каждый раз один и тот же: случайности с постоянным зерном
let seed = 1984;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// ---------- шумовые функции для шейдеров ----------
const NOISE = /* glsl */ `
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0.0; float a = 0.5; for (int i = 0; i < 5; i++){ v += a*vnoise(p); p *= 2.03; a *= 0.5; } return v; }
`;

function radialTexture(stops, size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  stops.forEach(([o, col]) => g.addColorStop(o, col));
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function moonTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const x = c.getContext('2d');
  x.fillStyle = '#f3e6cf';
  x.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 160; i++) {
    const r = Math.pow(Math.random(), 2.2) * 46 + 3;
    const px = Math.random() * 512;
    const py = Math.random() * 512;
    const g = x.createRadialGradient(px, py, r * 0.2, px, py, r);
    g.addColorStop(0, `rgba(120,96,80,${0.25 + Math.random() * 0.25})`);
    g.addColorStop(0.8, 'rgba(150,120,100,0.08)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.beginPath();
    x.arc(px, py, r, 0, Math.PI * 2);
    x.fill();
  }
  for (let i = 0; i < 7; i++) {
    x.fillStyle = `rgba(110,90,80,${0.12 + Math.random() * 0.1})`;
    x.beginPath();
    x.ellipse(Math.random() * 512, Math.random() * 512, 60 + Math.random() * 90, 40 + Math.random() * 60, Math.random() * 3, 0, Math.PI * 2);
    x.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// фасад: сетка окон, часть горит тёплым светом, часть - холодным от телевизоров; швы между окнами тёмные
function facadeTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const x = c.getContext('2d');
  x.fillStyle = '#000';
  x.fillRect(0, 0, 512, 512);
  const n = 16;
  const cell = 512 / n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const r = rnd();
      if (r > 0.2) {
        continue;
      }
      const warm = r < 0.16;
      const k = 0.45 + rnd() * 0.55;
      x.fillStyle = warm ? `rgba(255,${150 + rnd() * 60 | 0},${60 + rnd() * 50 | 0},${k})` : `rgba(150,180,255,${k * 0.6})`;
      x.fillRect(i * cell + 5, j * cell + 6, cell - 10, cell - 12);
      if (rnd() < 0.3) {
        x.fillStyle = 'rgba(0,0,0,0.55)';
        x.fillRect(i * cell + 5, j * cell + 6, (cell - 10) * rnd(), cell - 12);
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

// коробка дома с UV в «окнах»: одно окно на 1.4 м по ширине и 1.8 м по высоте; крыша и низ без окон
function buildingGeo(w, h, d, x, y, z, ox, oy) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y + h / 2, z);
  const uv = g.attributes.uv;
  const nrm = g.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const ny = nrm.getY(i);
    if (Math.abs(ny) > 0.5) {
      uv.setXY(i, 0.001, 0.001);
      continue;
    }
    const along = Math.abs(nrm.getX(i)) > 0.5 ? d : w;
    uv.setXY(i, ox + (uv.getX(i) * along) / 1.4 / 16, oy + (uv.getY(i) * h) / 1.8 / 16);
  }
  return g;
}

// ---------- сцена ----------
const stage = document.getElementById('vp-stage');
if (stage) {
  boot(stage);
}

function boot(stage) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({antialias: !small, alpha: false, powerPreference: 'high-performance'});
  } catch {
    document.documentElement.classList.remove('vp-intro');
    hostDone();   // без WebGL заставки нет: приложение открывается сразу
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.25 : 1.6));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  stage.appendChild(renderer.domElement);
  document.documentElement.classList.add('vp-night-on');

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(new THREE.Color().setRGB(0.03, 0.005, 0.01), 0.0072);
  const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.05, 900);
  const camHome = new THREE.Vector3(0, 3.2, 11);
  const camLook = new THREE.Vector3(0, 7.6, -30);
  camera.position.copy(camHome);
  camera.lookAt(camLook);

  // небо
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(500, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {uTime: {value: 0}},
      vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `${NOISE} uniform float uTime; varying vec3 vP;
        void main(){
          float h = clamp(vP.y * 0.5 + 0.5, 0.0, 1.0);
          vec3 zen = vec3(0.0012, 0.0012, 0.005); vec3 mid = vec3(0.006, 0.0025, 0.012); vec3 hor = vec3(0.034, 0.005, 0.01);
          vec3 c = mix(hor, mid, smoothstep(0.5, 0.58, h)); c = mix(c, zen, smoothstep(0.58, 0.9, h));
          float n = fbm(vP.xz * 2.4 + vec2(uTime * 0.004, 0.0));
          c += vec3(0.02, 0.003, 0.008) * n * smoothstep(0.49, 0.52, h) * (1.0 - smoothstep(0.52, 0.75, h));
          c = mix(vec3(0.006, 0.0015, 0.003), c, smoothstep(0.485, 0.505, h));
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  scene.add(sky);

  // звёзды
  {
    const n = small ? 1500 : 3200;
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(Math.random() * 0.92);
      pos[i * 3] = Math.sin(ph) * Math.cos(th) * 420;
      pos[i * 3 + 1] = Math.cos(ph) * 420 + 20;
      pos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * 420;
      seed[i] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    const stars = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        fog: false,
        blending: THREE.AdditiveBlending,
        uniforms: {uTime: {value: 0}, uFade: {value: 0}},
        vertexShader: `attribute float seed; uniform float uTime; uniform float uFade; varying float vA;
          void main(){ vA = uFade * (0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * (0.6 + seed * 2.2) + seed * 40.0))) * (0.3 + seed * 0.7);
            vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = (1.0 + seed * 2.2); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
          gl_FragColor = vec4(vec3(1.0, 0.93, 0.85) * vA * (1.0 - d * 1.6), 1.0); }`,
      }),
    );
    scene.add(stars);
    var starMat = stars.material;
  }

  // луна
  const moonPos = new THREE.Vector3(22, 34, -150);
  const moon = new THREE.Mesh(new THREE.SphereGeometry(13, 48, 32), new THREE.MeshBasicMaterial({map: moonTexture(), color: new THREE.Color(1.35, 1.25, 1.1), fog: false}));
  moon.position.copy(moonPos);
  scene.add(moon);
  const moonGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({map: radialTexture([[0, 'rgba(255,236,210,0.55)'], [0.25, 'rgba(255,190,150,0.22)'], [0.6, 'rgba(160,40,70,0.08)'], [1, 'rgba(0,0,0,0)']]), blending: THREE.AdditiveBlending, depthWrite: false, fog: false}),
  );
  moonGlow.scale.set(150, 150, 1);
  moonGlow.position.copy(moonPos);
  scene.add(moonGlow);
  const moonDir = new THREE.Vector3().copy(moonPos).normalize();

  // свет
  scene.add(new THREE.HemisphereLight(0x2a2440, 0x100204, 0.35));
  const moonLight = new THREE.DirectionalLight(0xc8d2ff, 1.6);
  moonLight.position.copy(moonPos);
  scene.add(moonLight);
  const blood = new THREE.PointLight(0xff2040, 0, 30, 1.6);
  blood.position.set(-6, 1, 2);
  scene.add(blood);

  // мокрая мостовая и река: в них дрожат огни города, луна и крылан
  const water = new Reflector(new THREE.PlaneGeometry(1600, 1600), {
    textureWidth: Math.round(window.innerWidth * renderer.getPixelRatio() * 0.5),
    textureHeight: Math.round(window.innerHeight * renderer.getPixelRatio() * 0.5),
    multisample: 0,
    color: 0xffffff,
    shader: {
      name: 'VampnWater',
      uniforms: {color: {value: null}, tDiffuse: {value: null}, textureMatrix: {value: null}, uTime: {value: 0}},
      vertexShader: `uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vW;
        void main(){ vUv = textureMatrix * vec4(position, 1.0); vW = (modelMatrix * vec4(position, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `${NOISE} uniform sampler2D tDiffuse; uniform float uTime; varying vec4 vUv; varying vec3 vW;
        void main(){
          vec2 p = vW.xz;
          float n1 = vnoise(p * vec2(0.04, 0.22) + vec2(uTime * 0.03, uTime * 0.18)) + 0.35 * vnoise(p * vec2(0.1, 0.5) - vec2(0.0, uTime * 0.3));
          float n2 = vnoise(p * vec2(0.06, 0.3) - vec2(uTime * 0.03, uTime * 0.2));
          vec4 uv = vUv;
          uv.x += (n1 - 0.67) * 0.006 * uv.w;
          vec3 c = vec3(0.0);
          for (int i = 0; i < 8; i++) {
            vec4 q = uv; q.y += ((n2 - 0.5) * 0.012 + float(i) * 0.0045) * uv.w;
            c += texture2DProj(tDiffuse, q).rgb;
          }
          c /= 8.0;
          float fade = smoothstep(14.0, -6.0, vW.z) * 0.85 + 0.15;
          gl_FragColor = vec4(c * 0.42 * fade + vec3(0.004, 0.001, 0.002), 1.0);
        }`,
    },
  });
  water.rotation.x = -Math.PI / 2;
  water.position.y = -1.99;
  scene.add(water);

  // город на горизонте: дома с окнами, сталинская высотка со шпилем и звездой, красные огни на крышах
  const beacons = [];
  {
    const facade = facadeTexture();
    const geos = [];
    const count = small ? 120 : 210;
    for (let i = 0; i < count; i++) {
      const x = (rnd() - 0.5) * 380;
      const z = -85 - rnd() * 110;
      const far = (-z - 85) / 110;
      if (Math.abs(x + 34) < 12 && z > -135 && z < -105) {
        continue;
      }
      let h = (5 + Math.pow(rnd(), 2.2) * 40) * (1 - far * 0.3) * (Math.abs(x) < 60 ? 1.2 : 0.9);
      // луну не закрываем: под линией взгляда на неё дома ниже
      const along = (camHome.z - z) / (camHome.z - moonPos.z);
      if (Math.abs(x - moonPos.x * along) < 16) {
        h = Math.min(h, camHome.y + (moonPos.y - camHome.y) * along - 15);
      }
      const w = 5 + rnd() * 9;
      const d = 5 + rnd() * 8;
      geos.push(buildingGeo(w, h, d, x, -2, z, rnd(), rnd()));
      if (h > 30 && rnd() < 0.55) {
        beacons.push(new THREE.Vector3(x, -2 + h + 0.8, z));
      }
    }
    // высотка: ступенчатые объёмы, башенки по углам, шпиль
    const tw = [];
    [[22, 20, 10, 0], [15, 16, 15, 20], [10, 14, 10, 36], [6.5, 12, 6.5, 50]].forEach(([w, h, d, y]) => tw.push(buildingGeo(w, h, d, -34, -2 + y, -120, rnd(), rnd())));
    [[-9, -4], [9, -4], [-9, 4], [9, 4]].forEach(([dx, dz]) => tw.push(buildingGeo(3.5, 10, 3.5, -34 + dx, 18, -120 + dz, rnd(), rnd())));
    const city = new THREE.Mesh(
      mergeGeometries([...geos, ...tw]),
      new THREE.MeshStandardMaterial({color: 0x09060c, roughness: 0.85, metalness: 0.15, emissive: 0xffffff, emissiveMap: facade, emissiveIntensity: 1.1}),
    );
    scene.add(city);
    const gold = new THREE.MeshStandardMaterial({color: 0x2a1a08, roughness: 0.35, metalness: 0.9, emissive: 0x3a2006, emissiveIntensity: 0.6});
    const spire = new THREE.Mesh(new THREE.ConeGeometry(1.3, 18, 8), gold);
    spire.position.set(-34, 69, -120);
    scene.add(spire);
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(1.1), new THREE.MeshBasicMaterial({color: new THREE.Color(4, 0.25, 0.3)}));
    star.position.set(-34, 79, -120);
    star.scale.set(1, 1.3, 0.5);
    scene.add(star);
    beacons.unshift(new THREE.Vector3(-34, 79, -120));
    var winMat = {uniforms: {uTime: {value: 0}}};
    var towerStar = star;
  }
  // красные огни на крышах (мигают)
  const roofLights = beacons.map((p, i) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({map: radialTexture([[0, 'rgba(255,60,70,1)'], [0.3, 'rgba(255,30,50,0.5)'], [1, 'rgba(0,0,0,0)']], 64), blending: THREE.AdditiveBlending, depthWrite: false}));
    s.position.copy(p);
    s.scale.setScalar(i === 0 ? 9 : 5);
    s.userData.phase = Math.random() * 6;
    scene.add(s);
    return s;
  });

  // туман над городом
  const mists = [];
  for (let i = 0; i < 4; i++) {
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {uTime: {value: 0}, uSeed: {value: i * 7.3}, uCol: {value: new THREE.Color().setRGB(0.05, 0.008, 0.02)}, uA: {value: 0.5 - i * 0.08}},
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `${NOISE} uniform float uTime; uniform float uSeed; uniform vec3 uCol; uniform float uA; varying vec2 vUv;
        void main(){ float n = fbm(vUv * vec2(4.0, 1.6) + vec2(uTime * 0.012 + uSeed, uSeed));
          float edge = smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y)) * smoothstep(0.0, 0.15, vUv.x) * (1.0 - smoothstep(0.85, 1.0, vUv.x));
          gl_FragColor = vec4(uCol, n * n * edge * uA); }`,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(460, 40), mat);
    mesh.position.set(0, 2 + i * 4, -75 - i * 24);
    scene.add(mesh);
    mists.push(mat);
  }

  // золотая пыль и алые искры (тянутся к курсору)
  const mouse = new THREE.Vector2(0, 0);
  const mouseWorld = new THREE.Vector3(0, 4, -4);
  function particles(n, color, rise, size, spread) {
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * spread.x;
      pos[i * 3 + 1] = Math.random() * spread.y;
      pos[i * 3 + 2] = -Math.random() * spread.z + 9;
      seed[i] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {uTime: {value: 0}, uCol: {value: new THREE.Color(color)}, uRise: {value: rise}, uSize: {value: size}, uH: {value: spread.y}, uMouse: {value: mouseWorld}, uBoost: {value: 0}},
      vertexShader: `${NOISE} attribute float seed; uniform float uTime; uniform float uRise; uniform float uSize; uniform float uH; uniform vec3 uMouse; uniform float uBoost; varying float vA;
        void main(){ vec3 p = position;
          p.y = mod(p.y + uTime * uRise * (0.4 + seed), uH) - 1.0;
          p.x += sin(uTime * 0.3 + seed * 30.0) * 1.4 + (fbm(p.xz * 0.05 + uTime * 0.02) - 0.5) * 6.0;
          p.z += cos(uTime * 0.25 + seed * 20.0) * 1.2;
          vec3 d = uMouse - p; float dl = length(d); p += d * (0.18 / (1.0 + dl * dl * 0.06)) * (1.0 + uBoost);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vA = (0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * 2.0 + seed * 50.0))) * smoothstep(0.0, 2.0, p.y + 1.0);
          gl_PointSize = uSize * (0.6 + seed) * (30.0 / -mv.z); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uCol; varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
        gl_FragColor = vec4(uCol * vA * pow(1.0 - d * 2.0, 1.6), 1.0); }`,
    });
    const pts = new THREE.Points(g, mat);
    pts.frustumCulled = false;
    scene.add(pts);
    return mat;
  }
  const dust = particles(small ? 600 : 1400, 0xffc25a, 0.08, 3.2, new THREE.Vector3(70, 26, 70));
  const embers = particles(small ? 160 : 380, 0xff2a3a, 0.55, 2.6, new THREE.Vector3(60, 22, 40));

  // стая мышей вдалеке
  const swarm = (() => {
    const n = small ? 18 : 36;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.12, -0.6, 0.05, -0.1, 0, 0, -0.18, 0, 0, 0.12, 0.6, 0.05, -0.1, 0, 0, -0.18], 3));
    geo.computeVertexNormals();
    const phase = new Float32Array(n).map(() => Math.random() * 6.28);
    geo.setAttribute('phase', new THREE.InstancedBufferAttribute(phase, 1));
    const mat = new THREE.MeshBasicMaterial({color: 0x040104, side: THREE.DoubleSide});
    const u = {uTime: {value: 0}};
    mat.onBeforeCompile = sh => {
      sh.uniforms.uTime = u.uTime;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float phase; uniform float uTime;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.y += sin(uTime * 14.0 + phase) * abs(transformed.x) * 0.9;');
    };
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const birds = Array.from({length: n}, (_, i) => ({a: Math.random() * 6.28, r: 18 + Math.random() * 26, h: 16 + Math.random() * 14, s: 0.08 + Math.random() * 0.1, o: i}));
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    return {
      u,
      update(t) {
        birds.forEach((b, i) => {
          const a = b.a + t * b.s;
          const p = new THREE.Vector3(Math.cos(a) * b.r + 8, b.h + Math.sin(t * 0.7 + i) * 1.5, -60 + Math.sin(a) * b.r * 0.6);
          const tan = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a) * 0.6).normalize();
          q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tan);
          m.compose(p, q, new THREE.Vector3(1.4, 1.4, 1.4));
          mesh.setMatrixAt(i, m);
        });
        mesh.instanceMatrix.needsUpdate = true;
      },
    };
  })();

  // светлячки у луны: сколько людей в сети
  const flyMat = new THREE.SpriteMaterial({map: radialTexture([[0, 'rgba(255,240,200,1)'], [0.25, 'rgba(255,200,120,0.6)'], [1, 'rgba(0,0,0,0)']], 64), blending: THREE.AdditiveBlending, depthWrite: false, fog: false});
  const fireflies = [];
  function setOnline(n) {
    n = Math.max(0, Math.min(80, n | 0));
    while (fireflies.length < n) {
      const s = new THREE.Sprite(flyMat);
      s.scale.setScalar(2.2);
      s.userData = {a: Math.random() * 6.28, r: 18 + Math.random() * 16, sp: 0.1 + Math.random() * 0.2, h: (Math.random() - 0.5) * 18};
      scene.add(s);
      fireflies.push(s);
    }
    while (fireflies.length > n) {
      scene.remove(fireflies.pop());
    }
  }

  // эффекты событий
  const effects = [];
  const ringGeo = new THREE.RingGeometry(0.92, 1, 64);
  function ripple(at, color, size = 26, life = 2.6) {
    const mat = new THREE.MeshBasicMaterial({color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide});
    const m = new THREE.Mesh(ringGeo, mat);
    m.position.copy(at);
    m.lookAt(camera.position);
    scene.add(m);
    effects.push({t: 0, life, update(dt, k) {
      m.scale.setScalar(0.5 + k * size);
      mat.opacity = (1 - k) * 0.9;
      return k < 1;
    }, dispose() { scene.remove(m); mat.dispose(); }});
  }
  function beam(at, color, life = 3.5) {
    const mat = new THREE.MeshBasicMaterial({color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false});
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 1.6, 120, 16, 1, true), mat);
    m.position.copy(at).add(new THREE.Vector3(0, 60, 0));
    scene.add(m);
    effects.push({t: 0, life, update(dt, k) {
      mat.opacity = Math.sin(k * Math.PI) * 0.35;
      return k < 1;
    }, dispose() { scene.remove(m); m.geometry.dispose(); mat.dispose(); }});
  }
  const cometTex = radialTexture([[0, 'rgba(255,240,190,1)'], [0.2, 'rgba(255,190,80,0.8)'], [1, 'rgba(0,0,0,0)']], 64);
  function comet(from, to, color = 0xffc35a, life = 2.4) {
    const head = new THREE.Sprite(new THREE.SpriteMaterial({map: cometTex, color, blending: THREE.AdditiveBlending, depthWrite: false, fog: false}));
    head.scale.setScalar(5);
    scene.add(head);
    const trail = [];
    const ctrl = new THREE.Vector3().lerpVectors(from, to, 0.5).add(new THREE.Vector3((Math.random() - 0.5) * 40, 40, 0));
    const curve = new THREE.QuadraticBezierCurve3(from.clone(), ctrl, to.clone());
    effects.push({t: 0, life, update(dt, k) {
      const e = 1 - Math.pow(1 - k, 2);
      head.position.copy(curve.getPoint(e));
      head.material.opacity = 1 - Math.pow(k, 4);
      if (trail.length < 26) {
        const s = new THREE.Sprite(head.material.clone());
        s.scale.setScalar(3);
        trail.push(s);
        scene.add(s);
      }
      trail.forEach((s, i) => {
        s.position.copy(curve.getPoint(Math.max(0, e - (i + 1) * 0.012)));
        s.material.opacity = (1 - i / trail.length) * 0.5 * (1 - k);
        s.scale.setScalar(3 * (1 - i / trail.length));
      });
      return k < 1;
    }, dispose() { scene.remove(head); trail.forEach(s => scene.remove(s)); }});
  }
  const cellSpot = cell => beacons[(cell - 1) % Math.max(1, beacons.length)] || new THREE.Vector3(0, 20, -110);

  // ---------- крылан ----------
  const dog = new VampireDog({shells: small ? 10 : 18});
  dog.group.scale.setScalar(1);
  scene.add(dog.group);
  dog.group.visible = false;
  let flight = null;
  function fly(points, duration, opts = {}) {
    const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)), false, 'catmullrom', 0.4);
    flight = {curve, t: 0, duration, ease: opts.ease || (k => k), scale: opts.scale || 1, done: opts.done, flap: opts.flap || 9, near: opts.near, face: opts.face};
    dog.power = 1;
    dog.group.visible = true;
    dog.group.scale.setScalar(flight.scale);
  }
  const prevPos = new THREE.Vector3();
  const qa = new THREE.Quaternion();
  function updateFlight(dt) {
    if (!flight) {
      return;
    }
    flight.t += dt;
    const k = Math.min(1, flight.t / flight.duration);
    const e = flight.ease(k);
    const p = flight.curve.getPoint(e);
    const ahead = flight.curve.getPoint(Math.min(1, e + 0.004));
    prevPos.copy(dog.group.position);
    dog.group.position.copy(p);
    dog.group.lookAt(ahead);
    // зависая, крылан смотрит прямо в камеру
    const w = flight.face ? flight.face(k) : 0;
    if (w > 0) {
      qa.copy(dog.group.quaternion);
      dog.group.lookAt(camera.position);
      dog.group.quaternion.slerpQuaternions(qa, dog.group.quaternion, w);
    }
    const tan = flight.curve.getTangent(e);
    const tan2 = flight.curve.getTangent(Math.min(1, e + 0.03));
    const turn = new THREE.Vector3().crossVectors(tan, tan2).y;
    dog.group.rotateZ(THREE.MathUtils.clamp(-turn * 18, -0.7, 0.7));
    dog.speed = flight.flap;
    if (flight.near) {
      flight.near(p, k);
    }
    if (k >= 1) {
      const done = flight.done;
      flight = null;
      dog.group.visible = false;
      if (done) {
        done();
      }
    }
  }
  /** Плавная шкала времени по ключам [[k, e], ...] (монотонный кубический сплайн): где e растёт медленно, крылан почти парит. */
  function timeline(keys) {
    const n = keys.length;
    const d = [];
    for (let i = 0; i < n - 1; i++) {
      d.push((keys[i + 1][1] - keys[i][1]) / (keys[i + 1][0] - keys[i][0]));
    }
    const m = [d[0]];
    for (let i = 1; i < n - 1; i++) {
      m.push(d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]));
    }
    m.push(d[n - 2]);
    return k => {
      let i = 0;
      while (i < n - 2 && k > keys[i + 1][0]) {
        i++;
      }
      const h = keys[i + 1][0] - keys[i][0];
      const t = (k - keys[i][0]) / h;
      const t2 = t * t;
      const t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * keys[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * keys[i + 1][1] + (t3 - t2) * h * m[i + 1];
    };
  }
  const easeInOut = k => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
  const easeApproach = k => Math.pow(k, 1.7);

  function farPass() {
    const dir = Math.random() < 0.5 ? 1 : -1;
    const y = 10 + Math.random() * 10;
    fly([[-70 * dir, y, -60], [-20 * dir, y + 6, -45 + Math.random() * 10], [25 * dir, y - 2, -50], [75 * dir, y + 4, -70]], 13 + Math.random() * 5, {scale: 2.2, flap: 7});
  }
  function swoop(target) {
    const t = target || new THREE.Vector3(0, 18, -90);
    fly([[t.x, t.y + 10, t.z], [t.x * 0.5, 12, -40], [-2, 6, -8], [2.5, 3.6, 4], [9, 3, 12]], 4.2, {ease: easeApproach, flap: 11, near: nearCamera});
  }

  // камера: лёгкая тряска, когда крылан проносится рядом
  let shake = 0;
  function nearCamera(p) {
    const d = p.distanceTo(camera.position);
    if (d < 3.2) {
      shake = Math.max(shake, (3.2 - d) / 3.2);
      document.documentElement.classList.add('vp-wingpass');
      clearTimeout(nearCamera.t);
      nearCamera.t = setTimeout(() => document.documentElement.classList.remove('vp-wingpass'), 500);
    }
  }

  // ---------- вход ----------
  const introEl = document.getElementById('vp-intro');
  let introT = -1;
  // от луны к зрителю: подлёт, почти зависает перед камерой, глядя в неё, и бросается над головой - крыло закрывает экран
  // точка i пути - в момент i/6 кривой; шкала: луна (0) - через диск луны (1/6) - к зрителю (3/6) - зависает (4/6) - над головой (5/6) - прочь
  const introEase = timeline([[0, 0], [0.2, 1 / 6], [0.44, 3 / 6], [0.76, 4 / 6], [0.9, 5 / 6], [1, 1]]);
  function startIntro() {
    introT = 0;
    starMat.uniforms.uFade.value = 0;
    fly(
      [[moonPos.x - 4, moonPos.y - 6, moonPos.z + 24], [12, 20, -70], [4, 10, -28], [0.9, 6.2, -4], [0.4, 5.5, 1.6], [2.0, 4.2, 9.7], [3.4, 4.9, 17]],
      6.6,
      {
        ease: introEase,
        flap: 8,
        face: k => THREE.MathUtils.smoothstep(k, 0.38, 0.5) * (1 - THREE.MathUtils.smoothstep(k, 0.74, 0.84)) * 0.9,
        near: (p, k) => {
          nearCamera(p);
          // у камеры: медленные широкие взмахи, на броске - сильные и частые
          dog.speed = k < 0.44 ? 9 : k < 0.76 ? 5.5 : 12;
        },
        done: afterFlight,
      },
    );
  }
  // крылан пролетел: проступает эпиграф (строка за строкой, как в CSS: .9 с + i × .34 с, проявление 1,7 с), его дочитывают,
  // он тает, встаёт надпись vampn, затем открывается страница. Без эпиграфа - сразу надпись.
  const html = document.documentElement;
  function afterFlight() {
    if (revealed) {
      return;
    }
    const n = introEl ? Number(introEl.dataset.epi || 0) : 0;
    if (n > 0) {
      html.classList.add('vp-epi-on');
      later(0.9 + (n + 1) * 0.34 + 1.7 + 2.8, () => {
        html.classList.add('vp-epi-out', 'vp-title-on');
        later(2.6, reveal);
      });
    } else {
      html.classList.add('vp-title-on');
      later(2.2, reveal);
    }
  }
  // отложенные шаги по времени сцены (а не setTimeout): в режиме #vp-manual кадры идут по команде
  const timers = [];
  function later(sec, fn) {
    timers.push({at: time + sec, fn});
  }
  let revealed = !document.documentElement.classList.contains('vp-intro');
  function reveal() {
    if (revealed) {
      return;
    }
    revealed = true;
    introT = -1;
    starMat.uniforms.uFade.value = 1;
    html.classList.remove('vp-intro');
    html.classList.add('vp-reveal');
    clearTimeout(reveal.t);
    reveal.t = setTimeout(() => html.classList.remove('vp-reveal', 'vp-epi-on', 'vp-epi-out', 'vp-title-on'), 2600);
    countUp();
    hostDone();
    try {
      sessionStorage.setItem('vp-intro-seen', '1');
    } catch {
      // приватный режим браузера: вход покажется снова, это не страшно
    }
  }
  const skip = () => {
    if (!revealed) {
      flight = null;
      dog.group.visible = false;
      timers.length = 0;
      reveal();
    }
  };
  if (introEl) {
    introEl.addEventListener('click', skip);
    window.addEventListener('keydown', skip, {once: true});
  }
  // кнопка «ещё раз» на карточке входа: крылан снова летит от луны, эпиграф, надпись vampn, страница
  function replay() {
    if (!revealed || !introEl) {
      return;
    }
    clearTimeout(reveal.t);
    timers.length = 0;
    html.classList.remove('vp-reveal', 'vp-epi-on', 'vp-epi-out', 'vp-title-on');
    void introEl.offsetWidth;   // перезапуск CSS-анимаций строк и букв
    revealed = false;
    html.classList.add('vp-intro');
    window.addEventListener('keydown', skip, {once: true});
    startIntro();
  }
  document.addEventListener('click', e => {
    if (e.target instanceof Element && e.target.closest('[data-vp-replay]')) {
      e.preventDefault();
      e.stopPropagation();
      replay();
    }
  });
  if (!revealed && !reduced) {
    startIntro();
  } else {
    reveal();
    revealed = true;
    starMat.uniforms.uFade.value = 1;
  }

  // ---------- мышь ----------
  window.addEventListener('pointermove', e => {
    mouse.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    const v = new THREE.Vector3(mouse.x, mouse.y, 0.5).unproject(camera).sub(camera.position).normalize();
    mouseWorld.copy(camera.position).addScaledVector(v, 14);
  });
  window.addEventListener('pointerdown', () => {
    dust.uniforms.uBoost.value = 3;
  });

  // ---------- рендер ----------
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.85, 0.65, 0.62);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  function resize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setSize(window.innerWidth, window.innerHeight);
  }
  window.addEventListener('resize', resize);

  let last = performance.now();
  let time = 0;
  let nextPass = revealed ? 4 : 14;
  let running = true;
  document.addEventListener('visibilitychange', () => {
    running = !document.hidden;
    if (running && !MANUAL) {
      last = performance.now();
      requestAnimationFrame(frame);
    }
  });
  window.__vampnNight = {fly, swoop, ripple, comet, beam, setOnline, scene, camera, time: () => time, reveal, replay};

  function frame() {
    if (!running || MANUAL) {
      return;
    }
    const now = performance.now();
    step(Math.min(0.05, (now - last) / 1000));
    last = now;
    composer.render();
    requestAnimationFrame(frame);
  }
  function step(dt) {
    time += dt;
    for (let i = timers.length - 1; i >= 0; i--) {
      if (time >= timers[i].at) {
        const t = timers.splice(i, 1)[0];
        t.fn();
      }
    }
    sky.material.uniforms.uTime.value = time;
    starMat.uniforms.uTime.value = time;
    if (introT >= 0) {
      introT += dt;
      starMat.uniforms.uFade.value = Math.min(1, introT / 1.6);
    }
    winMat.uniforms.uTime.value = time;
    water.material.uniforms.uTime.value = time;
    mists.forEach(m => (m.uniforms.uTime.value = time));
    dust.uniforms.uTime.value = time;
    embers.uniforms.uTime.value = time;
    dust.uniforms.uBoost.value *= 0.96;
    swarm.u.uTime.value = time;
    swarm.update(time);
    towerStar.rotation.y = time * 0.4;
    roofLights.forEach((s, i) => (s.material.opacity = 0.35 + 0.65 * Math.max(0, Math.sin(time * (i === 0 ? 1.4 : 2.2) + s.userData.phase))));
    fireflies.forEach(s => {
      const d = s.userData;
      const a = d.a + time * d.sp;
      s.position.set(moonPos.x + Math.cos(a) * d.r, moonPos.y + d.h + Math.sin(time * 0.8 + d.a) * 2, moonPos.z + 18 + Math.sin(a) * d.r * 0.4);
    });

    // камера: дыхание, параллакс от мыши, тряска
    shake *= 0.9;
    camera.position.set(
      camHome.x + Math.sin(time * 0.11) * 0.8 + mouse.x * 0.9 + (Math.random() - 0.5) * shake * 0.25,
      camHome.y + Math.sin(time * 0.17) * 0.35 + mouse.y * 0.5 + (Math.random() - 0.5) * shake * 0.25,
      camHome.z,
    );
    camera.lookAt(camLook.x + mouse.x * 2, camLook.y + mouse.y * 1.2, camLook.z);
    camera.updateMatrixWorld();

    updateFlight(dt);
    if (dog.group.visible) {
      dog.setLight(moonDir, camera);
      dog.update(dt);
    }
    if (revealed && !flight) {
      nextPass -= dt;
      if (nextPass <= 0) {
        farPass();
        nextPass = 26 + Math.random() * 20;
      }
    }
    for (let i = effects.length - 1; i >= 0; i--) {
      const ef = effects[i];
      ef.t += dt;
      if (!ef.update(dt, Math.min(1, ef.t / ef.life))) {
        ef.dispose();
        effects.splice(i, 1);
      }
    }
  }
  if (MANUAL) {
    // проверка: advance(секунды) прокручивает сцену шагами по 1/30 с и рисует один кадр
    window.__vampnNight.dog = dog;
    window.__vampnNight.pose = (x, y, z, tx, ty, tz, phase) => {
      flight = null;
      nextPass = 1e9;
      dog.group.visible = true;
      dog.group.scale.setScalar(1);
      dog.group.position.set(x, y, z);
      dog.group.lookAt(tx, ty, tz);
      dog.phase = phase;
      dog.update(0);
      dog.setLight(moonDir, camera);
      composer.render();
    };
    window.__vampnNight.advance = sec => {
      for (let i = 0; i < Math.round(sec * 30); i++) {
        step(1 / 30);
      }
      composer.render();
      return time;
    };
  } else {
    requestAnimationFrame(frame);
  }

  // ---------- пульс: события журнала ----------
  if (CFG.pulse) {
    pulse(CFG.pulse);
  }

  function pulse(url) {
    const seen = {jobs: null, tests: null, votes: {}};
    const feed = [];
    const icon = {job: '⚙', vote: '✋', alert: '🩸', test: '📡', approve: '⚜', reject: '✕'};
    const push = (kind, text, at) => {
      feed.unshift({kind, text, at: at || new Date().toISOString()});
      feed.length = Math.min(feed.length, 40);
      renderFeed();
    };
    const renderFeed = () => {
      const box = document.getElementById('vp-pulse-feed');
      if (!box) {
        return;
      }
      box.innerHTML = feed
        .slice(0, 14)
        .map((e, i) => `<li class="vp-feed-${e.kind}${i === 0 ? ' vp-new' : ''}"><span class="vp-feed-i">${icon[e.kind] || '•'}</span><span class="vp-feed-t">${e.text}</span><time>${new Date(e.at).toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit', second: '2-digit'})}</time></li>`)
        .join('');
      const n = document.getElementById('vp-pulse-online');
      if (n && pulse.last) {
        n.textContent = pulse.last.online;
      }
    };
    const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]);
    const tick = async () => {
      try {
        const r = await fetch(url, {headers: {Accept: 'application/json'}, credentials: 'same-origin'});
        if (!r.ok) {
          return;
        }
        const d = await r.json();
        pulse.last = d;
        setOnline(d.online);
        const first = seen.jobs === null;
        // задания: золотая комета от города к луне, ошибка - алая
        for (const j of (d.jobs || []).slice().reverse()) {
          if (seen.jobs !== null && j.id > seen.jobs) {
            const from = j.cell ? cellSpot(j.cell) : beacons[0] || new THREE.Vector3(0, 20, -110);
            comet(from, moonPos, j.status === 'failed' || j.status === 'expired' ? 0xff3344 : 0xffc35a);
            push('job', `vampn ${esc(j.sub)}${j.cell ? ` · ячейка ${j.cell}` : ''} - ${esc(j.status_text)}`, j.created_at);
          } else if (first) {
            feed.push({kind: 'job', text: `vampn ${esc(j.sub)}${j.cell ? ` · ячейка ${j.cell}` : ''} - ${esc(j.status_text)}`, at: j.created_at});
          }
        }
        seen.jobs = Math.max(seen.jobs ?? 0, ...(d.jobs || []).map(j => j.id), 0);
        // тесты VPN
        for (const t of (d.tests || []).slice().reverse()) {
          if (seen.tests !== null && t.id > seen.tests) {
            ripple(cellSpot(t.cell || 1), 0x9fd4ff, 30, 2.2);
            push('test', `тест VPN: ${esc(t.target)} - ${esc(t.verdict_text)}`, t.created_at);
          }
        }
        seen.tests = Math.max(seen.tests ?? 0, ...(d.tests || []).map(t => t.id), 0);
        // голоса
        for (const v of d.votes || []) {
          const old = seen.votes[v.id];
          if (!first && (!old || v.presses > old.presses)) {
            const at = cellSpot(v.cell);
            ripple(at, 0xff2a3a, 34, 2.8);
            beam(at, 0xff2a3a);
            push('vote', `ячейка ${v.cell}: просят ${esc(v.title)} - ${v.voters} из ${v.active} (${v.percent}%)`, v.last_press_at);
          }
          if (!first && v.status === 'alerted' && (!old || old.status !== 'alerted')) {
            push('alert', `критическая масса: ячейка ${v.cell}, ${esc(v.title)}`);
            document.documentElement.classList.add('vp-heartbeat');
            setTimeout(() => document.documentElement.classList.remove('vp-heartbeat'), 6000);
            if (!flight) {
              swoop(cellSpot(v.cell));
            }
          }
          seen.votes[v.id] = v;
        }
        if (first) {
          feed.sort((a, b) => String(b.at).localeCompare(String(a.at)));
        }
        renderFeed();
      } catch {
        // сеть пропала: следующий опрос попробует снова
      }
    };
    tick();
    setInterval(tick, 4000);
  }
}

// ---------- цифры набегают ----------
function countUp() {
  const els = document.querySelectorAll('.fi-wi-stats-overview-stat-value, .vp-num');
  els.forEach(el => {
    const text = el.textContent.trim();
    const m = text.match(/^(\D*)(\d+(?:[.,]\d+)?)(.*)$/);
    if (!m || el.dataset.vpCounted) {
      return;
    }
    el.dataset.vpCounted = '1';
    const target = parseFloat(m[2].replace(',', '.'));
    const decimals = (m[2].split(/[.,]/)[1] || '').length;
    const t0 = performance.now();
    const step = now => {
      const k = Math.min(1, (now - t0) / 1400);
      const e = 1 - Math.pow(1 - k, 3);
      el.textContent = m[1] + (target * e).toFixed(decimals).replace('.', m[2].includes(',') ? ',' : '.') + m[3];
      if (k < 1) {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  });
}
if (!document.documentElement.classList.contains('vp-intro')) {
  window.addEventListener('load', countUp);
}
