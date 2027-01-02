import { masteryLevel, type Profile } from "../data/meta";
import { WEAPON_IDS, type Element, type WeaponId } from "../data/weapons";

/** Where the damage came from: a weapon by its name, the rest by its element. */
export type Source = WeaponId | Element;
export interface Share { by: Source; dmg: number }

/** Weapons whose mastery went up between two counts of kills. */
export const grown = (from: Profile["mastery"], to: Profile["mastery"]) => WEAPON_IDS.flatMap((id) => {
  const level = masteryLevel(to[id] ?? 0);
  return level > masteryLevel(from[id] ?? 0) ? [{ id, level }] : [];
});

interface Blast { by: WeaponId; el: Element; x: number; y: number; z: number; r: number; t: number }
/** Seconds the host may take to answer a blast, and metres a foe may run or be thrown meanwhile. */
const ANSWER = 0.7;
const SLACK = 4;

/** What the hero has done over the whole run. The host counts the blasts and does not say whose they were, so they are remembered here. */
export class Tally {
  private readonly sums = new Map<Source, number>();
  private blasts: Blast[] = [];

  add(by: Source, dmg: number) {
    if (dmg > 0) this.sums.set(by, (this.sums.get(by) ?? 0) + dmg);
  }

  blast(by: WeaponId, el: Element, p: { x: number; y: number; z: number }, r: number, now: number) {
    this.blasts = this.blasts.filter((b) => now - b.t < ANSWER);
    this.blasts.push({ by, el, x: p.x, y: p.y, z: p.z, r, t: now });
  }

  /** Damage the host reports at `p`. */
  told(el: Element, p: { x: number; y: number; z: number }, dmg: number, now: number) {
    const b = this.blasts.find((q) => q.el === el && now - q.t < ANSWER && Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) < q.r + SLACK);
    this.add(b?.by ?? el, dmg);
  }

  read(): Share[] {
    return [...this.sums].map(([by, dmg]) => ({ by, dmg: Math.round(dmg) })).sort((a, b) => b.dmg - a.dmg);
  }
}
