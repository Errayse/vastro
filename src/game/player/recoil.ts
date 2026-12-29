import { clamp, damp } from "../core/util";

const LIMIT = 0.085;

/** Weapon data the push depends on. */
interface Pushing {
  kick: number;
  kind: string;
  auto: boolean;
}

/**
 * The push of a shot turns the aim itself, so the next bullet goes where the barrel looks.
 * Left alone the aim comes back; whoever pulls the mouse down against it takes that part off for good.
 */
export class Recoil {
  /** Added to the look, in radians: `x` to the left, `y` up. */
  x = 0;
  y = 0;
  private tx = 0;
  private ty = 0;
  private since = 9;
  private n = 0;

  /** `hold` is how firmly the weapon is held: 1 from the hip, less through a sight. */
  shot(def: Pushing, hold = 1) {
    // Fire and rays lean on the shooter evenly instead of throwing the barrel up.
    const soft = def.kind === "cone" || def.kind === "beam" || def.kind === "arc" ? 0.35 : 1;
    const up = 0.0135 * def.kick ** 0.8 * soft * hold;
    this.n = this.since > 0.35 ? 0 : this.n + 1;
    // A burst climbs first, then wanders from side to side: this can be learnt.
    const drift = def.auto ? Math.sin(this.n * 0.42) * Math.min(1, this.n / 5) * 0.6 : (Math.random() - 0.5) * 0.7;
    this.ty = Math.min(LIMIT, this.ty + up * (1 - 0.55 * (this.ty / LIMIT)));
    this.tx = clamp(this.tx + up * drift + (Math.random() - 0.5) * up * 0.3, -LIMIT * 0.6, LIMIT * 0.6);
    this.since = 0;
  }

  /** Takes the part of a downward pull that works against the climb and returns what is left for the look. */
  absorb(dy: number): number {
    if (dy >= 0 || this.ty <= 0) return dy;
    const take = Math.min(-dy, this.ty, Math.max(this.y, 0));
    this.ty -= take;
    this.y -= take;
    return dy + take;
  }

  update(dt: number) {
    this.since += dt;
    const back = this.since < 0.12 ? 2.2 : 8.5;
    this.tx = damp(this.tx, 0, back, dt);
    this.ty = damp(this.ty, 0, back, dt);
    this.x = damp(this.x, this.tx, 38, dt);
    this.y = damp(this.y, this.ty, 38, dt);
  }

  reset() {
    this.x = this.y = this.tx = this.ty = 0;
    this.since = 9;
  }
}
