import type { Rng } from "../core/util";
import { ENEMIES, type EnemyId } from "./enemies";

/** What grows out of a body in the abyss: a part of a foe or a master from elsewhere in the game, with the blow it had there. */
export type GraftId = "bell" | "wings" | "eye" | "cap" | "choir" | "cradle" | "shell" | "wick" | "jelly" | "gunner" | "weaver" | "palm" | "moth" | "doll" | "nanny";
/** The order is the wire format, four bits each from one on: new parts go to the end, fifteen in all. */
export const GRAFTS: readonly GraftId[] = ["bell", "wings", "eye", "cap", "choir", "cradle", "shell", "wick", "jelly", "gunner", "weaver", "palm", "moth", "doll", "nanny"];

export interface GraftDef {
  /** Whose part it is. The part of a common foe tears itself off when the body falls, and lives on. */
  of: EnemyId;
  /** After the name of the body: "Панцирник с колоколом". */
  tail: string;
  /** What to expect from it, in two or three words. */
  act: string;
  /** The model it is drawn with, and its size in sizes of the body. */
  model: string;
  size: number;
  color: number;
}
export const GRAFT: Record<GraftId, GraftDef> = {
  bell: { of: "ringer", tail: "колоколом", act: "Бьёт волной", model: "bell", size: 0.95, color: 0xff7ad0 },
  wings: { of: "mothqueen", tail: "крыльями", act: "Сыплет пыльцой", model: "mothqueen", size: 1.75, color: 0xff6fe0 },
  eye: { of: "eclipse", tail: "глазом", act: "Режет взглядом", model: "eclipse", size: 0.85, color: 0xffb03c },
  cap: { of: "cap", tail: "колпаком", act: "Гасит свет", model: "snuffer", size: 1.05, color: 0x4fe0ff },
  choir: { of: "choir", tail: "лицами", act: "Кричит кругом", model: "choir", size: 0.9, color: 0x7ff0e6 },
  cradle: { of: "cradle", tail: "лапами", act: "Вспарывает пол", model: "cradle", size: 1.15, color: 0xa678ff },
  shell: { of: "crab", tail: "панцирем", act: "Закрывается", model: "crab", size: 1.1, color: 0x5fffd0 },
  wick: { of: "wick", tail: "фитилём", act: "Взрывается", model: "wick", size: 0.8, color: 0xff5fae },
  jelly: { of: "jelly", tail: "гроздью", act: "Пускает искры", model: "jelly", size: 0.95, color: 0x9affe0 },
  gunner: { of: "gunner", tail: "стрелком", act: "Целится издали", model: "gunner", size: 1.1, color: 0xff7a4a },
  weaver: { of: "weaver", tail: "пряхой", act: "Укрывает своих", model: "weaver", size: 1.1, color: 0xc9a2ff },
  palm: { of: "palm", tail: "ладонью", act: "Бьёт пятернёй", model: "palm", size: 0.95, color: 0xb58cff },
  moth: { of: "moth", tail: "молью", act: "Плюётся", model: "moth", size: 1, color: 0xff6fe0 },
  doll: { of: "doll", tail: "куклой", act: "Быстрый, пока не смотрят", model: "doll", size: 0.95, color: 0xf0e8ff },
  nanny: { of: "nanny", tail: "нянькой", act: "Лечит своих", model: "nanny", size: 0.95, color: 0xffc27a },
};
/** Parts of the masters: they come with the belts, and burst with a last blow instead of crawling away. */
export const GREAT: readonly GraftId[] = GRAFTS.filter((g) => ENEMIES[GRAFT[g].of].boss);
export const SMALL: readonly GraftId[] = GRAFTS.filter((g) => !GREAT.includes(g));
/** Which part a foe leaves in the body it grows into. */
export const partOf = (type: EnemyId): GraftId | undefined => SMALL.find((g) => GRAFT[g].of === type);
/** Whoever can carry foreign parts. */
export const BODIES: readonly EnemyId[] = ["sooter", "blind", "palm", "mourner", "doll", "nanny", "brute", "crab", "gunner"];
export const MOST_GRAFTS = 3;

export const graftsOf = (mask: number): GraftId[] => [mask & 15, (mask >> 4) & 15, (mask >> 8) & 15].filter((n) => n > 0).map((n) => GRAFTS[n - 1]);
export const graftMask = (list: readonly GraftId[]) => list.slice(0, MOST_GRAFTS).reduce((m, g, i) => m | ((GRAFTS.indexOf(g) + 1) << (i * 4)), 0);
export function fusedName(type: EnemyId, mask: number): string {
  const tails = graftsOf(mask).map((g) => GRAFT[g].tail);
  const last = tails.pop();
  return `${ENEMIES[type].name} с ${tails.length ? `${tails.join(", ")} и ` : ""}${last}`;
}

/** Each part adds so much of the plain body's health, pay and experience, and makes the body this much bigger. */
export const FUSED = { hp: 0.5, pay: 0.6, xp: 0.5, size: 0.08 } as const;
/** A part hits with a share of the body's own strength, and warns so long before. */
export const PART_DMG = 0.6;
export const PART_WARN = 0.7;
export const FUSED_COLOR = "#d58bff";
/** Seconds between two blows of the parts: they take turns, so more parts means a faster beat, never two at once. */
export const partGap = (n: number) => 6.2 - 0.9 * n;

/** How many parts a body may carry at this depth. */
export const mostAt = (depth: number) => Math.min(MOST_GRAFTS, 1 + Math.floor((depth - 1) / 5));
export const fusedOdds = (depth: number) => (depth < 2 ? 0 : Math.min(0.3, 0.05 + depth * 0.014));
/** Parts of a foe that comes out of the dark already fused. The upper belt knows only common ones. */
export function rollGrafts(r: Rng, type: EnemyId, depth: number): GraftId[] {
  const most = mostAt(depth);
  const n = 1 + Math.floor(r() * most);
  const out: GraftId[] = [];
  while (out.length < n) {
    const great = depth > 5 && !out.some((g) => GREAT.includes(g)) && r() < 0.6;
    const left = (great ? GREAT : SMALL).filter((g) => !out.includes(g) && GRAFT[g].of !== type);
    out.push(left[Math.floor(r() * left.length)]);
  }
  return out;
}

/** What grows into the master of a belt as he weakens: share of health, part. */
export const MASTER_GRAFTS: Partial<Record<EnemyId, readonly (readonly [number, GraftId])[]>> = {
  cap: [[0.5, "bell"]],
  choir: [[0.5, "wings"]],
  cradle: [[0.5, "eye"]],
  stalker: [[0.65, "bell"], [0.4, "wings"], [0.2, "eye"]],
  amalgam: [[0.75, "wings"], [0.5, "eye"], [0.25, "choir"]],
};

/** Two foes growing into one: how long it takes, from how far, and how often it is tried. */
export const BOND = { time: 3.6, near: 15, every: [15, 24], heal: 0.35, daze: 1.6 } as const;
