import * as THREE from "three";
import { assertNever, TAU, type V3 } from "../core/util";
import { ELEMENT_COLOR, type Element } from "../data/weapons";
import type { World } from "../world/world";
import { Bits } from "./bits";
import { DECAL, Decals, type DecalKind } from "./decals";
import { shared } from "./materials";

const MAX = 3600;
const BEAMS = 260;
/** Particle looks understood by the shader. */
export const SHAPE = { glow: 0, puff: 1, glint: 2, shard: 3 } as const;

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
  shape?: number;
}

/** A pressure wave that bends the picture; the view projects it each frame. */
export interface Ripple {
  p: V3;
  r: number;
  k: number;
  t: number;
  dur: number;
}

/** GPU-billboard particles with a CPU ring buffer, plus beams, shells, telegraphs and flash lights. */
export class Fx {
  readonly group = new THREE.Group();
  private readonly pos = new Float32Array(MAX * 3);
  private readonly vel = new Float32Array(MAX * 3);
  private readonly col = new Float32Array(MAX * 4);
  private readonly dat = new Float32Array(MAX * 4);
  private readonly ext = new Float32Array(MAX * 2);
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
  private readonly teles: { mesh: THREE.Mesh; t: number; delay: number; last: number }[] = [];
  private readonly rings: { mesh: THREE.Mesh; p: V3; r: number; speed: number; max: number }[] = [];
  private readonly lights: { l: THREE.PointLight; t: number; dur: number; i: number }[] = [];
  private readonly shellGeo = new THREE.IcosahedronGeometry(1, 4);
  private readonly ringGeo = new THREE.CylinderGeometry(1, 1, 1, 72, 1, true);
  private readonly c = new THREE.Color();
  private readonly c2 = new THREE.Color();
  readonly decals = new Decals();
  readonly shards = new Bits("shard", 170);
  readonly casings = new Bits("casing", 46);
  readonly ripples: Ripple[] = [];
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
    this.geo.setAttribute("iExt", dyn(this.ext, 2));
    this.geo.instanceCount = MAX;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, premultipliedAlpha: true, blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `
        attribute vec3 iPos, iVel; attribute vec4 iCol, iDat; attribute vec2 iExt; varying vec2 vU; varying vec4 vC; varying float vAdd; varying vec3 vE;
        void main(){
          vU = uv * 2.0 - 1.0; vC = iCol; vAdd = iDat.y; vE = vec3(iExt, iDat.w);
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
        varying vec2 vU; varying vec4 vC; varying float vAdd; varying vec3 vE;
        float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + 1.0), f.x), f.y); }
        void main(){
          float r = length(vU);
          float age = 1.0 - vE.y;
          if (vE.x > 0.5 && vE.x < 1.5) {
            // Rolling puff: noise eats the edge away as it ages, fire cools from white to its own colour.
            vec2 q = vU * 1.7 + vE.z * 9.0;
            float n = n2(q + age * 0.9) * 0.65 + n2(q * 2.3 - age * 1.4) * 0.35;
            float body = smoothstep(1.0, 0.15, r);
            float a = smoothstep(age * 0.85, age * 0.85 + 0.32, n * 0.75 + body * 0.55) * smoothstep(1.0, 0.7, r) * vC.a;
            float hot = clamp((1.0 - age * 2.4) * body * 1.3, 0.0, 1.0);
            vec3 lit = vC.rgb * (0.55 + 0.7 * n + 0.25 * vU.y);
            vec3 c = mix(lit, mix(vC.rgb * 1.5, vec3(1.0, 0.95, 0.82), hot), vAdd);
            gl_FragColor = vec4(c * a * mix(0.85, 1.5, vAdd), a * mix(0.85, 0.12, vAdd));
            return;
          }
          if (vE.x > 1.5 && vE.x < 2.5) {
            float g = max(0.0, 1.0 - abs(vU.x) * 9.0 - abs(vU.y)) + max(0.0, 1.0 - abs(vU.y) * 9.0 - abs(vU.x));
            float a = (g + pow(max(1.0 - r, 0.0), 5.0)) * vC.a;
            gl_FragColor = vec4((vC.rgb + 0.5 * g) * a * 2.2, 0.0);
            return;
          }
          if (vE.x > 2.5) {
            float a = step(abs(vU.x) * 1.5 + abs(vU.y), 0.9) * vC.a;
            float facet = vU.x > 0.0 ? 1.25 : 0.7;
            gl_FragColor = vec4(vC.rgb * facet * a, a * (1.0 - vAdd * 0.8));
            return;
          }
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
    this.group.add(mesh, beams, this.decals.mesh, this.shards.mesh, this.casings.mesh);

    for (let i = 0; i < 7; i++) {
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
      this.ext[k * 2] = o.shape ?? 0;
      this.ext[k * 2 + 1] = 1;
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

  /** Lays a flat shape over the terrain, near the height it was made for. */
  private drape(g: THREE.BufferGeometry, y0: number) {
    const a = g.getAttribute("position");
    for (let i = 0; i < a.count; i++) {
      const y = this.world ? this.world.height(a.getX(i), a.getZ(i)) : y0;
      a.setY(i, (Math.abs(y - y0) < 5 ? y : y0) + 0.12);
    }
    return g;
  }
  private danger(g: THREE.BufferGeometry, uniforms: Record<string, THREE.IUniform>, body: string, time: number, last: number) {
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      side: THREE.DoubleSide, uniforms: { ...uniforms, uTime: shared.uTime, uK: { value: 0 }, uR: { value: 0 } },
      vertexShader: "varying vec3 vW; varying vec2 vU; void main(){ vW = position; vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: `varying vec3 vW; varying vec2 vU; uniform vec3 uC, uP; uniform float uK, uR, uTime; ${body}`,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = 5;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.teles.push({ mesh, t: 0, delay: Math.max(time, 0.05), last });
  }

  /** Danger circle that hugs the ground and fills until the hit lands. */
  telegraph(p: V3, r: number, delay: number, color: number) {
    const g = this.drape(new THREE.RingGeometry(0.01, r, 32, 6).rotateX(-Math.PI / 2).translate(p.x, 0, p.z), p.y);
    this.danger(g, { uC: { value: new THREE.Color(color) }, uP: { value: new THREE.Vector3(p.x, r, p.z) } }, `
      void main(){ float r = length(vW.xz - uP.xz) / uP.y;
        float edge = smoothstep(0.88, 0.97, r); float fill = smoothstep(uK, uK - 0.06, r) * 0.42; float line = smoothstep(0.05, 0.0, abs(r - uK));
        float a = edge + fill + line * 0.8 + 0.1; gl_FragColor = vec4(uC * a * 1.2, a); }`, delay, 0);
  }

  /** Danger strip: it brightens while it charges, then its front runs from `a` to `b`. */
  strip(a: V3, b: V3, w: number, delay: number, run: number, color: number) {
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    const g = new THREE.PlaneGeometry(w * 2, len, 2, Math.max(2, Math.ceil(len / 1.6))).rotateX(Math.PI / 2).rotateY(yaw).translate((a.x + b.x) / 2, 0, (a.z + b.z) / 2);
    this.danger(this.drape(g, (a.y + b.y) / 2), { uC: { value: new THREE.Color(color) }, uP: { value: new THREE.Vector3(len, w, run) } }, `
      void main(){ float x = abs(vU.x - 0.5) * 2.0; float edge = smoothstep(0.8, 0.95, x);
        float ch = smoothstep(0.12, 0.0, abs(fract(vU.y * uP.x * 0.28 - uTime * 2.2 + x * 0.35) - 0.5)) * 0.4;
        float fill = smoothstep(uK, uK - 0.3, x) * 0.32;
        float gone = uP.z > 0.0 ? smoothstep(uR - 0.02, uR, vU.y) : 1.0 - uR;
        float front = uP.z > 0.0 ? smoothstep(0.07, 0.0, abs(vU.y - uR)) * step(0.001, uR) * 2.0 : 0.0;
        float a = (edge * 0.9 + ch + fill + 0.08) * gone + front; gl_FragColor = vec4(uC * a * 1.2, a); }`, delay, Math.max(run, 0.2));
  }

  /** Burning ground that stays for a while. */
  pool(p: V3, r: number, dur: number, color: number) {
    const g = this.drape(new THREE.RingGeometry(0.01, r, 26, 4).rotateX(-Math.PI / 2).translate(p.x, 0, p.z), p.y);
    this.danger(g, { uC: { value: new THREE.Color(color) }, uP: { value: new THREE.Vector3(p.x, r, p.z) } }, `
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + 1.0), f.x), f.y); }
      void main(){ float r = length(vW.xz - uP.xz) / uP.y; float v = n(vW.xz * 1.6 + uTime * vec2(0.7, -0.5)) * n(vW.xz * 3.1 - uTime * vec2(0.4, 0.9)) * 2.2;
        float a = smoothstep(1.0, 0.55, r + v * 0.25) * (0.25 + v) + smoothstep(0.86, 0.93, r) * smoothstep(1.0, 0.95, r) * 0.5;
        a *= smoothstep(0.0, 0.08, uK) * smoothstep(1.0, 0.82, uK); gl_FragColor = vec4(mix(uC, vec3(1.0, 0.9, 0.7), v * 0.3) * a * 1.3, a); }`, dur, 0);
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

  ripple(p: V3, r: number, k: number, dur = 0.45) {
    if (this.ripples.length > 7) this.ripples.shift();
    this.ripples.push({ p: { ...p }, r, k, t: 0, dur });
  }

  /** Leaves a mark on the ground below, if there is ground close enough. */
  mark(p: V3, r: number, kind: DecalKind, reach = 3) {
    if (!this.world) return;
    const y = this.world.height(p.x, p.z);
    if (y < -12 || Math.abs(p.y - y) > reach) return;
    this.decals.add({ x: p.x, y, z: p.z }, this.world.normal(p.x, p.z), Math.min(r, 6), kind);
  }

  explosion(p: V3, r: number, color: number, color2 = 0xffffff, el: Element = "none") {
    const k = r / 5;
    const ground = this.world ? this.world.height(p.x, p.z) : p.y - 9;
    const low = p.y - ground < r * 0.7;
    this.shell(p, r * 0.25, r * 1.02, 0.34, color);
    this.light(p, color, 90 * k + 40, 0.4);
    this.ripple(p, r * 1.5, 0.035 + 0.02 * Math.min(k, 2));
    this.burst(p, { n: 1, color: 0xffffff, color2: color, speed: 0, size: r * 1.5, life: 0.14, drag: 0, shape: SHAPE.glint });
    this.burst(p, { n: 22 * k + 10, color: color2, color2: color, speed: 18 * k + 7, size: 0.36, life: 0.55, streak: 1, drag: 3.2, gravity: 12 });
    this.burst(p, { n: 9 * k + 5, color, speed: 6 * k + 3, up: 1.5, size: 1.7 * k + 0.7, grow: 4, life: 0.6, drag: 4, spread: r * 0.35, shape: SHAPE.puff });
    this.burst(p, { n: 7 * k + 4, color: 0x2a2f55, color2: 0x5a5488, speed: 4 * k + 2, up: 3.2, size: 1.6 * k + 0.6, grow: 2.8, life: 1.7, drag: 2.6, add: 0, spread: r * 0.4, shape: SHAPE.puff });
    // Slow embers keep the place alive after the flash is gone.
    this.burst(p, { n: 10 * k + 4, color: color2, color2: color, speed: 5 * k + 2, up: 5, size: 0.13, life: 1.9, gravity: 5, drag: 1.1, spread: r * 0.3 });
    if (!low) return;
    const g = { x: p.x, y: ground + 0.25, z: p.z };
    const n = Math.round((9 * k + 6) * this.density);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      this.burst({ x: g.x + Math.cos(a) * r * 0.3, y: g.y, z: g.z + Math.sin(a) * r * 0.3 }, {
        n: 1, color: 0x8a90ac, color2: 0x5d6488, speed: 0.8, size: 0.7 * k + 0.4, grow: 2.4, life: 0.8, drag: 3.4, add: 0, shape: SHAPE.puff,
        dir: { x: Math.cos(a) * (9 * k + 5), y: 0.6, z: Math.sin(a) * (9 * k + 5) },
      });
    }
    this.mark(p, r * 0.62, decalOf(el), r);
    this.shards.spray(g, Math.round(4 * k + 2), 0x6f7694, 6 * k + 4, 0.14 + 0.05 * k);
  }

  death(p: V3, color: number, scale: number) {
    const q = Math.sqrt(scale);
    this.burst(p, { n: 12 * scale, color: 0xfff4e0, color2: color, speed: 10, size: 0.24, life: 0.55, streak: 1, gravity: 16, drag: 1.6 });
    this.burst(p, { n: 6 * scale, color, speed: 4, up: 2, size: 0.8 * q, grow: 2.2, life: 0.55, drag: 3, spread: scale * 0.5, shape: SHAPE.puff });
    this.burst(p, { n: 7 * scale, color: 0x2b1f55, color2: 0x503a80, speed: 3, up: 2.6, size: 0.9 * q, grow: 1.9, life: 1.25, drag: 2.6, add: 0, spread: scale * 0.7, shape: SHAPE.puff });
    this.burst(p, { n: 2, color: 0xffffff, color2: color, speed: 0, size: 2.1 * q, life: 0.16, drag: 0, shape: SHAPE.glint });
    // The light it had stolen drifts up and away.
    this.burst(p, { n: 5 * q, color: 0xffe9b0, color2: 0xffb45c, speed: 1.2, up: 2.4, size: 0.12, life: 2.2, drag: 0.5, gravity: -1.2, spread: 0.8 * q });
    this.shards.spray(p, Math.round((5 + 3 * scale) * this.density), color, 7 + scale, 0.13 * q);
    this.light(p, color, 26 * scale, 0.25);
    if (scale > 2) this.ripple(p, 4 * q, 0.03);
  }

  impact(p: V3, n: V3, color: number, enemy: boolean) {
    this.burst(p, { n: enemy ? 5 : 4, color: 0xfff0d0, color2: color, speed: 5, size: 0.17, life: 0.26, streak: 1, gravity: 12, dir: { x: n.x * 4, y: n.y * 4, z: n.z * 4 } });
    this.burst(p, { n: 1, color: 0xffffff, color2: color, speed: 0, size: enemy ? 0.7 : 0.45, life: 0.09, drag: 0, shape: SHAPE.glint });
    if (enemy) return;
    this.burst(p, { n: 2, color: 0x8a90a8, speed: 1, up: 0.8, size: 0.32, grow: 1.4, life: 0.75, add: 0, shape: SHAPE.puff, dir: { x: n.x * 1.2, y: n.y * 1.2, z: n.z * 1.2 } });
    this.burst(p, { n: 2, color: 0x9aa0b8, color2: 0x666c88, speed: 3, size: 0.09, life: 0.6, gravity: 16, drag: 0.6, add: 0, shape: SHAPE.shard, dir: { x: n.x * 3, y: n.y * 3 + 1, z: n.z * 3 } });
  }

  element(p: V3, el: Element, r: number) {
    this.explosion(p, r, ELEMENT_COLOR[el], el === "void" ? 0xffd0ff : 0xfff2c8, el);
    switch (el) {
      case "frost":
        this.burst(p, { n: 14, color: 0xffffff, color2: 0x8fe8ff, speed: 9, up: 3, size: 0.2, life: 1, gravity: 18, drag: 1, shape: SHAPE.shard, add: 0.4 });
        break;
      case "shock":
        for (let i = 0; i < 5; i++) {
          const a = Math.random() * TAU;
          this.lightning(p, { x: p.x + Math.cos(a) * r, y: p.y + (Math.random() - 0.3) * r * 0.6, z: p.z + Math.sin(a) * r }, 0xc69bff, 0.08, 0.2);
        }
        break;
      case "light":
        this.burst(p, { n: 8, color: 0xffffff, color2: 0xffe9a0, speed: 5, up: 2, size: 0.5, life: 0.7, drag: 2, shape: SHAPE.glint });
        break;
      case "fire":
      case "void":
      case "none":
        break;
      default:
        assertNever(el);
    }
  }

  /** One breath of a flamethrower: puffs that swell and cool on their way. */
  flame(p: V3, d: V3, reach: number, v: V3) {
    const s = reach * 2.5;
    for (let i = 0; i < 3; i++) {
      const w = 0.13 * s;
      this.burst(p, {
        n: 1, color: 0xffe6a0, color2: 0xff6a1e, speed: w, size: 0.22, grow: 5.2, life: 0.46, drag: 0.9, shape: SHAPE.puff,
        dir: { x: d.x * s * (0.8 + Math.random() * 0.4) + v.x, y: d.y * s + v.y * 0.5 + 0.6, z: d.z * s * (0.8 + Math.random() * 0.4) + v.z },
      });
    }
    this.burst(p, { n: 2, color: 0xffffff, color2: 0xffa040, speed: 3, size: 0.07, life: 0.6, gravity: -3, dir: { x: d.x * s * 0.8, y: d.y * s * 0.8, z: d.z * s * 0.8 } });
    this.light({ x: p.x + d.x * 4, y: p.y + d.y * 4 + 0.5, z: p.z + d.z * 4 }, 0xff8a3c, 34, 0.12);
  }

  /** Expanding dust and light at the feet: landings and ground slams. */
  slam(p: V3, r: number, color: number) {
    this.explosion({ x: p.x, y: p.y + 0.4, z: p.z }, r, color, 0xfff2c8, "fire");
    this.ring(p, r * 3.2, r * 1.1, color);
    this.shards.spray({ ...p, y: p.y + 0.3 }, Math.round(12 * this.density), 0x7d84a4, 11, 0.24);
  }

  /** A new level: a pillar of gold, two rings and sparks that climb around the hero. */
  levelUp(p: V3, own: boolean) {
    const c = { x: p.x, y: p.y + 1, z: p.z };
    const gold = 0xffd98a;
    if (!own) this.beam({ x: p.x, y: p.y - 0.5, z: p.z }, { x: p.x, y: p.y + 26, z: p.z }, gold, 1.1, 0.9);
    this.shell(c, 0.5, own ? 7 : 4, 0.8, gold);
    this.ring(p, 13, 9, gold);
    this.light(c, gold, 60, 0.9);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU;
      const at = { x: p.x + Math.cos(a) * 2.1, y: p.y + 0.2, z: p.z + Math.sin(a) * 2.1 };
      this.burst(at, { n: 3, color: 0xffffff, color2: gold, speed: 0.6, up: 5.5, size: 0.24, life: 1.3, drag: 0.9, spread: 0.3, streak: i % 2, shape: i % 2 ? 0 : SHAPE.glint });
    }
  }

  /** One falling star: a column of light, a glint and a chart drawn on the ground. */
  star(p: V3, color: number) {
    const top = { x: p.x + (Math.random() - 0.5) * 7, y: p.y + 30, z: p.z + (Math.random() - 0.5) * 7 };
    this.beam(top, p, color, 0.5, 0.32);
    this.beam(top, p, 0xffffff, 0.14, 0.22);
    this.light(p, color, 80, 0.35);
    this.ripple(p, 3.5, 0.03, 0.35);
    this.burst(p, { n: 1, color: 0xffffff, color2: color, speed: 0, size: 4.5, life: 0.22, drag: 0, shape: SHAPE.glint });
    this.burst(p, { n: 12, color: 0xffffff, color2: color, speed: 11, size: 0.24, life: 0.5, streak: 1, gravity: 10, drag: 2 });
    this.burst(p, { n: 6, color: 0xffffff, color2: color, speed: 2.5, up: 2, size: 0.34, life: 1, drag: 1.5, shape: SHAPE.glint });
    this.mark(p, 2, DECAL.star, 5);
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
      this.ext[k * 2 + 1] = f;
      this.size[k] += this.grow[k] * dt;
      this.col[k * 4 + 3] = Math.min(1, f * 1.8);
      this.dat[k * 4] = this.size[k] * (this.grow[k] > 0 ? 1 : 0.35 + 0.65 * f);
    }
    for (const n of ["iPos", "iVel", "iCol", "iDat", "iExt"]) this.geo.getAttribute(n).needsUpdate = true;
    for (let k = 0; k < BEAMS; k++) {
      if (this.bL[k] <= 0) continue;
      this.bL[k] -= dt;
      this.bC[k * 4 + 3] = this.bL[k] <= 0 ? 0 : this.bW[k] * (this.bL[k] / this.bM[k]);
    }
    for (const n of ["iA", "iB", "iC"]) this.bGeo.getAttribute(n).needsUpdate = true;
    this.decals.update(dt);
    if (this.world) {
      this.shards.update(dt, this.world);
      this.casings.update(dt, this.world);
    }
    for (let i = this.ripples.length - 1; i >= 0; i--) if ((this.ripples[i].t += dt) > this.ripples[i].dur) this.ripples.splice(i, 1);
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
      const u = (s.mesh.material as THREE.ShaderMaterial).uniforms;
      u.uK.value = Math.min(1, s.t / s.delay);
      u.uR.value = s.last ? Math.max(0, (s.t - s.delay) / s.last) : 0;
      if (s.t < s.delay + s.last) return true;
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
    this.sweep(this.teles, (s) => {
      s.mesh.geometry.dispose();
      return false;
    });
    this.sweep(this.rings, () => false);
    this.ripples.length = 0;
    this.decals.clear();
    this.shards.clear();
    this.casings.clear();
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
    this.decals.dispose();
    this.shards.dispose();
    this.casings.dispose();
  }
}

function decalOf(el: Element): DecalKind {
  switch (el) {
    case "frost": return DECAL.frost;
    case "shock": return DECAL.shock;
    case "void": return DECAL.void;
    case "light": return DECAL.star;
    case "fire":
    case "none": return DECAL.scorch;
    default: return assertNever(el);
  }
}
