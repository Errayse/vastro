import { makeRng } from "../core/util";
import { DEEP_FOES, ENEMIES, ENEMY_IDS, type EnemyId } from "./enemies";
import { PLACED, type Quest } from "./story";

/** The lie of the land: it decides how the level plays, not only how it looks. */
export const LANDS = ["hills", "mountains", "forest", "canyon", "archipelago", "ring", "cave"] as const;
/** The abyss is not for the list of levels: the game makes its floors itself. */
export type LandType = (typeof LANDS)[number] | "abyss";
export const SIZES = ["small", "medium", "large", "huge"] as const;
export const RELIEFS = ["low", "normal", "high"] as const;
export const AMOUNTS = ["few", "normal", "many"] as const;
export const RULES = ["tide", "geysers", "gaze"] as const;
export type Rule = (typeof RULES)[number];
export const MOODS = ["clear", "mist", "dusk", "night"] as const;
export type Mood = (typeof MOODS)[number];

/**
 * A level in words. The generator makes the ground, the route and the places from it, anew for every run.
 * How to add one: docs/levels.md. Check it with `npm run level <id>`.
 */
export interface Level {
  /** Latin letters, digits and dashes. */
  id: string;
  /** Which island of the run it can be: 0, 1 or 2. Colours, music, story and the boss come from the chapter. */
  chapter: 0 | 1 | 2;
  name: string;
  /** One or two sentences under the name on arrival. */
  lore: string;
  land: LandType;
  /** From about 300 metres across to 800. */
  size?: (typeof SIZES)[number];
  /** How high the hills, walls and peaks are. */
  relief?: (typeof RELIEFS)[number];
  /** Roads beyond those needed to reach every place: more of them make more ways around. */
  paths?: (typeof AMOUNTS)[number];
  trees?: (typeof AMOUNTS)[number];
  /** How many of the four chests stand on floating rocks, 0 to 3. */
  secrets?: number;
  mood?: Mood;
  /** Set only on the floors of the abyss, from 1 down. They have no beacons, no tram and no light. */
  depth?: number;
  rule: Rule;
  /** Who comes out of the dark, and how often against the others. */
  enemies: Partial<Record<EnemyId, number>>;
  /** Two side errands that are always there. A wide island adds others by itself. */
  events: readonly [Quest, Quest];
  /** A small dungeon under an island: no tram, no beacons and no master, only the way in and a treasure at the bottom. */
  delve?: boolean;
  /** A camp under the ground, where the dark does not come. */
  haven?: boolean;
}

/** The first level of each chapter is the island the story was written for. */
export const LEVELS: readonly Level[] = [
  // ---------------------------------------------------------------- chapter 0: the gardens of the ebb
  {
    id: "gardens", chapter: 0, name: "Сады Отлива", land: "hills", rule: "tide", secrets: 1,
    lore: "Когда звезда погасла, море ушло. Сады остались ждать прилива и научились светиться сами.",
    enemies: { shade: 5, moth: 2.2, crab: 1.7, jelly: 1.9 }, events: ["fireflies", "pearls"],
  },
  {
    id: "shoals", chapter: 0, name: "Россыпь", land: "archipelago", size: "large", rule: "tide", secrets: 2,
    lore: "Большой остров однажды выдохнул и распался. Куски до сих пор держатся за руки.",
    enemies: { shade: 4, moth: 3, jelly: 2.6, crab: 1 }, events: ["pearls", "valves"],
  },
  {
    id: "drowned-wood", chapter: 0, name: "Топкий лес", land: "forest", rule: "tide", mood: "mist", paths: "many", secrets: 1,
    lore: "Деревья здесь пьют море и помнят каждого, кто заблудился.",
    enemies: { shade: 5, moth: 1.4, crab: 1.6, jelly: 1.6, wick: 0.8 }, events: ["fireflies", "forge"],
  },
  {
    id: "lagoon", chapter: 0, name: "Пустая лагуна", land: "ring", size: "large", rule: "geysers", secrets: 2,
    lore: "Посреди лагуны не осталось воды. Не осталось и дна.",
    enemies: { shade: 4.4, moth: 2.6, crab: 1.6, jelly: 2 }, events: ["pearls", "anchors"],
  },
  {
    id: "tide-rifts", chapter: 0, name: "Приливные разломы", land: "canyon", rule: "tide", mood: "dusk", relief: "low", secrets: 1,
    lore: "Море прорезало здесь улицы и каждый день приходит проверить, все ли дома.",
    enemies: { shade: 4.6, crab: 2.4, jelly: 1.8, moth: 1.4 }, events: ["fireflies", "valves"],
  },
  {
    id: "sunken-vaults", chapter: 0, name: "Затонувшие своды", land: "cave", rule: "tide", secrets: 1,
    lore: "Море ушло не всё. Часть спряталась под садами и ждёт, пока о ней забудут.",
    enemies: { shade: 4.6, crab: 2.4, jelly: 2, moth: 1.4 }, events: ["pearls", "fireflies"],
  },
  // ---------------------------------------------------------------- chapter 1: the amber terraces
  {
    id: "terraces", chapter: 1, name: "Янтарные террасы", land: "hills", size: "large", rule: "geysers", secrets: 1,
    lore: "Здесь варили свет в медных котлах. Котлы остыли, а механизмы всё ещё видят сны о полудне.",
    enemies: { shade: 2.6, wick: 2.4, cog: 2.4, gunner: 1.5, brute: 1.3 }, events: ["valves", "forge"],
  },
  {
    id: "copper-canyon", chapter: 1, name: "Медные ущелья", land: "canyon", rule: "geysers", relief: "high", paths: "many", secrets: 2,
    lore: "Медь выбирали жила за жилой, пока от горы не остались одни коридоры.",
    enemies: { shade: 2.6, wick: 2.6, cog: 3, gunner: 1, brute: 1.4 }, events: ["valves", "duel"],
  },
  {
    id: "furnace-peak", chapter: 1, name: "Гора Полдень", land: "mountains", size: "large", rule: "geysers", secrets: 1,
    lore: "На вершине когда-то держали полдень. К нему ведут две дороги, и обе вверх.",
    enemies: { shade: 2.8, wick: 2, cog: 1.8, gunner: 2.2, brute: 1.2 }, events: ["forge", "pearls"],
  },
  {
    id: "rust-grove", chapter: 1, name: "Ржавая роща", land: "forest", rule: "geysers", mood: "dusk", secrets: 1,
    lore: "Садовник сажал шестерни вперемешку с клёнами. Принялось и то, и другое.",
    enemies: { shade: 2.8, wick: 3, cog: 1.8, brute: 1.4, mourner: 1 }, events: ["fireflies", "forge"],
  },
  {
    id: "broken-works", chapter: 1, name: "Разбитый цех", land: "archipelago", size: "huge", rule: "geysers", mood: "mist", secrets: 2,
    lore: "Котёл рванул в конце смены. Цех разлетелся, но работу никто не отменял.",
    enemies: { shade: 2.8, moth: 2, wick: 2, cog: 1.4, gunner: 2 }, events: ["valves", "pearls"],
  },
  {
    id: "boiler-deeps", chapter: 1, name: "Нижняя котельная", land: "cave", rule: "geysers", paths: "many", secrets: 1,
    lore: "Под террасами до сих пор топят. Кто и для кого, в журнале не записано.",
    enemies: { shade: 2.8, wick: 2.6, cog: 2.6, gunner: 1, brute: 1.4 }, events: ["valves", "forge"],
  },
  // ---------------------------------------------------------------- chapter 2: the porcelain waste
  {
    id: "porcelain", chapter: 2, name: "Фарфоровая пустошь", land: "hills", size: "huge", rule: "gaze", secrets: 1,
    lore: "Тут упал самый большой осколок. Всё живое побелело и застыло, глядя на небо.",
    enemies: { doll: 3.4, shade: 2, mourner: 2, moth: 1.2, weaver: 1.4, brute: 0.7 }, events: ["anchors", "duel"],
  },
  {
    id: "white-peak", chapter: 2, name: "Белый пик", land: "mountains", size: "huge", rule: "gaze", relief: "high", secrets: 1,
    lore: "Они лезли поближе к звезде, чтобы согреться. Так и остались на склоне.",
    enemies: { doll: 3, shade: 2.4, mourner: 2, weaver: 1.4, brute: 1 }, events: ["anchors", "forge"],
  },
  {
    id: "crater-crown", chapter: 2, name: "Венец", land: "ring", size: "large", rule: "geysers", mood: "night", secrets: 2,
    lore: "Осколок пробил остров насквозь. Середину он почему-то вернул.",
    enemies: { doll: 2.8, shade: 2.4, mourner: 1.8, moth: 1.8, weaver: 1.6 }, events: ["duel", "pearls"],
  },
  {
    id: "glass-wood", chapter: 2, name: "Стеклянный лес", land: "forest", size: "large", rule: "gaze", trees: "many", secrets: 1,
    lore: "Ветра здесь нет, а лес звенит. Кто-то ходит между стволами.",
    enemies: { doll: 4, shade: 2, mourner: 1.6, weaver: 1.8 }, events: ["anchors", "fireflies"],
  },
  {
    id: "cracked-plain", chapter: 2, name: "Треснувшее блюдце", land: "canyon", size: "large", rule: "gaze", mood: "dusk", secrets: 2,
    lore: "По фарфору пошли трещины. В самых глубоких можно спрятаться от неба.",
    enemies: { doll: 3.2, shade: 2, mourner: 2.2, brute: 1.2, weaver: 1 }, events: ["duel", "valves"],
  },
  {
    id: "shard-hollow", chapter: 2, name: "Нутро осколка", land: "cave", size: "large", rule: "geysers", secrets: 2,
    lore: "Осколок пробил землю и остался внутри. Здесь темно, потому что весь свет он держит при себе.",
    enemies: { doll: 3, shade: 2.6, mourner: 2, weaver: 1.4, brute: 1 }, events: ["bells", "duel"],
  },
];

/** The islands the story was written for, one per chapter. */
export const HOME: readonly Level[] = [0, 1, 2].map((c) => LEVELS.find((l) => l.chapter === c) as Level);

const DELVES = [
  { name: "Погреб прилива", lore: "Садовники прятали здесь то, что не хотели отдавать морю. Кто-то нашёл это раньше вас." },
  { name: "Заваленный забой", lore: "Смену завалило, а наряд на добычу никто не закрыл. Внизу всё ещё стучат." },
  { name: "Трещина", lore: "Осколок треснул, и внутрь натекла ночь. На дне что-то светится." },
] as const;

/** The dungeon under an island: its foes, in a cave of its chapter. */
export const delveUnder = (l: Level): Level => ({
  id: `delve-${l.chapter}`, chapter: l.chapter, ...DELVES[l.chapter], land: "cave", delve: true, haven: true, secrets: 0,
  rule: l.rule === "gaze" ? "geysers" : l.rule, enemies: l.enemies, events: l.events,
});

/** The levels of a run: one per chapter, and no kind of land comes twice. */
export function planRun(seed: number): readonly Level[] {
  const rng = makeRng(seed ^ 0x3c6ef372);
  const seen: LandType[] = [];
  return HOME.map((home, chapter) => {
    const pool = LEVELS.filter((l) => l.chapter === chapter && !seen.includes(l.land));
    const level = pool[Math.floor(rng() * pool.length)] ?? home;
    seen.push(level.land);
    return level;
  });
}

export const MAX_DEPTH = 9999;
const FIELDS = ["id", "chapter", "name", "lore", "land", "size", "relief", "paths", "trees", "secrets", "mood", "depth", "rule", "enemies", "events", "delve", "haven"];
/** Foes the errands bring themselves, and the target of the camp range. */
const GUESTS: readonly EnemyId[] = ["anchor", "duelist", "dummy", ...DEEP_FOES];
export const ROAMERS: readonly EnemyId[] = ENEMY_IDS.filter((id) => !ENEMIES[id].boss && !GUESTS.includes(id));

/** What is wrong with a description, in words that say how to mend it. Empty when it is fine. Descriptions also come from other players. */
export function levelProblems(v: unknown): string[] {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return ["Описание уровня должно быть объектом."];
  const l = v as Record<string, unknown>;
  const out: string[] = [];
  const say = (ok: boolean, text: string) => { if (!ok) out.push(text); };
  const text = (key: string, max: number) => say(typeof l[key] === "string" && l[key].length > 0 && l[key].length <= max, `${key}: нужна непустая строка не длиннее ${max} знаков.`);
  const word = (key: string, list: readonly string[], needed = false) =>
    say((!needed && l[key] === undefined) || (typeof l[key] === "string" && list.includes(l[key])), `${key}: выберите одно из: ${list.join(", ")}.`);
  for (const key of Object.keys(l)) say(FIELDS.includes(key), `${key.slice(0, 40)}: такого поля нет. Есть: ${FIELDS.join(", ")}.`);
  say(typeof l.id === "string" && /^[a-z0-9-]{1,40}$/.test(l.id), "id: только латинские строчные буквы, цифры и дефис, до 40 знаков.");
  say(l.chapter === 0 || l.chapter === 1 || l.chapter === 2, "chapter: 0, 1 или 2, то есть первый, второй или третий остров рейса.");
  text("name", 28);
  text("lore", 160);
  word("land", l.depth === undefined ? LANDS : ["abyss"], true);
  word("size", SIZES);
  word("relief", RELIEFS);
  word("paths", AMOUNTS);
  word("trees", AMOUNTS);
  word("mood", MOODS);
  word("rule", RULES, true);
  say(l.depth === undefined || (Number.isInteger(l.depth) && (l.depth as number) >= 1 && (l.depth as number) <= MAX_DEPTH ), "depth: целое число от 1. Ярусы бездны игра делает сама.");
  say(l.land !== "cave" || l.rule !== "gaze", "rule: gaze не работает в cave, под землёй нет неба. Выберите tide или geysers.");
  say(l.haven === undefined || (typeof l.haven === "boolean" && l.land === "cave"), "haven: true или false, и только для cave.");
  say(l.delve === undefined || (typeof l.delve === "boolean" && l.land === "cave"), "delve: true или false, и только для cave. В список уровней его ставить не нужно.");
  say(l.secrets === undefined || [0, 1, 2, 3].includes(l.secrets as number), "secrets: 0, 1, 2 или 3.");
  const foes = typeof l.enemies === "object" && l.enemies !== null && !Array.isArray(l.enemies) ? Object.entries(l.enemies) : [];
  for (const [id, w] of foes) {
    say((ROAMERS as readonly string[]).includes(id) || (l.depth !== undefined && id !== "heart" && (DEEP_FOES as readonly string[]).includes(id)), `enemies: ${id.slice(0, 40)} нельзя. Можно: ${ROAMERS.join(", ")}.`);
    say(typeof w === "number" && w > 0 && w <= 10, `enemies.${id.slice(0, 40)}: число больше 0 и не больше 10.`);
  }
  say(foes.length >= 3, "enemies: нужно хотя бы три вида врагов.");
  say(l.depth !== undefined || foes.some(([id]) => id === "shade" || id === "doll"), "enemies: добавьте shade или doll, без них в начале уровня некому выходить.");
  const ev = l.events;
  say(Array.isArray(ev) && ev.length === 2 && ev[0] !== ev[1] && ev.every((q) => (PLACED as readonly unknown[]).includes(q)), `events: два разных поручения из списка: ${PLACED.join(", ")}.`);
  return out;
}
