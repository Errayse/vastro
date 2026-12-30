import type { Rng } from "../core/util";
import { ALL_BOONS } from "./boons";
import type { ClassId } from "./classes";

export type Rarity = "common" | "rare" | "epic" | "legendary";
export const RARITIES: readonly Rarity[] = ["common", "rare", "epic", "legendary"];
export const RARITY: Record<Rarity, { name: string; color: string; weight: number; price: number }> = {
  common: { name: "Искра", color: "#8fd6c8", weight: 62, price: 45 },
  rare: { name: "Пламя", color: "#ffb35c", weight: 27, price: 80 },
  epic: { name: "Звезда", color: "#d68bff", weight: 9, price: 130 },
  legendary: { name: "Солнце", color: "#ffe27a", weight: 2, price: 210 },
};

/** Everything a build can change. Multipliers start at 1, additive values at 0. */
export interface Stats {
  dmg: number;
  fireRate: number;
  reload: number;
  mag: number;
  crit: number;
  critMul: number;
  maxHp: number;
  hpMul: number;
  regen: number;
  armor: number;
  shield: number;
  speed: number;
  jumps: number;
  dashes: number;
  dashCd: number;
  trickCd: number;
  spell: number;
  spellCd: number;
  lifesteal: number;
  aoe: number;
  xp: number;
  luck: number;
  burn: number;
  frost: number;
  shock: number;
  multishot: number;
  /** Jump height, fall speed and dash length multipliers. */
  jump: number;
  grav: number;
  dashPow: number;
  /** Class ability power and cooldown multipliers. */
  skill: number;
  skillCd: number;
  /** Above zero: holding jump in the air glides. */
  glide: number;
  /** Above zero: slides keep their speed and steer. */
  skate: number;
  /** Guns alone, blades alone: multiplied with `dmg`. */
  gun: number;
  melee: number;
  /** Blade speed and length multipliers. */
  swing: number;
  reach: number;
  /** Share of health a blade returns per enemy hit. */
  leech: number;
  /** Shield that blades raise, multiplier. */
  guard: number;
  /** Multiplier of incoming damage, outside the armor cap. */
  taken: number;
  /** Damage of hits that are not critical. */
  noncrit: number;
  shieldMul: number;
  shieldRate: number;
  regenMul: number;
  /** Share of the bonus spell power that also goes to weapons. */
  attune: number;
  /** Bonus damage per 10 health above the usual 120. */
  weight: number;
  /** Multipliers of healing and of the harm that the dark of the abyss does. */
  heal: number;
  dark: number;
  /** Share of health lost every second. */
  drain: number;
  /** Strength of burning, the hold of ice, and metres over which fire jumps from the dead. */
  ignite: number;
  cold: number;
  spread: number;
}
/** No sum of armor lets less than this share of damage through. */
export const ARMOR_CAP = 0.6;
export const baseStats = (): Stats => ({
  dmg: 1, fireRate: 1, reload: 1, mag: 1, crit: 0, critMul: 2, maxHp: 120, hpMul: 1, regen: 0, armor: 0, shield: 0,
  speed: 1, jumps: 2, dashes: 2, dashCd: 1, trickCd: 1, spell: 1, spellCd: 1, lifesteal: 0, aoe: 1, xp: 1, luck: 0,
  burn: 0, frost: 0, shock: 0, multishot: 0, jump: 1, grav: 1, dashPow: 1, skill: 1, skillCd: 1, glide: 0, skate: 0,
  gun: 1, melee: 1, swing: 1, reach: 1, leech: 0, guard: 1, taken: 1, noncrit: 1, shieldMul: 1, shieldRate: 1, regenMul: 1, attune: 0, weight: 0, heal: 1, dark: 1, drain: 0,
  ignite: 1, cold: 1, spread: 0,
});

/** Last step after every source has had its say: totals that depend on other totals, and the limits. */
export function settle(s: Stats): Stats {
  s.maxHp = Math.max(20, Math.round(s.maxHp * s.hpMul));
  s.shield = Math.max(0, Math.round(s.shield * s.shieldMul));
  s.armor = Math.min(ARMOR_CAP, s.armor);
  s.dashes = Math.max(1, s.dashes);
  s.speed = Math.max(0.6, s.speed);
  s.dmg *= 1 + s.attune * Math.max(0, s.spell - 1) + Math.min(1.2, s.weight * Math.max(0, (s.maxHp - 120) / 10));
  return s;
}

const pc = (v: number) => `${v > 0 ? "+" : "−"}${String(Math.round(Math.abs(v) * 1000) / 10).replace(".", ",")}%`;
const num = (v: number) => `${v > 0 ? "+" : "−"}${String(Math.round(Math.abs(v) * 10) / 10).replace(".", ",")}`;
interface Mod {
  say: (v: number) => string;
  apply: (s: Stats, v: number) => void;
  /** Multiplies a total that other nodes add to, so it waits for all of them. */
  late?: true;
}
const add = (key: keyof Stats, say: Mod["say"]): Mod => ({ say, apply: (s, v) => { s[key] += v; } });
const more = (key: keyof Stats, say: Mod["say"]): Mod => ({ say, apply: (s, v) => { s[key] *= 1 + v; } });
/** Waiting times: 0.1 means a tenth shorter. */
const less = (key: keyof Stats, what: string): Mod => ({ say: (v) => `${pc(-v)} ${what}`, apply: (s, v) => { s[key] *= 1 - v; } });

/** The words of the tree: what a node can change and how it is written on it. */
const MOD_LIST = {
  dmg: add("dmg", (v) => `${pc(v)} к урону оружия`),
  gun: add("gun", (v) => `${pc(v)} к урону стрельбы`),
  melee: add("melee", (v) => `${pc(v)} к ближнему урону`),
  spell: add("spell", (v) => `${pc(v)} к силе заклинаний`),
  rate: add("fireRate", (v) => `${pc(v)} к темпу стрельбы`),
  swing: add("swing", (v) => `${pc(v)} к темпу ударов`),
  reach: add("reach", (v) => `${pc(v)} к длине удара`),
  crit: add("crit", (v) => `${pc(v)} к шансу крита`),
  critMul: add("critMul", (v) => `${pc(v)} к силе крита`),
  noncrit: more("noncrit", (v) => `${pc(v)} к урону без крита`),
  multi: add("multishot", (v) => `${pc(v)} к шансу выстрелить дважды`),
  mag: add("mag", (v) => `${pc(v)} к магазину`),
  reload: add("reload", (v) => `${pc(v)} к скорости перезарядки`),
  elem: { say: (v) => `${pc(v)} к шансу огня, льда и тока на пулях`, apply: (s, v) => { s.burn += v; s.frost += v; s.shock += v; } },
  hp: add("maxHp", (v) => `${num(v)} к здоровью`),
  hpPct: more("hpMul", (v) => `${pc(v)} ко всему здоровью`),
  regen: add("regen", (v) => `${num(v)} здоровья в секунду`),
  regenMul: more("regenMul", (v) => (v <= -1 ? "Здоровье не растёт само" : `${pc(v)} к восстановлению здоровья`)),
  leech: add("leech", (v) => `Ближний удар возвращает ${pc(v).slice(1)} здоровья за врага`),
  armor: add("armor", (v) => `${pc(-v)} урона по тебе`),
  taken: more("taken", (v) => `${pc(v)} ко всему урону по тебе`),
  shield: add("shield", (v) => `${num(v)} к щиту`),
  shieldMul: more("shieldMul", (v) => (v <= -1 ? "Своего щита нет" : `${pc(v)} ко всему щиту`)),
  shieldRate: add("shieldRate", (v) => `${pc(v)} к скорости роста щита`),
  guard: add("guard", (v) => `${pc(v)} к щиту от ближних ударов`),
  speed: add("speed", (v) => `${pc(v)} к скорости бега`),
  jump: add("jump", (v) => `${pc(v)} к силе прыжка`),
  jumps: add("jumps", (v) => `${num(v)} прыжок в воздухе`),
  dashes: add("dashes", (v) => `${num(v)} рывок`),
  dashCd: less("dashCd", "к ожиданию рывка"),
  trickCd: less("trickCd", "к ожиданию приёма"),
  spellCd: less("spellCd", "к перезарядке заклинаний"),
  skill: add("skill", (v) => `${pc(v)} к силе умения`),
  skillCd: less("skillCd", "к перезарядке умения"),
  aoe: add("aoe", (v) => `${pc(v)} к радиусу взрывов`),
  attune: add("attune", (v) => `${pc(v).slice(1)} прибавки к заклинаниям усиливают и оружие`),
  weight: add("weight", (v) => `${pc(v)} к урону за каждые 10 здоровья сверх 120, до +120%`),
  more: { late: true, say: (v) => `${pc(v)} ко всему урону, и оружия, и заклинаний`, apply: (s, v) => { s.gun *= 1 + v; s.melee *= 1 + v; s.spell *= 1 + v; } },
  moreDmg: { late: true, say: (v) => `${pc(v)} ко всему урону оружия`, apply: (s, v) => { s.gun *= 1 + v; s.melee *= 1 + v; } },
  moreGun: { ...more("gun", (v) => `${pc(v)} ко всему урону стрельбы`), late: true },
  moreMelee: { ...more("melee", (v) => `${pc(v)} ко всему ближнему урону`), late: true },
  moreSpell: { ...more("spell", (v) => `${pc(v)} ко всей силе заклинаний`), late: true },
} satisfies Record<string, Mod>;
export type ModKey = keyof typeof MOD_LIST;
export type Mods = Partial<Record<ModKey, number>>;
export const MODS: Record<ModKey, Mod> = MOD_LIST;

export interface PerkDef {
  id: string;
  name: string;
  rarity: Rarity;
  desc: string;
  max: number;
  icon: string;
  apply?: (s: Stats, n: number) => void;
  /** Offered only to this class. */
  cls?: ClassId;
  /** Picture borrowed from another card. */
  art?: string;
  /** The way of an element it belongs to, and how many steps of it must be taken before. The first card of a way opens it. */
  path?: PathId;
  need?: number;
}

export type PathId = "burn" | "blast" | "ice" | "shatter" | "chain" | "surge";
export interface PathDef {
  name: string;
  element: "fire" | "frost" | "shock";
  /** The card that opens the way. */
  root: string;
  line: string;
}
/** Two ways for every element. Whoever sets out on one meets no other until it is walked to the end. */
export const PATHS: Record<PathId, PathDef> = {
  burn: { name: "Поджог", element: "fire", root: "hot", line: "Огонь жжёт долго и перебегает с одного на другого" },
  blast: { name: "Взрыв", element: "fire", root: "popcorn", line: "Каждая смерть бьёт по тем, кто рядом" },
  ice: { name: "Оковы", element: "frost", root: "rime", line: "Враги стоят во льду, а ты нет" },
  shatter: { name: "Раскол", element: "frost", root: "icepick", line: "Лёд делает хрупким, точный выстрел раскалывает" },
  chain: { name: "Цепь", element: "shock", root: "static", line: "Молния находит следующего сама" },
  surge: { name: "Разряд", element: "shock", root: "oil", line: "Стреляй быстрее, чем они успевают подойти" },
};
export const PATH_IDS = Object.keys(PATHS) as PathId[];
export const ELEMENT_NAMES: Record<PathDef["element"], string> = { fire: "Огонь", frost: "Лёд", shock: "Гроза" };

const P = (
  id: string, rarity: Rarity, icon: string, name: string, desc: string, max: number, apply?: PerkDef["apply"],
): PerkDef => ({ id, rarity, icon, name, desc, max, apply });
const C = (cls: ClassId, ...a: Parameters<typeof P>): PerkDef => ({ ...P(...a), cls });

/** A card of a way: `need` steps of the same way come first. */
const W = (path: PathId, need: number, art: string, ...a: Parameters<typeof P>): PerkDef => ({ ...P(...a), path, need, art });

export const PERKS: readonly PerkDef[] = [
  W("burn", 0, "hot", "hot", "common", "flame", "Калёные пули", "+16% к шансу поджечь выстрелом, +10% к урону оружия", 3, (s, n) => { s.burn += 0.16 * n; s.dmg += 0.1 * n; }),
  W("burn", 1, "wick", "kindle", "common", "flame", "Сухая щепа", "Горение жжёт сильнее на 60%", 3, (s, n) => { s.ignite += 0.6 * n; }),
  W("burn", 2, "trail", "trail", "rare", "flame", "Огненный след", "Рывок взрывается огнём", 1),
  W("burn", 3, "popcorn", "wildfire", "epic", "flame", "Пожар", "Горящий враг, умирая, поджигает всех в 6 метрах", 1, (s) => { s.spread = 6; }),
  W("burn", 6, "g_heat", "pyre", "legendary", "sun", "Погребальный костёр", "Горящие враги получают от тебя на 45% больше урона", 1),

  W("blast", 0, "popcorn", "popcorn", "common", "burst", "Цепная реакция", "+25% к шансу, что убитый враг взорвётся огнём, +10% к урону оружия", 3, (s, n) => { s.dmg += 0.1 * n; }),
  W("blast", 1, "blast", "blast", "common", "burst", "Широкий круг", "+22% к радиусу взрывов и заклинаний, +10% к силе заклинаний", 2, (s, n) => { s.aoe += 0.22 * n; s.spell += 0.1 * n; }),
  W("blast", 2, "nova", "nova", "rare", "burst", "Сверхновая", "Каждое 12-е попадание взрывается", 2),
  W("blast", 3, "orbit", "orbit", "epic", "orbit", "Орбита", "Три огненных ядра кружат рядом и жгут врагов", 1),
  W("blast", 6, "meteor", "volcano", "legendary", "sun", "Вулкан", "Все твои взрывы сильнее на 60%, а те, что без стихии, поджигают", 1),

  W("ice", 0, "rime", "rime", "common", "frost", "Иней на гильзах", "+14% к шансу заморозить выстрелом, +10% к урону оружия", 3, (s, n) => { s.frost += 0.14 * n; s.dmg += 0.1 * n; }),
  W("ice", 1, "spring", "deepcold", "common", "frost", "Глубокая стужа", "Лёд и холод держат на 40% дольше", 2, (s, n) => { s.cold += 0.4 * n; }),
  W("ice", 2, "glass", "brittle", "rare", "glass", "Хрупкие кости", "+18% к урону по замёрзшим и озябшим", 2),
  W("ice", 3, "shell", "iceskin", "epic", "shield", "Ледяная корка", "Получив удар, обдаёшь холодом всех в 7 метрах, озябшие замерзают. Раз в 5 секунд. +30 к щиту", 1, (s) => { s.shield += 30; }),
  W("ice", 6, "skater", "whiteout", "legendary", "sun", "Белая мгла", "Озябший или замёрзший враг, умирая, выпускает волну стужи. Второй холод подряд замораживает", 1),

  W("shatter", 0, "lens", "icepick", "common", "eye", "Ледяное жало", "+8% к шансу заморозить выстрелом, +8% к шансу крита", 3, (s, n) => { s.frost += 0.08 * n; s.crit += 0.08 * n; }),
  W("shatter", 1, "mask", "mask", "common", "mask", "Охотник за масками", "Криты сильнее на 40%", 3, (s, n) => { s.critMul += 0.4 * n; }),
  W("shatter", 2, "far", "crack", "rare", "eye", "Трещина", "Криты по замёрзшим и озябшим сильнее на 35%", 1),
  W("shatter", 3, "snuffer", "snuffer", "epic", "mask", "Гасильник", "Враги с запасом здоровья ниже 14% гаснут сразу", 1),
  W("shatter", 6, "thorns", "shards", "legendary", "sun", "Раскол", "Крит по замёрзшему врагу взрывает лёд и ранит всех рядом", 1),

  W("chain", 0, "static", "static", "common", "bolt", "Статика", "+16% к шансу ударить током, +10% к урону оружия", 3, (s, n) => { s.shock += 0.16 * n; s.dmg += 0.1 * n; }),
  W("chain", 1, "ricochet", "ricochet", "common", "ricochet", "Рикошет", "Пули отскакивают в соседнего врага. Каждая ступень даёт отскоку 40% урона", 2),
  W("chain", 2, "storm", "storm", "rare", "bolt", "Живая гроза", "Криты бьют молнией по трём врагам рядом", 2),
  W("chain", 3, "chain", "conductor", "epic", "bolt", "Проводник", "Наэлектризованные враги получают от тебя на 25% больше урона", 1),
  W("chain", 6, "r_static", "tempest", "legendary", "sun", "Глаз бури", "Каждое 14-е попадание бьёт молнией по пяти врагам", 1),

  W("surge", 0, "oil", "oil", "common", "gear", "Быстрый ток", "+12% к темпу стрельбы, +8% к шансу ударить током", 3, (s, n) => { s.fireRate += 0.12 * n; s.shock += 0.08 * n; }),
  W("surge", 1, "twin", "twin", "common", "bullet", "Двойное эхо", "+18% к шансу выстрелить дважды", 2, (s, n) => { s.multishot += 0.18 * n; }),
  W("surge", 2, "breath", "breath", "rare", "dash", "Задержать дыхание", "После рывка +45% к темпу стрельбы на 2,5 с", 2),
  W("surge", 3, "harvest", "harvest", "epic", "clock", "Жатва искр", "Убийство сокращает перезарядку заклинаний на 0,7 с", 1),
  W("surge", 6, "perpetual", "perpetual", "legendary", "gear", "Вечный двигатель", "Каждое убийство даёт +0,3% к урону до конца забега, до +60%", 1),

  // Craft belongs to no element. It fills one place of every offer.
  P("powder", "common", "bullet", "Горячий порох", "+14% к урону оружия", 4, (s, n) => { s.dmg += 0.14 * n; }),
  P("hands", "common", "hand", "Быстрые пальцы", "+18% к скорости перезарядки, +5% к темпу стрельбы", 3, (s, n) => { s.reload += 0.18 * n; s.fireRate += 0.05 * n; }),
  P("porcelain", "common", "heart", "Толстый фарфор", "+25 к здоровью", 5, (s, n) => { s.maxHp += 25 * n; }),
  P("step", "common", "boot", "Лёгкий шаг", "+8% к скорости бега", 3, (s, n) => { s.speed += 0.08 * n; }),
  P("lens", "common", "eye", "Точная линза", "+7% к шансу крита", 3, (s, n) => { s.crit += 0.07 * n; }),
  P("wick", "common", "flame", "Длинный фитиль", "+15% к силе заклинаний", 4, (s, n) => { s.spell += 0.15 * n; }),
  P("spring", "common", "clock", "Заводная пружина", "Заклинания восстанавливаются на 10% быстрее", 3, (s, n) => { s.spellCd *= 0.9 ** n; }),
  P("drum", "common", "drum", "Глубокий барабан", "+25% к магазину", 3, (s, n) => { s.mag += 0.25 * n; }),
  P("ember", "common", "heart", "Тлеющее сердце", "+0,9 здоровья в секунду", 3, (s, n) => { s.regen += 0.9 * n; }),
  P("magnet", "common", "moon", "Лунный магнит", "+10% к общему опыту отряда за твои убийства", 2, (s, n) => { s.xp += 0.1 * n; }),

  P("dash", "rare", "dash", "Запасной рывок", "+1 рывок и на 10% быстрее восстановление", 2, (s, n) => { s.dashes += n; s.dashCd *= 0.9 ** n; }),
  P("wing", "rare", "wing", "Крыло мотылька", "+1 прыжок в воздухе", 2, (s, n) => { s.jumps += n; }),
  P("sip", "rare", "drop", "Глоток света", "3% урона возвращаются здоровьем", 2, (s, n) => { s.lifesteal += 0.03 * n; }),
  P("falling", "rare", "star", "Падающая звезда", "+35% к урону, пока ты в воздухе", 2),
  P("slideload", "rare", "boot", "Подкат стрелка", "Подкат заряжает 40% магазина", 1),
  P("glass", "rare", "glass", "Хрупкое пламя", "+40% к урону, −18% к здоровью", 2, (s, n) => { s.dmg += 0.4 * n; s.hpMul *= 0.82 ** n; }),
  P("shell", "rare", "shield", "Световая скорлупа", "+35 к щиту. Щит растёт вне боя", 3, (s, n) => { s.shield += 35 * n; }),
  P("close", "rare", "hand", "Лицом к лицу", "+28% к урону ближе 9 метров", 2),
  P("far", "rare", "eye", "Дальний свет", "+28% к урону дальше 24 метров", 2),
  P("thorns", "rare", "glass", "Осколочный фарфор", "Получив удар, взрываешься осколками", 2),
  { ...P("trick", "rare", "hand", "Отточенный приём", "Приём героя готов на 35% чаще, после него +30% к урону на 2,5 с", 1, (s, n) => { s.trickCd *= 0.65 ** n; }), art: "duel" },

  P("phoenix", "epic", "wing", "Феникс", "Раз за остров встаёшь после смертельного удара", 1),
  P("alchemy", "epic", "flask", "Алхимик", "Стихийные реакции вдвое сильнее", 1),
  P("echo", "epic", "clock", "Эхо", "35% шанс, что заклинание не уйдёт в перезарядку", 1),

  P("shard", "legendary", "sun", "Осколок Вастро", "+35% к урону, силе заклинаний и темпу стрельбы", 1, (s, n) => { s.dmg += 0.35 * n; s.spell += 0.35 * n; s.fireRate += 0.35 * n; }),
  P("last", "legendary", "bullet", "Последняя искра", "Последний патрон в магазине бьёт впятеро сильнее", 1),

  C("gunner", "g_long", "rare", "gunner", "Полная топка", "Огненный шквал длится на 2 с дольше", 2),
  C("gunner", "g_heat", "rare", "flame", "Белый накал", "Жар копится до 18, каждая единица даёт ещё и +1% к урону", 1),
  C("gunner", "g_chain", "epic", "gunner", "Не гаснуть", "Убийство во время шквала продлевает его на 0,6 с", 1),
  C("runner", "r_wind", "rare", "wing", "Штормовой ветер", "Попутный ветер разгоняет урон ещё на 20%", 2),
  C("runner", "r_static", "rare", "bolt", "Остаточный ток", "4 с после разряда каждый выстрел бьёт током", 1),
  C("runner", "r_reset", "epic", "runner", "Молния дважды", "Убийство разрядом сразу возвращает способность", 1),
  C("stoker", "t_ram", "rare", "shield", "Раскалённый таран", "Таран вдвое сильнее и поджигает", 2),
  C("stoker", "t_iron", "rare", "shield", "Чугунная рубаха", "5 с после обвала урон по тебе вдвое меньше", 1),
  C("stoker", "t_quake", "epic", "stoker", "Второй толчок", "Обвал бьёт повторной волной шире первой", 1),
  C("stargazer", "s_charge", "rare", "star", "Полный колчан", "Заряд звезды: ещё 4 выстрела и +20% к их урону", 2),
  C("stargazer", "s_more", "rare", "stargazer", "Густое небо", "Созвездие роняет на 4 звезды больше", 2),
  C("stargazer", "s_nova", "epic", "sun", "Последняя звезда", "Созвездие завершается взрывом на месте последней цели", 1),
];

/** Styles rewrite how a run is played, so each one costs something. One is offered per island. */
export interface StyleDef extends PerkDef {
  price: string;
}
const S = (id: string, icon: string, name: string, desc: string, price: string, apply?: PerkDef["apply"]): StyleDef => ({ ...P(id, "epic", icon, name, desc, 1, apply), price });

export const STYLES: readonly StyleDef[] = [
  S("glide", "wing", "Мотылёк", "Удерживай прыжок, чтобы парить. В парении +35% к темпу стрельбы", "−10% к здоровью", (s) => { s.glide = 1; s.hpMul *= 0.9; }),
  S("meteor", "meteor", "Падающий колокол", "Подкат в воздухе бросает вниз. Чем выше падение, тем шире удар о землю", "Падаешь быстрее", (s) => { s.grav += 0.15; }),
  S("skater", "skate", "Конькобежец", "Подкат не теряет скорость, слушается клавиш и морозит всё на пути", "−8% к бегу", (s) => { s.skate = 1; s.speed -= 0.08; }),
  S("ghost", "ghost", "Сквозняк", "Рывок длиннее на 60% и режет каждого, сквозь кого пройдёшь", "−1 рывок", (s) => { s.dashPow += 0.6; s.dashes = Math.max(1, s.dashes - 1); }),
  S("recoil", "rocket", "Живая отдача", "В воздухе каждый выстрел толкает тебя назад и бьёт на 35% сильнее", "−10% к урону на земле"),
  S("bastion", "fort", "Оплот", "Замри на полсекунды: +50% к темпу стрельбы, урон по тебе −40%", "−8% к бегу", (s) => { s.speed -= 0.08; }),
  S("berserk", "flame", "Огарок", "Чем меньше здоровья, тем ты злее: до +70% к урону и +25% к бегу", "Здоровье не растёт само вне боя"),
  S("duel", "duel", "Дуэль", "Каждое попадание подряд в одного врага: +5% к урону, до +75%", "Смена цели сбрасывает счёт"),
  S("juggler", "swap", "Жонглёр", "Смена оружия мгновенно заряжает его и даёт +50% к урону на 1,5 с", "Перезарядка на 40% дольше", (s) => { s.reload /= 1.4; }),
  { ...S("trickster", "swap", "Фокусник", "Каждый приём героя возвращает рывок и треть магазина", "Рывок копится на 25% дольше", (s) => { s.dashCd *= 1.25; }), art: "swap" },
  S("blood", "drop", "Масло из жил", "Заклинания можно читать без перезарядки за 14% здоровья", "Здоровье уходит, даже если промахнулся"),
  S("casings", "burst", "Дождь гильз", "Перезарядка выпускает волну. Чем пустее магазин, тем она сильнее", "−20% к магазину", (s) => { s.mag -= 0.2; }),
];
export const PERK_BY_ID: ReadonlyMap<string, PerkDef> = new Map([...PERKS, ...STYLES, ...ALL_BOONS].map((p) => [p.id, p]));

export type Build = Record<string, number>;

const DECKS: Record<PathId, readonly PerkDef[]> = Object.fromEntries(PATH_IDS.map((id) => [id, PERKS.filter((p) => p.path === id)])) as Record<PathId, PerkDef[]>;
/** Steps taken on a way, and all there are. */
export const stepsOf = (build: Build, id: PathId) => DECKS[id].reduce((a, p) => a + Math.min(p.max, build[p.id] ?? 0), 0);
export const lengthOf = (id: PathId) => DECKS[id].reduce((a, p) => a + p.max, 0);
/** The way the hero is on: begun and not walked to the end. */
export const pathOf = (build: Build): PathId | null => PATH_IDS.find((id) => stepsOf(build, id) > 0 && stepsOf(build, id) < lengthOf(id)) ?? null;

/** May this card be offered to such a build at all? */
export function fits(build: Build, p: PerkDef, cls: ClassId | null = null): boolean {
  if ((p.cls && p.cls !== cls) || (build[p.id] ?? 0) >= p.max) return false;
  if (!p.path) return true;
  const now = pathOf(build);
  if (now) return p.path === now && stepsOf(build, now) >= (p.need ?? 0);
  return PATHS[p.path].root === p.id;
}

/** One card of the pool by rarity: `floor` and luck lift it, a rarity that ran dry gives way to its neighbours. */
function draw(r: Rng, pool: readonly PerkDef[], luck: number, floor: Rarity): PerkDef | null {
  if (!pool.length) return null;
  const min = RARITIES.indexOf(floor);
  const weights = RARITIES.map((q, i) => (i < min ? 0 : RARITY[q].weight * (i === 0 ? 1 : 1 + luck * i)));
  let roll = r() * weights.reduce((a, b) => a + b, 0);
  let at = weights.findIndex((w) => (roll -= w) < 0);
  if (at < 0) at = min;
  for (const i of [at, at - 1, at + 1, at - 2, at + 2, at - 3, at + 3]) {
    // Class cards are few, so each counts three times: a build should lean on its ability.
    const deck = pool.filter((p) => p.rarity === RARITIES[i]).flatMap((p) => (p.cls ? [p, p, p] : [p]));
    if (deck.length) return deck[Math.floor(r() * deck.length)];
  }
  return null;
}

/**
 * What an offer holds. Before the first way, and after one is walked to the end: the first cards of ways, each of another element.
 * On a way: cards of that way alone. The last place always belongs to craft, once there is a way at all.
 */
export function rollPerks(r: Rng, build: Build, luck: number, count: number, floor: Rarity = "common", cls: ClassId | null = null): PerkDef[] {
  const out: PerkDef[] = [];
  const open = PERKS.filter((p) => fits(build, p, cls));
  const now = pathOf(build);
  const fresh = !PATH_IDS.some((id) => stepsOf(build, id) > 0);
  const craft = fresh ? 0 : Math.ceil(count / 3);
  while (out.length < count) {
    const free = open.filter((p) => !out.includes(p));
    const ways = free.filter((p) => p.path && (now || !out.some((o) => o.path && PATHS[o.path].element === PATHS[p.path as PathId].element)));
    const rest = free.filter((p) => !p.path);
    const first = out.length < count - craft ? ways : rest;
    const p = draw(r, first.length ? first : first === ways ? rest : ways, luck, floor);
    if (!p) break;
    out.push(p);
  }
  return out;
}

export function rollStyles(r: Rng, build: Build, count: number): StyleDef[] {
  const left = STYLES.filter((p) => !build[p.id]);
  const out: StyleDef[] = [];
  while (out.length < count && left.length) out.push(...left.splice(Math.floor(r() * left.length), 1));
  return out;
}
