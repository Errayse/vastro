import * as THREE from "three";
import { TAU, type V3 } from "../core/util";
import { ELEMENT_COLOR, type Element } from "../data/weapons";
import type { World } from "../world/world";
import { shared } from "./materials";

const MAX = 2600;
const BEAMS = 220;

export interface ParticleOpts {
  n: number;
  color: number;
  color2?: number;
  speed: number;
  up?: number;
  spread?: number;
  size: number;
  grow?: number;
  life: number;
  gravity?: number;
  drag?: number;
  /** 1 = additive light, 0 = opaque smoke. */
  add?: number;
  /** Stretch along velocity. */
  streak?: number;
  dir?: V3;
}

/** GPU-billboard particles with a CPU ring buffer, plus beams, shells, telegraphs and flash lights. */
export class Fx {
  readonly group = new THREE.Group();
  private readonly pos = new Float32Array(MAX * 3);
  private readonly vel = new Float32Array(MAX * 3);
  private readonly col = new Float32Array(MAX * 4);
  private readonly dat = new Float32Array(MAX * 4);
  private readonly life = new Float32Array(MAX);
  private readonly max = new Float32Array(MAX);
  private readonly grav = new Float32Array(MAX);
  private readonly drag = new Float32Array(MAX);
  private readonly size = new Float32Array(MAX);
  private readonly grow = new Float32Array(MAX);
  private head = 0;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly bA = new Float32Array(BEAMS * 3);
  private readonly bB = new Float32Array(BEAMS * 3);
  private readonly bC = new Float32Array(BEAMS * 4);
  private readonly bL = new Float32Array(BEAMS);
  private readonly bM = new Float32Array(BEAMS);
  private readonly bW = new Float32Array(BEAMS);
  private bHead = 0;
  private readonly bGeo: THREE.InstancedBufferGeometry;
  private readonly bMat: THREE.ShaderMaterial;
  private readonly shells: { mesh: THREE.Mesh; t: number; dur: number; r0: number; r1: number; hold: boolean }[] = [];
  private readonly teles: { mesh: THREE.Mesh; t: number; delay: number }[] = [];
  private readonly rings: { mesh: THREE.Mesh; p: V3; r: number; speed: number; max: number }[] = [];
  private readonly lights: { l: THREE.PointLight; t: number; dur: number; i: number }[] = [];
  private readonly shellGeo = new THREE.IcosahedronGeometry(1, 4);
  private readonly ringGeo = new THREE.CylinderGeometry(1, 1, 1, 72, 1, true);
  private readonly c = new THREE.Color();
  private readonly c2 = new THREE.Color();
  world: World | null = null;
  density = 1;

  constructor(scene: THREE.Scene) {
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = quad.index;
    this.geo.setAttribute("position", quad.getAttribute("position"));
    this.geo.setAttribute("uv", quad.getAttribute("uv"));
    const dyn = (a: Float32Array, n: number) => new THREE.InstancedBufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute("iPos", dyn(this.pos, 3));
    this.geo.setAttribute("iVel", dyn(this.vel, 3));
    this.geo.setAttribute("iCol", dyn(this.col, 4));
    this.geo.setAttribute("iDat", dyn(this.dat, 4));
    this.geo.instanceCount = MAX;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, premultipliedAlpha: true, blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `
        attribute vec3 iPos, iVel; attribute vec4 iCol, iDat; varying vec2 vU; varying vec4 vC; varying float vAdd;
        void main(){
          vU = uv * 2.0 - 1.0; vC = iCol; vAdd = iDat.y;
          float s = iDat.x;
          if (s <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          vec4 mv = viewMatrix * vec4(iPos, 1.0);
          vec3 v = mat3(viewMatrix) * iVel;
          vec2 d = length(v.xy) > 0.01 ? normalize(v.xy) : vec2(0.0, 1.0);
          float st = iDat.z * min(length(v) * 0.05, 7.0);
          float a = iDat.w;
          vec2 q = iDat.z > 0.0 ? position.x * vec2(-d.y, d.x) * s * 0.55 + position.y * d * s * (1.0 + st)
                                : vec2(position.x * cos(a) - position.y * sin(a), position.x * sin(a) + position.y * cos(a)) * s;
          // Big puffs thin out when they would cover the whole view.
          vC.a *= s > 0.5 ? mix(0.08, 1.0, smoothstep(s * 0.6, s * 2.6, -mv.z)) : 1.0;
          mv.xy += q;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec2 vU; varying vec4 vC; varying float vAdd;
        void main(){
          float r = length(vU);
          float core = pow(max(1.0 - r, 0.0), 1.6);
          float soft = smoothstep(1.0, 0.25, r);
          float a = mix(soft * 0.8, core, vAdd) * vC.a;
          vec3 c = vC.rgb + vAdd * pow(core, 3.0) * 0.6;
          gl_FragColor = vec4(c * a * mix(1.0, 2.0, vAdd), a * (1.0 - vAdd));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const mesh = new THREE.Mesh(this.geo, this.mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 20;

    this.bGeo = new THREE.InstancedBufferGeometry();
    this.bGeo.index = quad.index;
    this.bGeo.setAttribute("position", quad.getAttribute("position"));
    this.bGeo.setAttribute("uv", quad.getAttribute("uv"));
    this.bGeo.setAttribute("iA", dyn(this.bA, 3));
    this.bGeo.setAttribute("iB", dyn(this.bB, 3));
    this.bGeo.setAttribute("iC", dyn(this.bC, 4));
    this.bGeo.instanceCount = BEAMS;
    this.bMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: `
        attribute vec3 iA, iB; attribute vec4 iC; varying vec2 vU; varying vec3 vC;
        void main(){ vU = uv; vC = iC.rgb;
          if (iC.a <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          vec3 a = (viewMatrix * vec4(iA, 1.0)).xyz, b = (viewMatrix * vec4(iB, 1.0)).xyz;
          vec3 m = mix(a, b, uv.y);
          vec3 side = normalize(cross(b - a, m));
          float w = max(iC.a, -m.z * 0.0016);
          m += side * position.x * w;
          gl_Position = projectionMatrix * vec4(m, 1.0); }`,
      fragmentShader: `varying vec2 vU; varying vec3 vC;
        void main(){ float x = abs(vU.x - 0.5) * 2.0; float a = pow(1.0 - x, 2.0); float core = pow(1.0 - x, 7.0);
          gl_FragColor = vec4((vC * a + core * 0.8) * 1.7, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const beams = new THREE.Mesh(this.bGeo, this.bMat);
    beams.frustumCulled = false;
    beams.renderOrder = 21;
    this.group.add(mesh, beams);

    for (let i = 0; i < 6; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 24, 1.6);
      this.lights.push({ l, t: 1, dur: 1, i: 0 });
      this.group.add(l);
    }
    scene.add(this.group);
  }

  burst(p: V3, o: ParticleOpts) {
    const n = Math.max(1, Math.round(o.n * this.density));
    this.c.set(o.color);
    this.c2.set(o.color2 ?? o.color);
    for (let i = 0; i < n; i++) {
      const k = this.head;
      this.head = (this.head + 1) % MAX;
      const a = Math.random() * TAU;
      const y = Math.random() * 2 - 1;
      const r = Math.sqrt(1 - y * y);
      const s = o.speed * (0.35 + Math.random() * 0.65);
      const j = o.spread ?? 0;
      const d = o.dir;
      this.pos[k * 3] = p.x + (Math.random() - 0.5) * j;
      this.pos[k * 3 + 1] = p.y + (Math.random() - 0.5) * j;
      this.pos[k * 3 + 2] = p.z + (Math.random() - 0.5) * j;
      this.vel[k * 3] = Math.cos(a) * r * s + (d ? d.x : 0);
      this.vel[k * 3 + 1] = y * s + (o.up ?? 0) + (d ? d.y : 0);
      this.vel[k * 3 + 2] = Math.sin(a) * r * s + (d ? d.z : 0);
      const m = Math.random();
      this.col[k * 4] = this.c.r + (this.c2.r - this.c.r) * m;
      this.col[k * 4 + 1] = this.c.g + (this.c2.g - this.c.g) * m;
      this.col[k * 4 + 2] = this.c.b + (this.c2.b - this.c.b) * m;
      this.col[k * 4 + 3] = 1;
      this.max[k] = this.life[k] = o.life * (0.55 + Math.random() * 0.45);
      this.size[k] = o.size * (0.6 + Math.random() * 0.6);
      this.grow[k] = o.grow ?? 0;
      this.grav[k] = o.gravity ?? 0;
      this.drag[k] = o.drag ?? 2;
      this.dat[k * 4 + 1] = o.add ?? 1;
      this.dat[k * 4 + 2] = o.streak ?? 0;
      this.dat[k * 4 + 3] = Math.random() * TAU;
    }
  }

  beam(a: V3, b: V3, color: number, width: number, life: number) {
    const k = this.bHead;
    this.bHead = (this.bHead + 1) % BEAMS;
    this.c.set(color);
    this.bA.set([a.x, a.y, a.z], k * 3);
    this.bB.set([b.x, b.y, b.z], k * 3);
    this.bC.set([this.c.r, this.c.g, this.c.b, width], k * 4);
    this.bW[k] = width;
    this.bL[k] = this.bM[k] = life;
  }

  lightning(a: V3, b: V3, color: number, width = 0.12, life = 0.16) {
    const l = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    const n = Math.max(3, Math.min(9, Math.round(l / 1.6)));
    let prev = a;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const j = i === n ? 0 : Math.min(0.9, l * 0.07);
      const q = {
        x: a.x + (b.x - a.x) * t + (Math.random() - 0.5) * 2 * j,
        y: a.y + (b.y - a.y) * t + (Math.random() - 0.5) * 2 * j,
        z: a.z + (b.z - a.z) * t + (Math.random() - 0.5) * 2 * j,
      };
      this.beam(prev, q, color, width * (1.1 - t * 0.4), life);
      prev = q;
    }
  }

  light(p: V3, color: number, intensity: number, dur: number) {
    const s = this.lights.reduce((a, b) => (a.t / a.dur > b.t / b.dur ? a : b));
    s.l.position.set(p.x, p.y, p.z);
    s.l.color.set(color);
    s.i = intensity;
    s.t = 0;
    s.dur = dur;
  }

  shell(p: V3, r0: number, r1: number, dur: number, color: number, hold = false) {
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uC: { value: new THREE.Color(color) }, uA: { value: 1 }, uTime: shared.uTime },
      vertexShader: `varying float vF; varying float vN; varying vec3 vP; void main(){ vP = position; vec4 mv = modelViewMatrix * vec4(position,1.0);
        vN = mix(0.35, 1.0, smoothstep(0.7, 1.5, length(modelViewMatrix[3].xyz) / length(modelMatrix[0].xyz)));
        vF = 1.0 - abs(dot(normalize(normalMatrix * normal), normalize(mv.xyz))); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vF; varying float vN; varying vec3 vP; uniform vec3 uC; uniform float uA, uTime;
        void main(){ float hex = 0.6 + 0.4 * sin(vP.y * 26.0 - uTime * 3.0) * sin(vP.x * 18.0 + vP.z * 18.0);
          float a = (pow(vF, 2.4) * 1.3 + 0.05 * hex) * uA * vN; gl_FragColor = vec4(uC * a * 1.5, a); }`,
    });
    const mesh = new THREE.Mesh(this.shellGeo, m);
    mesh.position.set(p.x, p.y, p.z);
    mesh.scale.setScalar(r0);
    this.group.add(mesh);
    this.shells.push({ mesh, t: 0, dur, r0, r1, hold });
  }

  /** Danger circle that hugs the ground and fills until the hit lands. */
  telegraph(p: V3, r: number, delay: number, color: number) {
    const g = new THREE.CircleGeometry(r, 40, 0, TAU);
    const rings = new THREE.RingGeometry(0.01, r, 32, 6);
    g.dispose();
    rings.rotateX(-Math.PI / 2);
    const a = rings.getAttribute("position");
    for (let i = 0; i < a.count; i++) {
      const x = p.x + a.getX(i);
      const z = p.z + a.getZ(i);
      const y = this.world ? this.world.height(x, z) : p.y;
      a.setXYZ(i, x, (Math.abs(y - p.y) < 4 ? y : p.y) + 0.12, z);
    }
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      side: THREE.DoubleSide,
      uniforms: { uC: { value: new THREE.Color(color) }, uP: { value: new THREE.Vector3(p.x, r, p.z) }, uK: { value: 0 } },
      vertexShader: "varying vec3 vW; void main(){ vW = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: `varying vec3 vW; uniform vec3 uC, uP; uniform float uK;
        void main(){ float r = length(vW.xz - uP.xz) / uP.y;
          float edge = smoothstep(0.88, 0.97, r); float fill = smoothstep(uK, uK - 0.06, r) * 0.42; float line = smoothstep(0.05, 0.0, abs(r - uK));
          float a = edge + fill + line * 0.8 + 0.1; gl_FragColor = vec4(uC * a * 1.2, a); }`,
    });
    const mesh = new THREE.Mesh(rings, m);
    mesh.renderOrder = 5;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.teles.push({ mesh, t: 0, delay: Math.max(delay, 0.05) });
  }

  ring(p: V3, speed: number, max: number, color: number) {
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uC: { value: new THREE.Color(color) }, uA: { value: 1 }, uTime: shared.uTime },
      vertexShader: "varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: `varying vec2 vU; uniform vec3 uC; uniform float uA, uTime;
        void main(){ float y = vU.y; float f = 0.6 + 0.4 * sin(vU.x * 180.0 + uTime * 12.0) * sin(vU.x * 67.0 - uTime * 8.0);
          float a = (pow(1.0 - y, 1.5) * f + smoothstep(0.12, 0.0, y) * 1.4) * uA; gl_FragColor = vec4(uC * a * 1.7, a); }`,
    });
    const mesh = new THREE.Mesh(this.ringGeo, m);
    mesh.frustumCulled = false;
    mesh.position.set(p.x, p.y + 0.5, p.z);
    this.group.add(mesh);
    this.rings.push({ mesh, p, r: 0.5, speed, max });
  }

  // ------------------------------------------------------------ recipes

  explosion(p: V3, r: number, color: number, color2 = 0xffffff) {
    const k = r / 5;
    this.shell(p, r * 0.25, r * 1.02, 0.34, color);
    this.light(p, color, 90 * k + 40, 0.4);
    this.burst(p, { n: 26 * k + 12, color: color2, color2: color, speed: 17 * k + 7, size: 0.4, life: 0.5, streak: 1, drag: 3.5, gravity: 9 });
    this.burst(p, { n: 12 * k + 6, color, speed: 5 * k + 3, size: 1.9 * k + 0.6, grow: 3.2, life: 0.42, drag: 4, spread: r * 0.35 });
    this.burst(p, { n: 9 * k + 4, color: 0x2a2f55, color2: 0x4a4478, speed: 4.5 * k + 2, up: 2, size: 1.7 * k + 0.5, grow: 2.6, life: 1.1, drag: 3, add: 0.05, spread: r * 0.4 });
  }

  death(p: V3, color: number, scale: number) {
    this.burst(p, { n: 12 * scale, color: 0xfff4e0, color2: color, speed: 9, size: 0.24, life: 0.55, streak: 1, gravity: 16, drag: 1.6 });
    this.burst(p, { n: 9 * scale, color, speed: 4, up: 2, size: 0.7 * Math.sqrt(scale), grow: 1.5, life: 0.5, drag: 3, spread: scale * 0.5 });
    this.burst(p, { n: 9 * scale, color: 0x2b1f55, color2: 0x503a80, speed: 3.4, up: 1.6, size: 0.9 * Math.sqrt(scale), grow: 1.6, life: 0.85, drag: 3, add: 0, spread: scale * 0.7 });
    this.light(p, color, 26 * scale, 0.25);
  }

  impact(p: V3, n: V3, color: number, enemy: boolean) {
    this.burst(p, { n: enemy ? 5 : 4, color: 0xfff0d0, color2: color, speed: 5, size: 0.17, life: 0.26, streak: 1, gravity: 12, dir: { x: n.x * 4, y: n.y * 4, z: n.z * 4 } });
    if (!enemy) this.burst(p, { n: 2, color: 0x8a90a8, speed: 1, up: 0.8, size: 0.35, grow: 1.2, life: 0.5, add: 0.1 });
  }

  element(p: V3, el: Element, r: number) {
    this.explosion(p, r, ELEMENT_COLOR[el], el === "void" ? 0xffd0ff : 0xfff2c8);
  }

  update(dt: number) {
    for (let k = 0; k < MAX; k++) {
      if (this.life[k] <= 0) continue;
      const l = (this.life[k] -= dt);
      if (l <= 0) {
        this.dat[k * 4] = 0;
        continue;
      }
      const f = l / this.max[k];
      const d = Math.exp(-this.drag[k] * dt);
      const i = k * 3;
      this.vel[i] *= d;
      this.vel[i + 1] = this.vel[i + 1] * d - this.grav[k] * dt;
      this.vel[i + 2] *= d;
      this.pos[i] += this.vel[i] * dt;
      this.pos[i + 1] += this.vel[i + 1] * dt;
      this.pos[i + 2] += this.vel[i + 2] * dt;
      this.size[k] += this.grow[k] * dt;
      this.col[k * 4 + 3] = Math.min(1, f * 1.8);
      this.dat[k * 4] = this.size[k] * (this.grow[k] > 0 ? 1 : 0.35 + 0.65 * f);
    }
    for (const n of ["iPos", "iVel", "iCol", "iDat"]) this.geo.getAttribute(n).needsUpdate = true;
    for (let k = 0; k < BEAMS; k++) {
      if (this.bL[k] <= 0) continue;
      this.bL[k] -= dt;
      this.bC[k * 4 + 3] = this.bL[k] <= 0 ? 0 : this.bW[k] * (this.bL[k] / this.bM[k]);
    }
    for (const n of ["iA", "iB", "iC"]) this.bGeo.getAttribute(n).needsUpdate = true;
    for (const s of this.lights) {
      s.t += dt;
      s.l.intensity = s.t < s.dur ? s.i * (1 - s.t / s.dur) ** 2 : 0;
    }
    this.sweep(this.shells, (s) => {
      s.t += dt;
      const k = s.t / s.dur;
      const e = 1 - (1 - Math.min(k, 1)) ** 3;
      s.mesh.scale.setScalar(s.hold ? s.r1 * Math.min(1, s.t * 4) : s.r0 + (s.r1 - s.r0) * e);
      (s.mesh.material as THREE.ShaderMaterial).uniforms.uA.value = s.hold ? Math.min(1, (s.dur - s.t) * 2) * 0.75 : 1 - k;
      return k < 1;
    });
    this.sweep(this.teles, (s) => {
      s.t += dt;
      (s.mesh.material as THREE.ShaderMaterial).uniforms.uK.value = Math.min(1, s.t / s.delay);
      if (s.t < s.delay) return true;
      s.mesh.geometry.dispose();
      return false;
    });
    this.sweep(this.rings, (s) => {
      s.r += s.speed * dt;
      const h = 1.5;
      s.mesh.scale.set(s.r, h, s.r);
      const y = this.world ? Math.max(s.p.y - 1, this.world.height(s.p.x, s.p.z)) : s.p.y;
      s.mesh.position.y = y + h / 2;
      (s.mesh.material as THREE.ShaderMaterial).uniforms.uA.value = Math.min(1, (s.max - s.r) / 6);
      return s.r < s.max;
    });
  }

  private sweep<T extends { mesh: THREE.Mesh }>(list: T[], keep: (s: T) => boolean) {
    for (let i = list.length - 1; i >= 0; i--) {
      if (keep(list[i])) continue;
      this.group.remove(list[i].mesh);
      (list[i].mesh.material as THREE.Material).dispose();
      list.splice(i, 1);
    }
  }

  clear() {
    this.life.fill(0);
    for (let k = 0; k < MAX; k++) this.dat[k * 4] = 0;
    this.sweep(this.shells, () => false);
    this.sweep(this.teles, () => false);
    this.sweep(this.rings, () => false);
  }

  dispose(scene: THREE.Scene) {
    this.clear();
    scene.remove(this.group);
    this.geo.dispose();
    this.bGeo.dispose();
    this.mat.dispose();
    this.bMat.dispose();
    this.shellGeo.dispose();
    this.ringGeo.dispose();
  }
}
