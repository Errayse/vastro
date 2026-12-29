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
  fire: { name: "Жар", color: 0xff8a3c, weapon: "Выстрелы поджигают", tower: "Снаряды рвутся и поджигают", barracks: "Добавляет фитилеедов: взрываются о постройки" },
  frost: { name: "Иней", color: 0x8fe8ff, weapon: "Выстрелы замедляют", tower: "Снаряды замедляют", barracks: "Добавляет плакальщика: бьёт издали и замедляет" },
  shock: { name: "Гроза", color: 0xc69bff, weapon: "Выстрелы бьют соседа молнией", tower: "Молния скачет по трём целям", barracks: "Добавляет катуна: быстрый таран" },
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
export const SPELL_DEFS: Record<SpellKind, AbilityDef> = {
  fire: { name: "Вспышка", desc: "Огненный шар взрывается в точке и поджигает", art: "fire", cd: [8, 7.4, 6.8, 6], power: [95, 140, 190, 245], reach: 38, radius: 4.6 },
  frost: { name: "Иней", desc: "Ледяная волна вокруг тебя замедляет врагов", art: "frost", cd: [12, 11, 10, 9], power: [60, 95, 130, 170], reach: 0, radius: 7.5 },
  chain: { name: "Гроза", desc: "Молния скачет по врагам у курсора", art: "chain", cd: [9, 8.4, 7.8, 7], power: [75, 110, 145, 185], reach: 30, radius: 8 },
  swarm: { name: "Светляки", desc: "Огоньки сами находят врагов у курсора", art: "swarm", cd: [10, 9.3, 8.6, 7.8], power: [22, 32, 42, 54], reach: 34, radius: 9 },
  well: { name: "Колодец", desc: "Стягивает врагов в точку и жжёт их", art: "well", cd: [16, 15, 14, 12.5], power: [34, 50, 68, 88], reach: 28, radius: 6.5 },
  dome: { name: "Купол рассвета", desc: "Лечит своих, урон снаружи вдвое слабее", art: "dome", cd: [20, 19, 18, 16], power: [26, 38, 50, 64], reach: 0, radius: 6.5 },
};
export const SKILL_DEFS: Record<SkillKind, AbilityDef> = {
  gunner: { name: "Огненный шквал", desc: "6 секунд стреляешь на 70% быстрее, пули поджигают", art: "gunner", cd: [42, 36, 30], power: [0.7, 0.9, 1.1], reach: 0, radius: 0 },
  runner: { name: "Сквозной разряд", desc: "Молнией пролетаешь сквозь врагов", art: "runner", cd: [18, 15, 12], power: [150, 220, 300], reach: 11, radius: 2 },
  stoker: { name: "Обвал", desc: "Прыжок и удар: урон, оглушение и щит за каждого задетого", art: "stoker", cd: [32, 27, 22], power: [150, 230, 320], reach: 11, radius: 5 },
  stargazer: { name: "Созвездие", desc: "Звёзды падают на врагов у курсора", art: "stargazer", cd: [36, 31, 26], power: [170, 250, 340], reach: 40, radius: 11 },
};

/** Guns of the mode: the same weapons, with numbers made for fights between players. */
export type ArmId = Extract<WeaponId, "revolver" | "smg" | "needle" | "disc" | "shotgun" | "flame" | "bow" | "rail">;
export interface ArmDef {
  kind: "ray" | "bolt" | "cone";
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
export const ARMS: Record<ArmId, ArmDef> = {
  revolver: { kind: "ray", auto: false, dmg: 41, gap: 0.34, mag: 8, reload: 1.25, spread: 0.003, pellets: 1, range: 48, near: 24, pierce: 0, charge: 0, speed: 0, head: 1.6 },
  smg: { kind: "ray", auto: true, dmg: 10.5, gap: 0.08, mag: 40, reload: 1.6, spread: 0.02, pellets: 1, range: 40, near: 16, pierce: 0, charge: 0, speed: 0, head: 1.4 },
  needle: { kind: "bolt", auto: true, dmg: 11.5, gap: 0.105, mag: 38, reload: 1.5, spread: 0.02, pellets: 1, range: 36, near: 22, pierce: 0, charge: 0, speed: 48, head: 1.4 },
  disc: { kind: "bolt", auto: true, dmg: 52, gap: 0.44, mag: 7, reload: 1.5, spread: 0.003, pellets: 1, range: 42, near: 30, pierce: 3, charge: 0, speed: 50, head: 1.3 },
  shotgun: { kind: "ray", auto: true, dmg: 9.5, gap: 0.7, mag: 6, reload: 1.7, spread: 0.065, pellets: 11, range: 26, near: 9, pierce: 0, charge: 0, speed: 0, head: 1.2 },
  flame: { kind: "cone", auto: true, dmg: 10.5, gap: 0.1, mag: 70, reload: 1.9, spread: 0.3, pellets: 1, range: 10, near: 7, pierce: 9, charge: 0, speed: 0, head: 1 },
  bow: { kind: "bolt", auto: true, dmg: 98, gap: 0.3, mag: 9, reload: 1.35, spread: 0, pellets: 1, range: 60, near: 45, pierce: 1, charge: 0.55, speed: 85, head: 1.5 },
  rail: { kind: "ray", auto: true, dmg: 125, gap: 0.45, mag: 4, reload: 1.8, spread: 0, pellets: 1, range: 60, near: 60, pierce: 4, charge: 0.6, speed: 0, head: 1.4 },
};
export const falloff = (a: ArmDef, dist: number) => (dist <= a.near ? 1 : Math.max(0.4, 1 - (0.6 * (dist - a.near)) / Math.max(1, a.range - a.near)));
/** Buildings shrug off shots from further than this, so a tower cannot be taken down from safety. */
export const ARMOR_REACH = 22;
export const ARMOR_FAR = 0.12;

export interface HeroDef {
  hp: number;
  hpUp: number;
  regen: number;
  speed: number;
  jumps: number;
  arms: readonly [ArmId, ArmId];
  passive: string;
  q: SpellKind;
  e: SpellKind;
}
export const HEROES: Record<ClassId, HeroDef> = {
  gunner: { hp: 600, hpUp: 62, regen: 2.6, speed: 0.95, jumps: 2, arms: ["revolver", "smg"], passive: "Попадания разогревают ствол: до +30% к темпу", q: "fire", e: "chain" },
  runner: { hp: 530, hpUp: 56, regen: 2.8, speed: 1.06, jumps: 3, arms: ["needle", "disc"], passive: "На бегу бьёт на 20% больнее", q: "chain", e: "frost" },
  stoker: { hp: 800, hpUp: 88, regen: 3.8, speed: 0.9, jumps: 2, arms: ["shotgun", "flame"], passive: "Рывок бьёт и оглушает врагов на пути", q: "fire", e: "dome" },
  stargazer: { hp: 520, hpUp: 54, regen: 2.4, speed: 0.95, jumps: 2, arms: ["bow", "rail"], passive: "После заклинания три выстрела бьют на 40% сильнее", q: "well", e: "swarm" },
};
/** Weapon damage grows by this share with each level. */
export const LEVEL_DMG = 0.055;
export const HERO_R = 0.5;
export const HERO_H = 1.85;
export const DASH_CD = 1.7;
export const RECALL_TIME = 4.5;

export const MAX_LEVEL = 15;
export const RANKS = { q: 4, e: 4, v: 3, w: 4 } as const;
export type RankKey = keyof typeof RANKS;
export const RANK_KEYS: readonly RankKey[] = ["q", "e", "v", "w"];
/** The class ability opens and grows at these levels. */
export const SKILL_LEVELS = [4, 8, 12] as const;
export const WEAPON_RANK = 0.14;
export const xpFor = (level: number) => 70 + level * 48;

/** Bought with the hero's own sparks. */
export type StatKey = "power" | "body" | "boots" | "haste";
export const STATS: Record<StatKey, { name: string; desc: string; icon: string; step: number }> = {
  power: { name: "Калёный боёк", desc: "+12% к урону оружия", icon: "bullet", step: 0.12 },
  body: { name: "Толстый фарфор", desc: "+130 здоровья и +2 к лечению", icon: "shield", step: 130 },
  boots: { name: "Смазка", desc: "+5% к бегу", icon: "boot", step: 0.05 },
  haste: { name: "Быстрый фитиль", desc: "Умения готовы на 8% быстрее", icon: "clock", step: 0.08 },
};
export const STAT_KEYS = Object.keys(STATS) as StatKey[];
export const STAT_COST: readonly number[] = [120, 200, 300, 420, 560];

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

export const BRASS = { start: 130, base: 0.55, lamp: 0.22, forge: [0.2, 0.32, 0.46], wreck: 0.4, boss: 80 } as const;
export const SPARKS = { start: 100, second: 1.3, hero: 140, heroLevel: 12, assist: 60, building: 90, buildingAll: 40, near: 0.45, nearR: 15 } as const;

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
  doll: { hp: 230, dmg: 17, rate: 1.1, range: 1.7, speed: 4.7, siege: 1, sparks: 15, xp: 20, r: 0.55, shot: 0 },
  gunner: { hp: 165, dmg: 23, rate: 1.5, range: 13, speed: 4.6, siege: 0.9, sparks: 18, xp: 22, r: 0.6, shot: 26 },
  crab: { hp: 720, dmg: 38, rate: 1.5, range: 2.2, speed: 4, siege: 2.6, sparks: 42, xp: 55, r: 1, shot: 0 },
  wick: { hp: 130, dmg: 95, rate: 0.5, range: 1.8, speed: 6.2, siege: 2.2, sparks: 12, xp: 14, r: 0.55, shot: 0 },
  mourner: { hp: 270, dmg: 24, rate: 1.6, range: 13, speed: 4.4, siege: 0.8, sparks: 24, xp: 30, r: 0.65, shot: 20 },
  cog: { hp: 430, dmg: 32, rate: 1.1, range: 2, speed: 6.4, siege: 1.6, sparks: 28, xp: 34, r: 0.85, shot: 0 },
  shade: { hp: 170, dmg: 13, rate: 1, range: 1.7, speed: 6.5, siege: 1, sparks: 13, xp: 20, r: 0.55, shot: 0 },
  jelly: { hp: 330, dmg: 20, rate: 1.4, range: 12, speed: 4.4, siege: 1, sparks: 26, xp: 36, r: 0.7, shot: 16 },
  ringer: { hp: 5200, dmg: 105, rate: 2.2, range: 5, speed: 4.2, siege: 2.4, sparks: 200, xp: 320, r: 2, shot: 0 },
};
/** Each minute adds this share of health and damage to every new soldier and neutral. */
export const GROWTH = 0.055;
export const WAVE_EVERY = 26;
export const FIRST_WAVE = 12;
export const SOLDIER_CAP = 42;
export const LANE_WAVE: readonly EnemyId[] = ["doll", "doll", "gunner"];
export const BARRACKS_WAVE: readonly (readonly EnemyId[])[] = [
  ["doll", "doll"],
  ["doll", "doll", "gunner"],
  ["doll", "doll", "gunner", "crab"],
];
export const CORE_WAVE: Record<Core, readonly EnemyId[]> = { fire: ["wick", "wick"], frost: ["mourner"], shock: ["cog"] };

/** Neutral camps: who lives there and what the team gets for clearing one. */
export type CampId = "pack" | "shell" | "wicks" | "cluster" | "cogs" | "bell";
export const CAMPS: Record<CampId, { name: string; list: readonly EnemyId[]; brass: number; core: Core | null; first: number; again: number }> = {
  pack: { name: "Стая шорохов", list: ["shade", "shade", "shade"], brass: 16, core: null, first: 8, again: 45 },
  shell: { name: "Панцирники", list: ["crab", "shade", "shade"], brass: 34, core: null, first: 20, again: 70 },
  wicks: { name: "Фитилееды", list: ["wick", "wick", "mourner", "wick"], brass: 8, core: "fire", first: 60, again: 100 },
  cluster: { name: "Гроздья", list: ["jelly", "jelly", "jelly"], brass: 8, core: "frost", first: 60, again: 100 },
  cogs: { name: "Катуны", list: ["cog", "cog"], brass: 8, core: "shock", first: 60, again: 100 },
  bell: { name: "Звонарь", list: ["ringer"], brass: BRASS.boss, core: null, first: 300, again: 270 },
};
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
export const HANDICAP = { hp: 0.33, dmg: 0.19, sparks: 0.5, xp: 0.38, respawn: 0.15, army: 0.24, capture: 0.4 } as const;
