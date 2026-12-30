import type { Stats } from "./perks";
import type { SpellId } from "./spells";
import type { WeaponId } from "./weapons";

export type ClassId = "gunner" | "runner" | "stoker" | "stargazer";

export interface Kit {
  w: [WeaponId, WeaponId];
  s: [SpellId, SpellId];
}

export interface ClassDef {
  id: ClassId;
  name: string;
  tag: string;
  desc: string;
  color: number;
  icon: string;
  /** Lamps out of five: health, speed, weapons, spells. */
  gauge: readonly [number, number, number, number];
  traits: readonly string[];
  /** Free for this class from the first run; the weapons also hit harder in its hands. */
  kit: Kit;
  /** Everything else made for these hands: bought, but with the same bonus. The last one is a blade. */
  arms: readonly [WeaponId, WeaponId, WeaponId];
  passive: { name: string; desc: string };
  skill: { name: string; desc: string; cd: number; icon: string };
  /** The right button. `cd` 0: it is held for as long as it lasts. */
  trick: { name: string; desc: string; cd: number; art: string };
  apply: (s: Stats) => void;
}

export const CLASSES: Record<ClassId, ClassDef> = {
  gunner: {
    id: "gunner", name: "Запальщик", tag: "Стрелок", color: 0xff8a3c, icon: "bullet", gauge: [3, 3, 5, 2],
    desc: "Не отпускает курок. Чем дольше бьёт, тем быстрее стреляет.",
    kit: { w: ["revolver", "smg"], s: ["fire", "chain"] },
    arms: ["salute", "spinner", "match"],
    traits: ["+10% к урону", "+15% к магазину"],
    passive: { name: "Разогретый ствол", desc: "Каждое попадание копит жар, до 12. Единица жара: +2% к темпу стрельбы" },
    skill: { name: "Огненный шквал", desc: "5 секунд бесконечных патронов, +40% к темпу, пули поджигают", cd: 22, icon: "gunner" },
    trick: { name: "Выхлоп", desc: "Весь накопленный жар уходит одним горящим снарядом: больше жара, сильнее взрыв. Полный жар ещё и заряжает оружие", cd: 5, art: "g_chain" },
    apply: (s) => { s.dmg += 0.1; s.mag += 0.15; },
  },
  runner: {
    id: "runner", name: "Скороход", tag: "Налётчик", color: 0x5fe3d0, icon: "dash", gauge: [2, 5, 4, 2],
    desc: "Лёгкий и дерзкий. Скорость превращает в урон.",
    kit: { w: ["needle", "disc"], s: ["chain", "frost"] },
    arms: ["hopper", "swift", "twins"],
    traits: ["+12% к бегу", "+1 прыжок в воздухе", "Высокий прыжок", "−20 здоровья"],
    passive: { name: "Попутный ветер", desc: "Чем быстрее движешься, тем больнее стреляешь, до +35%" },
    skill: { name: "Сквозной разряд", desc: "Молнией пролетаешь вперёд сквозь врагов. Каждый задетый ускоряет перезарядку", cd: 9, icon: "runner" },
    trick: { name: "Перо", desc: "Метательное перо застревает во враге или в стене. Нажми ещё раз и окажешься рядом: враг получит сильный удар, а рывок вернётся", cd: 6, art: "ghost" },
    apply: (s) => { s.speed += 0.12; s.jumps += 1; s.jump += 0.1; s.maxHp -= 20; },
  },
  stoker: {
    id: "stoker", name: "Кочегар", tag: "Таран", color: 0xffc860, icon: "shield", gauge: [5, 2, 4, 2],
    desc: "Тяжёлый, как паровой котёл. Входит в толпу и остаётся там.",
    kit: { w: ["shotgun", "flame"], s: ["fire", "dome"] },
    arms: ["cannon", "mine", "hammer"],
    traits: ["+50 здоровья", "+40 щита", "Урон по тебе −10%", "Тяжёлый шаг"],
    passive: { name: "Паровой таран", desc: "Рывок сбивает врагов и наносит им урон" },
    skill: { name: "Обвал", desc: "Прыжок и удар о землю. Каждый задетый враг пополняет щит", cd: 13, icon: "stoker" },
    trick: { name: "Заслонка", desc: "Держи, чтобы закрыться котельной дверцей от всего, что летит спереди. Отпусти, и принятый урон выйдет струёй пара. Поднял в последний миг: пара вдвое больше", cd: 0, art: "bastion" },
    apply: (s) => { s.maxHp += 50; s.shield += 40; s.armor += 0.1; s.speed -= 0.06; s.grav += 0.12; },
  },
  stargazer: {
    id: "stargazer", name: "Звездочёт", tag: "Заклинатель", color: 0xb39bff, icon: "star", gauge: [2, 3, 3, 5],
    desc: "Читает небо, как расписание. Заклинания у него вместо пуль.",
    kit: { w: ["bow", "rail"], s: ["well", "swarm"] },
    arms: ["thread", "pleiad", "scythe"],
    traits: ["+30% к силе заклинаний", "Заклинания готовы на 15% быстрее", "Плавное падение", "−15 здоровья"],
    passive: { name: "Заряд звезды", desc: "После заклинания 6 выстрелов несут его стихию и бьют на 40% сильнее" },
    skill: { name: "Созвездие", desc: "До семи врагов впереди получают по падающей звезде", cd: 17, icon: "stargazer" },
    trick: { name: "Двойник", desc: "Вешает звезду на 6 с. Она повторяет почти половину каждого твоего попадания по ближайшему к ней врагу. Нажми ещё раз, и звезда упадёт взрывом", cd: 7, art: "s_charge" },
    apply: (s) => { s.spell += 0.3; s.spellCd *= 0.85; s.grav -= 0.15; s.maxHp -= 15; },
  },
};
export const CLASS_IDS = Object.keys(CLASSES) as ClassId[];
export const isClass = (v: unknown): v is ClassId => (CLASS_IDS as readonly unknown[]).includes(v);

/** Extra damage of a weapon in the hands it was made for. */
export const NATIVE = 0.1;
export const HEAT_MAX = 12;
export const BARRAGE_TIME = 5;
export const STAR_SHOTS = 6;
