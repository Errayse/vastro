import { roomSize, type HostNet, type HostRoom, type NetEvents, type Payload, type RoomMeta } from "./types";
import { openHost } from "./crew";
import { PeerLink, type LinkEvents } from "./link";
import { Relay } from "./relay";
import {
  api,
  ApiError,
  NET_VERSION,
  parseSignals,
  SignalOutbox,
  type HostKey,
  type SignalItem,
  type SignalMessage,
} from "./signaling";
import { after } from "./timers";

const POLL_NEGOTIATING = 700;
const POLL_ACCEPTING = 2000;
/** A full room still needs its heartbeat, but nobody is waiting for an answer. */
const POLL_FULL = 5000;
const RECREATE_DELAY = 5000;
/** Longer than a joiner's own limits, so the joiner gives up first and says why. */
const NEGOTIATION_LIMIT = 40_000;
/** Long enough for a refused joiner to read the refusal before its mailbox is deleted. */
const REFUSAL_LINGER = 5000;
const NAME_LIMIT = 24;

interface Peer {
  link: PeerLink | null;
  outbox: SignalOutbox;
  joined: boolean;
  cancelLimit: () => void;
}

function cleanMeta(meta: RoomMeta): RoomMeta {
  const name = [...meta.name.replace(/\p{C}/gu, "").trim()].slice(0, NAME_LIMIT).join("").trim();
  return { ...meta, name: name || "VASTRO", players: Math.min(Math.max(meta.players, 1), roomSize(meta.arena)) };
}

class Host implements HostNet {
  private readonly peers = new Map<string, Peer>();
  private readonly drops = new Set<string>();
  private relay: Relay;
  private pendingMeta: Partial<RoomMeta> = {};
  private cursor = 0;
  private closed = false;
  private polling = false;
  private cancelPoll = () => {};
  private readonly onPageHide = () => this.close();

  constructor(
    private key: HostKey,
    private meta: RoomMeta,
    private readonly events: NetEvents,
  ) {
    this.relay = this.createRelay(key);
    window.addEventListener("pagehide", this.onPageHide);
    this.schedulePoll(POLL_NEGOTIATING);
  }

  /** Changes if the server lost the room (long network outage) and it had to be made again. */
  get code(): string {
    return this.key.code;
  }

  private get maxPeers(): number {
    return roomSize(this.meta.arena) - 1;
  }

  send(peerId: string, data: Payload, reliable: boolean): void {
    const peer = this.peers.get(peerId);
    if (peer?.joined) peer.link?.send(data, reliable);
  }

  broadcast(data: Payload, reliable: boolean, except?: string): void {
    for (const [peerId, peer] of this.peers) {
      if (peer.joined && peerId !== except) peer.link?.send(data, reliable);
    }
  }

  setMeta(meta: Partial<RoomMeta>): void {
    const next = cleanMeta({ ...this.meta, ...meta });
    if (next.name !== this.meta.name) this.pendingMeta.name = next.name;
    if (next.isPublic !== this.meta.isPublic) this.pendingMeta.isPublic = next.isPublic;
    if (next.players !== this.meta.players) this.pendingMeta.players = next.players;
    if (next.stage !== this.meta.stage) this.pendingMeta.stage = next.stage;
    if (next.inRun !== this.meta.inRun) this.pendingMeta.inRun = next.inRun;
    if (next.arena !== this.meta.arena) this.pendingMeta.arena = next.arena;
    this.meta = next;
  }

  kick(peerId: string): void {
    this.peers.get(peerId)?.link?.close("kicked");
    this.remove(peerId);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.cancelPoll();
    window.removeEventListener("pagehide", this.onPageHide);
    for (const peer of this.peers.values()) {
      peer.cancelLimit();
      peer.outbox.stop();
      peer.link?.close("closed");
    }
    this.peers.clear();
    this.relay.close();
    void api.close(this.key).catch(() => undefined);
  }

  private createRelay(key: HostKey): Relay {
    return new Relay({ api: key.api, code: key.code, token: key.hostToken }, {
      onFrame: (from, raw) => this.peers.get(from)?.link?.fromRelay(raw),
      // The next poll revives the room, or makes a new one if the server has forgotten it.
      onGone: () => this.schedulePoll(0),
    });
  }

  private schedulePoll(ms: number): void {
    this.cancelPoll();
    this.cancelPoll = after(ms, () => void this.poll());
  }

  private pollDelay(): number {
    if ([...this.peers.values()].some((peer) => !peer.joined)) return POLL_NEGOTIATING;
    return this.peers.size >= this.maxPeers ? POLL_FULL : POLL_ACCEPTING;
  }

  private async poll(): Promise<void> {
    if (this.closed || this.polling) return;
    this.polling = true;
    const meta = this.pendingMeta;
    const drop = [...this.drops].slice(0, 16);
    this.pendingMeta = {};
    let delay: number | null = null;
    try {
      const messages = await api.pollHost(this.key, this.cursor, meta, drop);
      this.relay.resume();
      for (const peerId of drop) this.drops.delete(peerId);
      for (const message of messages) this.receive(message);
    } catch (error) {
      this.pendingMeta = { ...meta, ...this.pendingMeta };
      if (error instanceof ApiError && error.failure === "gone") delay = await this.recreate();
    }
    this.polling = false;
    if (!this.closed) this.schedulePoll(delay ?? (this.drops.size > 0 ? POLL_NEGOTIATING : this.pollDelay()));
  }

  /** Connected players do not need the server, so the session goes on under a new code. */
  private async recreate(): Promise<number> {
    if (this.closed) return 0;
    try {
      const key = await api.create(this.key.api, this.meta);
      if (this.closed) {
        void api.close(key).catch(() => undefined);
        return 0;
      }
      this.key = key;
      this.relay.close();
      this.relay = this.createRelay(key);
      this.cursor = 0;
      this.pendingMeta = {};
      this.drops.clear();
      return POLL_NEGOTIATING;
    } catch {
      return RECREATE_DELAY;
    }
  }

  private receive(message: SignalMessage): void {
    if (this.closed) return;
    this.cursor = Math.max(this.cursor, message.id);
    for (const item of parseSignals(message.body)) this.handle(message.from, item);
  }

  private handle(peerId: string, item: SignalItem): void {
    const peer = this.peers.get(peerId);
    switch (item.t) {
      case "join":
        if (!peer) this.admit(peerId);
        return;
      case "offer":
        if (!peer || peer.link) return;
        if (item.v !== NET_VERSION) {
          this.refuse(peerId, peer.outbox, { t: "version", v: NET_VERSION });
          return;
        }
        peer.link = this.createLink(peerId, peer);
        peer.link.signal(item);
        return;
      case "ice":
      case "relay":
        peer?.link?.signal(item);
        return;
      case "bye":
        peer?.link?.close("closed");
        this.remove(peerId);
        return;
      case "answer":
      case "full":
      case "version":
        return;
      default: {
        const unhandled: never = item;
        return unhandled;
      }
    }
  }

  private admit(peerId: string): void {
    // Bound to the key of this moment: a recreated room has a different mailbox.
    const key = this.key;
    const outbox = new SignalOutbox((body) => api.sendToPeer(key, peerId, body));
    if (this.peers.size >= this.maxPeers) {
      this.refuse(peerId, outbox, { t: "full" });
      return;
    }
    this.peers.set(peerId, {
      link: null,
      outbox,
      joined: false,
      cancelLimit: after(NEGOTIATION_LIMIT, () => {
        this.peers.get(peerId)?.link?.close("closed");
        this.remove(peerId);
      }),
    });
  }

  private refuse(peerId: string, outbox: SignalOutbox, why: SignalItem): void {
    outbox.push(why);
    after(REFUSAL_LINGER, () => {
      if (this.peers.has(peerId)) this.remove(peerId);
      else this.drops.add(peerId);
    });
  }

  private createLink(peerId: string, peer: Peer): PeerLink {
    const events = {
      onSignal: (item: SignalItem) => peer.outbox.push(item),
      onOpen: () => {
        peer.joined = true;
        peer.cancelLimit();
        this.events.onPeerJoin?.(peerId);
      },
      onMessage: (data: Payload) => this.events.onMessage(peerId, data),
      onState: () => {},
      onLost: () => this.remove(peerId),
    } satisfies LinkEvents;
    return new PeerLink(events, this.relay.port(peerId), "host");
  }

  private remove(peerId: string): void {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    this.peers.delete(peerId);
    peer.cancelLimit();
    peer.outbox.stop();
    this.drops.add(peerId);
    // Frees the seat on the server now rather than at the next slow poll.
    if (!this.polling && !this.closed) this.schedulePoll(0);
    if (peer.joined) this.events.onPeerLeave?.(peerId);
  }
}

export const hostRoom: HostRoom = async (meta, events) => {
  if (typeof RTCPeerConnection === "undefined") throw new Error("Браузер не поддерживает WebRTC.");
  const clean = cleanMeta(meta);
  const place = await openHost();
  try {
    return new Host(await api.create(place.api, clean), clean, events);
  } catch (error) {
    place.abandon();
    throw error;
  }
};
