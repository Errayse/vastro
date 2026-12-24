import { clamp } from "./util";

const MIN_DELAY = 0.1;
const MAX_DELAY = 0.5;
/** A jump this large is a new situation (host stalled, route changed), not jitter. */
const RESET = 1.2;
/** Seconds of arrivals that tell how fast the route is now. */
const WINDOW = 2;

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
  /** Quickest arrival of the current window and of the one before it. */
  private quick = Infinity;
  private quickBefore = Infinity;
  private turned = 0;

  get delay() {
    return clamp(this.late + this.gap * 1.15, MIN_DELAY, MAX_DELAY);
  }

  reset() {
    this.base = Infinity;
    this.late = 0;
    this.gap = 0.05;
    this.last = -1;
    this.restart(Infinity, 0);
  }

  private restart(offset: number, now: number) {
    this.quick = offset;
    this.quickBefore = Infinity;
    this.turned = now;
  }

  /** `now` is local time and `time` the host's, both in seconds. */
  arrived(time: number, now: number) {
    const offset = now - time;
    if (this.last >= 0 && time > this.last) this.gap += (Math.min(time - this.last, 0.3) - this.gap) * 0.1;
    this.last = time;
    if (offset - this.base > RESET || this.base === Infinity) {
      this.base = offset;
      this.time = time - this.delay;
      this.restart(offset, now);
      return;
    }
    if (now - this.turned > WINDOW) {
      this.quickBefore = this.quick;
      this.quick = Infinity;
      this.turned = now;
    }
    this.quick = Math.min(this.quick, offset);
    this.base = Math.min(this.base, offset);
    this.late = Math.max(this.late, offset - this.base);
  }

  step(now: number, dt: number) {
    // A host that stalled stays behind for good, and a new route may be longer. Once nothing arrives
    // as early as before, that is the new normal and not lateness.
    const quickest = Math.min(this.quick, this.quickBefore);
    if (quickest > this.base && quickest < Infinity) {
      const rise = (quickest - this.base) * Math.min(1, dt * 1.5);
      this.base += rise;
      this.late -= rise;
    }
    this.late = Math.max(0, this.late - dt * 0.03);
    this.time += dt;
    const err = now - this.base - this.delay - this.time;
    this.time = Math.abs(err) > 0.6 ? this.time + err : this.time + err * Math.min(1, dt * 3);
  }
}
