import { CLASS_IDS, CLASSES, type ClassId } from "./classes";
import { MODS, type Mods, type Stats } from "./perks";

// ------------------------------------------------------------------ roots: bought once for the whole workshop, with embers

export type UpgradeId = "purse" | "luck" | "reroll" | "kit" | "spare";
export type Upgrades = Partial<Record<UpgradeId, number>>;

export interface UpgradeDef {
  id: UpgradeId;
  art: string;
  name: string;
  desc: string;
  max: number;
  cost: (level: number) => number;
  value: (level: number) => string;
  apply?: (s: Stats, level: number) => void;
}
const curve = (base: number, k: number) => (l: number) => Math.round((base * k ** l) / 5) * 5;

export const UPGRADES: readonly UpgradeDef[] = [
  { id: "purse", art: "sip", name: "Кошель искр", desc: "Искры в начале забега", max: 5, cost: curve(50, 1.5), value: (l) => `${l * 25} искр на старте` },
  { id: "luck", art: "magnet", name: "Счастливый жетон", desc: "Редкие осколки попадаются чаще", max: 5, cost: curve(70, 1.55), value: (l) => `+${l * 12}% удачи`, apply: (s, l) => { s.luck += l * 0.12; } },
  { id: "reroll", art: "swap", name: "Второй взгляд", desc: "Перебросы карт за забег", max: 4, cost: curve(80, 1.7), value: (l) => `${1 + l} за забег` },
  { id: "spare", art: "wick", name: "Запасной фитиль", desc: "Встать после падения без помощи", max: 2, cost: (l) => [160, 480][l] ?? 480, value: (l) => `${1 + l} за забег` },
  { id: "kit", art: "tram", name: "Дорожный сундучок", desc: "Забег начинается с выбора осколка редкостью от Пламени", max: 1, cost: () => 260, value: () => "Работает" },
];

// ------------------------------------------------------------------ the tree: one web for everybody, paid with points of the player's level

export type Branch = "fire" | "wind" | "star" | "body" | "fist";
export const BRANCHES: Record<Branch, { name: string; about: string; color: string }> = {
  fire: { name: "Пламя", about: "стрельба и криты", color: "#ff9a5c" },
  wind: { name: "Ветер", about: "скорость и полёт", color: "#7cf0dc" },
  star: { name: "Звёзды", about: "заклинания и стихии", color: "#c9a2ff" },
  body: { name: "Фарфор", about: "здоровье и щит", color: "#f4ecde" },
  fist: { name: "Кулак", about: "ближний бой", color: "#ff7d8e" },
};
export const BRANCH_IDS = Object.keys(BRANCHES) as Branch[];

/** Rules that numbers cannot express; `Skills` and `Combat` ask for them by name. */
export type Flag =
  | "opener" | "rage" | "thrift" | "gust" | "dodge" | "airborne" | "resonance" | "second" | "thaw" | "riposte" | "wall" | "chase"
  | "storm" | "frenzy" | `${ClassId}_${"a" | "b" | "c"}`;

export interface NodeDef {
  id: string;
  kind: "small" | "notable" | "keystone" | "craft";
  branch: Branch;
  /** Place on the web: the centre is 0, the rim is about 85 up and `WIDE` times as far sideways. */
  x: number;
  y: number;
  art: string;
  name: string;
  mods: Mods;
  /** What the mods do not say. */
  text?: string;
  flag?: Flag;
  /** Seen and taken only by this class. */
  cls?: ClassId;
}

type Small = readonly [name: string, art: string, mods: Mods];
type Big = readonly [id: string, name: string, art: string, mods: Mods, text?: string, flag?: Flag];
/** A road of two nodes, a loop of two, the notable behind it. Side arms go one notable further. */
interface Arm {
  road: Small;
  loop: Small;
  n: Big;
}
interface Side extends Arm {
  far: Small;
  n2: Big;
}
interface Sector {
  ring: Small;
  l: Side;
  m: Arm;
  r: Side;
  rim: readonly [Small, Small];
  ks: readonly [Big, Big];
  /** The notable on the outer edge, straight ahead. */
  crown: Big;
  /** Joins this branch with the next one, and the notable that belongs to both. */
  bridge: Small;
  gate: Big;
}

const WEB: Record<Branch, Sector> = {
  fire: {
    ring: ["Калибровка", "g_heat", { dmg: 0.04 }],
    l: {
      road: ["Прищур", "lens", { crit: 0.03 }],
      loop: ["Острая искра", "lens", { critMul: 0.12 }],
      n: ["fire_hand", "Твёрдая рука", "lens", { crit: 0.08, critMul: 0.25 }],
      far: ["Холодный расчёт", "far", { crit: 0.03, gun: 0.03 }],
      n2: ["fire_opener", "Первый выстрел", "far", { crit: 0.04 }, "+40% к урону по врагам, у которых больше 90% здоровья", "opener"],
    },
    m: {
      road: ["Горячий ствол", "powder", { gun: 0.06 }],
      loop: ["Лёгкий спуск", "oil", { rate: 0.04 }],
      n: ["fire_rage", "Кураж", "berserk", { gun: 0.1 }, "Убийство даёт +20% к темпу на 2,5 с", "rage"],
    },
    r: {
      road: ["Глубокие карманы", "drum", { mag: 0.08 }],
      loop: ["Ловкие пальцы", "hands", { reload: 0.08 }],
      n: ["fire_thrift", "Бережливый затвор", "oil", { mag: 0.1 }, "Пятая часть выстрелов не тратит патрон", "thrift"],
      far: ["Смазка", "oil", { rate: 0.04, reload: 0.04 }],
      n2: ["fire_twin", "Двойной заряд", "twin", { multi: 0.18 }],
    },
    rim: [["Белый жар", "g_heat", { dmg: 0.05 }], ["Белый жар", "g_heat", { dmg: 0.05 }]],
    ks: [
      ["ks_verdict", "Приговор", "mask", { crit: 0.12, critMul: 0.6, noncrit: -0.4 }],
      ["ks_glass", "Стеклянная душа", "glass", { more: 0.4, hpPct: -0.45, shieldMul: -1 }],
    ],
    crown: ["fire_white", "Добела", "g_chain", { gun: 0.08, critMul: 0.15 }],
    bridge: ["Стрельба на бегу", "step", { gun: 0.06, speed: 0.02 }],
    gate: ["gate_fire", "С разбега", "step", { rate: 0.06, speed: 0.04 }],
  },
  wind: {
    ring: ["Лёгкие шарниры", "step", { speed: 0.02 }],
    l: {
      road: ["Пружина в пятке", "step", { speed: 0.025 }],
      loop: ["На бегу", "recoil", { gun: 0.05 }],
      n: ["wind_run", "Беглый огонь", "skater", { speed: 0.05, dmg: 0.15 }],
      far: ["Второй вдох", "breath", { rate: 0.03, speed: 0.015 }],
      n2: ["wind_gust", "Порыв", "breath", { dashCd: 0.08 }, "После рывка +30% к темпу на 2 с", "gust"],
    },
    m: {
      road: ["Тугая пружина", "dash", { dashCd: 0.07 }],
      loop: ["Разбег", "dash", { dashCd: 0.05, speed: 0.015 }],
      n: ["wind_dodge", "Перехват", "ghost", { dashes: 1 }, "Рывок сквозь снаряд возвращается, а следующие 2 с +30% к урону", "dodge"],
    },
    r: {
      road: ["Крыло", "wing", { jump: 0.04 }],
      loop: ["Ловкость рук", "hands", { trickCd: 0.05 }],
      n: ["wind_heels", "Пружинные пятки", "wing", { jumps: 1, jump: 0.05 }],
      far: ["Сквозняк", "glide", { speed: 0.02, dmg: 0.03 }],
      n2: ["wind_air", "Невесомость", "falling", { trickCd: 0.1 }, "+30% к урону в воздухе", "airborne"],
    },
    rim: [["Попутный ветер", "pass_runner", { speed: 0.02, dmg: 0.04 }], ["Попутный ветер", "pass_runner", { speed: 0.02, dmg: 0.04 }]],
    ks: [
      ["ks_storm", "Вечное движение", "trail", {}, "До +60% к урону на полной скорости, но −30%, пока стоишь", "storm"],
      ["ks_feather", "Без якоря", "glide", { dashes: 1, jumps: 1, speed: 0.12, taken: 0.25 }],
    ],
    crown: ["wind_spring", "Полный завод", "dash", { dashCd: 0.12, reload: 0.12 }],
    bridge: ["Лёгкий жест", "spring", { spellCd: 0.03, speed: 0.015 }],
    gate: ["gate_wind", "Лёгкая рука", "echo", { spellCd: 0.06, dashCd: 0.08 }],
  },
  star: {
    ring: ["Чистое масло", "shard", { spell: 0.05 }],
    l: {
      road: ["Калёная пуля", "hot", { elem: 0.02 }],
      loop: ["Искрящий порох", "static", { elem: 0.02, gun: 0.02 }],
      n: ["star_tide", "Три стихии", "alchemy", { elem: 0.07 }],
      far: ["Тонкая настройка", "echo", { spellCd: 0.03, mag: 0.05 }],
      n2: ["star_resonance", "Резонанс", "nova", { spell: 0.08 }, "Заклинание сразу заряжает оружие в руках", "resonance"],
    },
    m: {
      road: ["Яркий фитиль", "wick", { spell: 0.07 }],
      loop: ["Долгое эхо", "echo", { spell: 0.07 }],
      n: ["star_clear", "Ясный свет", "shard", { spell: 0.35 }],
    },
    r: {
      road: ["Ровный пульс", "spring", { spellCd: 0.04 }],
      loop: ["Размах", "blast", { aoe: 0.05 }],
      n: ["star_breath", "Ровное дыхание", "spring", { spellCd: 0.18 }],
      far: ["Глубокая линза", "blast", { aoe: 0.04, spell: 0.04 }],
      n2: ["star_wide", "Широкий жест", "blast", { aoe: 0.15, skill: 0.15, skillCd: 0.1 }],
    },
    rim: [["Звёздная карта", "orbit", { spell: 0.06, skill: 0.04 }], ["Звёздная карта", "orbit", { spell: 0.06, skill: 0.04 }]],
    ks: [
      ["ks_steel", "Звёздная сталь", "seal_light", { attune: 0.6, spellCd: -0.35 }],
      ["ks_mind", "Чистый разум", "s_charge", { spellCd: 0.4, moreSpell: 0.5, moreDmg: -0.35 }],
    ],
    crown: ["star_full", "Полная луна", "s_nova", { spell: 0.1, spellCd: 0.05 }],
    bridge: ["Световая плёнка", "shell", { shield: 6, spell: 0.03 }],
    gate: ["gate_star", "Тёплая звезда", "orbit", { shield: 16, spell: 0.08 }],
  },
  body: {
    ring: ["Обжиг", "porcelain", { hp: 9 }],
    l: {
      road: ["Скорлупа", "shell", { shield: 8 }],
      loop: ["Тёплый свет", "shell", { shield: 6, shieldRate: 0.1 }],
      n: ["body_shell", "Световой панцирь", "dome", { shield: 24, shieldRate: 0.5 }],
      far: ["Двойное дно", "shell", { shield: 8, hp: 5 }],
      n2: ["body_second", "Упрямый огонёк", "shell", { hp: 10 }, "При здоровье ниже 30% получаешь щит на 45% здоровья. Раз в 45 с", "second"],
    },
    m: {
      road: ["Толстые стенки", "porcelain", { hp: 10 }],
      loop: ["Плотная глина", "porcelain", { hp: 8, regen: 0.3 }],
      n: ["body_kiln", "Двойной обжиг", "porcelain", { hp: 12, hpPct: 0.08 }],
    },
    r: {
      road: ["Тёплый контур", "ember", { regen: 0.4 }],
      loop: ["Накладка", "t_iron", { armor: 0.02 }],
      n: ["body_plates", "Латунные накладки", "t_iron", { armor: 0.05, hp: 8 }],
      far: ["Заклёпки", "t_iron", { armor: 0.015, hp: 6 }],
      n2: ["body_thaw", "Чужое тепло", "ember", { regen: 0.5 }, "Убийство лечит на 3% здоровья", "thaw"],
    },
    rim: [["Прочная форма", "bastion", { hp: 6, armor: 0.01 }], ["Прочная форма", "bastion", { hp: 6, armor: 0.01 }]],
    ks: [
      ["ks_weight", "Вес фарфора", "t_quake", { weight: 0.03, rate: -0.15 }],
      ["ks_iron", "Чугунная статуя", "bastion", { taken: -0.18, speed: -0.12, dashes: -1 }],
    ],
    crown: ["body_glaze", "Вторая глазурь", "bastion", { hp: 16, regen: 0.6 }],
    bridge: ["Стойка", "t_ram", { hp: 8, melee: 0.05 }],
    gate: ["gate_body", "Живая крепость", "t_ram", { hp: 10, melee: 0.08 }],
  },
  fist: {
    ring: ["Крепкая хватка", "hands", { melee: 0.04, hp: 3 }],
    l: {
      road: ["Глухая защита", "thorns", { guard: 0.12 }],
      loop: ["Опора", "t_ram", { guard: 0.1, armor: 0.015 }],
      n: ["fist_riposte", "Ответный удар", "duel", { guard: 0.18 }, "Получил урон: следующий ближний удар вдвое сильнее", "riposte"],
      far: ["Плечом вперёд", "t_ram", { hp: 7, melee: 0.05 }],
      n2: ["fist_wall", "Лицом к лицу", "close", { hp: 10 }, "Урон по тебе −15%, пока враг ближе 6 метров", "wall"],
    },
    m: {
      road: ["Замах", "hands", { melee: 0.07 }],
      loop: ["Длинный шаг", "step", { reach: 0.06, melee: 0.03 }],
      n: ["fist_heavy", "Тяжёлая рука", "t_quake", { melee: 0.18, reach: 0.08 }],
    },
    r: {
      road: ["Быстрая кисть", "swap", { swing: 0.05 }],
      loop: ["Заточка", "ghost", { melee: 0.03, crit: 0.02 }],
      n: ["fist_leech", "Жадный клинок", "blood", { leech: 0.004, swing: 0.05 }],
      far: ["Не останавливаться", "swap", { swing: 0.04, speed: 0.015 }],
      n2: ["fist_chase", "Без передышки", "r_reset", { melee: 0.08 }, "Убийство вблизи возвращает рывок и на 2,5 с даёт +25% к темпу ударов", "chase"],
    },
    rim: [["Злость", "berserk", { melee: 0.06 }], ["Злость", "berserk", { melee: 0.06 }]],
    ks: [
      ["ks_fists", "Честная драка", "duel", { moreMelee: 0.25, guard: 0.15, moreGun: -0.5 }],
      ["ks_frenzy", "Багровый след", "blood", { leech: 0.003, regenMul: -1 }, "Каждый ближний удар по врагу даёт +3% к ближнему урону на 3 с, до +30%", "frenzy"],
    ],
    crown: ["fist_round", "Круговой замах", "ghost", { reach: 0.1, swing: 0.05 }],
    bridge: ["В упор", "close", { melee: 0.04, gun: 0.04 }],
    gate: ["gate_fist", "Рука и порох", "close", { melee: 0.07, gun: 0.08 }],
  },
};

const CRAFT: Record<ClassId, { a: readonly [string, string, Mods]; b: readonly [string, string]; c: readonly [string, string] }> = {
  gunner: { a: ["Быстрый розжиг", "Жар копится вдвое быстрее", {}], b: ["Последний залп", "Конец шквала выбрасывает кольцо огня"], c: ["Вторая труба", "Выхлоп оставляет половину жара"] },
  runner: { a: ["Лишний вдох", "", { dashes: 1 }], b: ["Громоотвод", "В конце разряда молнии бьют пять врагов рядом"], c: ["Птичья охота", "Враг, убитый сразу после прыжка к перу, возвращает перо"] },
  stoker: { a: ["Толстый котёл", "", { shield: 30 }], b: ["Жар котла", "Обвал поджигает и задевает на четверть дальше"], c: ["Литая заслонка", "Половина урона, принятого заслонкой, становится щитом"] },
  stargazer: { a: ["Звёздная пыль", "Каждая звезда созвездия лечит на 4", {}], b: ["Двойная звезда", "Каждая вторая звезда падает дважды"], c: ["Своя орбита", "В 8 метрах от двойника заклинания готовятся на 40% быстрее"] },
};
const CRAFT_ART: Record<ClassId, readonly [string, string]> = {
  gunner: ["g_long", "g_chain"], runner: ["breath", "r_static"], stoker: ["pass_stoker", "t_quake"], stargazer: ["s_more", "s_nova"],
};

/** The free node each hero stands on. The stoker starts between porcelain and fists, everybody else in the middle of a branch. */
export const START: Record<ClassId, string> = { gunner: "fire_core1", runner: "wind_core1", stargazer: "star_core1", stoker: "body_core2" };

/** The web is wider than it is tall, as screens are. */
export const WIDE = 1.45;

function weave() {
  const nodes = new Map<string, NodeDef>();
  const edges: [string, string][] = [];
  const at = (deg: number, r: number) => ({ x: Math.cos((deg * Math.PI) / 180) * r, y: Math.sin((deg * Math.PI) / 180) * r });
  const angle = (b: Branch) => -90 + 72 * BRANCH_IDS.indexOf(b);
  const link = (...ids: string[]) => ids.slice(1).forEach((id, i) => edges.push([ids[i], id]));
  for (const b of BRANCH_IDS) {
    const w = WEB[b];
    const small = (key: string, [name, art, mods]: Small, deg: number, r: number) => {
      const id = `${b}_${key}`;
      nodes.set(id, { id, kind: "small", branch: b, ...at(angle(b) + deg, r), name, art, mods });
      return id;
    };
    const big = (kind: "notable" | "keystone", [id, name, art, mods, text, flag]: Big, deg: number, r: number) => {
      nodes.set(id, { id, kind, branch: b, ...at(angle(b) + deg, r), name, art, mods, text, flag });
      return id;
    };
    const ring = [-24, 0, 24].map((d, i) => small(`core${i}`, w.ring, d, 25));
    link(...ring, `${BRANCH_IDS[(BRANCH_IDS.indexOf(b) + 1) % 5]}_core0`);
    const arm = (key: "l" | "m" | "r", from: string, deg: number, wide: number, out: number) => {
      const a = w[key];
      const r1 = small(`${key}1`, a.road, deg, 35);
      const r2 = small(`${key}2`, a.road, deg, 45 + out);
      const c1 = small(`${key}3`, a.loop, deg - wide, 54 + out);
      const c2 = small(`${key}4`, a.loop, deg + wide, 54 + out);
      const n = big("notable", a.n, deg, 62 + out);
      link(from, r1, r2, c1, n, c2, r2);
      return { c1, c2, n };
    };
    const l = arm("l", ring[0], -21, 7, 0);
    const m = arm("m", ring[1], 0, 6, 2);
    const r = arm("r", ring[2], 21, 7, 0);
    for (const [key, side, dir] of [["l", l, -1], ["r", r, 1]] as const) {
      link(side.n, small(`${key}5`, w[key].far, 27 * dir, 70), big("notable", w[key].n2, 25 * dir, 80));
      const rim = small(`${key}6`, w.rim[dir < 0 ? 0 : 1], 11 * dir, 72);
      link(side.n, rim, m.n);
      link(rim, big("keystone", w.ks[dir < 0 ? 0 : 1], 10 * dir, 84));
    }
    const bridge = small("b", w.bridge, 36, 55);
    link(r.c2, bridge, `${BRANCH_IDS[(BRANCH_IDS.indexOf(b) + 1) % 5]}_l3`);
    link(bridge, small("b2", w.bridge, 36, 66), big("notable", w.gate, 36, 78));
    link(m.n, small("m5", w.m.road, 0, 74), big("notable", w.crown, 0, 84));
  }
  for (const cls of CLASS_IDS) {
    const { skill } = CLASSES[cls];
    const { a, b, c } = CRAFT[cls];
    const start = nodes.get(START[cls]);
    if (!start) throw new Error(`No start for ${cls}`);
    const deg = (Math.atan2(start.y, start.x) * 180) / Math.PI;
    const craft = (key: string, turn: number, name: string, art: string, mods: Mods, text?: string, flag?: Flag) => {
      const id = `${cls}_${key}`;
      nodes.set(id, { id, kind: "craft", branch: start.branch, cls, ...at(deg + turn, 12.5), name, art, mods, text: text || undefined, flag });
      return id;
    };
    const pow = craft("pow", 0, "Мастер ремесла", cls, { skill: 0.25 }, `«${skill.name}» действует сильнее`);
    const cd = craft("cd", 90, "Набитая рука", "spring", { skillCd: 0.2 }, `«${skill.name}» готова раньше`);
    const one = craft("a", -90, a[0], CRAFT_ART[cls][0], a[2], a[1], a[1] ? `${cls}_a` : undefined);
    const two = craft("b", 180, b[0], CRAFT_ART[cls][1], {}, b[1], `${cls}_b`);
    const three = craft("c", 135, c[0], CLASSES[cls].trick.art, {}, `${c[1]}`, `${cls}_c`);
    link(start.id, pow, cd, three, two, one, pow);
  }
  for (const n of nodes.values()) n.x *= WIDE;
  return { nodes, edges };
}
const web = weave();
export const NODES: ReadonlyMap<string, NodeDef> = web.nodes;
export const EDGES: readonly (readonly [string, string])[] = web.edges;

const NEAR: ReadonlyMap<string, readonly string[]> = (() => {
  const m = new Map<string, string[]>([...NODES.keys()].map((id) => [id, []]));
  for (const [a, b] of EDGES) {
    m.get(a)?.push(b);
    m.get(b)?.push(a);
  }
  return m;
})();
export const neighbours = (id: string) => NEAR.get(id) ?? [];

export const treeOf = (cls: ClassId): NodeDef[] => [...NODES.values()].filter((n) => !n.cls || n.cls === cls);

const FIRST_POINTS = 4;
export const POINTS_PER_LEVEL = 3;
export const MAX_POINTS = 61;
/** Points a player of this level can place on each hero's tree. */
export const pointsAt = (level: number) => Math.min(MAX_POINTS, FIRST_POINTS + POINTS_PER_LEVEL * (Math.max(1, level) - 1));

/** The shortest road from what is taken to `id`, `id` last. Empty when it is taken already or out of reach. */
export function pathTo(cls: ClassId, taken: readonly string[], id: string): string[] {
  const from = new Map<string, string | null>([START[cls], ...taken].map((t) => [t, null]));
  if (from.has(id) || !NODES.has(id)) return [];
  const queue = [...from.keys()];
  for (let i = 0; i < queue.length; i++) {
    for (const n of neighbours(queue[i])) {
      if (from.has(n) || (NODES.get(n)?.cls ?? cls) !== cls) continue;
      from.set(n, queue[i]);
      if (n !== id) {
        queue.push(n);
        continue;
      }
      const out: string[] = [];
      for (let k: string | null = id; k && from.get(k) !== null; k = from.get(k) ?? null) out.unshift(k);
      return out;
    }
  }
  return [];
}

/** Keeps what still hangs on the start, no more than `points`: for refunds and for saves nobody checked. */
export function rooted(cls: ClassId, taken: readonly string[], points = Infinity): string[] {
  const left = new Set(taken.filter((id) => (NODES.get(id)?.cls ?? cls) === cls));
  const out: string[] = [];
  const queue = [START[cls]];
  left.delete(START[cls]);
  for (let i = 0; i < queue.length && out.length < points; i++) {
    for (const n of neighbours(queue[i])) {
      if (!left.has(n) || out.length >= points) continue;
      left.delete(n);
      out.push(n);
      queue.push(n);
    }
  }
  return out;
}

export interface Plan {
  id: string;
  name: string;
  desc: string;
  art: string;
  goals: readonly string[];
}
/** Ready builds. Each works for every hero: only the road to it differs. */
export const PLANS: readonly Plan[] = [
  { id: "glass", name: "Стеклопушка", desc: "Огромный урон, здоровья вдвое меньше", art: "glass", goals: ["fire_rage", "ks_glass", "fire_hand", "ks_verdict", "fire_opener", "fire_thrift", "fire_twin", "wind_run", "wind_gust", "fire_white", "gate_fire", "wind_dodge", "star_tide", "wind_spring", "wind_air", "fire_m1"] },
  { id: "tank", name: "Танк", desc: "Держит удар, а здоровье превращает в урон", art: "bastion", goals: ["body_kiln", "ks_weight", "body_plates", "ks_iron", "body_shell", "body_thaw", "body_second", "fist_wall", "fist_riposte", "body_glaze", "gate_body", "gate_star", "fist_heavy", "star_clear", "fist_leech"] },
  { id: "melee", name: "Ближний бой", desc: "Клинок, щит от ударов и лечение от чужого света", art: "duel", goals: ["fist_heavy", "fist_leech", "ks_fists", "fist_chase", "fist_riposte", "fist_wall", "ks_frenzy", "body_plates", "body_kiln", "fist_round", "gate_body", "gate_fist", "fire_hand", "body_shell", "wind_dodge"] },
  { id: "mage", name: "Чародей", desc: "Заклинания почти без перерыва", art: "shard", goals: ["star_clear", "star_breath", "ks_mind", "star_wide", "star_resonance", "star_tide", "wind_dodge", "body_shell", "star_full", "gate_star", "gate_wind", "wind_spring", "body_second", "body_kiln", "wind_gust"] },
  { id: "storm", name: "Вихрь", desc: "Сила в скорости: никогда не стой на месте", art: "trail", goals: ["wind_run", "wind_dodge", "ks_storm", "wind_gust", "wind_heels", "fire_rage", "fire_hand", "wind_air", "ks_feather", "wind_spring", "gate_fire", "fire_white", "fire_thrift", "gate_wind", "fire_twin", "fire_opener", "star_tide"] },
];
export function follow(cls: ClassId, plan: Plan, points: number): string[] {
  const out: string[] = [];
  for (const goal of plan.goals) {
    for (const id of pathTo(cls, out, goal)) {
      if (out.length >= points) return out;
      out.push(id);
    }
  }
  return out;
}

/** Everything a node does, one line each. */
export const linesOf = (n: NodeDef): string[] => [...modLines(n.mods), ...(n.text ? [n.text] : [])];
export const modLines = (mods: Mods): string[] =>
  (Object.entries(mods) as [keyof Mods, number][]).filter(([, v]) => Math.abs(v) > 1e-9).map(([k, v]) => MODS[k].say(v));

/** Sums first, multipliers after: the order the nodes were taken in never changes the hero. */
export function applyTree(s: Stats, taken: readonly string[]) {
  const mods = taken.flatMap((id) => Object.entries(NODES.get(id)?.mods ?? {}) as [keyof Mods, number][]);
  for (const late of [false, true]) for (const [k, v] of mods) if (!!MODS[k].late === late) MODS[k].apply(s, v);
}
export const flagsOf = (taken: readonly string[]): ReadonlySet<Flag> => new Set(taken.flatMap((id) => NODES.get(id)?.flag ?? []));

/** What the tree before 1.4 took for its nodes, [base, growth, levels]: it is given back in embers. */
const OLD: Record<string, readonly [number, number, number]> = {
  dmg: [35, 1.36, 10], marks: [60, 1.45, 5], loader: [50, 1.45, 5], rage: [320, 1, 1], thrift: [140, 1.6, 3],
  hp: [30, 1.35, 10], regen: [60, 1.5, 5], plates: [65, 1.5, 5], second: [340, 1, 1],
  speed: [45, 1.5, 5], dash: [45, 1.5, 5], high: [50, 1.5, 4], dodge: [300, 1, 1], rope: [110, 1.6, 3],
  spell: [35, 1.35, 10], focus: [60, 1.45, 5], wide: [60, 1.45, 5], resonance: [320, 1, 1], tide: [120, 1.6, 3],
};
for (const cls of CLASS_IDS) Object.assign(OLD, { [`${cls}_pow`]: [50, 1.45, 5], [`${cls}_cd`]: [55, 1.45, 5], [`${cls}_a`]: [220, 1, 1], [`${cls}_b`]: [420, 1, 1] });

export function settleOld(old: Record<string, unknown>): { upgrades: Upgrades; embers: number } {
  const upgrades: Upgrades = {};
  let embers = 0;
  for (const u of UPGRADES) {
    const l = Number(old[u.id]);
    if (l > 0) upgrades[u.id] = Math.min(u.max, Math.floor(l));
  }
  for (const [id, [base, k, max]] of Object.entries(OLD)) {
    for (let l = 0; l < Math.min(Number(old[id]) || 0, max); l++) embers += curve(base, k)(l);
  }
  return { upgrades, embers };
}
/** Embers sunk into the roots, returned in full when they are reset. */
export function spentOn(owned: Upgrades): number {
  let sum = 0;
  for (const u of UPGRADES) for (let l = 0; l < Math.min(owned[u.id] ?? 0, u.max); l++) sum += u.cost(l);
  return sum;
}
