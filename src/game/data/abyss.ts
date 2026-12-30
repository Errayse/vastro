import { makeRng } from "../core/util";
import { BELT, beltAt, beltOf, TRIALS, type Trial } from "./belts";
import type { Level } from "./levels";

/** The little robot that leads the crew down. Its light is all they have. */
export const BOT_NAME = "Кроха";

export const BOT_IDS = ["wick", "tank", "lean", "shell", "legs", "gun", "heart"] as const;
export type BotPart = (typeof BOT_IDS)[number];
export interface BotDef {
  id: BotPart;
  name: string;
  art: string;
  max: number;
  desc: string;
  value: (level: number) => string;
}
export const BOT_PARTS: readonly BotDef[] = [
  { id: "wick", name: "Ширина света", art: "wick", max: 4, desc: "Круг света шире", value: (n) => `+${n * 16}%` },
  { id: "tank", name: "Бак", art: "drum", max: 4, desc: "Больше огня про запас", value: (n) => `+${n * 30}` },
  { id: "lean", name: "Экономная горелка", art: "oil", max: 4, desc: "Огонь тратится медленнее", value: (n) => `−${n * 11}%` },
  { id: "shell", name: "Латунный панцирь", art: "shell", max: 3, desc: "Враги рядом выпивают меньше огня", value: (n) => `−${n * 25}%` },
  { id: "legs", name: "Крепкие лапы", art: "step", max: 3, desc: "Идёт быстрее, враги слабее его держат", value: (n) => `+${n * 16}%` },
  { id: "gun", name: "Разрядник", art: "storm", max: 4, desc: "Бьёт током врагов в круге света", value: (n) => `${n * 45} урона` },
  { id: "heart", name: "Тёплое сердце", art: "ember", max: 3, desc: "Лечит всех, кто стоит в свете", value: (n) => `${(n * 0.8).toFixed(1).replace(".", ",")}% в секунду` },
];
export type BotBuild = Record<BotPart, number>;
export const plainBot = (): BotBuild => ({ wick: 0, tank: 0, lean: 0, shell: 0, legs: 0, gun: 0, heart: 0 });
/** Brass for the next level of a part. */
export const partCost = (level: number) => 2 + level * 2;

export const FUEL = 100;
/** Fuel in one coal, and how many a hero can carry. */
export const COAL = 24;
export const CARRY = 5;
export const FLARES = 5;
export const FLARE = { r: 10, time: 15 };
/** Seconds of drilling through the floor, and the calm after it. */
export const DRILL = 22;
export const CALM = 40;

export const tankOf = (b: BotBuild) => FUEL + 30 * b.tank;
export const burnOf = (b: BotBuild, depth: number, way: Way) => (0.85 + 0.03 * Math.min(depth, 30)) * (1 - 0.11 * b.lean) * (WAYS[way].burn ?? 1);
/** Radius of the light: it shrinks with the fuel, and an empty robot barely glows. */
export const lightOf = (b: BotBuild, fuel: number, way: Way) =>
  fuel <= 0 ? 3.5 : 15 * (1 + 0.16 * b.wick) * (0.5 + 0.5 * Math.min(1, fuel / (tankOf(b) * 0.7))) * (WAYS[way].light ?? 1);

export const WAY_IDS = ["calm", "hungry", "crowd", "cruel", "blind", "proud", "fall"] as const;
export type Way = (typeof WAY_IDS)[number];
export interface WayDef {
  name: string;
  /** What waits there, and what it pays. */
  risk: string;
  gain: string;
  burn?: number;
  light?: number;
  crowd?: number;
  harm?: number;
  elite?: number;
  /** Multiplier of the light carried out of the floor. */
  pay?: number;
  brass?: number;
  gift?: "corrupt" | "blessed";
  /** Floors passed at once. */
  skip?: number;
}
/** Every floor ends with two ways down. */
export const WAYS: Record<Way, WayDef> = {
  calm: { name: "Тихий ход", risk: "Темно, как везде", gain: "Никакой надбавки" },
  hungry: { name: "Сырой воздух", risk: "Огонь тратится на 40% быстрее", gain: "+4 латуни для Крохи", burn: 1.4, brass: 4 },
  crowd: { name: "Людно", risk: "Врагов в полтора раза больше", gain: "+60% света глубины", crowd: 1.5, pay: 1.6 },
  cruel: { name: "Злая глубина", risk: "Враги бьют на 40% сильнее", gain: "Вдвое больше света глубины", harm: 1.4, pay: 2 },
  blind: { name: "Тусклый ход", risk: "Кроха светит на 30% ближе", gain: "Благословение в конце", light: 0.7, gift: "blessed" },
  proud: { name: "Старшие", risk: "Много врагов с особой силой", gain: "Ещё одна скверна на выбор", elite: 0.3, gift: "corrupt" },
  fall: { name: "Провал", risk: "Сразу на два яруса глубже", gain: "Свет за оба яруса", skip: 2 },
};

/** Every fifth floor has a master instead of the drilling. */
export const isLair = (depth: number) => depth % 5 === 0;
/** What the crew chooses from when a floor is passed. It turns with the floors, so that every one brings something else. */
export type Reward = "divine" | "blessed" | "corrupt" | "deep" | "arms";
export function giftAt(depth: number): Reward {
  if (isLair(depth)) return "divine";
  // One whole turn takes two belts.
  return (["deep", "arms", "corrupt", "deep", "divine", "corrupt", "deep", "blessed", "arms"] as const)[(depth - 1) % 10] ?? "deep";
}
/** Foul gifts on a hero make the dark burn hotter, and its light pay better. */
export const FOUL_BURN = 0.14;
export const FOUL_PAY = 0.2;
/** Light of the depth for a passed floor and for those it skipped. It turns into points of the great tree. */
export function lightFor(depth: number, way: Way, foul = 0) {
  let sum = 0;
  for (let i = 0; i < (WAYS[way].skip ?? 1); i++) sum += Math.max(1, depth - i) * 10;
  return Math.round(sum * (WAYS[way].pay ?? 1) * (1 + FOUL_PAY * foul));
}
export const DEEP_CAP = 20;
/** Points of the tree for all the light ever carried out. */
export const deepPoints = (light: number) => Math.min(DEEP_CAP, Math.floor(Math.sqrt(Math.max(0, light) / 15)));
export const lightForPoint = (n: number) => 15 * n * n;

/** How much stronger foes grow with the depth: they never stop. */
export const deepHp = (depth: number) => (1 + 0.22 * depth) * 1.075 ** Math.max(0, depth - 5);
export const deepHarm = (depth: number) => (1.15 + 0.1 * depth) * 1.035 ** Math.max(0, depth - 8);

/** Darkness burns more with every second in it: share of health a second by the seconds spent. */
export const DARK_MAX = 20;
export const darkBurn = (stacks: number, depth: number, foul = 0) => (stacks < 1.5 ? 0 : 0.0085 * stacks * (1 + 0.02 * depth) * (1 + FOUL_BURN * foul));

/** A foe this weak reels, and can be finished by hand from this near. */
export const REEL = 0.2;
export const FINISH_R = 7;
/** Share of health under which a hero is on the edge, and what it gives. */
export const EDGE = 0.35;
export const EDGE_DMG = 0.35;

/** The trial of a floor. The first three belts have an order of their own, below them it is drawn anew. */
export function trialOf(seed: number, depth: number): Trial {
  const at = (depth - 1) % BELT;
  const belt = Math.floor((depth - 1) / BELT);
  const known: readonly (readonly Trial[])[] = [["siege", "hearts", "chase", "hunt"], ["mute", "chase", "hearts", "hunt"], ["hunt", "siege", "mute", "chase"]];
  if (belt < known.length) return known[belt][at] ?? "siege";
  const rng = makeRng(seed ^ Math.imul(belt + 7, 0x9e3779b1));
  const left = [...TRIALS];
  const list = Array.from({ length: BELT }, () => left.splice(Math.floor(rng() * left.length), 1)[0]);
  return list[at];
}

/** A floor of the abyss: always new, always dark. */
export function abyssLevel(seed: number, depth: number, way: Way): Level {
  const belt = beltOf(depth);
  const at = beltAt(depth);
  const { name, risk } = WAYS[way];
  const line = belt.lines[(depth - 1 + (seed & 3)) % belt.lines.length];
  return {
    id: `abyss-${depth}`, chapter: (at % 3) as 0 | 1 | 2, name: `${belt.name}. Ярус ${depth}`, lore: way === "calm" ? line : `${name}. ${risk}.`,
    land: "cave", size: "small", paths: "few", secrets: 0, rule: "geysers", depth, enemies: belt.foes, events: ["valves", "forge"],
  };
}
/** Two different ways; the second one always asks for something. */
export function rollWays(rng: () => number): [Way, Way] {
  const list = WAY_IDS.filter((w) => w !== "calm");
  const a = list.splice(Math.floor(rng() * list.length), 1)[0];
  return [rng() < 0.45 ? "calm" : list[Math.floor(rng() * list.length)], a];
}
