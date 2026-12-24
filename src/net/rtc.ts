import { NET_VERSION, type SignalItem } from "./signaling";
import type { Payload } from "./types";

export interface RtcEvents {
  onSignal(item: SignalItem): void;
  onOpen(): void;
  onFrame(raw: Payload): void;
  /** Fired at most once, and never after a local `close`. */
  onDown(): void;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];
const UNRELIABLE_BACKLOG = 256 * 1024;
/** Closing at once would discard a goodbye that is still in the send buffer. */
const LINGER = 250;

/** One attempt at a direct connection, with a reliable and an unreliable channel. */
export class Rtc {
  isOpen = false;
  private readonly pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  private readonly reliable: RTCDataChannel;
  private readonly unreliable: RTCDataChannel;
  private work: Promise<void> = Promise.resolve();
  private ended = false;

  constructor(private readonly events: RtcEvents) {
    // Pre-negotiated ids let both sides create the channels up front instead of waiting for them.
    this.reliable = this.pc.createDataChannel("reliable", { negotiated: true, id: 0 });
    this.unreliable = this.pc.createDataChannel("fast", { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    for (const channel of [this.reliable, this.unreliable]) {
      channel.binaryType = "arraybuffer";
      channel.onopen = () => this.checkOpen();
      channel.onclose = () => this.down();
      channel.onmessage = (event: MessageEvent<Payload>) => {
        if (!this.ended) events.onFrame(event.data);
      };
    }
    this.pc.onicecandidate = ({ candidate }) => {
      if (candidate && !this.ended) events.onSignal({ t: "ice", c: candidate.toJSON() });
    };
    this.pc.onconnectionstatechange = () => {
      const state = this.pc.connectionState;
      if (state === "failed" || state === "closed") this.down();
    };
  }

  offer(): void {
    this.enqueue(async () => {
      await this.pc.setLocalDescription(await this.pc.createOffer());
      this.events.onSignal({ t: "offer", sdp: this.pc.localDescription?.sdp ?? "", v: NET_VERSION });
    });
  }

  acceptOffer(sdp: string): void {
    this.enqueue(async () => {
      await this.pc.setRemoteDescription({ type: "offer", sdp });
      await this.pc.setLocalDescription(await this.pc.createAnswer());
      this.events.onSignal({ t: "answer", sdp: this.pc.localDescription?.sdp ?? "", v: NET_VERSION });
    });
  }

  acceptAnswer(sdp: string): void {
    this.enqueue(() => this.pc.setRemoteDescription({ type: "answer", sdp }));
  }

  addCandidate(candidate: RTCIceCandidateInit): void {
    // One unusable candidate must not end the attempt: others may still connect.
    this.enqueue(() => this.pc.addIceCandidate(candidate).catch(() => undefined));
  }

  send(frame: Payload, reliable: boolean): void {
    const channel = reliable ? this.reliable : this.unreliable;
    if (this.ended || channel.readyState !== "open") return;
    if (!reliable && channel.bufferedAmount > UNRELIABLE_BACKLOG) return;
    try {
      // The DOM types overload `send` per payload type and reject the union.
      if (typeof frame === "string") channel.send(frame);
      else channel.send(frame);
    } catch (error) {
      console.error("net: message not sent", error instanceof Error ? error.name : "");
    }
  }

  close(): void {
    if (this.ended) return;
    this.ended = true;
    // A page timer on purpose: unlike the worker's it needs no message round trip during unload.
    setTimeout(() => this.pc.close(), LINGER);
  }

  private enqueue(step: () => Promise<void>): void {
    this.work = this.work.then(() => (this.ended ? undefined : step())).catch(() => this.down());
  }

  private checkOpen(): void {
    if (this.isOpen || this.ended) return;
    if (this.reliable.readyState !== "open" || this.unreliable.readyState !== "open") return;
    this.isOpen = true;
    this.events.onOpen();
  }

  private down(): void {
    if (this.ended) return;
    this.ended = true;
    this.pc.close();
    this.events.onDown();
  }
}
