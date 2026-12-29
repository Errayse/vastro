// Server-only: passes game traffic between a host and players it has no direct route to.
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { sql } from "./db";
import { ALIVE, HOST, MAX_ROOM, parsePeerId, RoomError, sha256 } from "./rooms";

export const MAX_RELAY_BODY = 64 * 1024;
/** Together these two cap the rate, because rows live for `KEEP_SECONDS`. */
export const MAX_RELAY_ROWS = 900;
export const MAX_RELAY_BYTES = 3 * 1024 * 1024;
export const MAX_RELAY_ROOMS = 30;
const KEEP_SECONDS = 8;
const RELAY_ON = "relay_at > now() - interval '45 seconds'";
const KEEP = `created_at > now() - interval '${KEEP_SECONDS} seconds'`;

export const STREAM_MS = 25_000;
/** Below the time limits of the browser client and the Windows app. */
export const HOLD_MS = 5000;
const CHECK_BUSY_MS = 25;
const CHECK_IDLE_MS = 200;
const IDLE_AFTER_MS = 3000;

export type RelayLine =
  | { hello: true }
  | { m: [id: number, from: string, body: string][] }
  | { gone: "room" | "peer" };

export interface Reader {
  code: string;
  token: string;
  /** Absent when the host reads. */
  peerId?: string;
  cursor: number;
}

function parseText(value: unknown): string {
  if (typeof value !== "string" || value === "" || value.includes("\0")) throw new RoomError("bad_request");
  if (Buffer.byteLength(value) > MAX_RELAY_BODY) throw new RoomError("too_large");
  return value;
}

/** `{ peerId: body }` from the host, at most one entry per seat. */
export function parseOutgoing(value: unknown): [to: string, body: string][] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new RoomError("bad_request");
  const entries = Object.entries(value);
  if (entries.length < 1 || entries.length >= MAX_ROOM) throw new RoomError("bad_request");
  return entries.map(([to, body]) => [parsePeerId(to), parseText(body)]);
}

export const parseRelayBody = parseText;

/** Locking the room row makes ids commit in order, so a reader's cursor never skips a row. */
export async function relaySend(
  code: string,
  token: string,
  peerId: string | undefined,
  out: [to: string, body: string][],
): Promise<void> {
  const allowed = peerId === undefined
    ? "host_token_hash = $2 and $3::text is null"
    : "exists (select 1 from room_peers p where p.room_code = $1 and p.peer_id = $3 and p.token_hash = $2)";
  const [row] = await sql<{ found: number; sent: number }>(
    `with room as (
       select code from rooms where code = $1 and ${ALIVE} and ${allowed} for update),
     old as (
       delete from relay_frames where room_code in (select code from room) and not (${KEEP})),
     queue as (
       select count(*) as n, coalesce(sum(octet_length(body)), 0) as bytes
       from relay_frames where room_code = $1 and ${KEEP}),
     ins as (
       insert into relay_frames (room_code, sender, recipient, body)
       select room.code, coalesce($3, '${HOST}'), o.recipient, o.body
       from (select code from rooms where code in (select code from room) and ${RELAY_ON}) room, queue, unnest($4::text[], $5::text[]) as o (recipient, body)
       where queue.n < $6::int and queue.bytes < $7::int
         and (o.recipient = '${HOST}' or exists (
           select 1 from room_peers p where p.room_code = $1 and p.peer_id = o.recipient))
       returning id)
     select (select count(*) from room)::int as found, (select count(*) from ins)::int as sent`,
    [code, sha256(token), peerId ?? null, out.map((o) => o[0]), out.map((o) => o[1]), MAX_RELAY_ROWS, MAX_RELAY_BYTES],
  );
  if (!row || row.found === 0) throw new RoomError("room_not_found");
  if (row.sent === 0) throw new RoomError("queue_full");
}

/** Takes over from the caller's previous reader, which then ends on its next check. */
async function startReader({ code, token, peerId }: Reader): Promise<string> {
  const reader = randomBytes(8).toString("hex");
  const [busy] = await sql<{ n: number }>(
    `select count(*)::int as n from rooms where ${RELAY_ON} and ${ALIVE} and code <> $1`,
    [code],
  );
  if ((busy?.n ?? 0) >= MAX_RELAY_ROOMS) throw new RoomError("too_many_rooms");
  const rows = peerId === undefined
    ? await sql(
        `update rooms set relay_at = now(), relay_reader = $3
         where code = $1 and host_token_hash = $2 and ${ALIVE} returning code`,
        [code, sha256(token), reader],
      )
    : await sql(
        `with me as (
           update room_peers set relay_reader = $3
           where room_code = $1 and token_hash = $2 and peer_id = $4 returning room_code)
         update rooms set relay_at = now() where code in (select room_code from me) and ${ALIVE} returning code`,
        [code, sha256(token), reader, peerId],
      );
  if (rows.length === 0) throw new RoomError("room_not_found");
  return reader;
}

type Row = { id: string | null; sender: string; body: string };

async function readFrames({ code, peerId, cursor }: Reader, reader: string): Promise<Row[]> {
  return peerId === undefined
    ? sql<Row>(
        `select f.id::text as id, f.sender, f.body from rooms r
         left join relay_frames f on f.room_code = r.code and f.recipient = '${HOST}' and f.id > $3::bigint
         where r.code = $1 and r.relay_reader = $2 order by f.id limit 200`,
        [code, reader, cursor],
      )
    : sql<Row>(
        `select f.id::text as id, f.sender, f.body from room_peers p
         left join relay_frames f on f.room_code = p.room_code and f.recipient = p.peer_id and f.id > $3::bigint
         where p.room_code = $1 and p.relay_reader = $2 and p.peer_id = $4 order by f.id limit 200`,
        [code, reader, cursor, peerId],
      );
}

/** null when a newer reader took over: then the caller is served elsewhere and needs no word. */
async function whyGone({ code, peerId }: Reader): Promise<RelayLine | null> {
  const [room] = await sql(`select 1 from rooms where code = $1 and ${ALIVE}`, [code]);
  if (!room) return { gone: "room" };
  if (peerId === undefined) return null;
  const [peer] = await sql("select 1 from room_peers where room_code = $1 and peer_id = $2", [code, peerId]);
  return peer ? null : { gone: "peer" };
}

/**
 * Yields batches until `ms` pass. Without `stream` it ends after the first batch, for callers
 * behind a proxy that delivers a response only once it is complete.
 */
export async function* relayRead(who: Reader, stream: boolean, signal: AbortSignal): AsyncGenerator<RelayLine> {
  const reader = await startReader(who);
  const at = { ...who };
  const end = Date.now() + (stream ? STREAM_MS : HOLD_MS);
  let lastData = Date.now();
  if (stream) yield { hello: true };
  while (!signal.aborted) {
    const rows = await readFrames(at, reader);
    if (rows.length === 0) {
      const gone = await whyGone(who);
      if (gone) yield gone;
      return;
    }
    const m = rows.flatMap((r): [number, string, string][] => (r.id === null ? [] : [[Number(r.id), r.sender, r.body]]));
    const last = m.at(-1);
    if (last) {
      at.cursor = last[0];
      lastData = Date.now();
      yield { m };
      if (!stream) return;
    }
    if (Date.now() >= end) return;
    await delay(Date.now() - lastData > IDLE_AFTER_MS ? CHECK_IDLE_MS : CHECK_BUSY_MS);
  }
}
