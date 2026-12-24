import type { Rng } from "../core/util";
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
  hookCd: number;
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
}
export const baseStats = (): Stats => ({
  dmg: 1, fireRate: 1, reload: 1, mag: 1, crit: 0, critMul: 2, maxHp: 120, hpMul: 1, regen: 0, armor: 0, shield: 0,
  speed: 1, jumps: 2, dashes: 2, dashCd: 1, hookCd: 1, spell: 1, spellCd: 1, lifesteal: 0, aoe: 1, xp: 1, luck: 0,
  burn: 0, frost: 0, shock: 0, multishot: 0, jump: 1, grav: 1, dashPow: 1, skill: 1, skillCd: 1, glide: 0, skate: 0,
});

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
}

const P = (
  id: string, rarity: Rarity, icon: string, name: string, desc: string, max: number, apply?: PerkDef["apply"],
): PerkDef => ({ id, rarity, icon, name, desc, max, apply });
const C = (cls: ClassId, ...a: Parameters<typeof P>): PerkDef => ({ ...P(...a), cls });

export const PERKS: readonly PerkDef[] = [
  P("powder", "common", "bullet", "Горячий порох", "+14% к урону оружия", 9, (s, n) => { s.dmg += 0.14 * n; }),
  P("hands", "common", "hand", "Быстрые пальцы", "+18% к скорости перезарядки, +5% к темпу стрельбы", 6, (s, n) => { s.reload += 0.18 * n; s.fireRate += 0.05 * n; }),
  P("oil", "common", "gear", "Смазанный механизм", "+12% к темпу стрельбы", 8, (s, n) => { s.fireRate += 0.12 * n; }),
  P("porcelain", "common", "heart", "Толстый фарфор", "+25 к здоровью", 9, (s, n) => { s.maxHp += 25 * n; }),
  P("step", "common", "boot", "Лёгкий шаг", "+8% к скорости бега", 5, (s, n) => { s.speed += 0.08 * n; }),
  P("lens", "common", "eye", "Точная линза", "+7% к шансу крита", 8, (s, n) => { s.crit += 0.07 * n; }),
  P("wick", "common", "flame", "Длинный фитиль", "+15% к силе заклинаний", 8, (s, n) => { s.spell += 0.15 * n; }),
  P("spring", "common", "clock", "Заводная пружина", "Заклинания восстанавливаются на 10% быстрее", 6, (s, n) => { s.spellCd *= 0.9 ** n; }),
  P("drum", "common", "drum", "Глубокий барабан", "+25% к магазину", 5, (s, n) => { s.mag += 0.25 * n; }),
  P("ember", "common", "heart", "Тлеющее сердце", "+0,9 здоровья в секунду", 6, (s, n) => { s.regen += 0.9 * n; }),
  P("magnet", "common", "moon", "Лунный магнит", "+15% к общему опыту отряда за твои убийства", 4, (s, n) => { s.xp += 0.15 * n; }),
  P("hot", "common", "flame", "Калёные пули", "12% шанс поджечь врага выстрелом", 5, (s, n) => { s.burn += 0.12 * n; }),
  P("rime", "common", "frost", "Иней на гильзах", "10% шанс заморозить выстрелом", 5, (s, n) => { s.frost += 0.1 * n; }),
  P("static", "common", "bolt", "Статика", "12% шанс наэлектризовать выстрелом", 5, (s, n) => { s.shock += 0.12 * n; }),

  P("dash", "rare", "dash", "Запасной рывок", "+1 рывок и на 10% быстрее восстановление", 3, (s, n) => { s.dashes += n; s.dashCd *= 0.9 ** n; }),
  P("wing", "rare", "wing", "Крыло мотылька", "+1 прыжок в воздухе", 3, (s, n) => { s.jumps += n; }),
  P("ricochet", "rare", "ricochet", "Рикошет", "Пули отскакивают в соседнего врага за 45% урона", 3),
  P("sip", "rare", "drop", "Глоток света", "3% урона возвращаются здоровьем", 3, (s, n) => { s.lifesteal += 0.03 * n; }),
  P("popcorn", "rare", "burst", "Цепная реакция", "25% шанс, что убитый враг взорвётся", 4),
  P("falling", "rare", "star", "Падающая звезда", "+35% к урону, пока ты в воздухе", 3),
  P("slideload", "rare", "boot", "Подкат стрелка", "Подкат заряжает 40% магазина", 2),
  P("trail", "rare", "flame", "Огненный след", "Рывок взрывается огнём", 3),
  P("mask", "rare", "mask", "Охотник за масками", "Криты сильнее на 45%", 4, (s, n) => { s.critMul += 0.45 * n; }),
  P("glass", "rare", "glass", "Хрупкое пламя", "+40% к урону, −18% к здоровью", 3, (s, n) => { s.dmg += 0.4 * n; s.hpMul *= 0.82 ** n; }),
  P("shell", "rare", "shield", "Световая скорлупа", "+35 к щиту. Щит растёт вне боя", 4, (s, n) => { s.shield += 35 * n; }),
  P("close", "rare", "hand", "Лицом к лицу", "+28% к урону ближе 9 метров", 3),
  P("far", "rare", "eye", "Дальний свет", "+28% к урону дальше 24 метров", 3),
  P("harvest", "rare", "clock", "Жатва искр", "Убийство сокращает перезарядку заклинаний на 0,5 с", 3),
  P("thorns", "rare", "glass", "Осколочный фарфор", "Получив удар, взрываешься осколками", 3),
  P("hook", "rare", "hook", "Цепкий гарпун", "Гарпун готов вдвое чаще, после зацепа +30% к урону на 2,5 с", 2, (s, n) => { s.hookCd *= 0.5 ** n; }),
  P("blast", "rare", "burst", "Широкий круг", "+22% к радиусу взрывов и заклинаний", 4, (s, n) => { s.aoe += 0.22 * n; }),

  P("twin", "epic", "bullet", "Двойное эхо", "30% шанс выстрелить дважды", 3, (s, n) => { s.multishot += 0.3 * n; }),
  P("nova", "epic", "burst", "Сверхновая", "Каждое 12-е попадание взрывается", 3),
  P("breath", "epic", "dash", "Задержать дыхание", "После рывка +45% к темпу стрельбы на 2,5 с", 2),
  P("phoenix", "epic", "wing", "Феникс", "Раз за остров встаёшь после смертельного удара", 1),
  P("alchemy", "epic", "flask", "Алхимик", "Стихийные реакции вдвое сильнее", 2),
  P("snuffer", "epic", "mask", "Гасильник", "Враги с запасом здоровья ниже 14% гаснут сразу", 1),
  P("echo", "epic", "clock", "Эхо", "35% шанс, что заклинание не уйдёт в перезарядку", 2),
  P("storm", "epic", "bolt", "Живая гроза", "Криты бьют молнией по трём врагам рядом", 3),

  P("shard", "legendary", "sun", "Осколок Вастро", "+35% к урону, силе заклинаний и темпу стрельбы", 2, (s, n) => { s.dmg += 0.35 * n; s.spell += 0.35 * n; s.fireRate += 0.35 * n; }),
  P("orbit", "legendary", "orbit", "Орбита", "Три огненных ядра кружат рядом и жгут врагов", 2),
  P("last", "legendary", "bullet", "Последняя искра", "Последний патрон в магазине бьёт впятеро сильнее", 1),
  P("perpetual", "legendary", "gear", "Вечный двигатель", "Каждое убийство даёт +0,6% к урону до конца забега (до 120%)", 1),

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
  S("harpoon", "hook", "Гарпунщик", "Притянись к врагу и ударь ногами. Удар возвращает гарпун", "Рывок копится на 25% дольше", (s) => { s.dashCd *= 1.25; }),
  S("blood", "drop", "Масло из жил", "Заклинания можно читать без перезарядки за 14% здоровья", "Здоровье уходит, даже если промахнулся"),
  S("casings", "burst", "Дождь гильз", "Перезарядка выпускает волну. Чем пустее магазин, тем она сильнее", "−20% к магазину", (s) => { s.mag -= 0.2; }),
];
export const PERK_BY_ID: ReadonlyMap<string, PerkDef> = new Map([...PERKS, ...STYLES].map((p) => [p.id, p]));

export type Build = Record<string, number>;

export function rollPerks(r: Rng, build: Build, luck: number, count: number, floor: Rarity = "common", cls: ClassId | null = null): PerkDef[] {
  const out: PerkDef[] = [];
  const minIdx = RARITIES.indexOf(floor);
  for (let i = 0; i < count; i++) {
    const weights = RARITIES.map((q, idx) => (idx < minIdx ? 0 : RARITY[q].weight * (idx === 0 ? 1 : 1 + luck * idx)));
    let roll = r() * weights.reduce((a, b) => a + b, 0);
    let idx = weights.findIndex((w) => (roll -= w) < 0);
    if (idx < 0) idx = minIdx;
    let pool: PerkDef[] = [];
    // A rarity can run dry late in a run: fall to the neighbours before giving up.
    for (const tryIdx of [idx, idx - 1, idx + 1, idx - 2, idx + 2, idx - 3, idx + 3]) {
      const q = RARITIES[tryIdx];
      if (!q) continue;
      pool = PERKS.filter((p) => p.rarity === q && (!p.cls || p.cls === cls) && (build[p.id] ?? 0) < p.max && !out.includes(p));
      if (pool.length) break;
    }
    // Class cards are few, so each counts three times: a build should lean on its ability.
    const deck = pool.flatMap((p) => (p.cls ? [p, p, p] : [p]));
    if (deck.length) out.push(deck[Math.floor(r() * deck.length)]);
  }
  return out;
}

export function rollStyles(r: Rng, build: Build, count: number): StyleDef[] {
  const left = STYLES.filter((p) => !build[p.id]);
  const out: StyleDef[] = [];
  while (out.length < count && left.length) out.push(...left.splice(Math.floor(r() * left.length), 1));
  return out;
}
