import type { ClassId } from "./classes";
import type { Profile } from "./meta";
import type { Stats } from "./perks";
import { WEAPONS, type Element, type WeaponDef, type WeaponId } from "./weapons";

/** What a workbench can do to a weapon on top of its own numbers. */
export interface GunDef extends WeaponDef {
  /** Damage multipliers for hits on the weak spot and for targets farther than `FAR`. */
  weak: number;
  far: number;
  /** Speed of arrows, discs, needles and coals. */
  speed: number;
  /** Share of the recoil that is left while aiming. */
  steady: number;
  /** An element some of the shots carry, and how often. */
  proc: Element;
  procK: number;
}
export const FAR = 22;

export type FitSlot = "barrel" | "sight" | "mag" | "core";
export const FIT_SLOTS: readonly FitSlot[] = ["barrel", "sight", "mag", "core"];
/** A blade has neither a barrel nor a magazine: only its core can be changed. */
export const slotsOf = (id: WeaponId): readonly FitSlot[] => (WEAPONS[id].kind === "melee" ? ["core"] : FIT_SLOTS);
export const FIT_NAMES: Record<FitSlot, string> = { barrel: "Ствол", sight: "Прицел", mag: "Магазин", core: "Сердечник" };

export type FitId =
  | "long" | "heavy" | "brake"
  | "lens" | "needle_eye" | "spyglass"
  | "bigdrum" | "latch" | "spring"
  | "ember_core" | "ice_core" | "storm_core";

export interface FitDef {
  id: FitId;
  slot: FitSlot;
  name: string;
  plus: string;
  /** What it takes in return. */
  minus: string;
  cost: number;
  art: string;
  color: number;
  apply: (d: GunDef) => void;
}

const faster = (d: GunDef, k: number) => {
  d.rpm *= k;
  if (d.charge) d.charge /= k;
};
const F = (id: FitId, slot: FitSlot, name: string, plus: string, minus: string, cost: number, art: string, color: number, apply: FitDef["apply"]): FitDef =>
  ({ id, slot, name, plus, minus, cost, art, color, apply });

export const FITS: readonly FitDef[] = [
  F("long", "barrel", "Длинный ствол", "+35% к дальности и полёту снаряда, разброс −40%", "Темп −6%", 25, "far", 0xc79a5b, (d) => { d.range *= 1.35; d.falloff *= 1.35; d.speed *= 1.3; d.spread *= d.kind === "arc" || d.kind === "cone" ? 1 : 0.6; faster(d, 0.94); }),
  F("heavy", "barrel", "Литой ствол", "+18% к урону", "Отдача +35%, темп −8%", 35, "casings", 0x7d86a8, (d) => { d.dmg *= 1.18; d.kick *= 1.35; faster(d, 0.92); }),
  F("brake", "barrel", "Дульный тормоз", "Отдача −50%, темп +6%", "Дальность −10%", 25, "recoil", 0xe0b878, (d) => { d.kick *= 0.5; d.range *= 0.9; d.falloff *= 0.9; faster(d, 1.06); }),
  F("lens", "sight", "Коллиматор", "Красная точка, отдача в прицеле −40%, +8% к шансу крита", "Перезарядка −8%", 30, "lens", 0x8fe8ff, (d) => { d.crit += 0.08; d.steady *= 0.6; d.reload /= 0.92; }),
  F("needle_eye", "sight", "Игольное ушко", "+35% урона по слабому месту", "Остальной урон −5%", 35, "mask", 0xff8ad8, (d) => { d.weak *= 1.35 / 0.95; d.dmg *= 0.95; }),
  F("spyglass", "sight", "Подзорная труба", `Приближает в 2,5 раза, +25% урона дальше ${FAR} м`, "Вблизи −5%", 30, "harpoon", 0xb39bff, (d) => { d.far *= 1.25 / 0.95; d.dmg *= 0.95; }),
  F("bigdrum", "mag", "Глубокий барабан", "+40% к магазину", "Перезарядка −15%", 30, "drum", 0xc79a5b, (d) => { d.mag *= 1.4; d.reload /= 0.85; }),
  F("latch", "mag", "Быстрая защёлка", "+35% к скорости перезарядки", "Магазин −10%", 25, "hands", 0x7dffc8, (d) => { d.reload /= 1.35; d.mag *= 0.9; }),
  F("spring", "mag", "Лёгкая пружина", "+15% к темпу стрельбы", "Магазин −15%", 35, "spring", 0xffd34d, (d) => { d.mag *= 0.85; faster(d, 1.15); }),
  F("ember_core", "core", "Тлеющий сердечник", "18% выстрелов поджигают", "Урон −4%", 40, "hot", 0xff8a3c, (d) => { d.proc = "fire"; d.procK = 0.18; d.dmg *= 0.96; }),
  F("ice_core", "core", "Ледяной сердечник", "16% выстрелов морозят", "Урон −4%", 40, "rime", 0x8fe8ff, (d) => { d.proc = "frost"; d.procK = 0.16; d.dmg *= 0.96; }),
  F("storm_core", "core", "Грозовой сердечник", "18% выстрелов бьют током", "Урон −4%", 40, "static", 0xc69bff, (d) => { d.proc = "shock"; d.procK = 0.18; d.dmg *= 0.96; }),
];
export const FIT_BY_ID = new Map(FITS.map((f) => [f.id, f]));

export interface GunGear {
  /** Temper, 0 to `TEMPER_MAX`. */
  lvl: number;
  fit: Partial<Record<FitSlot, FitId>>;
}
export const TEMPER_COST: readonly number[] = [15, 25, 40, 60, 85];
export const TEMPER_MAX = TEMPER_COST.length;
export const TEMPER_DMG = 0.06;

/** The weapon as it comes off the bench. Without gear every number stays as it was. */
export function gunDef(id: WeaponId, gear?: GunGear): GunDef {
  const d: GunDef = { ...WEAPONS[id], weak: 1, far: 1, speed: 1, steady: 1, proc: "none", procK: 0 };
  if (!gear) return d;
  d.dmg *= 1 + TEMPER_DMG * Math.min(TEMPER_MAX, gear.lvl);
  for (const slot of slotsOf(id)) {
    const f = FIT_BY_ID.get(gear.fit[slot] as FitId);
    if (f?.slot === slot) f.apply(d);
  }
  d.mag = Math.max(1, Math.round(d.mag));
  return d;
}

// ---------------------------------------------------------------- charms

export type CharmId = "amber" | "feather" | "eye" | "coil" | "moonstone" | "tinder" | "nail" | "wheel" | "ticket";
export interface CharmDef {
  id: CharmId;
  name: string;
  desc: string;
  cost: number;
  art: string;
  apply: (s: Stats) => void;
}
export const CHARMS: readonly CharmDef[] = [
  { id: "amber", name: "Янтарная капля", desc: "+20 к здоровью", cost: 30, art: "porcelain", apply: (s) => { s.maxHp += 20; } },
  { id: "feather", name: "Перо почтальона", desc: "+6% к скорости бега", cost: 30, art: "step", apply: (s) => { s.speed += 0.06; } },
  { id: "tinder", name: "Искра за пазухой", desc: "+0,6 здоровья в секунду", cost: 35, art: "ember", apply: (s) => { s.regen += 0.6; } },
  { id: "eye", name: "Стеклянный глаз", desc: "+5% к шансу крита", cost: 40, art: "glass", apply: (s) => { s.crit += 0.05; } },
  { id: "coil", name: "Смазанная гильза", desc: "+15% к скорости перезарядки", cost: 40, art: "oil", apply: (s) => { s.reload += 0.15; } },
  { id: "moonstone", name: "Лунный камешек", desc: "Заклинания готовы на 8% быстрее", cost: 45, art: "magnet", apply: (s) => { s.spellCd *= 0.92; } },
  { id: "wheel", name: "Зубец Катуна", desc: "Рывки копятся на 12% быстрее", cost: 45, art: "dash", apply: (s) => { s.dashCd *= 0.88; } },
  { id: "nail", name: "Гвоздь мастера Горна", desc: "Урон по тебе −5%", cost: 60, art: "t_iron", apply: (s) => { s.armor += 0.05; } },
  { id: "ticket", name: "Билет в один конец", desc: "Редкие осколки попадаются чаще", cost: 60, art: "tram", apply: (s) => { s.luck += 0.15; } },
];
export const CHARM_BY_ID = new Map(CHARMS.map((c) => [c.id, c]));
/** How many are worn at once. */
export const CHARM_SLOTS = 2;

// ---------------------------------------------------------------- skins

export type SkinId = "own" | "obsidian" | "copper" | "sakura" | "rime" | "dawn" | "hush";
export interface SkinDef {
  id: SkinId;
  name: string;
  desc: string;
  /** Embers. Zero is a skin that is earned. */
  cost: number;
  /** Shadows, middle tones and lights; null keeps the painted colours. */
  tones: readonly [number, number, number] | null;
  /** What has to happen first. */
  need?: string;
}
/** The order is the wire format: new skins go to the end. */
export const SKINS: readonly SkinDef[] = [
  { id: "own", name: "Свои цвета", desc: "Таким мастер его и сделал", cost: 0, tones: null },
  { id: "obsidian", name: "Обсидиан", desc: "Чёрный фарфор с синим отливом", cost: 150, tones: [0x05060d, 0x1b2140, 0x7f93d8] },
  { id: "copper", name: "Котельная медь", desc: "Натёрта до блеска, пахнет паром", cost: 150, tones: [0x241008, 0xa8502a, 0xffd9a0] },
  { id: "sakura", name: "Розовая глазурь", desc: "Цвет сада, который ещё помнит весну", cost: 250, tones: [0x3a1430, 0xd8688f, 0xffe6ee] },
  { id: "rime", name: "Иней", desc: "Холодный на ощупь даже у костра", cost: 250, tones: [0x0d2740, 0x5fa9cf, 0xf2fdff] },
  { id: "dawn", name: "Золото рассвета", desc: "Свет, который вернулся", cost: 0, tones: [0x4a1c08, 0xf0a030, 0xfff6cf], need: "Доведи хотя бы один рейс до рассвета" },
  { id: "hush", name: "Тишь", desc: "Она узнаёт тебя и проходит мимо", cost: 0, tones: [0x02020a, 0x3a1460, 0xff7ae6], need: "Победи на сложности «Глухая ночь»" },
];
export const skinIndex = (id: SkinId) => Math.max(0, SKINS.findIndex((s) => s.id === id));
const SKIN_BY_ID = new Map(SKINS.map((s) => [s.id, s]));
export const skinOf = (id: SkinId | undefined) => SKIN_BY_ID.get(id ?? "own") ?? SKINS[0];

export function ownsSkin(p: Profile, id: SkinId) {
  if (id === "own") return true;
  if (id === "dawn") return p.stats.wins > 0;
  // A win on level `d` opens level `d + 1`, and `maxDifficulty` counts the open ones.
  if (id === "hush") return p.maxDifficulty >= 4;
  return p.skins.includes(id);
}
export const skinFor = (p: Profile, cls: ClassId = p.cls): SkinId => {
  const id = p.skin[cls] ?? "own";
  return ownsSkin(p, id) ? id : "own";
};
export const finishFor = (p: Profile, w: WeaponId): SkinId => {
  const id = p.finish[w] ?? "own";
  return ownsSkin(p, id) ? id : "own";
};

// ---------------------------------------------------------------- parts

/** Brass parts: found on the road, spent at the bench, kept whatever happens to the run. */
export const PARTS = { beacon: 4, quest: 5, boss: 15, elite: 1, talk: 10 } as const;
/** No run brings more than this. */
export const PARTS_CAP = 400;
