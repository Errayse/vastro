import { CLASS_IDS, isClass, type ClassId } from "./classes";
import type { SpellId } from "./spells";
import type { Upgrades } from "./tree";
import type { WeaponId } from "./weapons";

export interface Settings {
  sensitivity: number;
  fov: number;
  master: number;
  music: number;
  sfx: number;
  /** The radio and the letters. */
  voice: number;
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
  cls: ClassId;
  embers: number;
  xp: number;
  upgrades: Upgrades;
  weapons: WeaponId[];
  spells: SpellId[];
  loadout: { w: [WeaponId, WeaponId]; s: [SpellId, SpellId] };
  mastery: Partial<Record<WeaponId, number>>;
  maxDifficulty: number;
  stats: { runs: number; wins: number; kills: number; bosses: number; bestTime: number };
  settings: Settings;
  /** Lines of the story already heard and letters already found. */
  heard: string[];
  letters: string[];
}

export const PLAYER_COLORS = [0xffb14a, 0x5fe3d0, 0xff7aa8, 0x9db4ff, 0xb8f069, 0xf4f0e6] as const;

const NAMES = ["Фитиль", "Искра", "Копоть", "Заря", "Лучина", "Огарок", "Уголёк", "Свечка", "Маячок", "Зарница"];
const any = (n: number) => Math.floor(Math.random() * n);
/** A random name and flame, so a fresh crew can tell each other apart without any setup. */
export const defaultProfile = (): Profile => ({
  v: 1, name: NAMES[any(NAMES.length)], color: any(PLAYER_COLORS.length), cls: CLASS_IDS[0], embers: 0, xp: 0, upgrades: {}, weapons: ["revolver", "smg"], spells: ["fire", "frost"],
  loadout: { w: ["revolver", "smg"], s: ["fire", "frost"] }, mastery: {}, maxDifficulty: 1,
  stats: { runs: 0, wins: 0, kills: 0, bosses: 0, bestTime: 0 },
  settings: { sensitivity: 1, fov: 95, master: 0.8, music: 0.6, sfx: 0.9, voice: 1, quality: "high", autoQuality: true, shake: 1, invertY: false },
  heard: [], letters: [],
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
      cls: isClass(p.cls) ? p.cls : base.cls,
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
  { name: "Сумерки", desc: "Для первого рейса", hp: 0.85, dmg: 0.68, reward: 1 },
  { name: "Ночь", desc: "Враги злее, углей больше", hp: 1.2, dmg: 1.15, reward: 1.5 },
  { name: "Глухая ночь", desc: "Больше элиты", hp: 1.65, dmg: 1.5, reward: 2.1 },
  { name: "Тишь", desc: "Мир почти погас", hp: 2.3, dmg: 1.9, reward: 3 },
  { name: "Без звёзд", desc: "Не возвращаются", hp: 3.2, dmg: 2.4, reward: 4.2 },
] as const;
