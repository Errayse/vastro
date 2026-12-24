import { clamp, clamp01, lerp, makeNoise, makeRng, range, smoothstep, TAU, type Rng, type V3 } from "../core/util";
import { BIOMES, type Biome } from "../data/biomes";
import { ISLAND_QUESTS, type Quest } from "../data/story";

export const GRID = 161;
export const CELL = 1.75;
export const HALF = ((GRID - 1) * CELL) / 2;
export const ABYSS_Y = -26;
export const ARENA_R = 28;

export interface Cylinder {
  t: "c";
  x: number;
  z: number;
  r: number;
  y0: number;
  y1: number;
}
export interface Box {
  t: "b";
  x: number;
  z: number;
  hx: number;
  hz: number;
  c: number;
  s: number;
  y0: number;
  y1: number;
}
export type Collider = Cylinder | Box;

export interface Prop {
  model: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  s: number;
}
export interface Islet {
  x: number;
  y: number;
  z: number;
  r: number;
  seed: number;
}
export interface Pad extends V3 {
  vx: number;
  vy: number;
  vz: number;
}
export type PoiKind = "beacon" | "chest" | "altar" | "well" | "gate" | "tram" | "nest" | "quest" | "mailbox";
export interface Poi extends V3 {
  id: number;
  kind: PoiKind;
  yaw: number;
  quest?: Quest;
}
/** A steam grate: it erupts on the run's clock, so every screen sees the same eruption without a message. */
export interface Vent extends V3 {
  shift: number;
}
export const VENT_R = 1.7;
const VENT_PERIOD = 9;
const VENT_WARN = 1.3;
const VENT_BLOW = 1.1;
export interface RayHit {
  t: number;
  nx: number;
  ny: number;
  nz: number;
}

/** Collision size per model at scale 1: ground radius and height of the solid part. */
const SOLID: Record<string, { r: number; h: number } | undefined> = {
  tree_a: { r: 0.55, h: 6 }, tree_b: { r: 0.5, h: 5.5 }, tree_c: { r: 0.45, h: 6 }, mushroom: { r: 0.9, h: 3.4 },
  rock_a: { r: 1.7, h: 2.5 }, rock_b: { r: 1.4, h: 5 }, pillar: { r: 0.8, h: 4.6 }, crystal: { r: 1, h: 2.3 },
  lamp: { r: 0.2, h: 4 }, gear: { r: 1.8, h: 4 }, statue: { r: 1.25, h: 4 }, beacon: { r: 1.45, h: 9 },
  boat: { r: 1.7, h: 2.4 }, shellbig: { r: 0.95, h: 3 }, boiler: { r: 1.5, h: 4.4 }, clock: { r: 1, h: 6.2 }, face: { r: 2.1, h: 3.4 }, hand: { r: 1.1, h: 4 },
  valve: { r: 0.45, h: 1.4 }, forge: { r: 0.8, h: 1.4 }, mailbox: { r: 0.3, h: 1.4 },
  chest: { r: 0.7, h: 0.9 }, altar: { r: 0.9, h: 1.1 }, well: { r: 0.95, h: 0.7 },
};

/** Flat room an errand needs around its place. */
const QUEST_ROOM: Record<Quest, number> = { fireflies: 5, pearls: 5, valves: 5, forge: 8, anchors: 5, duel: 12 };

const BUCKET = 10;

export class World {
  readonly biome: Biome;
  readonly heights = new Float32Array(GRID * GRID);
  readonly colliders: Collider[] = [];
  readonly props: Prop[] = [];
  readonly islets: Islet[] = [];
  readonly pads: Pad[] = [];
  readonly pois: Poi[] = [];
  readonly vents: Vent[] = [];
  /** Water surface at high tide; about a third of the island goes under. */
  readonly tideY: number;
  readonly spawn: V3;
  readonly arena: V3;
  readonly tramYaw: number;
  /** Zones kept free of grass and trees. */
  readonly clearings: { x: number; z: number; r: number }[] = [];
  private readonly buckets = new Map<number, Collider[]>();
  private readonly noise: ReturnType<typeof makeNoise>;
  private readonly craters: { x: number; z: number; r: number }[] = [];

  constructor(readonly seed: number, readonly stage: number) {
    this.biome = BIOMES[stage % BIOMES.length];
    const rng = makeRng(seed ^ (stage * 7919 + 13));
    this.noise = makeNoise(Math.floor(rng() * 2 ** 31));

    const tramA = rng() * TAU;
    // Where the shore cuts in, the tram stops closer to the middle: its platform must not hang over the edge.
    const tramD = Math.min(94, this.shore(Math.cos(tramA), Math.sin(tramA)) * 0.95 - 10);
    const tram = { x: Math.cos(tramA) * tramD, z: Math.sin(tramA) * tramD, r: 14, h: 0 };
    const flats = [{ x: 0, z: 0, r: ARENA_R, h: 0 }, tram];
    const beacons: { x: number; z: number; r: number; h: number }[] = [];
    for (let i = 0; i < 3; i++) {
      const a = tramA + TAU * ((i + 1) / 4) + range(rng, -0.22, 0.22);
      const d = range(rng, 66, 82);
      beacons.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: 14, h: 0 });
    }
    flats.push(...beacons);
    for (const f of flats) f.h = Math.max(1.5, this.rawHeight(f.x, f.z));
    for (let i = 0; i < this.biome.land.craters; i++) {
      const a = rng() * TAU;
      const d = range(rng, 30, 100);
      this.craters.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: range(rng, 8, 17) });
    }
    this.fillHeights(flats);
    this.tideY = this.level(0.34) + 0.5;
    for (const f of flats) this.clearings.push({ x: f.x, z: f.z, r: f.r * 0.9 });

    this.arena = { x: 0, y: this.height(0, 0), z: 0 };
    this.tramYaw = tramA;
    this.addPoi("gate", 0, 0, 0);
    for (const b of beacons) {
      this.addPoi("beacon", b.x, b.z, Math.atan2(-b.x, -b.z));
      this.solid("beacon", b.x, b.z, 1);
    }
    this.addPoi("tram", tram.x, tram.z, tramA);
    const ty = this.height(tram.x, tram.z);
    // The tram lies tangent to the island edge.
    const tx = tram.x + Math.cos(tramA) * 6;
    const tz = tram.z + Math.sin(tramA) * 6;
    this.addCollider({ t: "b", x: tx, z: tz, hx: 1.8, hz: 5.8, c: Math.cos(-tramA), s: Math.sin(-tramA), y0: ty - 1, y1: ty + 4 });
    this.props.push({ model: "tram", x: tx, y: ty + 0.3, z: tz, yaw: -tramA, s: 1 });
    this.spawn = { x: tram.x - Math.cos(tramA) * 3, y: ty, z: tram.z - Math.sin(tramA) * 3 };

    this.scatterPois(rng);
    if (this.stage === 1) this.scatterVents(rng);
    this.scatterIslets(rng);
    this.scatterProps(rng);
    this.scatterPads(rng);
  }

  edge(x: number, z: number) {
    const d = Math.hypot(x, z) || 1;
    return d / this.shore(x / d, z / d);
  }
  /** Distance from the middle to the shore in the direction of a unit vector. */
  private shore(dx: number, dz: number) {
    return 114 + this.noise.fbm(dx * 1.4 + 5, dz * 1.4 - 3, 3) * 26;
  }

  private rawHeight(x: number, z: number) {
    const { amp, step, freq, bump } = this.biome.land;
    const v = clamp01(this.noise.fbm(x * freq + 3, z * freq - 7, 4) * 0.95 + 0.42) * amp;
    let h = v;
    if (step > 0) {
      const q = Math.floor(v / step);
      h = (q + smoothstep(0.62, 0.98, v / step - q)) * step;
    }
    for (const c of this.craters) {
      const d = Math.hypot(x - c.x, z - c.z) / c.r;
      if (d < 1.5) h += (d < 1 ? (d * d - 0.62) * 0.36 : 0.137 * (1 - smoothstep(1, 1.5, d))) * c.r;
    }
    return h + this.noise.fbm(x * 0.05, z * 0.05, 3) * bump;
  }

  /** Height that the given share of the land lies below. */
  private level(share: number) {
    const land = Array.from(this.heights).filter((h) => h > -3).sort((a, b) => a - b);
    return land[Math.floor(land.length * share)] ?? 0;
  }

  /** 0 rests, 1 hisses, 2 blows; `k` runs from 0 to 1 within the state. */
  vent(v: Vent, time: number): { on: 0 | 1 | 2; k: number; n: number } {
    const t = time + v.shift;
    const n = Math.floor(t / VENT_PERIOD);
    const at = t - n * VENT_PERIOD;
    const rest = VENT_PERIOD - VENT_WARN - VENT_BLOW;
    if (at < rest) return { on: 0, k: at / rest, n };
    if (at < rest + VENT_WARN) return { on: 1, k: (at - rest) / VENT_WARN, n };
    return { on: 2, k: (at - rest - VENT_WARN) / VENT_BLOW, n };
  }

  private fillHeights(flats: { x: number; z: number; r: number; h: number }[]) {
    for (let j = 0; j < GRID; j++) {
      for (let i = 0; i < GRID; i++) {
        const x = i * CELL - HALF;
        const z = j * CELL - HALF;
        let h = this.rawHeight(x, z);
        for (const f of flats) {
          const w = 1 - smoothstep(f.r, f.r + 15, Math.hypot(x - f.x, z - f.z));
          if (w > 0) h = lerp(h, f.h + this.noise.noise(x * 0.12, z * 0.12) * 0.18, w);
        }
        const e = this.edge(x, z);
        h = lerp(h, -75, smoothstep(0.95, 1.14, e) ** 0.8);
        this.heights[j * GRID + i] = h;
      }
    }
  }

  height(x: number, z: number) {
    const fx = clamp((x + HALF) / CELL, 0, GRID - 1.001);
    const fz = clamp((z + HALF) / CELL, 0, GRID - 1.001);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const u = fx - i;
    const v = fz - j;
    const k = j * GRID + i;
    const H = this.heights;
    // Same diagonal as the render mesh, so feet never sink into a triangle.
    return u + v < 1
      ? H[k] + (H[k + 1] - H[k]) * u + (H[k + GRID] - H[k]) * v
      : H[k + GRID + 1] + (H[k + GRID] - H[k + GRID + 1]) * (1 - u) + (H[k + 1] - H[k + GRID + 1]) * (1 - v);
  }

  normal(x: number, z: number): V3 {
    const e = 0.9;
    const nx = this.height(x - e, z) - this.height(x + e, z);
    const nz = this.height(x, z - e) - this.height(x, z + e);
    const l = Math.hypot(nx, 2 * e, nz);
    return { x: nx / l, y: (2 * e) / l, z: nz / l };
  }

  private addPoi(kind: PoiKind, x: number, z: number, yaw: number, quest?: Quest) {
    this.pois.push({ id: this.pois.length, kind, x, y: this.height(x, z), z, yaw, ...(quest && { quest }) });
  }

  addCollider(c: Collider) {
    this.colliders.push(c);
    const r = c.t === "c" ? c.r : Math.hypot(c.hx, c.hz);
    const x0 = Math.floor((c.x - r - 2) / BUCKET);
    const x1 = Math.floor((c.x + r + 2) / BUCKET);
    const z0 = Math.floor((c.z - r - 2) / BUCKET);
    const z1 = Math.floor((c.z + r + 2) / BUCKET);
    for (let i = x0; i <= x1; i++) {
      for (let j = z0; j <= z1; j++) {
        const key = (i + 64) * 256 + j + 64;
        const b = this.buckets.get(key);
        if (b) b.push(c);
        else this.buckets.set(key, [c]);
      }
    }
  }

  near(x: number, z: number): readonly Collider[] {
    return this.buckets.get((Math.floor(x / BUCKET) + 64) * 256 + Math.floor(z / BUCKET) + 64) ?? [];
  }

  private solid(model: string, x: number, z: number, s: number, yOff = 0) {
    const d = SOLID[model];
    if (!d) return;
    const y = this.height(x, z) + yOff;
    this.addCollider({ t: "c", x, z, r: d.r * s, y0: y - 3, y1: y + d.h * s });
  }

  private free(x: number, z: number, r: number) {
    if (this.edge(x, z) > 0.88) return false;
    return !this.clearings.some((c) => Math.hypot(c.x - x, c.z - z) < c.r + r);
  }

  private scatterPois(rng: Rng) {
    const kinds: PoiKind[] = ["quest", "quest", "nest", "mailbox", "chest", "chest", "chest", "chest", "altar", "well", "well"];
    const errands = [...ISLAND_QUESTS[this.stage % ISLAND_QUESTS.length]];
    for (const kind of kinds) {
      const quest = kind === "quest" ? errands.shift() : undefined;
      for (let tries = 0; tries < 260; tries++) {
        const a = rng() * TAU;
        const d = range(rng, 36, 100);
        const x = Math.cos(a) * d;
        const z = Math.sin(a) * d;
        const r = kind === "nest" ? 9 : quest ? QUEST_ROOM[quest] : 4;
        if (!this.free(x, z, r + 5) || this.normal(x, z).y < 0.93) continue;
        // Errands lie apart from each other.
        if (quest && tries < 200 && this.pois.some((p) => p.quest && Math.hypot(p.x - x, p.z - z) < 70)) continue;
        this.addPoi(kind, x, z, Math.atan2(-x, -z), quest);
        this.clearings.push({ x, z, r });
        this.solid(kind === "nest" ? "chest" : quest === "forge" ? "forge" : kind, x, z, 1);
        break;
      }
    }
  }

  private scatterVents(rng: Rng) {
    for (let n = 0, tries = 0; n < 16 && tries < 500; tries++) {
      const a = rng() * TAU;
      const d = range(rng, 20, 100);
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      const near = this.pois.some((p) => p.kind === "beacon" && Math.hypot(p.x - x, p.z - z) < 13);
      if (this.edge(x, z) > 0.86 || this.normal(x, z).y < 0.96) continue;
      if (!near && !this.free(x, z, 2.5)) continue;
      if (this.pois.some((p) => Math.hypot(p.x - x, p.z - z) < 5) || this.vents.some((v) => Math.hypot(v.x - x, v.z - z) < 16)) continue;
      this.vents.push({ x, y: this.height(x, z), z, shift: rng() * VENT_PERIOD });
      this.clearings.push({ x, z, r: 2 });
      n++;
    }
  }

  private scatterIslets(rng: Rng) {
    for (let n = 0, tries = 0; n < 15 && tries < 400; tries++) {
      const a = rng() * TAU;
      const d = range(rng, 24, 112);
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      const r = range(rng, 3.2, 6.4);
      const ground = Math.max(this.height(x, z), -4);
      const y = ground + range(rng, 9, 19);
      if (this.islets.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + r + 7)) continue;
      if (this.pois.some((p) => p.kind === "beacon" && Math.hypot(p.x - x, p.z - z) < r + 8)) continue;
      this.islets.push({ x, y, z, r, seed: Math.floor(rng() * 1e6) });
      this.addCollider({ t: "c", x, z, r: r * 0.97, y0: y - r * 0.55, y1: y });
      n++;
    }
  }

  private scatterProps(rng: Rng) {
    const place = (list: readonly string[], count: number, minGap: number, s0: number, s1: number) => {
      const own: { x: number; z: number }[] = [];
      for (let n = 0, tries = 0; n < count && tries < count * 30; tries++) {
        const x = range(rng, -HALF, HALF);
        const z = range(rng, -HALF, HALF);
        if (!this.free(x, z, 2.5) || this.normal(x, z).y < 0.8) continue;
        // Trees gather in groves instead of an even sprinkle.
        if (minGap < 7 && this.noise.fbm(x * 0.03 + 50, z * 0.03, 2) < -0.06) continue;
        if (own.some((o) => Math.hypot(o.x - x, o.z - z) < minGap)) continue;
        own.push({ x, z });
        const model = list[Math.floor(rng() * list.length)];
        const s = range(rng, s0, s1);
        this.props.push({ model, x, y: this.height(x, z) - 0.15 * s, z, yaw: rng() * TAU, s });
        if (model === "arch") {
          const p = this.props[this.props.length - 1];
          for (const side of [-1, 1]) {
            const ax = x + Math.cos(p.yaw) * 2.57 * s * side;
            const az = z - Math.sin(p.yaw) * 2.57 * s * side;
            const y = this.height(ax, az);
            this.addCollider({ t: "c", x: ax, z: az, r: 1.05 * s, y0: y - 3, y1: y + 6.4 * s });
          }
        } else {
          this.solid(model, x, z, s);
        }
        n++;
      }
    };
    place(this.biome.landmarks, 11, 26, 0.95, 1.6);
    place(this.biome.trees, 120, 5, 0.75, 1.45);
    place(this.biome.props, 62, 11, 0.8, 1.7);
    for (const p of this.pois) {
      if (p.kind !== "beacon" && p.kind !== "gate") continue;
      const n = p.kind === "gate" ? 8 : 4;
      const r = p.kind === "gate" ? ARENA_R + 1 : 12.5;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + 0.3;
        const x = p.x + Math.cos(a) * r;
        const z = p.z + Math.sin(a) * r;
        const model = i % 2 ? "lamp" : p.kind === "gate" ? "pillar" : "lamp";
        const s = p.kind === "gate" && model === "pillar" ? 1.3 : 1;
        this.props.push({ model, x, y: this.height(x, z) - 0.05, z, yaw: Math.PI / 2 - a, s });
        this.solid(model, x, z, s);
      }
    }
  }

  private scatterPads(rng: Rng) {
    for (let n = 0, tries = 0; n < 9 && tries < 300; tries++) {
      const a = rng() * TAU;
      const d = range(rng, 38, 98);
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      if (!this.free(x, z, 3) || this.normal(x, z).y < 0.95) continue;
      if (this.pads.some((p) => Math.hypot(p.x - x, p.z - z) < 30)) continue;
      const inward = Math.atan2(-z, -x) + range(rng, -0.9, 0.9);
      this.pads.push({ x, y: this.height(x, z), z, vx: Math.cos(inward) * 13, vy: 25, vz: Math.sin(inward) * 13 });
      this.clearings.push({ x, z, r: 2 });
      n++;
    }
  }

  isClear(x: number, z: number) {
    return this.clearings.some((c) => Math.hypot(c.x - x, c.z - z) < c.r);
  }

  /** Highest surface under a body whose feet are at `y`, reachable with `step`. */
  ground(x: number, z: number, y: number, step: number) {
    let g = this.height(x, z);
    for (const c of this.near(x, z)) {
      if (c.y1 > y + step || c.y1 <= g) continue;
      if (inside(c, x, z, 0.12)) g = c.y1;
    }
    return g;
  }

  /** Pushes a vertical body out of colliders. Returns true when something blocked it. */
  resolve(p: V3, r: number, h: number, step: number) {
    let hit = false;
    for (const c of this.near(p.x, p.z)) {
      if (p.y + h <= c.y0 || p.y + step >= c.y1) continue;
      if (c.t === "c") {
        const dx = p.x - c.x;
        const dz = p.z - c.z;
        const d = Math.hypot(dx, dz);
        const min = c.r + r;
        if (d >= min) continue;
        const k = d > 1e-4 ? min / d : 0;
        p.x = c.x + (k ? dx * k : min);
        p.z = c.z + (k ? dz * k : 0);
        hit = true;
      } else {
        const dx = p.x - c.x;
        const dz = p.z - c.z;
        const lx = dx * c.c - dz * c.s;
        const lz = dx * c.s + dz * c.c;
        const px = c.hx + r - Math.abs(lx);
        const pz = c.hz + r - Math.abs(lz);
        if (px <= 0 || pz <= 0) continue;
        const ox = px < pz ? lx + Math.sign(lx || 1) * px : lx;
        const oz = px < pz ? lz : lz + Math.sign(lz || 1) * pz;
        p.x = c.x + ox * c.c + oz * c.s;
        p.z = c.z - ox * c.s + oz * c.c;
        hit = true;
      }
    }
    return hit;
  }

  /** Lowest collider underside above the feet, for ceilings. */
  ceiling(x: number, z: number, y: number) {
    let top = Infinity;
    for (const c of this.near(x, z)) if (c.y0 > y + 0.5 && c.y0 < top && inside(c, x, z, 0)) top = c.y0;
    return top;
  }

  raycast(o: V3, d: V3, max: number): RayHit | null {
    let best: RayHit | null = null;
    let t = 0;
    let prev = 0;
    const step = 0.9;
    while (t < max) {
      t = Math.min(max, t + step + t * 0.012);
      const x = o.x + d.x * t;
      const z = o.z + d.z * t;
      if (Math.abs(x) > HALF || Math.abs(z) > HALF) {
        if (x * d.x > 0 && Math.abs(x) > HALF) break;
        if (z * d.z > 0 && Math.abs(z) > HALF) break;
        prev = t;
        continue;
      }
      if (o.y + d.y * t < this.height(x, z)) {
        let a = prev;
        let b = t;
        for (let i = 0; i < 7; i++) {
          const m = (a + b) / 2;
          if (o.y + d.y * m < this.height(o.x + d.x * m, o.z + d.z * m)) b = m;
          else a = m;
        }
        const n = this.normal(o.x + d.x * b, o.z + d.z * b);
        best = { t: b, nx: n.x, ny: n.y, nz: n.z };
        max = b;
        break;
      }
      prev = t;
    }
    for (const c of this.colliders) {
      const R = c.t === "c" ? c.r : Math.hypot(c.hx, c.hz);
      const along = (c.x - o.x) * d.x + (c.z - o.z) * d.z;
      const flat = d.x * d.x + d.z * d.z;
      const tc = flat > 1e-6 ? clamp(along / flat, 0, max) : 0;
      if (Math.hypot(o.x + d.x * tc - c.x, o.z + d.z * tc - c.z) > R) continue;
      const h = c.t === "c" ? rayCylinder(o, d, c) : rayBox(o, d, c);
      if (h && h.t < max && h.t > 0) {
        best = h;
        max = h.t;
      }
    }
    return best;
  }

  /** True when nothing solid stands between two points. */
  clear(a: V3, b: V3) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const l = Math.hypot(dx, dy, dz);
    if (l < 0.5) return true;
    return !this.raycast(a, { x: dx / l, y: dy / l, z: dz / l }, l - 0.3);
  }
}

function inside(c: Collider, x: number, z: number, pad: number) {
  const dx = x - c.x;
  const dz = z - c.z;
  if (c.t === "c") return dx * dx + dz * dz < (c.r + pad) ** 2;
  return Math.abs(dx * c.c - dz * c.s) < c.hx + pad && Math.abs(dx * c.s + dz * c.c) < c.hz + pad;
}

function rayCylinder(o: V3, d: V3, c: Cylinder): RayHit | null {
  const ox = o.x - c.x;
  const oz = o.z - c.z;
  const a = d.x * d.x + d.z * d.z;
  const b = ox * d.x + oz * d.z;
  const q = ox * ox + oz * oz - c.r * c.r;
  if (a > 1e-7) {
    const disc = b * b - a * q;
    if (disc < 0) return null;
    const t = (-b - Math.sqrt(disc)) / a;
    const y = o.y + d.y * t;
    if (t > 0 && y >= c.y0 && y <= c.y1) return { t, nx: (ox + d.x * t) / c.r, ny: 0, nz: (oz + d.z * t) / c.r };
  }
  if (Math.abs(d.y) > 1e-6) {
    const cap = d.y < 0 ? c.y1 : c.y0;
    const t = (cap - o.y) / d.y;
    if (t > 0 && (ox + d.x * t) ** 2 + (oz + d.z * t) ** 2 <= c.r * c.r) return { t, nx: 0, ny: d.y < 0 ? 1 : -1, nz: 0 };
  }
  return null;
}

function rayBox(o: V3, d: V3, b: Box): RayHit | null {
  const dx = o.x - b.x;
  const dz = o.z - b.z;
  const lo = [dx * b.c - dz * b.s, o.y - (b.y0 + b.y1) / 2, dx * b.s + dz * b.c];
  const ld = [d.x * b.c - d.z * b.s, d.y, d.x * b.s + d.z * b.c];
  const he = [b.hx, (b.y1 - b.y0) / 2, b.hz];
  let t0 = 0;
  let t1 = Infinity;
  let axis = -1;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(ld[i]) < 1e-7) {
      if (Math.abs(lo[i]) > he[i]) return null;
      continue;
    }
    let a = (-he[i] - lo[i]) / ld[i];
    let c = (he[i] - lo[i]) / ld[i];
    if (a > c) [a, c] = [c, a];
    if (a > t0) {
      t0 = a;
      axis = i;
    }
    t1 = Math.min(t1, c);
    if (t0 > t1) return null;
  }
  if (axis < 0) return null;
  const n = [0, 0, 0];
  n[axis] = -Math.sign(ld[axis]);
  return { t: t0, nx: n[0] * b.c + n[2] * b.s, ny: n[1], nz: -n[0] * b.s + n[2] * b.c };
}
