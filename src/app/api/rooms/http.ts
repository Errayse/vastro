import { isIPv6 } from "node:net";
import { RoomError, type RoomErrorCode } from "../../../lib/rooms";

export interface CodeContext {
  params: Promise<{ code: string }>;
}

export const SMALL_BODY = 4 * 1024;
/** A 16 KB message can double when its quotes and line breaks are escaped. */
export const SIGNAL_BODY = 36 * 1024;
/** Three 64 KB batches would never come at once: the limit only has to pass one full batch and its escapes. */
export const RELAY_BODY = 160 * 1024;

const STATUS: Record<RoomErrorCode, number> = {
  bad_request: 400,
  forbidden: 403,
  room_not_found: 404,
  peer_not_found: 404,
  room_full: 409,
  too_large: 413,
  unsupported_media_type: 415,
  rate_limited: 429,
  queue_full: 429,
  too_many_rooms: 503,
};

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function reply(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: HEADERS });
}

/**
 * Streams each value as a line of JSON. The first one is awaited here, so an error before it
 * still becomes an ordinary error response.
 */
export async function respondLines(lines: AsyncGenerator<unknown>, onCancel: () => void): Promise<Response> {
  const encoder = new TextEncoder();
  let next: IteratorResult<unknown> | null = await lines.next();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const step = next ?? (await lines.next());
        next = null;
        if (step.done) controller.close();
        else controller.enqueue(encoder.encode(`${JSON.stringify(step.value)}\n`));
      } catch (error) {
        controller.error(error);
      }
    },
    cancel: onCancel,
  });
  return new Response(body, {
    headers: {
      ...HEADERS,
      "Cache-Control": "no-store, no-transform",
      "Content-Type": "application/x-ndjson; charset=utf-8",
      // Asks nginx-like proxies to pass each line on at once.
      "X-Accel-Buffering": "no",
    },
  });
}

export async function respond(action: () => Promise<unknown>): Promise<Response> {
  try {
    const result = await action();
    return result instanceof Response ? result : reply(result, 200);
  } catch (error) {
    if (error instanceof RoomError) return reply({ error: error.code }, STATUS[error.code]);
    // Database errors can quote row values, so only their type and SQLSTATE are logged.
    const name = error instanceof Error ? error.name : "unknown";
    const sqlState = (error as { code?: unknown } | null)?.code;
    console.error("rooms api failed:", name, typeof sqlState === "string" ? sqlState : "");
    return reply({ error: "internal" }, 500);
  }
}

/** Refuses cross-site callers and oversized bodies before anything is parsed. */
export async function readPost(request: Request, maxBytes: number): Promise<Record<string, unknown>> {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") throw new RoomError("forbidden");
  const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") throw new RoomError("unsupported_media_type");
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) throw new RoomError("too_large");

  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new RoomError("too_large");
    }
    chunks.push(value);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RoomError("bad_request");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new RoomError("bad_request");
  }
  return parsed as Record<string, unknown>;
}

/**
 * Network address for rate limiting. The last X-Forwarded-For entry is the one our own
 * proxy added; earlier ones are whatever the caller sent.
 */
export function clientAddress(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  const address = request.headers.get("x-real-ip")?.trim() || forwarded || "unknown";
  if (!isIPv6(address) || address.includes(".")) return address;
  // One IPv6 customer usually owns a whole /64.
  const [head = "", tail] = address.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail ? tail.split(":") : [];
  const gap = tail === undefined ? 0 : 8 - left.length - right.length;
  return [...left, ...Array<string>(gap).fill("0"), ...right].slice(0, 4).join(":");
}
