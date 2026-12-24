export type Element = "none" | "fire" | "frost" | "shock" | "void" | "light";
export const ELEMENTS: readonly Element[] = ["none", "fire", "frost", "shock", "void", "light"];

export const ELEMENT_COLOR: Record<Element, number> = {
  none: 0xffe2b0,
  fire: 0xff8a3c,
  frost: 0x8fe8ff,
  shock: 0xc69bff,
  void: 0xff5fd2,
  light: 0xffe9a0,
};

export type WeaponId = "revolver" | "smg" | "shotgun" | "rail" | "launcher" | "tesla" | "bow" | "flame" | "disc" | "needle";

export interface WeaponDef {
  id: WeaponId;
  name: string;
  tag: string;
  desc: string;
  kind: "hitscan" | "grenade" | "arc" | "arrow" | "cone" | "disc" | "needle";
  auto: boolean;
  dmg: number;
  rpm: number;
  mag: number;
  reload: number;
  /** Cone half-angle in radians. */
  spread: number;
  pellets: number;
  range: number;
  /** Damage starts to fall after this distance, down to 45% at `range`. */
  falloff: number;
  crit: number;
  pierce: number;
  aoe: number;
  /** Seconds the trigger must be held before the shot leaves. */
  charge: number;
  kick: number;
  color: number;
  cost: number;
  model: string;
  length: number;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  revolver: {
    id: "revolver", name: "Искромёт", tag: "Револьвер",
    desc: "Тяжёлый и честный. Попадания в маску бьют вдвойне больнее.",
    kind: "hitscan", auto: false, dmg: 36, rpm: 340, mag: 8, reload: 1.05, spread: 0.003, pellets: 1,
    range: 120, falloff: 45, crit: 0.08, pierce: 0, aoe: 0, charge: 0, kick: 1, color: 0xffb45c, cost: 120,
    model: "w_revolver", length: 0.42,
  },
  smg: {
    id: "smg", name: "Шмель", tag: "Пистолет-пулемёт",
    desc: "Латунный улей. Жужжит, пока барабан не опустеет.",
    kind: "hitscan", auto: true, dmg: 12, rpm: 880, mag: 44, reload: 1.35, spread: 0.018, pellets: 1,
    range: 80, falloff: 26, crit: 0.05, pierce: 0, aoe: 0, charge: 0, kick: 0.28, color: 0xffd34d, cost: 140,
    model: "w_smg", length: 0.6,
  },
  shotgun: {
    id: "shotgun", name: "Гром-труба", tag: "Дробовик",
    desc: "Три раструба и один очень громкий аргумент.",
    kind: "hitscan", auto: true, dmg: 11, rpm: 105, mag: 6, reload: 1.5, spread: 0.062, pellets: 11,
    range: 42, falloff: 11, crit: 0.05, pierce: 0, aoe: 0, charge: 0, kick: 2.1, color: 0xff9a5c, cost: 160,
    model: "w_shotgun", length: 0.75,
  },
  rail: {
    id: "rail", name: "Меридиан", tag: "Рельсовый луч",
    desc: "Удерживай, чтобы зарядить. Прошивает всех на линии.",
    kind: "hitscan", auto: true, dmg: 175, rpm: 90, mag: 5, reload: 1.55, spread: 0, pellets: 1,
    range: 200, falloff: 200, crit: 0.15, pierce: 99, aoe: 0, charge: 0.42, kick: 2.4, color: 0x7ef0ff, cost: 320,
    model: "w_rail", length: 1.15,
  },
  launcher: {
    id: "launcher", name: "Топка", tag: "Гранатомёт",
    desc: "Топка на ремне. Угли рвутся при касании.",
    kind: "grenade", auto: true, dmg: 105, rpm: 115, mag: 5, reload: 1.8, spread: 0.005, pellets: 1,
    range: 120, falloff: 120, crit: 0.05, pierce: 0, aoe: 5.2, charge: 0, kick: 1.7, color: 0xff7a2e, cost: 480,
    model: "w_launcher", length: 0.8,
  },
  tesla: {
    id: "tesla", name: "Камертон", tag: "Грозовое ружьё",
    desc: "Молния сама находит цель и прыгает по соседям.",
    kind: "arc", auto: true, dmg: 15, rpm: 520, mag: 56, reload: 1.6, spread: 0.2, pellets: 1,
    range: 26, falloff: 26, crit: 0.05, pierce: 3, aoe: 0, charge: 0, kick: 0.22, color: 0xc08bff, cost: 650,
    model: "w_tesla", length: 0.8,
  },
  bow: {
    id: "bow", name: "Комета", tag: "Самострел",
    desc: "Тяни дольше: полная тетива прошивает троих и взрывается хвостом.",
    kind: "arrow", auto: true, dmg: 118, rpm: 150, mag: 9, reload: 1.2, spread: 0, pellets: 1,
    range: 160, falloff: 160, crit: 0.12, pierce: 2, aoe: 3.4, charge: 0.55, kick: 1.1, color: 0x9ff0ff, cost: 260,
    model: "w_bow", length: 0.95,
  },
  flame: {
    id: "flame", name: "Дыхание", tag: "Огнемёт",
    desc: "Поток живого огня. Поджигает всех перед тобой, но только вблизи.",
    kind: "cone", auto: true, dmg: 8, rpm: 640, mag: 90, reload: 1.7, spread: 0.3, pellets: 1,
    range: 12.5, falloff: 7, crit: 0.03, pierce: 99, aoe: 0, charge: 0, kick: 0.08, color: 0xff7a2e, cost: 380,
    model: "w_flame", length: 0.75,
  },
  disc: {
    id: "disc", name: "Затменье", tag: "Дискомёт",
    desc: "Диск скачет от стены к стене и сам сворачивает к следующему врагу.",
    kind: "disc", auto: true, dmg: 62, rpm: 165, mag: 7, reload: 1.35, spread: 0.004, pellets: 1,
    range: 120, falloff: 120, crit: 0.1, pierce: 4, aoe: 0, charge: 0, kick: 0.9, color: 0xff8ad8, cost: 440,
    model: "w_disc", length: 0.75,
  },
  needle: {
    id: "needle", name: "Швея", tag: "Иглострел",
    desc: "Иглы летят за целью и копятся в ней. Восьмая взрывает все сразу.",
    kind: "needle", auto: true, dmg: 9, rpm: 620, mag: 40, reload: 1.45, spread: 0.035, pellets: 1,
    range: 70, falloff: 70, crit: 0.06, pierce: 0, aoe: 2.8, charge: 0, kick: 0.24, color: 0xb59bff, cost: 580,
    model: "w_needle", length: 0.65,
  },
};
export const WEAPON_IDS = Object.keys(WEAPONS) as WeaponId[];
