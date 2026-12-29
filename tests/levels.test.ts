import { describe, expect, it } from "vitest";
import { HOME, LANDS, LEVELS, levelProblems, planRun, type LandType, type Level } from "../src/game/data/levels";
import { PROP_MODELS } from "../src/game/render/assets";
import { HostSim } from "../src/game/sim/host";
import { parseHostMsg } from "../src/game/sim/parse";
import { PF, type HostMsg, type PlayerState } from "../src/game/sim/protocol";
import { dumpWorld, MAX_PARTS, readDump } from "../src/game/world/dump";
import { Flow } from "../src/game/world/flow";
import { World } from "../src/game/world/world";

const state = (p: { x: number; y: number; z: number }): PlayerState => ({ x: p.x, y: p.y, z: p.z, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: "revolver", flags: PF.ground });
const of = (land: LandType) => LEVELS.find((l) => l.land === land) as Level;
const seeds = (n: number) => Array.from({ length: n }, (_, i) => Math.imul(i + 1, 0x51ed270b) >>> 0);

describe("level descriptions", () => {
  it("are all valid, under names of their own", () => {
    for (const l of LEVELS) expect(levelProblems(l), l.id).toEqual([]);
    expect(new Set(LEVELS.map((l) => l.id)).size).toBe(LEVELS.length);
    expect(new Set(LEVELS.map((l) => l.land))).toEqual(new Set(LANDS));
  });
  it("say what is wrong with them", () => {
    const wrong = (patch: object) => levelProblems({ ...HOME[0], ...patch }).join(" ");
    for (const v of [null, [], "x", 5]) expect(levelProblems(v)).toHaveLength(1);
    expect(wrong({ land: "lava" })).toMatch(/^land: .*canyon/);
    expect(wrong({ chapter: 3 })).toMatch(/^chapter/);
    expect(wrong({ enemies: { shade: 1, moth: 1, eclipse: 1 } })).toMatch(/eclipse/);
    expect(wrong({ enemies: { shade: 1e9, moth: 1, crab: 1 } })).toMatch(/shade/);
    expect(wrong({ events: ["duel", "duel"] })).toMatch(/^events/);
    expect(wrong({ name: "а".repeat(200) })).toMatch(/^name/);
    expect(wrong({ colour: "red" })).toMatch(/^colour/);
  });
});

describe("a run", () => {
  it("never visits one kind of land twice, and takes other levels next time", () => {
    const met = new Set<string>();
    for (const s of seeds(200)) {
      const run = planRun(s);
      expect(run.map((l) => l.chapter)).toEqual([0, 1, 2]);
      expect(new Set(run.map((l) => l.land)).size).toBe(3);
      for (const l of run) met.add(l.id);
    }
    expect(met.size).toBe(LEVELS.length);
  });
});

describe("generated ground", () => {
  it.each(LEVELS.map((l) => [l.id, l] as const))("%s can be finished on foot", (_, l) => {
    for (const s of seeds(6)) {
      const w = new World(s, l.chapter, l);
      expect(w.faults, `${s}`).toEqual([]);
      for (const p of w.pois) if (!p.high) expect(w.walk.far(p.x, p.z), `${s}/${p.kind}`).toBeLessThan(900);
      // The boss needs level ground all over the arena.
      for (let a = 0; a < 6.28; a += 0.5) for (const r of [10, 20, 26]) expect(Math.abs(w.height(w.arena.x + Math.cos(a) * r, w.arena.z + Math.sin(a) * r) - w.arena.y)).toBeLessThan(1);
      for (const v of w.heights) expect(Number.isFinite(v)).toBe(true);
    }
  }, 30_000);

  it("throws from every pad onto solid ground", () => {
    for (const l of LEVELS) {
      const w = new World(4711, l.chapter, l);
      for (const p of w.pads) {
        const v = { x: p.x, y: p.y + 0.2, z: p.z, up: p.vy };
        for (let i = 0; i < 600 && (v.up > 0 || v.y > w.height(v.x, v.z)); i++) {
          v.x += p.vx / 60;
          v.z += p.vz / 60;
          v.up -= (v.up < 0 ? 24 * 1.18 : 24) / 60;
          v.y += v.up / 60;
        }
        expect(w.height(v.x, v.z), l.id).toBeGreaterThan(-3);
      }
    }
  });
});

describe("the same island for everybody", () => {
  it("has one checksum per seed", () => {
    const l = of("archipelago");
    expect(new World(5, l.chapter, l).sum).toBe(new World(5, l.chapter, l).sum);
    expect(new World(5, l.chapter, l).sum).not.toBe(new World(6, l.chapter, l).sum);
  });

  it("arrives whole when a player asks for it, and only at that player", () => {
    const sent: [HostMsg, number | undefined][] = [];
    const sim = new HostSim((m, to) => sent.push([m, to]), 0);
    for (const slot of [0, 1]) sim.addPlayer({ slot, name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] });
    sim.start(77);
    const stage = parseHostMsg(JSON.stringify(sent.find(([m]) => m.k === "stage")?.[0]));
    if (stage?.k !== "stage") throw new Error("no stage");
    expect(new World(stage.seed, stage.stage, stage.isle).sum).toBe(stage.sum);
    sent.length = 0;
    sim.handle(1, { k: "chart" });
    const parts = sent.flatMap(([m, to]) => {
      const p = parseHostMsg(JSON.stringify(m));
      expect(to).toBe(1);
      return p?.k === "chart" ? [p.part] : [];
    });
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.length).toBeLessThanOrEqual(MAX_PARTS);
    const dump = readDump(parts.join(""), PROP_MODELS);
    if (!dump) throw new Error("no dump");
    const w = new World(1, 0, sim.world.level, dump);
    expect(w.pois).toEqual(sim.world.pois);
    expect(w.colliders).toEqual(sim.world.colliders);
    expect(w.near(w.arena.x, w.arena.z).length).toBe(sim.world.near(w.arena.x, w.arena.z).length);
    for (let i = 0; i < w.heights.length; i += 97) expect(w.heights[i]).toBeCloseTo(sim.world.heights[i], 2);
  });

  it("refuses a broken one", () => {
    const w = new World(3, 0, HOME[0]);
    const raw = dumpWorld(w).join("");
    expect(readDump(raw, PROP_MODELS)).not.toBeNull();
    for (const bad of ["", "{}", "null", raw.slice(0, -9), raw.replace('"model":"tram"', '"model":"nope"'), raw.replace('"kind":"gate"', '"kind":"door"'), raw.replace(/"tideY":[^,]+/, '"tideY":null')]) expect(readDump(bad, PROP_MODELS)).toBeNull();
  });
});

describe("finding the way", () => {
  it("leads around walls and over bridges without a step into the abyss", () => {
    for (const land of ["canyon", "archipelago", "ring", "mountains"] as const) {
      const l = of(land);
      const w = new World(1234, l.chapter, l);
      const flow = new Flow(w.heights, w.arena.x, w.arena.z);
      const at = { x: w.spawn.x, z: w.spawn.z };
      for (let i = 0; i < 4000 && flow.far(at.x, at.z) > 6; i++) {
        const g = flow.next(w, at.x, at.z);
        if (!g) break;
        const d = Math.hypot(g.x - at.x, g.z - at.z) || 1;
        at.x += ((g.x - at.x) / d) * Math.min(d, 0.3);
        at.z += ((g.z - at.z) / d) * Math.min(d, 0.3);
        expect(w.height(at.x, at.z), land).toBeGreaterThan(-3);
      }
      expect(flow.far(at.x, at.z), land).toBeLessThanOrEqual(6);
    }
  });

  it.each(["canyon", "archipelago", "ring", "mountains"] as const)("brings a walker to a player far away: %s", (land) => {
    const l = of(land);
    for (const seed of [1234, 15, ...seeds(4)]) {
      const sim = new HostSim(() => {}, 0);
      sim.addPlayer({ slot: 0, name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] });
      sim.start(seed);
      sim.loadStage(l.chapter, l);
      const w = sim.world;
      const flow = new Flow(w.heights, w.spawn.x, w.spawn.z);
      // The nearest beacon that cannot be reached in a straight line.
      const from = w.pois.filter((p) => p.kind === "beacon" && !w.open(p.x, p.z, w.spawn.x, w.spawn.z)).sort((a, b) => flow.far(a.x, a.z) - flow.far(b.x, b.z))[0];
      if (!from) continue;
      const e = sim.spawn("brute", from.x + 3, from.z, false);
      let best = Infinity;
      for (let i = 0; i < 30 * 90 && best > 8; i++) {
        sim.setState(0, state(w.spawn));
        sim.update(1 / 30);
        best = Math.min(best, Math.hypot(e.x - w.spawn.x, e.z - w.spawn.z));
      }
      expect(best, `seed ${seed}`).toBeLessThanOrEqual(8);
    }
  }, 60_000);
});

describe("errands on every land", () => {
  it.each(LEVELS.map((l) => [l.id, l] as const))("%s: both can be taken", (_, l) => {
    for (const s of seeds(3)) {
      for (const q of l.events) {
        const sim = new HostSim(() => {}, 0);
        sim.addPlayer({ slot: 0, name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] });
        sim.start(s);
        sim.loadStage(l.chapter, l);
        const poi = sim.world.pois.find((p) => p.quest === q);
        if (!poi) throw new Error(q);
        sim.setState(0, state(poi));
        sim.handle(0, { k: "use", id: poi.id });
        expect(sim.island.quest?.q, `${s}/${q}`).toBe(q);
        for (const p of sim.island.quest?.pts ?? []) expect(sim.world.walk.far(p[0], p[2]), `${s}/${q}`).toBeLessThan(Infinity);
      }
    }
  }, 60_000);

  it.each(LEVELS.filter((l) => l.events.includes("fireflies")).map((l) => [l.id, l] as const))("%s: a guarded swarm arrives", (_, l) => {
    for (const s of [15, ...seeds(12)]) {
      const sim = new HostSim(() => {}, 0);
      sim.addPlayer({ slot: 0, name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] });
      sim.start(s);
      sim.loadStage(l.chapter, l);
      const poi = sim.world.pois.find((p) => p.quest === "fireflies");
      if (!poi) throw new Error("no errand");
      sim.setState(0, state(poi));
      sim.handle(0, { k: "use", id: poi.id });
      for (let i = 0; i < 74 * 30 && sim.island.quest; i++) {
        const [x, y, z] = sim.island.quest.pts[0];
        sim.setState(0, state({ x, y: y - 2, z }));
        for (const e of [...sim.enemies.values()]) sim.kill(e, 0, false);
        sim.update(1 / 30);
      }
      expect(sim.island.done, `seed ${s}`).toBe(1);
    }
  }, 60_000);
});
