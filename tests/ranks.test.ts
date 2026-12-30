import { describe, expect, it } from "vitest";
import { makeRng } from "../src/game/core/util";
import { CLASS_IDS } from "../src/game/data/classes";
import { ENEMIES } from "../src/game/data/enemies";
import { fits, lengthOf, PATH_IDS, PATHS, pathOf, PERK_BY_ID, PERKS, rollPerks, stepsOf, type Build } from "../src/game/data/perks";
import { AFFIXES, affixesOf, harmOf, has, maskOf, payOf, rollAffixes, UNIQUES } from "../src/game/data/ranks";
import { HostSim, xpNeed } from "../src/game/sim/host";
import { parseClientMsg, parseHostMsg } from "../src/game/sim/parse";
import { decodeSnapshot, PF, type HostMsg } from "../src/game/sim/protocol";

function game() {
  const msgs: HostMsg[] = [];
  const sim = new HostSim((m) => msgs.push(m), 0);
  sim.addPlayer({ slot: 0, name: "P", color: 0, level: 1, weapons: ["revolver", "smg"] });
  sim.start(11);
  const at = sim.world.spawn;
  const stand = () => sim.setState(0, { ...at, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: "revolver", flags: PF.ground });
  stand();
  sim.pause = true;
  const run = (sec: number) => { for (let i = 0; i < sec * 30; i++) { stand(); sim.update(1 / 30); } };
  return { sim, msgs, at, run };
}

describe("ways of the elements", () => {
  it("offers three different elements first, and nothing but the chosen way until its end", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = makeRng(seed);
      const build: Build = {};
      const first = rollPerks(r, build, 0, 3);
      expect(new Set(first.map((p) => PATHS[p.path!].element)).size).toBe(3);
      const { path } = first[seed % 3];
      build[first[seed % 3].id] = 1;
      for (let n = 0; n < 200 && pathOf(build); n++) {
        const list = rollPerks(r, build, 1, 3, n % 5 ? "common" : "epic", CLASS_IDS[seed % 4]);
        expect(list).toHaveLength(3);
        for (const p of list) if (p.path) expect(p.path).toBe(path);
        const own = list.filter((p) => p.path);
        expect(own.length).toBeGreaterThan(0);
        for (const p of own) expect(stepsOf(build, path!)).toBeGreaterThanOrEqual(p.need ?? 0);
        build[own[0].id] = (build[own[0].id] ?? 0) + 1;
      }
      expect(stepsOf(build, path!)).toBe(lengthOf(path!));
      // Walked to the end: the others open again.
      expect(rollPerks(r, build, 0, 3).filter((p) => p.path).every((p) => p.path !== path && PATHS[p.path!].root === p.id)).toBe(true);
    }
  });

  it("keeps every way alike in length and free of dead ends", () => {
    for (const id of PATH_IDS) {
      expect(lengthOf(id), id).toBe(9);
      expect(PERK_BY_ID.get(PATHS[id].root)?.path).toBe(id);
      const build: Build = { [PATHS[id].root]: 1 };
      while (stepsOf(build, id) < lengthOf(id)) {
        const next = PERKS.find((p) => p.path === id && fits(build, p));
        expect(next, `${id} after ${stepsOf(build, id)}`).toBeDefined();
        build[next!.id] = (build[next!.id] ?? 0) + 1;
      }
    }
  });

  it("asks for more experience with every level", () => {
    for (let l = 1; l < 40; l++) expect(xpNeed(l + 1)).toBeGreaterThan(xpNeed(l));
  });
});

describe("ranks of foes", () => {
  it("pays more for every rank and every affix", () => {
    for (const type of ["shade", "crab", "brute"] as const) {
      expect(payOf(type, 1, 0)).toBeGreaterThan(payOf(type, 0, 0));
      expect(payOf(type, 2, 0)).toBeGreaterThan(payOf(type, 1, 0));
      expect(payOf(type, 3, 0)).toBeGreaterThan(payOf(type, 2, 0));
      for (const a of AFFIXES) expect(payOf(type, 2, maskOf([a])), a).toBeGreaterThan(payOf(type, 2, 0));
    }
    expect(payOf("ringer", 0, 0)).toBe(ENEMIES.ringer.sparks);
  });

  it("hangs one affix on the marked, two or three on the rare, and its own on the named", () => {
    const r = makeRng(4);
    for (let i = 0; i < 200; i++) {
      expect(affixesOf(rollAffixes(r, "shade", 1, 2))).toHaveLength(1);
      expect([2, 3]).toContain(affixesOf(rollAffixes(r, "shade", 2, 2)).length);
      expect(has(rollAffixes(r, "moth", 2, 2), "blaze")).toBe(false);
    }
    for (const [t, u] of Object.entries(UNIQUES)) expect(affixesOf(rollAffixes(r, t as "shade", 3, 0)).sort()).toEqual([...u.affixes].sort());
  });

  it("carries rank and affixes over the wire", () => {
    const { sim, at } = game();
    const e = sim.spawn("crab", at.x + 9, at.z, 3);
    const s = decodeSnapshot(sim.snapshot())?.enemies.find((v) => v.id === e.id);
    expect(s).toMatchObject({ rank: 3, affixes: maskOf(UNIQUES.crab!.affixes) });
    expect(harmOf(s!)).toBe(harmOf(e));
    expect(parseClientMsg('{"k":"xp","mul":1,"burn":99,"cold":1,"spread":0}')).toBeNull();
    expect(parseClientMsg('{"k":"xp","mul":1.2,"burn":2.8,"cold":1.8,"spread":6}')).not.toBeNull();
  });

  it("splits into small fry that pays nothing", () => {
    const { sim, msgs, at } = game();
    const e = sim.spawn("brute", at.x + 6, at.z, 2);
    e.affixes = maskOf(["split"]);
    sim.kill(e, 0, false);
    const small = [...sim.enemies.values()].filter((o) => o.free);
    expect(small).toHaveLength(3);
    msgs.length = 0;
    const { xp, level } = sim;
    for (const o of small) sim.kill(o, 0, false);
    const dead = msgs.filter((m) => m.k === "die");
    expect(dead.map((m) => m.sp)).toEqual([0, 0, 0]);
    expect([sim.xp, sim.level]).toEqual([xp, level]);
    for (const m of msgs) expect(parseHostMsg(JSON.stringify(m)), m.k).not.toBeNull();
  });

  it("heals the hardy, drives on those near a leader and throws lightning", () => {
    const { sim, msgs, at, run } = game();
    const e = sim.spawn("mourner", at.x + 12, at.z, 2);
    e.affixes = maskOf(["mend", "leader", "storm"]);
    e.hp = e.maxHp * 0.5;
    e.hurtAt = sim.time;
    const o = sim.spawn("shade", at.x + 14, at.z, 0);
    run(2);
    expect(e.hp).toBeCloseTo(e.maxHp * 0.5);
    expect(o.urged).toBeGreaterThan(sim.time - 0.1);
    run(5);
    expect(e.hp).toBeGreaterThan(e.maxHp * 0.55);
    expect(msgs.some((m) => m.k === "tele")).toBe(true);
  });

  it("lets fire jump from the dead only for those who have learned it", () => {
    for (const spread of [0, 6]) {
      const { sim, at } = game();
      sim.handle(0, { k: "xp", mul: 1, burn: 2, cold: 1, spread });
      const a = sim.spawn("shade", at.x + 6, at.z, 0);
      const b = sim.spawn("shade", at.x + 8, at.z, 0);
      sim.damage(a, 1, 0, false, "fire", 1, true);
      expect(a.burnDps).toBeCloseTo((0.22 + 8) * 2);
      sim.kill(a, 0, false);
      expect(b.burn > 0).toBe(spread > 0);
    }
  });
});
