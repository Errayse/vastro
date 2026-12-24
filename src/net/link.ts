import { decodeFrame, encodeControl, encodeNumbered, encodePayload, type ByeReason, type Control } from "./frames";
import type { RelayPort } from "./relay";
import { Rtc } from "./rtc";
import { parseSignals, type SignalItem } from "./signaling";
import { after, every } from "./timers";
import type { LinkState, Payload } from "./types";

export type LossReason = ByeReason | "lost";

export interface LinkEvents {
  onSignal(item: SignalItem): void;
  /** Some route works. Always precedes the first `onMessage`. */
  onOpen(): void;
  onMessage(data: Payload): void;
  onState(state: LinkState): void;
  /** Fired at most once, and never after a local `close`. */
  onLost(reason: LossReason): void;
}

type Route = "direct" | "relay";

const PING_INTERVAL = 2000;
const TICK = 500;
/** A silent direct route is backed up by the relay long before the session is given up. */
const SUSPECT = 3500;
const SILENCE_LIMIT = 25_000;
const ACK_EVERY = 24;
const MAX_UNACKED = 6000;
const MAX_HELD = 1024;
/** Longer than the relay's round trip, so messages in flight are not repeated for nothing. */
const RESEND_AFTER = 2500;
const AGAIN_EVERY = 700;
/** The relay stays on for a while after a direct route appears, for what is still on its way. */
const RELAY_LINGER = 6000;
/** Waits before new tries to get back from the relay to a direct route that worked before. */
const RETRY_DIRECT = [8000, 20_000, 45_000, 90_000];
const DIRECT_LIMIT = 15_000;

/**
 * One session with the other side. It outlives its routes: messages are numbered and kept until
 * confirmed, so moving between the direct connection and the relay loses and repeats nothing.
 */
export class PeerLink {
  rtt = 0;
  isOpen = false;
  private direct: Rtc | null;
  private route: Route | null = null;
  private relaying = false;
  private directWorked = false;
  private directTries = 0;
  private ended = false;
  private stalled = false;

  private sent = 0;
  private readonly unacked: { seq: number; data: string }[] = [];
  private lastProgress = 0;
  private received = 0;
  private sinceAck = 0;
  private readonly held = new Map<number, string>();
  private lastAgain = 0;
  private early: Payload[] = [];

  private silence = 0;
  private directSilence = 0;
  private sincePing = 0;
  private lastTick = performance.now();
  private readonly stopTicking: () => void;
  private cancelRetry = () => {};
  private cancelLinger = () => {};

  constructor(private readonly events: LinkEvents, private readonly relay: RelayPort, private readonly role: "client" | "host") {
    this.direct = this.createDirect((item) => events.onSignal(item));
    this.stopTicking = every(TICK, () => this.tick());
  }

  get state(): LinkState {
    return this.stalled ? "stalled" : this.route === "relay" ? "relay" : "direct";
  }

  offer(): void {
    this.direct?.offer();
  }

  signal(item: SignalItem): void {
    switch (item.t) {
      case "offer":
        this.direct?.acceptOffer(item.sdp);
        return;
      case "answer":
        this.direct?.acceptAnswer(item.sdp);
        return;
      case "ice":
        this.direct?.addCandidate(item.c);
        return;
      case "relay":
        this.useRelay();
        return;
      case "join":
      case "full":
      case "version":
      case "bye":
        return;
      default: {
        const unhandled: never = item;
        return unhandled;
      }
    }
  }

  /** Listens to the relay and calls the other side there; traffic moves once it answers. */
  useRelay(): void {
    if (this.relaying || this.ended) return;
    this.relaying = true;
    this.cancelLinger();
    this.relay.start();
    // The host may not have noticed yet that it should listen there too.
    if (this.role === "client") this.events.onSignal({ t: "relay" });
    this.ping();
  }

  /** `raw` came for this link through the relay. */
  fromRelay(raw: Payload): void {
    if (this.ended) return;
    // The other side may notice a dead direct route first.
    this.useRelay();
    if (this.route === null) this.setRoute("relay");
    this.receive(raw, "relay");
  }

  /** Binary data is always sent unreliably: a newer state replaces a lost one. */
  send(data: Payload, reliable: boolean): void {
    if (!this.isOpen || this.ended) return;
    if (typeof data !== "string" || !reliable) {
      this.transmit(encodePayload(data), false);
      return;
    }
    if (this.unacked.length >= MAX_UNACKED) {
      this.lose("lost");
      return;
    }
    if (this.unacked.length === 0) this.lastProgress = performance.now();
    const message = { seq: ++this.sent, data };
    this.unacked.push(message);
    this.transmit(encodeNumbered(message.seq, data), true);
  }

  /** Tells the other side why, then closes. Fires no events. */
  close(reason: ByeReason): void {
    if (this.ended) return;
    const bye = encodeControl({ type: "bye", reason });
    this.direct?.send(bye, true);
    if (this.relaying) {
      this.relay.send(bye, true);
      this.relay.flush();
    }
    this.end();
  }

  // --- routes -------------------------------------------------------------

  private createDirect(onSignal: (item: SignalItem) => void): Rtc {
    const direct: Rtc = new Rtc({
      onSignal,
      onOpen: () => {
        if (this.direct !== direct || this.ended) return;
        this.directWorked = true;
        this.directTries = 0;
        this.directSilence = 0;
        this.setRoute("direct");
        this.ping();
      },
      onFrame: (raw) => {
        if (this.direct !== direct || this.ended) return;
        this.directSilence = 0;
        this.receive(raw, "direct");
      },
      onDown: () => {
        if (this.direct === direct) this.directLost();
      },
    });
    return direct;
  }

  private setRoute(route: Route): void {
    if (this.route === route) return;
    this.route = route;
    this.cancelLinger();
    if (route === "direct" && this.relaying) {
      this.cancelLinger = after(RELAY_LINGER, () => {
        if (this.route !== "direct" || this.ended) return;
        this.relaying = false;
        this.relay.stop();
      });
    }
    if (!this.isOpen) {
      this.isOpen = true;
      this.events.onOpen();
      for (const data of this.early.splice(0)) this.events.onMessage(data);
    } else {
      this.resend();
    }
    this.events.onState(this.state);
  }

  private directLost(): void {
    this.direct?.close();
    this.direct = null;
    if (this.ended) return;
    this.useRelay();
    if (this.route === "direct") {
      this.setRoute("relay");
    }
    // Only the client calls again, so that the two sides do not offer at the same time.
    if (this.role === "client" && this.directWorked) {
      const wait = RETRY_DIRECT[this.directTries];
      this.cancelRetry();
      if (wait !== undefined) this.cancelRetry = after(wait, () => this.retryDirect());
    }
  }

  private retryDirect(): void {
    if (this.ended || this.route !== "relay" || this.direct) return;
    this.directTries++;
    const direct = this.createDirect((item) => this.signalInside(item));
    this.direct = direct;
    direct.offer();
    this.cancelRetry = after(DIRECT_LIMIT, () => {
      if (this.direct === direct && !direct.isOpen) this.directLost();
    });
  }

  private signalInside(item: SignalItem): void {
    this.transmit(encodeControl({ type: "signal", body: JSON.stringify([item]) }), true);
  }

  private signaledInside(body: string): void {
    for (const item of parseSignals(body)) {
      if (item.t === "offer") {
        if (this.role !== "host") continue;
        this.direct?.close();
        this.direct = this.createDirect((reply) => this.signalInside(reply));
      }
      if (item.t === "offer" || item.t === "answer" || item.t === "ice") this.signal(item);
    }
  }

  // --- time ---------------------------------------------------------------

  private tick(): void {
    const now = performance.now();
    // Capped so that a long stall of this page does not count as silence of the other side.
    const elapsed = Math.min(now - this.lastTick, TICK * 2);
    this.lastTick = now;
    this.sincePing += elapsed;
    if (!this.isOpen) {
      if (this.relaying && this.sincePing >= PING_INTERVAL / 2) this.ping();
      return;
    }
    this.silence += elapsed;
    this.directSilence += elapsed;
    if (this.silence > SILENCE_LIMIT) {
      this.lose("lost");
      return;
    }
    // The route is only suspected: if it comes back to life, its next pong takes traffic back.
    if (this.route === "direct" && this.directSilence > SUSPECT) {
      this.useRelay();
      this.setRoute("relay");
    }
    const stalled = this.silence > SUSPECT;
    if (stalled !== this.stalled) {
      this.stalled = stalled;
      this.events.onState(this.state);
    }
    if (this.unacked.length > 0 && now - this.lastProgress > RESEND_AFTER) this.resend();
    if (this.sinceAck > 0) this.ack();
    if (this.sincePing >= (stalled ? PING_INTERVAL / 2 : PING_INTERVAL)) this.ping();
  }

  private ping(): void {
    this.sincePing = 0;
    const frame = encodeControl({ type: "ping", stamp: performance.now().toFixed(1) });
    if (this.direct?.isOpen) this.direct.send(frame, true);
    if (this.relaying) this.relay.send(frame, true);
  }

  // --- messages -----------------------------------------------------------

  private receive(raw: Payload, from: Route): void {
    this.silence = 0;
    const frame = decodeFrame(raw);
    if ("control" in frame) {
      if (frame.control) this.handleControl(frame.control, from);
    } else if ("seq" in frame) {
      this.receiveNumbered(frame.seq, frame.data);
    } else {
      this.pass(frame.data);
    }
  }

  private receiveNumbered(seq: number, data: string): void {
    this.sinceAck++;
    if (seq > this.received + 1) {
      if (this.held.size < MAX_HELD) this.held.set(seq, data);
      const now = performance.now();
      if (now - this.lastAgain > AGAIN_EVERY) {
        // The first gap may only be a reordered batch, so it gets time to fill by itself.
        if (this.lastAgain > 0) this.transmit(encodeControl({ type: "again", seq: this.received }), true);
        this.lastAgain = now;
      }
    } else if (seq === this.received + 1) {
      this.received = seq;
      this.pass(data);
      for (let next = this.held.get(this.received + 1); next !== undefined && !this.ended; next = this.held.get(this.received + 1)) {
        this.held.delete(++this.received);
        this.pass(next);
      }
      if (this.held.size === 0) this.lastAgain = 0;
    }
    if (this.sinceAck >= ACK_EVERY) this.ack();
  }

  private ack(): void {
    this.sinceAck = 0;
    this.transmit(encodeControl({ type: "ack", seq: this.received }), true);
  }

  private pass(data: Payload): void {
    if (this.ended) return;
    if (this.isOpen) this.events.onMessage(data);
    else this.early.push(data);
  }

  private acked(seq: number): void {
    const n = this.unacked.findIndex((m) => m.seq > seq);
    const done = n < 0 ? this.unacked.length : n;
    if (done === 0 || seq > this.sent) return;
    this.unacked.splice(0, done);
    this.lastProgress = performance.now();
  }

  private resend(): void {
    this.lastProgress = performance.now();
    for (const { seq, data } of this.unacked) this.transmit(encodeNumbered(seq, data), true);
  }

  private handleControl(control: Control, from: Route): void {
    switch (control.type) {
      case "ping": {
        const pong = encodeControl({ type: "pong", stamp: control.stamp });
        if (from === "direct") this.direct?.send(pong, true);
        else this.relay.send(pong, true);
        return;
      }
      case "pong": {
        if (from === "direct" && this.route === "relay") this.setRoute("direct");
        if (from !== this.route) return;
        const sample = performance.now() - Number(control.stamp);
        if (!(sample >= 0 && sample < 60_000)) return;
        // Never 0 once measured: 0 means "not measured yet" to the game.
        this.rtt = Math.max(0.1, this.rtt === 0 ? sample : this.rtt * 0.75 + sample * 0.25);
        return;
      }
      case "ack":
        this.acked(control.seq);
        return;
      case "again":
        this.acked(control.seq);
        this.resend();
        return;
      case "signal":
        this.signaledInside(control.body);
        return;
      case "bye":
        this.lose(control.reason);
        return;
      default: {
        const unhandled: never = control;
        return unhandled;
      }
    }
  }

  private transmit(frame: Payload, reliable: boolean): void {
    if (this.route === "direct") this.direct?.send(frame, reliable);
    else if (this.route === "relay") this.relay.send(frame, reliable);
  }

  private end(): void {
    this.ended = true;
    this.stopTicking();
    this.cancelRetry();
    this.cancelLinger();
    this.direct?.close();
    this.direct = null;
    if (this.relaying) this.relay.stop();
    this.relaying = false;
    this.unacked.length = 0;
    this.held.clear();
  }

  /** Also the end of a session whose other side the server has reported gone. */
  lose(reason: LossReason): void {
    if (this.ended) return;
    this.end();
    this.events.onLost(reason);
  }
}

