import type { Rng } from "../core/util";
import { ENEMIES, type EnemyId } from "./enemies";
import { FUSED, graftsOf } from "./grafts";

/** How strong a foe has come out: common, marked, rare, or one with a name of its own. */
export type Rank = 0 | 1 | 2 | 3;
export interface RankDef {
  name: string;
  color: string;
  hp: number;
  dmg: number;
  /** Size of the body; the simulation and every client must agree on it. */
  size: number;
  xp: number;
  /** Multiplier of sparks, before the affixes. */
  pay: number;
  /** Director price of one such foe, in prices of a common one. */
  cost: number;
  /** Brass parts for the workbench. */
  parts: number;
}
export const RANKS: readonly RankDef[] = [
  { name: "", color: "#ffffff", hp: 1, dmg: 1, size: 1, xp: 1, pay: 1, cost: 1, parts: 0 },
  { name: "Меченый", color: "#6fb4ff", hp: 1.7, dmg: 1.12, size: 1.1, xp: 1.8, pay: 3, cost: 1.5, parts: 0 },
  { name: "Редкий", color: "#ffd84a", hp: 3.2, dmg: 1.3, size: 1.3, xp: 4, pay: 8, cost: 2.6, parts: 2 },
  { name: "Именной", color: "#ff8a3c", hp: 7, dmg: 1.45, size: 1.5, xp: 10, pay: 26, cost: 4, parts: 6 },
];

export type Affix = "ward" | "blaze" | "haste" | "stout" | "savage" | "mend" | "split" | "leader" | "storm" | "greed";
export interface AffixDef {
  name: string;
  desc: string;
  /** Share added to the sparks: the harder the affix, the more it pays. */
  pay: number;
}
/** The order is the wire format: new affixes go to the end, sixteen in all with the two bits of the rank. */
export const AFFIX: Record<Affix, AffixDef> = {
  ward: { name: "Покров", desc: "Пока здоровья больше половины, урон по нему слабее на 60%", pay: 0.35 },
  blaze: { name: "Пожар", desc: "Оставляет огонь под ногами и после смерти", pay: 0.3 },
  haste: { name: "Прыть", desc: "Быстрее бегает и чаще нападает", pay: 0.3 },
  stout: { name: "Толща", desc: "Здоровья на 60% больше", pay: 0.35 },
  savage: { name: "Ярость", desc: "Бьёт на 35% сильнее", pay: 0.35 },
  mend: { name: "Живучесть", desc: "Залечивает раны, если дать ему передышку", pay: 0.25 },
  split: { name: "Делёж", desc: "После смерти из него выбегает мелочь", pay: 0.25 },
  leader: { name: "Вожак", desc: "Подгоняет всех, кто рядом", pay: 0.4 },
  storm: { name: "Гроза", desc: "Бросает молнии туда, где ты стоишь", pay: 0.45 },
  greed: { name: "Жадность", desc: "Набит искрами", pay: 1.6 },
};
export const AFFIXES = Object.keys(AFFIX) as Affix[];
const BIT = Object.fromEntries(AFFIXES.map((a, i) => [a, 1 << i])) as Record<Affix, number>;
export const has = (affixes: number, a: Affix) => (affixes & BIT[a]) !== 0;
export const affixesOf = (affixes: number): Affix[] => AFFIXES.filter((a) => has(affixes, a));
export const maskOf = (list: readonly Affix[]) => list.reduce((m, a) => m | BIT[a], 0);

export const STOUT = 1.6;
export const SAVAGE = 1.35;
/** Share of health healed in a second, and the seconds without a wound it takes to begin. */
export const MEND = { rate: 0.035, after: 2.5 };
/** Metres around a leader and how much faster everybody there is. */
export const LEAD = { r: 13, pace: 1.28 };
export const BOLT = { every: 4.2, reach: 28, r: 3.2, delay: 1, dmg: 0.75 };

/** Those who are known by name. One kind of foe has one name at most, so the kind tells who it is. */
export interface UniqueDef {
  name: string;
  line: string;
  affixes: readonly Affix[];
}
export const UNIQUES: Partial<Record<EnemyId, UniqueDef>> = {
  shade: { name: "Тётушка Шорох", line: "Привела с собой всю родню", affixes: ["haste", "leader", "split"] },
  wick: { name: "Негасимый", line: "Его тушили сорок раз", affixes: ["blaze", "stout", "haste"] },
  moth: { name: "Съевшая шубу", line: "И шкаф. И того, кто его открыл", affixes: ["storm", "mend", "leader"] },
  mourner: { name: "Первый Плакальщик", line: "Он начал, остальные подхватили", affixes: ["ward", "leader", "storm"] },
  brute: { name: "Дом, который встал", line: "Жильцы не успели выйти", affixes: ["stout", "savage", "split"] },
  crab: { name: "Сундучник", line: "Носит на спине чужие сбережения", affixes: ["greed", "stout", "mend"] },
  jelly: { name: "Бальная люстра", line: "Танцы ещё не кончились", affixes: ["storm", "ward", "split"] },
  cog: { name: "Колесо без телеги", line: "Телега от него сбежала", affixes: ["haste", "blaze", "savage"] },
  gunner: { name: "Последний часовой", line: "Смену ему так и не прислали", affixes: ["ward", "savage", "haste"] },
  doll: { name: "Именинница", line: "Подарки она заберёт сама", affixes: ["greed", "savage", "haste"] },
  weaver: { name: "Старшая Пряха", line: "Все нити держит она", affixes: ["leader", "ward", "mend"] },
  sooter: { name: "Замёрзший истопник", line: "Топит всем, что найдёт", affixes: ["blaze", "stout", "leader"] },
  blind: { name: "Нюхач", line: "Вы пахнете светом", affixes: ["haste", "savage", "storm"] },
  palm: { name: "Левая рука", line: "Правую ищет до сих пор", affixes: ["stout", "savage", "mend"] },
};
export const nameOf = (type: EnemyId, rank: Rank) => (rank === 3 ? UNIQUES[type]?.name : undefined) ?? ENEMIES[type].name;

/** Affixes of a foe of this rank: one for the marked, two for the rare, and a third from the second island on. */
export function rollAffixes(r: Rng, type: EnemyId, rank: Rank, stage: number): number {
  if (rank === 0) return 0;
  if (rank === 3) return maskOf(UNIQUES[type]?.affixes ?? []);
  const left = AFFIXES.filter((a) => !(a === "blaze" && ENEMIES[type].flying));
  const out: Affix[] = [];
  const n = rank === 1 ? 1 : stage > 0 && r() < 0.25 + stage * 0.2 ? 3 : 2;
  while (out.length < n) out.push(...left.splice(Math.floor(r() * left.length), 1));
  return maskOf(out);
}

/** Chances that the next foe is marked or rare. `more` is what the dungeon or the way through the abyss adds. */
export function rankOdds(threat: number, difficulty: number, more: number) {
  return {
    marked: Math.min(0.4, 0.05 + (threat - 1) * 0.022 + difficulty * 0.02 + more * 0.5),
    rare: Math.min(0.35, Math.max(0, (threat - 1.4) * 0.011) + difficulty * 0.008 + more * 0.5),
  };
}
/** Chance per foe that the one with a name comes, once per island or floor. */
export const UNIQUE_ODDS = 0.025;

/** Common foes give only a part of their sparks: the purse is filled by those worth hunting. */
export const COMMON_PAY = 0.4;
/** Mean sparks for a kill: base of the kind, times the rank, times everything that hangs on it. */
export function payOf(type: EnemyId, rank: Rank, affixes: number): number {
  const d = ENEMIES[type];
  // Bosses and those called by a quest are paid in full.
  if (d.boss || (!d.cost && !rank)) return d.sparks;
  return d.sparks * COMMON_PAY * RANKS[rank].pay * (1 + affixesOf(affixes).reduce((a, x) => a + AFFIX[x].pay, 0));
}

/** Rank, and every foreign part grown into the body. Masters stay as big as they are. */
export const sizeOf = (e: { type: EnemyId; rank: Rank; grafts: number }) => RANKS[e.rank].size * (ENEMIES[e.type].boss ? 1 : 1 + FUSED.size * graftsOf(e.grafts).length);
/** Multiplier of everything it deals. */
export const harmOf = (e: { rank: Rank; affixes: number }) => RANKS[e.rank].dmg * (has(e.affixes, "savage") ? SAVAGE : 1);
