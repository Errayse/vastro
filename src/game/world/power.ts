import { clamp01, smoothstep } from "../core/util";
import type { World } from "./world";

/** The island's own power as both sides see it: 0 rests, 1 warns, 2 acts; `t` is what is left of it. */
export interface Power {
  on: 0 | 1 | 2;
  t: number;
}

/** Seconds of rest, warning and action. Geysers run on the clock of the run instead. */
export const CYCLE: Record<"tide" | "gaze", readonly [number, number, number]> = { tide: [62, 5, 20], gaze: [58, 5, 6.5] };
/** Where the star hangs while the gaze is on, as a direction. */
export const GAZE = { x: 0.449, y: 0.42, z: -0.789 };
const EBB = 6;
const LOW = 15;

/** Water surface right now; far below the island while the sea is away. */
export function tideLevel(world: World, p: Power): number {
  const [rest, warn] = CYCLE.tide;
  const low = world.tideY - LOW;
  if (p.on === 2) return world.tideY;
  const k = p.on === 1 ? smoothstep(0, 1, clamp01(1 - p.t / warn)) : smoothstep(0, 1, clamp01((p.t - (rest - EBB)) / EBB));
  return low + (world.tideY - low) * k;
}
