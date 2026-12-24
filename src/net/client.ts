import type { ClientNet, JoinRoom, NetEvents, Payload } from "./types";
import { PeerLink, type LossReason } from "./link";
import { api, ApiError, packSignals, parseSignals, SignalOutbox, type PeerKey, type SignalItem } from "./signaling";
import { after } from "./timers";

const POLL_INTERVAL = 400;
const ANSWER_LIMIT = 12_000;
const CONNECT_LIMIT = 18_000;
/** Connection time left even when the answer came at the last moment. */
const MIN_CONNECT_TIME = 8000;
const CODE_FORMAT = /^[A-Z2-9]{5}$/;

const NOT_FOUND = "Комната не найдена. Проверьте код.";
const FULL = "Комната заполнена.";
const NO_ANSWER = "Хост не отвечает. Попробуйте ещё раз.";
const NO_ROUTE = "Не удалось установить прямое соединение: мешает NAT или файрвол.";
const ROOM_CLOSED = "Хост закрыл комнату.";

function closedReason(reason: LossReason): string {
  switch (reason) {
    case "closed":
    case "left":
      return ROOM_CLOSED;
    case "kicked":
      return "Хост исключил вас из игры.";
    case "lost":
      return "Соединение с хостом потеряно.";
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

class Client implements ClientNet {
  private readonly link: PeerLink;
  private readonly outbox: SignalOutbox;
  private readonly startedAt = performance.now();
  private cursor = 0;
  private phase: "connecting" | "open" | "ended" = "connecting";
  private answered = false;
  private cancelPoll = () => {};
  private cancelLimit: () => void;
  /** Holds messages until the caller has received this object from `joinRoom`. */
  private inbox: Payload[] | null = [];
  private readonly onPageHide = () => this.close();

  constructor(
    private readonly key: PeerKey,
    private readonly events: NetEvents,
    private readonly settle: (error: Error | null) => void,
  ) {
    this.outbox = new SignalOutbox((body) => api.sendToHost(key, body));
    this.link = new PeerLink({
      onSignal: (item) => this.outbox.push(item),
      onOpen: () => this.opened(),
      onMessage: (data) => {
        if (this.inbox) this.inbox.push(data);
        else this.events.onMessage("host", data);
      },
      onLost: (reason) => this.lost(reason),
    });
    this.cancelLimit = after(ANSWER_LIMIT, () => this.fail(NO_ANSWER));
    window.addEventListener("pagehide", this.onPageHide);
    this.link.offer();
    this.schedulePoll();
  }

  get id(): string {
    return this.key.peerId;
  }

  get rtt(): number {
    return this.link.rtt;
  }

  send(data: Payload, reliable: boolean): void {
    this.link.send(data, reliable);
  }

  close(): void {
    if (this.phase === "ended") return;
    if (this.phase === "connecting") {
      this.fail(ROOM_CLOSED);
      return;
    }
    this.end();
    this.link.close("left");
  }

  private end(): void {
    this.phase = "ended";
    this.cancelPoll();
    this.cancelLimit();
    this.outbox.stop();
    window.removeEventListener("pagehide", this.onPageHide);
  }

  private fail(message: string): void {
    if (this.phase !== "connecting") return;
    this.end();
    this.link.close("left");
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
    this.outbox.stop();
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
        this.link.acceptAnswer(item.sdp);
        this.cancelLimit();
        this.cancelLimit = after(
          Math.max(CONNECT_LIMIT - (performance.now() - this.startedAt), MIN_CONNECT_TIME),
          () => this.fail(NO_ROUTE),
        );
        return;
      case "ice":
        this.link.addCandidate(item.c);
        return;
      case "full":
        this.fail(FULL);
        return;
      case "bye":
        this.fail(ROOM_CLOSED);
        return;
      case "join":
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
  const code = rawCode.trim().toUpperCase();
  if (!CODE_FORMAT.test(code)) throw new Error(NOT_FOUND);
  const key = await api.join(code);
  return new Promise<ClientNet>((resolve, reject) => {
    const client: Client = new Client(key, events, (error) => (error ? reject(error) : resolve(client)));
  });
};
