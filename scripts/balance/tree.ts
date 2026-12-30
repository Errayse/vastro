import { CLASSES, type ClassId } from "../../src/game/data/classes";
import { KNACK, MOVES } from "../../src/game/data/moves";
import { baseStats, settle, type Stats } from "../../src/game/data/perks";
import { SPELLS, type SpellId } from "../../src/game/data/spells";
import { STAR } from "../../src/game/player/tricks";
import { applyTree, flagsOf, follow, PLANS, type Flag } from "../../src/game/data/tree";
import { WEAPONS, type WeaponId } from "../../src/game/data/weapons";

/** Enemies a wide blow, an explosion or a spell usually catches. */
const CROWD = 2.2;

/** How often a blade is close enough to cut: the rest goes to closing in and getting out. */
const TOUCH = 0.55;
/** Hits a cast of a spell usually lands. */
const CASTS: Record<SpellId, number> = { fire: CROWD, frost: 3, chain: 4, swarm: 11, well: 4.5 * CROWD, dome: 0 };

/** Damage per second of a weapon in the hands of its hero, reloads and short of perfect hits included. */
export function weapon(id: WeaponId, s: Stats): number {
  const w = WEAPONS[id];
  const crit = Math.min(1, w.crit + s.crit + 0.1);
  const mean = crit * s.critMul + (1 - crit) * s.noncrit;
  if (w.kind === "melee") {
    const set = MOVES[id];
    if (!set) return 0;
    const power = s.dmg * s.melee * (1 + s.multishot);
    let sum = 0;
    let time = 0;
    for (const m of set.chain) {
      const seen = Math.min(CROWD, 1 + w.pierce + m.more);
      sum += w.dmg * m.dmg * seen * (m.crit ? s.critMul : mean) + w.dmg * (w.charge ? 0.6 : (m.burst ?? 0)) * CROWD * 0.8;
      time += (60 / (w.rpm * s.fireRate * s.swing)) * m.rest + w.charge / (s.fireRate * s.swing);
    }
    return (sum / time) * power * TOUCH;
  }
  const mag = Math.max(1, Math.round(w.mag * s.mag));
  const shot = 60 / (w.rpm * s.fireRate) + w.charge / s.fireRate;
  const time = shot * mag + w.reload / s.reload;
  const many = w.pierce > 3 || w.aoe > 2 ? 1.6 : w.pierce ? 1.3 : 1;
  const land = { hitscan: w.pellets > 1 ? 0.62 : 0.8, beam: 1.5, needle: 1.9, cone: 0.8 * CROWD, arc: 1.6 }[w.kind as string] ?? 0.75;
  const knack = id === "revolver" ? (KNACK.revolver.row + KNACK.revolver.dmg) / (KNACK.revolver.row + 1) : id === "smg" ? 1 + KNACK.smg.dmg / KNACK.smg.row : 1;
  return ((w.dmg * w.pellets * (w.burst ?? 1) * (w.burst ? mag / w.burst : mag)) / (w.burst ? shot * (mag / w.burst) + w.reload / s.reload : time)) * land * many * knack * mean * s.dmg * s.gun * (1 + s.multishot);
}

/** What the rules of the tree are worth on average over a fight. */
function rules(f: ReadonlySet<Flag>) {
  const on = (id: Flag, v: number) => (f.has(id) ? v : 0);
  const any = 1 + on("dodge", 0.3 * 0.25) + on("airborne", 0.3 * 0.4) + on("storm", 0.6 * 0.65 - 0.3 * 0.1);
  return {
    gun: any * (1 + on("rage", 0.2 * 0.5) + on("gust", 0.3 * 0.4)) * (1 + on("opener", 0.4 * 0.15)) * (1 + on("thrift", 0.06)),
    blade: any * (1 + on("rage", 0.2 * 0.5) + on("gust", 0.3 * 0.4) + on("chase", 0.25 * 0.45)) * (1 + on("frenzy", 0.24)) * (1 + on("riposte", 0.15)) * (1 + on("opener", 0.06)),
    tough: 1 / (1 - on("wall", 0.15 * 0.7)) * (1 + on("second", 0.18)),
    heal: on("thaw", 0.03 * 0.6),
  };
}

export interface Row { cls: ClassId; plan: string; dps: number; ehp: number; via: "gun" | "blade" | "spell" }
/** Seconds a fight lasts for the sake of healing. */
const FIGHT = 12;

export function hero(cls: ClassId, taken: readonly string[]): Omit<Row, "cls" | "plan"> {
  const s = baseStats();
  CLASSES[cls].apply(s);
  applyTree(s, taken);
  settle(s);
  const k = rules(flagsOf(taken));
  const { kit, arms } = CLASSES[cls];
  // The kit is what every player has from the first run.
  const gun = Math.max(...kit.w.map((id) => weapon(id, s))) * k.gun;
  const blade = weapon(arms[2], s) * k.blade;
  const spell = kit.s.reduce((a, id) => a + (SPELLS[id].dmg * CASTS[id]) / (SPELLS[id].cd * s.spellCd), 0) * s.spell;
  const skill = (150 * CROWD * s.skill * (0.5 + 0.5 * Math.max(s.dmg, s.spell))) / (CLASSES[cls].skill.cd * s.skillCd);
  const best = Math.max(gun, blade);
  // The star repeats weapons and spells alike for as long as it hangs, then falls with a part of what it gathered.
  const round = STAR.life + CLASSES.stargazer.trick.cd * s.trickCd;
  const might = 0.5 + 0.5 * Math.max(s.dmg, s.spell);
  const star = (all: number) => {
    if (cls !== "stargazer") return 0;
    const sum = all * STAR.share * STAR.life;
    return (sum + (80 * might + Math.min(sum * 0.4, 420 * might)) * CROWD) / round;
  };
  const fights = blade >= gun;
  const hits = fights ? (s.fireRate * s.swing * WEAPONS[arms[2]].rpm) / 60 : 0;
  const near = hits * TOUCH;
  const heal = (s.regen * s.regenMul + k.heal * s.maxHp) * FIGHT + near * FIGHT * 1.3 * s.leech * s.maxHp;
  const guard = fights ? near * FIGHT * 0.8 * (1 + WEAPONS[arms[2]].dmg * 0.055) * s.guard : 0;
  const ehp = ((s.maxHp + s.shield * (1 + 0.3 * s.shieldRate) + heal + guard) / ((1 - s.armor) * s.taken)) * k.tough * (1 + 0.4 * (s.speed - 1) + 0.08 * (s.dashes - 2) + 0.12 * (1 / s.dashCd - 1));
  const all = best + spell + skill;
  return { dps: all + star(all), ehp, via: spell > best ? "spell" : fights ? "blade" : "gun" };
}

export const POINTS = [16, 34, 61] as const;
export const HEROES: readonly ClassId[] = ["gunner", "runner", "stoker", "stargazer"];
/** Damage times endurance against the hero without a tree. Endurance counts for less: nobody wins by standing. */
export const worth = (r: { dps: number; ehp: number }, bare: { dps: number; ehp: number }) => (r.dps / bare.dps) * (r.ehp / bare.ehp) ** 0.6;

export function trees() {
  return HEROES.flatMap((cls) => {
    const bare = hero(cls, []);
    return PLANS.map((p) => ({ cls, plan: p, bare, at: POINTS.map((n) => ({ ...hero(cls, follow(cls, p, n)) })) }));
  });
}
