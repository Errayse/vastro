import { describe, expect, it } from "vitest";
import { makeRng, TAU } from "../src/game/core/util";
import { STAGE_BOSS } from "../src/game/data/enemies";
import { LEVELS } from "../src/game/data/levels";
import { baseStats } from "../src/game/data/perks";
import { Body } from "../src/game/player/body";
import type { Input } from "../src/game/player/input";
import { HostSim } from "../src/game/sim/host";
import { PF } from "../src/game/sim/protocol";
import { CELL } from "../src/game/world/lands";
import { World } from "../src/game/world/world";

const CAVES = LEVELS.filter((l) => l.land === "cave").map((l) => [l.id, l] as const);

describe.each(CAVES)("under the ground: %s", (_, l) => {
  it("is closed on all sides, with room for a head wherever one can walk", () => {
    for (const seed of [3, 71, 905]) {
      const w = new World(seed, l.chapter, l);
      expect(w.roof).not.toBeNull();
      let low = Infinity;
      for (let k = 0; k < w.heights.length; k++) {
        const x = (k % w.grid) * CELL - w.half;
        const z = Math.floor(k / w.grid) * CELL - w.half;
        if (w.walk.far(x, z) < Infinity) low = Math.min(low, w.room(x, z));
        const edge = Math.min(k % w.grid, w.grid - 1 - (k % w.grid), Math.floor(k / w.grid), w.grid - 1 - Math.floor(k / w.grid)) < 4;
        if (edge && !w.rock(k)) throw new Error(`open edge at ${x} ${z}, seed ${seed}`);
      }
      expect(low, `seed ${seed}`).toBeGreaterThan(2.3);
      for (const p of w.pois) {
        for (let i = 0; i < 24; i++) {
          const d = { x: Math.cos((i / 24) * TAU) * 0.8, y: 0.6, z: Math.sin((i / 24) * TAU) * 0.8 };
          expect(w.raycast({ x: p.x, y: p.y + 2.2, z: p.z }, d, 300), `${seed}/${p.kind}`).not.toBeNull();
        }
      }
    }
  });

  it("holds a player who runs, jumps and dashes into every wall", () => {
    const w = new World(17, l.chapter, l);
    const rng = makeRng(5);
    const stats = baseStats();
    for (const p of w.pois.filter((q) => !q.high).slice(0, 12)) {
      const body = new Body();
      body.place({ x: p.x + 3, y: p.y, z: p.z }, rng() * TAU);
      const from = { ...body.p };
      const held = new Set<string>(["up"]);
      let run = 0;
      for (let i = 0; i < 60 * 25; i++) {
        if (rng() < 0.02) body.yaw = rng() * TAU;
        const hits = new Set([rng() < 0.05 && "jump", rng() < 0.03 && "dash", rng() < 0.01 && "slide"]);
        body.update(1 / 60, { down: (k: string) => held.has(k), hit: (k: string) => hits.has(k) } as unknown as Input, stats, w);
        body.events.length = 0;
        expect(w.room(body.p.x, body.p.z), `${p.kind} step ${i}`).toBeGreaterThan(1.75);
        expect(body.p.y + 1.7, `${p.kind} step ${i}`).toBeLessThan(w.vault(body.p.x, body.p.z) + 0.02);
        expect(body.p.y).toBeGreaterThan(w.height(body.p.x, body.p.z) - 0.05);
        run = Math.max(run, Math.hypot(body.p.x - from.x, body.p.z - from.z));
      }
      expect(run, p.kind).toBeGreaterThan(10);
    }
  });

  it("keeps enemies and the boss between the floor and the vault", () => {
    const sim = new HostSim(() => {}, 1);
    sim.addPlayer({ slot: 0, name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] });
    sim.start(9);
    sim.loadStage(l.chapter, l);
    const w = sim.world;
    const spots = [w.spawn, w.arena, ...w.pois.filter((p) => p.kind === "beacon")];
    const types = [...(Object.keys(l.enemies) as (keyof typeof l.enemies)[]), "moth", "jelly", "weaver"] as const;
    for (const at of spots) {
      sim.enemies.clear();
      const list = types.map((t, i) => sim.spawn(t, at.x + Math.cos(i) * 7, at.z + Math.sin(i) * 7, i % 3 === 0));
      if (at === w.arena) list.push(sim.spawn(STAGE_BOSS[l.chapter], at.x + 5, at.z, false));
      for (let i = 0; i < 30 * 40; i++) {
        const a = i / 90;
        sim.setState(0, { x: at.x + Math.cos(a) * 4, y: at.y, z: at.z + Math.sin(a) * 4, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: "revolver", flags: PF.ground });
        sim.update(1 / 30);
        for (const e of list) {
          if (e.dead) continue;
          expect(w.room(e.x, e.z), `${e.type} step ${i}`).toBeGreaterThan(0.8);
          expect(e.y, `${e.type} step ${i}`).toBeLessThan(w.vault(e.x, e.z));
        }
      }
    }
  });

  it("keeps a frozen enemy out of the rock when it is pushed, and the boss where it fits", () => {
    const sim = new HostSim(() => {}, 1);
    sim.addPlayer({ slot: 0, name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] });
    sim.start(9);
    sim.loadStage(l.chapter, l);
    const w = sim.world;
    const stand = (x: number, z: number) => sim.setState(0, { x, y: w.height(x, z), z, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: "revolver", flags: PF.ground });
    for (let a = 0; a < 12; a++) {
      const e = sim.spawn("shade", w.spawn.x, w.spawn.z, false);
      stand(w.spawn.x, w.spawn.z);
      for (let i = 0; i < 90; i++) {
        e.frozen = 1;
        e.kx = Math.cos((a / 12) * TAU) * 18;
        e.kz = Math.sin((a / 12) * TAU) * 18;
        sim.update(1 / 30);
        if (!e.dead) expect(w.room(e.x, e.z), `push ${a}`).toBeGreaterThan(1.4);
      }
      sim.enemies.clear();
    }
    // The player leads the boss from the hall toward the tram.
    const boss = sim.spawn(STAGE_BOSS[l.chapter], w.arena.x, w.arena.z, false);
    const size = boss.def.flying ? boss.def.r * 2 : boss.def.h;
    let at = { x: w.arena.x, z: w.arena.z };
    for (let i = 0; i < 30 * 40 && !boss.dead; i++) {
      const next = i % 2 ? null : w.walk.next(w, at.x, at.z);
      if (next && Math.hypot(at.x - w.arena.x, at.z - w.arena.z) < 55) {
        const d = Math.hypot(next.x - at.x, next.z - at.z) || 1;
        at = { x: at.x + ((next.x - at.x) / d) * Math.min(d, 0.4), z: at.z + ((next.z - at.z) / d) * Math.min(d, 0.4) };
      }
      stand(at.x, at.z);
      sim.update(1 / 30);
      expect(w.room(boss.x, boss.z), `${boss.type} step ${i}`).toBeGreaterThan(size);
    }
  });
});
