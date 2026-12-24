import { beforeEach, describe, expect, it } from "vitest";
import { makeRng } from "../src/game/core/util";
import { CLASS_IDS, CLASSES } from "../src/game/data/classes";
import { kitOf, loadProfile, ownsSpell, ownsWeapon } from "../src/game/data/meta";
import { baseStats, PERKS, rollPerks, rollStyles, STYLES, type Build, type Stats } from "../src/game/data/perks";
import { isOpen, NEED, spentOn, UPGRADE_BY_ID, UPGRADES, type Upgrades } from "../src/game/data/tree";

const sane = (s: Stats) => Object.values(s).every((v) => typeof v !== "number" || Number.isFinite(v));

let disk: Record<string, string> = {};
beforeEach(() => {
  disk = {};
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => disk[k] ?? null, setItem: (k: string, v: string) => { disk[k] = v; } },
  });
});

describe("saved progress", () => {
  it("keeps everything a player had before classes, the tree and letters", () => {
    const old = {
      v: 1, name: "Копоть", color: 3, embers: 740, xp: 5200, upgrades: { hp: 6, spare: 2, dash: 3, regen: 1 }, weapons: ["revolver", "smg", "rail"], spells: ["fire", "frost"],
      loadout: { w: ["rail", "smg"], s: ["frost", "fire"] }, mastery: { rail: 90 }, maxDifficulty: 2,
      stats: { runs: 9, wins: 2, kills: 800, bosses: 11, bestTime: 1500 },
      settings: { sensitivity: 1.4, fov: 100, master: 0.5, music: 0.3, sfx: 0.7, quality: "low", autoQuality: false, shake: 0, invertY: true },
    };
    disk["vastro.profile"] = JSON.stringify(old);
    const p = loadProfile();
    const { loadout, ...rest } = old;
    expect(p).toMatchObject(rest);
    // The pair he had put together stays with him; spells he never touched give way to those of the class.
    expect(kitOf(p)).toEqual({ w: loadout.w, s: CLASSES[p.cls].kit.s });
    expect(CLASS_IDS).toContain(p.cls);
    expect(p.settings.voice).toBe(1);
    expect(p.letters).toEqual([]);
    expect(p.heard).toEqual([]);
    // Bought deep in the tree without its new parent: still owned, still growing.
    expect(isOpen(UPGRADE_BY_ID.get("spare")!, p.upgrades)).toBe(true);
    expect(isOpen(UPGRADE_BY_ID.get("dash")!, p.upgrades)).toBe(true);
  });

  it("gives every class weapons no other class starts with", () => {
    const p = loadProfile();
    const all = CLASS_IDS.flatMap((cls) => {
      p.cls = cls;
      const kit = kitOf(p);
      expect(kit.w.every((id) => ownsWeapon(p, id)) && kit.s.every((id) => ownsSpell(p, id))).toBe(true);
      return kit.w;
    });
    expect(new Set(all).size).toBe(all.length);
  });

  it("survives a broken save and an unknown class", () => {
    disk["vastro.profile"] = "{oops";
    expect(loadProfile().embers).toBe(0);
    disk["vastro.profile"] = JSON.stringify({ v: 1, cls: "wizard", embers: 12 });
    expect(loadProfile()).toMatchObject({ cls: CLASS_IDS[0], embers: 12 });
  });
});

describe("the tree", () => {
  it("can be grown to the last node by every class, and gives back all it took", () => {
    for (const cls of CLASS_IDS) {
      const nodes = UPGRADES.filter((u) => !u.cls || u.cls === cls);
      const owned: Upgrades = {};
      let paid = 0;
      for (let moved = true; moved; ) {
        moved = false;
        for (const u of nodes) {
          const l = owned[u.id] ?? 0;
          if (l >= u.max || !isOpen(u, owned)) continue;
          paid += u.cost(l);
          owned[u.id] = l + 1;
          moved = true;
        }
      }
      for (const u of nodes) expect(owned[u.id], u.id).toBe(u.max);
      expect(spentOn(owned)).toBe(paid);
      const s = baseStats();
      for (const u of nodes) u.apply?.(s, u.max);
      expect(sane(s)).toBe(true);
      expect(Math.min(s.dashCd, s.spellCd, s.hookCd, s.skillCd)).toBeGreaterThan(0.2);
    }
  });

  it("keeps a branch shut until its parent has grown", () => {
    const marks = UPGRADE_BY_ID.get("marks")!;
    expect(isOpen(marks, { dmg: NEED - 1 })).toBe(false);
    expect(isOpen(marks, { dmg: NEED })).toBe(true);
  });

  it("has unique nodes whose parents exist and are open to the same class", () => {
    expect(UPGRADE_BY_ID.size).toBe(UPGRADES.length);
    for (const u of UPGRADES) for (const id of u.from ?? []) {
      const parent = UPGRADE_BY_ID.get(id);
      expect(parent, id).toBeDefined();
      expect(!parent?.cls || parent.cls === u.cls).toBe(true);
    }
  });
});

describe("cards", () => {
  it("offers a class only its own cards", () => {
    const r = makeRng(7);
    for (const cls of CLASS_IDS) {
      const seen = new Set<string>();
      for (let i = 0; i < 400; i++) for (const p of rollPerks(r, {}, 1, 3, "common", cls)) {
        expect(!p.cls || p.cls === cls, p.id).toBe(true);
        seen.add(p.id);
      }
      for (const p of PERKS) if (p.cls === cls) expect(seen.has(p.id), p.id).toBe(true);
    }
  });

  it("never offers a style twice and runs dry quietly", () => {
    const r = makeRng(3);
    const build: Build = {};
    for (let i = 0; i < STYLES.length; i++) {
      const [s] = rollStyles(r, build, 3);
      expect(build[s.id]).toBeUndefined();
      build[s.id] = 1;
    }
    expect(rollStyles(r, build, 3)).toEqual([]);
  });

  it("holds together when every style is worn at once", () => {
    const s = baseStats();
    for (const p of STYLES) p.apply?.(s, 1);
    expect(sane(s)).toBe(true);
    expect(s.speed).toBeGreaterThan(0.5);
    expect(s.dashes).toBeGreaterThanOrEqual(1);
    expect(s.hpMul).toBeGreaterThan(0);
  });
});
