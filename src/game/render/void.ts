import * as THREE from "three";
import { makeRng, range, TAU, type Rng } from "../core/util";
import { beltAt, beltOf } from "../data/belts";
import { CELL, type World } from "../world/world";
import { staticMesh } from "./assets";
import { shared, SURF_PARS } from "./materials";
import { SURF, surfaces } from "./surface";
import type { Quality } from "./env";

/** How thick the ground of each belt is, in metres. */
const THICK = [1.5, 0.42, 0.95, 0.3] as const;
const NOISE = `
  float vh(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(vh(i), vh(i + vec2(1, 0)), f.x), mix(vh(i + vec2(0, 1)), vh(i + 1.0), f.x), f.y); }
  float vf(vec2 p){ return vn(p) * 0.55 + vn(p * 2.1 + 7.0) * 0.28 + vn(p * 4.3 + 3.0) * 0.17; }
  // A line of width w around zero, as sharp as the pixels allow.
  float ln(float d, float w){ float a = fwidth(d) + 0.0001; return 1.0 - smoothstep(w, w + a, abs(d)); }
  float star(vec2 p, float r, float n, float m){ float an = 3.14159 / n, en = 3.14159 / m; vec2 acs = vec2(cos(an), sin(an)), ecs = vec2(cos(en), sin(en));
    float bn = mod(atan(p.x, p.y), 2.0 * an) - an; p = length(p) * vec2(cos(bn), abs(sin(bn))); p -= r * acs; p += ecs * clamp(-dot(p, ecs), 0.0, r * acs.y / ecs.y); return length(p) * sign(p.x); }`;

/**
 * What the ground is made of, belt by belt. Reads: `p` metres of the world, `q` metres of the hall it belongs to and `R` the size of that hall (0 on a road),
 * `e` metres to the edge. Writes: `col`, `rough`, `metal`, `tilt` of the surface, `shine` of its own, `wet` as a share of a mirror.
 */
const FLOORS = [
  // Iron decks: riveted plates, treads, gratings over an ember deep below, and soot that has fallen on all of it.
  `vec2 g = vec2(p.x / 2.6, p.y / 1.3); g.x += 0.5 * step(1.0, mod(floor(g.y), 2.0)); vec2 id = floor(g), f = (fract(g) - 0.5) * vec2(2.6, 1.3);
   float own = vh(id), edge = min(1.3 - abs(f.x), 0.65 - abs(f.y));
   float seam = 1.0 - smoothstep(0.012, 0.045, edge);
   vec2 rv = vec2(mod(f.x + 0.2166, 0.4333) - 0.2166, abs(f.y) - 0.55); float rivet = 1.0 - smoothstep(0.03, 0.045, length(rv));
   vec2 tr = fract((p + vec2(p.y, -p.x)) * 3.2) - 0.5; float turn = step(0.5, fract(dot(floor((p + vec2(p.y, -p.x)) * 3.2), vec2(0.5))));
   tr = turn > 0.5 ? tr.yx : tr; float tread = (1.0 - smoothstep(0.7, 1.0, length(tr / vec2(0.11, 0.38)))) * step(0.4, own) * step(own, 0.8);
   float grate = step(0.86, own) * smoothstep(0.1, 0.13, edge); float slot = grate * smoothstep(0.018, 0.03, abs(fract(f.x * 7.0) - 0.5) / 7.0 * 1.0) * step(0.03, abs(fract(f.y * 1.6) - 0.5));
   float rust = smoothstep(0.42, 0.72, vf(p * 0.55 + own)); float soot = smoothstep(0.38, 0.62, vf(p * 0.22 + 40.0) + (fine.w - 0.5) * 0.25);
   col = mix(vec3(0.105, 0.108, 0.118), vec3(0.24, 0.105, 0.045), rust * 0.85) * (0.72 + own * 0.5) * (0.7 + fine.z * 0.6);
   col *= 1.0 - seam * 0.8; col += (rivet + tread * 0.6) * vec3(0.09, 0.08, 0.075) * (1.0 - soot);
   col = mix(col, vec3(0.02, 0.019, 0.02), slot); col = mix(col, vec3(0.03, 0.028, 0.03) * (0.7 + fine.w), soot * 0.88 * (1.0 - slot));
   float lip = smoothstep(0.42, 0.3, e); col = mix(col, vec3(0.2, 0.15, 0.11) * (0.6 + fine.w * 0.7), lip * 0.8); col *= 1.0 - ln(e - 0.42, 0.02) * 0.7;
   metal = (1.0 - rust * 0.7) * (1.0 - soot) * 0.75; rough = mix(0.42, 0.95, max(rust, soot)); tilt = (fine.xy - 0.5) * 0.7 + rv * rivet * 6.0 * (1.0 - soot) + tr * tread * 1.2;
   shine = eye * slot * (0.35 + 0.65 * vn(p * 0.1 + uTime * 0.05)) * 0.4;`,
  // Porcelain: glaze with a net of cracks, cobalt around the rim and a flower in the middle of every plate, black water in the hollows.
  `float worn = vf(p * 0.35 + 11.0), r = length(q), a = atan(q.y, q.x);
   vec2 c = p * 2.7, ci = floor(c), cf = fract(c); float d1 = 9.0, d2 = 9.0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 o = vec2(x, y); vec2 s = o + vec2(vh(ci + o), vh(ci + o + 9.0)) - cf; float d = dot(s, s); if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; }
   float net = (1.0 - smoothstep(0.0, 0.03, sqrt(d2) - sqrt(d1))) * smoothstep(0.4, 0.62, worn) * 0.75;
   col = mix(vec3(0.42, 0.56, 0.62), vec3(0.24, 0.35, 0.40), smoothstep(0.35, 0.8, vf(p * 0.16))) * (0.8 + fine.z * 0.35);
   float ink = max(ln(e - 0.5, 0.09), ln(e - 0.78, 0.025)); ink = max(ink, ln(e - 1.25, 0.16) * smoothstep(0.0, 0.5, sin(p.x * 5.0) * sin(p.y * 5.0)));
   if (R > 0.0) { float k = r / R; float petal = abs(cos(a * 4.0)); float leaf = abs(cos(a * 8.0 + 0.4));
     ink = max(ink, max(ln(k - 0.16 - 0.26 * petal, 0.012), step(k, 0.15 + 0.26 * petal) * step(0.12, k) * (0.35 + 0.4 * step(0.5, fract(k * 26.0)))));
     ink = max(ink, max(ln(k - 0.52, 0.012), ln(k - 0.56, 0.004))); ink = max(ink, ln(k - 0.64 - 0.07 * leaf, 0.008)); }
   ink *= smoothstep(0.85, 0.5, worn + (fine.w - 0.5) * 0.3);
   col = mix(col, vec3(0.008, 0.045, 0.21), ink * 0.96); col = mix(col, vec3(0.025, 0.04, 0.045), net);
   float grime = smoothstep(0.55, 0.8, vf(p * 0.5 + 60.0)); col = mix(col, vec3(0.05, 0.075, 0.075), grime * 0.75); col *= mix(0.35, 1.0, smoothstep(0.0, 0.22, e));
   rough = mix(0.16, 0.55, max(grime, net)); metal = 0.0; tilt = (fine.xy - 0.5) * 0.12 * (1.0 + grime * 3.0);
   wet = smoothstep(0.52, 0.66, vf(p * 0.12 + 80.0)); col *= 1.0 - wet * 0.45; rough = mix(rough, 0.05, wet); tilt *= 1.0 - wet; wet = 0.25 + wet * 0.6;`,
  // Boards of a nursery nobody left: gaps, nails, a carpet with a moon and stars that still remember the light.
  `float row = floor(q0.y / 0.42), shift = vh(vec2(row, 3.0)) * 4.0, len = 3.7; float col_ = floor((q0.x + shift) / len); vec2 f = vec2(mod(q0.x + shift, len), mod(q0.y, 0.42));
   float own = vh(vec2(row, col_)); float gap = max(1.0 - smoothstep(0.008, 0.022, min(f.y, 0.42 - f.y)), 1.0 - smoothstep(0.008, 0.02, min(f.x, len - f.x)));
   float ring = vf(vec2(q0.x * 0.7 + own * 30.0, q0.y * 9.0 + own * 11.0)); float line_ = abs(fract(ring * 7.0) - 0.5) * 2.0;
   float nail = 1.0 - smoothstep(0.014, 0.022, length(vec2(min(f.x, len - f.x) - 0.09, abs(f.y - 0.21) - 0.12)));
   col = mix(vec3(0.135, 0.10, 0.155), vec3(0.24, 0.17, 0.20), own) * (0.62 + 0.45 * line_) * (0.75 + fine.z * 0.5);
   float paint = smoothstep(0.48, 0.6, vf(p * 0.4 + own * 0.6 + 20.0)); col = mix(col, vec3(0.20, 0.16, 0.34) * (0.7 + fine.w * 0.6), paint * 0.6);
   col *= 1.0 - gap * 0.88; col = mix(col, vec3(0.03), nail); rough = 0.78; metal = 0.0; tilt = (fine.xy - 0.5) * 0.5 + vec2(0.0, (f.y - 0.21) * 0.35);
   if (R > 0.0) { float r = length(q), a = atan(q.y, q.x), W = R * 0.66; float fringe = W + 0.22 * step(0.5, fract(a * W * 1.6)); float rug = step(r, fringe);
     if (rug > 0.5) { float k = r / W; vec3 deep = vec3(0.075, 0.045, 0.16), gold = vec3(0.34, 0.24, 0.09), rose = vec3(0.20, 0.07, 0.13);
       vec3 w = mix(deep, rose, step(0.74, k) * step(k, 0.9)); w = mix(w, gold, max(max(ln(k - 0.74, 0.008), ln(k - 0.9, 0.008)), step(1.0, k)));
       float sec = 6.28318 / 12.0; float aa = mod(a + sec * 0.5, sec) - sec * 0.5; vec2 s = r * vec2(cos(aa), sin(aa)) - vec2(W * 0.82, 0.0); w = mix(w, gold, step(star(s.yx, W * 0.055, 5.0, 2.6), 0.0));
       float moon = max(length(q) - W * 0.36, W * 0.33 - length(q - vec2(W * 0.17, W * 0.04))); w = mix(w, gold * 1.2, step(moon, 0.0));
       vec2 h = q - vec2(W * 0.2, W * 0.03); w = mix(w, gold * 1.2, step(star(h, W * 0.1, 5.0, 2.6), 0.0));
       w *= (0.65 + 0.35 * sin(q.x * 60.0) * sin(q.y * 60.0)) * (0.7 + fine.w * 0.5); float bald = smoothstep(0.62, 0.72, vf(p * 0.45 + 5.0)); col = mix(w, col, bald * 0.85); rough = mix(1.0, rough, bald); tilt = mix((fine.xy - 0.5) * 0.9, tilt, bald); } }
   vec2 sc = floor(p / 3.1); float sp = vh(sc + 21.0); vec2 so = (fract(p / 3.1) - 0.5) * 3.1 - (vec2(vh(sc + 1.0), vh(sc + 2.0)) - 0.5) * 1.8; float sa = sp * 40.0; so = mat2(cos(sa), sin(sa), -sin(sa), cos(sa)) * so;
   float sd = star(so, 0.13 + 0.12 * vh(sc + 4.0), 5.0, 2.6); float lit = step(0.7, sp) * smoothstep(0.4, 1.2, e); col = mix(col, vec3(0.5, 0.46, 0.3), lit * step(sd, 0.0));
   shine = lit * (step(sd, 0.0) * 0.5 + 0.1 * exp(-max(sd, 0.0) * 9.0)) * (0.35 + 0.65 * vn(vec2(uTime * 0.22, sp * 90.0))) * vec3(1.0, 0.86, 0.5) * 0.55;`,
  // Nothing: black glass that shows whoever stands on it, and a white line where it ends.
  `float veil = vf(p * 0.12 + 5.0); vec2 g = abs(fract(p / 4.0 + 0.5) - 0.5) * 4.0; float grid = max(ln(g.x, 0.008), ln(g.y, 0.008));
   col = vec3(0.012, 0.012, 0.015) * (0.6 + veil); rough = 0.09 + 0.12 * veil; metal = 0.0; tilt = vec2(0.0); wet = 0.92;
   shine = vec3(0.9, 0.93, 1.0) * (ln(e - 0.1, 0.035) * 0.55 + 0.045 * exp(-max(e, 0.0) * 5.0) + grid * 0.012);
   if (R > 0.0) { float r = length(q); shine += vec3(0.9, 0.93, 1.0) * (ln(r - R * 0.6, 0.012) * 0.16 + ln(r - R * 0.64, 0.05) * 0.05); }`,
] as const;
/** The sides: `h` is 0 on top and 1 at the bottom, `u` metres along. */
const SIDES = [
  `col = vec3(0.09, 0.07, 0.06) * (0.6 + 0.6 * vf(vec2(u * 1.4, h * 3.0))); col *= 0.45 + 0.55 * step(0.12, abs(fract(u / 1.3) - 0.5) * 2.0); col += vec3(0.07, 0.06, 0.05) * (step(h, 0.12) + step(0.88, h)); rough = 0.7; metal = 0.45;`,
  `col = mix(vec3(0.5, 0.56, 0.56), vec3(0.16, 0.2, 0.21), h * 0.9); col = mix(col, vec3(0.02, 0.075, 0.19), ln(h - 0.35, 0.09)); rough = 0.2; metal = 0.0;`,
  `float b = vh(vec2(floor(u / 0.42), 2.0)); col = vec3(0.15, 0.11, 0.13) * (0.5 + 0.8 * b); col *= step(b * 0.55, 1.0 - h * 0.6) * step(0.06, abs(fract(u / 0.42) - 0.5) + 0.03); col = mix(col, vec3(0.05, 0.035, 0.06), step(0.45, h)); rough = 0.9; metal = 0.0;`,
  `col = vec3(0.01); rough = 0.2; metal = 0.0; shine = vec3(0.9, 0.93, 1.0) * (1.0 - smoothstep(0.0, 0.35, h)) * 0.25;`,
] as const;

/** The dark itself: there is always a little something in it. `y` is the height of the look, `d` the look. */
const DARK = [
  // Far below somebody still keeps a fire, and smoke hides it.
  `float s = vf(d.xz / (0.25 + abs(y)) * 1.7 + vec2(uTime * 0.012, 0.0)); c = vec3(0.26, 0.070, 0.014) * smoothstep(0.02, -0.9, y) * (0.2 + s * s * 2.4);
   c += vec3(0.050, 0.019, 0.007) * smoothstep(0.55, 0.0, abs(y + 0.05)) * smoothstep(0.3, 0.8, vf(normalize(d.xz + 0.0001) * 2.2 + vec2(y * 2.0, y * 2.4 - uTime * 0.02)));`,
  // A cold haze lies on the water.
  `float s = vf(normalize(d.xz + 0.0001) * 2.6 + vec2(y * 5.0 + uTime * 0.008, y * 4.0)); c = vec3(0.007, 0.034, 0.036) * exp(-abs(y) * 7.0) * (0.35 + s) + vec3(0.0, 0.004, 0.005) * smoothstep(0.7, 0.0, y);`,
  // The sky has fallen: the stars lie below.
  `float s = vf(d.xz / (0.35 + abs(y)) * 1.5 + 9.0); c = mix(vec3(0.004, 0.002, 0.010), vec3(0.030, 0.012, 0.060) * (0.3 + s * s * 2.2), smoothstep(0.35, -0.6, y));
   vec2 g = vec2(atan(d.z, d.x) * 188.0 / 6.28318, y * 34.0), id = floor(g); float r = vh(id); vec2 o = vec2(vh(id + 3.0), vh(id + 7.0)) * 0.7 + 0.15; float low = smoothstep(0.12, -0.25, y);
   c += vec3(1.0, 0.88, 0.62) * smoothstep(0.075, 0.0, length((fract(g) - o) * vec2(sqrt(max(1.0 - y * y, 0.02)), 1.0))) * step(0.8, r) * low * (0.3 + 0.7 * sin(uTime * (0.4 + r) + r * 80.0) * 0.5 + 0.35) * 0.55;`,
  `c = vec3(0.0);`,
] as const;

/** A shape as big as a mountain, seen only by its rim. */
interface Giant { model: string; x: number; y: number; z: number; size: number; yaw: number; pitch?: number; roll?: number; sway?: number; color: number; rim: number; heart?: number }

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** Everything of an abyss floor that is not a thing to touch: the ground that hangs in the dark, and what the dark holds. */
export class Void {
  readonly group = new THREE.Group();
  private readonly own: { dispose(): void }[] = [];
  private readonly belt: number;
  private readonly eye: THREE.Color;
  private readonly moving: { o: THREE.Object3D; y: number; t: number; sway: number; yaw: number }[] = [];
  private readonly drift: { mesh: THREE.InstancedMesh; at: THREE.Vector3[]; turn: THREE.Vector3[]; size: THREE.Vector3[]; /** Hangs on a thread: only turns. */ still?: boolean }[] = [];
  private readonly dome: THREE.Mesh;
  private slit: THREE.ShaderMaterial | null = null;
  private readonly places: readonly { k: string; x: number; z: number; r: number; h: number }[];
  /** Where the way leads, seen from its start. */
  private readonly ahead: THREE.Vector3;

  constructor(private readonly world: World, private readonly q: Quality) {
    this.belt = beltAt(world.level.depth ?? 1);
    this.eye = new THREE.Color(beltOf(world.level.depth ?? 1).eye);
    // A world that came over the network knows only its things, not the plan.
    this.places = world.places?.length ? world.places : world.pois.map((p) => ({ k: "spot", x: p.x, z: p.z, r: 8, h: p.y }));
    this.ahead = V(world.arena.x - world.spawn.x, 0, world.arena.z - world.spawn.z).normalize();
    this.dome = this.sky();
    this.floor();
    const rng = makeRng(world.seed ^ 0x51ed ^ (world.level.depth ?? 0));
    [this.snuffery, this.moat, this.nursery, this.nothing][this.belt].call(this, rng);
  }

  private keep<T extends { dispose(): void }>(d: T): T {
    this.own.push(d);
    return d;
  }

  private sky() {
    const m = this.keep(new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { uTime: shared.uTime },
      vertexShader: "varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w * 0.99999; }",
      fragmentShader: `varying vec3 vD; uniform float uTime; ${NOISE}
        void main(){ vec3 d = normalize(vD), c = vec3(0.0); float y = d.y; ${DARK[this.belt]}
          // Dark colours step visibly without a little dust.
          c += (vh(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * 0.0018; gl_FragColor = vec4(max(c, 0.0), 1.0); }`,
    }));
    const mesh = new THREE.Mesh(this.keep(new THREE.SphereGeometry(600, 40, 28)), m);
    mesh.frustumCulled = false;
    mesh.renderOrder = -10;
    this.group.add(mesh);
    return mesh;
  }

  /** The ground is cut exactly where the feet lose it, then given sides and a bottom. */
  private floor() {
    const w = this.world;
    const { heights, edge, grid, half } = w;
    if (!edge) return;
    const deep = THICK[this.belt];
    const pos: number[] = [];
    const nor: number[] = [];
    const info: number[] = [];
    const home: number[] = [];
    type P = { x: number; z: number; h: number; e: number };
    const nearest = (x: number, z: number) => this.places.reduce((a, p) => { const d = Math.hypot(p.x - x, p.z - z) - p.r; return d < a.d ? { d, p } : a; }, { d: 1.5, p: null as (typeof this.places)[number] | null }).p;
    const n = V();
    const put = (p: P, y: number, side: number, u: number, nx: number, ny: number, nz: number, o: (typeof this.places)[number] | null) => {
      pos.push(p.x, y, p.z);
      nor.push(nx, ny, nz);
      info.push(p.e, side, u);
      home.push(o ? p.x - o.x : 0, o ? p.z - o.z : 0, o ? o.r : 0);
    };
    const tri = (a: P, b: P, c: P) => {
      const inside = [a, b, c].filter((p) => p.e >= 0).length;
      if (!inside) return;
      const out: P[] = [];
      const cut: P[] = [];
      for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
        if (p.e >= 0) out.push(p);
        if (p.e >= 0 !== q.e >= 0) {
          const t = p.e / (p.e - q.e);
          const m = { x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t, h: p.h + (q.h - p.h) * t, e: 0 };
          out.push(m);
          cut.push(m);
        }
      }
      n.set((b.h - a.h) * (c.z - a.z) - (b.z - a.z) * (c.h - a.h), (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z), (b.x - a.x) * (c.h - a.h) - (b.h - a.h) * (c.x - a.x)).normalize();
      if (n.y < 0) n.negate();
      const o = nearest((a.x + b.x + c.x) / 3, (a.z + b.z + c.z) / 3);
      for (let i = 1; i < out.length - 1; i++) {
        for (const p of [out[0], out[i], out[i + 1]]) put(p, p.h, 0, 0, n.x, n.y, n.z, o);
        for (const p of [out[0], out[i + 1], out[i]]) put(p, p.h - deep, 1, p.x + p.z, 0, -1, 0, null);
      }
      if (cut.length < 2) return;
      let [s, t] = cut;
      // The side looks away from the ground that is left.
      const mid = out.reduce((v, p) => ({ x: v.x + p.x / out.length, z: v.z + p.z / out.length }), { x: 0, z: 0 });
      let nx = t.z - s.z;
      let nz = s.x - t.x;
      if (nx * (mid.x - s.x) + nz * (mid.z - s.z) > 0) {
        [s, t] = [t, s];
        nx = -nx;
        nz = -nz;
      }
      const l = Math.hypot(nx, nz) || 1;
      const along = (p: P) => (p.x * -nz + p.z * nx) / l;
      const wall = [[s, 0], [s, 1], [t, 0], [t, 0], [s, 1], [t, 1]] as const;
      for (const [p, low] of wall) put(p, p.h - low * deep, low + 0.001, along(p), nx / l, 0, nz / l, null);
    };
    const at = (i: number, j: number): P => ({ x: i * CELL - half, z: j * CELL - half, h: heights[j * grid + i], e: edge[j * grid + i] });
    for (let j = 0; j < grid - 1; j++) {
      for (let i = 0; i < grid - 1; i++) {
        const k = j * grid + i;
        if (edge[k] < 0 && edge[k + 1] < 0 && edge[k + grid] < 0 && edge[k + grid + 1] < 0) continue;
        const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)];
        tri(a, c, b);
        tri(b, c, d);
      }
    }
    const g = this.keep(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("aInfo", new THREE.Float32BufferAttribute(info, 3));
    g.setAttribute("aHome", new THREE.Float32BufferAttribute(home, 3));
    const mesh = new THREE.Mesh(g, this.paving());
    mesh.receiveShadow = this.q.shadow > 0;
    mesh.castShadow = false;
    this.group.add(mesh);
  }

  private paving() {
    const fine = this.q.detail && !!surfaces.uSurf.value;
    const m = this.keep(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }));
    m.customProgramCacheKey = () => `void${this.belt}${fine}`;
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uTime: shared.uTime, uClock: shared.uTime, uSurf: surfaces.uSurf, uEye: { value: this.eye } });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", "#include <common>\nattribute vec3 aInfo, aHome; varying vec3 vInfo, vHome, vAt;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvInfo = aInfo; vHome = aHome; vAt = (modelMatrix * vec4(position, 1.0)).xyz;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>
          ${fine ? SURF_PARS : ""} varying vec3 vInfo, vHome, vAt; uniform float uTime; uniform vec3 uEye; ${NOISE}`)
        .replace("#include <color_fragment>", `
          vec3 col = vec3(0.1), shine = vec3(0.0), eye = uEye; vec2 tilt = vec2(0.0); float rough = 0.8, metal = 0.0, wet = 0.0;
          bool top = vInfo.y <= 0.0;
          if (top) { vec2 p = vAt.xz, q = vHome.xy, q0 = vAt.xz; float R = vHome.z, e = vInfo.x;
            vec4 fine = ${fine ? `mix(texture(uSurf, vec3(p * 0.31, ${SURF.grain}.0)), texture(uSurf, vec3(p.yx * 0.11, ${SURF.grain}.0)), 0.4)` : "vec4(0.5, 0.5, 0.5, vn(p * 3.0))"};
            ${FLOORS[this.belt]} }
          else { float h = vInfo.y, u = vInfo.z; ${SIDES[this.belt]} }
          diffuseColor.rgb = col;`)
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = rough;")
        .replace("#include <metalnessmap_fragment>", "float metalnessFactor = metal;")
        .replace("#include <normal_fragment_maps>", `if (top) { vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz); normal = normalize((viewMatrix * vec4(normalize(wn + vec3(tilt.x, 0.0, tilt.y)), 0.0)).xyz); }`)
        .replace("#include <aomap_fragment>", "reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(1.0));")
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += shine;")
        // The rest of the opacity says how much of the scene the point mirrors.
        .replace("#include <dithering_fragment>", "#include <dithering_fragment>\ngl_FragColor.a = 1.0 - wet * (1.0 - fogF);");
    };
    return m;
  }

  /** Shapes in the distance. No light reaches them: only their edge can be told from the dark. */
  private giants(list: Giant[]) {
    for (const o of list) {
      const { geometry } = staticMesh(o.model);
      geometry.computeBoundingBox();
      const box = geometry.boundingBox ?? new THREE.Box3();
      const size = box.getSize(V());
      const c = box.getCenter(V());
      geometry.translate(-c.x, -c.y, -c.z);
      const k = o.size / Math.max(size.x, size.y, size.z, 0.01);
      const m = this.keep(new THREE.ShaderMaterial({
        fog: false, uniforms: { uTime: shared.uTime, uC: { value: new THREE.Color(o.color) }, uK: { value: o.rim }, uT: { value: o.x }, uBelow: { value: this.belt === 0 ? 1 : this.belt === 2 ? 0.7 : 0 } },
        vertexShader: "varying vec3 vN, vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * w; }",
        fragmentShader: `varying vec3 vN, vW; uniform float uTime, uK, uT, uBelow; uniform vec3 uC;
          void main(){ vec3 n = normalize(vN), v = normalize(cameraPosition - vW); float rim = pow(1.0 - abs(dot(n, v)), 2.6);
            float side = mix(0.35 + 0.65 * max(0.0, dot(n, normalize(vec3(sin(uT), 0.35, cos(uT))))), 0.15 + 0.85 * max(0.0, -n.y), uBelow);
            gl_FragColor = vec4(uC * (rim * 0.8 + 0.12) * side * uK * (0.8 + 0.2 * sin(uTime * 0.21 + uT)), 1.0); }`,
      }));
      const mesh = new THREE.Mesh(this.keep(geometry), m);
      const tilt = new THREE.Group();
      mesh.scale.setScalar(k);
      mesh.rotation.set(o.pitch ?? 0, 0, o.roll ?? 0);
      tilt.add(mesh);
      tilt.position.set(o.x, o.y, o.z);
      tilt.rotation.y = o.yaw;
      this.group.add(tilt);
      if (o.sway) this.moving.push({ o: tilt, y: o.y, t: o.x + o.z, sway: o.sway, yaw: o.yaw });
      if (o.heart) this.sparks([V(o.x, o.y, o.z)], o.heart, o.size * 0.16, 0.35);
    }
  }

  /** Lights so small that they show only where they are. They are seen through any dark. */
  private sparks(at: THREE.Vector3[], color: number, size: number, power: number, drift = 0) {
    if (!at.length) return;
    const g = this.keep(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.Float32BufferAttribute(at.flatMap((p) => p.toArray()), 3));
    const pts = new THREE.Points(g, this.keep(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, uniforms: { uTime: shared.uTime, uC: { value: new THREE.Color(color) }, uS: { value: size }, uK: { value: power }, uD: { value: drift } },
      vertexShader: `uniform float uTime, uS, uD; varying float vA; void main(){ vec3 p = position; float o = fract(p.x * 7.31 + p.z * 3.77);
        p += vec3(sin(uTime * 0.13 + o * 40.0), 0.12 * sin(uTime * 0.7 + o * 9.0), cos(uTime * 0.11 + o * 70.0)) * uD; vec4 mv = modelViewMatrix * vec4(p, 1.0); float d = length(mv.xyz);
        vA = (0.55 + 0.45 * sin(uTime * (0.7 + o * 2.3) + o * 60.0) * sin(uTime * 0.37 + o * 11.0)) * exp(-d / 150.0) * smoothstep(1.0, 5.0, d); gl_PointSize = clamp(uS * 900.0 / d, 1.5, 420.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: "uniform vec3 uC; uniform float uK; varying float vA; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = (pow(max(1.0 - d, 0.0), 3.0) * 0.5 + smoothstep(0.22, 0.05, d)) * vA * uK; gl_FragColor = vec4(uC * a, a); }",
    })));
    pts.frustumCulled = false;
    pts.renderOrder = 3;
    this.group.add(pts);
  }

  /** Broken pieces that have not finished falling. */
  private debris(rng: Rng, n: number, geometry: THREE.BufferGeometry, material: THREE.Material, size: (rng: Rng) => THREE.Vector3) {
    const at: THREE.Vector3[] = [];
    const { edge, grid, half } = this.world;
    if (!edge) return;
    for (let i = 0; i < n * 60 && at.length < n; i++) {
      const p = this.places[Math.floor(rng() * this.places.length)];
      const a = rng() * TAU;
      const d = p.r + range(rng, 1, 12);
      const x = p.x + Math.cos(a) * d;
      const z = p.z + Math.sin(a) * d;
      const e = edge[Math.round((z + half) / CELL) * grid + Math.round((x + half) / CELL)] ?? 0;
      if (e > -2.6) continue;
      at.push(V(x, p.h + range(rng, -7, 3.5), z));
    }
    const mesh = this.keep(new THREE.InstancedMesh(this.keep(geometry), this.keep(material), Math.max(1, at.length)));
    mesh.count = at.length;
    mesh.frustumCulled = false;
    mesh.receiveShadow = this.q.shadow > 0;
    this.group.add(mesh);
    this.drift.push({ mesh, at, turn: at.map(() => V(rng() * TAU, rng() * TAU, range(rng, -0.16, 0.16))), size: at.map(() => size(rng)) });
  }

  /** Points where a hall ends, seen from its middle. */
  private rims(p: { x: number; z: number; r: number }, n: number, turn: number, back = 0.5) {
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < n; i++) {
      const a = turn + (i / n) * TAU;
      for (let d = p.r * 0.7; d < p.r * 1.5; d += 0.4) {
        const x = p.x + Math.cos(a) * d;
        const z = p.z + Math.sin(a) * d;
        if (this.world.height(x, z) > -3) continue;
        const k = d - 0.4 - back;
        const [ex, ez] = [p.x + Math.cos(a) * k, p.z + Math.sin(a) * k];
        out.push(V(ex, this.world.height(ex, ez), ez));
        break;
      }
    }
    return out;
  }

  /** Chains hold every deck. Nobody has seen what holds the chains. */
  private snuffery(rng: Rng) {
    const links: THREE.Matrix4[] = [];
    const Q = new THREE.Quaternion();
    const one = V(1, 1, 1);
    const hang = (from: THREE.Vector3, to: THREE.Vector3) => {
      const dir = to.clone().sub(from);
      const len = dir.length();
      dir.normalize();
      const lean = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir);
      for (let s = 0, i = 0; s < len; s += 0.86, i++) links.push(new THREE.Matrix4().compose(from.clone().addScaledVector(dir, s), Q.copy(lean).multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), i % 2 ? Math.PI / 2 : 0)), one));
    };
    const embers: THREE.Vector3[] = [];
    for (const p of this.places) {
      const corner = this.rims(p, 4, rng() * TAU, 0.35);
      for (const c of corner) hang(c, V(c.x + (p.x - c.x) * 0.1, c.y + 46, c.z + (p.z - c.z) * 0.1));
      embers.push(...this.rims(p, 5, rng() * TAU, 0.3).map((v) => v.setY(v.y + 0.25)));
    }
    const dead: Giant[] = [];
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * TAU + rng();
      const d = i < 4 ? range(rng, 6, 34) : range(rng, 105, 170);
      const size = i < 4 ? range(rng, 9, 15) : range(rng, 26, 60);
      const p = V(Math.cos(a) * d, i < 4 ? range(rng, 38, 58) : range(rng, -30, 48), Math.sin(a) * d);
      dead.push({ model: "lamp", x: p.x, y: p.y, z: p.z, size, yaw: rng() * TAU, roll: Math.PI + range(rng, -0.1, 0.1), color: 0xff7a34, rim: i < 4 ? 0.5 : 0.6, sway: 0.03, heart: i % 3 === 0 ? 0xff5a1c : undefined });
      hang(V(p.x, p.y + size * 0.48, p.z), V(p.x, p.y + size * 0.48 + 40, p.z));
    }
    dead.push({ model: "boiler", x: 0, y: -62, z: 0, size: 74, yaw: rng() * TAU, color: 0xff6a24, rim: 0.4 }, { model: "gear", x: 96, y: -44, z: 60, size: 80, yaw: 1, pitch: 1.1, color: 0xff6a24, rim: 0.4 }, { model: "gear", x: -110, y: -30, z: -50, size: 60, yaw: 2, pitch: 0.7, color: 0xff6a24, rim: 0.4 });
    this.giants(dead);
    const torus = new THREE.TorusGeometry(0.34, 0.085, 5, 9);
    torus.scale(0.72, 1.45, 1);
    const chain = this.keep(new THREE.InstancedMesh(this.keep(torus), this.keep(new THREE.MeshStandardMaterial({ color: 0x4a3f3a, metalness: 0.6, roughness: 0.5 })), links.length));
    links.forEach((m, i) => chain.setMatrixAt(i, m));
    chain.frustumCulled = false;
    this.group.add(chain);
    this.sparks(embers, 0xff6a20, 0.5, 1);
    this.debris(rng, 46, new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x3a302a, metalness: 0.5, roughness: 0.65 }), (r) => V(range(r, 0.4, 2.2), 0.06, range(r, 0.3, 1.2)));
  }

  /** Black water without a shore, and those who were laid in it. */
  private moat(rng: Rng) {
    const level = Math.min(...this.places.map((p) => p.h)) - 1.7;
    const m = this.keep(new THREE.ShaderMaterial({
      fog: false, uniforms: { uTime: shared.uTime, uMist: surfaces.uMist, uEye: { value: this.eye }, uBot: { value: this.lamp } },
      vertexShader: "varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
      fragmentShader: `varying vec3 vW; uniform float uTime; uniform sampler2D uMist; uniform vec3 uEye; uniform vec4 uBot; ${NOISE}
        void main(){ vec2 p = vW.xz; vec3 v = cameraPosition - vW; float d = length(v); v /= d;
          vec2 r = (texture2D(uMist, p * 0.045 + uTime * 0.006).xy + texture2D(uMist, p.yx * 0.11 - uTime * 0.011).xy - 1.0) * 0.2 / (1.0 + d * 0.02);
          vec3 n = normalize(vec3(r.x, 1.0, r.y)); float skim = pow(1.0 - max(dot(n, v), 0.0), 4.0);
          vec3 c = vec3(0.0006, 0.002, 0.0024) + vec3(0.008, 0.030, 0.032) * skim * exp(-d / 160.0);
          // The light of the robot lies on the water as a broken path.
          vec3 l = uBot.xyz - vW; float ld = length(l); vec3 h = normalize(l / ld + v); c += vec3(1.0, 0.62, 0.3) * uBot.w * (pow(max(dot(n, h), 0.0), 180.0) * 1.4 + 0.012 * max(dot(n, l / ld), 0.0)) / (1.0 + ld * ld * 0.012);
          // Something pale passes below now and then.
          float g = smoothstep(0.62, 0.8, vf(p * 0.06 + vec2(uTime * 0.03, -uTime * 0.02))); c += uEye * g * 0.010 * exp(-d / 60.0);
          gl_FragColor = vec4(c, 0.25); }`,
    }));
    const water = new THREE.Mesh(this.keep(new THREE.CircleGeometry(520, 48).rotateX(-Math.PI / 2)), m);
    water.position.y = level;
    this.group.add(water);
    const list: Giant[] = [];
    const clear = (x: number, z: number, r: number) => this.places.every((p) => Math.hypot(p.x - x, p.z - z) > p.r + r + 7);
    const some = (n: number, near: number, far: number, size: [number, number], make: (x: number, z: number, s: number) => Giant) => {
      for (let i = 0, k = 0; i < 300 && k < n; i++) {
        const a = rng() * TAU;
        const d = range(rng, near, far);
        const s = range(rng, ...size);
        const [x, z] = [Math.cos(a) * d, Math.sin(a) * d];
        if (!clear(x, z, s * 0.55) || list.some((o) => Math.hypot(o.x - x, o.z - z) < (o.size + s) * 0.6)) continue;
        list.push(make(x, z, s));
        k++;
      }
    };
    // They look up, all of them at the same place.
    const end = this.world.arena;
    some(1, 120, 150, [92, 100], (x, z, s) => ({ model: "face", x, y: level + s * 0.13, z, size: s, yaw: Math.atan2(end.x - x, end.z - z), pitch: -0.55, color: 0x9ff4ea, rim: 0.16, sway: 0.006 }));
    some(9, 40, 170, [16, 42], (x, z, s) => ({ model: "face", x, y: level + s * 0.08, z, size: s, yaw: Math.atan2(end.x - x, end.z - z), pitch: -range(rng, 0.5, 1.2), color: 0x9ff4ea, rim: 0.2, sway: 0.012 }));
    some(9, 34, 150, [14, 44], (x, z, s) => ({ model: "hand", x, y: level + s * 0.3, z, size: s, yaw: rng() * TAU, roll: range(rng, -0.25, 0.25), color: 0x9ff4ea, rim: 0.2, sway: 0.012 }));
    this.giants(list);
    const small = new THREE.CircleGeometry(1, 9, 0, 4.6).rotateX(-Math.PI / 2);
    this.debris(rng, 60, small, new THREE.MeshStandardMaterial({ color: 0x8c9c9c, roughness: 0.2, side: THREE.DoubleSide }), (r) => V(1, 1, 1).multiplyScalar(range(r, 0.25, 1.3)));
    for (const o of this.drift) for (const [i, p] of o.at.entries()) { p.y = level + 0.04; o.turn[i].x = (rng() - 0.5) * 0.12; o.turn[i].z *= 0.3; }
    // Candles that somebody has set afloat.
    const candles: THREE.Vector3[] = [];
    for (let i = 0; i < 90; i++) {
      const a = rng() * TAU;
      const d = Math.sqrt(rng()) * 150;
      if (this.world.height(Math.cos(a) * d, Math.sin(a) * d) < -3) candles.push(V(Math.cos(a) * d, level + 0.22, Math.sin(a) * d));
    }
    this.sparks(candles, 0x6ff2e2, 0.3, 0.6, 1.4);
  }
  /** Where the robot shines and how much: the water needs it. */
  readonly lamp = new THREE.Vector4(0, -999, 0, 0);

  /** A bedroom without walls. Paper stars hang where the ceiling was, the real ones have fallen through the floor. */
  private nursery(rng: Rng) {
    const shape = new THREE.Shape();
    for (let i = 0; i < 10; i++) shape[i ? "lineTo" : "moveTo"](Math.sin((i / 10) * TAU) * (i % 2 ? 0.45 : 1), Math.cos((i / 10) * TAU) * (i % 2 ? 0.45 : 1));
    const moon = new THREE.Shape();
    moon.absarc(0, 0, 1, 0.9, TAU - 0.9, false);
    moon.absarc(0.62, 0, 0.78, TAU - 1.65, 1.65, true);
    const shell = (s: THREE.Shape) => this.keep(new THREE.ExtrudeGeometry(s, { depth: 0.08, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.12, bevelSegments: 2, curveSegments: 20 }));
    const paper = this.keep(new THREE.MeshStandardMaterial({ color: 0x6a5524, emissive: 0xffc860, emissiveIntensity: 0.05, roughness: 0.85, side: THREE.DoubleSide }));
    const thread: number[] = [];
    const looks = [shell(shape), shell(moon)].map((geometry) => ({ geometry, at: [] as THREE.Vector3[], turn: [] as THREE.Vector3[], size: [] as THREE.Vector3[] }));
    for (const p of this.places) {
      const n = Math.round(p.r * 0.7);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + rng();
        const d = Math.sqrt(rng()) * p.r * 1.25;
        const s = range(rng, 0.3, 1.1);
        const y = p.h + range(rng, 4.6, 11);
        const o = looks[rng() < 0.7 ? 0 : 1];
        const at = V(p.x + Math.cos(a) * d, y, p.z + Math.sin(a) * d);
        o.at.push(at);
        o.turn.push(V(0, rng() * TAU, range(rng, -0.35, 0.35)));
        o.size.push(V(s, s, s));
        thread.push(at.x, y + s * 0.8, at.z, at.x, y + 40, at.z);
      }
    }
    for (const o of looks) {
      const mesh = this.keep(new THREE.InstancedMesh(o.geometry, paper, Math.max(1, o.at.length)));
      mesh.count = o.at.length;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.drift.push({ mesh, at: o.at, turn: o.turn, size: o.size, still: true });
    }
    const lines = this.keep(new THREE.BufferGeometry());
    lines.setAttribute("position", new THREE.Float32BufferAttribute(thread, 3));
    this.group.add(new THREE.LineSegments(lines, this.keep(new THREE.LineBasicMaterial({ color: 0x2a2438 }))));
    const list: Giant[] = [];
    const big = [["clock", 88, 0.35], ["horse", 96, 0.1], ["cradle", 84, 0.2], ["clock", 60, -0.5], ["blocks", 70, -0.15], ["statue", 64, 0.2], ["boat", 70, 0.3]] as const;
    big.forEach(([model, size, roll], i) => {
      const a = (i / big.length) * TAU + range(rng, -0.3, 0.3);
      const d = range(rng, 125, 165);
      list.push({ model, x: Math.cos(a) * d, y: range(rng, -24, 26), z: Math.sin(a) * d, size, yaw: -a - Math.PI / 2 + range(rng, -0.6, 0.6), roll, color: 0xb492ff, rim: 0.2, sway: 0.045 });
    });
    this.giants(list);
    const fallen: THREE.Vector3[] = [];
    for (let i = 0; i < 320; i++) {
      const a = rng() * TAU;
      const d = Math.sqrt(rng()) * 170;
      fallen.push(V(Math.cos(a) * d, range(rng, -70, -6), Math.sin(a) * d));
    }
    this.sparks(fallen, 0xffe2a8, 0.55, 0.5);
    this.sparks(this.places.flatMap((p) => this.rims(p, 6, rng() * TAU, 0.4).map((v) => v.setY(v.y + 0.2))), 0xffc870, 0.24, 0.6);
    this.debris(rng, 56, new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x3a2a3e, roughness: 0.9 }), (r) => V(range(r, 0.6, 2.8), 0.07, 0.38));
  }

  /** Only a door. It is ajar, there is light behind it, and it is never any nearer. */
  private nothing(rng: Rng) {
    const { arena } = this.world;
    const far = 165;
    const at = V(arena.x + this.ahead.x * far, 0, arena.z + this.ahead.z * far);
    const H = 120;
    const W = 44;
    this.slit = this.keep(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, uniforms: { uTime: shared.uTime, uMist: surfaces.uMist },
      vertexShader: "varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `varying vec2 vU; uniform float uTime; uniform sampler2D uMist;
        void main(){ vec2 p = (vU - 0.5) * vec2(3.0, 1.5); // the door is one unit wide and high in the middle of the picture
          float wide = 0.045 + 0.012 * sin(uTime * 0.17) + 0.006 * sin(uTime * 0.9);
          float open = smoothstep(wide, wide - 0.006, abs(p.x - 0.36 + wide)) * step(abs(p.y), 0.5);
          float edge = (smoothstep(0.006, 0.0, abs(abs(p.x) - 0.5)) * step(abs(p.y), 0.5) + smoothstep(0.003, 0.0, abs(p.y - 0.5)) * step(abs(p.x), 0.5)) * 0.05;
          float n = texture2D(uMist, vec2(p.x * 0.6, p.y * 0.8 - uTime * 0.01)).x;
          float haze = exp(-abs(p.x - 0.33) * 5.0) * exp(-max(abs(p.y) - 0.5, 0.0) * 9.0) * (0.35 + n) * 0.10;
          // Somebody passes behind it.
          float who = smoothstep(0.05, 0.0, abs(p.x - 0.33 - 0.22 * sin(uTime * 0.11))) * step(p.y, 0.05 + 0.08 * n) * step(0.35, sin(uTime * 0.053));
          float k = open * (1.0 - who * 0.97) * 1.1 + edge + haze; gl_FragColor = vec4(vec3(0.92, 0.95, 1.0) * k, clamp(k * 3.0, 0.0, 1.0)); }`,
    }));
    const door = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(W * 3, H * 1.5)), this.slit);
    door.position.set(at.x, arena.y + H * 0.42, at.z);
    door.rotation.y = Math.atan2(-this.ahead.x, -this.ahead.z);
    door.renderOrder = -5;
    this.group.add(door);
    // The one who has been drawn here stands behind everybody else, wherever they look.
    const back = V(-this.ahead.x, 0, -this.ahead.z);
    const side = V(this.ahead.z, 0, -this.ahead.x);
    this.giants([
      { model: "face", x: arena.x + back.x * 250 + side.x * 110, y: 62, z: arena.z + back.z * 250 + side.z * 110, size: 120, yaw: Math.atan2(-back.x * 0.6 - side.x, -back.z * 0.6 - side.z), pitch: 0.18, color: 0xffffff, rim: 0.07 },
      { model: "chair", x: arena.x + side.x * -140 + back.x * 90, y: 34, z: arena.z + side.z * -140 + back.z * 90, size: 130, yaw: Math.atan2(-side.x, -side.z), color: 0xffffff, rim: 0.09 },
    ]);
    this.debris(rng, 34, new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x08080a, roughness: 0.15, emissive: 0xffffff, emissiveIntensity: 0.012 }), (r) => { const s = range(r, 0.3, 1.8); return V(s, s, s); });
  }

  update(cam: THREE.Vector3) {
    const t = shared.uTime.value;
    this.dome.position.copy(cam);
    for (const m of this.moving) {
      m.o.position.y = m.y + Math.sin(t * 0.23 + m.t) * m.sway * 4;
      m.o.rotation.y = m.yaw + Math.sin(t * 0.17 + m.t) * m.sway;
      m.o.rotation.z = Math.sin(t * 0.31 + m.t * 1.3) * m.sway * 0.4;
    }
    for (const d of this.drift) {
      d.at.forEach((p, i) => {
        const r = d.turn[i];
        d.mesh.setMatrixAt(i, M.compose(P.set(p.x, p.y + (d.still ? 0 : this.belt === 1 ? 0.03 : 0.5) * Math.sin(t * 0.3 + r.y * 7), p.z), Q.setFromEuler(E.set(r.x + (d.still || this.belt === 1 ? 0 : t * r.z), r.y + t * r.z, 0)), d.size[i]));
      });
      d.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    for (const d of this.own) d.dispose();
  }
}
const M = new THREE.Matrix4();
const P = new THREE.Vector3();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
