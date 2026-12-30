import { describe, expect, it } from "vitest";
import { makeRng } from "../src/game/core/util";
import { HOME, LANDS, LEVELS, levelProblems, planRun, SIZES, type LandType, type Level } from "../src/game/data/levels";
import { PROP_MODELS } from "../src/game/render/assets";
import { HostSim } from "../src/game/sim/host";
import type { Quest } from "../src/game/data/story";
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
    expect(wrong({ land: "cave", rule: "gaze" })).toMatch(/cave/);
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
    for (const s of seeds(4)) {
      const w = new World(s, l.chapter, l);
      expect(w.faults, `${s}`).toEqual([]);
      for (const p of w.pois) if (!p.high) expect(w.walk.far(p.x, p.z), `${s}/${p.kind}`).toBeLessThan(2400);
      // The boss needs level ground all over the arena.
      for (let a = 0; a < 6.28; a += 0.5) for (const r of [10, 20, 26]) expect(Math.abs(w.height(w.arena.x + Math.cos(a) * r, w.arena.z + Math.sin(a) * r) - w.arena.y)).toBeLessThan(1);
      for (const v of w.heights) expect(Number.isFinite(v)).toBe(true);
    }
  }, 120_000);

  it("fits the numbers it travels in, at every size", () => {
    for (const size of SIZES) {
      const w = new World(8, 0, { ...HOME[0], size });
      // Positions go over the network as 16 bits in steps of 1/64 m.
      expect(w.half).toBeLessThan(505);
      expect(w.heights.length).toBe(w.grid ** 2);
      expect(w.faults).toEqual([]);
    }
  });

  it("finds along a ray what a look at every obstacle finds", () => {
    const l = of("forest");
    const w = new World(21, l.chapter, l);
    const rng = makeRng(4);
    let hits = 0;
    for (let i = 0; i < 400; i++) {
      const c = w.colliders[Math.floor(rng() * w.colliders.length)];
      const o = { x: c.x + (rng() - 0.5) * 80, y: c.y1 - 1, z: c.z + (rng() - 0.5) * 80 };
      if (w.height(o.x, o.z) > o.y) continue;
      const len = Math.hypot(c.x - o.x, c.z - o.z);
      const d = { x: (c.x - o.x) / len, y: 0, z: (c.z - o.z) / len };
      // The ray points at the middle of the obstacle, so something stops it no later than that.
      const hit = w.raycast(o, d, 200);
      expect(hit?.t ?? Infinity).toBeLessThanOrEqual(len + 0.01);
      hits++;
    }
    expect(hits).toBeGreaterThan(200);
  });

  it("throws from every pad onto solid ground", () => {
    for (const l of LEVELS) {
      const w = new World(4711, l.chapter, l);
      for (const p of w.pads) {
        const v = { x: p.x, y: p.y + 0.2, z: p.z, up: p.vy };
        for (let i = 0; i < 600 && (v.up > 0 || v.y > w.ground(v.x, v.z, v.y, 0.3)); i++) {
          v.x += p.vx / 60;
          v.z += p.vz / 60;
          v.up -= (v.up < 0 ? 24 * 1.18 : 24) / 60;
          v.y += v.up / 60;
        }
        // A pad under a floating rock throws onto the rock.
        expect(w.ground(v.x, v.z, v.y, 0.5), l.id).toBeGreaterThan(-3);
      }
    }
  }, 30_000);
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

  it("carries every island of the story, the tallest peaks included", { timeout: 60_000 }, () => {
    let top = 0;
    for (const l of LEVELS) {
      const w = new World(3, l.chapter, l);
      const parts = dumpWorld(w);
      expect(parts.length, l.id).toBeLessThanOrEqual(MAX_PARTS);
      const dump = readDump(parts.join(""), PROP_MODELS);
      if (!dump) throw new Error(l.id);
      for (let i = 0; i < w.heights.length; i++) {
        top = Math.max(top, w.heights[i]);
        if (w.roof && Math.abs((dump.roof?.[i] ?? NaN) - w.roof[i]) > 0.005) throw new Error(`${l.id}: vault`);
        if (Math.abs(dump.heights[i] - w.heights[i]) > 0.005) throw new Error(`${l.id}: ${w.heights[i]} became ${dump.heights[i]}`);
      }
    }
    expect(top).toBeGreaterThan(128);
    expect(top).toBeLessThan(230);
  });

  it("refuses a broken one", () => {
    const w = new World(3, 0, HOME[0]);
    const raw = dumpWorld(w).join("");
    expect(readDump(raw, PROP_MODELS)).not.toBeNull();
    for (const bad of ["", "{}", "null", raw.slice(0, -9), raw.replace('"model":"tram"', '"model":"nope"'), raw.replace('"kind":"gate"', '"kind":"nope"'), raw.replace(/"tideY":[^,]+/, '"tideY":null')]) expect(readDump(bad, PROP_MODELS)).toBeNull();
  });
});

describe("finding the way", () => {
  it("leads around walls and over bridges without a step into the abyss", () => {
    for (const land of ["canyon", "archipelago", "ring", "mountains", "cave"] as const) {
      const l = of(land);
      const w = new World(1234, l.chapter, l);
      const flow = new Flow(w.footing, w.arena.x, w.arena.z);
      const at = { x: w.spawn.x, z: w.spawn.z };
      for (let i = 0; i < 9000 && flow.far(at.x, at.z) > 6; i++) {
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

  it.each(["canyon", "archipelago", "ring", "mountains", "cave"] as const)("brings a walker to a player far away: %s", (land) => {
    const l = of(land);
    for (const seed of [1234, 15, ...seeds(4)]) {
      const sim = new HostSim(() => {}, 0);
      sim.addPlayer({ slot: 0, name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] });
      sim.start(seed);
      sim.loadStage(l.chapter, l);
      const w = sim.world;
      const flow = new Flow(w.footing, w.spawn.x, w.spawn.z);
      // The nearest place that cannot be reached in a straight line, no farther than an enemy still remembers its prey.
      const from = w.pois.filter((p) => !p.high && p.kind !== "tram" && !w.open(p.x, p.z, w.spawn.x, w.spawn.z) && flow.far(p.x, p.z) < 240 && Math.hypot(p.x - w.spawn.x, p.z - w.spawn.z) < 110)
        .sort((a, b) => flow.far(b.x, b.z) - flow.far(a.x, a.z))[0];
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
  }, 120_000);
});

describe("errands on every land", () => {
  it.each(LEVELS.map((l) => [l.id, l] as const))("%s: all of them can be taken", (_, l) => {
    for (const s of seeds(2)) {
      for (const q of new World(s, l.chapter, l).pois.flatMap((p) => p.quest ?? [])) {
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
  }, 120_000);

  const begin = (q: Quest, seed: number, l: Level = HOME[0]) => {
    const msgs: HostMsg[] = [];
    const sim = new HostSim((m) => {
      expect(parseHostMsg(JSON.stringify(m)), m.k).not.toBeNull();
      msgs.push(m);
    }, 0);
    sim.addPlayer({ slot: 0, name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] });
    sim.start(seed);
    sim.loadStage(l.chapter, { ...l, events: [q, "pearls"] });
    const poi = sim.world.pois.find((p) => p.quest === q);
    if (!poi) throw new Error(q);
    sim.setState(0, state(poi));
    sim.handle(0, { k: "use", id: poi.id });
    expect(sim.island.quest?.q).toBe(q);
    return { sim, msgs, poi, go: (p: readonly number[]) => sim.setState(0, state({ x: p[0], y: p[1], z: p[2] })) };
  };

  it("the round is won lamp after lamp, not out of order, at a runner's pace", () => {
    for (const s of seeds(6)) {
      const { sim, poi, go } = begin("race", s);
      const lamps = sim.island.quest?.pts ?? [];
      go(lamps[3]);
      sim.update(1 / 30);
      expect(sim.island.quest?.n).toBe(0);
      const flow = (a: readonly number[], b: readonly number[]) => new Flow(sim.world.footing, a[0], a[2]).far(b[0], b[2]);
      let at: readonly number[] = [poi.x, poi.y, poi.z];
      for (const p of lamps) {
        // 8 m/s along the streets of the grid, which are longer than the real way.
        for (let t = flow(at, p) / 8; t > 0; t -= 0.1) sim.update(0.1);
        go(p);
        sim.update(0.1);
        at = p;
      }
      expect(sim.island.done, `seed ${s}`).toBe(1);
    }
  });

  it("the clocks want the tune they played", () => {
    const { sim, msgs, poi, go } = begin("bells", 5);
    const away = [poi.x, poi.y, poi.z];
    const pts = sim.island.quest?.pts ?? [];
    const which = (m: HostMsg) => (m.k === "cue" && m.c === "bell" ? [pts.findIndex((p) => Math.hypot(p[0] - m.p.x, p[2] - m.p.z) < 1)] : []);
    const listen = () => {
      msgs.length = 0;
      for (let i = 0; i < 30 * 6; i++) sim.update(1 / 30);
      return msgs.flatMap(which);
    };
    const press = (i: number) => {
      go(pts[i]);
      sim.update(1 / 15);
      go(away);
      sim.update(1 / 15);
    };
    const first = listen();
    expect(first).toHaveLength(3);
    press((first[0] + 1) % 5);
    expect(msgs.some((m) => m.k === "cue" && m.c === "wrong")).toBe(true);
    // A mistake plays the same tune again.
    expect(listen()).toEqual(first);
    first.forEach(press);
    const second = listen();
    expect(second).toHaveLength(5);
    second.forEach(press);
    expect(sim.island.done).toBe(1);
  });

  it("the hunt goes from lair to lair and its beasts wait", () => {
    const { sim, go } = begin("hunt", 9);
    for (let n = 0; n < 3; n++) {
      const lair = sim.island.quest?.pts[n] ?? [];
      go(lair);
      sim.update(1 / 15);
      expect(sim.enemies.size).toBeGreaterThan(3);
      for (const e of [...sim.enemies.values()]) sim.kill(e, 0, false);
      sim.update(1 / 15);
    }
    sim.update(1 / 15);
    expect(sim.island.done).toBe(1);
  });

  it("a spark falls by itself, gives way to an errand, and is won by warming it", () => {
    const sim = new HostSim(() => {}, 0);
    sim.addPlayer({ slot: 0, name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] });
    sim.start(3);
    const wait = () => {
      for (let i = 0; i < 30 * 200 && sim.island.quest?.q !== "star"; i++) {
        sim.setState(0, state(sim.world.spawn));
        sim.update(1 / 30);
      }
      expect(sim.island.quest?.q).toBe("star");
    };
    wait();
    const poi = sim.world.pois.find((p) => p.quest);
    if (!poi) throw new Error("no errand");
    sim.setState(0, state(poi));
    sim.handle(0, { k: "use", id: poi.id });
    expect(sim.island.quest?.q).toBe(poi.quest);
    for (let i = 0; i < 30 * 200 && sim.island.quest; i++) sim.update(1 / 30);
    wait();
    const [x, y, z] = sim.island.quest?.pts[0] ?? [0, 0, 0];
    for (let i = 0; i < 30 * 11; i++) {
      sim.setState(0, state({ x, y, z }));
      sim.update(1 / 30);
    }
    expect(sim.island.done).toBe(1);
  });

  it.each(LEVELS.filter((l) => l.events.includes("fireflies")).map((l) => [l.id, l] as const))("%s: a guarded swarm arrives", (_, l) => {
    for (const s of [15, ...seeds(4)]) {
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
  }, 120_000);
});

describe("a wide island", () => {
  const crew = (seed: number) => {
    const sim = new HostSim(() => {}, 0);
    sim.addPlayer({ slot: 0, name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] });
    sim.start(seed);
    return sim;
  };
  it("forgets those left far behind, but not the guards of a nest", () => {
    const sim = crew(12);
    const nest = sim.world.pois.find((p) => p.kind === "nest");
    const far = sim.world.pois.find((p) => nest && Math.hypot(p.x - nest.x, p.z - nest.z) > 160);
    if (!nest || !far) throw new Error("no places");
    sim.setState(0, state(nest));
    sim.update(0.1);
    const guards = [...sim.enemies.values()].filter((e) => e.nest === nest.id).length;
    expect(guards).toBeGreaterThan(0);
    const stray = sim.spawn("shade", nest.x + 6, nest.z, false);
    sim.setState(0, state(far));
    for (let i = 0; i < 45; i++) sim.update(1 / 30);
    expect(sim.enemies.has(stray.id)).toBe(false);
    expect([...sim.enemies.values()].filter((e) => e.nest === nest.id)).toHaveLength(guards);
  });
  it("lets the crew breathe: long spells without anybody new come between the fights", () => {
    const sim = crew(31);
    let last = 0;
    let longest = 0;
    let came = 0;
    const known = new Set<number>();
    for (let i = 0; i < 30 * 240; i++) {
      sim.setState(0, state(sim.world.spawn));
      sim.update(1 / 30);
      for (const e of [...sim.enemies.values()]) {
        if (!known.has(e.id) && !sim.island.quest) {
          known.add(e.id);
          came++;
          longest = Math.max(longest, sim.time - last);
          last = sim.time;
        }
        sim.kill(e, 0, false);
      }
    }
    expect(came).toBeGreaterThan(15);
    expect(longest).toBeGreaterThan(20);
  });
});
