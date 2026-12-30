import { clamp, clamp01, lerp, range, smoothstep, TAU, type makeNoise, type Rng } from "../core/util";
import type { Biome } from "../data/biomes";
import type { LandType, Level } from "../data/levels";

export const CELL = 1.75;
/** How many times wider than the first islands of the game a level is. */
const SCALE = { small: 1.5, medium: 2.2, large: 3, huge: 3.7 } as const;
export const scaleOf = (level: Level) => (level.delve ? 0.85 : SCALE[level.size ?? "medium"]);
/** Positions travel as 16 bits in steps of 1/64 m: nothing may lie farther than 512 m from the middle. */
const MAX_HALF = 490;
/** Points along one side of the height grid of a level. */
export const gridOf = (level: Level) => 2 * Math.ceil(Math.min(MAX_HALF, 113 * scaleOf(level) + 72) / CELL) + 1;
export const halfOf = (grid: number) => ((grid - 1) * CELL) / 2;
export const MAX_GRID = 2 * Math.ceil(MAX_HALF / CELL) + 1;
export const ARENA_R = 28;
/** Ground this low is open air. */
export const VOID = -75;
/** Steepest way anybody is expected to walk, metres up per metre along. */
export const CLIMB = 1.1;

type Noise = ReturnType<typeof makeNoise>;

/** A flat spot of the route. */
export interface Place {
  k: "gate" | "tram" | "beacon" | "haven" | "spot";
  x: number;
  z: number;
  r: number;
  h: number;
}
export interface Ground {
  heights: Float32Array;
  /** Height of the vault over each grid point, under the ground only. Where it is lower than the floor there is rock. */
  roof: Float32Array | null;
  /** Metres to the edge of the ground at each grid point, below zero over the emptiness. Only where pieces of ground hang in the abyss. */
  edge: Float32Array | null;
  /** How much of a trodden road each grid point is, 0 to 1. */
  trail: Float32Array;
  /** The gate first, then the tram, the three beacons and the rest. */
  places: Place[];
  /** Roads as pairs of places. */
  links: [number, number][];
}

interface Land {
  /** Places besides the gate, the tram and the beacons. */
  spots: number;
  gap: number;
  /** Farthest a place lies from the middle. */
  reach: number;
  /** Half the width of a road, and of its slope into the land around. */
  road: number;
  bank: number;
  /** How far the flat ground of a place blends into the land. */
  apron: number;
  /** Extra roads by the `paths` of the level: few, normal, many. */
  loops: readonly [number, number, number];
  trees: number;
  /** Height of the route itself. */
  route(c: Ctx, x: number, z: number): number;
  /** The land between the roads: `d` is the distance to the nearest road or place, `h` the height of that road. */
  base(c: Ctx, x: number, z: number, d: number, h: number): number;
}
interface Ctx {
  rng: Rng;
  noise: Noise;
  biome: Biome;
  /** Size of the whole land and height of everything on it, 1 by default. */
  scale: number;
  half: number;
  /** Height of a mountain: a wide one is taller, though not as steep. */
  peak: number;
  tall: number;
  places: Place[];
  /** Those of the places that can touch the ground being laid now. */
  close: Place[];
  craters: { x: number; z: number; r: number }[];
  pits: { x: number; z: number; r: number }[];
}

/** Share of the way to the shore; the shore itself wanders by `wild` metres. */
function shore(c: Ctx, x: number, z: number, r: number, wild: number) {
  const d = Math.hypot(x, z) || 1;
  return d / Math.min(c.half - 14, r * c.scale + c.noise.fbm((x / d) * 1.4 + 5, (z / d) * 1.4 - 3, 3) * wild);
}
const cut = (h: number, e: number) => lerp(h, VOID, smoothstep(0.95, 1.12, e) ** 0.8);

/** The hills of the chapter: rounded, stepped or cratered. */
function hills(c: Ctx, x: number, z: number) {
  const { amp, step, freq, bump } = c.biome.land;
  const v = clamp01(c.noise.fbm(x * freq + 3, z * freq - 7, 4) * 0.95 + 0.42) * amp;
  let h = v;
  if (step > 0) {
    const q = Math.floor(v / step);
    h = (q + smoothstep(0.62, 0.98, v / step - q)) * step;
  }
  for (const o of c.pits) {
    const d = Math.hypot(x - o.x, z - o.z) / o.r;
    if (d < 1.5) h += (d < 1 ? (d * d - 0.62) * 0.36 : 0.137 * (1 - smoothstep(1, 1.5, d))) * o.r;
  }
  return h * c.tall + c.noise.fbm(x * 0.05, z * 0.05, 3) * bump;
}
/** Long rises and hollows of a wide land, so that its ends lie at different heights. */
const swell = (c: Ctx, x: number, z: number) => c.noise.fbm(x * 0.0055 + 40, z * 0.0055 - 11, 2) * 26 * Math.sqrt(c.scale - 1) * c.tall;
/** Holes through the island away from roads: a wide land is not one plate. */
const pierce = (c: Ctx, x: number, z: number, d: number, h: number) =>
  lerp(h, VOID, smoothstep(0.3, 0.37, c.noise.fbm(x * 0.009 - 70, z * 0.009 + 33, 3)) * smoothstep(17, 27, d));
const cone = (c: Ctx, x: number, z: number) => c.peak * clamp01(1 - Math.hypot(x, z) / (122 * c.scale)) ** 1.15;

export const LAND: Record<Exclude<LandType, "abyss">, Land> = {
  hills: {
    spots: 5, gap: 38, reach: 92, road: 3.5, bank: 9, apron: 15, loops: [0, 2, 5], trees: 120,
    route: (c, x, z) => 6 + hills(c, x, z) + swell(c, x, z),
    base: (c, x, z, d) => cut(pierce(c, x, z, d, Math.max(1, 6 + hills(c, x, z) + swell(c, x, z))), shore(c, x, z, 106, 58)),
  },
  mountains: {
    spots: 5, gap: 40, reach: 92, road: 5.5, bank: 5, apron: 7, loops: [0, 1, 2], trees: 110,
    route: (c, x, z) => 3 + cone(c, x, z),
    base: (c, x, z) => {
      // Ridges run sharp between the ledges, higher where no road passes.
      const f = 0.021 / c.scale ** 0.45;
      const ridge = 1 - Math.abs(c.noise.fbm(x * f, z * f, 4)) * 2.8;
      return cut(Math.max(1.5, cone(c, x, z) + ridge * 17 * c.scale ** 0.4 * c.tall - 3), shore(c, x, z, 111, 40));
    },
  },
  forest: {
    spots: 7, gap: 33, reach: 98, road: 3.6, bank: 6, apron: 9, loops: [2, 5, 8], trees: 300,
    route: (c, x, z) => 6 + c.noise.fbm(x * 0.013, z * 0.013, 2) * 16 * c.tall + swell(c, x, z),
    base: (c, x, z, d) => cut(pierce(c, x, z, d, Math.max(1, 6.5 + swell(c, x, z) + (c.noise.fbm(x * 0.013, z * 0.013, 2) * 16 + c.noise.fbm(x * 0.045, z * 0.045, 3) * 5) * c.tall)), shore(c, x, z, 107, 58)),
  },
  canyon: {
    spots: 7, gap: 35, reach: 92, road: 7, bank: 4, apron: 4, loops: [1, 4, 7], trees: 100,
    route: (c, x, z) => 4 + c.noise.fbm(x * 0.012, z * 0.012, 2) * 9,
    base: (c, x, z, d, h) => {
      const top = 25 * c.tall + Math.round(c.noise.fbm(x * 0.02, z * 0.02, 3) * 5) * 4;
      const wall = smoothstep(9, 15, d + c.noise.fbm(x * 0.05, z * 0.05, 3) * 8);
      // The outer wall leans in, so that the shore never opens a gap into a road.
      return cut(lerp(h, Math.max(h + 9, top), wall), shore(c, x, z, 113, 36));
    },
  },
  archipelago: {
    spots: 7, gap: 42, reach: 101, road: 3.3, bank: 1.6, apron: 9, loops: [1, 3, 5], trees: 100,
    route: (c, x, z) => 10 + c.noise.noise(x * 0.03, z * 0.03) * 10 * c.tall,
    base: (c, x, z) => {
      let best = -1;
      let h = 0;
      for (const p of c.close) {
        const v = 1 - dist(x - p.x, z - p.z) / ((p.r + 11) * c.scale ** 0.35 + c.noise.fbm(x * 0.045 + p.x, z * 0.045 + p.z, 3) * 18);
        if (v > best) {
          best = v;
          h = p.h;
        }
      }
      return lerp(VOID, h + c.noise.fbm(x * 0.05, z * 0.05, 3) * 5, smoothstep(-0.05, 0.1, best));
    },
  },
  ring: {
    spots: 7, gap: 34, reach: 96, road: 4.6, bank: 2.4, apron: 6, loops: [0, 1, 2], trees: 110,
    route: (c, x, z) => 10 + c.noise.fbm(x * 0.016, z * 0.016, 2) * 20 * c.tall,
    base: (c, x, z) => {
      const d = Math.hypot(x, z);
      const w = c.noise.fbm(x * 0.022, z * 0.022, 3);
      const band = Math.abs(d - RING * c.scale + w * 14) - (22 * c.scale ** 0.6 - w * 9);
      const core = d - ARENA_R - 5 - w * 6;
      let edge = Math.min(smoothstep(0, 8, band), smoothstep(0, 6, core));
      // Stepping stones of a wide ring.
      for (const p of c.close) if (edge > 0) edge = Math.min(edge, smoothstep(0, 7, dist(x - p.x, z - p.z) - p.r - 9 - w * 12));
      return lerp(9 + c.noise.fbm(x * 0.03, z * 0.03, 4) * 15 * c.tall, VOID, edge);
    },
  },
  // The floor climbs into the vault all around the halls and tunnels: what lies beyond is rock.
  cave: {
    spots: 8, gap: 41, reach: 94, road: 5, bank: 4, apron: 5, loops: [1, 4, 7], trees: 70,
    route: (c, x, z) => 14 + c.noise.fbm(x * 0.012, z * 0.012, 2) * 22 * c.tall,
    base: (c, x, z, d, h) => h + c.noise.fbm(x * 0.06, z * 0.06, 2) * 1.6 + smoothstep(7, 16, d + c.noise.fbm(x * 0.05, z * 0.05, 3) * 11) * 62,
  },
};

/** How high the vault hangs over a place; a tunnel has `TUNNEL`. */
const vault = (p: Place) => (p.k === "gate" ? 36 : p.k === "beacon" ? 20 : p.k === "tram" ? 15 : 8 + p.r * 0.7);
const TUNNEL = 8;

/** Radius of the ring at scale 1. */
const RING = 91;

/** Much faster than `Math.hypot`, and rounds the same on every machine. */
const dist = (x: number, z: number) => Math.sqrt(x * x + z * z);
const away = (a: Place, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
const polar = (k: Place["k"], a: number, d: number, r: number): Place => ({ k, x: Math.cos(a) * d, z: Math.sin(a) * d, r, h: 0 });

/** Two roads climb around the mountain from the tram and meet under the top. */
function climb(c: Ctx, reach: number): { places: Place[]; links: [number, number][] } {
  const { rng } = c;
  const a0 = rng() * TAU;
  const places = [polar("gate", 0, 0, ARENA_R), polar("tram", a0, reach, 14)];
  const links: [number, number][] = [];
  const all = Math.round(8 * c.scale ** 0.85);
  const left = Math.round(all * (rng() < 0.5 ? 0.4 : 0.5));
  const span = range(rng, 0.42, 0.58);
  const top = 60 * c.scale ** 0.55;
  for (const [dir, n, arc] of [[1, left, span], [-1, all - left, 0.94 - span]] as const) {
    let prev = 1;
    for (let i = 1; i <= n; i++) {
      const k = i / n;
      places.push(polar("spot", a0 + dir * TAU * arc * k + range(rng, -0.05, 0.05), lerp(reach, top, k ** 1.25), 9));
      links.push([prev, places.length - 1]);
      prev = places.length - 1;
    }
    links.push([prev, 0]);
  }
  return { places, links };
}

/** The shortest roads that reach every place, starting from those already joined. */
function reachAll(places: readonly Place[], links: [number, number][], joined: number[], bar: (i: number, j: number) => boolean = () => false) {
  const from = new Map<number, [number, number]>();
  const near = (i: number) => places.forEach((p, j) => {
    if (joined.includes(j) || bar(i, j)) return;
    const d = away(places[i], p);
    if (d < (from.get(j)?.[1] ?? Infinity)) from.set(j, [i, d]);
  });
  joined.forEach(near);
  while (from.size) {
    const [j, [i]] = [...from].reduce((a, b) => (b[1][1] < a[1][1] ? b : a));
    from.delete(j);
    links.push([i, j]);
    joined.push(j);
    near(j);
  }
}

/** Side of the squares of ground that are laid together, in grid points. */
const BLOCK = 16;
/** Farther than this a road no longer pulls the ground. */
const PULL = 90;

/** Lays the places and roads of the route, then the land around them. */
export function layGround(level: Level, biome: Biome, rng: Rng, noise: Noise): Ground {
  if (level.land === "abyss") throw new Error("the abyss is laid by layVoid");
  const land = LAND[level.land];
  const grid = gridOf(level);
  const half = halfOf(grid);
  const scale = scaleOf(level);
  const tall = level.relief === "low" ? 0.7 : level.relief === "high" ? 1.25 : 1;
  const c: Ctx = { rng, noise, biome, places: [], close: [], craters: [], pits: [], scale, half, tall, peak: 54 * tall * scale ** 0.6 };
  const reach = Math.min(land.reach * scale, half - 38);
  const amount = level.paths === "few" ? 0 : level.paths === "many" ? 2 : 1;
  let links: [number, number][] = [];
  const cost = (i: number, j: number) => away(c.places[i], c.places[j]);
  const joined = (i: number, j: number) => links.some(([a, b]) => (a === i && b === j) || (a === j && b === i));
  // A wide land has more places, and they lie farther apart.
  const spread = scale ** 0.35;
  const want = Math.round((5 + land.spots) * scale ** 1.15);
  const fill = (n: number, at: () => Place) => {
    for (let tries = 0; tries < 9000 && c.places.length < n; tries++) {
      const p = at();
      const gap = land.gap * spread * (1 - tries / 21000);
      if (c.places.every((q) => away(q, p) > gap + (q.r - 9) * 0.8)) c.places.push(p);
    }
  };
  const cave = level.land === "cave";
  const anywhere = () => polar("spot", rng() * TAU, Math.sqrt(rng()) * reach, level.delve ? range(rng, 13, 20) : cave ? range(rng, 10, 23) : 9);
  const loops = (n: number) => {
    const spare: [number, number][] = [];
    for (let i = 0; i < c.places.length; i++) for (let j = i + 1; j < c.places.length; j++) if (!joined(i, j) && cost(i, j) < 85 * spread) spare.push([i, j]);
    spare.sort((a, b) => cost(...a) - cost(...b));
    // Every other of the short ones, so that the loops do not gather in one corner.
    const pickFrom = spare.slice(0, n * 2);
    links.push(...(pickFrom.length < n * 2 ? spare.slice(0, n) : pickFrom.filter((_, i) => i % 2 === 0)));
  };
  const extra = Math.round(land.loops[amount] * scale ** 1.15);

  if (level.land === "mountains") {
    ({ places: c.places, links } = climb(c, reach));
    const own = c.places.map((_, i) => i);
    // Side valleys leave the two roads. The top is reached only by them.
    fill(want, anywhere);
    reachAll(c.places, links, own, (i) => i === 0);
    loops(extra);
  } else if (level.land === "ring") {
    const a0 = rng() * TAU;
    const mid = RING * scale;
    c.places.push(polar("gate", 0, 0, ARENA_R), polar("tram", a0, mid, 14));
    const inner = scale > 1.3 ? Math.round(3 * scale) : 0;
    fill(want - inner, () => polar("spot", rng() * TAU, mid + range(rng, -7, 7) * scale, 9));
    const order = c.places.map((_, i) => i).slice(1).sort((a, b) => Math.atan2(c.places[a].z, c.places[a].x) - Math.atan2(c.places[b].z, c.places[b].x));
    order.forEach((i, k) => links.push([i, order[(k + 1) % order.length]]));
    // Bridges to the middle never start at the tram; over a wide gap they step from stone to stone.
    const ends = order.filter((i) => i !== 1);
    const turn = Math.floor(rng() * ends.length);
    const n = Math.max(2 + amount, Math.floor(inner / 2));
    for (let k = 0; k < n; k++) {
      let i = ends[(turn + Math.floor((k * ends.length) / n)) % ends.length];
      const a = Math.atan2(c.places[i].z, c.places[i].x);
      for (let s = 0; s < (inner ? 2 : 0); s++) {
        c.places.push(polar("spot", a + range(rng, -0.22, 0.22), ARENA_R + 12 + (mid - ARENA_R - 24) * (s ? 0.33 : 0.66), 9));
        links.push([i, c.places.length - 1]);
        i = c.places.length - 1;
      }
      if (!joined(i, 0)) links.push([i, 0]);
    }
  } else {
    const a0 = rng() * TAU;
    // The master of the island waits in the middle, aside, or at the far end.
    c.places.push(polar("gate", a0 + Math.PI + range(rng, -1.2, 1.2), rng() * 58 * scale, ARENA_R), polar("tram", a0, reach, 14));
    fill(want, anywhere);
    reachAll(c.places, links, [0]);
    loops(extra);
  }

  // Beacons take the places farthest from everything that matters already.
  for (let b = 0; b < (level.delve ? 0 : 3); b++) {
    const main = c.places.filter((p) => p.k !== "spot");
    let best: Place | null = null;
    let far = -1;
    for (const p of c.places) {
      const d = p.k === "spot" ? Math.min(...main.map((q) => away(p, q))) : -1;
      if (d > far) {
        far = d;
        best = p;
      }
    }
    if (best) Object.assign(best, { k: "beacon", r: 14 });
  }
  if (level.haven) {
    // The camp stands halfway down.
    const [gate, tram] = c.places;
    const off = (p: Place) => Math.abs(away(p, gate) - away(p, tram)) + (away(p, gate) + away(p, tram)) * 0.3;
    const free = c.places.filter((p) => p.k === "spot").sort((a, b) => off(a) - off(b));
    if (free.length) Object.assign(free[0], { k: "haven", r: 14 });
  }
  const rank = { gate: 0, tram: 1, beacon: 2, haven: 3, spot: 4 };
  const order = c.places.map((_, i) => i).sort((a, b) => rank[c.places[a].k] - rank[c.places[b].k] || a - b);
  links = links.map(([a, b]) => [order.indexOf(a), order.indexOf(b)]);
  c.places = order.map((i) => c.places[i]);

  for (let i = 0; i < biome.land.craters * scale * scale && level.land === "hills"; i++) {
    const a = rng() * TAU;
    const d = Math.sqrt(range(rng, 0.1, 1)) * 100 * scale;
    c.craters.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: range(rng, 8, 17) });
  }
  c.pits = c.craters;
  for (const p of c.places) p.h = Math.max(2, land.route(c, p.x, p.z));
  // No road may be steeper than people can run: neighbours pull each other to a fair grade.
  for (let pass = 0; pass < 200; pass++) {
    for (const [i, j] of links) {
      const a = c.places[i];
      const b = c.places[j];
      const over = Math.abs(a.h - b.h) - 0.5 * Math.max(4, away(a, b) - a.r - b.r);
      if (over <= 0) continue;
      const s = (Math.sign(a.h - b.h) * over) / 2;
      a.h -= s;
      b.h += s;
    }
  }

  const heights = new Float32Array(grid * grid).fill(VOID);
  const trail = new Float32Array(grid * grid);
  const roof = cave ? new Float32Array(grid * grid) : null;
  const roads = links.map(([i, j]) => {
    const a = c.places[i];
    const b = c.places[j];
    const l = away(a, b) || 1;
    return { a, b, l, dx: (b.x - a.x) / l, dz: (b.z - a.z) / l, free: Math.max(4, l - a.r - b.r) };
  });
  const bend = level.land === "archipelago" || level.land === "ring" ? 7 : 13;
  const wide = (BLOCK * CELL * Math.SQRT2) / 2;
  // Only what lies near a square of ground shapes it: a big island takes as long per metre as a small one.
  for (let bj = 0; bj < grid; bj += BLOCK) {
    for (let bi = 0; bi < grid; bi += BLOCK) {
      const mx = (bi + BLOCK / 2) * CELL - half;
      const mz = (bj + BLOCK / 2) * CELL - half;
      c.close = c.places.filter((p) => dist(mx - p.x, mz - p.z) < p.r + 75 + wide);
      c.pits = c.craters.filter((p) => dist(mx - p.x, mz - p.z) < p.r * 1.5 + wide);
      const ways = roads.filter(({ a, l, dx, dz }) => {
        const t = clamp((mx - a.x) * dx + (mz - a.z) * dz, 0, l);
        return dist(mx - a.x - dx * t, mz - a.z - dz * t) < PULL + wide + bend;
      });
      for (let j = bj; j < Math.min(grid, bj + BLOCK); j++) {
        for (let i = bi; i < Math.min(grid, bi + BLOCK); i++) {
          const x = i * CELL - half;
          const z = j * CELL - half;
          let rim = PULL;
          for (const p of c.close) rim = Math.min(rim, dist(x - p.x, z - p.z) - p.r);
          // Roads wind, but run straight into the places they join.
          const loose = clamp01(rim / 14) * bend;
          const qx = x + noise.fbm(x * 0.03 + 9, z * 0.03, 2) * loose;
          const qz = z + noise.fbm(x * 0.03, z * 0.03 + 20, 2) * loose;
          let near = PULL;
          let sum = 0;
          let mass = 0;
          for (const { a, b, l, dx, dz, free } of ways) {
            const t = clamp((qx - a.x) * dx + (qz - a.z) * dz, 0, l);
            const d = dist(qx - a.x - dx * t, qz - a.z - dz * t);
            if (d >= PULL) continue;
            near = Math.min(near, d);
            const w = (1 / (d * d * d + 0.5)) * (1 - d / PULL) ** 2;
            sum += w * lerp(a.h, b.h, clamp01((t - a.r) / free));
            mass += w;
          }
          const road = mass > 0 ? sum / mass : 0;
          const d = Math.min(near, rim + land.road);
          let h = land.base(c, x, z, d, road);
          h = lerp(h, road, 1 - smoothstep(land.road, land.road + land.bank, near));
          for (const p of c.close) {
            const w = 1 - smoothstep(p.r, p.r + land.apron, dist(x - p.x, z - p.z));
            if (w > 0) h = lerp(h, p.h + noise.noise(x * 0.12, z * 0.12) * 0.18, w);
          }
          const k = j * grid + i;
          heights[k] = h;
          if (roof) {
            let level = road;
            let high = TUNNEL;
            for (const p of c.close) {
              const s = dist(x - p.x, z - p.z);
              level = lerp(level, p.h, 1 - smoothstep(p.r, p.r + land.apron, s));
              high = Math.max(high, lerp(vault(p), TUNNEL, smoothstep(p.r * 0.55, p.r + 9, s)));
            }
            const spike = Math.max(0, noise.noise(x * 0.21, z * 0.21) - 0.3) * 0.45;
            roof[k] = level + high * (1 - spike) + noise.fbm(x * 0.07 + 60, z * 0.07, 3) * 2.4 - Math.max(0, d - land.road) * 0.35;
          }
          trail[k] = 1 - smoothstep(land.road * 0.45, land.road * 0.85, near);
        }
      }
    }
  }
  return { heights, roof, edge: null, trail, places: c.places, links };
}
