import { clamp } from "./util";

const MIN_DELAY = 0.1;
const MAX_DELAY = 0.5;
/** A jump this large is a new situation (host stalled, route changed), not jitter. */
const RESET = 1.2;

/**
 * Chooses the host time to draw. It stays behind the newest snapshot by as much as snapshots
 * have lately been late, so a steady connection feels live and an uneven one does not stutter.
 */
export class SnapClock {
  time = 0;
  private base = Infinity;
  private late = 0;
  private gap = 0.05;
  private last = -1;

  get delay() {
    return clamp(this.late + this.gap * 1.15, MIN_DELAY, MAX_DELAY);
  }

  reset() {
    this.base = Infinity;
    this.late = 0;
    this.gap = 0.05;
    this.last = -1;
  }

  /** `now` is local time and `time` the host's, both in seconds. */
  arrived(time: number, now: number) {
    const offset = now - time;
    if (this.last >= 0 && time > this.last) this.gap += (Math.min(time - this.last, 0.3) - this.gap) * 0.1;
    this.last = time;
    if (offset - this.base > RESET || this.base === Infinity) {
      this.base = offset;
      this.time = time - this.delay;
      return;
    }
    this.base = Math.min(this.base, offset);
    this.late = Math.max(this.late, offset - this.base);
  }

  step(now: number, dt: number) {
    // The base creeps up in case the route became longer; the lateness is forgotten in seconds.
    this.base += dt * 0.004;
    this.late = Math.max(0, this.late - dt * 0.03);
    this.time += dt;
    const err = now - this.base - this.delay - this.time;
    this.time = Math.abs(err) > 0.6 ? this.time + err : this.time + err * Math.min(1, dt * 3);
  }
}
