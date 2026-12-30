import type { RoomInfo, RoomMeta } from "./types";
import { after } from "./timers";

/** Items travel in JSON arrays, one array per stored message. */
export type SignalItem =
  | { t: "join" }
  | { t: "offer"; sdp: string; v: number }
  | { t: "answer"; sdp: string; v: number }
  | { t: "ice"; c: RTCIceCandidateInit }
  /** The sender found no direct route and now also listens to the relay. */
  | { t: "relay" }
  | { t: "full" }
  /** The host speaks another version, `v`. */
  | { t: "version"; v: number }
  | { t: "bye" };

/** Both sides must speak the same version: an unknown one is refused with a clear message. */
export const NET_VERSION = 14;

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
  /** `retryAfter` in seconds: the hosting, not the game, refused the request and asks for a pause. */
  constructor(readonly failure: ApiFailure, readonly retryAfter = 0) {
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

const refusal = (response: Response) =>
  new ApiError(FAILURE_BY_STATUS[response.status] ?? "other", Number(response.headers.get("retry-after")) || 0);

const REQUEST_TIMEOUT = 8000;
const BATCH_DELAY = 120;
const MAX_BATCH_BYTES = 12 * 1024;

/** Where the site's room API is; crews on players' PCs have the same one elsewhere, see crew.ts. */
export const SITE_API = "/api/rooms";

async function request<T>(url: string, body?: unknown, keepalive = false): Promise<T> {
  const abort = new AbortController();
  const cancel = after(REQUEST_TIMEOUT, () => abort.abort());
  try {
    const response = await fetch(url, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      keepalive,
      signal: abort.signal,
    });
    if (!response.ok) throw refusal(response);
    return (await response.json()) as T;
  } catch (error) {
    throw error instanceof ApiError ? error : new ApiError("network");
  } finally {
    cancel();
  }
}

export interface HostKey {
  /** Path of the room API that knows this room. */
  api: string;
  code: string;
  hostToken: string;
}

export interface PeerKey {
  api: string;
  code: string;
  peerId: string;
  peerToken: string;
}

export const api = {
  create: async (at: string, meta: RoomMeta): Promise<HostKey> => ({
    api: at,
    ...(await request<{ code: string; hostToken: string }>(at, { meta })),
  }),
  list: async (arena?: string) => (await request<{ rooms: RoomInfo[] }>(arena ? `${SITE_API}?arena=${arena}` : SITE_API)).rooms,
  join: async (at: string, code: string): Promise<PeerKey> => ({
    api: at,
    code,
    ...(await request<{ peerId: string; peerToken: string }>(`${at}/${code}/join`, {})),
  }),
  pollHost: async (key: HostKey, cursor: number, meta: Partial<RoomMeta>, drop: string[]) =>
    (
      await request<{ messages: SignalMessage[] }>(`${key.api}/${key.code}/poll`, {
        token: key.hostToken,
        cursor,
        meta,
        drop,
      })
    ).messages,
  pollPeer: async (key: PeerKey, cursor: number) =>
    (
      await request<{ messages: SignalMessage[] }>(`${key.api}/${key.code}/poll`, {
        token: key.peerToken,
        peerId: key.peerId,
        cursor,
      })
    ).messages,
  sendToPeer: (key: HostKey, to: string, body: string) =>
    request(`${key.api}/${key.code}/signal`, { token: key.hostToken, to, body }),
  /** `keepalive` lets the request outlive the page. */
  sendToHost: (key: PeerKey, body: string, keepalive = false) =>
    request(`${key.api}/${key.code}/signal`, { token: key.peerToken, peerId: key.peerId, body }, keepalive),
  close: (key: HostKey) => request(`${key.api}/${key.code}/close`, { token: key.hostToken }, true),
};

/** `peerId` is absent for the host. */
export interface RelayKey {
  api: string;
  code: string;
  token: string;
  peerId?: string;
}

const relayPath = (key: RelayKey, action: "send" | "read") => `${key.api}/${key.code}/relay/${action}`;

export const relayApi = {
  /** `batch` maps a recipient to a body; a peer's only recipient is the host. */
  send: (key: RelayKey, batch: Record<string, string>, keepalive: boolean) =>
    request(
      relayPath(key, "send"),
      key.peerId === undefined
        ? { token: key.token, out: batch }
        : { token: key.token, peerId: key.peerId, body: batch.host },
      keepalive,
    ),

  async *read(key: RelayKey, cursor: number, stream: boolean, signal: AbortSignal): AsyncGenerator<string> {
    const response = await fetch(relayPath(key, "read"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: key.token, peerId: key.peerId, cursor, stream }),
      cache: "no-store",
      signal,
    });
    if (!response.ok) throw refusal(response);
    const reader = response.body?.getReader();
    const decoder = new TextDecoder();
    let rest = "";
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (rest + decoder.decode(value, { stream: true })).split("\n");
      rest = lines.pop() ?? "";
      yield* lines;
    }
  },
};

function parseItem(value: unknown): SignalItem | null {
  if (typeof value !== "object" || value === null) return null;
  const item = value as Record<string, unknown>;
  switch (item.t) {
    case "join":
    case "relay":
    case "full":
    case "bye":
      return { t: item.t };
    case "version":
      return typeof item.v === "number" ? { t: "version", v: item.v } : null;
    case "offer":
    case "answer":
      return typeof item.sdp === "string"
        ? { t: item.t, sdp: item.sdp, v: typeof item.v === "number" ? item.v : 1 }
        : null;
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
