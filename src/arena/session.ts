import { randomSeed } from "../game/core/util";
import { CLASS_IDS, type ClassId } from "../game/data/classes";
import { hostRoom, joinRoom, listRooms } from "../net/room";
import { after } from "../net/timers";
import type { ClientNet, HostNet, LinkState, Payload, RoomInfo } from "../net/types";
import { SEARCH_FILL, seatsOf, sizes, type Format, type Team } from "./data";
import { ArenaMap } from "./map";
import {
  ARENA_VERSION, cleanName, decodeSnap, decodeState, encodeSnap, encodeState, parseClient, parseHost,
  type ArenaSnap, type ClientMsg, type HeroState, type HostMsg, type Room, type Seat,
} from "./protocol";
import { ArenaSim } from "./sim";

export interface ArenaMe {
  name: string;
  cls: ClassId;
  color: number;
}
export interface ArenaEvents {
  onMsg(m: HostMsg): void;
  onSnap(s: ArenaSnap): void;
  onClosed(reason: string): void;
  onLink(state: LinkState): void;
}
export interface ArenaSession {
  readonly isHost: boolean;
  readonly code: string;
  slot: number;
  rtt(): number;
  send(m: ClientMsg): void;
  sendState(s: HeroState): void;
  setMe(me: ArenaMe): void;
  update(dt: number): void;
  close(): void;
}

const BOT_NAMES = ["Огниво", "Копоть", "Свечница", "Искрун", "Фонарь", "Зола", "Лучина", "Трутень", "Кремень", "Мотылёк"];
const HELLO_LIMIT = 10_000;

export interface HostOptions {
  format: Format;
  bots: boolean;
  even: boolean;
  quick: boolean;
  /** Null plays without a network, only with the computer. */
  open: "public" | "code" | null;
}

/** Keeps the room and runs the match in this player's window. */
export class ArenaHost implements ArenaSession {
  readonly isHost = true;
  slot = 0;
  sim: ArenaSim | null = null;
  room: Room;
  private net: HostNet | null = null;
  private readonly peers = new Map<string, number>();
  private readonly inbox: HostMsg[] = [];
  private readonly strangers = new Map<string, () => void>();
  private closed = false;
  private told = 0;

  private constructor(private me: ArenaMe, o: HostOptions, private readonly ev: ArenaEvents) {
    this.room = { format: o.format, bots: o.bots, even: o.even, quick: o.quick, start: o.quick ? SEARCH_FILL : -1, seats: [], live: false, code: "" };
    this.room.seats = this.layout(o.format, [{ ...me, who: "human" }]);
    this.inbox.push({ k: "welcome", slot: 0, v: ARENA_VERSION });
  }

  static async open(me: ArenaMe, o: HostOptions, ev: ArenaEvents): Promise<ArenaHost> {
    const s = new ArenaHost(me, o, ev);
    if (o.open) {
      s.net = await hostRoom({ name: me.name, isPublic: o.open === "public", players: 1, stage: 0, inRun: false, arena: o.format }, {
        onPeerJoin: (id) => s.strangers.set(id, after(HELLO_LIMIT, () => s.net?.kick(id))),
        onPeerLeave: (id) => s.drop(id),
        onMessage: (id, data) => s.receive(id, data),
        onClosed: (reason) => {
          if (!s.closed && !s.peers.size && !s.sim) ev.onClosed(reason);
        },
      });
    }
    s.push();
    return s;
  }

  get code() {
    return this.net?.code ?? "";
  }
  get alone() {
    return this.peers.size === 0;
  }
  rtt() {
    return 0;
  }

  /** Seats of a format: people first, in the order they came, spread over both teams. */
  private layout(format: Format, people: Omit<Seat, "slot" | "team">[]): Seat[] {
    const [a, b] = sizes(format);
    const seats: Seat[] = Array.from({ length: a + b }, (_, slot) => ({ slot, team: slot < a ? 0 : 1, name: "", cls: CLASS_IDS[(slot < a ? slot : slot - a) % CLASS_IDS.length], color: slot % 6, who: "open" }));
    people.forEach((p) => {
      const free = [0, 1].map((t) => seats.filter((s) => s.team === t && s.who === "open"));
      const team = (free[0].length && (free[0].length / a >= free[1].length / b || !free[1].length)) ? 0 : 1;
      const s = free[team][0];
      if (s) Object.assign(s, { name: p.name, cls: p.cls, color: p.color, who: "human" });
    });
    return seats;
  }

  // --- the room -------------------------------------------------------------

  private receive(peer: string, data: Payload) {
    const slot = this.peers.get(peer);
    if (typeof data !== "string") {
      const s = decodeState(data);
      if (s && slot !== undefined) this.sim?.setState(slot, s);
      return;
    }
    const m = parseClient(data);
    if (!m) return;
    if (m.k === "arena") {
      this.hello(peer, slot, m);
      return;
    }
    if (slot === undefined) return;
    if (m.k === "side") this.move(slot, m.team);
    else this.sim?.handle(slot, m);
  }

  private hello(peer: string, known: number | undefined, m: Extract<ClientMsg, { k: "arena" }>) {
    if (m.v !== ARENA_VERSION) {
      this.refuse(peer, "version");
      return;
    }
    if (known !== undefined) {
      this.dress(known, m);
      return;
    }
    this.strangers.get(peer)?.();
    this.strangers.delete(peer);
    const free = this.freeSeat();
    if (!free) {
      this.refuse(peer, "full");
      return;
    }
    Object.assign(free, { name: cleanName(m.name), who: "human" }, this.sim ? {} : { cls: m.cls, color: m.color });
    this.peers.set(peer, free.slot);
    this.to(peer, { k: "welcome", slot: free.slot, v: ARENA_VERSION });
    this.push();
    if (!this.sim) return;
    // Late to the match: the newcomer takes over the hero that the computer has been playing.
    this.sim.seat(free.slot, free);
    this.to(peer, this.startMsg(this.sim));
    const h = this.sim.hero(free.slot);
    if (h) this.to(peer, { k: "place", x: h.x, z: h.z, yaw: h.yaw, epoch: h.epoch, why: "fix" });
  }
  private refuse(peer: string, why: "version" | "full") {
    this.to(peer, { k: "refuse", why });
    after(1500, () => this.net?.kick(peer));
  }

  /** The emptier team goes first; in a running match only heroes of the computer can be taken. */
  private freeSeat(): Seat | undefined {
    const { seats } = this.room;
    if (this.sim && this.sim.winner !== null) return undefined;
    // A seat that was empty at the start has no hero in the match.
    const free = seats.filter((s) => (this.sim ? s.who === "bot" : s.who !== "human"));
    const share = (t: Team) => seats.filter((s) => s.team === t && s.who === "human").length / seats.filter((s) => s.team === t).length;
    return free.sort((a, b) => share(a.team) - share(b.team) || a.slot - b.slot)[0];
  }

  private dress(slot: number, m: { name: string; cls: ClassId; color: number }) {
    const s = this.room.seats[slot];
    if (!s || this.sim) return;
    Object.assign(s, { name: cleanName(m.name), cls: m.cls, color: m.color });
    this.push();
  }

  /** Changing sides swaps a player with a free seat. */
  move(slot: number, team: Team) {
    const { seats } = this.room;
    const from = seats[slot];
    const to = seats.find((s) => s.team === team && s.who === "open");
    if (this.sim || !from || from.team === team || !to) return;
    Object.assign(to, { name: from.name, cls: from.cls, color: from.color, who: "human" });
    Object.assign(from, { name: "", who: "open" });
    if (this.slot === slot) {
      this.slot = to.slot;
      this.inbox.push({ k: "welcome", slot: to.slot, v: ARENA_VERSION });
    }
    for (const [peer, s] of this.peers) {
      if (s !== slot) continue;
      this.peers.set(peer, to.slot);
      this.to(peer, { k: "welcome", slot: to.slot, v: ARENA_VERSION });
    }
    this.push();
  }

  setRoom(p: Partial<Pick<Room, "format" | "bots" | "even">>) {
    if (this.sim) return;
    const format = p.format ?? this.room.format;
    if (format !== this.room.format) {
      const people = this.room.seats.filter((s) => s.who === "human");
      if (people.length > seatsOf(format)) return;
      // The host stays first, so it always has a seat.
      const order = [...people].sort((a, b) => Number(b.slot === this.slot) - Number(a.slot === this.slot));
      const was = order.map((s) => s.slot);
      const seats = this.layout(format, order);
      const now = new Map<number, number>();
      // `layout` seats people in order, so each one is found by walking the same way.
      const taken = new Set<number>();
      order.forEach((o, i) => {
        const s = seats.find((q) => q.who === "human" && !taken.has(q.slot) && q.name === o.name && q.cls === o.cls && q.color === o.color);
        if (!s) return;
        taken.add(s.slot);
        now.set(was[i], s.slot);
      });
      this.room.seats = seats;
      const mine = now.get(this.slot) ?? 0;
      this.slot = mine;
      this.inbox.push({ k: "welcome", slot: mine, v: ARENA_VERSION });
      for (const [peer, s] of this.peers) {
        const n = now.get(s) ?? 0;
        this.peers.set(peer, n);
        this.to(peer, { k: "welcome", slot: n, v: ARENA_VERSION });
      }
    }
    Object.assign(this.room, p);
    this.push();
  }

  kick(slot: number) {
    for (const [peer, s] of this.peers) if (s === slot) this.net?.kick(peer);
  }

  private drop(peer: string) {
    this.strangers.get(peer)?.();
    this.strangers.delete(peer);
    const slot = this.peers.get(peer);
    if (slot === undefined) return;
    this.peers.delete(peer);
    const s = this.room.seats[slot];
    if (!s) return;
    if (this.sim) {
      s.who = "bot";
      s.name = botName(slot);
      this.sim.seat(slot, s);
    } else Object.assign(s, { who: "open", name: "" });
    this.push();
  }

  private push() {
    this.room.live = !!this.sim && this.sim.winner === null;
    this.room.code = this.code;
    this.emit({ k: "room", room: structuredClone(this.room) });
    // A match that nobody can enter counts as full, so that searches pass it by.
    this.net?.setMeta({ players: this.freeSeat() ? 1 + this.peers.size : this.room.seats.length, inRun: this.room.live, arena: this.room.format });
  }

  // --- the match ------------------------------------------------------------

  get ready() {
    return this.room.bots || [0, 1].every((t) => this.room.seats.some((s) => s.team === t && s.who === "human"));
  }

  start() {
    if (this.sim || !this.ready) return;
    for (const s of this.room.seats) if (s.who === "open" && this.room.bots) Object.assign(s, { who: "bot", name: botName(s.slot) });
    const playing = this.room.seats.filter((s) => s.who !== "open");
    this.room.start = -1;
    this.sim = new ArenaSim(randomSeed(), playing, this.room.even, this.emitSim);
    this.inbox.push(this.startMsg(this.sim));
    this.net?.broadcast(JSON.stringify(this.startMsg(this.sim)), true);
    // The simulation places heroes while it is being made, before anybody knows of the match.
    for (const h of this.sim.heroes) this.emitSim({ k: "place", x: h.x, z: h.z, yaw: h.yaw, epoch: h.epoch, why: "spawn" }, h.id);
    this.push();
  }
  private sum = 0;
  private startMsg(sim: ArenaSim): HostMsg {
    this.sum = this.sum || sim.map.sum();
    return { k: "start", seed: sim.map.seed, sum: this.sum, seats: sim.heroes.map((h) => h.seat), format: this.room.format, time: sim.time };
  }
  toRoom() {
    this.sim = null;
    this.sum = 0;
    this.room.quick = false;
    for (const s of this.room.seats) if (s.who === "bot") Object.assign(s, { who: "open", name: "" });
    this.push();
  }

  private readonly emitSim = (m: HostMsg, to?: number) => {
    if (!this.sim && m.k === "place") return;
    this.emit(m, to);
  };
  private emit(m: HostMsg, to?: number) {
    if (to === undefined || to === this.slot) this.inbox.push(m);
    if (!this.net || to === this.slot) return;
    const raw = JSON.stringify(m);
    const sure = m.k !== "fx" && m.k !== "hud" && m.k !== "hit" && m.k !== "hurt";
    for (const [peer, slot] of this.peers) if (to === undefined || slot === to) this.net.send(peer, raw, sure);
  }
  private to(peer: string, m: HostMsg) {
    this.net?.send(peer, JSON.stringify(m), true);
  }

  send(m: ClientMsg) {
    if (m.k === "side") this.move(this.slot, m.team);
    else this.sim?.handle(this.slot, m);
  }
  sendState(s: HeroState) {
    this.sim?.setState(this.slot, s);
  }
  setMe(me: ArenaMe) {
    this.me = me;
    this.dress(this.slot, this.me);
  }

  update(dt: number) {
    if (this.code !== this.room.code) this.push();
    if (!this.sim && this.room.quick && this.room.start >= 0) {
      const full = this.room.seats.every((s) => s.who === "human");
      this.room.start = Math.max(0, full ? Math.min(this.room.start, 5) - dt : this.room.start - dt);
      const s = Math.ceil(this.room.start);
      if (s !== this.told) {
        this.told = s;
        this.push();
      }
      if (this.room.start <= 0) this.start();
    }
    if (this.sim) {
      const over = this.sim.winner !== null;
      this.sim.update(dt);
      if (this.sim.fresh) {
        this.sim.fresh = false;
        const raw = encodeSnap(this.sim.snapshot());
        for (const peer of this.peers.keys()) this.net?.send(peer, raw, false);
        const s = decodeSnap(raw);
        if (s) this.ev.onSnap(s);
      }
      if (!over && this.sim.winner !== null) this.push();
    }
    for (const m of this.inbox.splice(0)) this.ev.onMsg(m);
  }

  close() {
    this.closed = true;
    for (const cancel of this.strangers.values()) cancel();
    this.net?.close();
    this.sim = null;
  }
}
const botName = (slot: number) => BOT_NAMES[slot % BOT_NAMES.length];

export class ArenaClient implements ArenaSession {
  readonly isHost = false;
  slot = -1;
  private net: ClientNet | null = null;
  private last = -1;
  private readonly queue: HostMsg[] = [];
  private snaps: ArenaSnap[] = [];
  private cancelHello = () => {};
  private over = false;

  private constructor(readonly code: string, private readonly ev: ArenaEvents) {}

  static async open(code: string, me: ArenaMe, ev: ArenaEvents): Promise<ArenaClient> {
    const s = new ArenaClient(code, ev);
    s.net = await joinRoom(code, {
      onMessage: (_peer, data) => s.receive(data),
      onLink: (state) => ev.onLink(state),
      onClosed: (reason) => s.end(reason),
    });
    ev.onLink(s.net.link);
    s.setMe(me);
    // A co-op host does not understand the greeting and stays silent.
    s.cancelHello = after(HELLO_LIMIT - 2000, () => {
      if (s.slot < 0) s.end("По этому коду собирают отряд, а не битву. Введите его в разделе «Собрать отряд».");
    });
    return s;
  }

  private end(reason: string) {
    if (this.over) return;
    this.close();
    this.ev.onClosed(reason);
  }

  private receive(data: Payload) {
    if (this.over) return;
    if (typeof data !== "string") {
      const s = decodeSnap(data);
      // A much older time is a new match, not a late packet.
      if (!s || (s.time < this.last && this.last - s.time < 5)) return;
      this.last = s.time;
      this.snaps.push(s);
      return;
    }
    const m = parseHost(data);
    if (!m) return;
    if (m.k === "welcome") this.slot = m.slot;
    if (m.k === "refuse") {
      this.end(m.why === "version" ? "У вас и у хоста разные версии игры. Обновите обе." : "В битве не осталось мест.");
      return;
    }
    this.queue.push(m);
  }

  rtt() {
    return this.net?.rtt ?? 0;
  }
  send(m: ClientMsg) {
    this.net?.send(JSON.stringify(m), true);
  }
  sendState(s: HeroState) {
    this.net?.send(encodeState(s), false);
  }
  setMe(me: ArenaMe) {
    this.send({ k: "arena", v: ARENA_VERSION, ...me });
  }
  update() {
    for (const m of this.queue.splice(0)) this.ev.onMsg(m);
    for (const s of this.snaps.splice(0)) this.ev.onSnap(s);
  }
  close() {
    this.over = true;
    this.cancelHello();
    this.net?.close();
  }
}

/** Rooms of a format that a search may enter, the fullest first. An older server may list everything. */
export async function openBattles(format: Format): Promise<RoomInfo[]> {
  const rooms = await listRooms(format);
  return rooms.filter((r) => r.arena === format && r.players < seatsOf(format)).sort((a, b) => Number(a.inRun) - Number(b.inRun) || b.players - a.players || (a.code < b.code ? -1 : 1));
}

/**
 * Of two players who wait alone, the one with the later code goes to the other. Everybody follows
 * the same rule, so the waiting rooms melt into one.
 */
export const shouldMove = (mine: string, other: RoomInfo) => !other.inRun && (other.players > 1 || other.code < mine);

export const sameLand = (seed: number, sum: number) => {
  const map = new ArenaMap(seed);
  return map.sum() === sum ? map : null;
};
