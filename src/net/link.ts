import type { Payload } from "./types";
import { decodeFrame, encodeControl, encodePayload, type ByeReason, type Control } from "./frames";
import type { SignalItem } from "./signaling";
import { every } from "./timers";

export type LossReason = ByeReason | "lost";

export interface LinkEvents {
  onSignal(item: SignalItem): void;
  /** Both channels are open. Always precedes the first `onMessage`. */
  onOpen(): void;
  onMessage(data: Payload): void;
  /** Fired at most once, and never after a local `close`. */
  onLost(reason: LossReason): void;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];
const PING_INTERVAL = 2000;
const TICK = 1000;
const SILENCE_LIMIT = 10_000;
const UNRELIABLE_BACKLOG = 256 * 1024;
const RELIABLE_HIGH_WATER = 1024 * 1024;
const RELIABLE_LOW_WATER = 256 * 1024;
/** Closing at once would discard a goodbye that is still in the send buffer. */
const LINGER = 250;

/** One peer connection with a reliable and an unreliable channel. */
export class PeerLink {
  rtt = 0;
  isOpen = false;

  private readonly pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  private readonly reliable: RTCDataChannel;
  private readonly unreliable: RTCDataChannel;
  private readonly backlog: Payload[] = [];
  private early: Payload[] = [];
  private work: Promise<void> = Promise.resolve();
  private ended = false;
  private silence = 0;
  private lastTick = performance.now();
  private sincePing = 0;
  private stopTicking = () => {};

  constructor(private readonly events: LinkEvents) {
    // Pre-negotiated ids let both sides create the channels up front instead of waiting for them.
    this.reliable = this.pc.createDataChannel("reliable", { negotiated: true, id: 0 });
    this.unreliable = this.pc.createDataChannel("fast", {
      negotiated: true,
      id: 1,
      ordered: false,
      maxRetransmits: 0,
    });
    this.reliable.bufferedAmountLowThreshold = RELIABLE_LOW_WATER;
    this.reliable.onbufferedamountlow = () => this.flushBacklog();
    for (const channel of [this.reliable, this.unreliable]) {
      channel.binaryType = "arraybuffer";
      channel.onopen = () => this.checkOpen();
      channel.onclose = () => this.lose("lost");
      channel.onmessage = (event: MessageEvent<Payload>) => this.receive(event.data);
    }
    this.pc.onicecandidate = ({ candidate }) => {
      if (candidate) events.onSignal({ t: "ice", c: candidate.toJSON() });
    };
    this.pc.onconnectionstatechange = () => {
      const state = this.pc.connectionState;
      if (state === "failed" || state === "closed") this.lose("lost");
    };
  }

  offer(): void {
    this.enqueue(async () => {
      await this.pc.setLocalDescription(await this.pc.createOffer());
      this.events.onSignal({ t: "offer", sdp: this.pc.localDescription?.sdp ?? "" });
    });
  }

  acceptOffer(sdp: string): void {
    this.enqueue(async () => {
      await this.pc.setRemoteDescription({ type: "offer", sdp });
      await this.pc.setLocalDescription(await this.pc.createAnswer());
      this.events.onSignal({ t: "answer", sdp: this.pc.localDescription?.sdp ?? "" });
    });
  }

  acceptAnswer(sdp: string): void {
    this.enqueue(() => this.pc.setRemoteDescription({ type: "answer", sdp }));
  }

  addCandidate(candidate: RTCIceCandidateInit): void {
    // One unusable candidate must not end the attempt: others may still connect.
    this.enqueue(() => this.pc.addIceCandidate(candidate).catch(() => undefined));
  }

  send(data: Payload, reliable: boolean): void {
    if (!this.isOpen || this.ended) return;
    const frame = encodePayload(data);
    if (!reliable) {
      if (this.unreliable.bufferedAmount <= UNRELIABLE_BACKLOG) this.transmit(this.unreliable, frame);
    } else if (this.backlog.length > 0 || this.reliable.bufferedAmount > RELIABLE_HIGH_WATER) {
      // The caller may reuse its buffer before this copy goes out.
      this.backlog.push(typeof frame === "string" ? frame : frame.slice(0));
    } else {
      this.transmit(this.reliable, frame);
    }
  }

  /** Tells the other side why, then closes. Fires no events. */
  close(reason: ByeReason): void {
    if (this.ended) return;
    this.end();
    this.sendControl({ type: "bye", reason });
    // A page timer on purpose: unlike the worker's it needs no message round trip during unload.
    setTimeout(() => this.pc.close(), LINGER);
  }

  private enqueue(step: () => Promise<void>): void {
    this.work = this.work
      .then(() => (this.ended ? undefined : step()))
      .catch(() => this.lose("lost"));
  }

  private checkOpen(): void {
    if (this.isOpen || this.ended) return;
    if (this.reliable.readyState !== "open" || this.unreliable.readyState !== "open") return;
    this.isOpen = true;
    this.lastTick = performance.now();
    this.stopTicking = every(TICK, () => this.tick());
    this.ping();
    this.events.onOpen();
    for (const data of this.early.splice(0)) this.events.onMessage(data);
  }

  private tick(): void {
    const now = performance.now();
    // Capped so that a long stall of this page does not count as silence of the other side.
    const elapsed = Math.min(now - this.lastTick, TICK * 1.5);
    this.lastTick = now;
    this.silence += elapsed;
    this.sincePing += elapsed;
    if (this.silence > SILENCE_LIMIT) this.lose("lost");
    else if (this.sincePing >= PING_INTERVAL - TICK / 2) this.ping();
  }

  private ping(): void {
    this.sincePing = 0;
    this.sendControl({ type: "ping", stamp: performance.now().toFixed(1) });
  }

  private receive(raw: Payload): void {
    if (this.ended) return;
    this.silence = 0;
    const frame = decodeFrame(raw);
    if ("control" in frame) {
      if (frame.control) this.handleControl(frame.control);
    } else if (this.isOpen) {
      this.events.onMessage(frame.data);
    } else {
      this.early.push(frame.data);
    }
  }

  private handleControl(control: Control): void {
    switch (control.type) {
      case "ping":
        this.sendControl({ type: "pong", stamp: control.stamp });
        return;
      case "pong": {
        const sample = performance.now() - Number(control.stamp);
        if (!(sample >= 0 && sample < 60_000)) return;
        // Never 0 once measured: 0 means "not measured yet" to the game.
        this.rtt = Math.max(0.1, this.rtt === 0 ? sample : this.rtt * 0.75 + sample * 0.25);
        return;
      }
      case "bye":
        this.lose(control.reason);
        return;
      default: {
        const unhandled: never = control;
        return unhandled;
      }
    }
  }

  private sendControl(control: Control): void {
    this.transmit(this.reliable, encodeControl(control));
  }

  private flushBacklog(): void {
    while (this.backlog.length > 0 && this.reliable.bufferedAmount <= RELIABLE_HIGH_WATER) {
      const next = this.backlog.shift();
      if (next !== undefined) this.transmit(this.reliable, next);
    }
  }

  private transmit(channel: RTCDataChannel, frame: Payload): void {
    if (channel.readyState !== "open") return;
    try {
      // The DOM types overload `send` per payload type and reject the union.
      if (typeof frame === "string") channel.send(frame);
      else channel.send(frame);
    } catch (error) {
      console.error("net: message not sent", error instanceof Error ? error.name : "");
    }
  }

  private end(): void {
    this.ended = true;
    this.stopTicking();
    this.backlog.length = 0;
  }

  private lose(reason: LossReason): void {
    if (this.ended) return;
    this.end();
    this.pc.close();
    this.events.onLost(reason);
  }
}
