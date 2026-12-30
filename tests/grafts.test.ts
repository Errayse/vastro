import { describe, expect, it } from "vitest";
import { makeRng } from "../src/game/core/util";
import { isLair } from "../src/game/data/abyss";
import { masterOf } from "../src/game/data/belts";
import { ENEMIES, type EnemyId } from "../src/game/data/enemies";
import { BODIES, BOND, FUSED, fusedName, GRAFT, graftMask, GRAFTS, graftsOf, GREAT, MASTER_GRAFTS, MOST_GRAFTS, mostAt, rollGrafts, type GraftId } from "../src/game/data/grafts";
import { sizeOf } from "../src/game/data/ranks";
import { grow } from "../src/game/sim/grafts";
import { HostSim } from "../src/game/sim/host";
import { parseHostMsg } from "../src/game/sim/parse";
import { decodeSnapshot, ES, PF, type HostMsg } from "../src/game/sim/protocol";

/** One hero beside the robot, on the given floor, with nobody else around. */
function down(depth: number) {
  const heard: HostMsg[] = [];
  const sim = new HostSim((m) => heard.push(m), 1);
  sim.addPlayer({ slot: 0, name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] });
  sim.start(5);
  while ((sim.abyss?.depth ?? 0) < depth) sim.dive();
  const a = sim.abyss!;
  if (!isLair(depth)) a.trial = "siege";
  const empty = () => { for (const e of [...sim.enemies.values()]) sim.kill(e, -1, false, true); };
  empty();
  const run = (sec: number, each: () => boolean | void = () => {}) => {
    for (let t = 0; t < sec; t += 0.05) {
      const p = a.at;
      sim.setState(0, { x: p.x + 1, y: sim.world.height(p.x + 1, p.z), z: p.z, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: "revolver", flags: PF.ground });
      a.fuel = 90;
      sim.update(0.05);
      if (each()) return true;
    }
    return false;
  };
  const near = (type: EnemyId, dx = 9, dz = 1) => {
    const e = sim.spawn(type, a.at.x + dx, a.at.z + dz, 0);
    e.state = ES.move;
    return e;
  };
  return { sim, heard, a, run, near, empty };
}

describe("fused foes", () => {
  it("keep their parts on the wire and in the name", () => {
    expect(GRAFTS.length).toBeLessThanOrEqual(15);
    for (const g of GRAFTS) expect(graftsOf(graftMask([g, "bell", "doll"]))[0]).toBe(g);
    expect(graftsOf(graftMask([]))).toEqual([]);
    expect(fusedName("crab", graftMask(["bell", "eye"]))).toBe("Панцирник с колоколом и глазом");
    const { sim, near } = down(2);
    const e = near("sooter");
    grow(sim, e, "bell", false);
    grow(sim, e, "nanny", false);
    const s = decodeSnapshot(sim.snapshot())?.enemies.find((o) => o.id === e.id);
    expect(graftsOf(s!.grafts)).toEqual(["bell", "nanny"]);
    expect(e.scale).toBe(sizeOf(s!));
  });

  it("carry more and stranger parts with the depth, and never their own", () => {
    const r = makeRng(3);
    for (const type of BODIES) for (let depth = 1; depth <= 30; depth++) for (let i = 0; i < 20; i++) {
      const list = rollGrafts(r, type, depth);
      expect(list.length).toBeGreaterThan(0);
      expect(list.length).toBeLessThanOrEqual(mostAt(depth));
      expect(new Set(list).size).toBe(list.length);
      expect(list.some((g) => GRAFT[g].of === type)).toBe(false);
      if (depth <= 5) expect(list.some((g) => GREAT.includes(g))).toBe(false);
    }
  });

  it("strike with every part, one at a time, after a warning", { timeout: 60_000 }, () => {
    for (const g of GRAFTS) {
      const { sim, heard, run, near, a } = down(7);
      sim.pause = true;
      const e = near("mourner");
      grow(sim, e, g, false);
      e.maxHp = e.hp = 1e9;
      heard.length = 0;
      let warned = -1;
      const done = run(20, () => {
        sim.pause = true;
        for (const o of [...sim.enemies.values()]) if (o !== e) sim.kill(o, -1, false, true);
        e.cd = 9;
        if (warned < 0) warned = heard.some((m) => m.k === "graft" && m.id === e.id && !m.on) ? sim.time : -1;
        if (g === "doll") return e.urged > sim.time || sim.watched(e);
        if (warned < 0) return false;
        return g === "shell" ? e.thread > 0 : g === "nanny" ? sim.time - warned > 1 : heard.some((m) => ["ring", "proj", "line", "tele", "snipe"].includes(m.k));
      });
      expect(done, g).toBe(true);
      for (const m of heard) expect(parseHostMsg(JSON.stringify(m)), `${g} ${m.k}`).not.toBeNull();
      expect(a.depth).toBe(7);
    }
  });

  it("pay for each part, and small parts live on alone and for nothing", () => {
    const { sim, near } = down(3);
    const e = near("sooter");
    const plain = e.maxHp;
    grow(sim, e, "jelly", false);
    expect(e.maxHp).toBeCloseTo(plain * (1 + FUSED.hp));
    grow(sim, e, "bell", false);
    expect(e.maxHp).toBeCloseTo(plain * (1 + FUSED.hp * 2));
    sim.kill(e, 0, false);
    const left = [...sim.enemies.values()];
    expect(left.map((o) => o.type)).toEqual(["jelly"]);
    expect(left[0].free).toBe(true);
    expect(left[0].grafts).toBe(0);
    // Taken away with the floor: nothing crawls out.
    const f = near("sooter");
    grow(sim, f, "jelly", false);
    const n = sim.enemies.size;
    sim.kill(f, -1, false, true);
    expect(sim.enemies.size).toBe(n - 1);
  });

  it("come by at least once on every floor below the first", () => {
    const { sim, a, near } = down(2);
    a.s = a.length * 0.3;
    const e = near("sooter");
    expect(a.fuse(e)).toBe(1);
    // Small fry that ran out of a dead one, and the rare ones, stay as they are.
    const small = near("sooter");
    small.free = true;
    const rare = sim.spawn("sooter", a.at.x + 5, a.at.z, 2);
    for (let i = 0; i < 200; i++) expect(a.fuse(small) + a.fuse(rare)).toBe(0);
    for (let i = 0; i < 60; i++) expect(graftsOf((() => { const m = sim.spawn("sooter", a.at.x + 5, a.at.z, 1); a.fuse(m); sim.enemies.delete(m.id); return m.grafts; })()).length).toBeLessThanOrEqual(1);
  });

  const bound = () => {
    const c = down(3);
    c.sim.pause = true;
    const body = c.near("sooter", 9, 0);
    const part = c.near("moth", 12, 2);
    body.maxHp = body.hp = part.hp = part.maxHp = 1e6;
    const tied = c.run(40, () => {
      c.sim.pause = true;
      for (const o of [...c.sim.enemies.values()]) if (o !== body && o !== part) c.sim.kill(o, -1, false, true);
      return c.heard.some((m) => m.k === "bond" && m.t > 0);
    });
    expect(tied).toBe(true);
    return { ...c, body, part };
  };
  it("grow together before your eyes when nobody stops them", () => {
    const { sim, heard, run, body, part } = bound();
    run(BOND.time + 0.3);
    expect(sim.enemies.has(part.id)).toBe(false);
    expect(graftsOf(body.grafts)).toEqual(["moth"]);
    expect(heard.some((m) => m.k === "graft" && m.on && m.id === body.id)).toBe(true);
    // Nobody is paid for one that was only taken in.
    expect(heard.find((m) => m.k === "die" && m.id === part.id)).toMatchObject({ sp: 0, by: -1 });
  });
  it("and do not when one of the two is killed: the other stands dazed", () => {
    const { sim, heard, run, body, part } = bound();
    sim.kill(part, 0, false);
    run(0.1);
    expect(body.grafts).toBe(0);
    expect(body.frozen).toBeGreaterThan(1);
    expect(heard.filter((m) => m.k === "bond").at(-1)).toMatchObject({ t: 0 });
  });

  it("grow out of every master as he weakens, and leave his health alone", { timeout: 60_000 }, () => {
    for (const depth of [5, 10, 15, 20, 25]) {
      const { sim, a, run, heard } = down(depth);
      a.s = a.length;
      run(4, () => sim.bossAlive);
      run(3);
      const b = [...sim.enemies.values()].find((e) => e.def.boss)!;
      expect(b.type).toBe(masterOf(depth));
      const { maxHp } = b;
      const list = MASTER_GRAFTS[b.type]!;
      for (const [share] of list) {
        b.hp = b.maxHp * (share - 0.02);
        run(12, () => { b.hp = Math.max(b.hp, b.maxHp * (share - 0.03)); return graftsOf(b.grafts).length > list.findIndex(([s]) => s === share); });
      }
      expect(graftsOf(b.grafts), b.type).toEqual(list.map(([, g]) => g as GraftId));
      expect(b.maxHp).toBe(maxHp);
      expect(graftsOf(b.grafts).length).toBeLessThanOrEqual(MOST_GRAFTS);
      for (const m of heard) expect(parseHostMsg(JSON.stringify(m)), m.k).not.toBeNull();
    }
  });
  it("wait all in one below the last belt, and the old masters come back after", { timeout: 60_000 }, () => {
    expect([5, 10, 15, 20, 25, 30, 35, 40, 45, 50].map(masterOf)).toEqual(["cap", "choir", "cradle", "stalker", "amalgam", "cap", "choir", "cradle", "stalker", "amalgam"]);
    const { sim, a, run } = down(25);
    a.s = a.length;
    run(4, () => sim.bossAlive);
    const b = [...sim.enemies.values()].find((e) => e.def.boss)!;
    for (let v = 0; v < 4; v++) {
      const states = new Set<number>();
      run(25, () => { b.hp = b.maxHp * (0.9 - v * 0.25); states.add(b.state); expect(Number.isFinite(b.x + b.y + b.z)).toBe(true); });
      expect(b.voice).toBe(v);
      expect(states.size, `voice ${v}`).toBeGreaterThan(3);
    }
    expect(ENEMIES[b.type].boss).toBe(true);
  });
});
