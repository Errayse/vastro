import { CLASS_IDS, CLASSES, type ClassId } from "./classes";
import type { Stats } from "./perks";

type ClassNode = `${ClassId}_${"pow" | "cd" | "a" | "b"}`;
export type UpgradeId =
  | "hp" | "dmg" | "spell" | "regen" | "speed" | "dash" | "luck" | "reroll" | "purse" | "spare"
  | "marks" | "loader" | "rage" | "thrift" | "plates" | "second" | "high" | "rope" | "dodge" | "focus" | "wide" | "tide" | "resonance" | "kit"
  | ClassNode;
export type Branch = "fire" | "body" | "class" | "wind" | "star" | "root";
export type Upgrades = Partial<Record<UpgradeId, number>>;

export interface UpgradeDef {
  id: UpgradeId;
  branch: Branch;
  /** Place on the tree, percent of its width and height. */
  x: number;
  y: number;
  icon: string;
  name: string;
  desc: string;
  max: number;
  cost: (level: number) => number;
  value: (level: number) => string;
  /** Any one of these must be grown to `NEED` first. */
  from?: readonly UpgradeId[];
  cls?: ClassId;
  apply?: (s: Stats, level: number) => void;
}

export const BRANCHES: Record<Branch, { name: string; color: string }> = {
  fire: { name: "Пламя", color: "#ff9a5c" },
  body: { name: "Фарфор", color: "#f4ecde" },
  class: { name: "Ремесло", color: "#ffd98a" },
  wind: { name: "Ветер", color: "#7cf0dc" },
  star: { name: "Звёзды", color: "#c9a2ff" },
  root: { name: "Корни", color: "#7dffc8" },
};
/** Levels a parent needs before its children open. */
export const NEED = 2;

const curve = (base: number, k: number) => (l: number) => Math.round((base * k ** l) / 5) * 5;
const once = (cost: number) => () => cost;
const dec = (v: number) => v.toFixed(1).replace(".", ",");
const have = () => "Работает";

const COMMON: readonly UpgradeDef[] = [
  { id: "dmg", branch: "fire", x: 12, y: 60, icon: "bullet", name: "Калибровка", desc: "Любое оружие бьёт сильнее", max: 10, cost: curve(35, 1.36), value: (l) => `+${l * 4}% урона`, apply: (s, l) => { s.dmg += l * 0.04; } },
  { id: "marks", branch: "fire", from: ["dmg"], x: 5, y: 36, icon: "eye", name: "Твёрдая рука", desc: "Криты случаются чаще", max: 5, cost: curve(60, 1.45), value: (l) => `+${l * 2}% к шансу крита`, apply: (s, l) => { s.crit += l * 0.02; } },
  { id: "loader", branch: "fire", from: ["dmg"], x: 19, y: 36, icon: "drum", name: "Глубокие карманы", desc: "В магазин входит больше", max: 5, cost: curve(50, 1.45), value: (l) => `+${l * 6}% к магазину`, apply: (s, l) => { s.mag += l * 0.06; } },
  { id: "rage", branch: "fire", from: ["marks"], x: 5, y: 12, icon: "flame", name: "Кураж", desc: "Убийство даёт +20% к темпу стрельбы на 2,5 с", max: 1, cost: once(320), value: have },
  { id: "thrift", branch: "fire", from: ["loader"], x: 19, y: 12, icon: "gear", name: "Бережливый затвор", desc: "Выстрел может не потратить патрон", max: 3, cost: curve(140, 1.6), value: (l) => `Шанс ${l * 7}%` },

  { id: "hp", branch: "body", x: 31, y: 60, icon: "heart", name: "Обжиг", desc: "Фарфор держит удар дольше", max: 10, cost: curve(30, 1.35), value: (l) => `+${l * 10} здоровья`, apply: (s, l) => { s.maxHp += l * 10; } },
  { id: "regen", branch: "body", from: ["hp"], x: 24, y: 36, icon: "drop", name: "Тёплый контур", desc: "Здоровье понемногу возвращается", max: 5, cost: curve(60, 1.5), value: (l) => `+${dec(l * 0.4)} здоровья/с`, apply: (s, l) => { s.regen += l * 0.4; } },
  { id: "plates", branch: "body", from: ["hp"], x: 38, y: 36, icon: "shield", name: "Латунные накладки", desc: "Удары приходят слабее", max: 5, cost: curve(65, 1.5), value: (l) => `−${l * 2}% урона по тебе`, apply: (s, l) => { s.armor += l * 0.02; } },
  { id: "spare", branch: "body", from: ["regen"], x: 24, y: 12, icon: "lamp", name: "Запасной фитиль", desc: "Встать после падения без помощи", max: 2, cost: (l) => [160, 480][l] ?? 480, value: (l) => `${1 + l} за забег` },
  { id: "second", branch: "body", from: ["plates"], x: 38, y: 12, icon: "dome", name: "Упрямый огонёк", desc: "При здоровье ниже 30% получаешь щит на 45% здоровья. Раз в 45 с", max: 1, cost: once(340), value: have },

  { id: "speed", branch: "wind", x: 69, y: 60, icon: "boot", name: "Лёгкие шарниры", desc: "Бег и подкаты быстрее", max: 5, cost: curve(45, 1.5), value: (l) => `+${l * 2}% скорости`, apply: (s, l) => { s.speed += l * 0.02; } },
  { id: "dash", branch: "wind", from: ["speed"], x: 62, y: 36, icon: "dash", name: "Тугая пружина", desc: "Рывки копятся быстрее", max: 5, cost: curve(45, 1.5), value: (l) => `−${l * 6}% ожидания рывка`, apply: (s, l) => { s.dashCd *= 1 - l * 0.06; } },
  { id: "high", branch: "wind", from: ["speed"], x: 76, y: 36, icon: "wing", name: "Пружинные пятки", desc: "Прыжки выше", max: 4, cost: curve(50, 1.5), value: (l) => `+${l * 3}% к силе прыжка`, apply: (s, l) => { s.jump += l * 0.03; } },
  { id: "dodge", branch: "wind", from: ["dash"], x: 62, y: 12, icon: "ghost", name: "Перехват", desc: "Проскочи рывком сквозь снаряд: рывок вернётся, а следующие 2 с +30% к урону", max: 1, cost: once(300), value: have },
  { id: "rope", branch: "wind", from: ["high"], x: 76, y: 12, icon: "hook", name: "Смазанный трос", desc: "Гарпун готов чаще", max: 3, cost: curve(110, 1.6), value: (l) => `−${l * 10}% ожидания гарпуна`, apply: (s, l) => { s.hookCd *= 1 - l * 0.1; } },

  { id: "spell", branch: "star", x: 88, y: 60, icon: "star", name: "Чистое масло", desc: "Заклинания горят ярче", max: 10, cost: curve(35, 1.35), value: (l) => `+${l * 5}% силы заклинаний`, apply: (s, l) => { s.spell += l * 0.05; } },
  { id: "focus", branch: "star", from: ["spell"], x: 81, y: 36, icon: "clock", name: "Ровное дыхание", desc: "Заклинания готовы раньше", max: 5, cost: curve(60, 1.45), value: (l) => `−${l * 3}% перезарядки`, apply: (s, l) => { s.spellCd *= 1 - l * 0.03; } },
  { id: "wide", branch: "star", from: ["spell"], x: 95, y: 36, icon: "burst", name: "Широкий жест", desc: "Взрывы и заклинания задевают дальше", max: 5, cost: curve(60, 1.45), value: (l) => `+${l * 3}% радиуса`, apply: (s, l) => { s.aoe += l * 0.03; } },
  { id: "resonance", branch: "star", from: ["focus"], x: 81, y: 12, icon: "orbit", name: "Резонанс", desc: "Заклинание сразу заряжает оружие в руках", max: 1, cost: once(320), value: have },
  { id: "tide", branch: "star", from: ["wide"], x: 95, y: 12, icon: "flask", name: "Три стихии", desc: "Пули изредка несут огонь, лёд и ток", max: 3, cost: curve(120, 1.6), value: (l) => `По ${l * 3}% на стихию`, apply: (s, l) => { s.burn += l * 0.03; s.frost += l * 0.03; s.shock += l * 0.03; } },

  { id: "purse", branch: "root", x: 24, y: 90, icon: "sun", name: "Кошель искр", desc: "Искры в начале забега", max: 5, cost: curve(50, 1.5), value: (l) => `${l * 25} искр на старте` },
  { id: "luck", branch: "root", x: 41, y: 90, icon: "moon", name: "Счастливый жетон", desc: "Редкие осколки попадаются чаще", max: 5, cost: curve(70, 1.55), value: (l) => `+${l * 12}% удачи`, apply: (s, l) => { s.luck += l * 0.12; } },
  { id: "reroll", branch: "root", x: 59, y: 90, icon: "swap", name: "Второй взгляд", desc: "Перебросы карт за забег", max: 4, cost: curve(80, 1.7), value: (l) => `${1 + l} за забег` },
  { id: "kit", branch: "root", from: ["luck"], x: 76, y: 90, icon: "key", name: "Дорожный сундучок", desc: "Забег начинается с выбора осколка редкостью от Пламени", max: 1, cost: once(260), value: have },
];

const SPECIAL: Record<ClassId, { a: [string, string, UpgradeDef["apply"]?]; b: [string, string] }> = {
  gunner: { a: ["Быстрый розжиг", "Жар копится вдвое быстрее"], b: ["Последний залп", "Конец шквала выбрасывает кольцо огня"] },
  runner: { a: ["Лишний вдох", "+1 рывок", (s) => { s.dashes += 1; }], b: ["Громоотвод", "В конце разряда молнии бьют пять врагов рядом"] },
  stoker: { a: ["Толстый котёл", "+30 щита", (s) => { s.shield += 30; }], b: ["Жар котла", "Обвал поджигает и задевает на четверть дальше"] },
  stargazer: { a: ["Звёздная пыль", "Каждая звезда созвездия лечит на 4"], b: ["Двойная звезда", "Каждая вторая звезда падает дважды"] },
};
const classNodes = (cls: ClassId): UpgradeDef[] => {
  const { skill, icon } = CLASSES[cls];
  const { a, b } = SPECIAL[cls];
  return [
    { id: `${cls}_pow`, branch: "class", cls, x: 50, y: 60, icon: skill.icon, name: "Мастер ремесла", desc: `«${skill.name}» действует сильнее`, max: 5, cost: curve(50, 1.45), value: (l) => `+${l * 8}% к силе`, apply: (s, l) => { s.skill += l * 0.08; } },
    { id: `${cls}_cd`, branch: "class", cls, from: [`${cls}_pow`], x: 43.5, y: 36, icon: "clock", name: "Набитая рука", desc: `«${skill.name}» готова раньше`, max: 5, cost: curve(55, 1.45), value: (l) => `−${l * 5}% перезарядки`, apply: (s, l) => { s.skillCd *= 1 - l * 0.05; } },
    { id: `${cls}_a`, branch: "class", cls, from: [`${cls}_pow`], x: 56.5, y: 36, icon, name: a[0], desc: a[1], max: 1, cost: once(220), value: have, apply: a[2] },
    { id: `${cls}_b`, branch: "class", cls, from: [`${cls}_cd`, `${cls}_a`], x: 50, y: 12, icon: skill.icon, name: b[0], desc: b[1], max: 1, cost: once(420), value: have },
  ];
};

export const UPGRADES: readonly UpgradeDef[] = [...COMMON, ...CLASS_IDS.flatMap(classNodes)];
export const UPGRADE_BY_ID: ReadonlyMap<string, UpgradeDef> = new Map(UPGRADES.map((u) => [u.id, u]));

/** Nodes bought before the tree had branches stay bought, so an owned node is always open. */
export function isOpen(u: UpgradeDef, owned: Upgrades): boolean {
  if (!u.from || (owned[u.id] ?? 0) > 0) return true;
  return u.from.some((id) => (owned[id] ?? 0) >= Math.min(NEED, UPGRADE_BY_ID.get(id)?.max ?? NEED));
}

/** Embers sunk into the tree, returned in full when it is reset. */
export function spentOn(owned: Upgrades): number {
  let sum = 0;
  for (const u of UPGRADES) for (let l = 0; l < Math.min(owned[u.id] ?? 0, u.max); l++) sum += u.cost(l);
  return sum;
}
