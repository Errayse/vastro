import { describe, expect, it } from "vitest";
import { makeRng } from "../src/game/core/util";
import { baseStats, PERKS, rollPerks } from "../src/game/data/perks";
import { SPELL_IDS } from "../src/game/data/spells";
import { ELEMENTS } from "../src/game/data/weapons";
import { HostSim } from "../src/game/sim/host";
import { parseClientMsg, parseHostMsg } from "../src/game/sim/parse";
import { decodeSnapshot, PF, type HostMsg, type LobbyPlayer, type PlayerState } from "../src/game/sim/protocol";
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
    for (let seed = 1; seed <= 12; seed++) {
      for (const stage of [0, 1, 2]) {
        const w = new World(seed * 7919, stage);
        expect(w.pois.filter((p) => p.kind === "beacon")).toHaveLength(3);
        for (const k of ["gate", "tram"] as const) expect(w.pois.filter((p) => p.kind === k)).toHaveLength(1);
        for (const p of w.pois) expect(w.height(p.x, p.z), `${seed}/${stage}/${p.kind}`).toBeGreaterThan(-6);
      }
    }
  }, 90_000);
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
  it.each([0, 2, 4])("sends only messages that other players accept, difficulty %i", (difficulty) => {
    const seen = new Set<string>();
    const refused: string[] = [];
    const sim = new HostSim((m) => {
      seen.add(m.k);
      const raw = JSON.stringify(m);
      if (!parseHostMsg(raw)) refused.push(raw.slice(0, 200));
    }, difficulty);
    sim.addPlayer(lobby(0));
    sim.addPlayer(lobby(2));
    sim.start(77 + difficulty);
    for (let stage = 0; stage < 3; stage++) {
      const w = new World(77 + difficulty, stage);
      const at = (p: { x: number; y: number; z: number }) => { sim.setState(0, state(p)); sim.setState(2, state({ ...p, x: p.x + 3 })); };
      const boom = (p: { x: number; y: number; z: number }, dmg: number) => sim.handle(0, { k: "boom", p, r: 40, dmg, el: ELEMENTS[Math.floor(sim.time * 7) % ELEMENTS.length], kb: 4, fx: true, rx: 1 });
      for (const b of w.pois.filter((p) => p.kind === "beacon")) {
        at(b);
        sim.handle(0, { k: "use", id: b.id });
        for (let i = 0; i < 45; i++) {
          run(sim, 2);
          const s = SPELL_IDS[i % SPELL_IDS.length];
          sim.handle(2, { k: "cast", s, p: b, d: { x: 0, y: 0, z: 1 }, pow: 1, r: 8, rx: 1 });
          sim.handle(0, { k: "hit", list: [...sim.enemies.keys()].slice(0, 20).map((id) => [id, 30, 1, i % ELEMENTS.length]) });
          if (i % 4 === 3) boom(b, 500);
        }
      }
      for (const p of w.pois.filter((q) => q.kind === "chest" || q.kind === "well")) { at(p); sim.handle(0, { k: "use", id: p.id }); }
      const gate = w.pois.find((p) => p.kind === "gate")!;
      at(gate);
      sim.handle(0, { k: "use", id: gate.id });
      expect(sim.phase).toBe("boss");
      for (let i = 0; i < 60; i++) { sim.handle(0, { k: "hit", list: [...sim.enemies.values()].filter((e) => e.def.boss).map((e) => [e.id, e.maxHp / 80, 0, 0]) }); run(sim, 1.5); }
      for (let i = 0; i < 400 && sim.phase === "boss"; i++) { boom({ ...gate, y: gate.y + 5 }, 3000); run(sim, 0.2); }
      expect(sim.phase).toBe("depart");
      sim.handle(0, { k: "ready" });
      sim.handle(2, { k: "ready" });
      run(sim, stage < 2 ? 1 : 30);
    }
    expect(refused).toEqual([]);
    expect(sim.ended).toBe(true);
    for (const k of ["proj", "tele", "ring", "beams", "pull", "react", "dn", "die", "cast", "drop", "end"]) expect(seen, k).toContain(k);
  }, 120_000);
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
  it("rejects player effects that would break other players' game loop", () => {
    const p = { x: 1, y: 2, z: 3 };
    const fx = (f: unknown) => parseClientMsg(JSON.stringify({ k: "fx", fx: f }));
    for (const bad of [{}, [], { f: "nope" }, { f: "toString" }, { f: "dash" }, { f: "shot", w: "nope", a: p, b: [] }, { f: "shot", w: "rail", a: p, b: Array(9).fill(p) }, { f: "nade", p, v: null }]) expect(fx(bad)).toBeNull();
    for (const good of [{ f: "dash", p }, { f: "trick", c: "stoker", p, to: null, on: true }, { f: "trick", c: "runner", p, to: p, on: true }, { f: "shot", w: "rail", a: p, b: [p] }, { f: "swarm", p, ids: [] }]) expect(fx(good)).not.toBeNull();
  });
  it("rejects forged run results and unknown host messages", () => {
    const result = { win: true, time: 500, stage: 2, kills: [10, 20], beacons: 9, bosses: 3, quests: 4, difficulty: 0, depth: 0 };
    const end = (r: object) => parseHostMsg(JSON.stringify({ k: "end", result: { ...result, ...r } }));
    expect(end({})).not.toBeNull();
    for (const bad of [{ kills: [0, -5000] }, { kills: [0, 1.5] }, { kills: ["9", 1] }, { beacons: 1e9 }, { bosses: -1 }, { quests: -2 }, { time: null }, { difficulty: 99 }, { stage: 3 }, { depth: -1 }]) expect(end(bad)).toBeNull();
    for (const bad of ["{", "null", '{"k":"nope"}', '{"k":"constructor"}', '{"k":"stage","seed":1,"stage":-1,"difficulty":0,"level":1}', '{"k":"beacon","i":7,"state":"done"}', '{"k":"react","r":"toString","p":{"x":0,"y":0,"z":0}}']) expect(parseHostMsg(bad)).toBeNull();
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

describe("damage told back to the player", () => {
  it("tells a spell from a burn that goes on by itself", () => {
    const rows: [number, number, number, number][] = [];
    const sim = new HostSim((m, to) => { if (m.k === "dn" && to === 0) rows.push(...m.list); }, 0);
    sim.addPlayer(lobby(0));
    sim.start(77);
    const c = new World(77, 0).spawn;
    sim.setState(0, state(c));
    const e = sim.spawn("crab", c.x + 3, c.z, false);
    e.hp = e.maxHp = 1e5;
    e.state = 1;
    const p = { x: e.x, y: e.y + 0.8, z: e.z };
    sim.handle(0, { k: "boom", p, r: 5, dmg: 100, el: "fire", kb: 0, fx: false, rx: 1 });
    run(sim, 1.5);
    sim.handle(0, { k: "cast", s: "frost", p: { x: e.x, y: e.y + 0.8, z: e.z }, d: { x: 0, y: 0, z: 1 }, pow: 1, r: 8, rx: 1 });
    run(sim, 0.1);
    const mine = rows.filter((r) => r[0] === e.id);
    expect(mine.filter((r) => r[2] === 0 && r[3] !== 0).length).toBeGreaterThanOrEqual(2);
    expect(mine.filter((r) => r[2] === 2).length).toBeGreaterThan(0);
  });
});

describe("host session", () => {
  it("reports a finished run as joinable lobby, not as a live run", () => {
    const seen: boolean[] = [];
    const s = new HostSession({ name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] }, {
      onMsg: (m) => { if (m.k === "lobby") seen.push(m.inRun); },
      onSnapshot: () => {},
      onClosed: () => {},
      onLink: () => {},
    });
    s.start();
    s.update(1 / 30);
    expect(seen.at(-1)).toBe(true);
    s.sim?.finish(false);
    s.update(1 / 30);
    expect(seen.at(-1)).toBe(false);
  });
});
