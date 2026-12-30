import * as THREE from "three";
import { assertNever, TAU, type V3 } from "../core/util";
import { ELEMENT_COLOR, type Element } from "../data/weapons";
import type { World } from "../world/world";
import { Bits } from "./bits";
import { DECAL, Decals, type DecalKind } from "./decals";
import { shared } from "./materials";
import { Spikes } from "./spikes";
import { surfaces } from "./surface";
import { leave, wait } from "./wings";

const MAX = 3600;
const BEAMS = 260;
/** Particle looks understood by the shader. */
export const SHAPE = { glow: 0, puff: 1, glint: 2, shard: 3, fire: 4, wisp: 5, leaf: 6 } as const;
/** Smoke is painted by the light of the island, so it only needs to be darker or paler. */
const SOOT = 0x7d7680;
const DUST = 0xa79f98;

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
  /** Look, share of life left, height of the ground below. */
  private readonly ext = new Float32Array(MAX * 3);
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
  private readonly kept: THREE.Mesh[] = [];
  private readonly shellGeo = new THREE.IcosahedronGeometry(1, 4);
  private readonly ringGeo = new THREE.CylinderGeometry(1, 1, 1, 72, 1, true);
  private readonly c = new THREE.Color();
  private readonly c2 = new THREE.Color();
  readonly decals = new Decals();
  readonly shards = new Bits("shard", 170);
  readonly casings = new Bits("casing", 46);
  readonly spikes = new Spikes();
  readonly ripples: Ripple[] = [];
  world: Pick<World, "height" | "normal"> | null = null;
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
    this.geo.setAttribute("iExt", dyn(this.ext, 3));
    this.geo.instanceCount = MAX;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, premultipliedAlpha: true, blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `
        attribute vec3 iPos, iVel; attribute vec4 iCol, iDat; attribute vec3 iExt; varying vec2 vU; varying vec4 vC; varying float vAdd; varying vec3 vE; varying float vTail; varying float vLift; varying vec2 vSun; uniform vec3 uSun;
        void main(){
          vU = uv * 2.0 - 1.0; vC = iCol; vAdd = iDat.y; vE = vec3(iExt.xy, iDat.w); vTail = iDat.z;
          float s = iDat.x;
          if (s <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          vec4 mv = viewMatrix * vec4(iPos, 1.0);
          vec3 v = mat3(viewMatrix) * iVel;
          vec2 d = length(v.xy) > 0.01 ? normalize(v.xy) : vec2(0.0, 1.0);
          float st = iDat.z * min(length(v) * 0.05, 7.0);
          float a = iDat.w;
          vec2 q = iDat.z > 0.0 ? position.x * vec2(d.y, -d.x) * s * 0.55 + position.y * d * s * (1.0 + st)
                                : vec2(position.x * cos(a) - position.y * sin(a), position.x * sin(a) + position.y * cos(a)) * s;
          // Big puffs thin out when they would cover the whole view.
          vC.a *= s > 0.5 ? mix(0.08, 1.0, smoothstep(s * 0.6, s * 2.6, -mv.z)) : 1.0;
          // How far above the ground this corner is: puffs melt into the ground instead of being cut by it.
          vLift = (iPos.y + dot(vec3(q, 0.0), viewMatrix[1].xyz) - iExt.z) / max(s * 0.45, 0.05);
          vSun = (viewMatrix * vec4(uSun, 0.0)).xy;
          mv.xy += q;
          gl_Position = projectionMatrix * mv;
        }`,
      uniforms: { uMist: surfaces.uMist, uKey: shared.uKey, uFill: shared.uFill, uSun: shared.uSunDir },
      fragmentShader: `
        varying vec2 vU; varying vec4 vC; varying float vAdd; varying vec3 vE; varying float vTail; varying float vLift; varying vec2 vSun;
        uniform sampler2D uMist; uniform vec3 uKey, uFill;
        void main(){
          float r = length(vU);
          float age = 1.0 - vE.y;
          if (vE.x > 5.5) {
            // A tongue torn off by a blow: a leaf with a hard edge, white inside, pointed at both ends.
            float y = vU.y * 0.5 + 0.5;
            float w = pow(y, 0.8) * (1.0 - y) * 2.3 * (1.0 - age * age);
            float heat = 1.0 - abs(vU.x) / max(w, 0.01);
            float a = smoothstep(0.0, 0.12, heat) * vC.a;
            if (a < 0.01) discard;
            vec3 c = mix(vC.rgb * vec3(1.0, 0.4, 0.3), vC.rgb * vec3(1.6, 1.25, 1.0), smoothstep(0.0, 0.4, heat));
            c = mix(c, vC.rgb + vec3(1.2, 0.9, 0.5), smoothstep(0.45, 0.85, heat) * (1.0 - age) * (1.0 - age));
            gl_FragColor = vec4(c * a, a * 0.5);
            return;
          }
          if (vE.x > 3.5) {
            // Fire: hard tongues eaten from the outside in, white heart, own colour, dark red rim; a wisp is the same without the heart.
            vec2 q = vU * 0.3 + vec2(vE.z * 0.37, vE.z * 0.61);
            vec4 m = texture2D(uMist, q + vec2(age * 0.12, -age * 0.25)), k = texture2D(uMist, q * 2.3 - age * 0.2);
            float n = m.x * 0.5 + m.z * 0.3 + k.y * 0.35;
            float body = 1.0 - r * r;
            float heat = body * 0.95 + (n - 0.52) * 1.5 - age * 0.95;
            float a = smoothstep(0.0, 0.1, heat) * smoothstep(1.0, 0.8, r) * smoothstep(-0.1, 0.6, vLift);
            if (a < 0.01) discard;
            if (vE.x > 4.5) { float e = smoothstep(0.0, 0.1, heat) * (1.0 - smoothstep(0.12, 0.5, heat) * 0.75); gl_FragColor = vec4(vC.rgb * a * e * 1.5 * vC.a, a * e * 0.25 * vC.a); return; }
            vec3 rim = vC.rgb * vec3(0.55, 0.16, 0.14) + vC.brg * 0.05;
            vec3 c = mix(rim, vC.rgb * 1.25, smoothstep(0.06, 0.3, heat));
            c = mix(c, mix(vC.rgb, vec3(1.0, 0.93, 0.75), 0.7) * 2.1, smoothstep(0.34, 0.72, heat));
            gl_FragColor = vec4(c * a, a * mix(0.92, 0.55, smoothstep(0.2, 0.7, heat)));
            return;
          }
          if (vE.x > 0.5 && vE.x < 1.5) {
            // Smoke is a round thing in the light of the star, with folds; it tears apart when it is old.
            vec2 q = vU * 0.32 + vE.z * vec2(0.31, 0.47);
            vec2 flow = vec2(age * 0.07, -age * 0.12);
            float n = texture2D(uMist, q + flow).z * 0.6 + texture2D(uMist, q * 2.1 - flow).x * 0.5;
            float nx = texture2D(uMist, q + flow + vec2(0.02, 0.0)).z, ny = texture2D(uMist, q + flow + vec2(0.0, 0.02)).z, n0 = texture2D(uMist, q + flow).z;
            float body = 1.0 - r * r;
            float a = smoothstep(age * 0.75, age * 0.75 + 0.3, n * 0.8 + body * 0.5 - 0.12) * smoothstep(1.0, 0.72, r) * smoothstep(-0.05, 0.9, vLift) * vC.a;
            vec3 nn = normalize(vec3(vU * 0.9 - vec2(nx - n0, ny - n0) * 5.0, sqrt(max(0.05, body))));
            float sun = smoothstep(-0.35, 0.9, dot(nn, normalize(vec3(vSun, 0.45))));
            vec3 lit = vC.rgb * (uFill * (0.45 + 0.35 * nn.y) + uKey * sun * 0.95) * (0.65 + 0.5 * n);
            float hot = clamp((1.0 - age * 2.4) * body * 1.3, 0.0, 1.0);
            vec3 c = mix(lit, mix(vC.rgb * 1.5, vec3(1.0, 0.95, 0.82), hot), vAdd);
            gl_FragColor = vec4(c * a * mix(0.9, 1.4, vAdd), a * mix(0.9, 0.15, vAdd));
            return;
          }
          if (vE.x > 1.5 && vE.x < 2.5) {
            vec2 p = abs(vU);
            float g = smoothstep(0.075, 0.0, p.x * (1.0 + p.y * 2.0) - 0.05 * (1.0 - p.y)) * (1.0 - p.y) + smoothstep(0.075, 0.0, p.y * (1.0 + p.x * 2.0) - 0.05 * (1.0 - p.x)) * (1.0 - p.x);
            vec2 d = abs(vec2(vU.x + vU.y, vU.x - vU.y)) * 0.707;
            float g2 = smoothstep(0.05, 0.0, min(d.x, d.y)) * max(0.0, 1.0 - r * 2.1);
            float a = (g + g2 + smoothstep(0.24, 0.1, r) + pow(max(1.0 - r, 0.0), 4.0) * 0.5) * vC.a;
            gl_FragColor = vec4((vC.rgb + 0.45 * min(g, 1.0)) * a * 2.0, 0.0);
            return;
          }
          if (vE.x > 2.5) {
            float a = step(abs(vU.x) * 1.5 + abs(vU.y), 0.9) * vC.a;
            float facet = vU.x > 0.0 ? 1.25 : 0.7;
            vec3 c = mix(vC.rgb * facet * (uFill * 0.6 + uKey * 0.8), vC.rgb * facet * 1.4, vAdd);
            gl_FragColor = vec4(c * a, a * (1.0 - vAdd * 0.8));
            return;
          }
          if (vTail > 0.0) {
            // A spark: a bright head and a tail that narrows behind it.
            float along = vU.y * 0.5 + 0.5;
            float w = abs(vU.x) / max(0.08, sqrt(along) * smoothstep(1.0, 0.9, along) * 0.8);
            float a = smoothstep(1.0, 0.35, w) * along * along * vC.a;
            float heart = smoothstep(0.55, 0.0, w) * smoothstep(0.35, 0.9, along);
            gl_FragColor = vec4((vC.rgb * 1.6 + heart * 1.3) * a, a * (1.0 - vAdd));
            return;
          }
          // An ember: a small hard heart in a thin halo.
          float core = smoothstep(0.42, 0.22, r);
          float halo = pow(max(1.0 - r, 0.0), 2.4);
          float a = mix(smoothstep(1.0, 0.25, r) * 0.8, core + halo * 0.55, vAdd) * vC.a;
          vec3 c = vC.rgb + vAdd * core * 0.55;
          gl_FragColor = vec4(c * a * mix(1.0, 1.7, vAdd), a * (1.0 - vAdd));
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
        void main(){ float x = abs(vU.x - 0.5) * 2.0; float ends = smoothstep(0.0, 0.04, vU.y) * smoothstep(1.0, 0.96, vU.y);
          float a = pow(1.0 - x, 3.0) * 0.7; float core = smoothstep(0.34, 0.14, x);
          gl_FragColor = vec4((vC * (a + core * 0.9) + core * 0.7) * 1.8 * (0.6 + 0.4 * ends), a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const beams = new THREE.Mesh(this.bGeo, this.bMat);
    beams.frustumCulled = false;
    beams.renderOrder = 21;
    this.group.add(mesh, beams, this.decals.mesh, this.shards.mesh, this.casings.mesh, this.spikes.mesh);

    for (let i = 0; i < 7; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 24, 1.6);
      this.lights.push({ l, t: 1, dur: 1, i: 0 });
      this.group.add(l);
    }
    scene.add(this.group);
    this.keep();
  }

  /** One of every shell, danger mark and ring stays for good, or the shader would be thrown away with the last one on screen. */
  private keep() {
    const o = { x: 0, y: 0, z: 0 };
    this.shell(o, 1, 1, 1, 0);
    this.shell(o, 1, 1, 1, 0, true);
    this.shell(o, 1, 1, 1, 0, false, true);
    this.telegraph(o, 1, 1, 0);
    this.strip(o, { x: 0, y: 0, z: 1 }, 1, 1, 1, 0);
    this.pool(o, 1, 1, 0);
    this.ring(o, 1, 1, 0);
    for (const list of [this.shells, this.teles, this.rings]) for (const { mesh } of list.splice(0)) this.kept.push(wait(mesh));
  }

  burst(p: V3, o: ParticleOpts) {
    const n = Math.max(1, Math.round(o.n * this.density));
    this.c.set(o.color);
    this.c2.set(o.color2 ?? o.color);
    const ground = this.world && (o.shape ?? 0) !== SHAPE.shard ? this.world.height(p.x, p.z) : -999;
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
      this.ext[k * 3] = o.shape ?? 0;
      this.ext[k * 3 + 1] = 1;
      this.ext[k * 3 + 2] = ground;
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

  /** The path of a blade seen from aside: a smooth line through the points, thin at both ends. */
  slash(path: readonly V3[], color: number, width: number, life: number) {
    const last = path.length - 1;
    if (last < 1) return;
    const n = Math.min(24, last * 3);
    const at = (t: number): V3 => {
      const i = Math.min(last - 1, Math.floor(t));
      const [a, b, c, d] = [path[Math.max(0, i - 1)], path[i], path[i + 1], path[Math.min(last, i + 2)]];
      const k = t - i;
      const f = (p: number, q: number, r: number, s: number) => q + 0.5 * k * (r - p + k * (2 * p - 5 * q + 4 * r - s + k * (3 * (q - r) + s - p)));
      return { x: f(a.x, b.x, c.x, d.x), y: f(a.y, b.y, c.y, d.y), z: f(a.z, b.z, c.z, d.z) };
    };
    let from = path[0];
    for (let i = 1; i <= n; i++) {
      const to = at((i / n) * last);
      const k = (i - 0.5) / n;
      // The tail dies first, as if the stroke ran after the blade.
      this.beam(from, to, color, width * Math.sin(k * Math.PI) ** 0.7, life * (0.55 + 0.6 * k));
      from = to;
    }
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
      // Now and then a thin branch breaks off and dies in the air.
      if (i < n && l > 2 && Math.random() < 0.34) {
        const w = Math.min(2.4, l * 0.22);
        const mid = { x: q.x + (Math.random() - 0.5) * w * 2, y: q.y + (Math.random() - 0.5) * w * 1.6, z: q.z + (Math.random() - 0.5) * w * 2 };
        this.beam(q, mid, color, width * 0.5, life * 0.7);
        this.beam(mid, { x: mid.x + (mid.x - q.x) * 0.8 + (Math.random() - 0.5) * w, y: mid.y + (Math.random() - 0.5) * w, z: mid.z + (mid.z - q.z) * 0.8 + (Math.random() - 0.5) * w }, color, width * 0.28, life * 0.55);
      }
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

  /** A bubble: a front that runs out and is gone, a shield that is held, or a hole that swallows light. */
  shell(p: V3, r0: number, r1: number, dur: number, color: number, hold = false, hole = false) {
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: hole ? THREE.FrontSide : THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uC: { value: new THREE.Color(color) }, uA: { value: 1 }, uTime: shared.uTime, uMist: surfaces.uMist },
      vertexShader: `varying float vF; varying float vN; varying vec3 vP; void main(){ vP = position; vec4 mv = modelViewMatrix * vec4(position,1.0);
        vN = mix(0.35, 1.0, smoothstep(0.7, 1.5, length(modelViewMatrix[3].xyz) / length(modelMatrix[0].xyz)));
        vF = 1.0 - abs(dot(normalize(normalMatrix * normal), normalize(mv.xyz))); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vF; varying float vN; varying vec3 vP; uniform vec3 uC; uniform float uA, uTime; uniform sampler2D uMist;
        float hexes(vec2 p){ p.x *= 1.1547; p.y += mod(floor(p.x), 2.0) * 0.5; p = abs(mod(p, 1.0) - 0.5); return abs(max(p.x * 1.5 + p.y, p.y * 2.0) - 1.0); }
        void main(){ vec3 a = abs(vP); vec2 q = a.y > max(a.x, a.z) ? vP.xz : a.x > a.z ? vP.zy : vP.xy;
          ${hole ? `float d = 1.0 - vF; float ring = smoothstep(0.42, 0.06, d); float sw = texture2D(uMist, q * 0.5 + uTime * 0.2).z;
          gl_FragColor = vec4(uC * ring * (0.8 + 1.4 * sw) * 1.8 * uA, smoothstep(0.02, 0.3, d) * uA * 0.96 + ring * uA * 0.3);`
            : hold ? `float line = smoothstep(0.1, 0.0, hexes(q * 5.0)); float wave = smoothstep(0.75, 1.0, sin(vP.y * 5.0 - uTime * 2.6));
          float v = (pow(vF, 3.0) * 1.1 + smoothstep(0.9, 1.0, vF) + line * (0.05 + 0.3 * wave + 0.3 * vF * vF) + 0.02) * uA * vN; gl_FragColor = vec4(uC * v * 1.5, v * 0.15);`
              : `float n = texture2D(uMist, q * 0.42 + 0.3).z; float torn = smoothstep(1.0 - uA, 1.15 - uA, n * 0.75 + 0.25);
          float v = (pow(vF, 5.0) * 0.9 + smoothstep(0.86, 0.98, vF) * 0.9) * torn * uA * vN; gl_FragColor = vec4((uC + 0.25 * v) * v * 1.5, 0.0);`} }`,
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
      side: THREE.DoubleSide, uniforms: { ...uniforms, uTime: shared.uTime, uK: { value: 0 }, uR: { value: 0 }, uMist: surfaces.uMist },
      vertexShader: "varying vec3 vW; varying vec2 vU; void main(){ vW = position; vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: `varying vec3 vW; varying vec2 vU; uniform vec3 uC, uP; uniform float uK, uR, uTime; uniform sampler2D uMist; ${body}`,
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
      void main(){ vec2 q = vW.xz - uP.xz; float r = length(q) / uP.y; float px = max(fwidth(r), 0.004);
        // A hard double border says where, a wall of colour that closes in says when.
        float edge = smoothstep(px, 0.0, abs(r - 0.965) - 0.022) + smoothstep(px, 0.0, abs(r - 0.9) - 0.006) * 0.7;
        float a = atan(q.y, q.x); float ticks = step(0.5, fract(a * 3.8197 + uTime * 0.35)) * smoothstep(px, 0.0, abs(r - 0.845) - 0.018) * 0.8;
        float fill = smoothstep(uK + px, uK, r); float front = smoothstep(0.09, 0.0, uK - r) * fill;
        float n = texture2D(uMist, vW.xz * 0.12 + uTime * 0.03).z;
        float blink = uK > 0.75 ? 0.75 + 0.25 * sin(uTime * 34.0) : 1.0;
        float v = (edge + ticks + fill * (0.13 + 0.2 * n * r) + front * 0.75 + 0.05) * step(r, 1.0) * blink; gl_FragColor = vec4(uC * v * 1.35 + front * 0.12, v); }`, delay, 0);
  }

  /** Danger strip: it brightens while it charges, then its front runs from `a` to `b`. */
  strip(a: V3, b: V3, w: number, delay: number, run: number, color: number) {
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    const g = new THREE.PlaneGeometry(w * 2, len, 2, Math.max(2, Math.ceil(len / 1.6))).rotateX(Math.PI / 2).rotateY(yaw).translate((a.x + b.x) / 2, 0, (a.z + b.z) / 2);
    this.danger(this.drape(g, (a.y + b.y) / 2), { uC: { value: new THREE.Color(color) }, uP: { value: new THREE.Vector3(len, w, run) } }, `
      void main(){ float x = abs(vU.x - 0.5) * 2.0; float edge = smoothstep(0.86, 0.9, x);
        float ch = smoothstep(0.16, 0.12, abs(fract(vU.y * uP.x * 0.28 - uTime * 2.2 + x * 0.35) - 0.5)) * 0.42;
        float fill = smoothstep(uK, uK - 0.3, x) * 0.32;
        float gone = uP.z > 0.0 ? smoothstep(uR - 0.02, uR, vU.y) : 1.0 - uR;
        float front = uP.z > 0.0 ? smoothstep(0.07, 0.0, abs(vU.y - uR)) * step(0.001, uR) * 2.0 : 0.0;
        float a = (edge * 0.9 + ch + fill + 0.08) * gone + front; gl_FragColor = vec4(uC * a * 1.2, a); }`, delay, Math.max(run, 0.2));
  }

  /** Burning ground that stays for a while. */
  pool(p: V3, r: number, dur: number, color: number) {
    const g = this.drape(new THREE.RingGeometry(0.01, r, 26, 4).rotateX(-Math.PI / 2).translate(p.x, 0, p.z), p.y);
    this.danger(g, { uC: { value: new THREE.Color(color) }, uP: { value: new THREE.Vector3(p.x, r, p.z) } }, `
      void main(){ float r = length(vW.xz - uP.xz) / uP.y;
        float m = texture2D(uMist, vW.xz * 0.17 + uTime * vec2(0.05, -0.035)).x, k = texture2D(uMist, vW.xz * 0.36 - uTime * vec2(0.03, 0.07)).y, cr = texture2D(uMist, vW.xz * 0.22).w;
        float live = smoothstep(0.0, 0.08, uK) * smoothstep(1.0, 0.8, uK);
        float heat = (1.0 - r * r) * 0.75 + (m + k - 1.0) * 1.5 - (1.0 - live) * 0.9;
        float body = smoothstep(0.0, 0.12, heat), hot = smoothstep(0.35, 0.85, heat);
        vec3 c = mix(uC * vec3(0.6, 0.3, 0.3), uC * 1.3, smoothstep(0.05, 0.4, heat)); c = mix(c, mix(uC, vec3(1.0, 0.93, 0.75), 0.7) * 1.7, max(hot, cr * body * 0.6));
        float rim = smoothstep(0.03, 0.0, abs(r - 0.95)) * live * 0.7;
        gl_FragColor = vec4(c * body * 0.95 + uC * rim, body); }`, dur, 0);
  }

  ring(p: V3, speed: number, max: number, color: number) {
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uC: { value: new THREE.Color(color) }, uA: { value: 1 }, uTime: shared.uTime, uMist: surfaces.uMist },
      vertexShader: "varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: `varying vec2 vU; uniform vec3 uC; uniform float uA, uTime; uniform sampler2D uMist;
        void main(){ float y = vU.y; float n = texture2D(uMist, vec2(vU.x * 9.0, y * 0.35 - uTime * 0.5)).z;
          // Tongues with a hard edge: the crest is what one has to jump over.
          float heat = 1.0 - y * 1.15 + (n - 0.55) * 1.1; float body = smoothstep(0.0, 0.1, heat), hot = smoothstep(0.55, 1.0, heat);
          float v = (body * 0.55 + hot * 0.8 + smoothstep(0.1, 0.04, y) * 0.9) * uA; gl_FragColor = vec4((uC * (0.5 + body) + hot * 0.35) * v * 1.3, v); }`,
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

  /**
   * Three beats: a flash of one frame that says where, a hard-edged ball of fire within the first quarter of a second
   * that says how wide, then smoke and embers that get out of the way.
   */
  explosion(p: V3, r: number, color: number, color2 = 0xffffff, el: Element = "none") {
    const k = r / 5;
    const ground = this.world ? this.world.height(p.x, p.z) : p.y - 9;
    const low = p.y - ground < r * 0.7;
    this.shell(p, r * 0.45, r * 1.02, 0.26, color);
    this.light(p, color, 110 * k + 45, 0.45);
    this.ripple(p, r * 1.5, 0.035 + 0.02 * Math.min(k, 2));
    this.burst(p, { n: 1, color: 0xffffff, color2: color, speed: 0, size: r * 1.7, life: 0.11, drag: 0, shape: SHAPE.glint });
    // Smoke first, so the fire is drawn over it.
    this.burst(p, { n: 6 * k + 4, color: SOOT, color2: 0xa89c9c, speed: 4 * k + 2, up: 2.6, size: 1.7 * k + 0.6, grow: 2.2, life: 1.35, drag: 2.8, add: 0, spread: r * 0.45, shape: SHAPE.puff });
    this.burst(p, { n: 9 * k + 5, color, speed: 9 * k + 3, up: 1.2, size: 1.9 * k + 0.6, grow: 3.4, life: 0.5, drag: 5.5, spread: r * 0.3, shape: SHAPE.fire });
    this.burst(p, { n: 2, color, color2, speed: 1, up: 0.8, size: 2.8 * k + 0.7, grow: 5, life: 0.34, drag: 4, spread: r * 0.12, shape: SHAPE.fire });
    this.burst(p, { n: 20 * k + 9, color: color2, color2: color, speed: 21 * k + 8, size: 0.26, life: 0.5, streak: 1.3, drag: 3.4, gravity: 13 });
    // Big tongues are thrown out first and are gone first.
    this.burst(p, { n: 5 * k + 3, color, color2: 0xffa040, speed: 17 * k + 9, up: 2, size: 1.1 * k + 0.45, grow: -1.2, life: 0.3, streak: 1.6, drag: 5, gravity: 5, shape: SHAPE.leaf });
    // Slow embers keep the place alive after the flash is gone.
    this.burst(p, { n: 9 * k + 4, color: color2, color2: color, speed: 5 * k + 2, up: 5, size: 0.11, life: 1.7, gravity: 5, drag: 1.1, spread: r * 0.3 });
    if (!low) return;
    const g = { x: p.x, y: ground + 0.25, z: p.z };
    const n = Math.round((8 * k + 6) * this.density);
    for (let i = 0; i < n; i++) {
      const a = ((i + Math.random() * 0.6) / n) * TAU;
      this.burst({ x: g.x + Math.cos(a) * r * 0.35, y: g.y, z: g.z + Math.sin(a) * r * 0.35 }, {
        n: 1, color: DUST, color2: SOOT, speed: 0.7, size: 0.6 * k + 0.35, grow: 2.2, life: 0.75, drag: 3.8, add: 0, shape: SHAPE.puff,
        dir: { x: Math.cos(a) * (10 * k + 5), y: 0.5, z: Math.sin(a) * (10 * k + 5) },
      });
    }
    this.mark(p, r * 0.62, decalOf(el), r);
    this.mark(p, r * 1.05, DECAL.wave, r);
    this.shards.spray(g, Math.round(5 * k + 2), SOOT, 7 * k + 4, 0.13 + 0.05 * k);
  }

  death(p: V3, color: number, scale: number) {
    const q = Math.sqrt(scale);
    this.burst(p, { n: 1, color: 0xffffff, color2: color, speed: 0, size: 2.4 * q, life: 0.13, drag: 0, shape: SHAPE.glint });
    this.burst(p, { n: 4 * scale, color: SOOT, color2: color, speed: 2.4, up: 2, size: 0.8 * q, grow: 1.6, life: 0.95, drag: 2.8, add: 0, spread: scale * 0.6, shape: SHAPE.puff });
    this.burst(p, { n: 5 * scale, color, speed: 5, up: 1.6, size: 0.85 * q, grow: 1.8, life: 0.42, drag: 4, spread: scale * 0.4, shape: SHAPE.fire });
    this.burst(p, { n: 12 * scale, color: 0xfff4e0, color2: color, speed: 11, size: 0.18, life: 0.5, streak: 1.2, gravity: 16, drag: 1.8 });
    // The light it had stolen drifts up and away.
    this.burst(p, { n: 5 * q, color: 0xffe9b0, color2: 0xffb45c, speed: 1.2, up: 2.4, size: 0.12, life: 2.2, drag: 0.5, gravity: -1.2, spread: 0.8 * q });
    this.shards.spray(p, Math.round((6 + 4 * scale) * this.density), color, 7 + scale, 0.13 * q);
    this.light(p, color, 26 * scale, 0.25);
    if (scale > 2) {
      this.ripple(p, 4 * q, 0.03);
      this.mark(p, 3 * q, DECAL.wave, 4);
    }
  }

  /** Told where a shot or a blade met something solid, and where something blew up. */
  onSolid: (p: V3, n: V3) => void = () => {};
  onBlast: (p: V3, r: number) => void = () => {};

  /** `power` is 1 for a bullet; a blade in a body is 1.6 and more: a white heart, a star of tongues and light on everything around. */
  impact(p: V3, n: V3, color: number, enemy: boolean, power = 1) {
    if (!enemy) this.onSolid(p, n);
    this.burst(p, { n: 1, color: 0xffffff, color2: color, speed: 0, size: enemy ? 0.75 : 0.5, life: 0.08, drag: 0, shape: SHAPE.glint });
    this.burst(p, { n: enemy ? 6 : 5, color: 0xfff0d0, color2: color, speed: 5.5, size: 0.12, life: 0.24, streak: 1.4, gravity: 12, dir: { x: n.x * 5, y: n.y * 5, z: n.z * 5 } });
    if (enemy) {
      this.burst(p, { n: 3 * power, color, color2: 0xff9a3c, speed: 8 * power, size: 0.28 * power, life: 0.26, streak: 2.2, drag: 6, gravity: 5, shape: SHAPE.leaf, dir: { x: n.x * 2.5, y: n.y * 2.5 + 0.8, z: n.z * 2.5 } });
      if (power < 1.3) return;
      // The heart stands a little towards the hand, or the body would hide it.
      const h = { x: p.x + n.x * 0.5, y: p.y + n.y * 0.5, z: p.z + n.z * 0.5 };
      this.burst(h, { n: 1, color: 0xffffff, color2: color, speed: 0, size: 0.42 * power, life: 0.1, drag: 0 });
      this.burst(h, { n: 4 * power, color: 0xffc070, color2: color, speed: 3, size: 0.05, up: 1.5, life: 0.9, gravity: 5, drag: 1.4 });
      this.light(h, color, 16 * power, 0.22);
      return;
    }
    this.burst(p, { n: 2, color: DUST, speed: 0.8, up: 0.7, size: 0.28, grow: 1.3, life: 0.6, add: 0, shape: SHAPE.puff, dir: { x: n.x * 1.6, y: n.y * 1.6, z: n.z * 1.6 } });
    this.burst(p, { n: 3, color: DUST, color2: SOOT, speed: 3, size: 0.08, life: 0.6, gravity: 16, drag: 0.6, add: 0, shape: SHAPE.shard, dir: { x: n.x * 3, y: n.y * 3 + 1, z: n.z * 3 } });
    this.mark(p, 0.2, DECAL.hole, 0.35);
  }

  /** Every element breaks things in its own way, so that it is known without its colour. */
  element(p: V3, el: Element, r: number) {
    this.onBlast(p, r);
    const color = ELEMENT_COLOR[el];
    const ground = this.world ? this.world.height(p.x, p.z) : p.y - 9;
    const low = p.y - ground < r * 0.7;
    switch (el) {
      case "frost": {
        // Ice stands up out of the ground and falls to pieces.
        this.shell(p, r * 0.4, r, 0.3, color);
        this.light(p, color, 70, 0.5);
        this.ripple(p, r * 1.4, 0.03);
        this.burst(p, { n: 1, color: 0xffffff, color2: color, speed: 0, size: r * 1.5, life: 0.12, drag: 0, shape: SHAPE.glint });
        this.burst(p, { n: 9, color: 0xe8f8ff, color2: 0xa8dcf0, speed: r * 1.7, up: 0.6, size: r * 0.3, grow: 2, life: 0.9, drag: 3.6, add: 0, spread: r * 0.3, shape: SHAPE.puff });
        this.burst(p, { n: 20, color: 0xffffff, color2: 0x8fe8ff, speed: r * 2.6, up: 4, size: 0.2, life: 0.9, gravity: 18, drag: 1, shape: SHAPE.shard, add: 0.5 });
        this.burst(p, { n: 8, color: 0xffffff, color2: 0xbfeaff, speed: 2.5, up: 1, size: 0.3, life: 1.1, drag: 1.4, spread: r, shape: SHAPE.glint });
        if (low) {
          this.spikes.crown({ x: p.x, y: ground, z: p.z }, r, Math.round(7 + r * 1.6), this.world);
          this.mark(p, r * 0.95, DECAL.frost, r);
        }
        return;
      }
      case "void": {
        // Everything falls in, stops for a moment, and is thrown out as a thin ring.
        this.shell(p, r * 0.5, r * 0.18, 0.42, color, false, true);
        this.light(p, color, 80, 0.5);
        this.ripple(p, r * 1.7, -0.06, 0.4);
        for (let i = 0; i < Math.round(26 * this.density); i++) {
          const a = Math.random() * TAU;
          const y = (Math.random() - 0.35) * r;
          const s = r * (0.75 + Math.random() * 0.5);
          this.burst({ x: p.x + Math.cos(a) * s, y: p.y + y, z: p.z + Math.sin(a) * s }, {
            n: 1, color: 0xffd0ff, color2: color, speed: 0, size: 0.24, life: 0.42, streak: 1.6, drag: 0.4,
            dir: { x: -Math.cos(a) * s * 2.6 - Math.sin(a) * r * 1.4, y: -y * 2.6, z: -Math.sin(a) * s * 2.6 + Math.cos(a) * r * 1.4 },
          });
        }
        this.burst(p, { n: 9, color, color2: 0x7a30c0, speed: r * 1.5, size: r * 0.36, grow: 2.4, life: 0.6, drag: 3.5, shape: SHAPE.wisp });
        this.burst(p, { n: 5, color: 0x40305a, color2: SOOT, speed: r * 0.8, up: 0.8, size: r * 0.34, grow: 1.6, life: 1, drag: 2.6, add: 0, shape: SHAPE.puff });
        this.mark(p, r * 0.8, DECAL.void, r);
        this.mark(p, r * 1.05, DECAL.wave, r);
        return;
      }
      case "shock": {
        this.light(p, color, 130, 0.22);
        this.ripple(p, r * 1.4, 0.03);
        this.burst(p, { n: 2, color: 0xffffff, color2: color, speed: 0, size: r * 1.3, life: 0.1, drag: 0, shape: SHAPE.glint });
        const arms = 7;
        for (let i = 0; i < arms; i++) {
          const a = ((i + Math.random() * 0.7) / arms) * TAU;
          const s = r * (0.75 + Math.random() * 0.35);
          const x = p.x + Math.cos(a) * s;
          const z = p.z + Math.sin(a) * s;
          this.lightning(p, { x, y: low && i % 3 ? (this.world?.height(x, z) ?? p.y) + 0.1 : p.y + (Math.random() - 0.2) * r * 0.8, z }, 0xb48bff, 0.12, 0.13 + Math.random() * 0.12);
        }
        this.burst(p, { n: 18, color: 0xffffff, color2: color, speed: r * 4, size: 0.16, life: 0.32, streak: 1.6, drag: 3, gravity: 10 });
        this.burst(p, { n: 5, color: SOOT, color2: 0x8a80a0, speed: 1.6, up: 1.4, size: r * 0.28, grow: 1.4, life: 0.8, drag: 2.6, add: 0, spread: r * 0.5, shape: SHAPE.puff });
        this.mark(p, r * 0.95, DECAL.shock, r);
        return;
      }
      case "light": {
        this.shell(p, r * 0.4, r, 0.28, color);
        this.light(p, color, 130, 0.5);
        this.ripple(p, r * 1.4, 0.03);
        this.burst(p, { n: 2, color: 0xffffff, color2: color, speed: 0, size: r * 1.8, life: 0.16, drag: 0, shape: SHAPE.glint });
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * TAU + Math.random() * 0.3;
          const s = r * (0.45 + Math.random() * 0.45);
          const x = p.x + Math.cos(a) * s;
          const z = p.z + Math.sin(a) * s;
          this.beam({ x, y: p.y - 0.8, z }, { x: x + Math.cos(a) * 0.3, y: p.y + r * (0.7 + Math.random() * 0.9), z: z + Math.sin(a) * 0.3 }, 0xffe6a0, 0.16, 0.28 + Math.random() * 0.2);
        }
        this.burst(p, { n: 12, color: 0xffffff, color2: 0xffe08a, speed: r * 1.2, up: 2.5, size: 0.34, life: 0.8, drag: 2, spread: r * 0.6, shape: SHAPE.glint });
        this.burst(p, { n: 14, color: 0xfff6d8, color2: color, speed: r * 3, size: 0.18, life: 0.4, streak: 1.2, drag: 3 });
        this.mark(p, r * 0.9, DECAL.star, r);
        return;
      }
      case "fire":
      case "none":
        this.explosion(p, r, color, 0xfff2c8, el);
        return;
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
        n: 1, color: 0xffa838, color2: 0xff6a1e, speed: w, size: 0.24, grow: 4.4, life: 0.46, drag: 0.9, shape: SHAPE.fire,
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
    this.shards.spray({ ...p, y: p.y + 0.3 }, Math.round(12 * this.density), DUST, 11, 0.2);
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
      this.ext[k * 3 + 1] = f;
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
    this.spikes.update(dt);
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
    this.spikes.clear();
  }

  dispose(scene: THREE.Scene) {
    this.clear();
    for (const m of this.kept) {
      leave(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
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
    this.spikes.dispose();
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
