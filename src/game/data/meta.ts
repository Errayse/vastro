import type { Stats } from "./perks";
import type { SpellId } from "./spells";
import type { WeaponId } from "./weapons";

export type UpgradeId = "hp" | "dmg" | "spell" | "regen" | "speed" | "dash" | "luck" | "reroll" | "purse" | "spare";

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  desc: string;
  max: number;
  cost: (level: number) => number;
  value: (level: number) => string;
  apply?: (s: Stats, level: number) => void;
}

const curve = (base: number, k: number) => (l: number) => Math.round((base * k ** l) / 5) * 5;

export const UPGRADES: readonly UpgradeDef[] = [
  { id: "hp", name: "Обжиг", desc: "Фарфор держит удар дольше", max: 10, cost: curve(30, 1.35), value: (l) => `+${l * 10} здоровья`, apply: (s, l) => { s.maxHp += l * 10; } },
  { id: "dmg", name: "Калибровка", desc: "Любое оружие бьёт сильнее", max: 10, cost: curve(35, 1.36), value: (l) => `+${l * 4}% урона`, apply: (s, l) => { s.dmg += l * 0.04; } },
  { id: "spell", name: "Чистое масло", desc: "Заклинания горят ярче", max: 10, cost: curve(35, 1.35), value: (l) => `+${l * 5}% силы заклинаний`, apply: (s, l) => { s.spell += l * 0.05; } },
  { id: "speed", name: "Лёгкие шарниры", desc: "Бег и подкаты быстрее", max: 5, cost: curve(45, 1.5), value: (l) => `+${l * 2}% скорости`, apply: (s, l) => { s.speed += l * 0.02; } },
  { id: "dash", name: "Тугая пружина", desc: "Рывки копятся быстрее", max: 5, cost: curve(45, 1.5), value: (l) => `−${l * 6}% ожидания рывка`, apply: (s, l) => { s.dashCd *= 1 - l * 0.06; } },
  { id: "regen", name: "Тёплый контур", desc: "Здоровье понемногу возвращается", max: 5, cost: curve(60, 1.5), value: (l) => `+${(l * 0.4).toFixed(1).replace(".", ",")} здоровья/с`, apply: (s, l) => { s.regen += l * 0.4; } },
  { id: "luck", name: "Счастливый жетон", desc: "Редкие осколки попадаются чаще", max: 5, cost: curve(70, 1.55), value: (l) => `+${l * 12}% удачи`, apply: (s, l) => { s.luck += l * 0.12; } },
  { id: "reroll", name: "Второй взгляд", desc: "Перебросы карт за забег", max: 4, cost: curve(80, 1.7), value: (l) => `${1 + l} за забег` },
  { id: "purse", name: "Кошель искр", desc: "Искры в начале забега", max: 5, cost: curve(50, 1.5), value: (l) => `${l * 25} искр на старте` },
  { id: "spare", name: "Запасной фитиль", desc: "Встать после падения без помощи", max: 2, cost: (l) => [160, 480][l] ?? 480, value: (l) => `${1 + l} за забег` },
];

export interface Settings {
  sensitivity: number;
  fov: number;
  master: number;
  music: number;
  sfx: number;
  quality: "low" | "medium" | "high";
  /** Quality follows the measured frame rate until the player picks a level by hand. */
  autoQuality: boolean;
  shake: number;
  invertY: boolean;
}

export interface Profile {
  v: 1;
  name: string;
  color: number;
  embers: number;
  xp: number;
  upgrades: Partial<Record<UpgradeId, number>>;
  weapons: WeaponId[];
  spells: SpellId[];
  loadout: { w: [WeaponId, WeaponId]; s: [SpellId, SpellId] };
  mastery: Partial<Record<WeaponId, number>>;
  maxDifficulty: number;
  stats: { runs: number; wins: number; kills: number; bosses: number; bestTime: number };
  settings: Settings;
}

export const PLAYER_COLORS = [0xffb14a, 0x5fe3d0, 0xff7aa8, 0x9db4ff, 0xb8f069, 0xf4f0e6] as const;

const NAMES = ["Фитиль", "Искра", "Копоть", "Заря", "Лучина", "Огарок", "Уголёк", "Свечка", "Маячок", "Зарница"];
const any = (n: number) => Math.floor(Math.random() * n);
/** A random name and flame, so a fresh crew can tell each other apart without any setup. */
export const defaultProfile = (): Profile => ({
  v: 1, name: NAMES[any(NAMES.length)], color: any(PLAYER_COLORS.length), embers: 0, xp: 0, upgrades: {}, weapons: ["revolver", "smg"], spells: ["fire", "frost"],
  loadout: { w: ["revolver", "smg"], s: ["fire", "frost"] }, mastery: {}, maxDifficulty: 1,
  stats: { runs: 0, wins: 0, kills: 0, bosses: 0, bestTime: 0 },
  settings: { sensitivity: 1, fov: 95, master: 0.8, music: 0.6, sfx: 0.9, quality: "high", autoQuality: true, shake: 1, invertY: false },
});

export const levelFromXp = (xp: number) => Math.floor(Math.sqrt(xp / 60)) + 1;
export const xpForLevel = (lvl: number) => 60 * (lvl - 1) ** 2;
/** Kills with a weapon raise its mastery, up to +20% damage at level 10. */
export const masteryLevel = (kills: number) => Math.min(10, Math.floor(Math.sqrt(kills / 15)));

const KEY = "vastro.profile";
export function loadProfile(): Profile {
  const base = defaultProfile();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) {
      saveProfile(base);
      return base;
    }
    const p = JSON.parse(raw) as Partial<Profile>;
    if (p.v !== 1) return base;
    return {
      ...base, ...p,
      stats: { ...base.stats, ...p.stats },
      settings: { ...base.settings, ...p.settings },
      loadout: { ...base.loadout, ...p.loadout },
    };
  } catch {
    return base;
  }
}
export function saveProfile(p: Profile) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // Private mode or a full quota: progress lives until the tab closes.
  }
}

export const DIFFICULTIES = [
  { name: "Сумерки", desc: "Для первого рейса", hp: 0.85, dmg: 0.8, reward: 1 },
  { name: "Ночь", desc: "Враги злее, углей больше", hp: 1.2, dmg: 1.15, reward: 1.5 },
  { name: "Глухая ночь", desc: "Больше элиты", hp: 1.65, dmg: 1.5, reward: 2.1 },
  { name: "Тишь", desc: "Мир почти погас", hp: 2.3, dmg: 1.9, reward: 3 },
  { name: "Без звёзд", desc: "Не возвращаются", hp: 3.2, dmg: 2.4, reward: 4.2 },
] as const;
