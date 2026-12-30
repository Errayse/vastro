import { clamp01, type V3 } from "../core/util";
import { CELL, CLIMB, halfOf } from "./lands";
import type { World } from "./world";

/** The robot's way through a floor of the abyss: a point every metre or so, with metres walked up to it. */
export type Rail = readonly { x: number; z: number; s: number }[];
/** By the ground, not by the world: a world that came out wrong is laid anew. */
const known = new WeakMap<object, Rail>();
/** Cells between the way and a wall beyond which the wall no longer matters. */
const WIDE = 5;

/** The easiest way, not the shortest: along the floor of the halls, away from walls and slopes. */
export function railOf(w: World): Rail {
  let r = known.get(w.footing);
  if (!r) known.set(w.footing, (r = lay(w)));
  return r;
}

function lay(w: World): Rail {
  const { footing: h } = w;
  const grid = Math.round(Math.sqrt(h.length));
  const half = halfOf(grid);
  const climb = CELL * CLIMB;
  const at = (x: number, z: number) => {
    const c = (v: number) => Math.min(grid - 1, Math.max(0, Math.round((v + half) / CELL)));
    return c(z) * grid + c(x);
  };
  const sides = [1, -1, grid, -grid, grid + 1, grid - 1, 1 - grid, -1 - grid];
  const ok = (q: number, r: number) => r >= 0 && r < h.length && Math.abs((q % grid) - (r % grid)) <= 1 && h[r] >= -3 && Math.abs(h[r] - h[q]) <= climb;
  // How far every cell is from the nearest place where one cannot step.
  const wall = new Uint8Array(h.length).fill(WIDE);
  let edge: number[] = [];
  for (let q = 0; q < h.length; q++) {
    if (sides.slice(0, 4).every((d) => ok(q, q + d))) continue;
    wall[q] = 0;
    edge.push(q);
  }
  for (let n = 1; n < WIDE; n++) {
    const next: number[] = [];
    for (const q of edge) for (const d of sides) {
      const r = q + d;
      if (r < 0 || r >= h.length || wall[r] <= n) continue;
      wall[r] = n;
      next.push(r);
    }
    edge = next;
  }
  // From the end to the start, so that the way is read off forwards.
  const from = at(w.spawn.x, w.spawn.z);
  const cost = new Float64Array(h.length).fill(Infinity);
  const prev = new Int32Array(h.length).fill(-1);
  const heap: [number, number][] = [];
  const push = (c: number, q: number) => {
    let i = heap.push([c, q]) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (heap[up][0] <= heap[i][0]) break;
      [heap[up], heap[i]] = [heap[i], heap[up]];
      i = up;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length && last) {
      heap[0] = last;
      for (let i = 0; ;) {
        const l = i * 2 + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (l + 1 < heap.length && heap[l + 1][0] < heap[m][0]) m = l + 1;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  const goal = at(w.arena.x, w.arena.z);
  cost[goal] = 0;
  push(0, goal);
  while (heap.length) {
    const [c, q] = pop();
    if (c > cost[q]) continue;
    if (q === from) break;
    sides.forEach((d, i) => {
      const r = q + d;
      if (!ok(q, r) || (i > 3 && !(ok(q, q + (d > 0 ? grid : -grid)) && ok(q, q + ((d + grid * 2) % grid === 1 ? 1 : -1))))) return;
      const len = i > 3 ? CELL * Math.SQRT2 : CELL;
      const slope = Math.abs(h[r] - h[q]) / len;
      const near = 1 - wall[r] / WIDE;
      const n = c + len * (1 + slope * 14 + near * near * 5);
      if (n >= cost[r]) return;
      cost[r] = n;
      prev[r] = q;
      push(n, r);
    });
  }
  let line: { x: number; z: number }[] = [{ x: w.spawn.x, z: w.spawn.z }];
  for (let q = prev[from]; q >= 0; q = prev[q]) line.push({ x: (q % grid) * CELL - half, z: Math.floor(q / grid) * CELL - half });
  if (prev[from] >= 0) line[line.length - 1] = { x: w.arena.x, z: w.arena.z };
  // Steps of the grid turn into a walk.
  for (let n = 0; n < 14; n++) {
    line = line.map((p, i) => {
      const a = line[i - 1];
      const b = line[i + 1];
      return a && b ? { x: (a.x + p.x * 2 + b.x) / 4, z: (a.z + p.z * 2 + b.z) / 4 } : p;
    });
  }
  const out = [{ ...line[0], s: 0 }];
  for (const p of line.slice(1)) {
    const o = out[out.length - 1];
    const d = Math.hypot(p.x - o.x, p.z - o.z);
    if (d > 0.05) out.push({ ...p, s: o.s + d });
  }
  return out;
}

const point = (rail: Rail, s: number) => {
  let lo = 0;
  let hi = rail.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rail[mid].s >= s) hi = mid;
    else lo = mid + 1;
  }
  const b = rail[lo];
  const a = rail[Math.max(0, lo - 1)];
  const k = b.s > a.s ? clamp01((s - a.s) / (b.s - a.s)) : 0;
  return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k };
};

/** Where on the floor the robot stands after `s` metres. Small bumps do not shake it. */
export function botAt(world: World, rail: Rail, s: number): V3 & { yaw: number } {
  const p = point(rail, s);
  const a = point(rail, s - 1.2);
  const b = point(rail, s + 1.2);
  const y = world.height(p.x, p.z);
  const mean = (world.height(a.x, a.z) + y * 2 + world.height(b.x, b.z)) / 4;
  return { x: p.x, y: Math.max(y - 0.1, mean), z: p.z, yaw: Math.atan2(b.x - a.x, b.z - a.z) };
}

/** Metres from a point to the way. */
export const offRail = (rail: Rail, x: number, z: number) => rail.reduce((m, p) => Math.min(m, Math.hypot(p.x - x, p.z - z)), Infinity);
