import type { ClassId } from "../game/data/classes";
import type { EnemyId } from "../game/data/enemies";
import type { Element, WeaponId } from "../game/data/weapons";

/**
 * Rules and balance of the lighthouse battle. Heroes are the ones from the co-op game, but every number here
 * is the mode's own: nothing bought or earned in co-op reaches a match.
 */
export type Team = 0 | 1;
/** 2 stands for the neutrals. */
export type Side = Team | 2;
export const TEAMS = [
  { name: "Рассвет", color: 0xffb14a, css: "#ffb14a" },
  { name: "Полночь", color: 0x9a86ff, css: "#a594ff" },
] as const;

export const MAX_TEAM = 5;
export const MAX_HEROES = MAX_TEAM * 2;
/** Players on the first and on the second team. */
export type Format = `${1 | 2 | 3 | 4 | 5}x${1 | 2 | 3 | 4 | 5}`;
export const isFormat = (v: unknown): v is Format => typeof v === "string" && /^[1-5]x[1-5]$/.test(v);
export const sizes = (f: Format): [number, number] => [Number(f[0]), Number(f[2])];
export const seatsOf = (f: Format) => sizes(f)[0] + sizes(f)[1];
/** What the search offers; own rooms take any sizes. */
export const QUICK: readonly Format[] = ["5x5", "3x3", "2x2", "1x1", "1x4"];

/** Seconds a found match waits for people before the computer takes the empty seats. */
export const SEARCH_FILL = 40;

export const TICK = 1 / 30;
export const SNAP_HZ = 15;

export type Core = Exclude<Element, "none" | "void" | "light">;
export const CORES: readonly Core[] = ["fire", "frost", "shock"];
export const CORE_INFO: Record<Core, { name: string; color: number; weapon: string; tower: string; barracks: string }> = {
  fire: { name: "Жар", color: 0xff8a3c, weapon: "Удары поджигают", tower: "Снаряды рвутся и поджигают", barracks: "Добавляет фитилеедов: взрываются о постройки" },
  frost: { name: "Иней", color: 0x8fe8ff, weapon: "Удары замедляют", tower: "Снаряды замедляют", barracks: "Добавляет плакальщика: слёзы летят издали и замедляют" },
  shock: { name: "Гроза", color: 0xc69bff, weapon: "Удары бьют соседа молнией", tower: "Молния скачет по трём целям", barracks: "Добавляет катуна: быстрый таран" },
};
export const MAX_CORES = 2;
/** How many times one element can be put into a weapon. */
export const MAX_INFUSE = 3;

export type SpellKind = "fire" | "frost" | "chain" | "swarm" | "well" | "dome";
export type SkillKind = "gunner" | "runner" | "stoker" | "stargazer";
export type AbilityKey = "q" | "e" | "v";
export const ABILITY_KEYS: readonly AbilityKey[] = ["q", "e", "v"];

export interface AbilityDef {
  name: string;
  desc: string;
  /** Picture in public/ui/art, or an icon name for class skills. */
  art: string;
  cd: readonly number[];
  /** Damage by rank; for the dome it is healing per second. */
  power: readonly number[];
  /** How far from the hero it can be aimed; 0 means around the hero. */
  reach: number;
  radius: number;
}
/** Numbers of an ability by rank: from the first to the last in even steps. */
const ranks = (n: number, a: number, b: number) => Array.from({ length: n }, (_, i) => Math.round((a + ((b - a) * i) / (n - 1)) * 10) / 10);
export const SPELL_DEFS: Record<SpellKind, AbilityDef> = {
  fire: { name: "Вспышка", desc: "Огненный шар взрывается в точке и поджигает", art: "fire", cd: ranks(6, 9, 6), power: ranks(6, 90, 330), reach: 22, radius: 4.6 },
  frost: { name: "Иней", desc: "Ледяная волна вокруг тебя замедляет врагов", art: "frost", cd: ranks(6, 12, 8), power: ranks(6, 70, 260), reach: 0, radius: 7 },
  chain: { name: "Гроза", desc: "Молния скачет по врагам у прицела", art: "chain", cd: ranks(6, 10, 6.5), power: ranks(6, 70, 250), reach: 16, radius: 7 },
  swarm: { name: "Светляки", desc: "Огоньки сами находят врагов у прицела", art: "swarm", cd: ranks(6, 10, 7), power: ranks(6, 20, 74), reach: 19, radius: 8 },
  well: { name: "Колодец", desc: "Стягивает врагов в точку и жжёт их", art: "well", cd: ranks(6, 16, 11), power: ranks(6, 34, 118), reach: 19, radius: 6 },
  dome: { name: "Купол рассвета", desc: "Лечит своих, урон снаружи вдвое слабее", art: "dome", cd: ranks(6, 20, 14), power: ranks(6, 26, 90), reach: 0, radius: 6 },
};
export const SKILL_DEFS: Record<SkillKind, AbilityDef> = {
  gunner: { name: "Огненный шквал", desc: "6 секунд бьёшь на 70% быстрее, удары поджигают", art: "gunner", cd: ranks(4, 44, 29), power: [0.7, 0.85, 1, 1.15], reach: 0, radius: 0 },
  runner: { name: "Сквозной разряд", desc: "Молнией пролетаешь сквозь врагов", art: "runner", cd: ranks(4, 19, 12), power: ranks(4, 150, 420), reach: 11, radius: 2 },
  stoker: { name: "Обвал", desc: "Прыжок и удар: урон, оглушение и щит за каждого задетого", art: "stoker", cd: ranks(4, 33, 21), power: ranks(4, 150, 440), reach: 11, radius: 5 },
  stargazer: { name: "Созвездие", desc: "Звёзды падают на врагов у прицела", art: "stargazer", cd: ranks(4, 38, 25), power: ranks(4, 170, 470), reach: 24, radius: 10 },
};

/** Blades of the mode: nobody carries a gun here. The numbers are made for fights between players. */
export type ArmId = Extract<WeaponId, "match" | "twins" | "hammer" | "scythe">;
export interface ArmDef {
  dmg: number;
  /** Seconds between swings. */
  gap: number;
  /** Damage of the three swings of a series. */
  combo: readonly [number, number, number];
  /** How far from the body of the target the hero can stand. */
  range: number;
  /** Half of the angle the blade covers. */
  arc: number;
  /** How many it can hit at once. */
  most: number;
  /** A held blow. */
  heavy: { time: number; mul: number; range: number; stun: number };
  desc: string;
  third: string;
  strong: string;
}
export const ARMS: Record<ArmId, ArmDef> = {
  match: { dmg: 44, gap: 0.44, combo: [1, 1.05, 1.5], range: 2.7, arc: 0.95, most: 4, heavy: { time: 0.55, mul: 2.2, range: 3.4, stun: 0 }, desc: "Ровный темп и широкий взмах", third: "Третий удар взрывается огнём", strong: "Сильный удар пробивает блок наполовину" },
  twins: { dmg: 25, gap: 0.25, combo: [1, 1, 1.7], range: 2.3, arc: 0.8, most: 3, heavy: { time: 0.4, mul: 2.9, range: 4.2, stun: 0 }, desc: "Очень быстрые, но короткие", third: "Первый удар после рывка вдвое сильнее", strong: "Сильный удар это длинный выпад" },
  hammer: { dmg: 84, gap: 0.8, combo: [1, 1.1, 1.5], range: 3, arc: 1.05, most: 5, heavy: { time: 0.85, mul: 2, range: 3.8, stun: 0.7 }, desc: "Медленный и тяжёлый", third: "Третий удар сбивает блок", strong: "Сильный удар оглушает" },
  scythe: { dmg: 42, gap: 0.56, combo: [1, 1, 1.45], range: 3.6, arc: 1.35, most: 6, heavy: { time: 0.65, mul: 1.9, range: 4.8, stun: 0 }, desc: "Достаёт дальше всех и косит вокруг", third: "Каждое попадание ускоряет умения", strong: "Сильный удар подтягивает врагов" },
};
/** Guns are sold late and dear, and hit softer than blades: they help to finish and to scare, not to win alone. */
export type GunId = Extract<WeaponId, "revolver" | "shotgun" | "bow" | "rail">;
export interface GunDef {
  kind: "ray" | "bolt";
  auto: boolean;
  dmg: number;
  /** Seconds between shots. */
  gap: number;
  mag: number;
  reload: number;
  spread: number;
  pellets: number;
  range: number;
  /** Full damage up to here, 40% at `range`. */
  near: number;
  pierce: number;
  charge: number;
  /** Speed of a bolt, m/s. */
  speed: number;
  /** Multiplier for the head. */
  head: number;
}
export const GUNS: Record<GunId, GunDef> = {
  revolver: { kind: "ray", auto: false, dmg: 26, gap: 0.42, mag: 6, reload: 1.7, spread: 0.004, pellets: 1, range: 36, near: 18, pierce: 0, charge: 0, speed: 0, head: 1.5 },
  shotgun: { kind: "ray", auto: true, dmg: 6.5, gap: 0.9, mag: 4, reload: 2, spread: 0.07, pellets: 11, range: 20, near: 7, pierce: 0, charge: 0, speed: 0, head: 1.2 },
  bow: { kind: "bolt", auto: true, dmg: 66, gap: 0.35, mag: 5, reload: 1.8, spread: 0, pellets: 1, range: 46, near: 30, pierce: 1, charge: 0.7, speed: 75, head: 1.5 },
  rail: { kind: "ray", auto: true, dmg: 92, gap: 0.6, mag: 3, reload: 2.4, spread: 0, pellets: 1, range: 50, near: 40, pierce: 3, charge: 0.9, speed: 0, head: 1.4 },
};
export const falloff = (a: GunDef, dist: number) => (dist <= a.near ? 1 : Math.max(0.4, 1 - (0.6 * (dist - a.near)) / Math.max(1, a.range - a.near)));
/** Buildings shrug off bullets, so a tower cannot be taken down from safety. */
export const GUN_SIEGE = 0.15;
/** Seconds into the match when guns come on sale. */
export const GUN_TIME = 8 * 60;
/** Seconds after the last swing while the series goes on. */
export const COMBO_TIME = 1.1;
/** A raised blade holds back most of a blow from the front; each one tires the arm. */
export const GUARD = { full: 100, back: 16, wait: 1.1, cut: 0.8, tire: 0.22, slow: 0.55, arc: 1.15, broken: 1.1 } as const;
/** A guard raised right before the blow turns it against the attacker. */
export const PARRY = { window: 0.3, again: 0.8, stun: 1.1, unit: 1.6 } as const;
/** After a stun a hero cannot be stunned again for a while. */
export const STEADY = 1.6;

export interface HeroDef {
  hp: number;
  hpUp: number;
  regen: number;
  speed: number;
  jumps: number;
  arm: ArmId;
  passive: string;
  q: SpellKind;
  e: SpellKind;
}
export const HEROES: Record<ClassId, HeroDef> = {
  gunner: { hp: 640, hpUp: 58, regen: 2.6, speed: 0.95, jumps: 2, arm: "match", passive: "Попадания разогревают клинок: до +30% к темпу ударов", q: "fire", e: "chain" },
  runner: { hp: 580, hpUp: 53, regen: 2.8, speed: 1.06, jumps: 3, arm: "twins", passive: "Первый удар после рывка вдвое сильнее", q: "chain", e: "frost" },
  stoker: { hp: 820, hpUp: 78, regen: 3.8, speed: 0.9, jumps: 2, arm: "hammer", passive: "Рывок бьёт и оглушает врагов на пути", q: "fire", e: "dome" },
  stargazer: { hp: 570, hpUp: 51, regen: 2.4, speed: 0.95, jumps: 2, arm: "scythe", passive: "После умения три удара бьют на 40% сильнее", q: "well", e: "swarm" },
};
/** Weapon damage grows by this share with each level. */
export const LEVEL_DMG = 0.05;
export const HERO_R = 0.5;
export const HERO_H = 1.85;
export const DASH_CD = 2.4;
export const RECALL_TIME = 4.5;

export const MAX_LEVEL = 25;
export const RANKS = { q: 6, e: 6, v: 4, w: 9 } as const;
export type RankKey = keyof typeof RANKS;
export const RANK_KEYS: readonly RankKey[] = ["q", "e", "v", "w"];
/** The class ability opens and grows at these levels. */
export const SKILL_LEVELS = [4, 9, 14, 19] as const;
export const WEAPON_RANK = 0.1;
export const xpFor = (level: number) => 70 + level * 44;

export type BuildingId = "beacon" | "tower" | "barracks" | "forge";
/** The order is the wire format. */
export const BUILDING_IDS: readonly BuildingId[] = ["beacon", "tower", "barracks", "forge"];
export interface BuildingDef {
  name: string;
  desc: string;
  /** Cells on a side. */
  size: number;
  hp: readonly number[];
  /** Brass for each level. */
  cost: readonly number[];
  dmg: readonly number[];
  range: readonly number[];
  rate: number;
  time: number;
  up: string;
}
export const BUILDINGS: Record<BuildingId, BuildingDef> = {
  beacon: { name: "Главный маяк", desc: "Погаснет он, и команда проиграла", size: 4, hp: [5200], cost: [], dmg: [80], range: [21], rate: 0.9, time: 0, up: "" },
  tower: { name: "Башня", desc: "Стреляет по врагам и держит территорию", size: 2, hp: [750, 1150, 1700], cost: [60, 70, 110], dmg: [44, 66, 96], range: [18, 19.5, 21], rate: 1, time: 5, up: "Больше урон, дальность и прочность" },
  barracks: { name: "Барак", desc: "Сам отправляет бойцов по ближней дороге", size: 3, hp: [950, 1400, 2000], cost: [90, 90, 140], dmg: [0, 0, 0], range: [0, 0, 0], rate: 0, time: 7, up: "Больше бойцов в волне, на третьем уровне панцирник" },
  forge: { name: "Горн", desc: "Даёт латунь, лечит рядом и открывает лавку", size: 2, hp: [650, 950, 1300], cost: [70, 60, 90], dmg: [14, 22, 32], range: [8, 8, 8], rate: 0, time: 5, up: "Больше латуни и лечения" },
};
export const BUILDABLE = ["tower", "barracks", "forge"] as const satisfies readonly BuildingId[];
/** How far from the hero a building can be placed. */
export const BUILD_REACH = 13;
export const SECTOR_CAP = 5;
export const FORGE_CAP = 3;

export const BRASS = { start: 130, base: 0.55, lamp: 0.22, forge: [0.2, 0.32, 0.46], wreck: 0.4 } as const;
export const SPARKS = { start: 120, second: 1.1, hero: 110, heroLevel: 7, assist: 50, building: 60, buildingAll: 25, near: 0.45, nearR: 15 } as const;

export interface UnitDef {
  hp: number;
  dmg: number;
  rate: number;
  range: number;
  speed: number;
  /** Damage multiplier against buildings. */
  siege: number;
  sparks: number;
  xp: number;
  r: number;
  shot: number;
}
/** Soldiers and neutrals; both use the co-op game's models. */
export const UNITS: Partial<Record<EnemyId, UnitDef>> = {
  doll: { hp: 230, dmg: 17, rate: 1.1, range: 1.7, speed: 4.7, siege: 1, sparks: 9, xp: 20, r: 0.55, shot: 0 },
    crab: { hp: 720, dmg: 38, rate: 1.5, range: 2.2, speed: 4, siege: 2.6, sparks: 25, xp: 55, r: 1, shot: 0 },
  wick: { hp: 130, dmg: 95, rate: 0.5, range: 1.8, speed: 6.2, siege: 2.2, sparks: 7, xp: 14, r: 0.55, shot: 0 },
  mourner: { hp: 270, dmg: 24, rate: 1.6, range: 13, speed: 4.4, siege: 0.8, sparks: 14, xp: 30, r: 0.65, shot: 20 },
  cog: { hp: 430, dmg: 32, rate: 1.1, range: 2, speed: 6.4, siege: 1.6, sparks: 17, xp: 34, r: 0.85, shot: 0 },
  shade: { hp: 170, dmg: 13, rate: 1, range: 1.7, speed: 6.5, siege: 1, sparks: 8, xp: 20, r: 0.55, shot: 0 },
  jelly: { hp: 175, dmg: 21, rate: 1.5, range: 11, speed: 4.6, siege: 0.9, sparks: 11, xp: 24, r: 0.7, shot: 16 },
  moth: { hp: 120, dmg: 16, rate: 1, range: 1.8, speed: 7.5, siege: 0.6, sparks: 4, xp: 8, r: 0.6, shot: 0 },
  mothqueen: { hp: 5200, dmg: 80, rate: 2.4, range: 4.5, speed: 6.4, siege: 1, sparks: 220, xp: 380, r: 2.2, shot: 0 },
  eclipse: { hp: 9800, dmg: 130, rate: 2.6, range: 7, speed: 3.6, siege: 1, sparks: 380, xp: 700, r: 3, shot: 0 },
  ringer: { hp: 5600, dmg: 110, rate: 2.2, range: 5, speed: 4.2, siege: 2.4, sparks: 200, xp: 320, r: 2, shot: 0 },
};
/** Each minute adds this share of health and damage to every new soldier and neutral. */
export const GROWTH = 0.055;
export const WAVE_EVERY = 26;
export const FIRST_WAVE = 12;
export const SOLDIER_CAP = 42;
export const LANE_WAVE: readonly EnemyId[] = ["doll", "doll", "jelly"];
export const BARRACKS_WAVE: readonly (readonly EnemyId[])[] = [
  ["doll", "doll"],
  ["doll", "doll", "jelly"],
  ["doll", "doll", "jelly", "crab"],
];
export const CORE_WAVE: Record<Core, readonly EnemyId[]> = { fire: ["wick", "wick"], frost: ["mourner"], shock: ["cog"] };

/** Neutral camps: who lives there and what the team gets for clearing one. */
export type CampId = "pack" | "shell" | "wicks" | "cluster" | "cogs" | BossId;
export type BossId = "bell" | "queen" | "eclipse";
export const BOSSES: readonly BossId[] = ["bell", "queen", "eclipse"];
export const isBoss = (c: CampId): c is BossId => (BOSSES as readonly CampId[]).includes(c);
export const CAMPS: Record<CampId, { name: string; list: readonly EnemyId[]; brass: number; core: Core | null; first: number; again: number }> = {
  pack: { name: "Стая шорохов", list: ["shade", "shade", "shade"], brass: 16, core: null, first: 8, again: 45 },
  shell: { name: "Панцирники", list: ["crab", "shade", "shade"], brass: 34, core: null, first: 20, again: 70 },
  wicks: { name: "Фитилееды", list: ["wick", "wick", "mourner", "wick"], brass: 8, core: "fire", first: 60, again: 100 },
  cluster: { name: "Гроздья", list: ["jelly", "jelly", "jelly", "jelly"], brass: 8, core: "frost", first: 60, again: 100 },
  cogs: { name: "Катуны", list: ["cog", "cog"], brass: 8, core: "shock", first: 60, again: 100 },
  bell: { name: "Звонарь", list: ["ringer"], brass: 80, core: null, first: 300, again: 300 },
  queen: { name: "Мотылиная королева", list: ["mothqueen"], brass: 60, core: null, first: 300, again: 300 },
  eclipse: { name: "Затмение", list: ["eclipse"], brass: 120, core: null, first: 720, again: 330 },
};
export const BOSS_INFO: Record<BossId, { sub: string; prize: string; ours: string; theirs: string }> = {
  bell: { sub: "Бьёт колоколом по земле: уходи из круга", prize: "Звонарь идёт ломать базу врага", ours: "Звонарь идёт с нами", theirs: "Звонарь идёт на нас" },
  queen: { sub: "Сыплет пыльцой и зовёт моль", prize: "Крылья: две минуты бег быстрее и лишний прыжок", ours: "Крылья королевы наши", theirs: "У врагов крылья королевы" },
  eclipse: { sub: "Пришло в центр. Кто его победит, погасит башни врага", prize: "Башни врага молчат минуту", ours: "Башни врага погасли", theirs: "Наши башни погасли" },
};
/** What the bosses do; each blow is shown on the ground before it falls. */
export const BOSS_ACT = { slam: 0.95, rain: 1.15, brood: 3, rage: 0.5 } as const;
export const WINGS = { time: 120, speed: 0.18 } as const;
export const DARK_TIME = 60;

/** Neutrals run home when lured further than this. */
export const LEASH = 17;

export const LAMP_R = 7;
/** Seconds for one hero to put out or to light a lamp. */
export const CAPTURE_TIME = 7;
/** Enemies this close to an ally are drawn on everybody's map. */
export const SIGHT = 26;
/** After this both main lighthouses burn out, faster for the team that holds less land. */
export const LAST_HOUR = 17 * 60;

export const respawnTime = (level: number, time: number) => Math.min(32, 5 + level * 1.1 + time / 90);
/** Help for a team that is short of players: 1 when the enemies are twice as many, 3 when there are four on one. */
export const HANDICAP = { hp: 0.15, dmg: 0.1, sparks: 0.24, xp: 0.12, respawn: 0.2, army: 0.29, capture: 0.6 } as const;
