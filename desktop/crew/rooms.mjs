// The rules of src/lib/rooms.ts and src/lib/relay.ts for one room that lives in memory.
import { createHash, randomBytes, randomInt } from "node:crypto";
import { ALPHABET } from "./code.mjs";

export const HOST = "host";
/** The invite's secret guards the room, so its code only has to fill the place in the path. */
export const ROOM_CODE = "LOCAL";

const MAX_PLAYERS = 4;
/** Seats of the largest lighthouse battle. */
const MAX_ROOM = 10;
const seatsOf = ({ arena }) => (arena ? Number(arena[0]) + Number(arena[2]) : MAX_PLAYERS);
export const MAX_BODY_BYTES = 16 * 1024;
const MAX_QUEUED_PER_ROOM = 96;
export const MAX_QUEUED_PER_ROUTE = 32;
const MAX_QUEUED_BYTES_PER_ROOM = 256 * 1024;
export const MAX_RELAY_BODY = 64 * 1024;
export const MAX_RELAY_ROWS = 2400;
const MAX_RELAY_BYTES = 3 * 1024 * 1024;
const MAX_RELAY_BATCH = 200;

const ALIVE_MS = 20_000;
/** A host that was asleep for longer than `ALIVE_MS` gets its room back with the same seats and keys. */
const KEPT_MS = 600_000;
const SIGNAL_MS = 60_000;
const FRAME_MS = 8000;
const RELAY_ON_MS = 45_000;
export const STREAM_MS = 25_000;
export const HOLD_MS = 5000;
/** A waiting reader is woken by data; this only notices a host that went silent. */
const RECHECK_MS = 1000;

export class RoomError extends Error {
  constructor(code) {
    super(code);
    this.name = "RoomError";
    this.code = code;
  }
}

const fail = () => {
  throw new RoomError("bad_request");
};

// --- validation -----------------------------------------------------------

export const parseToken = (value) => (typeof value === "string" && /^[0-9a-f]{32}$/.test(value) ? value : fail());
export const parsePeerId = (value) => (typeof value === "string" && /^[A-Z2-9]{10}$/.test(value) ? value : fail());
export const parseCursor = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : fail());

export function parseDrop(value) {
  if (value === undefined) return [];
  return Array.isArray(value) && value.length <= 16 ? value.map(parsePeerId) : fail();
}

function parseText(value, limit) {
  if (typeof value !== "string" || value === "" || value.includes("\0")) return fail();
  if (Buffer.byteLength(value) > limit) throw new RoomError("too_large");
  return value;
}
export const parseBody = (value) => parseText(value, MAX_BODY_BYTES);
export const parseRelayBody = (value) => parseText(value, MAX_RELAY_BODY);

/** `{ peerId: body }` from the host, at most one entry per seat. */
export function parseOutgoing(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return fail();
  const entries = Object.entries(value);
  if (entries.length < 1 || entries.length >= MAX_ROOM) return fail();
  return entries.map(([to, body]) => [parsePeerId(to), parseRelayBody(body)]);
}

export function parseName(value) {
  if (typeof value !== "string" || value.length > 200) return fail();
  const name = value.replace(/\p{C}/gu, "").trim();
  const { length } = [...name];
  return length >= 1 && length <= 24 ? name : fail();
}
const integer = (min, max) => (value) => (Number.isInteger(value) && value >= min && value <= max ? value : fail());
const boolean = (value) => (typeof value === "boolean" ? value : fail());

const parseArena = (value) => (typeof value === "string" && /^[1-5]x[1-5]$/.test(value) ? value : fail());

const META = { name: parseName, isPublic: boolean, players: integer(1, MAX_ROOM), stage: integer(0, 9999), inRun: boolean };

export function parsePartialMeta(value) {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) return fail();
  const meta = {};
  for (const [name, parse] of Object.entries(META)) if (value[name] !== undefined) meta[name] = parse(value[name]);
  // Only battles have sides.
  if (value.arena !== undefined) meta.arena = parseArena(value.arena);
  return meta;
}

export function parseMeta(value) {
  const meta = parsePartialMeta(value);
  return Object.keys(META).every((name) => name in meta) && meta.players <= seatsOf(meta) ? meta : fail();
}

// --- room -----------------------------------------------------------------

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const newToken = () => randomBytes(16).toString("hex");
const newPeerId = () => Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

/** Lets a reader sleep until something concerns it. */
class Bell {
  #wake = () => {};
  ring() {
    this.#wake();
  }
  wait(ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.#wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }
}

export class CrewRoom {
  #room = null;
  #lastId = 0;
  #now;
  #onClose;

  /** `onClose` fires when the host closes the room, not when a new one replaces it. */
  constructor({ now = () => performance.now(), onClose = () => {} } = {}) {
    this.#now = now;
    this.#onClose = onClose;
  }

  create(meta) {
    this.#end();
    const hostToken = newToken();
    this.#room = {
      meta,
      host: { id: HOST, hash: sha256(hostToken), reader: null },
      peers: new Map(),
      signals: [],
      frames: [],
      heartbeat: this.#now(),
      relayAt: -Infinity,
    };
    return { code: ROOM_CODE, hostToken };
  }

  /** The room as others see it in a list: only a public one with a free seat. */
  list() {
    const room = this.#room;
    if (!room || !this.#within(room.heartbeat, ALIVE_MS) || !room.meta.isPublic) return [];
    const players = Math.max(room.meta.players, 1 + room.peers.size);
    return players < seatsOf(room.meta) ? [{ code: ROOM_CODE, ...room.meta, players }] : [];
  }

  join() {
    const room = this.#alive();
    if (room.peers.size >= seatsOf(room.meta) - 1) throw new RoomError("room_full");
    const peerToken = newToken();
    const peerId = newPeerId();
    room.peers.set(peerId, { id: peerId, hash: sha256(peerToken), reader: null });
    this.#addSignal(room, peerId, HOST, '[{"t":"join"}]');
    return { peerId, peerToken };
  }

  pollAsHost({ token, cursor, meta, drop }) {
    const room = this.#room;
    if (!room || !this.#within(room.heartbeat, KEPT_MS) || room.host.hash !== sha256(token)) throw new RoomError("room_not_found");
    room.heartbeat = this.#now();
    Object.assign(room.meta, meta);
    for (const id of drop) {
      const peer = room.peers.get(id);
      room.peers.delete(id);
      peer?.reader?.ring();
    }
    room.signals = room.signals.filter(
      (s) => !(s.to === HOST && s.id <= cursor) && !drop.includes(s.from) && !drop.includes(s.to) && this.#within(s.at, SIGNAL_MS),
    );
    return this.#inbox(room, HOST, cursor);
  }

  pollAsPeer({ peerId, token, cursor }) {
    const room = this.#alive();
    this.#caller(room, token, peerId);
    room.signals = room.signals.filter((s) => !(s.to === peerId && s.id <= cursor));
    return this.#inbox(room, peerId, cursor);
  }

  sendFromHost(token, to, body) {
    const room = this.#alive();
    this.#caller(room, token);
    if (!room.peers.has(to)) throw new RoomError("peer_not_found");
    this.#addSignal(room, HOST, to, body);
  }

  sendFromPeer(peerId, token, body) {
    const room = this.#alive();
    this.#caller(room, token, peerId);
    this.#addSignal(room, peerId, HOST, body);
  }

  close(token) {
    if (this.#room?.host.hash !== sha256(token)) throw new RoomError("room_not_found");
    this.#end();
    this.#onClose();
  }

  /** Tells every waiting reader that the room is gone. */
  shutdown() {
    this.#end();
  }

  relaySend(token, peerId, out) {
    const room = this.#alive();
    const from = this.#caller(room, token, peerId).id;
    room.frames = room.frames.filter((f) => this.#within(f.at, FRAME_MS));
    const bytes = room.frames.reduce((sum, f) => sum + f.bytes, 0);
    const known = out.filter(([to]) => to === HOST || room.peers.has(to));
    if (!this.#within(room.relayAt, RELAY_ON_MS) || room.frames.length >= MAX_RELAY_ROWS || bytes >= MAX_RELAY_BYTES || known.length === 0) {
      throw new RoomError("queue_full");
    }
    for (const [to, body] of known) {
      room.frames.push({ id: ++this.#lastId, from, to, body, bytes: Buffer.byteLength(body), at: this.#now() });
      (to === HOST ? room.host : room.peers.get(to)).reader?.ring();
    }
  }

  /**
   * Yields batches as they arrive until the time is up. Without `stream` it ends after the first one.
   * A new reader of the same player takes over, and the old one ends without a word.
   */
  async *relayRead({ token, peerId, cursor }, stream, signal) {
    const room = this.#alive();
    const caller = this.#caller(room, token, peerId);
    const bell = new Bell();
    caller.reader?.ring();
    caller.reader = bell;
    room.relayAt = this.#now();
    const wake = () => bell.ring();
    signal.addEventListener("abort", wake);
    const end = this.#now() + (stream ? STREAM_MS : HOLD_MS);
    let last = cursor;
    try {
      if (stream) yield { hello: true };
      while (!signal.aborted && caller.reader === bell) {
        const rows = room.frames.filter((f) => f.to === caller.id && f.id > last && this.#within(f.at, FRAME_MS)).slice(0, MAX_RELAY_BATCH);
        if (rows.length > 0) {
          last = rows.at(-1).id;
          yield { m: rows.map((f) => [f.id, f.from, f.body]) };
          if (!stream) return;
          continue;
        }
        if (this.#room !== room || !this.#within(room.heartbeat, ALIVE_MS)) {
          yield { gone: "room" };
          return;
        }
        if (peerId !== undefined && !room.peers.has(peerId)) {
          yield { gone: "peer" };
          return;
        }
        const left = end - this.#now();
        if (left <= 0) return;
        await bell.wait(Math.min(left, RECHECK_MS));
      }
    } finally {
      signal.removeEventListener("abort", wake);
      if (caller.reader === bell) caller.reader = null;
    }
  }

  #within(at, ms) {
    return this.#now() - at < ms;
  }

  #alive() {
    if (!this.#room || !this.#within(this.#room.heartbeat, ALIVE_MS)) throw new RoomError("room_not_found");
    return this.#room;
  }

  #caller(room, token, peerId) {
    const caller = peerId === undefined ? room.host : room.peers.get(peerId);
    if (caller?.hash !== sha256(token)) throw new RoomError("room_not_found");
    return caller;
  }

  #inbox(room, to, cursor) {
    return room.signals
      .filter((s) => s.to === to && s.id > cursor && this.#within(s.at, SIGNAL_MS))
      .map(({ id, from, body }) => ({ id, from, body }));
  }

  #addSignal(room, from, to, body) {
    const fresh = room.signals.filter((s) => this.#within(s.at, SIGNAL_MS));
    const bytes = Buffer.byteLength(body);
    if (
      fresh.length >= MAX_QUEUED_PER_ROOM ||
      fresh.filter((s) => s.from === from && s.to === to).length >= MAX_QUEUED_PER_ROUTE ||
      fresh.reduce((sum, s) => sum + s.bytes, bytes) > MAX_QUEUED_BYTES_PER_ROOM
    ) {
      throw new RoomError("queue_full");
    }
    fresh.push({ id: ++this.#lastId, from, to, body, bytes, at: this.#now() });
    room.signals = fresh;
  }

  #end() {
    const room = this.#room;
    this.#room = null;
    if (!room) return;
    for (const { reader } of [room.host, ...room.peers.values()]) reader?.ring();
  }
}
