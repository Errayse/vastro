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

export type WeaponId = "revolver" | "smg" | "shotgun" | "rail" | "launcher" | "tesla" | "bow" | "flame" | "disc" | "needle"
  | "salute" | "spinner" | "match" | "hopper" | "swift" | "twins" | "cannon" | "mine" | "hammer" | "thread" | "pleiad" | "scythe"
  | "vein" | "maw" | "pupil";

export interface WeaponDef {
  id: WeaponId;
  name: string;
  tag: string;
  desc: string;
  kind: "hitscan" | "grenade" | "arc" | "arrow" | "cone" | "disc" | "needle" | "star" | "ball" | "mine" | "swift" | "beam" | "melee";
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
  /** Shots that follow one pull of the trigger. */
  burst?: number;
  /** Seconds of fire before the barrels reach full pace. */
  spin?: number;
  /** Walls a bullet may leave again. */
  bounce?: number;
  /** Found only in the abyss, and left there. */
  deep?: true;
  /** No magazine: every pull takes this share of all health, and every kill gives it back `bloodBack` times over. */
  blood?: number;
  /** Every kill fills the magazine and speeds the weapon up. Left hungry, it bites the hand. */
  hunger?: true;
  /** Damage gained from the dark inside the hero, up to this much, and how fast firing lets it in. */
  gloom?: number;
  model: string;
  length: number;
}
/** How many shots a kill pays for. */
export const BLOOD_BACK = 7;

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  revolver: {
    id: "revolver", name: "Искромёт", tag: "Револьвер",
    desc: "Любит точных. После пяти попаданий подряд шестая пуля бьёт в два с половиной раза сильнее и прошивает четверых.",
    kind: "hitscan", auto: false, dmg: 36, rpm: 340, mag: 8, reload: 1.05, spread: 0.003, pellets: 1,
    range: 120, falloff: 45, crit: 0.08, pierce: 0, aoe: 0, charge: 0, kick: 1, color: 0xffb45c, cost: 120,
    model: "w_revolver", length: 0.42,
  },
  smg: {
    id: "smg", name: "Шмель", tag: "Пистолет-пулемёт",
    desc: "Латунный улей. Каждое четырнадцатое попадание выпускает пчелу, и она сама находит врага.",
    kind: "hitscan", auto: true, dmg: 12, rpm: 880, mag: 44, reload: 1.35, spread: 0.018, pellets: 1,
    range: 80, falloff: 26, crit: 0.05, pierce: 0, aoe: 0, charge: 0, kick: 0.28, color: 0xffd34d, cost: 140,
    model: "w_smg", length: 0.6,
  },
  shotgun: {
    id: "shotgun", name: "Гром-труба", tag: "Дробовик",
    desc: "Очень громкий аргумент. Убийство в упор возвращает два патрона, а выстрел в воздухе толкает назад.",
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
    desc: "Топка на ремне. Уголь, попавший прямо во врага, рассыпается ещё на три.",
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

  salute: {
    id: "salute", name: "Салют", tag: "Залповая винтовка",
    desc: "Три выстрела на одно нажатие. Третий рвётся цветным огнём.",
    kind: "hitscan", auto: true, dmg: 26, rpm: 128, mag: 27, reload: 1.45, spread: 0.006, pellets: 1, burst: 3,
    range: 130, falloff: 50, crit: 0.1, pierce: 0, aoe: 2.4, charge: 0, kick: 0.6, color: 0xff9a4a, cost: 220,
    model: "w_salute", length: 0.75,
  },
  spinner: {
    id: "spinner", name: "Карусель", tag: "Картечница",
    desc: "Раскручивается, пока держишь огонь. Отпустишь, и разгон придётся начать заново.",
    kind: "hitscan", auto: true, dmg: 12, rpm: 1150, mag: 130, reload: 2.7, spread: 0.028, pellets: 1, spin: 1.5,
    range: 85, falloff: 24, crit: 0.04, pierce: 0, aoe: 0, charge: 0, kick: 0.24, color: 0xffd34d, cost: 520,
    model: "w_spinner", length: 0.95,
  },
  match: {
    id: "match", name: "Спичка", tag: "Сабля",
    desc: "Длинная и вспыльчивая. Чиркает, поджигает и падает на врага сверху.",
    kind: "melee", auto: true, dmg: 58, rpm: 150, mag: 1, reload: 0, spread: 0.95, pellets: 1,
    range: 3.6, falloff: 9, crit: 0.08, pierce: 5, aoe: 3.4, charge: 0, kick: 0.5, color: 0xff7a3c, cost: 180,
    model: "w_match", length: 0.95,
  },
  hopper: {
    id: "hopper", name: "Кузнечик", tag: "Прыгучий карабин",
    desc: "Пуля трижды скачет от стен к врагам и с каждым прыжком злее. Бить можно из-за угла.",
    kind: "hitscan", auto: true, dmg: 27, rpm: 290, mag: 16, reload: 1.25, spread: 0.005, pellets: 1, bounce: 3,
    range: 90, falloff: 60, crit: 0.08, pierce: 0, aoe: 0, charge: 0, kick: 0.7, color: 0x5fe3d0, cost: 260,
    model: "w_hopper", length: 0.7,
  },
  swift: {
    id: "swift", name: "Стриж", tag: "Возвратный клинок",
    desc: "Клинок режет всех по пути туда и обратно. Поймал: патрон вернулся.",
    kind: "swift", auto: true, dmg: 52, rpm: 150, mag: 4, reload: 1.5, spread: 0, pellets: 1,
    range: 26, falloff: 26, crit: 0.1, pierce: 99, aoe: 0, charge: 0, kick: 0.8, color: 0x7cf0dc, cost: 420,
    model: "w_swift", length: 0.7,
  },
  twins: {
    id: "twins", name: "Ножницы", tag: "Парные клинки",
    desc: "Быстрые и короткие. Не дают врагу отойти, а тебе упасть.",
    kind: "melee", auto: true, dmg: 31, rpm: 290, mag: 1, reload: 0, spread: 0.75, pellets: 1,
    range: 3.1, falloff: 9, crit: 0.18, pierce: 2, aoe: 0, charge: 0, kick: 0.25, color: 0x5fe3d0, cost: 180,
    model: "w_twins", length: 0.6,
  },
  cannon: {
    id: "cannon", name: "Паровоз", tag: "Ручная пушка",
    desc: "Чугунное ядро катится сквозь толпу и взрывается о стену.",
    kind: "ball", auto: true, dmg: 98, rpm: 78, mag: 4, reload: 1.9, spread: 0.004, pellets: 1,
    range: 90, falloff: 90, crit: 0.05, pierce: 99, aoe: 4.2, charge: 0, kick: 2.3, color: 0xffb45c, cost: 460,
    model: "w_cannon", length: 0.8,
  },
  mine: {
    id: "mine", name: "Закладка", tag: "Миномёт",
    desc: "Угольки липнут куда попало и ждут врага. Перезарядка взрывает все сразу.",
    kind: "mine", auto: true, dmg: 135, rpm: 125, mag: 6, reload: 1.7, spread: 0.004, pellets: 1,
    range: 60, falloff: 60, crit: 0.05, pierce: 0, aoe: 4.8, charge: 0, kick: 1.1, color: 0xff7a2e, cost: 400,
    model: "w_mine", length: 0.65,
  },
  hammer: {
    id: "hammer", name: "Паровой молот", tag: "Кувалда",
    desc: "Держи, чтобы набрать пар, и отпусти. Полный удар трясёт землю.",
    kind: "melee", auto: true, dmg: 150, rpm: 95, mag: 1, reload: 0, spread: 1.15, pellets: 1,
    range: 4, falloff: 9, crit: 0.05, pierce: 8, aoe: 4.6, charge: 0.6, kick: 1.6, color: 0xffc860, cost: 200,
    model: "w_hammer", length: 1.1,
  },
  thread: {
    id: "thread", name: "Веретено", tag: "Лучевая винтовка",
    desc: "Луч разгорается, пока держишь его на одном враге. До двух с половиной раз.",
    kind: "beam", auto: true, dmg: 8, rpm: 800, mag: 90, reload: 1.6, spread: 0, pellets: 1,
    range: 60, falloff: 60, crit: 0.05, pierce: 0, aoe: 0, charge: 0, kick: 0.05, color: 0xb98bff, cost: 360,
    model: "w_thread", length: 1,
  },
  pleiad: {
    id: "pleiad", name: "Плеяда", tag: "Звёздный жезл",
    desc: "Три звезды сами ищут цель и набирают силу в полёте. Стреляй издалека.",
    kind: "star", auto: true, dmg: 21, rpm: 135, mag: 12, reload: 1.5, spread: 0.16, pellets: 3,
    range: 90, falloff: 90, crit: 0.08, pierce: 0, aoe: 0, charge: 0, kick: 0.7, color: 0xffe9a0, cost: 440,
    model: "w_pleiad", length: 0.95,
  },
  scythe: {
    id: "scythe", name: "Месяц", tag: "Коса",
    desc: "Сначала собирает, потом жнёт. Каждый задетый враг приближает заклинания на четверть секунды.",
    kind: "melee", auto: true, dmg: 72, rpm: 112, mag: 1, reload: 0, spread: 1.4, pellets: 1,
    range: 4.4, falloff: 9, crit: 0.06, pierce: 10, aoe: 0, charge: 0, kick: 0.8, color: 0xb98bff, cost: 200,
    model: "w_scythe", length: 1.2,
  },
  vein: {
    id: "vein", name: "Кровосток", tag: "Винтовка на крови",
    desc: "Магазина нет: стреляет твоим здоровьем. Чем меньше его осталось, тем больнее. Убийство возвращает кровь.",
    kind: "hitscan", auto: true, dmg: 30, rpm: 400, mag: 1, reload: 0, spread: 0.007, pellets: 1, deep: true, blood: 0.011,
    range: 110, falloff: 45, crit: 0.1, pierce: 1, aoe: 0, charge: 0, kick: 0.6, color: 0xff3a4e, cost: 0,
    model: "w_vein", length: 0.95,
  },
  maw: {
    id: "maw", name: "Пасть", tag: "Живой дробовик",
    desc: "Кусает почти вплотную. Каждое убийство набивает её доверху и злит. Не кормить нельзя: укусит тебя.",
    kind: "hitscan", auto: true, dmg: 17, rpm: 120, mag: 5, reload: 2.3, spread: 0.1, pellets: 10, deep: true, hunger: true,
    range: 17, falloff: 6, crit: 0.06, pierce: 1, aoe: 0, charge: 0, kick: 1.9, color: 0x4fe6d8, cost: 0,
    model: "w_maw", length: 0.9,
  },
  pupil: {
    id: "pupil", name: "Зрачок", tag: "Глядящий луч",
    desc: "Луч прошивает всех на пути. Чем больше в тебе тьмы, тем он сильнее. Пока смотришь, тьма прибывает.",
    kind: "beam", auto: true, dmg: 8, rpm: 760, mag: 100, reload: 1.7, spread: 0, pellets: 1, deep: true, gloom: 1.8,
    range: 65, falloff: 65, crit: 0.06, pierce: 99, aoe: 0, charge: 0, kick: 0.05, color: 0xc07aff, cost: 0,
    model: "w_pupil", length: 1.1,
  },
};
export const WEAPON_IDS = Object.keys(WEAPONS) as WeaponId[];
/** Weapons one can own, and those the abyss lends. */
export const SHELF = WEAPON_IDS.filter((id) => !WEAPONS[id].deep);
export const DEEP_ARMS = WEAPON_IDS.filter((id) => WEAPONS[id].deep);

/** Shots that fly on their own: the drawing and the hits live in `Shots`. */
export const FLYING = ["arrow", "disc", "needle", "star", "ball", "mine", "swift"] as const;
export type FlyingKind = (typeof FLYING)[number];
export const isFlying = (k: string): k is FlyingKind => (FLYING as readonly string[]).includes(k);
