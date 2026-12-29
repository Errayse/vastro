import type { ClassId } from "../game/data/classes";
import { GUN_TIME, type GunId } from "./data";

/** What a hero carries and learns inside one match. */
export interface Mods {
  /** Shares: 0.1 is ten percent more. */
  dmg: number;
  rate: number;
  spell: number;
  speed: number;
  leech: number;
  reach: number;
  siege: number;
  /** Shares that are taken away. */
  armor: number;
  cdr: number;
  hp: number;
  regen: number;
  /** More strength of the guard. */
  guard: number;
}
export const noMods = (): Mods => ({ dmg: 0, rate: 0, spell: 0, speed: 0, leech: 0, reach: 0, siege: 0, armor: 0, cdr: 0, hp: 0, regen: 0, guard: 0 });

export type ItemId =
  | "whet" | "spring" | "plate" | "balm" | "wick" | "oil" | "cog"
  | "ember" | "fang" | "storm" | "shell" | "mirror" | "boots" | "crown" | "maul"
  | "flask" | "horn" | "feather" | "thorn"
  | "candle" | "chrono" | "eye"
  | "revolver" | "shotgun" | "bow" | "rail";
/** Who sells it: 1 the shop at home, 2 the traders in the woods, 3 the night tram. */
export type Seller = 1 | 2 | 3;
export const SELLERS: Record<Seller, { name: string; where: string }> = {
  1: { name: "Лавка", where: "У главного маяка и у горна" },
  2: { name: "Лесной торговец", where: "Палатки в северном и южном лесу" },
  3: { name: "Ночной трамвай", where: "Приходит к реке каждые четыре минуты" },
};
export interface ItemDef {
  name: string;
  desc: string;
  art: string;
  seller: Seller;
  /** Price of the thing itself; what it is made of is paid apart. */
  cost: number;
  from?: readonly ItemId[];
  mods: Partial<Mods>;
  /** Used with a key; seconds until it is ready again. */
  cd?: number;
  /** A gun for the second hand; only one is carried. */
  gun?: GunId;
}
export const SLOTS = 6;
/** Share of the price that a sold thing brings back. */
export const RESALE = 0.6;

export const ITEMS: Record<ItemId, ItemDef> = {
  whet: { name: "Точильный камень", desc: "+12% к урону клинка", art: "harvest", seller: 1, cost: 130, mods: { dmg: 0.12 } },
  spring: { name: "Пружина", desc: "+10% к темпу ударов", art: "spring", seller: 1, cost: 140, mods: { rate: 0.1 } },
  plate: { name: "Фарфоровая пластина", desc: "+150 здоровья", art: "porcelain", seller: 1, cost: 130, mods: { hp: 150 } },
  balm: { name: "Заживляющее масло", desc: "+5 здоровья в секунду", art: "sip", seller: 1, cost: 110, mods: { regen: 5 } },
  wick: { name: "Длинный фитиль", desc: "+12% к силе умений", art: "wick", seller: 1, cost: 130, mods: { spell: 0.12 } },
  oil: { name: "Смазка", desc: "+6% к бегу", art: "oil", seller: 1, cost: 100, mods: { speed: 0.06 } },
  cog: { name: "Часовая шестерня", desc: "Умения готовы на 7% быстрее", art: "perpetual", seller: 1, cost: 140, mods: { cdr: 0.07 } },

  ember: { name: "Клинок углей", desc: "+24% к урону, +12% к умениям. Удары поджигают", art: "embers", seller: 1, cost: 260, from: ["whet", "wick"], mods: { dmg: 0.24, spell: 0.12 } },
  fang: { name: "Клык прилива", desc: "+22% к урону. 14% урона клинка возвращается здоровьем", art: "blood", seller: 1, cost: 280, from: ["whet", "balm"], mods: { dmg: 0.22, leech: 0.14, regen: 5 } },
  storm: { name: "Грозовая пружина", desc: "+24% к темпу. Каждый четвёртый удар бьёт троих молнией", art: "storm", seller: 1, cost: 300, from: ["spring", "cog"], mods: { rate: 0.24, cdr: 0.07 } },
  maul: { name: "Осадный молот", desc: "+18% к урону и ещё +45% по зданиям", art: "t_quake", seller: 1, cost: 270, from: ["whet", "plate"], mods: { dmg: 0.18, siege: 0.45, hp: 150 } },
  shell: { name: "Панцирь", desc: "+360 здоровья, +10 лечения, урон слабее на 10%", art: "t_iron", seller: 1, cost: 290, from: ["plate", "balm"], mods: { hp: 360, regen: 10, armor: 0.1 } },
  mirror: { name: "Зеркальный щит", desc: "+240 здоровья. Блок вдвое крепче и возвращает треть урона", art: "shell", seller: 1, cost: 300, from: ["plate", "cog"], mods: { hp: 240, cdr: 0.07, guard: 1 } },
  boots: { name: "Сапоги гонца", desc: "+13% к бегу, +10% к темпу. Рывок готов на треть быстрее", art: "step", seller: 1, cost: 230, from: ["oil", "spring"], mods: { speed: 0.13, rate: 0.1 } },
  crown: { name: "Венец Звездочёта", desc: "+36% к силе умений, они готовы на 14% быстрее", art: "s_nova", seller: 1, cost: 320, from: ["wick", "cog"], mods: { spell: 0.36, cdr: 0.14 } },

  flask: { name: "Фляга рассвета", desc: "По клавише R лечит на 40% за четыре секунды", art: "alchemy", seller: 2, cost: 320, mods: { regen: 3 }, cd: 50 },
  horn: { name: "Рог Звонаря", desc: "По клавише R своим рядом +25% к бегу и урону на 7 секунд", art: "echo", seller: 2, cost: 420, mods: { hp: 120 }, cd: 55 },
  feather: { name: "Перо мотылька", desc: "Ещё один прыжок в воздухе и +8% к бегу", art: "wing", seller: 2, cost: 340, mods: { speed: 0.08 } },
  thorn: { name: "Терновая оплётка", desc: "Клинок достаёт на 20% дальше, удары замедляют", art: "thorns", seller: 2, cost: 460, mods: { dmg: 0.1, reach: 0.2 } },

  candle: { name: "Вторая свеча", desc: "Раз в три минуты гибель отменяется: встаёшь с половиной здоровья", art: "snuffer", seller: 3, cost: 780, mods: { hp: 200 }, cd: 180 },
  chrono: { name: "Карманное время", desc: "По клавише R все умения готовы снова", art: "pass_stargazer", seller: 3, cost: 720, mods: { cdr: 0.1 }, cd: 75 },
  eye: { name: "Око Затмения", desc: "+45% к урону и умениям, 10% урона возвращается здоровьем", art: "well", seller: 3, cost: 980, mods: { dmg: 0.45, spell: 0.45, leech: 0.1 } },

  revolver: { name: "Искромёт", desc: "Точный револьвер, шесть патронов. Ствол можно носить только один", art: "recoil", seller: 2, cost: 900, mods: {}, gun: "revolver" },
  shotgun: { name: "Гром-труба", desc: "Дробовик: страшен в упор, издали почти бесполезен", art: "twin", seller: 2, cost: 950, mods: {}, gun: "shotgun" },
  bow: { name: "Комета", desc: "Самострел: тянешь дольше, бьёшь больнее. Стрела пробивает одного врага", art: "s_charge", seller: 2, cost: 1050, mods: {}, gun: "bow" },
  rail: { name: "Меридиан", desc: "Рельсовый луч: долгий заряд и выстрел сквозь троих", art: "static", seller: 2, cost: 1200, mods: {}, gun: "rail" },
};
export const gunOf = (bag: readonly ItemId[]): GunId | null => bag.map((id) => ITEMS[id].gun).find((g) => g !== undefined) ?? null;
export const ITEM_IDS = Object.keys(ITEMS) as ItemId[];
/** Things that work by a key, in the order they are used. */
export const ACTIVE: readonly ItemId[] = ["flask", "horn", "chrono"];

/** The full price with everything it is made of. */
export const worth = (id: ItemId): number => ITEMS[id].cost + (ITEMS[id].from ?? []).reduce((n, q) => n + worth(q), 0);
/** What is left to pay when parts are already carried, and what stays in the bag after that. */
export function deal(id: ItemId, bag: readonly ItemId[]): { cost: number; bag: ItemId[] } {
  const left = [...bag];
  let cost = ITEMS[id].cost;
  for (const part of ITEMS[id].from ?? []) {
    const i = left.indexOf(part);
    if (i >= 0) left.splice(i, 1);
    else cost += ITEMS[part].cost;
  }
  return { cost, bag: [...left, id] };
}
/** Why a thing cannot be bought now; `at` is who stands beside the hero, 0 for nobody. */
export function buyProblem(id: ItemId, bag: readonly ItemId[], sparks: number, at: 0 | Seller, time: number): string | null {
  const d = ITEMS[id];
  if (d.gun && time < GUN_TIME) return `Стволы привезут на ${GUN_TIME / 60}-й минуте`;
  if (d.gun && gunOf(bag)) return "Второй ствол не унести: сначала продай первый";
  if (at !== d.seller) return `${SELLERS[d.seller].name}: ${SELLERS[d.seller].where.toLowerCase()}`;
  const o = deal(id, bag);
  if (d.from || d.seller > 1) if (bag.includes(id)) return "Такой уже есть";
  if (o.bag.length > SLOTS) return "В сумке нет места";
  if (sparks < o.cost) return `Не хватает искр: нужно ${o.cost}`;
  return null;
}

export interface Talent {
  name: string;
  desc: string;
  art: string;
  mods?: Partial<Mods>;
}
export const TALENT_LEVELS = [5, 10, 15, 20] as const;
type Tiers = readonly [Pair, Pair, Pair, Pair];
type Pair = readonly [Talent, Talent];
/** At each of the four levels a hero takes one of two and keeps it until the end. */
export const TALENTS: Record<ClassId, Tiers> = {
  gunner: [
    [{ name: "Большой взрыв", desc: "Третий удар серии взрывается вдвое шире и больнее", art: "blast" }, { name: "Горячая голова", desc: "Разогрев клинка доходит до +60% к темпу", art: "hot" }],
    [{ name: "Двойная вспышка", desc: "За первым огненным шаром летит второй", art: "fire" }, { name: "Длинная молния", desc: "Гроза скачет ещё по четырём врагам", art: "chain" }],
    [{ name: "Белый жар", desc: "Любой твой огонь жжёт вдвое сильнее", art: "embers" }, { name: "Несгораемый", desc: "+400 здоровья и +10 к лечению", art: "phoenix", mods: { hp: 400, regen: 10 } }],
    [{ name: "Бесконечный шквал", desc: "Огненный шквал длится 10 секунд", art: "gunner" }, { name: "Кровавый шквал", desc: "Во время шквала 35% урона лечит тебя", art: "berserk" }],
  ],
  runner: [
    [{ name: "Удар с разбега", desc: "Первый удар после рывка бьёт втрое сильнее вместо двойного", art: "dash" }, { name: "Лёгкие ноги", desc: "+12% к бегу, рывок готов вдвое быстрее", art: "r_wind", mods: { speed: 0.12 } }],
    [{ name: "Глубокая стужа", desc: "Иней не замедляет, а замораживает на секунду", art: "rime" }, { name: "Длинная молния", desc: "Гроза скачет ещё по четырём врагам", art: "chain" }],
    [{ name: "Охотник", desc: "Победа над героем сразу возвращает рывок и все умения", art: "r_reset" }, { name: "Жадные лезвия", desc: "16% урона клинка возвращается здоровьем", art: "blood", mods: { leech: 0.16 } }],
    [{ name: "Вечное движение", desc: "Сквозной разряд готов вдвое быстрее", art: "perpetual" }, { name: "Гром в ушах", desc: "Сквозной разряд оглушает на 1,2 секунды", art: "runner" }],
  ],
  stoker: [
    [{ name: "Таран", desc: "Удар рывка вдвое шире и больнее", art: "t_ram" }, { name: "Ответный жар", desc: "Удачное отражение лечит на 12%", art: "t_iron" }],
    [{ name: "Лавовый след", desc: "Вспышка оставляет огонь на земле на пять секунд", art: "trail" }, { name: "Большой купол", desc: "Купол в полтора раза шире и дольше", art: "dome" }],
    [{ name: "Чугунная кожа", desc: "Любой урон слабее на 18%", art: "bastion", mods: { armor: 0.18 } }, { name: "Последний пар", desc: "Ниже половины здоровья бьёшь на 40% сильнее", art: "last" }],
    [{ name: "Лавина", desc: "Обвал накрывает в полтора раза шире и оглушает на 1,8 секунды", art: "t_quake" }, { name: "Живая крепость", desc: "Обвал даёт тройной щит", art: "shell" }],
  ],
  stargazer: [
    [{ name: "Полный месяц", desc: "Серп достаёт на 30% дальше", art: "far", mods: { reach: 0.3 } }, { name: "Звёздный заряд", desc: "После заклинания сильнее бьют шесть ударов вместо трёх", art: "s_charge" }],
    [{ name: "Бездонный колодец", desc: "Колодец шире и держится на две секунды дольше", art: "well" }, { name: "Рой", desc: "Светляков вдвое больше", art: "swarm" }],
    [{ name: "Светлая жажда", desc: "20% урона умений возвращается здоровьем", art: "harvest" }, { name: "Быстрые звёзды", desc: "Умения готовы на 20% быстрее", art: "s_more", mods: { cdr: 0.2 } }],
    [{ name: "Звездопад", desc: "Созвездие падает дважды", art: "meteor" }, { name: "Тяжёлые звёзды", desc: "Созвездие оглушает на 1,2 секунды", art: "stargazer" }],
  ],
};

export function sumMods(cls: ClassId, items: readonly ItemId[], talents: readonly (0 | 1)[]): Mods {
  const m = noMods();
  const add = (p?: Partial<Mods>) => {
    for (const k in p) m[k as keyof Mods] += p[k as keyof Mods] ?? 0;
  };
  for (const id of items) add(ITEMS[id].mods);
  talents.forEach((side, tier) => add(TALENTS[cls][tier][side].mods));
  m.armor = Math.min(0.45, m.armor);
  m.cdr = Math.min(0.45, m.cdr);
  return m;
}

/** Gifts of the river: a short strong help for whoever takes one first. */
export type RuneId = "rage" | "swift" | "ward" | "mind";
export const RUNE_IDS: readonly RuneId[] = ["rage", "swift", "ward", "mind"];
export const RUNE_INFO: Record<RuneId, { name: string; desc: string; color: number; time: number }> = {
  rage: { name: "Дар ярости", desc: "+60% к урону на 25 секунд", color: 0xff5a4a, time: 25 },
  swift: { name: "Дар ветра", desc: "+35% к бегу на 25 секунд", color: 0x7dffb0, time: 25 },
  ward: { name: "Дар стекла", desc: "Щит на половину здоровья", color: 0x8fd8ff, time: 0 },
  mind: { name: "Дар ясности", desc: "Все умения готовы, 25 секунд они вдвое быстрее", color: 0xd49bff, time: 25 },
};
export const RUNE_FIRST = 100;
export const RUNE_EVERY = 100;

/** The night tram: when it comes to the river and how long it stays. */
export const TRAM = { first: 240, every: 240, stay: 70 } as const;
