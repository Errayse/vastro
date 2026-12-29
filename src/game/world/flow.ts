import type { World } from "./world";
import { CELL, CLIMB, halfOf } from "./lands";

/** Shared between searches: only one runs at a time. */
let queue = new Int32Array(0);

/** Walking distance from everywhere on foot to one point. It follows roads and bridges instead of flying over the abyss. */
export class Flow {
  readonly from: number;
  private readonly grid: number;
  private readonly steps: Uint16Array;

  /** `reach` in metres ends the search early: the pursuit of a player needs no more than the ground around them. */
  constructor(heights: Float32Array, x: number, z: number, reach = Infinity) {
    const grid = Math.round(Math.sqrt(heights.length));
    this.grid = grid;
    const steps = new Uint16Array(heights.length);
    this.steps = steps;
    this.from = Flow.at(grid, x, z);
    if (queue.length < heights.length) queue = new Int32Array(heights.length);
    const last = Math.min(65000, reach / CELL);
    const climb = CELL * CLIMB;
    let tail = 1;
    queue[0] = this.from;
    steps[this.from] = 1;
    for (let head = 0; head < tail; head++) {
      const q = queue[head];
      const n = steps[q] + 1;
      if (n > last) break;
      const h = heights[q];
      const col = q % grid;
      for (let k = 0; k < 4; k++) {
        const r = k === 0 ? (col < grid - 1 ? q + 1 : -1) : k === 1 ? (col > 0 ? q - 1 : -1) : k === 2 ? q + grid : q - grid;
        if (r < 0 || r >= steps.length || steps[r]) continue;
        const g = heights[r];
        if (g < -3 || g - h > climb || h - g > climb) continue;
        steps[r] = n;
        queue[tail++] = r;
      }
    }
  }

  static at(grid: number, x: number, z: number) {
    const cell = (v: number) => Math.min(grid - 1, Math.max(0, Math.round((v + halfOf(grid)) / CELL)));
    return cell(z) * grid + cell(x);
  }

  /** Metres to walk, or Infinity where there is no way. Streets of the grid make it up to 1.4 times the real length. */
  far(x: number, z: number) {
    const s = this.steps[Flow.at(this.grid, x, z)];
    return s ? (s - 1) * CELL : Infinity;
  }

  /** Where to head now to come closer: the farthest point ahead that can be walked to in a straight line. */
  next(world: World, x: number, z: number): { x: number; z: number } | null {
    const { grid } = this;
    const half = halfOf(grid);
    const sides = [1, -1, grid, -grid];
    let at = Flow.at(grid, x, z);
    // A cut corner may put a foot on the slope beside the way.
    for (const d of [...sides, grid + 1, grid - 1, 1 - grid, -1 - grid]) if (!this.steps[at] && this.steps[at + d]) at += d;
    if (!this.steps[at]) return null;
    let goal: { x: number; z: number } | null = null;
    for (let i = 0; i < 12 && this.steps[at] > 1; i++) {
      let best = at;
      for (const d of sides) if (this.steps[at + d] && this.steps[at + d] < this.steps[best]) best = at + d;
      if (best === at) break;
      at = best;
      const p = { x: (at % grid) * CELL - half, z: Math.floor(at / grid) * CELL - half };
      if (goal && !world.open(x, z, p.x, p.z)) break;
      goal = p;
    }
    return goal;
  }
}
