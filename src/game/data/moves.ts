import type { WeaponId } from "./weapons";

/** How the hands draw a blow; `chain` keeps the order of the series. */
export type Gesture = "chain" | "thrust" | "over" | "sweep" | "rise";

/** One blow of a blade: what it does to those before it and to the hero. */
export interface Move {
  /** What a player reads: the end of "Третий удар: ", "После рывка: ", "В воздухе: ". Plain cuts have none. */
  text?: string;
  gesture: Gesture;
  /** Multipliers of the weapon's own numbers. `arc` 9 reaches all around. */
  dmg: number;
  reach: number;
  arc: number;
  /** More enemies than the weapon cuts by itself. */
  more: number;
  /** How long the hand rests after it, 1 as usual. */
  rest: number;
  crit?: true;
  fire?: true;
  /** An explosion where the blade ends, a share of the weapon's damage. */
  burst?: number;
  /** Push from the hero, below zero toward him. */
  push?: number;
  /** The hero drops with the blow and strikes when he lands. */
  plunge?: true;
  /** A hit keeps the hero in the air. */
  float?: true;
  /** Metres a cut runs ahead by itself. */
  wave?: number;
}
export interface Moveset {
  chain: readonly [Move, Move, Move];
  /** Within a blink after a dash, and off the ground. */
  dash: Move;
  air: Move;
}

const M = (gesture: Gesture, dmg: number, reach: number, arc: number, more = 0, rest = 1, extra: Partial<Move> = {}): Move => ({ gesture, dmg, reach, arc, more, rest, ...extra });

export const MOVES: Partial<Record<WeaponId, Moveset>> = {
  // A saber: long, honest, and sets fire to whatever it ends on.
  match: {
    chain: [
      M("chain", 0.9, 1, 1),
      M("chain", 0.9, 1, 1),
      M("chain", 1.2, 1.1, 0.7, 0, 1.15, { fire: true, burst: 0.6, text: "рубит сверху и взрывается огнём" }),
    ],
    dash: M("thrust", 1.5, 1.7, 0.32, 3, 1.1, { fire: true, text: "длинный укол, прошивает и поджигает" }),
    air: M("over", 1.1, 1, 0.8, 0, 1.2, { plunge: true, fire: true, burst: 1, text: "падаешь с клинком, внизу вспышка" }),
  },
  // Two short blades: always close, always moving, one neck at a time.
  twins: {
    chain: [
      M("chain", 0.85, 1, 1),
      M("chain", 0.85, 1, 1),
      M("chain", 1.1, 1.05, 0.45, -2, 1.2, { crit: true, text: "лезвия сходятся на одном враге, всегда крит" }),
    ],
    dash: M("sweep", 1.7, 1.15, 9, 5, 1.1, { text: "вихрь, режет всех вокруг" }),
    air: M("chain", 0.8, 1.1, 1, 0, 0.8, { float: true, text: "быстрые порезы, попадание держит в воздухе" }),
  },
  // Weight: slow, wide, and nobody stays where he stood.
  hammer: {
    chain: [
      M("chain", 1, 1, 1, 0, 1, { push: 9 }),
      M("chain", 1, 1, 1, 0, 1, { push: 9 }),
      M("chain", 1.15, 1, 1, 0, 1, { push: 12, text: "толкает дальше первых двух" }),
    ],
    dash: M("rise", 0.7, 1.1, 1, 3, 0.7, { push: 24, text: "замах не нужен, отбрасывает всю толпу" }),
    air: M("over", 1, 1, 1, 0, 1.1, { plunge: true, burst: 0.9, text: "полный замах роняет тебя молотом вниз. Чем выше, тем шире удар" }),
  },
  // A harvest: it gathers them first.
  scythe: {
    chain: [
      M("chain", 0.9, 1, 1),
      M("chain", 0.9, 1, 1, 0, 1, { push: -9 }),
      M("sweep", 1.25, 1.05, 9, 6, 1.25, { text: "полный круг. Второй перед ним подтягивает врагов" }),
    ],
    dash: M("sweep", 1.1, 1, 1, 4, 1.15, { wave: 15, text: "серп света летит вперёд на 15 метров" }),
    air: M("sweep", 0.95, 1.1, 9, 4, 1, { float: true, text: "круг в полёте, попадание не даёт упасть" }),
  },
};

export type Moment = "chain" | "dash" | "air";
/** Which blow comes now. The dash is remembered for a blink, the air only once the feet have really left the ground. */
export function moveAt(set: Moveset, step: number, sinceDash: number, airborne: boolean): { move: Move; moment: Moment } {
  if (sinceDash < 0.6) return { move: set.dash, moment: "dash" };
  if (airborne) return { move: set.air, moment: "air" };
  return { move: set.chain[((step % 3) + 3) % 3], moment: "chain" };
}
/** The blade in three lines for its card. */
export function movesOf(id: WeaponId): string[] {
  const m = MOVES[id];
  return m ? [`Третий удар: ${m.chain[2].text}`, `После рывка: ${m.dash.text}`, `В воздухе: ${m.air.text}`] : [];
}

/** What sets the plain guns apart from each other. */
export const KNACK = {
  /** Hits in a row before a charged shot of the revolver, its strength and how many it passes through. */
  revolver: { row: 5, dmg: 2.5, pierce: 3 },
  /** Hits of the smg before a bee leaves the hive, and its damage in bullets. */
  smg: { row: 14, dmg: 3 },
  /** Shells a kill close by puts back into the shotgun. */
  shotgun: { near: 10, back: 2 },
  /** Coals a direct hit of the launcher throws around, and their share of the damage and of the size. */
  launcher: { coals: 3, dmg: 0.22, r: 0.55 },
} as const;
