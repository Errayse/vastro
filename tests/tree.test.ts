import { describe, expect, it } from "vitest";
import { POINTS, trees, worth } from "../scripts/balance/tree";
import { CLASS_IDS, CLASSES, type ClassId } from "../src/game/data/classes";
import { ARMOR_CAP, baseStats, settle, type Stats } from "../src/game/data/perks";
import { applyTree, EDGES, flagsOf, follow, linesOf, MAX_POINTS, neighbours, NODES, pathTo, PLANS, pointsAt, rooted, START, treeOf } from "../src/game/data/tree";
import { parseClientMsg } from "../src/game/sim/parse";
import { SHELF, WEAPONS } from "../src/game/data/weapons";

const plan = (id: string) => {
  const p = PLANS.find((q) => q.id === id);
  if (!p) throw new Error(id);
  return p;
};
const statsOf = (cls: ClassId, taken: readonly string[]): Stats => {
  const s = baseStats();
  CLASSES[cls].apply(s);
  applyTree(s, taken);
  return settle(s);
};
const toughness = (s: Stats) => (s.maxHp + s.shield) / ((1 - s.armor) * s.taken);
const crit = (s: Stats, base: number) => {
  const c = Math.min(1, base + s.crit);
  return c * s.critMul + (1 - c) * s.noncrit;
};
const gun = (s: Stats) => s.dmg * s.gun * s.fireRate * (1 + s.multishot) * crit(s, 0.08);
const blade = (s: Stats) => s.dmg * s.melee * s.fireRate * s.swing * crit(s, 0.08);
const magic = (s: Stats) => s.spell / s.spellCd;

describe("the web", () => {
  it("makes the same hero whatever order the nodes were taken in", () => {
    for (const cls of CLASS_IDS) for (const p of PLANS) {
      const taken = follow(cls, p, MAX_POINTS);
      const want = statsOf(cls, taken);
      for (const other of [[...taken].reverse(), rooted(cls, taken)]) {
        const got = statsOf(cls, other);
        for (const k of Object.keys(want) as (keyof Stats)[]) expect(got[k], `${cls} ${p.id} ${k}`).toBeCloseTo(want[k], 6);
      }
    }
  });
  it("is one piece for every hero, and every node says what it does", () => {
    for (const cls of CLASS_IDS) {
      const all = treeOf(cls).map((n) => n.id);
      expect(rooted(cls, all).length).toBe(all.length - 1);
    }
    for (const n of NODES.values()) expect(linesOf(n).length, n.id).toBeGreaterThan(0);
    // 31 nodes in each of five branches and five for each hero: nothing has overwritten a namesake.
    expect(NODES.size).toBe(5 * 31 + 4 * 5);
    expect(new Set(EDGES.map(String)).size).toBe(EDGES.length);
    for (const [a, b] of EDGES) expect(NODES.has(a) && NODES.has(b), `${a}-${b}`).toBe(true);
  });

  it("keeps nodes from lying on each other", () => {
    for (const cls of CLASS_IDS) {
      const all = treeOf(cls);
      for (const a of all) for (const b of all) if (a.id < b.id) expect(Math.hypot(a.x - b.x, a.y - b.y), `${a.id} ${b.id}`).toBeGreaterThan(5);
    }
  });

  it("cannot be filled: the last level covers less than half", () => {
    expect(pointsAt(1)).toBeGreaterThan(0);
    expect(pointsAt(999)).toBe(MAX_POINTS);
    for (const cls of CLASS_IDS) expect(MAX_POINTS).toBeLessThan(treeOf(cls).length / 2);
  });

  it("gives back a node with everything that hung on it", () => {
    const taken = pathTo("gunner", [], "ks_glass");
    expect(taken.at(-1)).toBe("ks_glass");
    expect(rooted("gunner", taken.slice(1))).toEqual([]);
    expect(rooted("gunner", taken.slice(0, -1))).toEqual(taken.slice(0, -1));
  });

  it("drops foreign and loose nodes from a save", () => {
    expect(rooted("gunner", ["runner_pow", "ks_iron", "nonsense", "fire_m1"])).toEqual(["fire_m1"]);
    expect(rooted("gunner", ["fire_m1", "fire_m2"], 1)).toEqual(["fire_m1"]);
  });
});

describe("builds", () => {
  it("lets every hero follow every plan along the roads", () => {
    for (const cls of CLASS_IDS) for (const p of PLANS) for (const points of [4, 20, MAX_POINTS]) {
      const taken = follow(cls, p, points);
      expect(taken.length).toBeLessThanOrEqual(points);
      expect(new Set(taken).size).toBe(taken.length);
      const seen = new Set([START[cls]]);
      for (const id of taken) {
        expect(neighbours(id).some((n) => seen.has(n)), id).toBe(true);
        seen.add(id);
      }
    }
  });

  it("makes a glass cannon, a tank and a brawler out of anybody", () => {
    const rows: Record<string, string>[] = [];
    for (const cls of CLASS_IDS) {
      const bare = statsOf(cls, []);
      const at = (id: string, points = MAX_POINTS) => statsOf(cls, follow(cls, plan(id), points));
      const glass = at("glass");
      const tank = at("tank");
      const melee = at("melee");
      const mage = at("mage");
      for (const [id, s] of Object.entries({ glass, tank, melee, mage, storm: at("storm") })) {
        rows.push({ cls, id, gun: (gun(s) / gun(bare)).toFixed(2), blade: (blade(s) / blade(bare)).toFixed(2), magic: (magic(s) / magic(bare)).toFixed(2), tough: (toughness(s) / toughness(bare)).toFixed(2), hp: `${s.maxHp}+${s.shield}` });
      }
      if (process.env.SHOW) process.stdout.write(rows.splice(0).map((r) => Object.values(r).join("\t")).join("\n") + "\n");
      expect(gun(glass) / gun(bare)).toBeGreaterThan(2.2);
      expect(toughness(glass)).toBeLessThan(toughness(bare) * 0.6);
      expect(toughness(tank) / toughness(bare)).toBeGreaterThan(2.2);
      expect(blade(melee) / blade(bare)).toBeGreaterThan(2);
      expect(blade(melee)).toBeGreaterThan(gun(melee) * 1.8);
      expect(magic(mage) / magic(bare)).toBeGreaterThan(2);
      // Nobody gets everything, and no build runs away from the rest.
      for (const s of [glass, tank, melee, mage]) {
        expect(gun(s) / gun(bare)).toBeLessThan(6);
        expect(toughness(s) / toughness(bare)).toBeLessThan(5.5);
      }
      expect(gun(tank)).toBeLessThan(gun(glass));
      // Half of the levels already carry a keystone.
      for (const id of ["glass", "tank", "melee", "mage", "storm"]) expect(follow(cls, plan(id), 28).some((n) => NODES.get(n)?.kind === "keystone"), `${cls} ${id}`).toBe(true);
    }
  });

  it("keeps every plan within twice of the middle at any level", () => {
    const list = trees();
    for (const i of POINTS.keys()) {
      const all = list.map((r) => worth(r.at[i], r.bare)).sort((a, b) => a - b);
      const mid = all[all.length >> 1];
      expect(all[0], `weakest at ${POINTS[i]}`).toBeGreaterThan(mid / 2);
      expect(all[all.length - 1], `strongest at ${POINTS[i]}`).toBeLessThan(mid * 2);
    }
  });

  it("never lets armor reach immunity", () => {
    const s = baseStats();
    s.armor = 3;
    expect(settle(s).armor).toBe(ARMOR_CAP);
  });

  it("knows its rules by name", () => {
    expect(flagsOf(["fire_rage", "fire_m1"])).toEqual(new Set(["rage"]));
  });
});

describe("the arsenal", () => {
  it("reaches the rest of the crew: every weapon passes the wire", () => {
    const p = { x: 1, y: 2, z: 3 };
    for (const w of SHELF) {
      for (const m of [
        { k: "fx", fx: { f: "shot", w, a: p, b: Array.from({ length: 7 }, () => p) } },
        { k: "fx", fx: { f: "throw", w, p, v: p } },
        { k: "hello", name: "A", color: 1, level: 3, weapons: [w, "smg"], cls: "runner" },
      ]) expect(parseClientMsg(JSON.stringify(m)), w).toEqual(m);
    }
  });
  it("gives every hero five weapons of his own, one of them a blade", () => {
    const all = CLASS_IDS.flatMap((c) => [...CLASSES[c].kit.w, ...CLASSES[c].arms]);
    expect(new Set(all).size).toBe(20);
    for (const c of CLASS_IDS) expect(CLASSES[c].arms.filter((id) => WEAPONS[id].kind === "melee")).toHaveLength(1);
  });
  it("only grows at the end, so older ids keep their numbers", () => {
    expect(SHELF.slice(0, 10)).toEqual(["revolver", "smg", "shotgun", "rail", "launcher", "tesla", "bow", "flame", "disc", "needle"]);
  });
});
