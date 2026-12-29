import { clamp, smoothstep } from "../game/core/util";
import type { CampId } from "./data";

/**
 * The one battlefield of the mode, drawn by hand. Everything is written for the western half and
 * turned around the middle for the eastern one, so both teams have the same land: a mountain pass
 * on the left hand of the way out of home, a gorge on the right, terraces and a ford between them.
 */
export type Point = readonly [x: number, z: number];
/** A point of a road with its height. */
export type Node = readonly [x: number, z: number, h: number];

export const HOME: Node = [-140, 0, 14];
export const WATER_Y = 0.35;
/** Radius of the flat top where a home stands. */
export const BASE_R = 24;

/** Lamps by road, west to east; the river ones stand on small islands. */
export const LANE_LAMPS: readonly (readonly [Point, Point, Point])[] = [
  [[-84, -89], [-6, -78], [84, -89]],
  [[-72, 2], [0, 0], [72, -2]],
  [[-84, 89], [6, 78], [84, 89]],
];
/** Lamps of the high ground between the roads: 0 north-west, 1 south-west, then their mirrors. */
export const PEAK_LAMPS: readonly Point[] = [[-58, -43], [-58, 41], [58, 43], [58, -41]];

interface Road {
  w: number;
  p: readonly Node[];
}
/** Roads of the soldiers. */
export const LANES: readonly Road[] = [
  { w: 7, p: [HOME, [-138, -28, 14], [-129, -50, 9], [-112, -74, 12], [-98, -86, 17], [-84, -89, 20], [-60, -91, 23], [-42, -86, 18], [-26, -80, 9], [-14, -78, 2], [-6, -78, 1.3]] },
  { w: 7.5, p: [HOME, [-114, 2, 14], [-94, 4, 6], [-72, 2, 6], [-56, -2, 10], [-36, 0, 10], [-18, 2, 2], [0, 0, 1.3]] },
  { w: 7, p: [HOME, [-138, 28, 14], [-129, 50, 9], [-112, 74, 4], [-98, 86, 3], [-84, 89, 3], [-60, 88, 2.4], [-36, 81, 3], [-14, 78, 1.6], [6, 78, 1.3]] },
];
/** Narrow ways between the roads: ramps, back gates and shortcuts. */
const PATHS: readonly Road[] = [
  { w: 4, p: [[-129, -50, 9], [-104, -40, 10], [-88, -30, 9], [-72, -26, 9], [-72, 2, 6]] },
  { w: 4, p: [[-72, -26, 9], [-58, -43, 14], [-66, -64, 17], [-64, -78, 21], [-60, -91, 23]] },
  { w: 4, p: [[-58, -43, 14], [-40, -46, 8], [-20, -44, 3], [2, -42, 0.9], [8, -40, 0.7]] },
  { w: 3.5, p: [[-40, -46, 8], [-38, -26, 9], [-36, 0, 10]] },
  { w: 4, p: [[-129, 50, 9], [-104, 40, 8], [-84, 34, 8], [-72, 2, 6]] },
  { w: 4, p: [[-84, 34, 8], [-58, 41, 13], [-62, 60, 8], [-60, 88, 2.4]] },
  { w: 4, p: [[-58, 41, 13], [-36, 42, 7], [-22, 40, 2.4], [-8, 40, 0.7]] },
  { w: 3.5, p: [[-36, 42, 7], [-34, 22, 8.5], [-36, 0, 10]] },
];
/** The river runs from shore to shore through the middle. */
export const RIVER: readonly Point[] = [[-20, -118], [-8, -96], [-6, -78], [4, -58], [8, -40], [5, -18], [0, 0], [-5, 18], [-8, 40], [-4, 58], [6, 78], [8, 96], [20, 118]];

interface Ridge {
  a: Point;
  b: Point;
  h: number;
  r: number;
}
/** Mountains nobody walks over; they shut the sight between the roads. */
const RIDGES: readonly Ridge[] = [
  // The great wall over the northern pass, and the one between the pass and the woods.
  { a: [-112, -104], b: [-44, -108], h: 40, r: 13 },
  { a: [-106, -58], b: [-84, -68], h: 27, r: 11 },
  { a: [-46, -68], b: [-30, -62], h: 25, r: 9 },
  // Between the woods and the middle road.
  { a: [-108, -20], b: [-90, -14], h: 23, r: 8 },
  { a: [-54, -23], b: [-50, -18], h: 19, r: 6 },
  { a: [-22, -26], b: [-12, -20], h: 15, r: 7 },
  { a: [-108, 22], b: [-92, 18], h: 23, r: 8 },
  { a: [-60, 20], b: [-48, 20], h: 20, r: 7 },
  { a: [-20, 22], b: [-17, 19], h: 13, r: 6 },
  // The walls of the southern gorge.
  { a: [-108, 60], b: [-80, 66], h: 21, r: 10 },
  { a: [-46, 66], b: [-42, 58], h: 19, r: 7 },
  { a: [-108, 106], b: [-32, 102], h: 26, r: 10 },
];

/** Flat floors with a height of their own. */
const FLOORS: readonly { p: Point; h: number; r: number; soft: number }[] = [
  { p: [-140, 0], h: 14, r: BASE_R, soft: 5 },
  { p: [-58, -43], h: 14, r: 10, soft: 7 },
  { p: [-58, 41], h: 13, r: 10, soft: 7 },
];

export interface Lair {
  x: number;
  z: number;
  h: number;
  r: number;
  /** Where the mouth looks. */
  open: number;
}
/** Pits of the bosses beside the river; the rim is a wall with one gap. */
export const PITS: readonly Lair[] = [
  { x: 24, z: -58, h: 0.9, r: 10, open: -Math.PI / 2 },
  { x: -24, z: 58, h: 0.9, r: 10, open: Math.PI / 2 },
];
const RIM = { h: 13, w: 5 };
/** Where the river leaves its gifts. */
export const RUNES: readonly Point[] = [[8, -40], [-8, 40]];
/** Hidden traders stand off the paths of the woods; the first is at home. */
export const TRADERS: readonly Node[] = [[-150, -13, 14], [-47, -57, 9.5], [-88, 47, 8]];

/** Where the night tram stops, now on one bank, now on the other. */
export const TRAM_STOPS: readonly Node[] = [[15, 17, 1.6], [-15, -17, 1.6]];

export const SPOTS: readonly (readonly [CampId, number, number, number])[] = [
  ["pack", -101, -40, 10], ["pack", -101, 40, 8], ["shell", -38, -44, 8], ["wicks", -36, 42, 7], ["cluster", -70, -66, 17], ["cogs", -62, 62, 8],
];

/** Distance to a line of points and the height of the line there. */
function along(x: number, z: number, p: readonly (readonly number[])[]) {
  let best = Infinity;
  let h = 0;
  for (let i = 1; i < p.length; i++) {
    const [ax, az, ah = 0] = p[i - 1];
    const [bx, bz, bh = 0] = p[i];
    const dx = bx - ax;
    const dz = bz - az;
    const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
    const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
    if (d < best) {
      best = d;
      h = ah + (bh - ah) * t;
    }
  }
  return { d: best, h };
}

/** Height of the land; `n` is smooth noise that is the same at a point and at its mirror. */
export function landHeight(x: number, z: number, n: (x: number, z: number, f: number) => number) {
  const rough = n(x, z, 0.03);
  const fine = n(x, z, 0.11);
  let h = 4.5 + (Math.abs(x) / 140) * 6 + rough * 9 + fine * 1.6;
  const turned = [[x, z], [-x, -z]] as const;
  for (const [a, b] of turned) {
    for (const r of RIDGES) {
      const { d } = along(a, b, [r.a, r.b]);
      const k = smoothstep(r.r + fine * 5, r.r * 0.2, d);
      if (k > 0) h = Math.max(h, h * (1 - k) + (r.h + fine * 9 + rough * 6) * k);
    }
  }
  const river = along(x, z, RIVER).d + fine * 3;
  h += (-1 - h) * smoothstep(13, 5.5, river);
  // Both halves are asked at once, the nearer road wins; so the seam in the middle stays even.
  for (const list of [PATHS, LANES]) {
    for (const r of list) {
      const one = along(x, z, r.p);
      const two = along(-x, -z, r.p);
      const o = one.d < two.d ? one : two;
      h += (o.h + fine * 0.5 - h) * smoothstep(r.w + 4.5, r.w, o.d);
    }
  }
  for (const [a, b] of turned) {
    for (const f of FLOORS) h += (f.h - h) * smoothstep(f.r + f.soft, f.r, Math.hypot(a - f.p[0], b - f.p[1]));
    for (const [, sx, sz, sh] of SPOTS) h += (sh - h) * smoothstep(12, 7.5, Math.hypot(a - sx, b - sz));
    for (const [tx, tz, th] of TRAM_STOPS.slice(0, 1)) h += (th - h) * smoothstep(9, 5.5, Math.hypot(a - tx, b - tz));
    for (const [tx, tz, th] of TRADERS) h += (th - h) * smoothstep(8, 4, Math.hypot(a - tx, b - tz));
  }
  for (const p of PITS) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d > p.r + RIM.w + 5) continue;
    let turn = Math.abs(Math.atan2(x - p.x, z - p.z) - p.open);
    turn = Math.min(turn, Math.PI * 2 - turn);
    const mouth = smoothstep(0.62, 0.42, turn);
    const wall = smoothstep(p.r - 0.5, p.r + 2, d) * smoothstep(p.r + RIM.w + 4, p.r + RIM.w - 1, d);
    if (d < p.r + 1) h = p.h;
    h += (RIM.h + fine * 5 - h) * wall * (1 - mouth);
    if (d >= p.r) h += (p.h - h) * mouth * smoothstep(p.r + RIM.w + 5, p.r + RIM.w, d);
  }
  return h;
}
export const riverAt = (x: number, z: number) => along(x, z, RIVER).d;
/** Distance to the nearest way less its half width: below zero one stands on it. */
export function wayAt(x: number, z: number) {
  let best = Infinity;
  for (const r of [...PATHS, ...LANES]) best = Math.min(best, along(x, z, r.p).d - r.w, along(-x, -z, r.p).d - r.w);
  return best;
}

/** Names of the land for the big map; the enemy half carries its own. */
export const PLACES: readonly { name: string; x: number; z: number; big?: boolean }[] = [
  { name: "Снежный перевал", x: -64, z: -101, big: true }, { name: "Сырое ущелье", x: -66, z: 99, big: true }, { name: "Террасы", x: -96, z: 11 },
  { name: "Верхний лес", x: -84, z: -52 }, { name: "Нижний лес", x: -118, z: 37 }, { name: "Старая высота", x: -58, z: -33 }, { name: "Ветреная высота", x: -58, z: 31 },
];
