import { describe, expect, it } from "vitest";
import { delveUnder, LEVELS } from "../src/game/data/levels";
import { HostSim } from "../src/game/sim/host";
import { parseHostMsg } from "../src/game/sim/parse";
import { PF, type HostMsg } from "../src/game/sim/protocol";
import { HAVEN_R } from "../src/game/world/haven";
import { Flow } from "../src/game/world/flow";
import { World } from "../src/game/world/world";

const ISLANDS = LEVELS.filter((l) => l.land !== "cave");

/** One player who teleports, looks around and never dies. */
function crew(seed = 9, stage = 0) {
  const heard: HostMsg[] = [];
  const sim = new HostSim((m) => heard.push(m), 1);
  sim.addPlayer({ slot: 0, name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] });
  sim.start(seed);
  const level = ISLANDS.find((l) => l.chapter === stage);
  if (!level) throw new Error("no island");
  sim.loadStage(stage, level);
  const stand = (x: number, z: number, yaw = 0) => sim.setState(0, { x, y: sim.world.height(x, z), z, vx: 0, vz: 0, yaw, pitch: 0, hp: 1, weapon: "revolver", flags: PF.ground });
  const mouth = () => {
    const p = sim.world.pois.find((q) => q.kind === "cave");
    if (!p) throw new Error("no mouth");
    return p;
  };
  const pass = () => {
    stand(mouth().x, mouth().z + 2);
    sim.handle(0, { k: "use", id: mouth().id });
    sim.update(0.1);
  };
  return { sim, heard, stand, mouth, pass };
}

it("there is a way down on every island and a camp, a treasure and room below", { timeout: 240_000 }, () => {
  for (const l of ISLANDS) {
    const w = new World(31, l.chapter, l);
    expect(w.faults, l.id).toEqual([]);
    expect(w.pois.filter((p) => p.kind === "cave").length, l.id).toBe(1);
    expect(w.pois.length, l.id).toBeLessThanOrEqual(200);
    const d = new World(31, l.chapter, delveUnder(l));
    expect(d.faults, `under ${l.id}`).toEqual([]);
    expect(d.haven, l.id).not.toBeNull();
    expect(d.halls.length, l.id).toBeGreaterThan(5);
    for (const s of d.haven?.spots ?? []) expect(d.walk.far(s.x, s.z), `${l.id}: ${s.kind}`).toBeLessThan(Infinity);
    for (const p of d.pois) if (p.kind !== "haven") expect(Math.hypot(p.x - (d.haven?.line.x ?? 0), p.z - (d.haven?.line.z ?? 0)), p.kind).toBeGreaterThan(HAVEN_R);
  }
});

it("leaves no wide stretch of an island without anything to find", { timeout: 240_000 }, () => {
  for (const l of ISLANDS) {
    const w = new World(77, l.chapter, l);
    let all = 0;
    let bare = 0;
    for (let x = -w.half; x < w.half; x += 8) {
      for (let z = -w.half; z < w.half; z += 8) {
        if (w.walk.far(x, z) === Infinity) continue;
        all++;
        if (w.pois.every((p) => Math.hypot(p.x - x, p.z - z) > 45)) bare++;
      }
    }
    expect(bare / all, l.id).toBeLessThan(0.08);
  }
});

describe("the dungeon", () => {
  it("gives the island back as it was left, with the mouth fallen in", () => {
    const { sim, heard, stand, mouth, pass } = crew();
    const island = sim.world;
    const chest = island.pois.find((p) => p.kind === "chest");
    if (!chest) throw new Error("no chest");
    stand(chest.x, chest.z + 1);
    sim.handle(0, { k: "use", id: chest.id });
    sim.beacons[1] = 0.5;
    const door = mouth().id;
    pass();
    expect(sim.phase).toBe("delve");
    expect(sim.world).not.toBe(island);
    pass();
    expect(sim.phase).toBe("beacons");
    expect(sim.world).toBe(island);
    expect(sim.beacons[1]).toBe(0.5);
    expect(sim.hud().used).toEqual(expect.arrayContaining([chest.id, door]));
    pass();
    expect(sim.world).toBe(island);
    for (const m of heard) if (m.k === "stage" || m.k === "hud") expect(parseHostMsg(JSON.stringify(m)), m.k).not.toBeNull();
  });

  it("lets nobody go down while a friend stays behind", () => {
    const { sim, stand, mouth } = crew();
    sim.addPlayer({ slot: 1, name: "B", color: 1, level: 1, weapons: ["revolver", "smg"] });
    const far = sim.world.spawn;
    sim.setState(1, { x: far.x, y: far.y, z: far.z, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: "revolver", flags: PF.ground });
    stand(mouth().x, mouth().z + 2);
    sim.handle(0, { k: "use", id: mouth().id });
    sim.update(0.2);
    expect(sim.phase).toBe("beacons");
  });

  it("never leaves the crew without a fight on the way, and shuts them in the halls", { timeout: 60_000 }, () => {
    for (const stage of [0, 1, 2]) {
      const { sim, stand, pass } = crew(5 + stage, stage);
      pass();
      const w = sim.world;
      let shut = 0;
      let quiet = 0;
      let longest = 0;
      let at = { x: w.spawn.x, z: w.spawn.z };
      const life = new Map<number, number>();
      // From hall to hall, at the pace of people who shoot: a foe in reach lives four seconds.
      const route = [...w.halls];
      let was: unknown = null;
      for (let t = 0; t < 240; t += 0.1) {
        const goal = route[0];
        if (!goal) break;
        const { lock } = sim.hud();
        if (lock && !was) shut++;
        was = lock;
        if (!lock && Math.hypot(at.x - goal.x, at.z - goal.z) < 1) route.shift();
        if (!lock) {
          const step = w.open(at.x, at.z, goal.x, goal.z) ? goal : new Way(w, goal).next(at.x, at.z);
          const d = Math.hypot(step.x - at.x, step.z - at.z) || 1;
          at = { x: at.x + ((step.x - at.x) / d) * Math.min(d, 0.55), z: at.z + ((step.z - at.z) / d) * Math.min(d, 0.55) };
        }
        stand(at.x, at.z);
        sim.update(0.1);
        const near = [...sim.enemies.values()].filter((e) => Math.hypot(e.x - at.x, e.z - at.z) < 38);
        for (const e of near) {
          const v = (life.get(e.id) ?? 0) + 0.1;
          life.set(e.id, v);
          if (v > 4) sim.damage(e, 1e9, 0, false, "none", 1, true);
        }
        quiet = near.length || sim.sheltered(at.x, at.z, 8) ? 0 : quiet + 0.1;
        if (t > 4) longest = Math.max(longest, quiet);
      }
      expect(shut, `stage ${stage}`).toBeGreaterThan(4);
      expect(longest, `stage ${stage}`).toBeLessThan(6);
    }
  });

  it("keeps the dark out of the camp and gives back the fallen", { timeout: 60_000 }, () => {
    const { sim, heard, stand, pass } = crew();
    pass();
    const fire = sim.world.haven?.line;
    if (!fire) throw new Error("no camp");
    for (let i = 0; i < 6; i++) sim.spawn("shade", fire.x + 18 * Math.cos(i), fire.z + 18 * Math.sin(i), false);
    heard.length = 0;
    for (let t = 0; t < 40; t += 0.1) {
      stand(fire.x + 2, fire.z, t);
      sim.update(0.1);
      for (const e of sim.enemies.values()) expect(Math.hypot(e.x - fire.x, e.z - fire.z)).toBeGreaterThan(HAVEN_R - 0.6);
    }
    expect(heard.filter((m) => m.k === "respawn").length).toBe(1);
    expect(sim.enemies.size).toBeLessThan(3);
  });
});

class Way {
  constructor(private readonly w: World, private readonly to: { x: number; z: number }) {}
  next(x: number, z: number) {
    return new Flow(this.w.footing, this.to.x, this.to.z).next(this.w, x, z) ?? this.to;
  }
}
