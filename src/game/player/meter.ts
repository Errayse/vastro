/** Counts what the player does to the targets of a camp range. A pause ends the count, the next hit starts a new one. */
const PAUSE = 2.5;

export interface Reading {
  dps: number;
  total: number;
  /** Share of critical hits, 0 to 1. */
  crit: number;
  /** The count still runs. */
  live: boolean;
}

export class Meter {
  private from = 0;
  private last = -99;
  private total = 0;
  private hits = 0;
  private crits = 0;

  add(now: number, dmg: number, crit: boolean) {
    if (now - this.last > PAUSE || now < this.last) {
      this.from = now;
      this.total = this.hits = this.crits = 0;
    }
    this.last = now;
    this.total += dmg;
    this.hits++;
    if (crit) this.crits++;
  }

  read(now: number): Reading {
    // The first second counts as whole, or a single shot would look like a machine gun.
    const time = Math.max(1, this.last - this.from);
    return { dps: this.total / time, total: this.total, crit: this.hits ? this.crits / this.hits : 0, live: now - this.last <= PAUSE };
  }

  reset() {
    this.last = -99;
    this.total = this.hits = this.crits = 0;
  }
}
