import { clamp, clamp01, lerp, range, smoothstep, TAU, type makeNoise, type Rng } from "../core/util";
import type { Biome } from "../data/biomes";
import type { LandType, Level } from "../data/levels";

export const GRID = 161;
export const CELL = 1.75;
export const HALF = ((GRID - 1) * CELL) / 2;
export const ARENA_R = 28;
/** Ground this low is open air. */
export const VOID = -75;
/** Steepest way anybody is expected to walk, metres up per metre along. */
export const CLIMB = 1.1;

type Noise = ReturnType<typeof makeNoise>;

/** A flat spot of the route. */
export interface Place {
  k: "gate" | "tram" | "beacon" | "spot";
  x: number;
  z: number;
  r: number;
  h: number;
}
export interface Ground {
  heights: Float32Array;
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
  tall: number;
  places: Place[];
  craters: { x: number; z: number; r: number }[];
}

/** Share of the way to the shore; the shore itself wanders by `wild` metres. */
function shore(c: Ctx, x: number, z: number, r: number, wild: number) {
  const d = Math.hypot(x, z) || 1;
  return d / Math.min(HALF - 14, r * c.scale + c.noise.fbm((x / d) * 1.4 + 5, (z / d) * 1.4 - 3, 3) * wild);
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
  for (const o of c.craters) {
    const d = Math.hypot(x - o.x, z - o.z) / o.r;
    if (d < 1.5) h += (d < 1 ? (d * d - 0.62) * 0.36 : 0.137 * (1 - smoothstep(1, 1.5, d))) * o.r;
  }
  return h * c.tall + c.noise.fbm(x * 0.05, z * 0.05, 3) * bump;
}
const cone = (c: Ctx, x: number, z: number) => 54 * c.tall * clamp01(1 - Math.hypot(x, z) / (122 * c.scale)) ** 1.15;

export const LAND: Record<LandType, Land> = {
  hills: {
    spots: 5, gap: 38, reach: 92, road: 3.5, bank: 9, apron: 15, loops: [0, 2, 5], trees: 120,
    route: (c, x, z) => hills(c, x, z),
    base: (c, x, z) => cut(hills(c, x, z), shore(c, x, z, 106, 58)),
  },
  mountains: {
    spots: 5, gap: 40, reach: 92, road: 5.5, bank: 5, apron: 7, loops: [0, 1, 2], trees: 110,
    route: (c, x, z) => 3 + cone(c, x, z),
    base: (c, x, z) => {
      // Ridges run sharp between the ledges, higher where no road passes.
      const ridge = 1 - Math.abs(c.noise.fbm(x * 0.021, z * 0.021, 4)) * 2.8;
      return cut(Math.max(1.5, cone(c, x, z) + ridge * 17 * c.tall - 3), shore(c, x, z, 111, 40));
    },
  },
  forest: {
    spots: 7, gap: 33, reach: 98, road: 3.6, bank: 6, apron: 9, loops: [2, 5, 8], trees: 300,
    route: (c, x, z) => 6 + c.noise.fbm(x * 0.013, z * 0.013, 2) * 16 * c.tall,
    base: (c, x, z) => cut(6.5 + (c.noise.fbm(x * 0.013, z * 0.013, 2) * 16 + c.noise.fbm(x * 0.045, z * 0.045, 3) * 5) * c.tall, shore(c, x, z, 107, 58)),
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
      for (const p of c.places) {
        const v = 1 - dist(x - p.x, z - p.z) / (p.r + 11 + c.noise.fbm(x * 0.045 + p.x, z * 0.045 + p.z, 3) * 18);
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
      const band = Math.abs(d - 91 * c.scale + w * 14) - (22 - w * 9);
      const core = d - ARENA_R - 5 - w * 6;
      const edge = Math.min(smoothstep(0, 8, band), smoothstep(0, 6, core));
      return lerp(9 + c.noise.fbm(x * 0.03, z * 0.03, 4) * 15 * c.tall, VOID, edge);
    },
  },
};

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
  const left = rng() < 0.5 ? 3 : 4;
  const span = range(rng, 0.42, 0.58);
  for (const [dir, n, arc] of [[1, left, span], [-1, 8 - left, 0.94 - span]] as const) {
    let prev = 1;
    for (let i = 1; i <= n; i++) {
      const k = i / n;
      places.push(polar("spot", a0 + dir * TAU * arc * k + range(rng, -0.05, 0.05), lerp(reach, 60 * c.scale, k ** 1.25), 9));
      links.push([prev, places.length - 1]);
      prev = places.length - 1;
    }
    links.push([prev, 0]);
  }
  return { places, links };
}

/** Lays the places and roads of the route, then the land around them. */
export function layGround(level: Level, biome: Biome, rng: Rng, noise: Noise): Ground {
  const land = LAND[level.land];
  const size = level.size ?? "medium";
  const c: Ctx = {
    rng, noise, biome, places: [], craters: [],
    scale: size === "small" ? 0.88 : size === "large" ? 1.07 : 1,
    tall: level.relief === "low" ? 0.7 : level.relief === "high" ? 1.25 : 1,
  };
  const reach = Math.min(land.reach * c.scale, HALF - 38);
  const amount = level.paths === "few" ? 0 : level.paths === "many" ? 2 : 1;
  let links: [number, number][] = [];
  const cost = (i: number, j: number) => away(c.places[i], c.places[j]);
  const joined = (i: number, j: number) => links.some(([a, b]) => (a === i && b === j) || (a === j && b === i));

  if (level.land === "mountains") ({ places: c.places, links } = climb(c, reach));
  else {
    const ring = level.land === "ring";
    const a0 = rng() * TAU;
    const tram = polar("tram", a0, ring ? 91 * c.scale : reach, 14);
    // The master of the island waits in the middle, aside, or at the far end.
    const gate = ring ? polar("gate", 0, 0, ARENA_R) : polar("gate", a0 + Math.PI + range(rng, -1.2, 1.2), rng() * 58 * c.scale, ARENA_R);
    c.places.push(gate, tram);
    const want = 5 + land.spots + (size === "small" ? -1 : size === "large" ? 1 : 0);
    for (let tries = 0; tries < 3000 && c.places.length < want; tries++) {
      const d = ring ? 91 * c.scale + range(rng, -7, 7) : Math.sqrt(rng()) * reach;
      const p = polar("spot", rng() * TAU, d, 9);
      const gap = land.gap * c.scale * (1 - tries / 7000);
      if (c.places.every((q) => away(q, p) > gap + (q.r - 9) * 0.8)) c.places.push(p);
    }
    const n = c.places.length;
    if (ring) {
      const order = c.places.map((_, i) => i).slice(1).sort((a, b) => Math.atan2(c.places[a].z, c.places[a].x) - Math.atan2(c.places[b].z, c.places[b].x));
      order.forEach((i, k) => links.push([i, order[(k + 1) % order.length]]));
      // Bridges to the middle never start at the tram.
      const ends = order.filter((i) => i !== 1);
      const turn = Math.floor(rng() * ends.length);
      for (let k = 0; k < 2 + amount; k++) {
        const i = ends[(turn + Math.floor((k * ends.length) / (2 + amount))) % ends.length];
        if (!joined(i, 0)) links.push([i, 0]);
      }
    } else {
      // The shortest roads that reach every place, and then some that make loops.
      const inside = [0];
      while (inside.length < n) {
        let best: [number, number] = [0, 0];
        let low = Infinity;
        for (const i of inside) {
          for (let j = 1; j < n; j++) {
            if (inside.includes(j) || cost(i, j) >= low) continue;
            low = cost(i, j);
            best = [i, j];
          }
        }
        links.push(best);
        inside.push(best[1]);
      }
      const spare: [number, number][] = [];
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (!joined(i, j) && cost(i, j) < 85) spare.push([i, j]);
      spare.sort((a, b) => cost(...a) - cost(...b));
      links.push(...spare.slice(0, land.loops[amount]));
    }
  }

  // Beacons take the places farthest from everything that matters already.
  for (let b = 0; b < 3; b++) {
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
  const rank = { gate: 0, tram: 1, beacon: 2, spot: 3 };
  const order = c.places.map((_, i) => i).sort((a, b) => rank[c.places[a].k] - rank[c.places[b].k] || a - b);
  links = links.map(([a, b]) => [order.indexOf(a), order.indexOf(b)]);
  c.places = order.map((i) => c.places[i]);

  for (let i = 0; i < biome.land.craters && level.land === "hills"; i++) {
    const a = rng() * TAU;
    const d = range(rng, 30, 100);
    c.craters.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: range(rng, 8, 17) });
  }
  for (const p of c.places) p.h = Math.max(2, land.route(c, p.x, p.z));
  // No road may be steeper than people can run: neighbours pull each other to a fair grade.
  for (let pass = 0; pass < 60; pass++) {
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

  const heights = new Float32Array(GRID * GRID);
  const trail = new Float32Array(GRID * GRID);
  const roads = links.map(([i, j]) => {
    const a = c.places[i];
    const b = c.places[j];
    const l = away(a, b) || 1;
    return { a, b, l, dx: (b.x - a.x) / l, dz: (b.z - a.z) / l, free: Math.max(4, l - a.r - b.r) };
  });
  const bend = level.land === "archipelago" || level.land === "ring" ? 7 : 13;
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      const x = i * CELL - HALF;
      const z = j * CELL - HALF;
      let rim = Infinity;
      for (const p of c.places) rim = Math.min(rim, dist(x - p.x, z - p.z) - p.r);
      // Roads wind, but run straight into the places they join.
      const loose = clamp01(rim / 14) * bend;
      const qx = x + noise.fbm(x * 0.03 + 9, z * 0.03, 2) * loose;
      const qz = z + noise.fbm(x * 0.03, z * 0.03 + 20, 2) * loose;
      let near = Infinity;
      let sum = 0;
      let mass = 0;
      for (const { a, b, l, dx, dz, free } of roads) {
        const t = clamp((qx - a.x) * dx + (qz - a.z) * dz, 0, l);
        const d = dist(qx - a.x - dx * t, qz - a.z - dz * t);
        near = Math.min(near, d);
        const w = 1 / (d * d * d + 0.5);
        sum += w * lerp(a.h, b.h, clamp01((t - a.r) / free));
        mass += w;
      }
      const road = sum / mass;
      let h = land.base(c, x, z, Math.min(near, rim + land.road), road);
      h = lerp(h, road, 1 - smoothstep(land.road, land.road + land.bank, near));
      for (const p of c.places) {
        const w = 1 - smoothstep(p.r, p.r + land.apron, dist(x - p.x, z - p.z));
        if (w > 0) h = lerp(h, p.h + noise.noise(x * 0.12, z * 0.12) * 0.18, w);
      }
      const k = j * GRID + i;
      heights[k] = h;
      trail[k] = 1 - smoothstep(land.road * 0.45, land.road * 0.85, near);
    }
  }
  return { heights, trail, places: c.places, links };
}
