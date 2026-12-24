import type { ClientNet, JoinRoom, LinkState, NetEvents, Payload } from "./types";
import { findRoom } from "./crew";
import { PeerLink, type LinkEvents, type LossReason } from "./link";
import { Relay } from "./relay";
import { api, ApiError, NET_VERSION, packSignals, parseSignals, SignalOutbox, SITE_API, type PeerKey, type SignalItem } from "./signaling";
import { after } from "./timers";

const POLL_INTERVAL = 400;
const ANSWER_LIMIT = 12_000;
/** Most direct connections open within two seconds; after this the relay is tried as well. */
const RELAY_AFTER = 3000;
/** On a player's PC the relay is as near as the player and costs nothing. */
const CREW_RELAY_AFTER = 700;
/** Time for both ways once the host has answered. */
const CONNECT_LIMIT = 22_000;

const FULL = "Комната заполнена.";
const NO_ANSWER = "Хост не отвечает. Возможно, он закрыл игру или потерял связь.";
const NO_ROUTE = "Не удалось связаться с хостом ни напрямую, ни через сервер. Проверьте интернет и попробуйте ещё раз.";
const ROOM_CLOSED = "Хост закрыл комнату.";
const HOST_OLD = "У хоста старая версия игры. Попросите его обновить страницу или приложение.";
const SELF_OLD = "У вас старая версия игры. Обновите страницу или приложение.";

function closedReason(reason: LossReason): string {
  switch (reason) {
    case "closed":
    case "left":
      return ROOM_CLOSED;
    case "kicked":
      return "Хост исключил вас из игры.";
    case "lost":
      return "Связь с хостом пропала и не восстановилась.";
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

class Client implements ClientNet {
  private readonly peer: PeerLink;
  private readonly relay: Relay;
  private readonly outbox: SignalOutbox;
  private cursor = 0;
  private phase: "connecting" | "open" | "ended" = "connecting";
  private answered = false;
  private cancelPoll = () => {};
  private cancelLimit: () => void;
  private cancelRelay = () => {};
  /** Holds messages until the caller has received this object from `joinRoom`. */
  private inbox: Payload[] | null = [];
  private readonly onPageHide = () => this.close();

  constructor(
    private readonly key: PeerKey,
    private readonly events: NetEvents,
    private readonly settle: (error: Error | null) => void,
  ) {
    this.outbox = new SignalOutbox((body) => api.sendToHost(key, body));
    this.relay = new Relay({ api: key.api, code: key.code, token: key.peerToken, peerId: key.peerId }, {
      onFrame: (_from, raw) => this.peer.fromRelay(raw),
      onGone: (what) => this.gone(what),
    });
    const link = {
      onSignal: (item: SignalItem) => this.outbox.push(item),
      onOpen: () => this.opened(),
      onMessage: (data: Payload) => {
        if (this.inbox) this.inbox.push(data);
        else this.events.onMessage("host", data);
      },
      onState: (state: LinkState) => {
        if (this.phase === "open") this.events.onLink?.(state);
      },
      onLost: (reason: LossReason) => this.lost(reason),
    } satisfies LinkEvents;
    this.peer = new PeerLink(link, this.relay.port("host"), "client");
    this.cancelLimit = after(ANSWER_LIMIT, () => this.fail(NO_ANSWER));
    window.addEventListener("pagehide", this.onPageHide);
    this.peer.offer();
    this.schedulePoll();
  }

  get id(): string {
    return this.key.peerId;
  }

  get rtt(): number {
    return this.peer.rtt;
  }

  get link(): LinkState {
    return this.peer.state;
  }

  send(data: Payload, reliable: boolean): void {
    this.peer.send(data, reliable);
  }

  close(): void {
    if (this.phase === "ended") return;
    if (this.phase === "connecting") {
      this.fail(ROOM_CLOSED);
      return;
    }
    this.end();
    this.peer.close("left");
  }

  private end(): void {
    this.phase = "ended";
    this.cancelPoll();
    this.cancelLimit();
    this.cancelRelay();
    this.outbox.stop();
    window.removeEventListener("pagehide", this.onPageHide);
  }

  private fail(message: string): void {
    if (this.phase !== "connecting") return;
    this.end();
    this.peer.close("left");
    // Frees the seat; without it the host waits out its own limit.
    for (const body of packSignals([{ t: "bye" }])) {
      void api.sendToHost(this.key, body, true).catch(() => undefined);
    }
    this.settle(new Error(message));
  }

  private opened(): void {
    this.phase = "open";
    this.cancelPoll();
    this.cancelLimit();
    this.cancelRelay();
    this.settle(null);
    // A task, not a microtask, so the code awaiting `joinRoom` runs first.
    setTimeout(() => {
      const held = this.inbox ?? [];
      this.inbox = null;
      for (const data of held) if (this.phase === "open") this.events.onMessage("host", data);
    }, 0);
  }

  private lost(reason: LossReason): void {
    if (this.phase === "connecting") {
      this.fail(reason === "lost" ? NO_ROUTE : closedReason(reason));
    } else if (this.phase === "open") {
      this.end();
      this.events.onClosed(closedReason(reason));
    }
  }

  private gone(what: "room" | "peer"): void {
    // A working direct route does not need the room.
    if (this.phase === "open" && this.peer.state === "direct") return;
    if (this.phase === "connecting") this.fail(what === "room" ? ROOM_CLOSED : NO_ROUTE);
    else this.peer.lose(what === "room" ? "closed" : "lost");
  }

  private schedulePoll(): void {
    this.cancelPoll = after(POLL_INTERVAL, () => void this.poll());
  }

  private async poll(): Promise<void> {
    try {
      const messages = await api.pollPeer(this.key, this.cursor);
      for (const message of messages) {
        this.cursor = Math.max(this.cursor, message.id);
        for (const item of parseSignals(message.body)) this.handle(item);
      }
    } catch (error) {
      // Other failures are worth another try within the time limits.
      if (error instanceof ApiError && error.failure === "gone") this.fail(ROOM_CLOSED);
    }
    if (this.phase === "connecting") this.schedulePoll();
  }

  private handle(item: SignalItem): void {
    switch (item.t) {
      case "answer":
        if (this.answered || this.phase !== "connecting") return;
        this.answered = true;
        if (item.v !== NET_VERSION) {
          this.fail(item.v < NET_VERSION ? HOST_OLD : SELF_OLD);
          return;
        }
        this.peer.signal(item);
        this.cancelLimit();
        this.cancelLimit = after(CONNECT_LIMIT, () => this.fail(NO_ROUTE));
        this.cancelRelay = after(this.key.api === SITE_API ? RELAY_AFTER : CREW_RELAY_AFTER, () => this.peer.useRelay());
        return;
      case "ice":
        this.peer.signal(item);
        return;
      case "version":
        this.fail(item.v < NET_VERSION ? HOST_OLD : SELF_OLD);
        return;
      case "full":
        this.fail(FULL);
        return;
      case "bye":
        this.fail(ROOM_CLOSED);
        return;
      case "join":
      case "relay":
      case "offer":
        return;
      default: {
        const unhandled: never = item;
        return unhandled;
      }
    }
  }
}

export const joinRoom: JoinRoom = async (rawCode, events) => {
  if (typeof RTCPeerConnection === "undefined") throw new Error("Браузер не поддерживает WebRTC.");
  const room = await findRoom(rawCode);
  const key = await api.join(room.api, room.code);
  return new Promise<ClientNet>((resolve, reject) => {
    const client: Client = new Client(key, events, (error) => (error ? reject(error) : resolve(client)));
  });
};
