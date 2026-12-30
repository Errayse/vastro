import type { Rng } from "../../src/game/core/util";
import { baseStats, PERK_BY_ID, pathOf, rollPerks, settle, type Build, type PerkDef, type Stats } from "../../src/game/data/perks";

/** Hits per second and damage of a middling weapon, foes around the hero, kills per second. */
const HITS = 6;
const HIT = 30;
const NEAR = 3;
const KILLS = 0.8;
/** An offer comes from an ordinary source, a rare one or an epic one about this often. */
const FLOORS = ["common", "common", "common", "common", "rare", "rare", "epic"] as const;

/** Damage per second to a crowd and health that one has to lose, for a build and nothing else. */
export function power(build: Build, stage: number, byId: ReadonlyMap<string, PerkDef> = PERK_BY_ID) {
  const s: Stats = baseStats();
  for (const [id, n] of Object.entries(build)) byId.get(id)?.apply?.(s, n);
  settle(s);
  const n = (id: string) => build[id] ?? 0;
  const scale = 1 + 0.28 * stage;
  const crit = Math.min(1, 0.2 + s.crit);
  const sit = 1 + 0.35 * n("falling") * 0.3 + 0.28 * n("close") * 0.4 + 0.28 * n("far") * 0.25 + 0.3 * n("trick") * 0.4 + (n("perpetual") ? (byId === PERK_BY_ID ? 0.35 : 0.8) : 0);
  const rate = HITS * s.fireRate * (1 + s.multishot) * (1 + 0.45 * 0.35 * n("breath")) * (1 + 0.06 * (s.mag - 1 + s.reload - 1));
  const seen = (p: number, sec: number) => 1 - (1 - Math.min(1, p)) ** (rate * sec);
  const burnt = seen(s.burn, 2);
  const cold = seen(s.frost, 2);
  const shocked = seen(s.shock, 2);
  const frozen = cold * 0.45;
  const hit = HIT * s.dmg * sit;
  const critMul = s.critMul * (1 + 0.35 * n("crack") * cold);
  const boomK = n("volcano") ? 1.6 : 1;
  let dps = hit * rate * (1 + crit * (critMul - 1));
  dps *= (1 + 0.45 * n("pyre") * burnt) * (1 + 0.18 * n("brittle") * cold) * (1 + 0.2 * frozen) * (1 + (0.15 + 0.25 * n("conductor")) * shocked);
  dps *= 1 + (byId === PERK_BY_ID ? 0.4 : 0.45) * n("ricochet") * 0.7 + crit * 0.3 * n("storm") * NEAR * 0.7;
  const ignite = (s as Partial<Stats>).ignite ?? 1;
  dps += burnt * Math.min(160, hit * 0.22 + 8 * (byId === PERK_BY_ID ? 1 + stage * 0.5 : 1)) * ignite * (n("wildfire") ? NEAR : 1.4);
  dps += (n("nova") * 95 * s.dmg * scale * (rate / 12) + 0.25 * n("popcorn") * 75 * s.dmg * scale * KILLS + (n("orbit") ? 26 * s.dmg * scale * n("orbit") * 2.2 : 0) + n("trail") * 60 * s.spell * scale * 0.3) * NEAR * 0.5 * s.aoe * boomK;
  if (n("tempest")) dps += (rate / 14) * 85 * s.dmg * scale * NEAR;
  if (n("shards")) dps += crit * frozen * Math.min(2.8, rate) * 90 * s.dmg * scale * NEAR * 0.5;
  if (n("whiteout")) dps += cold * KILLS * 45 * s.dmg * scale * NEAR * 0.5;
  dps *= 1 + 0.12 * n("snuffer");
  const spell = (120 / 7) * s.spell * scale / Math.max(0.35, s.spellCd) * NEAR * 0.7;
  // A foe in the ice does not strike back.
  const ehp = (s.maxHp + s.shield * 1.3 + s.regen * 14 + s.lifesteal * 700) / (1 - 0.6 * frozen * Math.min(1.6, (s as Partial<Stats>).cold ?? 1));
  return { dps: dps + spell, ehp };
}

/** A player who follows the way he is on, now and then takes craft, and does not look for the best. */
export function draft(r: Rng, cards: number, want?: string): Build {
  const build: Build = {};
  for (let i = 0; i < cards; i++) {
    const list = rollPerks(r, build, 0, 3, FLOORS[Math.floor(r() * FLOORS.length)]);
    if (!list.length) continue;
    const mine = !pathOf(build) && want && !build[want] ? list.find((p) => p.id === want) : undefined;
    const way = list.filter((p) => p.path);
    const p = mine ?? (way.length && r() < 0.72 ? way[Math.floor(r() * way.length)] : list[Math.floor(r() * list.length)]);
    build[p.id] = (build[p.id] ?? 0) + 1;
  }
  return build;
}
