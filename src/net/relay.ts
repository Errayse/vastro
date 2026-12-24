import { relayApi, ApiError, SITE_API, type RelayKey } from "./signaling";
import { after } from "./timers";
import type { Payload } from "./types";

export interface RelayEvents {
  onFrame(from: string, raw: Payload): void;
  /** The server no longer knows this room or this player. */
  onGone(what: "room" | "peer"): void;
}

/** What one link needs from the relay; the host's links share one `Relay`. */
export interface RelayPort {
  start(): void;
  stop(): void;
  send(frame: Payload, reliable: boolean): void;
  /** Sends now, in a request that outlives the page. */
  flush(): void;
}

interface Outgoing {
  frames: string[];
  /** Snapshots and player states: only the newest one is worth sending. */
  latest: ArrayBuffer | null;
}

/** The hosting allows about 1000 requests a minute from one address, which two players at home share. */
const SEND_EVERY = 115;
/** A crew's own PC has no such limit, so every snapshot (20 a second) goes out on time. */
const CREW_SEND_EVERY = 40;
const SLOWEST = 420;
const GATHER = 15;
const MAX_IN_FLIGHT = 4;
const MAX_BATCH = 40 * 1024;
const LOSSY_QUEUE = 48;
/** Before the server's own limit of 25 s, so one reader takes over from the other without a gap. */
const ROTATE = 20_000;
/** A streaming server greets at once; silence means a proxy holds the response back. */
const GREETING = 2500;
const RETRY = [300, 600, 1200, 2000];

function toBase64(buffer: ArrayBuffer): string {
  let text = "";
  for (const byte of new Uint8Array(buffer)) text += String.fromCharCode(byte);
  return btoa(text);
}

function fromBase64(text: string): ArrayBuffer {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes.buffer;
}

export function packFrames(frames: readonly string[], latest: ArrayBuffer | null): string {
  return JSON.stringify(latest ? [...frames, { b: toBase64(latest) }] : frames);
}

/** Written by another player's browser, so nothing about its shape is taken for granted. */
export function unpackFrames(body: string): Payload[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((value: unknown): Payload[] => {
    if (typeof value === "string") return [value];
    if (typeof value !== "object" || value === null) return [];
    const { b } = value as { b?: unknown };
    if (typeof b !== "string") return [];
    try {
      return [fromBase64(b)];
    } catch {
      return [];
    }
  });
}

type Line = { hello: true } | { m: [number, string, string][] } | { gone: "room" | "peer" };

function parseLine(text: string): Line | null {
  try {
    const line = JSON.parse(text) as Record<string, unknown>;
    if (line.hello === true) return { hello: true };
    if (line.gone === "room" || line.gone === "peer") return { gone: line.gone };
    return Array.isArray(line.m) ? { m: line.m as [number, string, string][] } : null;
  } catch {
    return null;
  }
}

/** Game traffic through the site's server, for players without a direct route. */
export class Relay {
  private readonly out = new Map<string, Outgoing>();
  private readonly users = new Set<string>();
  private cursor = 0;
  private inFlight = 0;
  private lastSend = 0;
  private pace: number;
  private pausedUntil = 0;
  private armed = false;
  private stream = true;
  private failures = 0;
  /** The server refused the reader because the room had no heartbeat. */
  private refused = false;
  private run = 0;
  private abort: AbortController | null = null;
  private cancelRotate = () => {};

  constructor(private readonly key: RelayKey, private readonly events: RelayEvents) {
    this.pace = key.api === SITE_API ? SEND_EVERY : CREW_SEND_EVERY;
  }

  port(peer: string): RelayPort {
    return {
      start: () => {
        this.users.add(peer);
        if (this.users.size === 1) this.read();
      },
      stop: () => {
        this.users.delete(peer);
        this.out.delete(peer);
        if (this.users.size === 0) this.halt();
      },
      send: (frame, reliable) => this.queue(peer, frame, reliable),
      flush: () => this.deliver(true),
    };
  }

  /** The room is back after its host was offline. */
  resume(): void {
    if (this.refused && this.users.size > 0) this.read();
  }

  close(): void {
    this.users.clear();
    this.halt();
  }

  private halt(): void {
    this.run++;
    this.cancelRotate();
    this.abort?.abort();
    this.abort = null;
  }

  // --- sending ------------------------------------------------------------

  private queue(peer: string, frame: Payload, reliable: boolean): void {
    let out = this.out.get(peer);
    if (!out) this.out.set(peer, (out = { frames: [], latest: null }));
    // The caller may reuse its buffer before this goes out.
    if (typeof frame !== "string") out.latest = frame.slice(0);
    else if (reliable || out.frames.length < LOSSY_QUEUE) out.frames.push(frame);
    this.arm();
  }

  private arm(): void {
    if (this.armed) return;
    this.armed = true;
    after(Math.max(GATHER, this.lastSend + this.pace - performance.now(), this.pausedUntil - performance.now()), () => {
      this.armed = false;
      if (this.inFlight < MAX_IN_FLIGHT) this.deliver(false);
    });
  }

  private take(): Record<string, string> | null {
    const batch: Record<string, string> = {};
    for (const [peer, out] of this.out) {
      if (out.frames.length === 0 && !out.latest) continue;
      let size = 0;
      let n = 0;
      while (n < out.frames.length && (n === 0 || size + (out.frames[n]?.length ?? 0) < MAX_BATCH)) size += out.frames[n++]?.length ?? 0;
      batch[peer] = packFrames(out.frames.splice(0, n), out.latest);
      out.latest = null;
    }
    return Object.keys(batch).length > 0 ? batch : null;
  }

  private deliver(last: boolean): void {
    const batch = this.take();
    if (!batch) return;
    this.lastSend = performance.now();
    this.inFlight++;
    // A lost batch needs no retry here: the link notices missing messages and repeats them.
    void relayApi
      .send(this.key, batch, last)
      .catch((error: unknown) => this.easeOff(error))
      .finally(() => {
        this.inFlight--;
        if (!last && [...this.out.values()].some((o) => o.frames.length > 0 || o.latest)) this.arm();
      });
  }

  /** Refused requests count towards the limit too, so going on at the same pace would never end it. */
  private easeOff(error: unknown): void {
    const now = performance.now();
    if (!(error instanceof ApiError) || error.retryAfter <= 0 || now < this.pausedUntil) return;
    this.pace = Math.min(SLOWEST, this.pace * 1.6);
    this.pausedUntil = now + Math.min(error.retryAfter, 5) * 1000;
  }

  // --- receiving ----------------------------------------------------------

  /** Starts a reader; the server ends the previous one. */
  private read(): void {
    const run = ++this.run;
    this.refused = false;
    const abort = new AbortController();
    const previous = this.abort;
    this.abort = abort;
    this.cancelRotate();
    if (this.stream) this.cancelRotate = after(ROTATE, () => this.read());
    void this.consume(run, abort, previous);
  }

  private async consume(run: number, abort: AbortController, previous: AbortController | null): Promise<void> {
    let greeted = false;
    let failed: unknown = null;
    const stream = this.stream;
    const cancelGreeting = stream
      ? after(GREETING, () => {
          if (greeted) return;
          this.stream = false;
          abort.abort();
        })
      : () => {};
    try {
      for await (const text of relayApi.read(this.key, this.cursor, stream, abort.signal)) {
        if (!greeted) {
          greeted = true;
          previous?.abort();
        }
        const line = parseLine(text);
        if (line) this.accept(line, run);
      }
    } catch (error) {
      failed = error;
    }
    cancelGreeting();
    if (run !== this.run) return;
    this.failures = failed && this.stream === stream ? this.failures + 1 : 0;
    if (failed instanceof ApiError && failed.failure === "gone") {
      this.refused = true;
      this.events.onGone("room");
      return;
    }
    const wait = this.failures === 0 ? 0 : (RETRY[Math.min(this.failures, RETRY.length) - 1] ?? 0);
    after(wait, () => {
      if (run === this.run) this.read();
    });
  }

  private accept(line: Line, run: number): void {
    if ("hello" in line) return;
    if ("gone" in line) {
      if (run === this.run) this.events.onGone(line.gone);
      return;
    }
    for (const [id, from, body] of line.m) {
      // The old and the new reader overlap for a moment and may both deliver a row.
      if (id <= this.cursor) continue;
      this.cursor = id;
      for (const frame of unpackFrames(body)) this.events.onFrame(from, frame);
    }
  }
}
