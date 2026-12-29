import * as THREE from "three";
import { makeNoise, makeRng, range, TAU } from "../core/util";

/** Triangles with a colour and a glow for every point. */
class Mold {
  readonly p: number[] = [];
  readonly n: number[] = [];
  readonly c: number[] = [];
  readonly g: number[] = [];
  private readonly color = new THREE.Color();

  point(v: THREE.Vector3, n: THREE.Vector3, color: number, shade = 1, glow = 0) {
    this.p.push(v.x, v.y, v.z);
    this.n.push(n.x, n.y, n.z);
    this.color.set(color).multiplyScalar(shade);
    this.c.push(this.color.r, this.color.g, this.color.b);
    this.g.push(glow);
  }

  /** A skin stretched over rings of points, from the first ring to the last. */
  skin(rings: { p: THREE.Vector3[]; color: number; shade?: number; glow?: number }[], closed = true) {
    for (let i = 0; i + 1 < rings.length; i++) {
      const [a, b] = [rings[i], rings[i + 1]];
      const count = a.p.length;
      for (let k = 0; k < (closed ? count : count - 1); k++) {
        const j = (k + 1) % count;
        for (const [r, q] of [[a, k], [b, k], [a, j], [a, j], [b, k], [b, j]] as const) {
          const mid = r.p.reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(count);
          const out = r.p[q].clone().sub(mid);
          this.point(r.p[q], out.lengthSq() > 1e-8 ? out.normalize().add(new THREE.Vector3(0, 0.35, 0)).normalize() : new THREE.Vector3(0, 1, 0), r.color, r.shade, r.glow);
        }
      }
    }
  }

  /** A stem that follows the points and gets thinner. */
  stem(line: THREE.Vector3[], r0: number, r1: number, color: number) {
    this.skin(line.map((at, i) => {
      const f = i / (line.length - 1);
      const r = r0 + (r1 - r0) * f;
      return { p: [0, 1, 2].map((k) => new THREE.Vector3(at.x + Math.cos((k / 3) * TAU) * r, at.y, at.z + Math.sin((k / 3) * TAU) * r)), color, shade: 0.45 + 0.55 * f };
    }));
  }

  /** A petal or a leaf: a pointed oval bent along its length. */
  petal(at: THREE.Vector3, yaw: number, rise: number, length: number, width: number, bend: number, color: number, glow = 0) {
    const steps = 3;
    const dir = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const row = (f: number) => {
      const lift = rise + bend * f;
      const mid = at.clone().addScaledVector(dir, Math.cos(lift) * length * f).add(new THREE.Vector3(0, Math.sin(lift) * length * f, 0));
      const w = Math.sin(Math.PI * Math.min(0.97, 0.12 + f * 0.88)) * width;
      return [mid.clone().addScaledVector(side, -w), mid.clone().addScaledVector(side, w)];
    };
    const n = new THREE.Vector3(-dir.x * Math.sin(rise), Math.cos(rise), -dir.z * Math.sin(rise)).normalize();
    for (let i = 0; i < steps; i++) {
      const [a, b] = [row(i / steps), row((i + 1) / steps)];
      const [s, t] = [0.6 + 0.4 * (i / steps), 0.6 + 0.4 * ((i + 1) / steps)];
      for (const [v, sh] of [[a[0], s], [b[0], t], [a[1], s], [a[1], s], [b[0], t], [b[1], t]] as const) this.point(v, n, color, sh, glow * sh);
    }
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute("aGlow", new THREE.Float32BufferAttribute(this.g, 1));
    return g;
  }
}

const ring = (at: THREE.Vector3, r: number, sides: number, wave = 0) =>
  Array.from({ length: sides }, (_, k) => new THREE.Vector3(at.x + Math.cos((k / sides) * TAU) * r, at.y + (k % 2 ? wave : -wave), at.z + Math.sin((k / sides) * TAU) * r));

/** The wild flowers of a chapter: lantern bells by the sea, paper poppies on the terraces, glass stars in the waste. */
export function flower(stage: number, leaf: number, bloom: number): THREE.BufferGeometry {
  const m = new Mold();
  const rng = makeRng(31 + stage);
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + rng();
    const h = [0.62, 0.8, 0.44][stage % 3] * range(rng, 0.7, 1.15);
    const x = Math.cos(a) * 0.1;
    const z = Math.sin(a) * 0.1;
    const lean = range(rng, 0.08, 0.2);
    const line = [v(x, 0, z), v(x * 1.4, h * 0.45, z * 1.4), v(x * (1 + lean * 6), h * 0.85, z * (1 + lean * 6))];
    const head = v(x * (1 + lean * 9), h, z * (1 + lean * 9));
    if (stage % 3 === 0) {
      // The stem bows and a lit bell hangs from it.
      const tip = v(head.x + Math.cos(a) * 0.07, h * 0.97, head.z + Math.sin(a) * 0.07);
      m.stem([...line, head, tip], 0.012, 0.006, leaf);
      const at = (y: number) => v(tip.x, tip.y - y, tip.z);
      m.skin([
        { p: ring(at(0), 0.008, 6), color: leaf }, { p: ring(at(0.025), 0.034, 6), color: bloom, shade: 0.75, glow: 0.25 },
        { p: ring(at(0.075), 0.042, 6), color: bloom, glow: 0.5 }, { p: ring(at(0.115), 0.062, 6, 0.012), color: bloom, shade: 1.25, glow: 0.9 },
      ]);
    } else if (stage % 3 === 1) {
      m.stem([...line, head], 0.012, 0.006, leaf);
      for (let k = 0; k < 5; k++) m.petal(head, (k / 5) * TAU + rng() * 0.3, 0.75, 0.13, 0.055, -0.55, bloom, 0.12);
      m.skin([{ p: ring(head, 0.022, 5), color: 0x6a3020 }, { p: ring(v(head.x, head.y + 0.03, head.z), 0.02, 5), color: 0xffa040, glow: 0.8 }, { p: ring(v(head.x, head.y + 0.042, head.z), 0.002, 5), color: 0xffc060, glow: 0.8 }]);
    } else {
      m.stem([...line, head], 0.01, 0.005, 0xb8b4d8);
      for (let k = 0; k < 6; k++) m.petal(head, (k / 6) * TAU, 0.35, 0.12, 0.024, 0.35, k % 2 ? bloom : 0xffffff, 0.35);
      m.skin([{ p: ring(head, 0.018, 4), color: bloom, glow: 1 }, { p: ring(v(head.x, head.y + 0.05, head.z), 0.001, 4), color: 0xffffff, glow: 1 }]);
    }
    for (let k = 0; k < 2; k++) m.petal(v(x, 0.02, z), a + k * 2.4 + rng(), 1.1, h * 0.55, 0.03, -0.8, leaf);
  }
  return m.build();
}

/** A tuft of grass: narrow blades that bow over, lit as one soft cushion. */
export function tuft(): THREE.BufferGeometry {
  const p: number[] = [];
  const n: number[] = [];
  const rng = makeRng(7);
  const BLADES = 7;
  for (let i = 0; i < BLADES; i++) {
    const a = (i / BLADES) * TAU + rng() * 0.8;
    const r = 0.04 + rng() * 0.24;
    const h = 0.3 + rng() * 0.42;
    const lean = 0.1 + rng() * 0.24;
    const w = 0.022 + rng() * 0.014;
    const turn = a + 1.2 + rng();
    const [dx, dz] = [Math.cos(a), Math.sin(a)];
    const [sx, sz] = [Math.cos(turn) * w, Math.sin(turn) * w];
    const at = (f: number, k: number) => {
      const out = r + lean * f * f;
      const wide = 1 - f * 0.35;
      return [dx * out + sx * k * wide, h * (f - 0.12 * f * f), dz * out + sz * k * wide];
    };
    const [a0, a1, b0, b1, tip] = [at(0, -1), at(0, 1), at(0.58, -1), at(0.58, 1), at(1, 0)];
    for (const q of [a0, a1, b1, a0, b1, b0, b0, b1, tip]) {
      p.push(...q);
      const s = 0.45 + q[1] * 0.5;
      const l = Math.hypot(dx * s, 1, dz * s);
      n.push((dx * s) / l, 1 / l, (dz * s) / l);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(n, 3));
  return g;
}

/** A stone worn round, with a few flat breaks. */
export function pebble(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const noise = makeNoise(77);
  const at = g.getAttribute("position");
  const v = new THREE.Vector3();
  const cuts = [v.clone().set(0.6, 0.7, 0.2), v.clone().set(-0.7, 0.4, 0.5), v.clone().set(0.1, 0.5, -0.9), v.clone().set(-0.2, 0.95, -0.1)].map((c) => c.normalize());
  for (let i = 0; i < at.count; i++) {
    v.fromBufferAttribute(at, i);
    for (const [k, c] of cuts.entries()) {
      const over = v.dot(c) - (0.74 + k * 0.04);
      if (over > 0) v.addScaledVector(c, -over);
    }
    v.multiplyScalar(1 + noise.noise(v.x * 1.7 + v.z, v.y * 1.7 - v.z) * 0.14);
    at.setXYZ(i, v.x, v.y * 0.62, v.z * 0.86);
  }
  g.computeVertexNormals();
  return g;
}
