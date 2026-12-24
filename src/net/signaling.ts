import type { RoomInfo, RoomMeta } from "./types";
import { after } from "./timers";

/** Items travel in JSON arrays, one array per stored message. */
export type SignalItem =
  | { t: "join" }
  | { t: "offer"; sdp: string }
  | { t: "answer"; sdp: string }
  | { t: "ice"; c: RTCIceCandidateInit }
  | { t: "full" }
  | { t: "bye" };

export interface SignalMessage {
  id: number;
  from: string;
  body: string;
}

export type ApiFailure = "network" | "gone" | "full" | "rate" | "busy" | "other";

const MESSAGES: Record<ApiFailure, string> = {
  network: "Нет связи с сервером. Проверьте интернет.",
  gone: "Комната не найдена. Проверьте код.",
  full: "Комната заполнена.",
  rate: "Слишком много попыток. Подождите минуту.",
  busy: "Свободных мест на сервере нет. Попробуйте позже.",
  other: "Ошибка сервера. Попробуйте ещё раз.",
};

export class ApiError extends Error {
  constructor(readonly failure: ApiFailure) {
    super(MESSAGES[failure]);
    this.name = "ApiError";
  }
}

const FAILURE_BY_STATUS: Readonly<Record<number, ApiFailure>> = {
  404: "gone",
  409: "full",
  429: "rate",
  503: "busy",
};

const REQUEST_TIMEOUT = 8000;
const BATCH_DELAY = 120;
const MAX_BATCH_BYTES = 12 * 1024;

async function request<T>(path: string, body?: unknown, keepalive = false): Promise<T> {
  const abort = new AbortController();
  const cancel = after(REQUEST_TIMEOUT, () => abort.abort());
  try {
    const response = await fetch(`/api/rooms${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      keepalive,
      signal: abort.signal,
    });
    if (!response.ok) throw new ApiError(FAILURE_BY_STATUS[response.status] ?? "other");
    return (await response.json()) as T;
  } catch (error) {
    throw error instanceof ApiError ? error : new ApiError("network");
  } finally {
    cancel();
  }
}

export interface HostKey {
  code: string;
  hostToken: string;
}

export interface PeerKey {
  code: string;
  peerId: string;
  peerToken: string;
}

export const api = {
  create: (meta: RoomMeta) => request<HostKey>("", { meta }),
  list: async () => (await request<{ rooms: RoomInfo[] }>("")).rooms,
  join: async (code: string): Promise<PeerKey> => ({
    code,
    ...(await request<{ peerId: string; peerToken: string }>(`/${code}/join`, {})),
  }),
  pollHost: async (key: HostKey, cursor: number, meta: Partial<RoomMeta>, drop: string[]) =>
    (
      await request<{ messages: SignalMessage[] }>(`/${key.code}/poll`, {
        token: key.hostToken,
        cursor,
        meta,
        drop,
      })
    ).messages,
  pollPeer: async (key: PeerKey, cursor: number) =>
    (
      await request<{ messages: SignalMessage[] }>(`/${key.code}/poll`, {
        token: key.peerToken,
        peerId: key.peerId,
        cursor,
      })
    ).messages,
  sendToPeer: (key: HostKey, to: string, body: string) =>
    request(`/${key.code}/signal`, { token: key.hostToken, to, body }),
  /** `keepalive` lets the request outlive the page. */
  sendToHost: (key: PeerKey, body: string, keepalive = false) =>
    request(`/${key.code}/signal`, { token: key.peerToken, peerId: key.peerId, body }, keepalive),
  close: (key: HostKey) => request(`/${key.code}/close`, { token: key.hostToken }, true),
};

function parseItem(value: unknown): SignalItem | null {
  if (typeof value !== "object" || value === null) return null;
  const item = value as Record<string, unknown>;
  switch (item.t) {
    case "join":
    case "full":
    case "bye":
      return { t: item.t };
    case "offer":
    case "answer":
      return typeof item.sdp === "string" ? { t: item.t, sdp: item.sdp } : null;
    case "ice":
      return typeof item.c === "object" && item.c !== null
        ? { t: "ice", c: item.c as RTCIceCandidateInit }
        : null;
    default:
      return null;
  }
}

/** Written by another player's browser, so nothing about its shape is taken for granted. */
export function parseSignals(body: string): SignalItem[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.slice(0, 64).flatMap((value) => parseItem(value) ?? []);
}

/** Splits items into message bodies that stay under the server's size limit. */
export function packSignals(items: SignalItem[]): string[] {
  const bodies: string[] = [];
  let batch: string[] = [];
  let size = 0;
  for (const item of items) {
    const text = JSON.stringify(item);
    if (batch.length > 0 && size + text.length > MAX_BATCH_BYTES) {
      bodies.push(`[${batch.join(",")}]`);
      batch = [];
      size = 0;
    }
    batch.push(text);
    size += text.length + 1;
  }
  if (batch.length > 0) bodies.push(`[${batch.join(",")}]`);
  return bodies;
}

/** Collects items for a moment and sends them in order, one request at a time. */
export class SignalOutbox {
  private items: SignalItem[] = [];
  private busy = false;
  private stopped = false;
  private cancel = () => {};

  constructor(private readonly deliver: (body: string) => Promise<unknown>) {}

  push(item: SignalItem): void {
    this.items.push(item);
    if (!this.busy && !this.stopped) this.schedule();
  }

  stop(): void {
    this.stopped = true;
    this.cancel();
  }

  private schedule(): void {
    this.cancel();
    this.cancel = after(BATCH_DELAY, () => void this.flush());
  }

  private async flush(): Promise<void> {
    this.busy = true;
    for (const body of packSignals(this.items.splice(0))) await this.deliverWithRetry(body);
    this.busy = false;
    if (this.items.length > 0 && !this.stopped) this.schedule();
  }

  private async deliverWithRetry(body: string): Promise<void> {
    for (let attempt = 0; attempt < 4 && !this.stopped; attempt++) {
      try {
        await this.deliver(body);
        return;
      } catch (error) {
        // A missing room or peer will not come back; the connection timeout reports it.
        if (error instanceof ApiError && error.failure === "gone") return;
        await new Promise<void>((resolve) => after(400 * (attempt + 1), resolve));
      }
    }
  }
}
