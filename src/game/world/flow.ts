import type { World } from "./world";
import { CELL, CLIMB, GRID, HALF } from "./lands";

const SIDES = [1, -1, GRID, -GRID] as const;
const cell = (v: number) => Math.min(GRID - 1, Math.max(0, Math.round((v + HALF) / CELL)));
const index = (x: number, z: number) => cell(z) * GRID + cell(x);

/** Walking distance from everywhere on foot to one point. It follows roads and bridges instead of flying over the abyss. */
export class Flow {
  readonly from: number;
  private readonly steps: Uint16Array;

  constructor(private readonly heights: Float32Array, x: number, z: number) {
    this.steps = new Uint16Array(GRID * GRID);
    this.from = index(x, z);
    const queue = new Int32Array(GRID * GRID);
    let tail = 1;
    queue[0] = this.from;
    this.steps[this.from] = 1;
    for (let head = 0; head < tail; head++) {
      const q = queue[head];
      for (const d of SIDES) {
        const r = q + d;
        if (r < 0 || r >= GRID * GRID || this.steps[r] || (r % GRID === 0 && d === 1) || (q % GRID === 0 && d === -1)) continue;
        if (heights[r] < -3 || Math.abs(heights[r] - heights[q]) > CELL * CLIMB) continue;
        this.steps[r] = this.steps[q] + 1;
        queue[tail++] = r;
      }
    }
  }

  static at(x: number, z: number) {
    return index(x, z);
  }

  /** Metres to walk, or Infinity where there is no way. Streets of the grid make it up to 1.4 times the real length. */
  far(x: number, z: number) {
    const s = this.steps[index(x, z)];
    return s ? (s - 1) * CELL : Infinity;
  }

  /** Where to head now to come closer: the farthest point ahead that can be walked to in a straight line. */
  next(world: World, x: number, z: number): { x: number; z: number } | null {
    let at = index(x, z);
    // A cut corner may put a foot on the slope beside the way.
    for (const d of [...SIDES, GRID + 1, GRID - 1, 1 - GRID, -1 - GRID]) if (!this.steps[at] && this.steps[at + d]) at += d;
    if (!this.steps[at]) return null;
    let goal: { x: number; z: number } | null = null;
    for (let i = 0; i < 12 && this.steps[at] > 1; i++) {
      let best = at;
      for (const d of SIDES) if (this.steps[at + d] && this.steps[at + d] < this.steps[best]) best = at + d;
      if (best === at) break;
      at = best;
      const p = { x: (at % GRID) * CELL - HALF, z: Math.floor(at / GRID) * CELL - HALF };
      if (goal && !world.open(x, z, p.x, p.z)) break;
      goal = p;
    }
    return goal;
  }
}
