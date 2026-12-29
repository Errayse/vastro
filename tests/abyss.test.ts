import { describe, expect, it } from "vitest";
import { abyssLevel, BOT_PARTS, darkBurn, DEEP_CAP, deepPoints, giftAt, isLair, lightFor, lightForPoint, plainBot, burnOf, tankOf, WAY_IDS } from "../src/game/data/abyss";
import { ALL_BOONS, BOONS, foulIn, holyOf, holyPrice, rollBoons } from "../src/game/data/boons";
import { ENEMIES } from "../src/game/data/enemies";
import { baseStats, PERK_BY_ID, settle } from "../src/game/data/perks";
import { HostSim } from "../src/game/sim/host";
import { parseClientMsg, parseHostMsg } from "../src/game/sim/parse";
import { ES, PF, type HostMsg } from "../src/game/sim/protocol";
import { railOf, World } from "../src/game/world/world";
import { dumpWorld, readDump } from "../src/game/world/dump";
import { makeRng } from "../src/game/core/util";

/** A crew that stands where it is told and never dies. */
function crew(n = 1, seed = 5) {
  const heard: HostMsg[] = [];
  const sim = new HostSim((m) => heard.push(m), 1);
  for (let i = 0; i < n; i++) sim.addPlayer({ slot: i, name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] });
  sim.start(seed);
  const stand = (slot: number, x: number, z: number) => sim.setState(slot, { x, y: sim.world.height(x, z), z, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: "revolver", flags: PF.ground });
  const all = (x: number, z: number) => { for (let i = 0; i < n; i++) stand(i, x + i * 0.4, z); };
  const abyss = () => {
    if (!sim.abyss) throw new Error("not in the abyss");
    return sim.abyss;
  };
  /** Lets time pass beside the robot; `strike` kills whatever has come. */
  const run = (seconds: number, strike: boolean, until: () => boolean = () => false) => {
    let t = 0;
    for (; t < seconds && !until(); t += 0.1) {
      all(abyss().at.x + 1, abyss().at.z);
      if (strike) for (const e of [...sim.enemies.values()]) if (e.state !== ES.spawn) sim.kill(e, 0, false);
      sim.update(0.1);
    }
    return t;
  };
  return { sim, heard, stand, all, abyss, run };
}

describe("floors of the abyss", () => {
  it("are whole at any depth and by any way", { timeout: 60_000 }, () => {
    for (let depth = 1; depth <= 28; depth++) {
      const way = WAY_IDS[depth % WAY_IDS.length];
      const w = new World(depth * 7919, 1, abyssLevel(depth, depth, way));
      expect(w.faults, `${depth}`).toEqual([]);
      expect(w.pois.filter((p) => p.kind === "door").length).toBe(2);
      expect(w.pois.some((p) => p.kind === "hearth") && w.pois.some((p) => p.kind === "font")).toBe(true);
      const rail = railOf(w);
      for (const p of rail) expect(w.walk.far(p.x, p.z)).toBeLessThan(Infinity);
    }
  });
  it("come out the same on every machine and travel whole", () => {
    const l = abyssLevel(3, 4, "cruel");
    const a = new World(99, 0, l);
    expect(new World(99, 0, l).sum).toBe(a.sum);
    const back = readDump(dumpWorld(a).join(""), a.props.map((p) => p.model));
    expect(back).not.toBeNull();
    if (!back) return;
    const b = new World(99, 0, l, back);
    expect(b.pois).toEqual(a.pois);
    // The robot walks by its own map on every screen, so the way must be the same length.
    expect(Math.abs((railOf(b).at(-1)?.s ?? 0) - (railOf(a).at(-1)?.s ?? 0))).toBeLessThan(1.5);
  });
});

describe("the way down", () => {
  it("opens at the bottom of a dungeon, and only when the whole crew wants it", () => {
    const { sim, stand } = crew(2);
    sim.loadStage(0);
    const mouth = sim.world.pois.find((p) => p.kind === "cave");
    if (!mouth) throw new Error("no mouth");
    sim.descend(mouth);
    const rift = sim.world.pois.find((p) => p.kind === "rift");
    if (!rift) throw new Error("no rift");
    stand(0, rift.x + 1, rift.z);
    stand(1, rift.x - 40, rift.z);
    sim.handle(0, { k: "use", id: rift.id });
    sim.update(0.1);
    expect(sim.phase).toBe("delve");
    expect(sim.hud().votes).toEqual([0]);
    stand(1, rift.x - 1, rift.z);
    sim.handle(1, { k: "use", id: rift.id });
    sim.update(0.1);
    expect(sim.phase).toBe("abyss");
    expect(sim.abyss?.depth).toBe(1);
    // Nothing leads back up.
    expect(sim.world.pois.some((p) => p.kind === "cave" || p.kind === "tram")).toBe(false);
  });

  it.each([1, 4])("goes floor by floor for a crew of %i, with ambushes, drilling and a master on the fifth", { timeout: 90_000 }, (n) => {
    const { sim, heard, all, abyss, run } = crew(n);
    sim.dive();
    for (let floor = 1; floor <= 6; floor++) {
      const a = abyss();
      expect(a.depth).toBe(floor);
      heard.length = 0;
      const t = run(400, true, () => {
        a.fuel = Math.max(a.fuel, 60);
        // Bosses take their time; the test does not.
        for (const e of sim.enemies.values()) if (e.def.boss && a.st === "lair") sim.kill(e, 0, false);
        return a.st === "rest";
      });
      expect(t, `floor ${floor}`).toBeLessThan(300);
      const cues = heard.filter((m) => m.k === "cue").map((m) => (m.k === "cue" ? m.c : ""));
      expect(cues.filter((c) => c === "ambush").length).toBe(2);
      expect(cues.includes("drill")).toBe(!isLair(floor));
      expect(heard.some((m) => m.k === "phase" && m.boss)).toBe(isLair(floor));
      expect(heard.some((m) => m.k === "floor" && m.depth === floor)).toBe(true);
      for (const m of heard) expect(parseHostMsg(JSON.stringify(m)), JSON.stringify(m).slice(0, 200)).not.toBeNull();
      // The calm: nobody comes.
      run(8, false);
      expect(sim.enemies.size).toBe(0);
      a.ways = ["calm", "hungry"];
      const door = sim.world.pois.filter((p) => p.kind === "door")[0];
      all(door.x + 1, door.z);
      for (let i = 0; i < n; i++) sim.handle(i, { k: "use", id: door.id });
      sim.update(0.1);
    }
    expect(sim.phase).toBe("abyss");
    expect(sim.hud().abyss?.depth).toBe(7);
  });

  it("keeps telling guests the truth after an ambush that ran out of time", () => {
    const { sim, heard, abyss, run } = crew(2);
    sim.dive("calm");
    const a = abyss();
    a.s = a.length * 0.35;
    run(1, false, () => a.st === "trap");
    expect(a.st).toBe("trap");
    a.t = 0.01;
    heard.length = 0;
    run(3, false);
    expect(a.st).toBe("walk");
    const huds = heard.filter((m) => m.k === "hud");
    expect(huds.length).toBeGreaterThan(4);
    for (const m of huds) expect(parseHostMsg(JSON.stringify(m))).not.toBeNull();
  });

  it("never leaves the crew without foes while the robot walks", () => {
    const { sim, run } = crew();
    sim.dive();
    run(9, false);
    expect(sim.enemies.size).toBeGreaterThan(2);
    let empty = 0;
    for (let i = 0; i < 40; i++) {
      run(0.5, i % 6 === 0);
      if (!sim.enemies.size) empty += 0.5;
    }
    expect(empty).toBeLessThan(9);
  });
});

describe("the robot", () => {
  it("stops without fire, waits for its crew and eats coal", () => {
    const { sim, stand, abyss, run } = crew();
    sim.dive();
    const a = abyss();
    a.fuel = 0;
    run(2, true);
    expect(a.s).toBe(0);
    a.coal[0] = 3;
    sim.handle(0, { k: "feed" });
    expect(a.coal[0]).toBe(0);
    expect(a.fuel).toBeGreaterThan(60);
    run(2, true);
    const s = a.s;
    expect(s).toBeGreaterThan(3);
    const far = sim.world.arena;
    stand(0, far.x, far.z);
    for (let i = 0; i < 20; i++) sim.update(0.1);
    expect(a.s).toBeLessThan(s + 0.5);
  });
  it("takes brass for parts, beside it and no further than they go", () => {
    const { sim, abyss, run } = crew();
    sim.dive();
    const a = abyss();
    run(0.2, true);
    a.brass = 500;
    for (const p of BOT_PARTS) for (let i = 0; i < 6; i++) sim.handle(0, { k: "tune", id: p.id });
    for (const p of BOT_PARTS) expect(a.bot[p.id]).toBe(p.max);
    a.bot = plainBot();
    a.brass = 1;
    sim.handle(0, { k: "tune", id: "wick" });
    expect(a.bot.wick).toBe(0);
  });
  it("can be kept alight: a fed fire lasts a floor, an unfed one does not last three", () => {
    const walk = 340 / 3.7 + 26 + 40;
    for (const depth of [1, 5, 10, 20]) {
      const spent = burnOf(plainBot(), depth, "calm") * walk;
      expect(spent / tankOf(plainBot())).toBeGreaterThan(1.1);
      expect(spent / tankOf(plainBot())).toBeLessThan(2.6);
    }
  });
});

describe("messages", () => {
  it("lets nothing strange through", () => {
    expect(parseClientMsg(JSON.stringify({ k: "feed" }))).not.toBeNull();
    expect(parseClientMsg(JSON.stringify({ k: "tune", id: "wick" }))).not.toBeNull();
    expect(parseClientMsg(JSON.stringify({ k: "tune", id: "constructor" }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ k: "flare", p: { x: 1, y: 2, z: 3 } }))).not.toBeNull();
    expect(parseClientMsg(JSON.stringify({ k: "flare", p: { x: null, y: 2, z: 3 } }))).toBeNull();
    expect(parseHostMsg(JSON.stringify({ k: "floor", depth: 3, way: "calm" }))).not.toBeNull();
    expect(parseHostMsg(JSON.stringify({ k: "floor", depth: 3, way: "up" }))).toBeNull();
  });
});

describe("gifts of the underground", () => {
  it("each corrupted one gives, takes and can be made clean", () => {
    const foul = BOONS.filter((b) => b.tier === "corrupt");
    expect(foul.length).toBeGreaterThanOrEqual(9);
    for (const b of foul) {
      expect(b.price, b.id).toBeTruthy();
      expect(b.curse, b.id).toBeTruthy();
      const holy = PERK_BY_ID.get(holyOf(b.id));
      expect(holy, b.id).toBeTruthy();
      const dirty = baseStats();
      b.apply?.(dirty, 1);
      const clean = baseStats();
      holy?.apply?.(clean, 1);
      expect(settle(dirty), b.id).not.toEqual(settle(clean));
      expect(clean, b.id).not.toEqual(baseStats());
    }
    expect(new Set(ALL_BOONS.map((b) => b.id)).size).toBe(ALL_BOONS.length);
  });
  it("offers only what the hero does not carry, clean or not", () => {
    const build: Record<string, number> = { c_fever: 1, [holyOf("c_soul")]: 1 };
    const r = makeRng(3);
    for (let i = 0; i < 60; i++) {
      const ids = rollBoons(r, build, "corrupt").map((b) => b.id);
      expect(new Set(ids).size).toBe(3);
      expect(ids).not.toContain("c_fever");
      expect(ids).not.toContain("c_soul");
    }
    expect(foulIn(build).map((b) => b.id)).toEqual(["c_fever"]);
    expect(holyPrice(build, 0)).toBeGreaterThan(holyPrice({}, 0));
  });
});

describe("light of the depth", () => {
  it("turns into points of the tree, slower and slower, up to a limit", () => {
    expect(deepPoints(0)).toBe(0);
    for (let n = 1; n <= DEEP_CAP; n++) {
      expect(deepPoints(lightForPoint(n))).toBe(n);
      expect(deepPoints(lightForPoint(n) - 1)).toBe(n - 1);
    }
    expect(deepPoints(1e9)).toBe(DEEP_CAP);
    expect(lightFor(4, "fall")).toBe(lightFor(4, "calm") + lightFor(3, "calm"));
    expect(["corrupt", "blessed", "divine"].every((t) => [1, 2, 3, 4, 5].some((d) => giftAt(d) === t))).toBe(true);
  });
  it("the dark forgives a moment and kills within half a minute", () => {
    expect(darkBurn(1, 1)).toBe(0);
    let hp = 1;
    let t = 0;
    for (; hp > 0 && t < 60; t += 0.1) hp -= darkBurn(Math.min(20, t), 1) * 0.1;
    expect(t).toBeGreaterThan(8);
    expect(t).toBeLessThan(30);
  });
});

it("every foe of the abyss exists and can walk its halls", () => {
  for (let d = 1; d < 30; d++) for (const id of Object.keys(abyssLevel(d, d, "calm").enemies)) expect(ENEMIES).toHaveProperty(id);
});
