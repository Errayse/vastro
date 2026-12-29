import { clamp, makeNoise, makeRng, type Rng, type V3 } from "../game/core/util";
import { BASE_R, HOME, landHeight, LANE_LAMPS, PEAK_LAMPS, PITS, riverAt, SPOTS, TRADERS, TRAM_STOPS, wayAt } from "./terrain";
import { BUILDINGS, isBoss, type BuildingId, type CampId, type Side, type Team } from "./data";

/** The island is a grid of square cells; soldiers walk on it, and buildings stand on it. */
export const CELL = 2;
export const COLS = 176;
export const ROWS = 120;
export const HALF_X = (COLS * CELL) / 2;
export const HALF_Z = (ROWS * CELL) / 2;
const N = COLS * ROWS;
const GX = COLS + 1;
/** Below the clouds. */
const VOID_Y = -60;
/** The land is drawn by hand and does not change from match to match, so it can be learned. */
const LAND_SEED = 1717;
/** Lower than any land. */
export const CLIFF_Y = -4;

export const cellOf = (x: number, z: number) => {
  const i = clamp(Math.floor((x + HALF_X) / CELL), 0, COLS - 1);
  const j = clamp(Math.floor((z + HALF_Z) / CELL), 0, ROWS - 1);
  return j * COLS + i;
};
export const cellX = (c: number) => ((c % COLS) + 0.5) * CELL - HALF_X;
export const cellZ = (c: number) => (Math.floor(c / COLS) + 0.5) * CELL - HALF_Z;

export interface Lamp {
  id: number;
  x: number;
  z: number;
  /** Whose home this is; other lamps start dark. */
  home: Team | null;
  /** 0 to 2 across the island; homes are on the middle road. */
  lane: number;
  near: number[];
}
export interface Camp {
  id: number;
  kind: CampId;
  x: number;
  z: number;
}
export interface Rock {
  model: string;
  x: number;
  z: number;
  yaw: number;
  s: number;
  r: number;
  h: number;
}
export interface Solid {
  x: number;
  z: number;
  r: number;
  y0: number;
  y1: number;
}
export interface Hit {
  t: number;
  n: V3;
  /** The building that was hit; 0 for land and rocks. */
  id: number;
}

export { BASE_R };
export const lampId = (lane: number, col: number) => 2 + lane * 3 + col;
const PEAK = 11;

function layLamps(): Lamp[] {
  const out: Lamp[] = [
    { id: 0, x: HOME[0], z: HOME[1], home: 0, lane: 1, near: [lampId(0, 0), lampId(1, 0), lampId(2, 0)] },
    { id: 1, x: -HOME[0], z: -HOME[1], home: 1, lane: 1, near: [lampId(0, 2), lampId(1, 2), lampId(2, 2)] },
  ];
  LANE_LAMPS.forEach((road, lane) => {
    road.forEach(([x, z], col) => out.push({ id: lampId(lane, col), x, z, home: null, lane, near: [col > 0 ? lampId(lane, col - 1) : 0, col < 2 ? lampId(lane, col + 1) : 1] }));
  });
  // The high ground touches both roads beside it, on its bank and at the river.
  PEAK_LAMPS.forEach(([x, z], i) => {
    const col = x < 0 ? 0 : 2;
    const lane = z < 0 ? 0 : 2;
    const near = [lampId(lane, col), lampId(1, col), lampId(lane, 1), lampId(1, 1)];
    out.push({ id: PEAK + i, x, z, home: null, lane: 1, near });
    for (const n of near) out[n].near.push(PEAK + i);
  });
  return out;
}

const TREES = ["tree_a", "tree_b", "tree_c"] as const;
/** Radius and height of a model at scale 1, as they are solid. */
const BULK: Record<string, { r: number; h: number }> = {
  rock_a: { r: 1.75, h: 2.6 }, rock_b: { r: 1, h: 5.4 }, pillar: { r: 0.95, h: 4.6 }, statue: { r: 1.25, h: 4.4 }, gear: { r: 1.8, h: 4 },
  tree_a: { r: 0.7, h: 7 }, tree_b: { r: 0.7, h: 7 }, tree_c: { r: 0.6, h: 7 }, crystal: { r: 0.9, h: 2.6 },
};

/** The land of one match, the same for everybody who knows the seed. Buildings come and go on it. */
export class ArenaMap {
  readonly lamps = layLamps();
  readonly camps: Camp[] = [];
  heights = new Float32Array(GX * (ROWS + 1));
  rocks: Rock[] = [];
  /** 1 where nobody can walk: rocks and the edge. */
  solid = new Uint8Array(N);
  /** Id of the building on a cell. */
  readonly built = new Uint16Array(N);
  /** The lamp whose land a cell is. */
  readonly sector = new Uint8Array(N);
  /** Grows with every change of buildings. */
  version = 0;
  readonly pads: never[] = [];
  /** The field lies under the open sky. */
  readonly roof = null;
  vault = () => Infinity;
  room = () => Infinity;
  private stones: Solid[] = [];
  private readonly works = new Map<number, Solid>();
  private readonly buckets = new Map<number, Solid[]>();
  private readonly fields = new Map<number, { v: number; d: Int32Array }>();

  constructor(readonly seed: number) {
    for (const [kind, x, z] of SPOTS) {
      this.camps.push({ id: this.camps.length, kind, x, z }, { id: this.camps.length + 1, kind, x: -x, z: -z });
    }
    PITS.forEach((p, i) => this.camps.push({ id: this.camps.length, kind: i ? "queen" : "bell", x: p.x, z: p.z }));
    this.camps.push({ id: this.camps.length, kind: "eclipse", x: 0, z: 0 });
    for (let c = 0; c < N; c++) {
      let best = Infinity;
      for (const l of this.lamps) {
        const d = (cellX(c) - l.x) ** 2 + (cellZ(c) - l.z) ** 2;
        if (d < best) {
          best = d;
          this.sector[c] = l.id;
        }
      }
    }
    this.lay(makeRng(LAND_SEED));
    for (const r of this.rocks) {
      const y = this.height(r.x, r.z);
      this.stones.push({ x: r.x, z: r.z, r: r.r, y0: y - 3, y1: y + r.h });
    }
    for (const t of this.traders) {
      const stall = { model: "", x: t.x - Math.sin(t.yaw) * STALL, z: t.z - Math.cos(t.yaw) * STALL, yaw: 0, s: 1, r: t.team === null ? 1.9 : 1.1, h: 2.2 };
      const y = this.height(stall.x, stall.z);
      this.stamp(stall);
      this.stones.push({ x: stall.x, z: stall.z, r: stall.r, y0: y - 3, y1: y + stall.h });
    }
    for (const s of this.stones) this.index(s);
  }

  private lay(rng: Rng) {
    const noise = makeNoise(LAND_SEED);
    // Every formula is read at a point and at its mirror, so both teams get the same land.
    const both = (x: number, z: number, f: number) => (noise.fbm(x * f, z * f, 3) + noise.fbm(-x * f, -z * f, 3)) / 2;
    const edge = new Float32Array(GX * (ROWS + 1));
    for (let j = 0; j <= ROWS; j++) {
      for (let i = 0; i <= COLS; i++) {
        const x = i * CELL - HALF_X;
        const z = j * CELL - HALF_Z;
        // A rounded box with a ragged shore.
        const ax = Math.max(0, Math.abs(x) - (HALF_X - 26));
        const az = Math.max(0, Math.abs(z) - (HALF_Z - 26));
        const shore = 21 + both(x + 300, z + 300, 0.05) * 8 - Math.sqrt(ax * ax + az * az);
        edge[j * GX + i] = shore;
        this.heights[j * GX + i] = shore < 0 ? VOID_Y : landHeight(x, z, both);
      }
    }
    const H = this.heights;
    for (let c = 0; c < N; c++) {
      const k = Math.floor(c / COLS) * GX + (c % COLS);
      const four = [k, k + 1, k + GX, k + GX + 1];
      const hs = four.map((q) => H[q]);
      // Too steep to walk: cliffs and mountain sides.
      if (Math.min(...four.map((q) => edge[q])) < 1.5 || Math.max(...hs) - Math.min(...hs) > 2.7) this.solid[c] = 1;
    }
    const spare = (x: number, z: number, r: number) =>
      wayAt(x, z) > r + 0.6
      && riverAt(x, z) > 7 + r
      && this.lamps.every((l) => (l.x - x) ** 2 + (l.z - z) ** 2 > ((l.home === null ? 9 : BASE_R + 2) + r) ** 2)
      && this.camps.every((c) => (c.x - x) ** 2 + (c.z - z) ** 2 > ((isBoss(c.kind) ? 13 : 8) + r) ** 2)
      && TRAM_STOPS.every(([tx, tz]) => Math.hypot(tx - x, tz - z) > 9 + r)
      && [1, -1].every((k) => TRADERS.every(([tx, tz]) => Math.hypot(tx * k - x, tz * k - z) > 5 + r));
    const place = (model: string, x: number, z: number, s: number, yaw: number) => {
      const b = BULK[model];
      const r = b.r * s;
      if (!spare(x, z, r) || this.solid[cellOf(x, z)] || this.height(x, z) < 0.5) return false;
      for (const k of [1, -1]) {
        const rock = { model, x: x * k, z: z * k, yaw: k > 0 ? yaw : yaw + Math.PI, s, r, h: b.h * s };
        this.rocks.push(rock);
        this.stamp(rock);
      }
      return true;
    };
    // Woods and ruins between the roads.
    let left = 95;
    for (let i = 0; i < 900 && left > 0; i++) {
      let x = -rng() * (HALF_X - 10);
      let z = (rng() - 0.5) * (HALF_Z * 2 - 16);
      const grove = rng() < 0.72;
      let ok = 0;
      for (let q = grove ? 5 : 3; q > 0; q--) {
        const model = grove ? TREES[Math.floor(rng() * TREES.length)] : rng() < 0.62 ? "rock_a" : rng() < 0.5 ? "rock_b" : rng() < 0.5 ? "pillar" : "statue";
        const s = model === "rock_a" ? 1 + rng() * 0.9 : model === "rock_b" ? 1 + rng() * 0.6 : 0.85 + rng() * 0.45;
        if (place(model, x, z, s, rng() * 6.28)) ok++;
        x += (rng() - 0.5) * 11;
        z += (rng() - 0.5) * 11;
      }
      if (ok) left--;
    }
  }

  private stamp(r: Rock) {
    const n = Math.ceil(r.r / CELL) + 1;
    const c0 = cellOf(r.x, r.z);
    const ci = c0 % COLS;
    const cj = Math.floor(c0 / COLS);
    for (let j = cj - n; j <= cj + n; j++) {
      for (let i = ci - n; i <= ci + n; i++) {
        if (i < 0 || j < 0 || i >= COLS || j >= ROWS) continue;
        const c = j * COLS + i;
        if ((cellX(c) - r.x) ** 2 + (cellZ(c) - r.z) ** 2 < (r.r + 0.75) ** 2) this.solid[c] = 1;
      }
    }
  }

  /** Whether every lamp and camp can be reached; `extra` cells are taken as built. */
  connected(extra?: ReadonlySet<number>): boolean {
    const seen = new Uint8Array(N);
    const start = cellOf(this.lamps[0].x + 9, this.lamps[0].z);
    const queue = [start];
    seen[start] = 1;
    for (let q = 0; q < queue.length; q++) {
      const c = queue[q];
      const i = c % COLS;
      for (const n of [i > 0 ? c - 1 : -1, i < COLS - 1 ? c + 1 : -1, c - COLS, c + COLS]) {
        if (n < 0 || n >= N || seen[n] || this.solid[n] || this.built[n] || extra?.has(n)) continue;
        seen[n] = 1;
        queue.push(n);
      }
    }
    const open = (x: number, z: number, r: number) => {
      for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) if (seen[cellOf(x + a * CELL, z + b * CELL)]) return true;
      return false;
    };
    return this.lamps.every((l) => open(l.x, l.z, l.home === null ? 1 : 3)) && this.camps.every((c) => open(c.x, c.z, 1));
  }

  // --- buildings ------------------------------------------------------------

  /** Cells under a building whose corner is the cell `at`; null when it does not fit on the grid. */
  footprint(kind: BuildingId, at: number): number[] | null {
    const n = BUILDINGS[kind].size;
    const i = at % COLS;
    const j = Math.floor(at / COLS);
    if (i + n > COLS || j + n > ROWS) return null;
    return Array.from({ length: n * n }, (_, k) => at + (k % n) + Math.floor(k / n) * COLS);
  }
  /** The corner cell of a building that is centred as near to a point as the grid allows. */
  corner(kind: BuildingId, x: number, z: number) {
    const n = BUILDINGS[kind].size;
    const i = clamp(Math.round((x + HALF_X) / CELL - n / 2), 0, COLS - n);
    const j = clamp(Math.round((z + HALF_Z) / CELL - n / 2), 0, ROWS - n);
    return j * COLS + i;
  }
  middle(kind: BuildingId, at: number) {
    const half = ((BUILDINGS[kind].size - 1) * CELL) / 2;
    return { x: cellX(at) + half, z: cellZ(at) + half };
  }

  put(id: number, kind: BuildingId, at: number) {
    for (const c of this.footprint(kind, at) ?? []) this.built[c] = id;
    const m = this.middle(kind, at);
    const y = this.height(m.x, m.z);
    const s: Solid = { ...m, r: SHAPE[kind].r, y0: y - 3, y1: y + SHAPE[kind].h };
    this.works.set(id, s);
    this.version++;
  }
  drop(id: number) {
    for (let c = 0; c < N; c++) if (this.built[c] === id) this.built[c] = 0;
    this.works.delete(id);
    this.version++;
  }

  blocked(c: number) {
    return this.solid[c] !== 0 || this.built[c] !== 0;
  }

  // --- walking of soldiers --------------------------------------------------

  /** How many fields may still be laid anew this tick. */
  budget = 99;

  /** Walking distance to a point from every cell, ten for a cell's width; -1 where there is no way. */
  field(x: number, z: number): Int32Array {
    const goal = cellOf(x, z);
    const old = this.fields.get(goal);
    // A few fields at a time: after a building goes up the rest are walked by the old ones for a moment.
    if (old && (old.v === this.version || this.budget <= 0)) return old.d;
    this.budget--;
    const d = old?.d ?? new Int32Array(N);
    d.fill(-1);
    // Dial's algorithm: steps cost at most 20, so a short ring of buckets is enough.
    const ring: number[][] = Array.from({ length: 32 }, () => []);
    const best = new Int32Array(N).fill(1 << 30);
    best[goal] = 0;
    ring[0].push(goal);
    // The goal may stand inside a building; its own cells can be entered then.
    const own = this.built[goal];
    const shut = (c: number) => this.solid[c] !== 0 || (this.built[c] !== 0 && this.built[c] !== own);
    let count = 1;
    for (let dist = 0; count > 0; dist++) {
      const bucket = ring[dist & 31];
      while (bucket.length) {
        const c = bucket.pop() as number;
        count--;
        if (d[c] >= 0 || best[c] !== dist) continue;
        d[c] = dist;
        const i = c % COLS;
        const j = Math.floor(c / COLS);
        for (let q = 0; q < 8; q++) {
          const ni = i + DI[q];
          const nj = j + DJ[q];
          if (ni < 0 || nj < 0 || ni >= COLS || nj >= ROWS) continue;
          const n = nj * COLS + ni;
          if (d[n] >= 0 || shut(n)) continue;
          if (q > 3 && (shut(j * COLS + ni) || shut(nj * COLS + i))) continue;
          const nd = dist + (q > 3 ? 14 : 10);
          if (nd >= best[n]) continue;
          best[n] = nd;
          ring[nd & 31].push(n);
          count++;
        }
      }
    }
    this.fields.set(goal, { v: this.version, d });
    if (this.fields.size > 80) this.fields.delete(this.fields.keys().next().value as number);
    return d;
  }

  /** A point to walk to right now on the way to (x, z); null when already there or cut off. */
  step(fx: number, fz: number, x: number, z: number): { x: number; z: number } | null {
    if (this.open(fx, fz, x, z)) return { x, z };
    const f = this.field(x, z);
    let c = cellOf(fx, fz);
    let out: { x: number; z: number } | null = null;
    for (let k = 0; k < 9; k++) {
      let best = f[c] < 0 ? 1 << 30 : f[c];
      let to = -1;
      const i = c % COLS;
      const j = Math.floor(c / COLS);
      for (let q = 0; q < 8; q++) {
        const ni = i + DI[q];
        const nj = j + DJ[q];
        if (ni < 0 || nj < 0 || ni >= COLS || nj >= ROWS) continue;
        const n = nj * COLS + ni;
        if (f[n] < 0 || f[n] >= best) continue;
        if (q > 3 && (this.blocked(j * COLS + ni) || this.blocked(nj * COLS + i)) && f[c] >= 0) continue;
        best = f[n];
        to = n;
      }
      if (to < 0) break;
      c = to;
      const p = { x: cellX(c), z: cellZ(c) };
      if (out && !this.open(fx, fz, p.x, p.z)) break;
      out = p;
    }
    return out;
  }

  /** A straight walk between two points touches no blocked cell. */
  open(ax: number, az: number, bx: number, bz: number) {
    const l = Math.sqrt((bx - ax) ** 2 + (bz - az) ** 2);
    if (l > 26) return false;
    const n = Math.ceil(l / 0.7);
    const ox = n ? ((bz - az) / l) * 0.6 : 0;
    const oz = n ? (-(bx - ax) / l) * 0.6 : 0;
    for (let i = 1; i <= n; i++) {
      const x = ax + ((bx - ax) * i) / n;
      const z = az + ((bz - az) * i) / n;
      if (this.blocked(cellOf(x + ox, z + oz)) || this.blocked(cellOf(x - ox, z - oz))) return false;
    }
    return true;
  }

  /** Moves a soldier out of blocked cells. */
  push(p: { x: number; z: number }, r: number) {
    for (let pass = 0; pass < 2; pass++) {
      const c0 = cellOf(p.x, p.z);
      const i0 = c0 % COLS;
      const j0 = Math.floor(c0 / COLS);
      for (let j = Math.max(0, j0 - 1); j <= Math.min(ROWS - 1, j0 + 1); j++) {
        for (let i = Math.max(0, i0 - 1); i <= Math.min(COLS - 1, i0 + 1); i++) {
          const c = j * COLS + i;
          if (!this.blocked(c)) continue;
          const x0 = i * CELL - HALF_X;
          const z0 = j * CELL - HALF_Z;
          const nx = clamp(p.x, x0, x0 + CELL);
          const nz = clamp(p.z, z0, z0 + CELL);
          const dx = p.x - nx;
          const dz = p.z - nz;
          const d = Math.sqrt(dx * dx + dz * dz);
          if (d >= r) continue;
          if (d > 1e-4) {
            p.x = nx + (dx / d) * r;
            p.z = nz + (dz / d) * r;
          } else {
            // Caught inside, for example under a new building: leave by the nearest open side.
            const sides = [[x0 - r, p.z, c - 1], [x0 + CELL + r, p.z, c + 1], [p.x, z0 - r, c - COLS], [p.x, z0 + CELL + r, c + COLS]];
            const free = sides.filter(([, , n]) => n >= 0 && n < N && !this.blocked(n));
            const [x, z] = (free.length ? free : sides).reduce((a, b) => (Math.abs(a[0] - p.x) + Math.abs(a[1] - p.z) < Math.abs(b[0] - p.x) + Math.abs(b[1] - p.z) ? a : b));
            p.x = x;
            p.z = z;
          }
        }
      }
    }
  }

  // --- the ground under a player, as the co-op body expects it --------------

  height(x: number, z: number) {
    const fx = clamp((x + HALF_X) / CELL, 0, COLS - 0.001);
    const fz = clamp((z + HALF_Z) / CELL, 0, ROWS - 0.001);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const u = fx - i;
    const v = fz - j;
    const k = j * GX + i;
    const H = this.heights;
    return u + v < 1
      ? H[k] + (H[k + 1] - H[k]) * u + (H[k + GX] - H[k]) * v
      : H[k + GX + 1] + (H[k + GX] - H[k + GX + 1]) * (1 - u) + (H[k + 1] - H[k + GX + 1]) * (1 - v);
  }
  normal(x: number, z: number): V3 {
    const e = 0.9;
    const nx = this.height(x - e, z) - this.height(x + e, z);
    const nz = this.height(x, z - e) - this.height(x, z + e);
    const l = Math.sqrt(nx * nx + 4 * e * e + nz * nz);
    return { x: nx / l, y: (2 * e) / l, z: nz / l };
  }

  private index(s: Solid) {
    const reach = s.r + 1.5;
    for (let i = Math.floor((s.x - reach) / 8); i <= Math.floor((s.x + reach) / 8); i++) {
      for (let j = Math.floor((s.z - reach) / 8); j <= Math.floor((s.z + reach) / 8); j++) {
        const key = (i + 64) * 256 + j + 64;
        const b = this.buckets.get(key);
        if (b) b.push(s);
        else this.buckets.set(key, [s]);
      }
    }
  }
  private *around(x: number, z: number): Generator<Solid> {
    yield* this.buckets.get((Math.floor(x / 8) + 64) * 256 + Math.floor(z / 8) + 64) ?? [];
    yield* this.works.values();
    yield* this.guests;
  }

  ground(x: number, z: number, y: number, step: number) {
    let g = this.height(x, z);
    // The cliff between land and void is no slope to stand on.
    if (g < CLIFF_Y) return VOID_Y;
    for (const c of this.around(x, z)) {
      if (c.y1 > y + step || c.y1 <= g) continue;
      if ((x - c.x) ** 2 + (z - c.z) ** 2 < (c.r + 0.12) ** 2) g = c.y1;
    }
    return g;
  }
  resolve(p: V3, r: number, h: number, step: number) {
    let hit = false;
    for (const c of this.around(p.x, p.z)) {
      if (p.y + h <= c.y0 || p.y + step >= c.y1) continue;
      const dx = p.x - c.x;
      const dz = p.z - c.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      const min = c.r + r;
      if (d >= min) continue;
      p.x = d > 1e-4 ? c.x + (dx / d) * min : c.x + min;
      p.z = d > 1e-4 ? c.z + (dz / d) * min : c.z;
      hit = true;
    }
    return hit;
  }
  ceiling() {
    return Infinity;
  }

  /** The first thing a ray meets; `skip` is a building the ray may pass. */
  raycast(o: V3, d: V3, max: number, skip = -1): Hit | null {
    let best: Hit | null = null;
    let prev = 0;
    for (let t = 0; t < max; ) {
      t = Math.min(max, t + 0.9);
      if (o.y + d.y * t < this.height(o.x + d.x * t, o.z + d.z * t)) {
        let a = prev;
        let b = t;
        for (let i = 0; i < 7; i++) {
          const m = (a + b) / 2;
          if (o.y + d.y * m < this.height(o.x + d.x * m, o.z + d.z * m)) b = m;
          else a = m;
        }
        best = { t: b, n: this.normal(o.x + d.x * b, o.z + d.z * b), id: 0 };
        max = b;
        break;
      }
      prev = t;
    }
    const flat = d.x * d.x + d.z * d.z;
    const test = (c: Solid, id: number) => {
      const ox = o.x - c.x;
      const oz = o.z - c.z;
      const b = ox * d.x + oz * d.z;
      if (flat > 1e-7) {
        const disc = b * b - flat * (ox * ox + oz * oz - c.r * c.r);
        if (disc < 0) return;
        const t = (-b - Math.sqrt(disc)) / flat;
        const y = o.y + d.y * t;
        if (t > 0 && t < max && y >= c.y0 && y <= c.y1) {
          best = { t, n: { x: (ox + d.x * t) / c.r, y: 0, z: (oz + d.z * t) / c.r }, id };
          max = t;
          return;
        }
      }
      if (d.y < -1e-6) {
        const t = (c.y1 - o.y) / d.y;
        if (t > 0 && t < max && (ox + d.x * t) ** 2 + (oz + d.z * t) ** 2 <= c.r * c.r) {
          best = { t, n: { x: 0, y: 1, z: 0 }, id };
          max = t;
        }
      }
    };
    for (const s of this.stones) test(s, 0);
    for (const [id, s] of this.works) if (id !== skip) test(s, id);
    return best;
  }
  /** Nothing solid stands between two points; `skip` is the building one of them belongs to. */
  clear(a: V3, b: V3, skip = -1) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (l < 0.5) return true;
    return !this.raycast(a, { x: dx / l, y: dy / l, z: dz / l }, l - 0.3, skip);
  }

  /** Changes when two machines have built different land. */
  sum() {
    let h = 0x811c9dc5;
    for (const v of this.heights) h = Math.imul(h ^ Math.round(v * 32), 0x01000193);
    for (const r of this.rocks) h = Math.imul(h ^ Math.round(r.x * 32) ^ Math.round(r.z * 32), 0x01000193);
    return h >>> 0;
  }

  /** Traders who never move: the team that owns a home shop, or null for those in the woods. */
  readonly traders: readonly { x: number; z: number; yaw: number; team: Team | null }[] = ([1, -1] as const).flatMap((k) => TRADERS.map(([x, z], i) => {
    // Each looks where people come from: the home one at the lighthouse, the others at the nearest height.
    const [tx, tz] = i ? PEAK_LAMPS[i - 1] : HOME;
    return { x: x * k, z: z * k, yaw: Math.atan2((tx - x) * k, (tz - z) * k), team: i ? null : k > 0 ? (0 as const) : (1 as const) };
  }));
  /** Bodies that come and go without touching the grid, such as the tram. */
  guests: Solid[] = [];

  /** The order of lamps on a road as a team meets them. */
  road(team: Team, lane: number) {
    const ids = [lampId(lane, 0), lampId(lane, 1), lampId(lane, 2)];
    return team === 0 ? ids : ids.reverse();
  }
}

/** The solid part of each building. */
export const SHAPE: Record<BuildingId, { r: number; h: number }> = {
  beacon: { r: 2.4, h: 13 }, tower: { r: 1.45, h: 7.4 }, barracks: { r: 2.7, h: 5 }, forge: { r: 1.6, h: 3 },
};
const DI = [1, -1, 0, 0, 1, 1, -1, -1];
const DJ = [0, 0, 1, -1, 1, -1, 1, -1];

/** How far behind a trader his tent or table stands. */
export const STALL = 2.6;

export const enemyOf = (t: Team): Team => (t === 0 ? 1 : 0);
export const isTeam = (s: Side): s is Team => s !== 2;
