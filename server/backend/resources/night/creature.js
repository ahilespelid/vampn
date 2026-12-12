// Летучая собака-вампир (крылан): тело и голова в меху (послойный «мех» из оболочек), перепончатые крылья
// с пальцами и прожилками, которые просвечивают красным против луны, светящиеся глаза и клыки.
// Всё строится кодом, без загружаемых моделей.
import * as THREE from 'three';

// ---------- шум для меха ----------
function furNoise(size = 256) {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = Math.pow(Math.random(), 0.7) * 255;
    data[i * 4] = v;
    data[i * 4 + 1] = Math.random() * 255;
    data[i * 4 + 2] = Math.random() * 255;
    data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

const FUR_VERT = /* glsl */ `
uniform float uLayer; uniform float uLen; uniform vec3 uDroop;
varying vec2 vUv; varying vec3 vN; varying vec3 vW; varying vec3 vLocal;
void main() {
  vUv = uv; vLocal = position;
  vec3 p = position + normal * uLen * uLayer + uDroop * uLayer * uLayer * uLen;
  vec4 w = modelMatrix * vec4(p, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FUR_FRAG = /* glsl */ `
uniform sampler2D uNoise; uniform float uLayer; uniform vec2 uDensity;
uniform vec3 uRoot; uniform vec3 uMantle; uniform float uMantleFrom; uniform float uMantleTo;
uniform vec3 uMoonDir; uniform vec3 uMoonCol; uniform vec3 uFill; uniform vec3 uRim;
varying vec2 vUv; varying vec3 vN; varying vec3 vW; varying vec3 vLocal;
void main() {
  vec4 nz = texture2D(uNoise, vUv * uDensity);
  if (uLayer > 0.0 && nz.r < 0.08 + uLayer * 0.9) discard;
  float m = smoothstep(uMantleFrom, uMantleTo, vLocal.z);
  vec3 base = mix(uRoot, uMantle, m) * (0.8 + 0.4 * nz.g);
  vec3 col = base * mix(0.28, 1.0, uLayer);
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vW);
  float diff = max(dot(N, uMoonDir), 0.0);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  float behind = 0.35 + 0.65 * clamp(dot(-V, uMoonDir) * 0.5 + 0.5, 0.0, 1.0);
  vec3 lit = col * (uFill + uMoonCol * diff) + uRim * rim * behind * (0.2 + 0.8 * uLayer);
  gl_FragColor = vec4(lit, 1.0);
}`;

function furMaterial(noise, opts, layer) {
  return new THREE.ShaderMaterial({
    vertexShader: FUR_VERT,
    fragmentShader: FUR_FRAG,
    uniforms: {
      uNoise: {value: noise},
      uLayer: {value: layer},
      uLen: {value: opts.len},
      uDroop: {value: new THREE.Vector3(0, -0.4, -0.6)},
      uDensity: {value: opts.density},
      uRoot: {value: new THREE.Color(opts.root)},
      uMantle: {value: new THREE.Color(opts.mantle)},
      uMantleFrom: {value: opts.mantleFrom},
      uMantleTo: {value: opts.mantleTo},
      uMoonDir: {value: new THREE.Vector3(0.4, 0.5, -0.7).normalize()},
      uMoonCol: {value: new THREE.Color(0xc8d0ff).multiplyScalar(1.3)},
      uFill: {value: new THREE.Color(0x3a1c14).multiplyScalar(0.8)},
      uRim: {value: new THREE.Color(0xc8a890).multiplyScalar(0.22)},
    },
  });
}

/** Меховой объект: несколько оболочек одной геометрии. */
function furry(geometry, noise, opts, shells) {
  const g = new THREE.Group();
  const mats = [];
  for (let i = 0; i < shells; i++) {
    const layer = i / (shells - 1);
    const mat = furMaterial(noise, opts, layer);
    mats.push(mat);
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.renderOrder = i;
    g.add(mesh);
  }
  g.userData.mats = mats;
  return g;
}

// ---------- прожилки перепонки ----------
function veinTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const x = c.getContext('2d');
  const grd = x.createRadialGradient(0, 256, 20, 256, 256, 480);
  grd.addColorStop(0, '#2a1612');
  grd.addColorStop(1, '#3c2418');
  x.fillStyle = grd;
  x.fillRect(0, 0, 512, 512);
  const branch = (px, py, ang, len, w, depth) => {
    if (depth > 6 || len < 6) {
      return;
    }
    const nx = px + Math.cos(ang) * len;
    const ny = py + Math.sin(ang) * len;
    x.strokeStyle = `rgba(14,4,4,${0.75 - depth * 0.08})`;
    x.lineWidth = w;
    x.beginPath();
    x.moveTo(px, py);
    x.quadraticCurveTo((px + nx) / 2 + (Math.random() - 0.5) * len * 0.4, (py + ny) / 2 + (Math.random() - 0.5) * len * 0.4, nx, ny);
    x.stroke();
    const n = 2 + (Math.random() < 0.4 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      branch(nx, ny, ang + (Math.random() - 0.5) * 1.2, len * (0.55 + Math.random() * 0.25), w * 0.62, depth + 1);
    }
  };
  for (let i = 0; i < 9; i++) {
    branch(0, 40 + i * 52, (Math.random() - 0.5) * 0.5, 120 + Math.random() * 60, 3.2, 0);
  }
  // мелкая «кожа»
  const img = x.getImageData(0, 0, 512, 512);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 14;
    img.data[i] += n;
    img.data[i + 1] += n * 0.4;
    img.data[i + 2] += n * 0.4;
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function membraneMaterial(map) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map,
    roughness: 0.48,
    metalness: 0.0,
    side: THREE.DoubleSide,
    emissive: new THREE.Color(0x000000),
  });
  mat.userData.uniforms = {
    uLightView: {value: new THREE.Vector3(0, 0, -1)},
    uTrans: {value: new THREE.Color().setRGB(0.75, 0.06, 0.018).multiplyScalar(1.0)},
    uSheen: {value: new THREE.Color().setRGB(0.5, 0.42, 0.6)},
  };
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, mat.userData.uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uLightView; uniform vec3 uTrans; uniform vec3 uSheen;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          vec3 camToSurf = -normalize(vViewPosition);
          float back = pow(clamp(dot(camToSurf, uLightView), 0.0, 1.0), 60.0);
          float skin = smoothstep(0.012, 0.04, length(diffuseColor.rgb));
          totalEmissiveRadiance += uTrans * (0.012 + back) * skin * skin;
          float graze = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0);
          totalEmissiveRadiance += uSheen * graze * 0.06;
        }`,
      );
  };
  return mat;
}

// ---------- крыло ----------
const UP = new THREE.Vector3(0, 1, 0);

/** Поверхность-сетка между двумя ломаными (по n точек), с провисом свободного края и выгибом. */
class Panel {
  constructor(mat, nu = 10, nv = 7) {
    this.nu = nu;
    this.nv = nv;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(nu * nv * 3);
    const uv = new Float32Array(nu * nv * 2);
    const idx = [];
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        uv[(i * nv + j) * 2] = i / (nu - 1);
        uv[(i * nv + j) * 2 + 1] = j / (nv - 1);
        if (i < nu - 1 && j < nv - 1) {
          const a = i * nv + j;
          const b = (i + 1) * nv + j;
          idx.push(a, b, a + 1, b, b + 1, a + 1);
        }
      }
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    this.geo = g;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
  }

  /** a(u), b(u): точки ломаных; sagEdge - провис края при u≈1 к началу; bulge - выгиб по нормали. */
  update(a, b, sagEdge, bulge, normal) {
    const p = this.geo.attributes.position.array;
    const tmp = new THREE.Vector3();
    const pa = new THREE.Vector3();
    const pb = new THREE.Vector3();
    for (let i = 0; i < this.nu; i++) {
      const u = i / (this.nu - 1);
      a(u, pa);
      b(u, pb);
      for (let j = 0; j < this.nv; j++) {
        const v = j / (this.nv - 1);
        tmp.lerpVectors(pa, pb, v);
        const s = Math.sin(Math.PI * v);
        if (sagEdge) {
          // свободный край между концами пальцев вогнут к запястью
          tmp.lerp(sagEdge.origin, sagEdge.amount * s * Math.pow(u, 3));
        }
        tmp.addScaledVector(normal, bulge * s * Math.sin(Math.PI * u));
        p[(i * this.nv + j) * 3] = tmp.x;
        p[(i * this.nv + j) * 3 + 1] = tmp.y;
        p[(i * this.nv + j) * 3 + 2] = tmp.z;
      }
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.computeVertexNormals();
  }
}

function polyline(points) {
  // равномерно по длине: f(u, out)
  const lens = [0];
  for (let i = 1; i < points.length; i++) {
    lens.push(lens[i - 1] + points[i].distanceTo(points[i - 1]));
  }
  const total = lens[lens.length - 1] || 1;
  return (u, out) => {
    const d = u * total;
    let i = 1;
    while (i < lens.length - 1 && lens[i] < d) {
      i++;
    }
    const seg = lens[i] - lens[i - 1] || 1;
    return out.lerpVectors(points[i - 1], points[i], (d - lens[i - 1]) / seg);
  };
}

class Wing {
  constructor(side, membrane, boneMat) {
    this.side = side; // 1 правое, -1 левое
    this.group = new THREE.Group();
    this.panels = [new Panel(membrane, 9, 6), new Panel(membrane, 12, 9), new Panel(membrane, 11, 7), new Panel(membrane, 11, 7), new Panel(membrane, 10, 6)];
    this.panels.forEach(p => this.group.add(p.mesh));
    this.bones = [];
    const geo = new THREE.CylinderGeometry(1, 0.8, 1, 7, 1);
    geo.translate(0, 0.5, 0);
    for (let i = 0; i < 7; i++) {
      const b = new THREE.Mesh(geo, boneMat);
      this.bones.push(b);
      this.group.add(b);
    }
    const clawGeo = new THREE.ConeGeometry(0.018, 0.09, 6);
    this.claw = new THREE.Mesh(clawGeo, boneMat);
    this.group.add(this.claw);
    this.pts = {};
  }

  placeBone(mesh, a, b, r) {
    const d = new THREE.Vector3().subVectors(b, a);
    const len = d.length();
    mesh.position.copy(a);
    mesh.scale.set(r, len, r);
    mesh.quaternion.setFromUnitVectors(UP, d.normalize());
  }

  /** phase - фаза взмаха (рад), power - размах 0..1 */
  update(phase, power) {
    const s = this.side;
    const flap = Math.sin(phase) * 0.95 * power + 0.12; // вверх - плюс
    const down = (Math.cos(phase) + 1) / 2; // 1 - перед ударом вниз
    const stroke = -Math.cos(phase); // >0 - удар вниз
    const spread = 0.78 + 0.22 * (1 - (Math.sin(phase) + 1) / 2);
    const rotZ = (v, ang) => {
      const c = Math.cos(ang);
      const sn = Math.sin(ang);
      return new THREE.Vector3(v.x * c - v.y * sn, v.x * sn + v.y * c, v.z);
    };
    const S = new THREE.Vector3(0, 0, 0);
    const d1 = rotZ(new THREE.Vector3(1, 0, 0.18).normalize(), flap);
    const E = S.clone().addScaledVector(d1, 0.48);
    const fold = 0.35 + 0.25 * (1 - down);
    const d2 = rotZ(new THREE.Vector3(Math.cos(fold), 0, Math.sin(fold)).normalize(), flap * 1.15);
    const W = E.clone().addScaledVector(d2, 0.78);
    const tip = (ang, len, lag) => {
      const a = ang * spread;
      const dir = rotZ(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).normalize(), flap * 1.35 - lag * stroke * power);
      return W.clone().addScaledVector(dir, len);
    };
    const T2 = tip(0.32, 0.55, 0.05);
    const T3 = tip(-0.1, 1.08, 0.18);
    const T4 = tip(-0.62, 0.92, 0.22);
    const T5 = tip(-1.2, 0.74, 0.16);
    const A = new THREE.Vector3(0.05, -0.12 - 0.04 * flap, -0.78); // лодыжка
    const B = new THREE.Vector3(-0.02, -0.03, -0.35); // бок тела
    this.pts = {S, E, W, T2, T3, T4, T5, A};
    const bulge = 0.05 + 0.07 * stroke * power;
    const nrm = new THREE.Vector3(0, 1, 0);
    // пропатагий: от плеча к запястью перед рукой
    const front = W.clone().lerp(S, 0.5).add(new THREE.Vector3(0, 0.02, 0.16));
    this.panels[0].update(polyline([S, E, W]), polyline([S, front, W]), null, 0.0, nrm);
    // плагиопатагий: рука - тело и нога - пятый палец
    this.panels[1].update(polyline([S, E, W]), polyline([B, A, T5]), {origin: W, amount: 0}, bulge * 1.4, nrm);
    // дактилопатагий между пальцами: край вогнут к запястью
    const edge = amount => ({origin: W, amount});
    this.panels[2].update(polyline([W, T5]), polyline([W, T4]), edge(0.16), bulge, nrm);
    this.panels[3].update(polyline([W, T4]), polyline([W, T3]), edge(0.14), bulge, nrm);
    this.panels[4].update(polyline([W, T3]), polyline([W, T2]), edge(0.1), bulge * 0.6, nrm);
    const bones = [[S, E, 0.028], [E, W, 0.022], [W, T2, 0.012], [W, T3, 0.012], [W, T4, 0.011], [W, T5, 0.011], [B, A, 0.014]];
    bones.forEach(([a, b, r], i) => this.placeBone(this.bones[i], a, b, r));
    this.claw.position.copy(W).add(new THREE.Vector3(0, 0.03, 0.06));
    this.claw.rotation.set(Math.PI / 2.4, 0, 0);
    this.group.scale.x = s;
  }
}

/** Крылан-вампир: group - корень (вперёд +z), update(dt) машет крыльями. */
export class VampireDog {
  constructor({shells = 18} = {}) {
    this.group = new THREE.Group();
    this.body = new THREE.Group();
    this.group.add(this.body);
    const noise = furNoise();
    const fur = {len: 0.04, density: new THREE.Vector2(110, 70), root: 0x1e120e, mantle: 0xa8622a, mantleFrom: 0.05, mantleTo: 0.45};

    // туловище: веретено, к хвосту уже
    const bodyGeo = new THREE.SphereGeometry(1, 48, 32);
    bodyGeo.rotateX(Math.PI / 2);
    bodyGeo.scale(0.24, 0.21, 0.56);
    {
      const p = bodyGeo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const z = p.getZ(i);
        const k = z < 0 ? 1 - 0.35 * Math.pow(-z / 0.56, 1.5) : 1;
        p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, z);
      }
      bodyGeo.computeVertexNormals();
    }
    const torso = furry(bodyGeo, noise, fur, shells);
    this.body.add(torso);

    // голова как у лисы: череп переходит в узкую морду
    const headFur = {...fur, len: 0.022, density: new THREE.Vector2(90, 60), mantleFrom: -0.12, mantleTo: 0.1, root: 0x3a2214, mantle: 0x241208};
    const headGeo = new THREE.SphereGeometry(1, 48, 32);
    headGeo.rotateX(Math.PI / 2);
    {
      const p = headGeo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        let x = p.getX(i) * 0.135;
        let y = p.getY(i) * 0.12;
        let z = p.getZ(i);
        if (z > 0) {
          const t = Math.pow(z, 1.3);
          x *= 1 - 0.62 * t;
          y *= 1 - 0.55 * t;
          y -= 0.03 * t;
          z = z * 0.26;
        } else {
          z = z * 0.13;
        }
        p.setXYZ(i, x, y, z);
      }
      headGeo.computeVertexNormals();
    }
    const head = furry(headGeo, noise, headFur, Math.max(8, shells - 6));
    head.position.set(0, 0.07, 0.62);
    head.rotation.x = 0.12;
    this.body.add(head);
    this.head = head;
    const snout = new THREE.Group();
    const leather = new THREE.MeshStandardMaterial({color: 0x1a0a0c, roughness: 0.55, metalness: 0.05, emissive: 0x2a0306, emissiveIntensity: 0.6});
    // уши: заострённые раковины, открытые вперёд
    const earGeo = new THREE.ConeGeometry(0.042, 0.13, 16, 1, true, -Math.PI * 0.55, Math.PI * 1.1);
    earGeo.translate(0, 0.065, 0);
    for (const s of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, leather);
      ear.position.set(0.075 * s, 0.1, -0.02);
      ear.rotation.set(-0.35, 0, -0.4 * s);
      head.add(ear);
    }
    // большие глаза крылана, у вампира - с алым светом
    const eyeMat = new THREE.MeshStandardMaterial({color: 0x220000, emissive: 0xff1a24, emissiveIntensity: 5, roughness: 0.1});
    this.eyes = [];
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.028, 16, 12), eyeMat);
      eye.position.set(0.094 * s, 0.056, 0.075);
      eye.scale.set(1, 0.85, 0.7);
      eye.renderOrder = 50;
      head.add(eye);
      this.eyes.push(eye);
    }
    this.eyeMat = eyeMat;
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.02, 14, 10), new THREE.MeshStandardMaterial({color: 0x050203, roughness: 0.15, metalness: 0.2}));
    nose.position.set(0, -0.005, 0.27);
    nose.scale.set(1.3, 0.8, 1);
    head.add(nose);
    const fangMat = new THREE.MeshStandardMaterial({color: 0xfff3e0, emissive: 0x2a1810, roughness: 0.3});
    for (const s of [-1, 1]) {
      const fang = new THREE.Mesh(new THREE.ConeGeometry(0.007, 0.045, 8), fangMat);
      fang.position.set(0.02 * s, -0.06, 0.2);
      fang.rotation.x = Math.PI + 0.15;
      head.add(fang);
    }
    // ноги с когтями
    for (const s of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.012, 0.32, 6), leather);
      leg.position.set(0.11 * s, -0.12, -0.7);
      leg.rotation.set(1.2, 0, 0.2 * s);
      this.body.add(leg);
      for (let k = -1; k <= 1; k++) {
        const c = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.05, 5), fangMat);
        c.position.set(0.11 * s + k * 0.015, -0.2, -0.86);
        c.rotation.x = -2.2;
        this.body.add(c);
      }
    }

    const veins = veinTexture();
    this.membrane = membraneMaterial(veins);
    const boneMat = new THREE.MeshStandardMaterial({color: 0x0c0606, roughness: 0.7});
    this.wings = [new Wing(1, this.membrane, boneMat), new Wing(-1, this.membrane, boneMat)];
    this.wings[0].group.position.set(0.17, 0.08, 0.3);
    this.wings[1].group.position.set(-0.17, 0.08, 0.3);
    this.body.add(this.wings[0].group, this.wings[1].group);

    this.furGroups = [torso, head];
    this.phase = 0;
    this.speed = 9; // взмахов, рад/с
    this.power = 1;
    this.update(0, null);
  }

  /** Направление на луну в мире и камера: для подсветки меха и просвета перепонок. */
  setLight(moonDirWorld, camera) {
    for (const g of this.furGroups) {
      for (const m of g.userData.mats) {
        m.uniforms.uMoonDir.value.copy(moonDirWorld);
      }
    }
    if (camera) {
      this.membrane.userData.uniforms.uLightView.value.copy(moonDirWorld).transformDirection(camera.matrixWorldInverse);
    }
  }

  update(dt) {
    this.phase += dt * this.speed;
    for (const w of this.wings) {
      w.update(this.phase, this.power);
    }
    // тело чуть поднимается на ударе вниз
    this.body.position.y = -Math.sin(this.phase) * 0.05 * this.power;
    this.body.rotation.x = Math.cos(this.phase) * 0.04 * this.power;
    const glow = 4.5 + Math.sin(this.phase * 0.25) * 1.2;
    this.eyeMat.emissiveIntensity = glow;
  }
}
