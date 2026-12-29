// Server-only: room registry and WebRTC signaling mailbox.
import { createHash, randomBytes, randomInt } from "node:crypto";
import { roomSize, type RoomInfo, type RoomMeta } from "../net/types";
import { sql } from "./db";

/** Seats of a co-op crew and of the largest battle. */
export const MAX_PLAYERS = 4;
export const MAX_ROOM = 10;
const SEATS = `(case when arena is null then ${MAX_PLAYERS} else left(arena, 1)::int + right(arena, 1)::int end)`;
export const MAX_LIVE_ROOMS = 500;
export const MAX_BODY_BYTES = 16 * 1024;
export const MAX_QUEUED_PER_ROOM = 96;
export const MAX_QUEUED_PER_ROUTE = 32;
export const MAX_QUEUED_BYTES_PER_ROOM = 256 * 1024;
export const CREATE_PER_MINUTE = 10;
export const JOIN_PER_MINUTE = 30;
/** Ceilings for all callers together: they hold even when a caller can forge its address. */
export const CREATE_PER_MINUTE_TOTAL = 120;
export const JOIN_PER_MINUTE_TOTAL = 900;

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 5;
const PEER_ID_LENGTH = 10;
export const HOST = "host";
export const ALIVE = "heartbeat_at > now() - interval '20 seconds'";
/** A host that was offline for longer than `ALIVE` gets its room back with the same seats and keys. */
const KEPT = "heartbeat_at > now() - interval '10 minutes'";
const FRESH = "created_at > now() - interval '60 seconds'";

export type RoomErrorCode =
  | "bad_request"
  | "forbidden"
  | "room_not_found"
  | "peer_not_found"
  | "room_full"
  | "too_large"
  | "unsupported_media_type"
  | "rate_limited"
  | "queue_full"
  | "too_many_rooms";

export class RoomError extends Error {
  constructor(readonly code: RoomErrorCode) {
    super(code);
    this.name = "RoomError";
  }
}

export interface Signal {
  id: number;
  from: string;
  body: string;
}

export interface HostPoll {
  code: string;
  token: string;
  cursor: number;
  meta: Partial<RoomMeta>;
  drop: string[];
}

export interface PeerPoll {
  code: string;
  peerId: string;
  token: string;
  cursor: number;
}

type Fields = Record<string, unknown>;

// --- validation -----------------------------------------------------------

function fail(): never {
  throw new RoomError("bad_request");
}

export function parseCode(value: unknown): string {
  if (typeof value !== "string" || value.length > 16) return fail();
  const code = value.trim().toUpperCase();
  // A malformed code cannot name a room, so callers see the same error as for an unknown one.
  if (code.length !== CODE_LENGTH || [...code].some((c) => !CODE_ALPHABET.includes(c))) {
    throw new RoomError("room_not_found");
  }
  return code;
}

export function parseToken(value: unknown): string {
  return typeof value === "string" && /^[0-9a-f]{32}$/.test(value) ? value : fail();
}

export function parsePeerId(value: unknown): string {
  return typeof value === "string" && /^[A-Z2-9]{10}$/.test(value) ? value : fail();
}

export function parseCursor(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : fail();
}

export function parseDrop(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 16) return fail();
  return value.map(parsePeerId);
}

export function parseBody(value: unknown): string {
  // Postgres text cannot hold NUL.
  if (typeof value !== "string" || value === "" || value.includes("\0")) return fail();
  if (Buffer.byteLength(value) > MAX_BODY_BYTES) throw new RoomError("too_large");
  return value;
}

function parseName(value: unknown): string {
  if (typeof value !== "string" || value.length > 200) return fail();
  // Control, bidi-override and other invisible characters could spoof the public list.
  const name = value.replace(/\p{C}/gu, "").trim();
  const length = [...name].length;
  return length >= 1 && length <= 24 ? name : fail();
}

function parseInteger(value: unknown, min: number, max: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
    ? value
    : fail();
}

function parseBoolean(value: unknown): boolean {
  return typeof value === "boolean" ? value : fail();
}

export function parseArena(value: unknown): string {
  return typeof value === "string" && /^[1-5]x[1-5]$/.test(value) ? value : fail();
}

export function parsePartialMeta(value: unknown): Partial<RoomMeta> {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) return fail();
  const fields = value as Fields;
  const meta: Partial<RoomMeta> = {};
  if (fields.name !== undefined) meta.name = parseName(fields.name);
  if (fields.isPublic !== undefined) meta.isPublic = parseBoolean(fields.isPublic);
  if (fields.players !== undefined) meta.players = parseInteger(fields.players, 1, MAX_ROOM);
  if (fields.stage !== undefined) meta.stage = parseInteger(fields.stage, 0, 9999);
  if (fields.inRun !== undefined) meta.inRun = parseBoolean(fields.inRun);
  if (fields.arena !== undefined) meta.arena = parseArena(fields.arena);
  return meta;
}

export function parseMeta(value: unknown): RoomMeta {
  const { name, isPublic, players, stage, inRun, arena } = parsePartialMeta(value);
  if (
    name === undefined ||
    isPublic === undefined ||
    players === undefined ||
    stage === undefined ||
    inRun === undefined ||
    players > roomSize(arena)
  ) {
    return fail();
  }
  return { name, isPublic, players, stage, inRun, ...(arena && { arena }) };
}

// --- helpers --------------------------------------------------------------

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function randomText(length: number): string {
  return Array.from({ length }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}

function newToken(): string {
  return randomBytes(16).toString("hex");
}

async function dailySalt(): Promise<string> {
  const read = () => sql<{ salt: string }>("select salt from rate_salts where day = current_date");
  const [existing] = await read();
  if (existing) return existing.salt;
  await sql("insert into rate_salts (day, salt) values (current_date, $1) on conflict do nothing", [
    newToken(),
  ]);
  const [created] = await read();
  if (!created) throw new Error("rate salt missing");
  return created.salt;
}

/** `client` is the network address; only its salted hash reaches the database. */
export async function checkRate(action: "create" | "join", client: string): Promise<void> {
  const [own, total] = action === "create" ? [CREATE_PER_MINUTE, CREATE_PER_MINUTE_TOTAL] : [JOIN_PER_MINUTE, JOIN_PER_MINUTE_TOTAL];
  const salt = await dailySalt();
  // A caller over its own limit is refused first, so it cannot use up the shared one.
  await countHit(sha256(`${salt}|${action}|${client}`), own);
  await countHit(sha256(`${salt}|${action}-total`), total);
}

async function countHit(bucket: string, limit: number): Promise<void> {
  const [row] = await sql<{ hits: number }>(
    `insert into rate_hits (bucket, window_start, hits)
     values ($1, date_trunc('minute', now()), 1)
     on conflict (bucket, window_start) do update set hits = rate_hits.hits + 1
     returning hits`,
    [bucket],
  );
  if (!row || row.hits > limit) throw new RoomError("rate_limited");
}

/**
 * Peers and messages of a dead room go by cascade; old messages of a live room are
 * removed by its host's polls.
 */
export async function purgeExpired(): Promise<void> {
  await sql(
    `with dead as (
       delete from rooms where code in (
         select code from rooms where not (${KEPT}) limit 200 for update skip locked)
     ), hits as (
       delete from rate_hits where (bucket, window_start) in (
         select bucket, window_start from rate_hits
         where window_start < now() - interval '10 minutes' limit 1000 for update skip locked)
     )
     delete from rate_salts where day < current_date - 1`,
  );
}

// --- operations -----------------------------------------------------------

export async function createRoom(meta: RoomMeta): Promise<{ code: string; hostToken: string }> {
  await purgeExpired();
  const hostToken = newToken();
  for (let attempt = 0; attempt < 6; attempt++) {
    const code = randomText(CODE_LENGTH);
    const [row] = await sql<{ live: number; created: number }>(
      `with live as (select count(*)::int as n from rooms where ${ALIVE}),
       ins as (
         insert into rooms (code, host_token_hash, name, is_public, players, stage, in_run, arena)
         select $1, $2, $3, $4::boolean, $5::smallint, $6::int, $7::boolean, $9::text from live where n < $8::int
         on conflict (code) do nothing
         returning code)
       select (select n from live) as live, (select count(*) from ins)::int as created`,
      [code, sha256(hostToken), meta.name, meta.isPublic, meta.players, meta.stage, meta.inRun, MAX_LIVE_ROOMS, meta.arena ?? null],
    );
    if (row?.created === 1) return { code, hostToken };
    if (row && row.live >= MAX_LIVE_ROOMS) break;
  }
  throw new RoomError("too_many_rooms");
}

/** Co-op crews, or battles of one format. */
export async function listPublicRooms(arena?: string): Promise<RoomInfo[]> {
  const rows = await sql<{
    code: string;
    name: string;
    players: number;
    stage: number;
    in_run: boolean;
    arena: string | null;
  }>(
    `select code, name, players, stage, in_run, arena from (
       select code, name, stage, in_run, created_at, arena, ${SEATS} as seats,
         greatest(players, 1 + (select count(*) from room_peers p where p.room_code = rooms.code))::int as players
       from rooms where is_public and ${ALIVE} and arena is not distinct from $1::text
     ) open where players < seats order by created_at desc limit 20`,
    [arena ?? null],
  );
  return rows.map(({ in_run, arena: sides, ...room }) => ({ ...room, inRun: in_run, isPublic: true, ...(sides && { arena: sides }) }));
}

export async function joinRoom(code: string): Promise<{ peerId: string; peerToken: string }> {
  const peerId = randomText(PEER_ID_LENGTH);
  const peerToken = newToken();
  // Two joins can pick the same free slot; the loser inserts nothing and picks again.
  for (let attempt = 0; attempt < MAX_ROOM; attempt++) {
    const [row] = await sql<{ found: number; free: number; joined: number }>(
      `with room as (select code, ${SEATS} as seats from rooms where code = $1 and ${ALIVE} for update),
       free as (
         select s.slot from room, generate_series(1, room.seats - 1) as s (slot)
         where not exists (select 1 from room_peers p where p.room_code = $1 and p.slot = s.slot)
         order by s.slot limit 1),
       ins as (
         insert into room_peers (room_code, peer_id, token_hash, slot)
         select room.code, $2, $3, free.slot::smallint from room, free
         on conflict do nothing
         returning room_code, peer_id),
       note as (
         insert into room_signals (room_code, sender, recipient, body)
         select room_code, peer_id, '${HOST}', '[{"t":"join"}]' from ins)
       select (select count(*) from room)::int as found,
         (select count(*) from free)::int as free,
         (select count(*) from ins)::int as joined`,
      [code, peerId, sha256(peerToken)],
    );
    if (!row || row.found === 0) throw new RoomError("room_not_found");
    if (row.joined === 1) return { peerId, peerToken };
    if (row.free === 0) break;
  }
  throw new RoomError("room_full");
}

/**
 * Locking the room row makes ids commit in order within a room, so a reader's cursor
 * never skips a message that was assigned a lower id but committed later.
 */
async function insertSignal(
  authorised: string,
  target: string,
  params: [code: string, tokenHash: string, sender: string, recipient: string, body: string],
): Promise<void> {
  const [row] = await sql<{ found: number; target: number; sent: number }>(
    `with room as (${authorised}),
     target as (${target}),
     queue as (
       select count(*) as n, coalesce(sum(octet_length(body)), 0) as bytes,
         count(*) filter (where sender = $3 and recipient = $4) as route
       from room_signals where room_code = $1 and ${FRESH}),
     ins as (
       insert into room_signals (room_code, sender, recipient, body)
       select room.code, $3, $4, $5 from room, target, queue
       where queue.n < $6::int and queue.route < $7::int
         and queue.bytes + octet_length($5) <= $8::int
       returning id)
     select (select count(*) from room)::int as found,
       (select count(*) from target)::int as target,
       (select count(*) from ins)::int as sent`,
    [...params, MAX_QUEUED_PER_ROOM, MAX_QUEUED_PER_ROUTE, MAX_QUEUED_BYTES_PER_ROOM],
  );
  if (!row || row.found === 0) throw new RoomError("room_not_found");
  if (row.target === 0) throw new RoomError("peer_not_found");
  if (row.sent === 0) throw new RoomError("queue_full");
}

export async function sendFromHost(code: string, token: string, to: string, body: string): Promise<void> {
  await insertSignal(
    `select code from rooms where code = $1 and host_token_hash = $2 and ${ALIVE} for update`,
    "select peer_id from room_peers where room_code = $1 and peer_id = $4",
    [code, sha256(token), HOST, to, body],
  );
}

export async function sendFromPeer(code: string, peerId: string, token: string, body: string): Promise<void> {
  await insertSignal(
    `select code from rooms where code = $1 and ${ALIVE} and exists (
       select 1 from room_peers p where p.room_code = $1 and p.peer_id = $3 and p.token_hash = $2
     ) for update`,
    "select 1 as ok",
    [code, sha256(token), peerId, HOST, body],
  );
}

type SignalRow = { id: string | null; sender: string; body: string };

/** The join to the authorising row yields one all-null row for an empty inbox and none for a refusal. */
function toSignals(rows: SignalRow[]): Signal[] {
  if (rows.length === 0) throw new RoomError("room_not_found");
  return rows.flatMap((r) => (r.id === null ? [] : [{ id: Number(r.id), from: r.sender, body: r.body }]));
}

/** Heartbeat, meta update, peer removal, acknowledgement and read in one statement. */
export async function pollAsHost({ code, token, cursor, meta, drop }: HostPoll): Promise<Signal[]> {
  const rows = await sql<SignalRow>(
    `with room as (
       update rooms set heartbeat_at = now(),
         name = coalesce($4::text, name), is_public = coalesce($5::boolean, is_public),
         players = coalesce($6::smallint, players), stage = coalesce($7::int, stage),
         in_run = coalesce($8::boolean, in_run), arena = case when arena is null then null else coalesce($10::text, arena) end
       where code = $1 and host_token_hash = $2 and ${KEPT}
       returning code),
     dropped as (
       delete from room_peers where room_code in (select code from room) and peer_id = any($9::text[])),
     acked as (
       delete from room_signals where room_code in (select code from room) and (
         (recipient = '${HOST}' and id <= $3::bigint)
         or sender = any($9::text[]) or recipient = any($9::text[]) or not (${FRESH})))
     select m.id::text as id, m.sender, m.body from room left join room_signals m
       on m.room_code = room.code and m.recipient = '${HOST}' and m.id > $3::bigint
       and m.${FRESH} and m.sender <> all($9::text[])
     order by m.id`,
    [
      code,
      sha256(token),
      cursor,
      meta.name ?? null,
      meta.isPublic ?? null,
      meta.players ?? null,
      meta.stage ?? null,
      meta.inRun ?? null,
      drop,
      meta.arena ?? null,
    ],
  );
  return toSignals(rows);
}

export async function pollAsPeer({ code, peerId, token, cursor }: PeerPoll): Promise<Signal[]> {
  const rows = await sql<SignalRow>(
    `with me as (
       select p.room_code, p.peer_id from room_peers p join rooms r on r.code = p.room_code
       where r.code = $1 and p.peer_id = $2 and p.token_hash = $3 and r.${ALIVE}),
     acked as (
       delete from room_signals s using me
       where s.room_code = me.room_code and s.recipient = me.peer_id and s.id <= $4::bigint)
     select m.id::text as id, m.sender, m.body from me left join room_signals m
       on m.room_code = me.room_code and m.recipient = me.peer_id and m.id > $4::bigint and m.${FRESH}
     order by m.id`,
    [code, peerId, sha256(token), cursor],
  );
  return toSignals(rows);
}

export async function closeRoom(code: string, token: string): Promise<void> {
  const rows = await sql("delete from rooms where code = $1 and host_token_hash = $2 returning code", [
    code,
    sha256(token),
  ]);
  if (rows.length === 0) throw new RoomError("room_not_found");
}
