import { hostRoom, joinRoom } from "../net/room";
import type { ClientNet, HostNet, LinkState, Payload } from "../net/types";
import { randomSeed } from "./core/util";
import { HostSim } from "./sim/host";
import {
  decodeSnapshot, decodeState, encodeState, MAX_PLAYERS, SNAP_HZ, type ClientMsg, type HostMsg, type LobbyPlayer,
  type PlayerState, type Snapshot,
} from "./sim/protocol";
import { parseClientMsg, parseHostMsg } from "./sim/parse";

export interface SessionEvents {
  onMsg(m: HostMsg): void;
  onSnapshot(s: Snapshot): void;
  onClosed(reason: string): void;
  onLink(state: LinkState): void;
}
export type Me = Omit<LobbyPlayer, "slot">;

export interface Session {
  readonly isHost: boolean;
  readonly code: string;
  readonly solo: boolean;
  slot: number;
  rtt(): number;
  send(m: ClientMsg): void;
  sendState(s: PlayerState): void;
  update(dt: number): void;
  setMe(me: Me): void;
  setDifficulty(d: number): void;
  start(): void;
  toLobby(): void;
  /** Sends a player away; only the host can. */
  kick(slot: number): void;
  close(): void;
}

/** A snapshot older than the newest one by more than this belongs to a new run, whose clock began again. */
const NEW_RUN = 1;

/** Runs the simulation in this tab and serves up to three peers. */
export class HostSession implements Session {
  readonly isHost = true;
  slot = 0;
  sim: HostSim | null = null;
  paused = false;
  private net: HostNet | null = null;
  private readonly slots = new Map<string, number>();
  private readonly lobby = new Map<number, LobbyPlayer>();
  private readonly inbox: HostMsg[] = [];
  private difficulty = 0;
  private snapT = 0;
  private closed = false;
  private sentCode = "";
  private sentLive = false;

  constructor(me: Me, private readonly ev: SessionEvents) {
    this.lobby.set(0, { ...me, slot: 0 });
    this.inbox.push({ k: "welcome", slot: 0 });
    this.pushLobby();
  }

  static async open(me: Me, isPublic: boolean, ev: SessionEvents): Promise<HostSession> {
    const s = new HostSession(me, ev);
    s.net = await hostRoom(
      { name: me.name, isPublic, players: 1, stage: 0, inRun: false },
      {
        onPeerLeave: (id) => s.dropPeer(id),
        onMessage: (id, data) => s.receive(id, data),
        onClosed: (reason) => {
          // Peers already connected keep playing: only new joins need the room service.
          if (s.slots.size === 0 && !s.sim && !s.closed) ev.onClosed(reason);
        },
      },
    );
    return s;
  }

  get code() {
    return this.net?.code ?? "";
  }
  get solo() {
    return !this.net || (this.slots.size === 0 && this.lobby.size === 1);
  }
  rtt() {
    return 0;
  }

  private receive(peer: string, data: Payload) {
    const slot = this.slots.get(peer);
    if (typeof data !== "string") {
      const s = decodeState(data);
      if (s && slot !== undefined) this.sim?.setState(slot, s);
      return;
    }
    const m = parseClientMsg(data);
    if (!m) return;
    if (m.k === "hello") {
      this.hello(peer, slot, m);
      return;
    }
    if (slot !== undefined) this.sim?.handle(slot, m);
  }

  private hello(peer: string, known: number | undefined, m: Extract<ClientMsg, { k: "hello" }>) {
    let slot = known;
    if (slot === undefined) {
      slot = [1, 2, 3].find((i) => i < MAX_PLAYERS && !this.lobby.has(i));
      if (slot === undefined) {
        this.net?.kick(peer);
        return;
      }
      this.slots.set(peer, slot);
      this.net?.send(peer, JSON.stringify({ k: "welcome", slot } satisfies HostMsg), true);
    }
    const p: LobbyPlayer = { slot, name: m.name.slice(0, 18) || "Фонарщик", color: m.color & 7, level: m.level, weapons: m.weapons, cls: m.cls, skin: m.skin };
    const fresh = !this.lobby.has(slot);
    this.lobby.set(slot, p);
    this.pushLobby();
    if (fresh && this.live) this.sim?.addPlayer(p);
  }

  private dropPeer(peer: string) {
    const slot = this.slots.get(peer);
    if (slot === undefined) return;
    this.slots.delete(peer);
    this.lobby.delete(slot);
    if (this.sim) this.sim.removePlayer(slot);
    else this.emit({ k: "leave", slot });
    this.pushLobby();
  }

  /** A finished run stays in memory for the results screen, but nobody can join it. */
  private get live() {
    return !!this.sim && !this.sim.ended;
  }

  private pushLobby() {
    this.sentCode = this.code;
    this.sentLive = this.live;
    this.emit({ k: "lobby", players: [...this.lobby.values()], difficulty: this.difficulty, inRun: this.live, code: this.code });
    this.net?.setMeta({ players: this.lobby.size, inRun: this.live, stage: this.sim?.stage ?? 0 });
  }

  private readonly emit = (m: HostMsg, to?: number) => {
    if (to === undefined || to === 0) this.inbox.push(m);
    if (to === 0 || !this.net) return;
    const raw = JSON.stringify(m);
    if (to !== undefined) {
      for (const [peer, slot] of this.slots) if (slot === to) this.net.send(peer, raw, true);
      return;
    }
    this.net.broadcast(raw, m.k !== "fx" && m.k !== "hud");
  };

  send(m: ClientMsg) {
    this.sim?.handle(0, m);
  }
  sendState(s: PlayerState) {
    this.sim?.setState(0, s);
  }
  setMe(me: Me) {
    this.lobby.set(0, { ...me, slot: 0 });
    this.pushLobby();
  }
  setDifficulty(d: number) {
    this.difficulty = d;
    this.pushLobby();
  }

  start() {
    this.sim = new HostSim(this.emit, this.difficulty);
    for (const p of this.lobby.values()) this.sim.addPlayer(p);
    this.pushLobby();
    this.sim.start(randomSeed(), true);
  }
  toLobby() {
    this.sim = null;
    this.pushLobby();
  }

  kick(slot: number) {
    for (const [peer, s] of this.slots) if (s === slot) this.net?.kick(peer);
  }

  update(dt: number) {
    // The room service hands out a new code when it loses the room.
    if (this.code !== this.sentCode || this.live !== this.sentLive) this.pushLobby();
    if (this.sim && !this.paused) {
      this.sim.update(dt);
      this.snapT += dt;
      if (this.snapT >= 1 / SNAP_HZ) {
        this.snapT %= 1 / SNAP_HZ;
        const buf = this.sim.snapshot();
        this.net?.broadcast(buf, false);
        // The host plays through the same codec as everyone else.
        const s = decodeSnapshot(buf);
        if (s) this.ev.onSnapshot(s);
      }
    }
    const batch = this.inbox.splice(0);
    for (const m of batch) this.ev.onMsg(m);
  }

  close() {
    this.closed = true;
    this.net?.close();
    this.sim = null;
  }
}

export class ClientSession implements Session {
  readonly isHost = false;
  readonly solo = false;
  slot = -1;
  private net: ClientNet | null = null;
  private last = -1;
  private readonly queue: HostMsg[] = [];
  private readonly snaps: Snapshot[] = [];
  private constructor(public code: string, private readonly ev: SessionEvents) {}

  static async open(code: string, me: Me, ev: SessionEvents): Promise<ClientSession> {
    const s = new ClientSession(code, ev);
    s.net = await joinRoom(code, {
      onMessage: (_peer, data) => s.receive(data),
      onLink: (state) => ev.onLink(state),
      onClosed: (reason) => ev.onClosed(reason),
    });
    ev.onLink(s.net.link);
    s.setMe(me);
    return s;
  }

  rtt() {
    return this.net?.rtt ?? 0;
  }
  private receive(data: Payload) {
    if (typeof data === "string") {
      const m = parseHostMsg(data);
      if (m) this.queue.push(m);
      return;
    }
    const s = decodeSnapshot(data);
    // Never by the lobby or stage message: those take another channel, and a late snapshot of the old run can overtake them.
    if (!s || (s.time < this.last && this.last - s.time < NEW_RUN)) return;
    this.last = s.time;
    this.snaps.push(s);
  }
  send(m: ClientMsg) {
    this.net?.send(JSON.stringify(m), m.k !== "fx");
  }
  sendState(s: PlayerState) {
    this.net?.send(encodeState(s), false);
  }
  setMe(me: Me) {
    this.send({ k: "hello", ...me });
  }
  setDifficulty() {}
  start() {}
  toLobby() {}
  kick() {}
  update() {
    for (const m of this.queue.splice(0)) {
      if (m.k === "lobby") this.code = m.code || this.code;
      this.ev.onMsg(m);
    }
    for (const s of this.snaps.splice(0)) this.ev.onSnapshot(s);
  }
  close() {
    this.net?.close();
  }
}
