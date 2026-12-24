import type { Stats } from "./perks";

export type ClassId = "gunner" | "runner" | "stoker" | "stargazer";

export interface ClassDef {
  id: ClassId;
  name: string;
  tag: string;
  desc: string;
  color: number;
  icon: string;
  /** Body of the keeper in the menu and for teammates: 1 is the ordinary build. */
  scale: number;
  traits: readonly string[];
  passive: { name: string; desc: string };
  skill: { name: string; desc: string; cd: number; icon: string };
  apply: (s: Stats) => void;
}

export const CLASSES: Record<ClassId, ClassDef> = {
  gunner: {
    id: "gunner", name: "Запальщик", tag: "Стрелок", color: 0xff8a3c, icon: "bullet", scale: 1,
    desc: "Не отпускает курок. Чем дольше бьёт, тем быстрее стреляет.",
    traits: ["+10% к урону", "+15% к магазину"],
    passive: { name: "Разогретый ствол", desc: "Каждое попадание копит жар, до 12. Единица жара: +2% к темпу стрельбы" },
    skill: { name: "Огненный шквал", desc: "5 секунд бесконечных патронов, +40% к темпу, пули поджигают", cd: 22, icon: "gunner" },
    apply: (s) => { s.dmg += 0.1; s.mag += 0.15; },
  },
  runner: {
    id: "runner", name: "Скороход", tag: "Налётчик", color: 0x5fe3d0, icon: "dash", scale: 0.94,
    desc: "Лёгкий и дерзкий. Скорость превращает в урон.",
    traits: ["+12% к бегу", "+1 прыжок в воздухе", "Высокий прыжок", "−20 здоровья"],
    passive: { name: "Попутный ветер", desc: "Чем быстрее движешься, тем больнее стреляешь, до +35%" },
    skill: { name: "Сквозной разряд", desc: "Молнией пролетаешь вперёд сквозь врагов. Каждый задетый ускоряет перезарядку", cd: 9, icon: "runner" },
    apply: (s) => { s.speed += 0.12; s.jumps += 1; s.jump += 0.1; s.maxHp -= 20; },
  },
  stoker: {
    id: "stoker", name: "Кочегар", tag: "Таран", color: 0xffc860, icon: "shield", scale: 1.1,
    desc: "Тяжёлый, как паровой котёл. Входит в толпу и остаётся там.",
    traits: ["+50 здоровья", "+40 щита", "Урон по тебе −10%", "Тяжёлый шаг"],
    passive: { name: "Паровой таран", desc: "Рывок сбивает врагов и наносит им урон" },
    skill: { name: "Обвал", desc: "Прыжок и удар о землю. Каждый задетый враг пополняет щит", cd: 13, icon: "stoker" },
    apply: (s) => { s.maxHp += 50; s.shield += 40; s.armor += 0.1; s.speed -= 0.06; s.grav += 0.12; },
  },
  stargazer: {
    id: "stargazer", name: "Звездочёт", tag: "Заклинатель", color: 0xb39bff, icon: "star", scale: 0.98,
    desc: "Читает небо, как расписание. Заклинания у него вместо пуль.",
    traits: ["+30% к силе заклинаний", "Заклинания готовы на 15% быстрее", "Плавное падение", "−15 здоровья"],
    passive: { name: "Заряд звезды", desc: "После заклинания 6 выстрелов несут его стихию и бьют на 40% сильнее" },
    skill: { name: "Созвездие", desc: "До семи врагов впереди получают по падающей звезде", cd: 17, icon: "stargazer" },
    apply: (s) => { s.spell += 0.3; s.spellCd *= 0.85; s.grav -= 0.15; s.maxHp -= 15; },
  },
};
export const CLASS_IDS = Object.keys(CLASSES) as ClassId[];
export const isClass = (v: unknown): v is ClassId => (CLASS_IDS as readonly unknown[]).includes(v);

export const HEAT_MAX = 12;
export const BARRAGE_TIME = 5;
export const STAR_SHOTS = 6;
