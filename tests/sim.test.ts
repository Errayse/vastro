import { describe, expect, it } from "vitest";
import { makeRng } from "../src/game/core/util";
import { baseStats, PERKS, rollPerks } from "../src/game/data/perks";
import { HostSim } from "../src/game/sim/host";
import { decodeSnapshot, parseClientMsg, PF, type HostMsg, type LobbyPlayer, type PlayerState } from "../src/game/sim/protocol";
import { HostSession } from "../src/game/session";
import { World } from "../src/game/world/world";

const lobby = (slot: number): LobbyPlayer => ({ slot, name: `P${slot}`, color: slot, level: 1, weapons: ["revolver", "smg"] });
const state = (p: { x: number; y: number; z: number }, flags: number = PF.ground): PlayerState => ({ x: p.x, y: p.y, z: p.z, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: "revolver", flags });
const run = (sim: HostSim, sec: number) => { for (let i = 0; i < sec * 30; i++) sim.update(1 / 30); };

describe("world", () => {
  it("is identical for the same seed on every client", () => {
    const a = new World(77, 1);
    const b = new World(77, 1);
    expect(b.pois).toEqual(a.pois);
    expect(b.height(12.5, -30)).toBe(a.height(12.5, -30));
  });
  it("puts every objective on solid ground for many seeds", () => {
    for (let seed = 1; seed <= 25; seed++) {
      for (const stage of [0, 1, 2]) {
        const w = new World(seed * 7919, stage);
        expect(w.pois.filter((p) => p.kind === "beacon")).toHaveLength(3);
        for (const k of ["gate", "tram"] as const) expect(w.pois.filter((p) => p.kind === k)).toHaveLength(1);
        for (const p of w.pois) expect(w.height(p.x, p.z), `${seed}/${stage}/${p.kind}`).toBeGreaterThan(-6);
      }
    }
  });
});

describe("host simulation", () => {
  it("runs beacon → gate → boss → next island", () => {
    const msgs: HostMsg[] = [];
    const sim = new HostSim((m) => msgs.push(m), 0);
    sim.addPlayer(lobby(0));
    sim.start(4242);
    const w = new World(msgs.flatMap((m) => (m.k === "stage" ? [m.seed] : []))[0], 0);
    for (const b of w.pois.filter((p) => p.kind === "beacon")) {
      sim.setState(0, state(b));
      sim.handle(0, { k: "use", id: b.id });
      expect(sim.active).toBeGreaterThanOrEqual(0);
      run(sim, 90);
    }
    expect(sim.beacons.every((b) => b >= 1)).toBe(true);
    expect(sim.phase).toBe("gate");
    const gate = w.pois.find((p) => p.kind === "gate")!;
    sim.setState(0, state(gate));
    sim.handle(0, { k: "use", id: gate.id });
    expect(sim.phase).toBe("boss");
    run(sim, 6);
    for (let i = 0; i < 400 && sim.phase === "boss"; i++) {
      sim.handle(0, { k: "boom", p: { x: gate.x, y: gate.y + 5, z: gate.z }, r: 40, dmg: 400, el: "none", kb: 0, fx: false, rx: 1 });
      run(sim, 0.2);
    }
    expect(sim.phase).toBe("depart");
    sim.handle(0, { k: "ready" });
    run(sim, 1);
    expect(sim.stage).toBe(1);
  });
  it("ends the run when everyone is down", () => {
    const msgs: HostMsg[] = [];
    const sim = new HostSim((m) => msgs.push(m), 0);
    sim.addPlayer(lobby(0));
    sim.start(1);
    sim.setState(0, state({ x: 0, y: 5, z: 0 }, PF.down));
    run(sim, 8);
    expect(msgs.some((m) => m.k === "end" && !m.result.win)).toBe(true);
  });
  it("produces snapshots that survive the codec and rejects garbage", () => {
    const sim = new HostSim(() => {}, 2);
    sim.addPlayer(lobby(0));
    sim.addPlayer(lobby(1));
    sim.start(9);
    sim.setState(0, state({ x: 0, y: 4, z: 0 }));
    sim.setState(1, state({ x: 10, y: 4, z: -8 }));
    run(sim, 20);
    const s = decodeSnapshot(sim.snapshot());
    expect(s?.players).toHaveLength(2);
    expect(s?.players.find((p) => p.slot === 1)?.x).toBeCloseTo(10, 1);
    expect(s?.enemies.length).toBe(sim.enemies.size);
    expect(decodeSnapshot(new ArrayBuffer(3))).toBeNull();
  });
});

describe("client messages", () => {
  it("drops malformed and hostile input", () => {
    for (const bad of ["", "{", "[]", "null", '{"k":"nope"}', '{"k":"boom","p":{"x":"a"}}', '{"k":"boom","p":{"x":1e999,"y":0,"z":0},"r":1,"dmg":1,"el":"none"}']) {
      expect(parseClientMsg(bad)).toBeNull();
    }
    expect(parseClientMsg('{"k":"use","id":3}')).toEqual({ k: "use", id: 3 });
  });
});

describe("perks", () => {
  it("never offers duplicates or exceeds a perk's limit", () => {
    const r = makeRng(5);
    const build: Record<string, number> = {};
    for (let i = 0; i < 400; i++) {
      const list = rollPerks(r, build, 0.5, 3);
      expect(new Set(list).size).toBe(list.length);
      if (list[0]) build[list[0].id] = (build[list[0].id] ?? 0) + 1;
    }
    for (const p of PERKS) expect(build[p.id] ?? 0).toBeLessThanOrEqual(p.max);
  });
  it("applies every perk without breaking stats", () => {
    for (const p of PERKS) {
      const s = baseStats();
      p.apply?.(s, p.max);
      for (const v of Object.values(s)) expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe("host session", () => {
  it("reports a finished run as joinable lobby, not as a live run", () => {
    const seen: boolean[] = [];
    const s = new HostSession({ name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] }, {
      onMsg: (m) => { if (m.k === "lobby") seen.push(m.inRun); },
      onSnapshot: () => {},
      onClosed: () => {},
    });
    s.start();
    s.update(1 / 30);
    expect(seen.at(-1)).toBe(true);
    s.sim?.finish(false);
    s.update(1 / 30);
    expect(seen.at(-1)).toBe(false);
  });
});
