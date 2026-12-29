import * as THREE from "three";
import type { V3 } from "../core/util";

/** How a thing answers a blow: radians it leans at most, swings per second, and how fast it calms down. */
interface Give {
  lean: number;
  rate: number;
  calm: number;
  /** Share of its height it is pressed down by. */
  press: number;
}
const WOOD: Give = { lean: 0.055, rate: 1.9, calm: 2.6, press: 0.012 };
const STONE: Give = { lean: 0.012, rate: 13, calm: 15, press: 0.006 };
const METAL: Give = { lean: 0.03, rate: 7.5, calm: 6.5, press: 0.012 };
const LIGHT: Give = { lean: 0.085, rate: 4.2, calm: 4, press: 0.03 };
const GIVES: Record<string, Give | undefined> = {
  tree_a: WOOD, tree_b: WOOD, tree_c: WOOD, mushroom: { lean: 0.11, rate: 3, calm: 4, press: 0.09 },
  rock_a: STONE, rock_b: STONE, arch: STONE, pillar: STONE, statue: STONE, face: STONE, altar: STONE, well: STONE,
  lamp: LIGHT, mailbox: LIGHT, valve: LIGHT, chest: { ...LIGHT, lean: 0.07, rate: 6, press: 0.06 }, crystal: { lean: 0.02, rate: 17, calm: 7, press: 0.01 },
};
export const giveOf = (model: string): Give => GIVES[model] ?? METAL;

/** Anything that stands on the island: where it is, and how to draw it leaning. */
export interface Standing {
  model: string;
  x: number;
  y: number;
  z: number;
  /** Radius and height of the solid part. */
  r: number;
  h: number;
  /** `lean` turns it around its foot, `press` flattens it. Called with no lean when it has calmed down. */
  pose(lean: THREE.Quaternion, press: number): void;
}

const MOST = 14;

/** Trees, lamps, stones and chests that were hit: each sways in its own way and stands still again. */
export class Wobble {
  private readonly things: Standing[] = [];
  private readonly live: { o: Standing; g: Give; dx: number; dz: number; k: number; t: number }[] = [];
  private readonly q = new THREE.Quaternion();
  private readonly axis = new THREE.Vector3();

  add(o: Standing) {
    this.things.push(o);
  }

  /** Something struck at `p`, pushing along `d`. Answers what was hit, if it was a thing and not the ground. */
  hit(p: V3, d: { x: number; z: number }, power: number): string | null {
    let best: Standing | null = null;
    let near = 0.45;
    for (const o of this.things) {
      if (p.y < o.y - 0.6 || p.y > o.y + o.h + 1.5) continue;
      const gap = Math.hypot(p.x - o.x, p.z - o.z) - o.r;
      if (gap < near) {
        near = gap;
        best = o;
      }
    }
    if (best) this.push(best, d.x, d.z, power);
    return best?.model ?? null;
  }

  /** An explosion: everything around leans away. */
  blast(p: V3, r: number) {
    for (const o of this.things) {
      const dx = o.x - p.x;
      const dz = o.z - p.z;
      const gap = Math.hypot(dx, dz) - o.r;
      if (gap < r && Math.abs(o.y + o.h * 0.4 - p.y) < r + o.h) this.push(o, dx, dz, 1.5 * (1 - Math.max(0, gap) / r));
    }
  }

  private push(o: Standing, x: number, z: number, power: number) {
    const l = Math.hypot(x, z) || 1;
    const old = this.live.find((w) => w.o === o);
    if (old) {
      // Rapid fire keeps it shaking but never tears it out of the ground.
      old.k = Math.min(1.5, old.k * Math.exp(-old.g.calm * old.t) + power * 0.55);
      old.t = 0;
      old.dx = x / l;
      old.dz = z / l;
      return;
    }
    if (this.live.length >= MOST) this.rest(this.live.shift());
    this.live.push({ o, g: giveOf(o.model), dx: x / l, dz: z / l, k: Math.min(1.5, power), t: 0 });
  }
  private rest(w: { o: Standing } | undefined) {
    w?.o.pose(this.q.identity(), 0);
  }

  update(dt: number) {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const w = this.live[i];
      w.t += dt;
      const left = w.k * Math.exp(-w.g.calm * w.t);
      if (left < 0.015) {
        this.live.splice(i, 1);
        this.rest(w);
        continue;
      }
      const swing = Math.sin(w.t * w.g.rate * Math.PI * 2 + 0.25) * left;
      this.q.setFromAxisAngle(this.axis.set(w.dz, 0, -w.dx), swing * w.g.lean);
      w.o.pose(this.q, Math.max(0, swing) * w.g.press);
    }
  }
}
