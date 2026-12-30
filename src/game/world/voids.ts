import { clamp, clamp01, lerp, range, smoothstep, TAU, type makeNoise, type Rng } from "../core/util";
import { beltAt } from "../data/belts";
import type { Level } from "../data/levels";
import { ARENA_R, CELL, gridOf, halfOf, type Ground, type Place } from "./lands";

/** Farther out than this from an edge nothing is kept. */
export const OUT = -9;
/** Half the width of a road. */
const ROAD = 4.3;

/** How the floors of a belt are laid out in the emptiness, and what their pieces look like from above. */
interface Form {
  /** The way from the tram to the last hall. */
  way(rng: Rng): { x: number; z: number }[];
  /** How much lower the last hall lies than the first. */
  drop: number;
  /** Metres from a hall of the way to a hall aside. */
  aside: number;
  /** Distance to the edge of a hall, above zero inside. `u` and `v` are its own axes, `r` its size. */
  hall(u: number, v: number, r: number, own: number, noise: Noise): number;
  /** The same for a road: `t` metres along, `d` aside. */
  road(t: number, d: number, l: number, noise: Noise, own: number): number;
}
type Noise = ReturnType<typeof makeNoise>;

const turned = (n: number, rng: Rng, step: number, sway: (i: number) => number) => {
  const out = [{ x: 0, z: 0 }];
  let a = rng() * TAU;
  for (let i = 1; i < n; i++) {
    a += sway(i);
    const p = out[i - 1];
    const d = i === n - 1 ? step + 12 : step;
    out.push({ x: p.x + Math.cos(a) * d, z: p.z + Math.sin(a) * d });
  }
  return out;
};

const FORMS: readonly Form[] = [
  // Гасильня: iron decks wind down around a shaft, and the last one closes its bottom.
  {
    drop: 26, aside: 31,
    way(rng) {
      const a0 = rng() * TAU;
      const dir = rng() < 0.5 ? 1 : -1;
      const n = 6;
      const out = Array.from({ length: n }, (_, i) => ({ x: Math.cos(a0 + dir * i * 0.62) * (66 - i), z: Math.sin(a0 + dir * i * 0.62) * (66 - i) }));
      return [...out, { x: 0, z: 0 }];
    },
    hall: (u, v, r) => {
      const [a, b] = [Math.abs(u), Math.abs(v)];
      return Math.min(r - Math.max(a, b), r * 1.12 - (a + b) * Math.SQRT1_2);
    },
    road: (_, d) => ROAD - d,
  },
  // Фарфоровый ров: plates on black water, and strings of saucers between them.
  {
    drop: 3, aside: 30,
    way(rng) {
      let side = rng() < 0.5 ? 1 : -1;
      return turned(6, rng, 37, () => (side = -side) * range(rng, 0.45, 0.8));
    },
    hall: (u, v, r, own, noise) => {
      const d = Math.sqrt(u * u + v * v);
      const a = Math.atan2(v, u);
      const plate = r + Math.sin(a * 12) * 0.35 - d;
      if (r > 20) return plate;
      // A piece is broken out of the rim.
      const b = own * TAU;
      const bite = Math.hypot(u - Math.cos(b) * r * 1.1, v - Math.sin(b) * r * 1.1) - r * 0.42 + noise.noise(u * 0.6, v * 0.6) * 0.9;
      return Math.min(plate, bite);
    },
    road: (t, d) => {
      const gap = 5.4;
      const at = (Math.floor(t / gap) + 0.5) * gap;
      let best = -99;
      for (const s of [at - gap, at, at + gap]) best = Math.max(best, 5.1 - Math.sqrt((t - s) * (t - s) + d * d));
      return best;
    },
  },
  // Тихий час: rooms without walls, their boards torn off at the ends.
  {
    drop: 15, aside: 32,
    way(rng) {
      let side = rng() < 0.5 ? 1 : -1;
      return turned(6, rng, 38, () => (side = -side) * range(rng, 1, 1.35));
    },
    hall: (u, v, r, own, noise) => Math.min(r * 1.08 - Math.abs(u) + (noise.noise(v * 0.42, own * 90) - 0.2) * 2.6, r - Math.abs(v)),
    road: (t, d, _l, noise, own) => ROAD - d + noise.noise(t * 0.5, own * 50) * 0.8,
  },
  // Ничто: one straight line, squares on it, and nothing else.
  {
    drop: 0, aside: 33,
    way: (rng) => turned(6, rng, 37, () => 0),
    hall: (u, v, r) => r - Math.max(Math.abs(u), Math.abs(v)),
    road: (_, d) => 3.7 - d,
  },
];

/** A floor of the abyss: pieces of ground that hang in the dark, with nothing around, above or below them. */
export function layVoid(level: Level, rng: Rng, noise: Noise): Ground {
  const belt = beltAt(level.depth ?? 1);
  const form = FORMS[belt];
  const grid = gridOf(level);
  const half = halfOf(grid);
  const way = form.way(rng);
  const mx = (Math.min(...way.map((p) => p.x)) + Math.max(...way.map((p) => p.x))) / 2;
  const mz = (Math.min(...way.map((p) => p.z)) + Math.max(...way.map((p) => p.z))) / 2;
  const last = way.length - 1;
  const low = 9;
  const line = way.map((p, i): Place & { a: number } => {
    const q = way[Math.min(last, i + 1)];
    const o = way[Math.max(0, i - 1)];
    return {
      k: i === last ? "gate" : i ? "spot" : "tram", x: p.x - mx, z: p.z - mz, r: i === last ? ARENA_R : i ? range(rng, 11.5, 15) : 12,
      h: low + form.drop * (1 - i / last) + (belt === 3 ? 0 : range(rng, -0.8, 0.8)), a: Math.atan2(q.z - o.z, q.x - o.x),
    };
  });
  const places: (Place & { a: number })[] = [line[last], ...line.slice(0, last)];
  const links: [number, number][] = way.slice(1).map((_, i) => [i + 1, i + 1 === last ? 0 : i + 2]);
  // Halls aside of the way, now on this hand, now on the other.
  let hand = rng() < 0.5 ? 1 : -1;
  const fits = (x: number, z: number, r: number) => Math.abs(x) + r < half - 12 && Math.abs(z) + r < half - 12 && places.every((q) => Math.hypot(q.x - x, q.z - z) > q.r + r + 5);
  const aside: number[] = [];
  for (let i = 1; i < last; i++) {
    const p = line[i];
    const r = range(rng, 9.5, 13);
    for (const side of [hand, -hand]) {
      const a = p.a + (Math.PI / 2) * side + (belt === 3 ? 0 : range(rng, -0.25, 0.25));
      const d = form.aside + (belt === 3 ? 0 : range(rng, -2, 3));
      const x = p.x + Math.cos(a) * d;
      const z = p.z + Math.sin(a) * d;
      if (!fits(x, z, r)) continue;
      places.push({ k: "spot", x, z, r, h: Math.max(low - 2, p.h + (belt === 3 ? 0 : range(rng, -2.5, 2.5))), a: p.a });
      links.push([i + 1, places.length - 1]);
      aside.push(places.length - 1);
      // The other hand gets one too now and then.
      if (rng() < (belt === 3 ? 1 : 0.6)) break;
    }
    hand = -hand;
  }
  // A way around for whoever wants to come from behind.
  for (let i = 1; i < aside.length; i++) {
    const [a, b] = [places[aside[i - 1]], places[aside[i]]];
    const d = Math.hypot(a.x - b.x, a.z - b.z);
    if (d < 52 && Math.abs(a.h - b.h) < (d - a.r - b.r) * 0.45 && rng() < 0.6) links.push([aside[i - 1], aside[i]]);
  }

  const heights = new Float32Array(grid * grid).fill(low);
  const edge = new Float32Array(grid * grid).fill(OUT);
  const trail = new Float32Array(grid * grid);
  const main = way.length - 1;
  const roads = links.map(([i, j], n) => {
    const a = places[i];
    const b = places[j];
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const ra = Math.min(a.r * 1.12, l * 0.42);
    const rb = Math.min(b.r * 1.12, l * 0.42);
    return { a, b, l, ra, free: Math.max(4, l - ra - rb), dx: (b.x - a.x) / l, dz: (b.z - a.z) / l, own: n * 0.37 + 0.1, main: n < main };
  });
  const own = places.map((p, i) => ({ p, c: Math.cos(p.a), s: Math.sin(p.a), own: (i * 0.618 + 0.2) % 1 }));
  for (let j = 0; j < grid; j++) {
    for (let i = 0; i < grid; i++) {
      const x = i * CELL - half;
      const z = j * CELL - half;
      let best = OUT;
      let near = 99;
      let sum = 0;
      let mass = 0;
      for (const { a, b, l, ra, free, dx, dz, own, main } of roads) {
        const t = clamp((x - a.x) * dx + (z - a.z) * dz, 0, l);
        const d = Math.sqrt((x - a.x - dx * t) ** 2 + (z - a.z - dz * t) ** 2);
        if (d > 16) continue;
        best = Math.max(best, form.road(t, d, l, noise, own));
        if (main) near = Math.min(near, d);
        const w = 1 / (d * d * d + 0.4);
        sum += w * lerp(a.h, b.h, clamp01((t - ra) / free));
        mass += w;
      }
      let h = mass > 0 ? sum / mass : low;
      for (const { p, c, s, own: o } of own) {
        const ox = x - p.x;
        const oz = z - p.z;
        if (Math.abs(ox) > p.r + 14 || Math.abs(oz) > p.r + 14) continue;
        const e = form.hall(ox * c + oz * s, oz * c - ox * s, p.r, o, noise);
        best = Math.max(best, e);
        h = lerp(h, p.h, mass > 0 ? smoothstep(-2.2, 1.6, e) : 1);
      }
      const k = j * grid + i;
      edge[k] = best;
      if (best > OUT) heights[k] = h;
      trail[k] = 1 - smoothstep(ROAD * 0.45, ROAD * 0.85, near);
    }
  }
  return { heights, roof: null, edge, trail, places: places.map(({ k, x, z, r, h }) => ({ k, x, z, r, h })), links };
}
