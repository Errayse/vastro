import { beforeEach, describe, expect, it, vi } from "vitest";
import { ClientSession, HostSession, type SessionEvents } from "../src/game/session";
import { HostSim } from "../src/game/sim/host";
import { encodeSnapshot, PF, type HostMsg, type LobbyPlayer, type PlayerState, type Snapshot } from "../src/game/sim/protocol";
import type { NetEvents } from "../src/net/types";

const net = vi.hoisted(() => ({ host: null as NetEvents | null, client: null as NetEvents | null, kicked: [] as string[] }));
vi.mock("../src/net/room", () => ({
  hostRoom: (_meta: unknown, events: NetEvents) => {
    net.host = events;
    return Promise.resolve({ code: "ABCDE", send() {}, broadcast() {}, setMeta() {}, close() {}, kick: (id: string) => { net.kicked.push(id); events.onPeerLeave?.(id); } });
  },
  joinRoom: (_code: string, events: NetEvents) => {
    net.client = events;
    return Promise.resolve({ id: "p", rtt: 0, link: "direct", send() {}, close() {} });
  },
}));

const me = { name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] as LobbyPlayer["weapons"] };
const events = (over: Partial<SessionEvents> = {}): SessionEvents => ({ onMsg() {}, onSnapshot() {}, onClosed() {}, onLink() {}, ...over });
const snap = (time: number) => encodeSnapshot({ time, players: [], enemies: [] });

beforeEach(() => void (net.kicked = []));

describe("client session", () => {
  const open = async () => {
    const seen: number[] = [];
    const s = await ClientSession.open("ABCDE", me, events({ onSnapshot: (x: Snapshot) => seen.push(x.time) }));
    return { s, seen, get: (time: number) => { net.client?.onMessage("host", snap(time)); s.update(); } };
  };
  it("shows the next run even when a snapshot of the old one comes after the lobby message", async () => {
    const { s, seen, get } = await open();
    get(300);
    net.client?.onMessage("host", JSON.stringify({ k: "lobby", players: [], difficulty: 0, inRun: false, code: "ABCDE" } satisfies HostMsg));
    s.update();
    get(300.05);
    get(0.05);
    get(0.1);
    expect(seen).toEqual([300, 300.05, 0.05, 0.1]);
  });
  it("still drops snapshots that merely changed places", async () => {
    const { seen, get } = await open();
    get(10.1);
    get(10.05);
    get(10.15);
    expect(seen).toEqual([10.1, 10.15]);
  });
});

describe("host session", () => {
  it("sends a player away and frees the seat", async () => {
    let lobby: LobbyPlayer[] = [];
    const s = await HostSession.open(me, false, events({ onMsg: (m) => { if (m.k === "lobby") lobby = m.players; } }));
    net.host?.onMessage("guest", JSON.stringify({ k: "hello", ...me, name: "B" }));
    s.update(0);
    expect(lobby.map((p) => p.name)).toEqual(["A", "B"]);
    s.kick(1);
    s.update(0);
    expect(net.kicked).toEqual(["guest"]);
    expect(lobby.map((p) => p.name)).toEqual(["A"]);
  });
});

describe("crew with fallen players", () => {
  const state = (p: { x: number; y: number; z: number }, flags: number): PlayerState => ({ ...p, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: "revolver", flags });
  const start = (stage: number) => {
    const msgs: HostMsg[] = [];
    const sim = new HostSim((m) => msgs.push(m), 0);
    for (const slot of [0, 1]) sim.addPlayer({ ...me, slot });
    sim.start(4242);
    if (stage) sim.loadStage(stage);
    const all = (flags: number, slots = [0, 1]) => { for (const i of slots) sim.setState(i, state(sim.world.spawn, flags)); };
    const run = (sec: number) => { for (let i = 0; i < sec * 30; i++) sim.update(1 / 30); };
    const boss = () => {
      sim.phase = "gate";
      const gate = sim.world.pois.find((p) => p.kind === "gate")!;
      sim.setState(0, state(gate, PF.ground));
      sim.handle(0, { k: "use", id: gate.id });
      return [...sim.enemies.values()].find((e) => e.def.boss)!;
    };
    return { sim, msgs, all, run, boss };
  };
  it("leaves the island without waiting for the dead", () => {
    const { sim, all, run, boss } = start(0);
    all(PF.ground);
    sim.kill(boss(), 0, false);
    all(PF.ground, [0]);
    all(PF.down | PF.dead, [1]);
    run(1);
    expect(sim.stage).toBe(0);
    sim.handle(0, { k: "ready" });
    run(0.1);
    expect(sim.stage).toBe(1);
  });
  it("still waits for everybody on their feet", () => {
    const { sim, all, run, boss } = start(0);
    all(PF.ground);
    sim.kill(boss(), 0, false);
    all(PF.ground);
    sim.handle(0, { k: "ready" });
    run(2);
    expect(sim.stage).toBe(0);
  });
  it("keeps the victory when the last boss dies together with the crew", () => {
    const { sim, msgs, all, run, boss } = start(2);
    all(PF.ground);
    const b = boss();
    all(PF.down);
    run(1.4);
    sim.kill(b, 0, false);
    run(7);
    expect(msgs.flatMap((m) => (m.k === "end" ? [m.result.win] : []))).toEqual([true]);
  });
});
