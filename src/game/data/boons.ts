import type { Rng } from "../core/util";
import type { PerkDef, Stats } from "./perks";

/** Gifts found only under the ground. The corrupted ones take as much as they give, until a font makes them clean. */
export type Tier = "corrupt" | "blessed" | "divine" | "deep";
export const TIER: Record<Tier, { name: string; color: string; lead: string }> = {
  corrupt: { name: "Скверна", color: "#c04dff", lead: "Огромная сила и расплата за неё. Свежая скверна не смывается: с ней придётся повоевать." },
  blessed: { name: "Благословение", color: "#8fe8ff", lead: "Тихая сила без расплаты." },
  deep: { name: "Дар глубины", color: "#7fe0ff", lead: "Он растёт только там, где темно. Наверху от него мало толку." },
  divine: { name: "Божественный дар", color: "#ffe9a0", lead: "Свет самой Вастро. Расплаты нет." },
};
export interface BoonDef extends PerkDef {
  tier: Tier;
  /** What a corrupted gift takes, in words. */
  price?: string;
  curse?: (s: Stats) => void;
}
type Turn = (s: Stats) => void;

const make = (tier: Tier, id: string, art: string, name: string, desc: string, gift: Turn, price?: string, curse?: Turn): BoonDef => ({
  id, art, icon: art, name, desc, tier, rarity: tier === "divine" ? "legendary" : "epic", max: 1,
  apply: (s) => { gift(s); curse?.(s); }, ...(price && { price }), ...(curse && { curse }),
});
const C = (id: string, art: string, name: string, desc: string, gift: Turn, price: string, curse: Turn) => ({ gift, def: make("corrupt", id, art, name, desc, gift, price, curse) });

const FOUL = [
  C("c_fever", "berserk", "Чёрная лихорадка", "+70% к урону оружия и заклинаний", (s) => { s.dmg += 0.7; s.spell += 0.7; },
    "Теряешь 1,5% здоровья в секунду, пока его больше четверти", (s) => { s.drain += 0.015; }),
  C("c_soul", "glass", "Треснувшая душа", "+35% к шансу крита, криты сильнее на 100%", (s) => { s.crit += 0.35; s.critMul += 1; },
    "Здоровья вдвое меньше", (s) => { s.hpMul *= 0.5; }),
  C("c_hunger", "sip", "Голод Тиши", "8% урона возвращаются здоровьем", (s) => { s.lifesteal += 0.08; },
    "Здоровье не растёт само, своего щита нет", (s) => { s.regenMul = 0; s.shieldMul = 0; }),
  C("c_iron", "t_iron", "Ржавая шкура", "+70 к здоровью, урон по тебе −25%", (s) => { s.maxHp += 70; s.taken *= 0.75; },
    "−25% к бегу и −1 рывок", (s) => { s.speed -= 0.25; s.dashes -= 1; }),
  C("c_swarm", "twin", "Рой в рукаве", "55% шанс выстрелить дважды, +50% к магазину", (s) => { s.multishot += 0.55; s.mag += 0.5; },
    "Перезарядка вдвое дольше", (s) => { s.reload /= 2; }),
  C("c_bowl", "well", "Пустая чаша", "+120% к силе заклинаний, они готовы на 40% раньше", (s) => { s.spell += 1.2; s.spellCd *= 0.6; },
    "Оружие бьёт на 45% слабее", (s) => { s.gun *= 0.55; s.melee *= 0.55; }),
  C("c_bone", "close", "Кость вместо руки", "+80% к ближнему урону, +25% к темпу ударов, удар лечит", (s) => { s.melee += 0.8; s.swing += 0.25; s.leech += 0.012; },
    "Стрельба слабее на 60%", (s) => { s.gun *= 0.4; }),
  C("c_wind", "ghost", "Чужой ветер", "+35% к бегу, +2 рывка, они копятся на 40% быстрее", (s) => { s.speed += 0.35; s.dashes += 2; s.dashCd *= 0.6; },
    "Урон по тебе +50%", (s) => { s.taken *= 1.5; }),
  C("c_heart", "shell", "Сердце наружу", "+150 к щиту, щит растёт вдвое быстрее", (s) => { s.shield += 150; s.shieldRate += 1; },
    "Здоровья втрое меньше", (s) => { s.hpMul *= 0.34; }),
  C("c_greed", "magnet", "Жадность мёртвых", "Редкие осколки попадаются намного чаще, +50% к опыту отряда", (s) => { s.luck += 1.6; s.xp += 0.5; },
    "Урон по тебе +30%, лечение вдвое слабее", (s) => { s.taken *= 1.3; s.heal *= 0.5; }),
  C("c_eye", "lens", "Глаз без века", "Тьма жжёт втрое слабее, +25% к урону оружия", (s) => { s.dark *= 0.34; s.dmg += 0.25; },
    "Лечение слабее на 60%", (s) => { s.heal *= 0.4; }),
  C("c_valve", "g_heat", "Сорванный вентиль", "+100% к силе умения, оно готово вдвое раньше", (s) => { s.skill += 1; s.skillCd *= 0.5; },
    "Заклинания готовы почти вдвое позже", (s) => { s.spellCd *= 1.8; }),
];

const GOOD: readonly BoonDef[] = [
  make("blessed", "b_warm", "ember", "Тёплая ладонь", "+45 к здоровью, +1,5 здоровья в секунду", (s) => { s.maxHp += 45; s.regen += 1.5; }),
  make("blessed", "b_lamp", "dome", "Лампа у сердца", "Тьма жжёт на 40% слабее, +35 к щиту", (s) => { s.dark *= 0.6; s.shield += 35; }),
  make("blessed", "b_edge", "powder", "Чистый порох", "+28% к урону оружия, +8% к шансу крита", (s) => { s.dmg += 0.28; s.crit += 0.08; }),
  make("blessed", "b_wing", "wing", "Перо из света", "+10% к бегу, +1 прыжок и +1 рывок", (s) => { s.speed += 0.1; s.jumps += 1; s.dashes += 1; }),
  make("blessed", "b_word", "echo", "Верное слово", "+35% к силе заклинаний, они готовы на 12% раньше", (s) => { s.spell += 0.35; s.spellCd *= 0.88; }),
  make("blessed", "b_skin", "bastion", "Целый фарфор", "Урон по тебе −15%", (s) => { s.taken *= 0.85; }),
  make("divine", "d_dawn", "shard", "Рассвет внутри", "+35% к урону, силе заклинаний, темпу стрельбы и ударов", (s) => { s.dmg += 0.35; s.spell += 0.35; s.fireRate += 0.35; s.swing += 0.35; }),
  make("divine", "d_aegis", "s_nova", "Покров Вастро", "+120 к щиту, он растёт вдвое быстрее. Урон по тебе −20%", (s) => { s.shield += 120; s.shieldRate += 1; s.taken *= 0.8; }),
  make("divine", "d_lumen", "falling", "Ходить по тьме", "Тьма жжёт впятеро слабее, +25% к бегу, +2 рывка", (s) => { s.dark *= 0.2; s.speed += 0.25; s.dashes += 2; }),
  make("divine", "d_hand", "storm", "Рука звонаря", "40% шанс выстрелить дважды, +20% к шансу крита", (s) => { s.multishot += 0.4; s.crit += 0.2; }),
  make("divine", "d_heart", "phoenix", "Второе сердце", "+50% ко всему здоровью, +5 здоровья в секунду", (s) => { s.hpMul *= 1.5; s.regen += 5; }),
  make("divine", "d_word", "orbit", "Имя звезды", "+90% к силе заклинаний и умения, они готовы на 30% раньше", (s) => { s.spell += 0.9; s.skill += 0.9; s.spellCd *= 0.7; s.skillCd *= 0.7; }),
];

/** Gifts of the abyss change what is worth doing there. Their work is done by the game itself: it looks them up by id. */
const DEEP: readonly BoonDef[] = [
  make("deep", "e_dive", "falling", "Нырок", "Первые 4 секунды вне света: +60% к урону", () => {}),
  make("deep", "e_eater", "ghost", "Едок тьмы", "Каждая секунда тьмы в тебе: +4% к урону. Отпускает она вдвое медленнее", () => {}),
  make("deep", "e_brink", "last", "Последняя спичка", "На краю урон растёт вдвое сильнее, темп стрельбы +25%", () => {}),
  make("deep", "e_butcher", "blast", "Мясник", "Добитый вблизи враг взрывается и ранит всех рядом", () => {}),
  make("deep", "e_pocket", "embers", "Горячие карманы", "Каждый уголь при тебе: +9% к урону. Отдать его Крохе или оставить себе?", () => {}),
  make("deep", "e_still", "mask", "Не дыши", "Пока стоишь на месте и не стреляешь, тьма не жжёт", () => {}),
  make("deep", "e_second", "phoenix", "Ещё не конец", "Раз за ярус смертельный удар оставляет тебя в живых и отбрасывает всех рядом", () => {}),
  make("deep", "e_dance", "dash", "Танец с факелом", "Рывок стряхивает с тебя 3 секунды тьмы", () => {}),
  make("deep", "e_heart", "duel", "Коллекционер", "Каждое сердце тьмы и каждый хозяин: +6% к урону и +8 к здоровью до конца рейса", () => {}),
  make("deep", "e_back", "bastion", "Спиной к огню", "Рядом с Крохой урон по тебе −30%, вдали от него +10%", () => {}),
  make("deep", "e_hound", "r_wind", "Гончая", "Убийство вне света лечит на 6% и возвращает рывок", () => {}),
  make("deep", "e_debt", "blood", "Долг крови", "Лишнее лечение от добивания становится щитом", () => {}),
];

const HOLY = "_holy";
/** A corrupted gift after the font: the same strength, nothing taken. */
export const holyOf = (id: string) => id + HOLY;
const CLEAN = FOUL.map(({ gift, def }) => make("divine", holyOf(def.id), def.art ?? def.icon, def.name, def.desc, gift));

export const BOONS: readonly BoonDef[] = [...FOUL.map((f) => f.def), ...GOOD, ...DEEP];
export const ALL_BOONS: readonly BoonDef[] = [...BOONS, ...CLEAN];
const BY_ID: ReadonlyMap<string, BoonDef> = new Map(ALL_BOONS.map((b) => [b.id, b]));
export const boonOf = (id: string) => BY_ID.get(id);

/** Three gifts of a kind that the hero does not carry yet, clean or not. */
export function rollBoons(r: Rng, build: Readonly<Record<string, number>>, tier: Tier, count = 3): BoonDef[] {
  const left = BOONS.filter((b) => b.tier === tier && !build[b.id] && !build[holyOf(b.id)]);
  const out: BoonDef[] = [];
  while (out.length < count && left.length) out.push(...left.splice(Math.floor(r() * left.length), 1));
  return out;
}

/** So many foes must fall before a font takes a gift: until then it is still fresh. */
export const FRESH = 40;
export const foulIn = (build: Readonly<Record<string, number>>): BoonDef[] => FOUL.map((f) => f.def).filter((b) => build[b.id]);
/** Sparks a font asks to keep the gift and drop the price: each next one costs more. */
export const holyPrice = (build: Readonly<Record<string, number>>, stage: number) =>
  Math.round(110 * (1 + stage * 0.35) * (1 + 0.6 * CLEAN.filter((b) => build[b.id]).length));
