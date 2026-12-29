import { makeRng } from "../core/util";
import type { EnemyId } from "./enemies";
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
  { id: "gun", name: "Искромёт", art: "storm", max: 4, desc: "Бьёт током врагов в круге света", value: (n) => `${n * 45} урона` },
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
export const DRILL = 26;
export const CALM = 45;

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
  calm: { name: "Тихий ход", risk: "Просто темно", gain: "Никакой надбавки" },
  hungry: { name: "Сырой воздух", risk: "Огонь тратится на 40% быстрее", gain: "+4 латуни для Крохи", burn: 1.4, brass: 4 },
  crowd: { name: "Людно", risk: "Врагов в полтора раза больше", gain: "+60% света глубины", crowd: 1.5, pay: 1.6 },
  cruel: { name: "Злая глубина", risk: "Враги бьют на 40% сильнее", gain: "Вдвое больше света глубины", harm: 1.4, pay: 2 },
  blind: { name: "Слепой ход", risk: "Кроха светит на 30% ближе", gain: "Благословение в конце", light: 0.7, gift: "blessed" },
  proud: { name: "Старшие", risk: "Много врагов с особой силой", gain: "Ещё одна скверна на выбор", elite: 0.3, gift: "corrupt" },
  fall: { name: "Провал", risk: "Сразу на два яруса глубже", gain: "Свет за оба яруса", skip: 2 },
};

/** Every fifth floor has a master instead of the drilling. */
export const isLair = (depth: number) => depth % 5 === 0;
/** Which gift the crew chooses when a floor is passed. */
export const giftAt = (depth: number) => (isLair(depth) ? "divine" : depth % 3 === 0 ? "blessed" : "corrupt") as "divine" | "blessed" | "corrupt";
/** Light of the depth for a passed floor and for those it skipped. It turns into points of the great tree. */
export function lightFor(depth: number, way: Way) {
  let sum = 0;
  for (let i = 0; i < (WAYS[way].skip ?? 1); i++) sum += Math.max(1, depth - i) * 10;
  return Math.round(sum * (WAYS[way].pay ?? 1));
}
export const DEEP_CAP = 20;
/** Points of the tree for all the light ever carried out. */
export const deepPoints = (light: number) => Math.min(DEEP_CAP, Math.floor(Math.sqrt(Math.max(0, light) / 15)));
export const lightForPoint = (n: number) => 15 * n * n;

/** How much stronger foes grow with the depth: they never stop. */
export const deepHp = (depth: number) => (1 + 0.2 * depth) * 1.07 ** Math.max(0, depth - 5);
export const deepHarm = (depth: number) => (1 + 0.09 * depth) * 1.03 ** Math.max(0, depth - 8);

/** Darkness burns more with every second in it: share of health a second by the seconds spent. */
export const DARK_MAX = 20;
export const darkBurn = (stacks: number, depth: number) => (stacks < 1.5 ? 0 : 0.0075 * stacks * (1 + 0.02 * depth));

const POOLS: readonly Partial<Record<EnemyId, number>>[] = [
  { shade: 5, crab: 1.8, jelly: 1.6, moth: 1.6, wick: 1.4 },
  { shade: 3.4, wick: 2.6, cog: 2.6, gunner: 1.2, brute: 1.3, mourner: 1 },
  { doll: 3.4, shade: 3, mourner: 1.8, weaver: 1.4, brute: 1.2, wick: 1.4 },
];
const LORE = [
  "Здесь никогда не было полудня. Держитесь круга света.",
  "Кто-то дышит в темноте в такт вашим шагам.",
  "Камень тёплый. Лучше не думать отчего.",
  "Стены помнят тех, кто шёл без фонаря.",
  "Свет Крохи виден издалека. Не только вам.",
] as const;

/** A floor of the abyss: always new, always dark. */
export function abyssLevel(seed: number, depth: number, way: Way): Level {
  const rng = makeRng(seed ^ Math.imul(depth, 0x2545f491));
  const chapter = Math.floor(rng() * 3) as 0 | 1 | 2;
  const { name, risk } = WAYS[way];
  return {
    id: `abyss-${depth}`, chapter, name: `Бездна. Ярус ${depth}`, lore: way === "calm" ? LORE[Math.floor(rng() * LORE.length)] : `${name}. ${risk}.`,
    land: "cave", size: "small", paths: "few", secrets: 0, rule: "geysers", depth, enemies: POOLS[chapter], events: ["valves", "forge"],
  };
}
/** Two different ways; the second one always asks for something. */
export function rollWays(rng: () => number): [Way, Way] {
  const list = WAY_IDS.filter((w) => w !== "calm");
  const a = list.splice(Math.floor(rng() * list.length), 1)[0];
  return [rng() < 0.45 ? "calm" : list[Math.floor(rng() * list.length)], a];
}
