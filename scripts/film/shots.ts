import { clamp01, lerp, smoothstep } from "@/game/core/util";

/** A light in a painting: where it is (0..1 from the top left), how wide, how strong. `gain` multiplies the paint, `add` lays colour over it. */
export interface Glow { at: readonly [number, number]; r: number; gain?: number; add?: readonly [number, number, number] }

/** The state of one painting at one moment. */
export interface Look {
  /** The middle of the view and its width, both in parts of the painting. */
  x: number;
  y: number;
  w: number;
  /** How far the eye has moved sideways and up; near things shift more. */
  px?: number;
  py?: number;
  light?: number;
  tint?: readonly [number, number, number];
  /** How much the painted flames breathe. */
  flicker?: number;
  rain?: number;
  /** Golden sparks that rise, and pale dust that falls. */
  embers?: number;
  dust?: number;
  mist?: number;
  white?: number;
  glows?: Glow[];
  /** The second painting over the first, 0 to 1. */
  second?: number;
}

export interface Shot {
  id: string;
  dur: number;
  /** Seconds of dissolve from the shot before; 0 is a cut. */
  cross: number;
  art: string;
  second?: string;
  look(t: number, k: number): Look;
}

/** One bar of the score at 132 beats a minute. */
export const BAR = 240 / 132;
const ease = (k: number) => k * k * (3 - 2 * k);
const soft = (k: number) => lerp(k, ease(k), 0.6);
const WARM = [1, 0.72, 0.36] as const;
const warm = (k: number) => WARM.map((c) => c * k) as unknown as readonly [number, number, number];
/** Rings out after a blow at zero. */
const blow = (t: number, fade: number) => (t < 0 ? 0 : Math.exp(-t * fade));
/** Two knocks and a rest. The shard keeps this time and nobody says why. */
export const pulse = (t: number) => {
  const p = ((t % 1.05) + 1.05) % 1.05;
  return blow(p, 9) + 0.6 * blow(p - 0.26, 9);
};

/** The finale: when the tram stands, when the logo wakes, when the words come. */
export const FINALE = { blink: [0.9, 1.3, 1.7], stop: 5.2, wake: 6, words: 7.4 };

export const SHOTS: readonly Shot[] = [
  { id: "chalk", dur: 6, cross: 0, art: "chalk", look: (t, k) => ({
    x: lerp(0.52, 0.58, soft(k)), y: 0.52, w: lerp(0.98, 0.8, soft(k)), px: lerp(-1, 1, k), light: smoothstep(0.2, 2.6, t) * 0.95, dust: 0.25,
    glows: [{ at: [0.58, 0.75], r: 0.16, gain: 0.25 + 0.12 * Math.sin(t * 2.1) }],
  }) },
  { id: "day", dur: 11, cross: 0.9, art: "day", look: (t, k) => ({
    x: 0.5, y: lerp(0.622, 0.378, soft(clamp01(k * 1.08))), w: lerp(0.97, 1, k), px: lerp(-0.7, 0.7, k), py: lerp(1, -1, k), light: 1.02, embers: 0.25,
    glows: [{ at: [0.5, 0.26], r: 0.24, add: warm(0.13 + 0.03 * Math.sin(t * 1.6)) }],
  }) },
  { id: "bright", dur: 8, cross: 0.8, art: "bright", look: (t, k) => ({
    x: lerp(0.42, 0.56, soft(k)), y: lerp(0.64, 0.46, soft(k)), w: lerp(0.8, 0.86, k), px: lerp(-1.4, 1.4, k), light: 1 + 0.16 * ease(k), white: 0.05 * ease(k),
    glows: [{ at: [0.495, 0.176], r: 0.3, add: [0.1 + 0.26 * k, 0.1 + 0.25 * k, 0.1 + 0.22 * k] }],
  }) },
  { id: "lamp", dur: 8, cross: 0.5, art: "lamp", second: "dark", look: (t, k) => {
    const flare = smoothstep(2, 5, t) * (t < 5.2 ? 1 : 0);
    const out = t >= 5.2 ? 1 - blow(t - 5.2, 3.5) : 0;
    const shake = flare * (0.5 + 0.5 * Math.sin(t * 47) * Math.sin(t * 31));
    return { x: lerp(0.55, 0.48, soft(k)), y: 0.5, w: lerp(0.94, 0.78, soft(k)), px: lerp(1, -1, k), light: 0.92 + 0.2 * flare, second: out, embers: 0.4, white: t > 5.05 && t < 5.25 ? 0.35 : 0,
      glows: [{ at: [0.632, 0.654], r: 0.2, add: warm((0.1 + 0.5 * shake) * (1 - out)) }, { at: [0.365, 0.376], r: 0.14, add: warm(0.05 + 0.1 * out) }] };
  } },
  // The camera ends on the palm over the sheet: the lid will cover the star with the same gesture.
  { id: "sum", dur: 6.5, cross: 0.7, art: "sum", look: (t, k) => ({
    x: lerp(0.48, 0.56, ease(k)), y: lerp(0.5, 0.7, ease(k)), w: lerp(0.95, 0.6, ease(k)), px: lerp(1.2, -1, k), light: 0.95, flicker: 0.7, dust: 0.2,
    glows: [{ at: [0.388, 0.672], r: 0.22, add: warm(0.08 + 0.03 * Math.sin(t * 7) * Math.sin(t * 3.1)) }],
  }) },
  { id: "foundry", dur: BAR * 5, cross: 0, art: "foundry", look: (t, k) => {
    const hit = blow(t % (BAR / 2), 7);
    return { x: lerp(0.62, 0.5, soft(k)), y: lerp(0.56, 0.42, soft(k)), w: lerp(0.62, 0.99, soft(k)), px: lerp(1.2, -1.2, k), py: lerp(-0.4, 0.8, k) + hit * 0.25, light: 0.96, flicker: 1, embers: 0.9, rain: 0.25,
      glows: [{ at: [0.735, 0.573], r: 0.16, add: warm(0.75 * hit) }, { at: [0.36, 0.7], r: 0.2, add: warm(0.1 + 0.05 * Math.sin(t * 5)) }] };
  } },
  { id: "fair", dur: 6, cross: 0, art: "fair", look: (t, k) => ({
    x: lerp(0.42, 0.56, soft(k)), y: lerp(0.56, 0.44, soft(k)), w: lerp(0.8, 0.86, k), px: lerp(-1.5, 1.5, k), flicker: 0.6, embers: 0.35,
    glows: [{ at: [0.783, 0.61], r: 0.1, add: warm(0.22 + 0.12 * Math.sin(t * 23) * Math.sin(t * 9)) }, { at: [0.93, 0.815], r: 0.08, add: warm(0.2 + 0.12 * Math.sin(t * 19)) }],
  }) },
  // The shell shuts while the light goes down with it.
  { id: "lid", dur: 7.2, cross: 0.6, art: "lid", second: "closed", look: (t, k) => {
    const shut = smoothstep(1.6, 5.2, t);
    return { x: lerp(0.5, 0.505, k), y: lerp(0.42, 0.45, k), w: lerp(1, 0.86, soft(k)), px: lerp(-0.5, 0.5, k), second: ease(clamp01((t - 2.4) / 2.8)), light: lerp(1.06, 0.72, shut) - 0.12 * smoothstep(5.4, 7, t),
      glows: [{ at: [0.47, 0.36], r: 0.34 * (1 - 0.5 * shut), add: warm(0.2 * (1 - shut)) }, { at: [0.437, 0.5], r: 0.2, gain: -0.7 * smoothstep(5.38, 5.5, t) }] };
  } },
  { id: "shard", dur: 5, cross: 0, art: "shard", look: (t, k) => ({
    x: lerp(0.52, 0.44, soft(k)), y: lerp(0.379, 0.72, ease(clamp01((t - 0.5) / 3.2))), w: lerp(0.98, 0.72, soft(k)), px: lerp(0.5, -0.5, k), py: lerp(-1, 1, k), light: 0.9 + 0.3 * blow(t, 6), embers: 0.5, white: smoothstep(4.25, 4.95, t) ** 2,
    glows: [{ at: [0.328, 0.86], r: 0.13, add: warm(0.12 + 0.55 * pulse(t)) }, { at: [0.468, 0.33], r: 0.2, add: warm(0.3 * blow(t, 1.4)) }],
  }) },
  // Colour leaves the square together with the flash.
  { id: "still", dur: 5, cross: 0, art: "fair", second: "still", look: (t, k) => ({
    x: lerp(0.56, 0.6, k), y: 0.5, w: lerp(0.86, 0.74, soft(k)), px: lerp(0.4, 1.4, k), second: smoothstep(0.5, 1.7, t), light: 1 + 0.25 * blow(t, 1.5), white: blow(t, 1.9), dust: smoothstep(1, 2.4, t),
  }) },
  { id: "hush", dur: 8.2, cross: 1.1, art: "hush", look: (t, k) => ({
    x: lerp(0.5, 0.56, soft(k)), y: lerp(0.4, 0.47, soft(k)), w: lerp(1, 0.72, soft(k)), px: lerp(-1.4, 1.4, k), light: lerp(1, 0.72, smoothstep(3, 8, t)), mist: 0.9, rain: 0.15, embers: 0.2,
    glows: [{ at: [0.585, 0.457], r: 0.2, gain: lerp(0.25, -0.5, smoothstep(2.5, 7.9, t)) + 0.14 * Math.sin(t * 11) * Math.sin(t * 4.3), add: warm(0.1 * (1 - k)) }],
  }) },
  { id: "platform", dur: 10.5, cross: 1, art: "platform", look: (t, k) => ({
    x: lerp(0.52, 0.55, soft(k)), y: lerp(0.5, 0.59, soft(k)), w: lerp(0.96, 0.52, soft(k)), px: lerp(-1, 1, k), light: 0.98 - 0.2 * smoothstep(7, 9.5, t), rain: 1, flicker: 0.6, mist: 0.5,
    glows: [{ at: [0.505, 0.636], r: 0.12, add: warm(0.2 + 0.05 * Math.sin(t * 3.2)) }],
  }) },
  { id: "wake", dur: 7.4, cross: 0.8, art: "wake", look: (t, k) => {
    const eyes = smoothstep(2.9, 4.5, t);
    const rest = (n: number) => smoothstep(4.4 + n * 0.45, 5 + n * 0.45, t);
    return { x: lerp(0.49, 0.515, soft(k)), y: lerp(0.5, 0.46, soft(k)), w: lerp(0.97, 0.87, soft(k)), px: lerp(-1.3, 1.3, k), rain: 0.7, mist: 0.4, embers: 0.4,
      glows: [
        { at: [0.378, 0.654], r: 0.2, add: warm(0.13 + 0.04 * Math.sin(t * 3.3)) },
        { at: [0.692, 0.382], r: 0.06, gain: lerp(-0.85, 0.35, eyes), add: warm(0.3 * eyes) },
        { at: [0.757, 0.348], r: 0.06, gain: lerp(-0.85, 0.35, eyes), add: warm(0.3 * eyes) },
        ...[[0.487, 0.59], [0.575, 0.48], [0.668, 0.565]].map(([x, y], n) => ({ at: [x, y] as const, r: 0.022, gain: lerp(-0.7, 0.6, rest(n)), add: warm(0.12 * rest(n)) })),
      ] };
  } },
  { id: "finale", dur: 12.5, cross: 1, art: "empty", look: (t, k) => {
    const come = clamp01((t - 1) / (FINALE.stop - 1));
    const lit = smoothstep(FINALE.wake, FINALE.wake + 1, t);
    return { x: 0.5, y: 0.4, w: lerp(0.93, 0.985, soft(clamp01(t / 8))), px: Math.sin(t * 0.4) * 0.5, light: lerp(0.62, 1, Math.max(come * 0.75, lit)), rain: 1, flicker: 0.9, mist: 0.6, embers: 0.3 * lit,
      glows: [{ at: [0.5, 0.66], r: lerp(0.05, 0.24, come), add: [0.12 * come, 0.095 * come, 0.055 * come] }, { at: [0.46, 0.85], r: 0.3, gain: 0.5 * come }] };
  } },
];
