export type EnemyId =
  | "shade" | "moth" | "mourner" | "wick" | "brute" | "mothqueen" | "ringer" | "eclipse"
  | "crab" | "jelly" | "cog" | "gunner" | "doll" | "weaver" | "anchor" | "duelist" | "dummy"
  | "sooter" | "blind" | "palm" | "nanny" | "heart" | "cap" | "choir" | "cradle" | "stalker" | "amalgam";
/** The order is the wire format: new kinds go to the end. */
export const ENEMY_IDS: readonly EnemyId[] = [
  "shade", "moth", "mourner", "wick", "brute", "mothqueen", "ringer", "eclipse",
  "crab", "jelly", "cog", "gunner", "doll", "weaver", "anchor", "duelist", "dummy",
  "sooter", "blind", "palm", "nanny", "heart", "cap", "choir", "cradle", "stalker",
  "amalgam",
];
/** They live only in the abyss. */
export const DEEP_FOES: readonly EnemyId[] = ["sooter", "blind", "palm", "nanny", "heart"];

export interface EnemyDef {
  id: EnemyId;
  name: string;
  hp: number;
  speed: number;
  dmg: number;
  /** Body capsule: radius, total height; origin at the feet or at the centre for flyers. */
  r: number;
  h: number;
  /** Weak spot sphere relative to the origin, z is forward. */
  weak: { y: number; z: number; r: number };
  flying: boolean;
  boss: boolean;
  xp: number;
  sparks: number;
  /** Director price. */
  cost: number;
  minThreat: number;
  color: number;
}

export const ENEMIES: Record<EnemyId, EnemyDef> = {
  shade: { id: "shade", name: "Шорох", hp: 46, speed: 9.2, dmg: 11, r: 0.6, h: 1.1, weak: { y: 0.8, z: 0.45, r: 0.3 }, flying: false, boss: false, xp: 5, sparks: 1, cost: 1, minThreat: 0, color: 0x57e6ff },
  wick: { id: "wick", name: "Фитилеед", hp: 32, speed: 10.5, dmg: 28, r: 0.6, h: 1.2, weak: { y: 1.1, z: 0.1, r: 0.32 }, flying: false, boss: false, xp: 6, sparks: 1, cost: 1.6, minThreat: 1.2, color: 0xff5fae },
  moth: { id: "moth", name: "Моль", hp: 38, speed: 8.5, dmg: 10, r: 0.75, h: 0.9, weak: { y: 0.1, z: 0.35, r: 0.32 }, flying: true, boss: false, xp: 6, sparks: 1, cost: 1.5, minThreat: 0.5, color: 0xff6fe0 },
  mourner: { id: "mourner", name: "Плакальщик", hp: 95, speed: 4.6, dmg: 15, r: 0.7, h: 2.3, weak: { y: 1.95, z: 0.15, r: 0.34 }, flying: false, boss: false, xp: 12, sparks: 2, cost: 3, minThreat: 0.9, color: 0x6fd8ff },
  brute: { id: "brute", name: "Глыба", hp: 480, speed: 5.4, dmg: 34, r: 1.25, h: 3.3, weak: { y: 2.3, z: 0.8, r: 0.6 }, flying: false, boss: false, xp: 34, sparks: 6, cost: 9, minThreat: 1.8, color: 0x58f0ff },
  crab: { id: "crab", name: "Панцирник", hp: 210, speed: 5.2, dmg: 24, r: 1, h: 1.6, weak: { y: 0.95, z: -0.85, r: 0.55 }, flying: false, boss: false, xp: 17, sparks: 3, cost: 4, minThreat: 1, color: 0x5fffd0 },
  jelly: { id: "jelly", name: "Гроздь", hp: 78, speed: 4.4, dmg: 14, r: 0.7, h: 2, weak: { y: 0.05, z: 0, r: 0.3 }, flying: true, boss: false, xp: 11, sparks: 2, cost: 2.4, minThreat: 1.12, color: 0x9affe0 },
  cog: { id: "cog", name: "Катун", hp: 120, speed: 6.4, dmg: 18, r: 0.9, h: 1.9, weak: { y: 0.95, z: 0, r: 0.34 }, flying: false, boss: false, xp: 13, sparks: 2, cost: 3, minThreat: 1.4, color: 0xffc46a },
  gunner: { id: "gunner", name: "Дальнозор", hp: 92, speed: 6, dmg: 30, r: 0.65, h: 2.5, weak: { y: 2.1, z: 0.2, r: 0.36 }, flying: false, boss: false, xp: 15, sparks: 3, cost: 3.6, minThreat: 1.9, color: 0xff7a4a },
  doll: { id: "doll", name: "Замершая", hp: 120, speed: 13.5, dmg: 24, r: 0.6, h: 1.8, weak: { y: 1.5, z: 0.1, r: 0.3 }, flying: false, boss: false, xp: 13, sparks: 2, cost: 2.8, minThreat: 0, color: 0xf0e8ff },
  weaver: { id: "weaver", name: "Пряха", hp: 170, speed: 8, dmg: 20, r: 0.95, h: 1.9, weak: { y: 0, z: 0.3, r: 0.42 }, flying: true, boss: false, xp: 22, sparks: 4, cost: 5, minThreat: 3.4, color: 0xc9a2ff },
  anchor: { id: "anchor", name: "Якорь", hp: 260, speed: 0, dmg: 0, r: 0.8, h: 3, weak: { y: 2.2, z: 0, r: 0.6 }, flying: false, boss: false, xp: 14, sparks: 4, cost: 0, minThreat: 0, color: 0xffb03c },
  duelist: { id: "duelist", name: "Гость в круге", hp: 760, speed: 8.6, dmg: 26, r: 0.55, h: 1.85, weak: { y: 1.6, z: 0.05, r: 0.28 }, flying: false, boss: false, xp: 70, sparks: 20, cost: 0, minThreat: 0, color: 0xb088ff },
  dummy: { id: "dummy", name: "Мишень", hp: 1000, speed: 0, dmg: 0, r: 0.5, h: 1.75, weak: { y: 1.95, z: 0.05, r: 0.27 }, flying: false, boss: false, xp: 0, sparks: 0, cost: 0, minThreat: 0, color: 0xffd98a },
  sooter: { id: "sooter", name: "Озябший", hp: 118, speed: 4.4, dmg: 15, r: 0.7, h: 2.4, weak: { y: 1.95, z: 0.35, r: 0.42 }, flying: false, boss: false, xp: 12, sparks: 2, cost: 1.8, minThreat: 0, color: 0xff9a4a },
  blind: { id: "blind", name: "Слепыш", hp: 62, speed: 11.5, dmg: 15, r: 0.75, h: 1.4, weak: { y: 1, z: 0.85, r: 0.36 }, flying: false, boss: false, xp: 8, sparks: 1, cost: 1.2, minThreat: 0, color: 0x6fd0ff },
  palm: { id: "palm", name: "Пятерня", hp: 190, speed: 7.2, dmg: 22, r: 0.95, h: 1.6, weak: { y: 0.95, z: 0.4, r: 0.4 }, flying: false, boss: false, xp: 16, sparks: 3, cost: 3, minThreat: 0, color: 0xb58cff },
  nanny: { id: "nanny", name: "Нянька", hp: 165, speed: 5.6, dmg: 16, r: 0.75, h: 2, weak: { y: 0.65, z: 0.2, r: 0.38 }, flying: true, boss: false, xp: 22, sparks: 4, cost: 4, minThreat: 0, color: 0xffc27a },
  heart: { id: "heart", name: "Сердце тьмы", hp: 420, speed: 0, dmg: 18, r: 1.25, h: 3, weak: { y: 1.6, z: 0.9, r: 0.75 }, flying: false, boss: false, xp: 40, sparks: 8, cost: 0, minThreat: 0, color: 0x35e6ff },
  cap: { id: "cap", name: "Гасильник", hp: 5200, speed: 6.4, dmg: 34, r: 2.3, h: 6.6, weak: { y: 5.2, z: 1, r: 1.1 }, flying: false, boss: true, xp: 300, sparks: 70, cost: 0, minThreat: 0, color: 0x4fe0ff },
  choir: { id: "choir", name: "Хор", hp: 7600, speed: 8, dmg: 32, r: 3.1, h: 6.2, weak: { y: 0.9, z: 2.6, r: 1.15 }, flying: true, boss: true, xp: 360, sparks: 90, cost: 0, minThreat: 0, color: 0x7ff0e6 },
  cradle: { id: "cradle", name: "Бессонница", hp: 10400, speed: 7, dmg: 34, r: 2.5, h: 7, weak: { y: 3.6, z: 1.1, r: 1.25 }, flying: false, boss: true, xp: 420, sparks: 110, cost: 0, minThreat: 0, color: 0xa678ff },
  stalker: { id: "stalker", name: "Провожатый", hp: 12500, speed: 9.5, dmg: 36, r: 1.3, h: 4.8, weak: { y: 3.5, z: 0.75, r: 0.6 }, flying: false, boss: true, xp: 480, sparks: 130, cost: 0, minThreat: 0, color: 0xe8e4ff },
  amalgam: { id: "amalgam", name: "Все сразу", hp: 16500, speed: 7, dmg: 36, r: 2.4, h: 7.4, weak: { y: 3.7, z: 1.4, r: 1.2 }, flying: false, boss: true, xp: 560, sparks: 150, cost: 0, minThreat: 0, color: 0xc08aff },
  mothqueen: { id: "mothqueen", name: "Мать Моли", hp: 3700, speed: 13, dmg: 28, r: 2.6, h: 4, weak: { y: 0.6, z: 2.6, r: 1.1 }, flying: true, boss: true, xp: 260, sparks: 60, cost: 0, minThreat: 0, color: 0xff6fe0 },
  ringer: { id: "ringer", name: "Звонарь", hp: 9200, speed: 6.2, dmg: 38, r: 2.2, h: 9, weak: { y: 7.6, z: 0.5, r: 1.35 }, flying: false, boss: true, xp: 340, sparks: 80, cost: 0, minThreat: 0, color: 0xff7ad0 },
  eclipse: { id: "eclipse", name: "Затмение", hp: 17500, speed: 7, dmg: 34, r: 4, h: 8, weak: { y: 0, z: 3.2, r: 1.7 }, flying: true, boss: true, xp: 500, sparks: 120, cost: 0, minThreat: 0, color: 0xffb03c },
};

/** Guards of the nest: the first one is an elite. */
export const NEST_GUARDS: readonly (readonly EnemyId[])[] = [
  ["crab", "shade", "shade", "shade", "jelly", "jelly"],
  ["brute", "gunner", "gunner", "cog", "cog", "wick"],
  ["weaver", "doll", "doll", "doll", "mourner", "mourner"],
];

export const STAGE_BOSS: readonly EnemyId[] = ["mothqueen", "ringer", "eclipse"];

export const BOSS_TITLES: Partial<Record<EnemyId, string>> = {
  mothqueen: "Та, что летит на последний свет",
  ringer: "Он отбивает час, которого больше нет",
  eclipse: "Веко над мёртвой звездой",
  cap: "Темно? Вот и хорошо. Теперь не обожжётся",
  choir: "Мы видели! Нет, я видел! Он был вот такой...",
  cradle: "Тсс. Не топайте. Я почти вспомнила",
  stalker: "Он шёл за вами от самого верха",
  amalgam: "Мы спускались сюда по одному",
};

/** What passes through the front plate of a crab. */
export const PLATE = 0.12;
/** Share of damage that gets through a veil, and through the porcelain of a doll that is being watched. */
export const WARD = 0.4;
export const FROZEN_DOLL = 0.5;
/** Damage taken by those who are charged or frozen. The host applies it; the counter of the range repeats it. */
export const SHOCKED = 1.15;
export const ICED = 1.2;
