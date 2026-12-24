import { beforeEach, describe, expect, it } from "vitest";
import { sql } from "../src/lib/db";
import {
  checkRate,
  closeRoom,
  CREATE_PER_MINUTE,
  createRoom,
  JOIN_PER_MINUTE,
  joinRoom,
  listPublicRooms,
  MAX_BODY_BYTES,
  MAX_LIVE_ROOMS,
  MAX_QUEUED_PER_ROUTE,
  parseBody,
  parseCode,
  parseMeta,
  pollAsHost,
  pollAsPeer,
  purgeExpired,
  sendFromHost,
  sendFromPeer,
} from "../src/lib/rooms";
import type { RoomMeta } from "../src/net/types";

process.env.PGLITE_DIR = "memory://";

const META: RoomMeta = { name: "Тест", isPublic: true, players: 1, stage: 2, inRun: false };
const WRONG = "0".repeat(32);

const hostPoll = (code: string, token: string, extra: Partial<Parameters<typeof pollAsHost>[0]> = {}) =>
  pollAsHost({ code, token, cursor: 0, meta: {}, drop: [], ...extra });

const age = (code: string, seconds: number) =>
  sql("update rooms set heartbeat_at = now() - make_interval(secs => $2) where code = $1", [code, seconds]);

const count = async (table: "rooms" | "room_peers" | "room_signals") =>
  (await sql<{ n: number }>(`select count(*)::int as n from ${table}`))[0]?.n;

beforeEach(async () => {
  await sql("delete from rooms");
  await sql("delete from rate_hits");
});

describe("rooms", () => {
  it("creates a room with an unambiguous code and stores only hashes", async () => {
    const { code, hostToken } = await createRoom(META);
    const { peerToken } = await joinRoom(code);
    expect(code).toMatch(/^[A-HJKMNP-Z2-9]{5}$/);
    expect(hostToken).toMatch(/^[0-9a-f]{32}$/);
    const stored = JSON.stringify([await sql("select * from rooms"), await sql("select * from room_peers")]);
    expect(stored).not.toContain(hostToken);
    expect(stored).not.toContain(peerToken);
  });

  it("requires the matching token for every operation", async () => {
    const { code, hostToken } = await createRoom(META);
    const { peerId, peerToken } = await joinRoom(code);
    const refused = { code: "room_not_found" };
    await expect(hostPoll(code, WRONG)).rejects.toMatchObject(refused);
    await expect(hostPoll(code, peerToken)).rejects.toMatchObject(refused);
    await expect(pollAsPeer({ code, peerId, token: WRONG, cursor: 0 })).rejects.toMatchObject(refused);
    await expect(pollAsPeer({ code, peerId, token: hostToken, cursor: 0 })).rejects.toMatchObject(refused);
    await expect(sendFromPeer(code, peerId, WRONG, "x")).rejects.toMatchObject(refused);
    await expect(sendFromHost(code, peerToken, peerId, "x")).rejects.toMatchObject(refused);
    await expect(closeRoom(code, peerToken)).rejects.toMatchObject(refused);
    expect(await count("rooms")).toBe(1);
  });

  it("a refused host poll changes nothing", async () => {
    const { code, hostToken } = await createRoom(META);
    const { peerId, peerToken } = await joinRoom(code);
    await sendFromPeer(code, peerId, peerToken, "x");
    await expect(
      hostPoll(code, WRONG, { cursor: 1e9, meta: { name: "Взлом" }, drop: [peerId] }),
    ).rejects.toThrow();
    expect((await listPublicRooms())[0]?.name).toBe("Тест");
    expect(await count("room_peers")).toBe(1);
    expect((await hostPoll(code, hostToken)).map((m) => m.body)).toContain("x");
  });

  it("delivers messages only to their recipient and deletes them once acknowledged", async () => {
    const { code, hostToken } = await createRoom(META);
    const a = await joinRoom(code);
    const b = await joinRoom(code);
    await sendFromHost(code, hostToken, a.peerId, "for a");
    await sendFromPeer(code, b.peerId, b.peerToken, "from b");

    const inboxA = await pollAsPeer({ code, peerId: a.peerId, token: a.peerToken, cursor: 0 });
    expect(inboxA).toMatchObject([{ from: "host", body: "for a" }]);
    expect(await pollAsPeer({ code, peerId: b.peerId, token: b.peerToken, cursor: 0 })).toEqual([]);
    // b cannot remove a's message with a high cursor.
    await pollAsPeer({ code, peerId: b.peerId, token: b.peerToken, cursor: 1e9 });
    expect(await pollAsPeer({ code, peerId: a.peerId, token: a.peerToken, cursor: 0 })).toHaveLength(1);

    const inbox = await hostPoll(code, hostToken);
    expect(inbox.map((m) => [m.from, m.body])).toEqual([
      [a.peerId, '[{"t":"join"}]'],
      [b.peerId, '[{"t":"join"}]'],
      [b.peerId, "from b"],
    ]);
    expect(await hostPoll(code, hostToken, { cursor: inbox.at(-1)?.id })).toEqual([]);
    await pollAsPeer({ code, peerId: a.peerId, token: a.peerToken, cursor: inboxA[0]?.id ?? 0 });
    expect(await count("room_signals")).toBe(0);
  });

  it("keeps rooms apart", async () => {
    const one = await createRoom(META);
    const two = await createRoom(META);
    const peer = await joinRoom(one.code);
    await expect(sendFromHost(two.code, two.hostToken, peer.peerId, "x")).rejects.toMatchObject({
      code: "peer_not_found",
    });
    await expect(sendFromPeer(two.code, peer.peerId, peer.peerToken, "x")).rejects.toThrow();
    await expect(hostPoll(one.code, two.hostToken)).rejects.toThrow();
    await hostPoll(two.code, two.hostToken, { drop: [peer.peerId] });
    expect(await hostPoll(one.code, one.hostToken)).toHaveLength(1);
    expect(await count("room_peers")).toBe(1);
  });

  it("seats three peers, also when they join at once, and frees dropped seats", async () => {
    const { code, hostToken } = await createRoom(META);
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => joinRoom(code)));
    const seated = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    expect(seated).toHaveLength(3);
    await expect(joinRoom(code)).rejects.toMatchObject({ code: "room_full" });
    await hostPoll(code, hostToken, { drop: [seated[0]?.peerId ?? ""] });
    await expect(joinRoom(code)).resolves.toBeTruthy();
  });

  it("limits queued messages", async () => {
    const { code, hostToken } = await createRoom(META);
    const a = await joinRoom(code);
    const b = await joinRoom(code);
    // The join note already occupies one place in the route.
    for (let i = 1; i < MAX_QUEUED_PER_ROUTE; i++) await sendFromPeer(code, a.peerId, a.peerToken, "x");
    await expect(sendFromPeer(code, a.peerId, a.peerToken, "x")).rejects.toMatchObject({ code: "queue_full" });
    await expect(sendFromPeer(code, b.peerId, b.peerToken, "x")).resolves.toBeUndefined();
    const large = "x".repeat(MAX_BODY_BYTES);
    await expect(
      (async () => {
        for (let i = 0; i < 20; i++) await sendFromHost(code, hostToken, b.peerId, large);
      })(),
    ).rejects.toMatchObject({ code: "queue_full" });
  });

  it("hides rooms after 20 s, forgets them after 10 min and messages after 60 s", async () => {
    const { code, hostToken } = await createRoom(META);
    const peer = await joinRoom(code);
    await age(code, 19);
    expect(await listPublicRooms()).toHaveLength(1);
    await hostPoll(code, hostToken);
    await sql("update room_signals set created_at = now() - interval '61 seconds'");
    expect(await hostPoll(code, hostToken)).toEqual([]);
    expect(await count("room_signals")).toBe(0);

    await age(code, 21);
    expect(await listPublicRooms()).toEqual([]);
    await expect(joinRoom(code)).rejects.toMatchObject({ code: "room_not_found" });
    await expect(sendFromPeer(code, peer.peerId, peer.peerToken, "x")).rejects.toThrow();
    await age(code, 601);
    await expect(hostPoll(code, hostToken)).rejects.toMatchObject({ code: "room_not_found" });
    await purgeExpired();
    expect([await count("rooms"), await count("room_peers"), await count("room_signals")]).toEqual([0, 0, 0]);
  });

  it("gives a host that was offline its room back with the same players", async () => {
    const { code, hostToken } = await createRoom(META);
    const peer = await joinRoom(code);
    await age(code, 90);
    await purgeExpired();
    await hostPoll(code, hostToken);
    expect(await listPublicRooms()).toHaveLength(1);
    await expect(sendFromPeer(code, peer.peerId, peer.peerToken, "x")).resolves.toBeUndefined();
  });

  it("closing removes the room with everything in it", async () => {
    const { code, hostToken } = await createRoom(META);
    await joinRoom(code);
    await closeRoom(code, hostToken);
    expect([await count("rooms"), await count("room_peers"), await count("room_signals")]).toEqual([0, 0, 0]);
  });

  it("lists only public rooms with free seats and applies meta updates", async () => {
    const open = await createRoom(META);
    await createRoom({ ...META, isPublic: false });
    await createRoom({ ...META, players: 4 });
    const crowded = await createRoom(META);
    for (let i = 0; i < 3; i++) await joinRoom(crowded.code);
    await hostPoll(open.code, open.hostToken, { meta: { stage: 5, inRun: true, players: 2 } });
    expect(await listPublicRooms()).toEqual([
      { code: open.code, name: "Тест", players: 2, stage: 5, inRun: true, isPublic: true },
    ]);
  });

  it("caps live rooms", async () => {
    await sql(
      `insert into rooms (code, host_token_hash, name, is_public, players, stage, in_run)
       select 'A' || translate(lpad(i::text, 4, '0'), '01', 'XY'), 'h', 'n', false, 1, 0, false
       from generate_series(1, $1::int) i`,
      [MAX_LIVE_ROOMS],
    );
    await expect(createRoom(META)).rejects.toMatchObject({ code: "too_many_rooms" });
    await sql("update rooms set heartbeat_at = now() - interval '1 minute'");
    await expect(createRoom(META)).resolves.toBeTruthy();
  });

  it("limits creates and joins per address without storing the address", async () => {
    const address = "203.0.113.77";
    for (let i = 0; i < CREATE_PER_MINUTE; i++) await checkRate("create", address);
    await expect(checkRate("create", address)).rejects.toMatchObject({ code: "rate_limited" });
    await expect(checkRate("create", "203.0.113.78")).resolves.toBeUndefined();
    for (let i = 0; i < JOIN_PER_MINUTE; i++) await checkRate("join", address);
    await expect(checkRate("join", address)).rejects.toMatchObject({ code: "rate_limited" });
    expect(JSON.stringify(await sql("select * from rate_hits"))).not.toContain(address);
  });
});

describe("validation", () => {
  it("normalises codes and treats malformed ones as unknown", () => {
    expect(parseCode(" abcde ")).toBe("ABCDE");
    for (const bad of ["ABCD", "ABCDEF", "ABCD0", "AB'--"]) {
      expect(() => parseCode(bad)).toThrow("room_not_found");
    }
  });

  it("checks meta fields and strips invisible characters from names", () => {
    expect(parseMeta({ ...META, name: " a\u202Eb\u0000 " }).name).toBe("ab");
    const bad = [
      null,
      [],
      { ...META, name: "x".repeat(25) },
      { ...META, name: "  " },
      { ...META, name: 5 },
      { ...META, players: 5 },
      { ...META, players: 1.5 },
      { ...META, stage: -1 },
      { ...META, inRun: "yes" },
      { name: "x" },
    ];
    for (const meta of bad) expect(() => parseMeta(meta)).toThrow("bad_request");
  });

  it("measures message bodies in bytes", () => {
    expect(parseBody("x".repeat(MAX_BODY_BYTES))).toHaveLength(MAX_BODY_BYTES);
    expect(() => parseBody("я".repeat(MAX_BODY_BYTES / 2 + 1))).toThrow("too_large");
    expect(() => parseBody("a\0b")).toThrow("bad_request");
    expect(() => parseBody({})).toThrow("bad_request");
  });
});
