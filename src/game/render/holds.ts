import type { WeaponId } from "../data/weapons";

/** A place on a weapon in its own metres: forward is -z, up is +y. */
type Spot = readonly [z: number, y: number];

export interface Hold {
  /** Where the right hand closes, and how far the grip leans back, in radians. */
  grip: Spot;
  lean: number;
  /** The left hand: under the barrel, around a handle, over a handle, or cupped around the right one. */
  left?: { at: Spot; way: "under" | "fist" | "over" | "cup"; lean?: number };
  /** The right hand in front of the eye when nothing happens. */
  rest: readonly [x: number, y: number, z: number];
  scale: number;
  /** Heavier guns answer a shot slower and come back later. */
  weight: number;
  /** The weapon carries a telescope of its own: its axis. */
  scope?: Spot;
}

const G = (grip: Spot, lean: number, left: Hold["left"], rest: Hold["rest"], scale: number, weight: number, scope?: Spot): Hold => ({ grip, lean, left, rest, scale, weight, scope });
const under = (z: number, y: number) => ({ at: [z, y] as const, way: "under" as const });

export const HOLDS: Record<WeaponId, Hold> = {
  revolver: G([0.149, -0.016], 0.46, { at: [0.149, -0.03], way: "cup" }, [0.135, -0.165, -0.45], 0.98, 0.7),
  smg: G([0.134, -0.057], 0.4, under(-0.165, 0.004), [0.165, -0.2, -0.4], 0.9, 0.8),
  shotgun: G([0.28, -0.022], 0.6, under(-0.15, -0.037), [0.165, -0.19, -0.35], 0.88, 1.15),
  rail: G([0.235, -0.074], 0.4, under(-0.03, -0.023), [0.17, -0.2, -0.36], 0.85, 1.3, [0.11, 0.115]),
  launcher: G([0.169, -0.143], 0.42, { at: [-0.253, -0.139], way: "fist", lean: 0.1 }, [0.2, -0.235, -0.38], 0.78, 1.3),
  tesla: G([0.215, -0.064], 0.5, under(-0.02, -0.05), [0.17, -0.2, -0.38], 0.85, 1),
  bow: G([0.284, -0.095], 0.35, under(-0.118, -0.02), [0.17, -0.22, -0.34], 0.82, 1.1),
  flame: G([0.323, -0.022], 0.4, under(-0.11, 0.03), [0.18, -0.185, -0.33], 0.85, 1),
  disc: G([0.295, -0.103], 0.5, under(-0.14, -0.071), [0.175, -0.225, -0.34], 0.85, 1.1),
  needle: G([0.283, -0.089], 0.3, under(-0.057, -0.013), [0.165, -0.21, -0.36], 0.88, 0.75),
  salute: G([0.2, -0.047], 0.42, under(-0.1, -0.02), [0.165, -0.19, -0.37], 0.88, 0.95),
  spinner: G([0.395, 0.047], 0.4, { at: [0.135, 0.194], way: "over" }, [0.23, -0.2, -0.27], 0.78, 1.5),
  match: G([0.343, -0.002], 0.95, undefined, [0.2, -0.17, -0.44], 0.82, 0.8),
  hopper: G([0.256, -0.021], 0.65, under(-0.13, 0.017), [0.165, -0.185, -0.36], 0.88, 0.95),
  swift: G([0.287, -0.052], 0.62, under(-0.1, -0.045), [0.17, -0.2, -0.35], 0.86, 0.9),
  twins: G([0.16, 0], 0.95, undefined, [0.18, -0.17, -0.42], 0.9, 0.6),
  cannon: G([0.219, -0.04], 0.95, under(-0.159, -0.1), [0.19, -0.2, -0.38], 0.82, 1.5),
  mine: G([0.254, -0.045], 0.6, under(-0.089, -0.063), [0.175, -0.2, -0.36], 0.88, 1.1),
  hammer: G([0.164, 0], 1.15, { at: [0.402, 0], way: "fist", lean: 1.15 }, [0.17, -0.13, -0.43], 0.74, 1.4),
  thread: G([0.286, -0.037], 0.95, under(-0.087, -0.036), [0.17, -0.195, -0.35], 0.85, 1.1),
  pleiad: G([0.374, -0.035], 0.45, under(0.05, 0.004), [0.17, -0.19, -0.33], 0.85, 1),
  scythe: G([0.209, -0.009], 1.15, { at: [0.439, -0.012], way: "fist", lean: 1.15 }, [0.17, -0.13, -0.43], 0.74, 1.1),
  vein: G([0.27, -0.06], 0.45, under(-0.13, -0.03), [0.165, -0.2, -0.36], 0.86, 0.85),
  maw: G([0.28, -0.05], 0.5, under(-0.13, -0.06), [0.175, -0.21, -0.36], 0.86, 1.2),
  pupil: G([0.33, -0.06], 0.5, under(-0.1, -0.05), [0.17, -0.21, -0.33], 0.84, 1),
};

// ---------------------------------------------------------------- blows

/** Where the hand is and where the blade points: yaw to the left, pitch up, roll around its own axis. The edge looks down. */
export type Key = readonly [x: number, y: number, z: number, yaw: number, pitch: number, roll: number];
/** Drawn back, passing the target, and spent. */
export type Blow = readonly [wind: Key, mid: Key, end: Key];

export interface Fence {
  rest: Key;
  /** The blows of a series, one after another. */
  chain: readonly [Blow, Blow, Blow];
  /** After a held button. */
  heavy: Blow;
  guard: Key;
  /** Blows outside the series. */
  thrust: Blow;
  over: Blow;
  sweep: Blow;
  rise: Blow;
  /** Weapons held in both hands at once: which hand leads each blow. */
  pair?: readonly ["r" | "l" | "both", "r" | "l" | "both", "r" | "l" | "both"];
}

const SLASH_LEFT: Blow = [[0.31, -0.03, -0.4, -1.05, 0.5, -1.2], [0.09, -0.1, -0.52, 0.1, 0.72, -1.4], [-0.24, -0.17, -0.44, 1.35, -0.2, -1.65]];
const SLASH_RIGHT: Blow = [[-0.22, -0.05, -0.4, 1.3, 0.4, 1.2], [0.05, -0.1, -0.52, 0.05, 0.66, 1.4], [0.33, -0.17, -0.42, -1.2, -0.2, 1.65]];

const THRUST: Blow = [[0.17, -0.12, -0.27, 0.1, 0.1, -1.4], [0.09, -0.07, -0.56, 0.12, 0.08, -1.5], [0.06, -0.07, -0.66, 0.1, 0.05, -1.55]];
const OVER: Blow = [[0.2, 0.09, -0.36, 0.05, 2, -0.1], [0.09, 0.03, -0.55, 0.05, 0.8, 0], [0.03, -0.24, -0.53, 0.1, -0.75, 0]];
const SWEEP: Blow = [[0.33, -0.08, -0.36, -1.5, 0.2, -1.35], [0.08, -0.11, -0.52, 0.05, 0.42, -1.5], [-0.27, -0.12, -0.42, 1.7, 0, -1.6]];
const RISE: Blow = [[0.22, -0.22, -0.36, -0.5, -0.55, -2.6], [0.1, -0.1, -0.54, 0.05, 0.5, -2.8], [-0.04, 0.06, -0.46, 0.45, 1.7, -2.9]];
const EXTRA = { thrust: THRUST, over: OVER, sweep: SWEEP, rise: RISE };

export const FENCES: Partial<Record<WeaponId, Fence>> = {
  match: {
    ...EXTRA,
    rest: [0.21, -0.17, -0.45, 0.42, 0.8, -0.35],
    chain: [SLASH_LEFT, SLASH_RIGHT, [[0.2, 0.09, -0.36, 0.15, 2, -0.15], [0.1, 0, -0.54, 0.15, 0.95, -0.1], [-0.02, -0.25, -0.5, 0.3, -0.75, 0]]],
    heavy: [[0.3, 0.06, -0.33, -0.7, 1.75, -0.5], [0.1, -0.02, -0.55, 0.15, 0.85, -0.65], [-0.2, -0.26, -0.46, 1, -0.75, -0.7]],
    guard: [0.2, -0.1, -0.42, 1.15, 0.3, -1.1],
  },
  twins: {
    ...EXTRA,
    rest: [0.19, -0.17, -0.42, 0.4, 0.55, -0.4],
    chain: [
      [[0.28, -0.05, -0.36, -0.7, 0.4, -1.1], [0.08, -0.1, -0.52, 0.25, 0.6, -1.3], [-0.16, -0.14, -0.45, 1.15, -0.15, -1.5]],
      [[0.28, -0.05, -0.36, -0.7, 0.4, -1.1], [0.08, -0.1, -0.52, 0.25, 0.6, -1.3], [-0.16, -0.14, -0.45, 1.15, -0.15, -1.5]],
      [[0.27, 0.06, -0.34, -0.5, 1.4, -0.7], [0.1, -0.02, -0.52, 0.2, 0.8, -0.8], [-0.1, -0.2, -0.46, 0.95, -0.6, -0.9]],
    ],
    heavy: THRUST,
    guard: [0.1, -0.08, -0.44, 0.85, 0.55, -0.9],
    pair: ["r", "l", "both"],
  },
  hammer: {
    ...EXTRA,
    rest: [0.17, -0.13, -0.43, -0.4, 0.85, 0.1],
    chain: [
      [[0.27, -0.03, -0.38, -1.15, 0.45, -1], [0.1, -0.11, -0.5, 0, 0.62, -1.3], [-0.14, -0.13, -0.47, 1.1, -0.1, -1.5]],
      [[-0.1, -0.03, -0.4, 1.15, 0.45, 1], [0.06, -0.11, -0.5, 0.1, 0.62, 1.3], [0.27, -0.13, -0.44, -1.1, -0.1, 1.5]],
      [[0.2, 0.08, -0.36, -0.25, 1.85, 0], [0.09, 0.04, -0.54, 0, 0.6, 0], [0.04, -0.2, -0.52, 0.06, -0.6, 0]],
    ],
    heavy: [[0.2, 0.1, -0.35, -0.3, 1.95, 0], [0.09, 0.05, -0.55, 0, 0.6, 0], [0.04, -0.22, -0.54, 0.06, -0.7, 0]],
    guard: [0.16, -0.06, -0.44, 1.1, 0.35, 0.3],
  },
  scythe: {
    ...EXTRA,
    rest: [0.17, -0.13, -0.45, -0.3, 0.8, 1.05],
    chain: [
      [[0.27, -0.03, -0.38, -1.25, 0.4, -1.1], [0.1, -0.11, -0.5, 0.05, 0.6, -1.35], [-0.15, -0.13, -0.46, 1.3, -0.12, -1.6]],
      [[-0.12, -0.03, -0.4, 1.3, 0.4, 1.1], [0.06, -0.11, -0.5, 0.05, 0.56, 1.35], [0.28, -0.14, -0.43, -1.25, -0.15, 1.6]],
      [[0.24, 0.07, -0.36, -0.85, 1.25, -0.8], [0.1, -0.04, -0.52, 0.05, 0.8, -0.9], [-0.14, -0.2, -0.48, 1.15, -0.5, -1]],
    ],
    heavy: [[0.28, 0.02, -0.34, -1.45, 0.55, -1.2], [0.1, -0.08, -0.52, 0.05, 0.62, -1.4], [-0.17, -0.12, -0.46, 1.5, -0.15, -1.65]],
    guard: [0.15, -0.06, -0.44, 1.1, 0.3, 0.6],
  },
};

/** The same blow for the other hand. */
export const mirrored = ([x, y, z, yaw, pitch, roll]: Key): Key => [-x, y, z, -yaw, pitch, -roll];

/** Shares of a blow: the blade is drawn back, meets the target and has spent itself. */
export const BEATS = { wind: 0.1, mid: 0.27, end: 0.46 } as const;

/** The blade at the share `t` of a blow that began at `from`. */
export function blowAt(from: Key, [wind, mid, end]: Blow, t: number): Key {
  const mix = (a: Key, b: Key, k: number) => a.map((v, i) => v + (b[i] - v) * k) as unknown as Key;
  if (t < BEATS.wind) return mix(from, wind, 1 - (1 - t / BEATS.wind) ** 2);
  if (t < BEATS.mid) return mix(wind, mid, ((t - BEATS.wind) / (BEATS.mid - BEATS.wind)) ** 1.6);
  if (t < BEATS.end) return mix(mid, end, 1 - (1 - (t - BEATS.mid) / (BEATS.end - BEATS.mid)) ** 1.8);
  // The weight carries on a little after the cut.
  return mix(mid, end, 1 + 0.06 * (1 - Math.exp(-(t - BEATS.end) * 6)));
}
