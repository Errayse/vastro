import { soundLayout, type Layout } from "./binds";
import { CLASS_IDS, CLASSES, isClass, type ClassId, type Kit } from "./classes";
import type { CharmId, FitId, GunGear, SkinId } from "./gear";
import type { SpellId } from "./spells";
import { deepPoints } from "./abyss";
import { pointsAt, rooted, settleOld, type Upgrades } from "./tree";
import type { WeaponId } from "./weapons";

export const AIMS = { cream: "#fff6e2", mint: "#5dffb0", sky: "#5fd8ff", rose: "#ff6fb5", sun: "#ffe14a" } as const;
export type AimColor = keyof typeof AIMS;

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
  /** Keys that the player has moved. */
  keys: Layout;
  aim: AimColor;
  /** Size of the crosshair, 1 is the standard one. */
  aimSize: number;
  /** Damage numbers over enemies. */
  numbers: boolean;
  /** Size of everything on the screen during a run. */
  hud: number;
  /** Show the opening film at every launch, not only at the first one. */
  intro: boolean;
}

export interface Profile {
  v: 1;
  name: string;
  color: number;
  cls: ClassId;
  embers: number;
  xp: number;
  /** Light carried out of the abyss, worth points of the tree, and the deepest floor ever reached. */
  deep: number;
  deepest: number;
  /** Roots: bought with embers, the same for every hero. */
  upgrades: Upgrades;
  /** Nodes each hero has taken on the tree. */
  passives: Partial<Record<ClassId, string[]>>;
  /** Embers the old tree gave back, until the player has seen the note. */
  refund: number;
  weapons: WeaponId[];
  spells: SpellId[];
  /** What each class takes along; a missing one starts with its own kit. */
  kits: Partial<Record<ClassId, Kit>>;
  mastery: Partial<Record<WeaponId, number>>;
  maxDifficulty: number;
  stats: { runs: number; wins: number; kills: number; bosses: number; bestTime: number };
  settings: Settings;
  /** The opening film has been shown. */
  introSeen: boolean;
  /** Lines of the story already heard and letters already found. */
  heard: string[];
  letters: string[];
  /** Pages found in the abyss. */
  notes: string[];
  /** Conversations finished in the camps. */
  talks: string[];
  /** Dawns of the plot: one for every victory, 7 is the finale, 8 is any after it. */
  dawn: number;
  /** How the last run ended, so that Vera has something to say about it. */
  last: { win: boolean; stage: number } | null;
  /** Brass parts for the workbench, and everything made of them. */
  parts: number;
  gear: Partial<Record<WeaponId, GunGear>>;
  fits: FitId[];
  charms: CharmId[];
  worn: CharmId[];
  /** Skins bought, the one each hero wears, and the finish of each weapon. */
  skins: SkinId[];
  skin: Partial<Record<ClassId, SkinId>>;
  finish: Partial<Record<WeaponId, SkinId>>;
}

export const PLAYER_COLORS = [0xffb14a, 0x5fe3d0, 0xff7aa8, 0x9db4ff, 0xb8f069, 0xf4f0e6] as const;

const NAMES = ["Фитиль", "Искра", "Копоть", "Заря", "Лучина", "Огарок", "Уголёк", "Свечка", "Маячок", "Зарница"];
const any = (n: number) => Math.floor(Math.random() * n);
/** A random name and flame, so a fresh crew can tell each other apart without any setup. */
export const defaultProfile = (): Profile => ({
  v: 1, name: NAMES[any(NAMES.length)], color: any(PLAYER_COLORS.length), cls: CLASS_IDS[0], embers: 0, xp: 0, deep: 0, deepest: 0, upgrades: {}, passives: {}, refund: 0, weapons: [], spells: ["fire", "frost"],
  kits: {}, mastery: {}, maxDifficulty: 1,
  stats: { runs: 0, wins: 0, kills: 0, bosses: 0, bestTime: 0 },
  settings: { sensitivity: 1, fov: 95, master: 0.8, music: 0.6, sfx: 0.9, voice: 1, quality: "high", autoQuality: true, shake: 1, invertY: false, keys: {}, aim: "cream", aimSize: 1, numbers: true, hud: 1, intro: false },
  introSeen: false, heard: [], letters: [], notes: [], talks: [], dawn: 0, last: null, parts: 0, gear: {}, fits: [], charms: [], worn: [], skins: [], skin: {}, finish: {},
});

export const levelFromXp = (xp: number) => Math.floor(Math.sqrt(xp / 60)) + 1;
export const xpForLevel = (lvl: number) => 60 * (lvl - 1) ** 2;
/** Kills with a weapon raise its mastery, up to +20% damage at level 10. */
export const masteryLevel = (kills: number) => Math.min(10, Math.floor(Math.sqrt(kills / 15)));

/** What the current hero has taken on the tree. */
export const takenBy = (p: Profile): readonly string[] => p.passives[p.cls] ?? [];
/** All the points a hero may have on the tree: from the level and from the abyss. */
export const pointsOf = (p: Pick<Profile, "xp" | "deep">) => pointsAt(levelFromXp(p.xp)) + deepPoints(p.deep);
/** Points the current hero can still place. */
export const freePoints = (p: Profile) => pointsOf(p) - takenBy(p).length;

export const kitOf = (p: Profile): Kit => p.kits[p.cls] ?? CLASSES[p.cls].kit;
export const isNative = (cls: ClassId, id: WeaponId) => CLASSES[cls].kit.w.includes(id) || CLASSES[cls].arms.includes(id);
export const ownsWeapon = (p: Profile, id: WeaponId) => p.weapons.includes(id) || CLASSES[p.cls].kit.w.includes(id);
export const ownsSpell = (p: Profile, id: SpellId) => p.spells.includes(id) || CLASSES[p.cls].kit.s.includes(id);

/** Until 1.2 all classes shared one loadout. What the player had chosen himself stays with the class he played. */
function inherited(cls: ClassId, old?: Kit): Profile["kits"] {
  if (!old?.w || !old.s) return {};
  const own = CLASSES[cls].kit;
  return { [cls]: {
    w: old.w.includes("revolver") && old.w.includes("smg") ? own.w : old.w,
    s: old.s.includes("fire") && old.s.includes("frost") ? own.s : old.s,
  } };
}

const KEY = "vastro.profile";
export function loadProfile(): Profile {
  const base = defaultProfile();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) {
      saveProfile(base);
      return base;
    }
    const { loadout, ...p } = JSON.parse(raw) as Partial<Profile> & { loadout?: Kit };
    if (p.v !== 1) return base;
    const cls = isClass(p.cls) ? p.cls : base.cls;
    const old = settleOld(p.upgrades ?? {});
    const xp = Number(p.xp) || 0;
    const deep = Number(p.deep) || 0;
    const passives: Profile["passives"] = {};
    for (const c of CLASS_IDS) if (Array.isArray(p.passives?.[c])) passives[c] = rooted(c, p.passives[c], pointsOf({ xp, deep }));
    return {
      ...base, ...p, cls, xp, deep, deepest: Number(p.deepest) || 0, passives,
      upgrades: old.upgrades, embers: (Number(p.embers) || 0) + old.embers, refund: (Number(p.refund) || 0) + old.embers,
      // The plot is younger than the victories: old winners go on from the third dawn, where the new chapters begin.
      dawn: p.dawn ?? Math.min(3, Number(p.stats?.wins) || 0),
      kits: p.kits ?? inherited(cls, loadout),
      stats: { ...base.stats, ...p.stats },
      settings: { ...base.settings, ...p.settings, keys: soundLayout(p.settings?.keys), aim: p.settings?.aim && Object.hasOwn(AIMS, p.settings.aim) ? p.settings.aim : base.settings.aim },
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
