import { beforeEach, describe, expect, it } from "vitest";
import { sql } from "../../src/lib/db";
import * as relay from "../../src/lib/relay";
import * as site from "../../src/lib/rooms";
import * as crew from "./rooms.mjs";

process.env.PGLITE_DIR = "memory://";

const META = { name: "Тест", isPublic: true, players: 1, stage: 2, inRun: false };
const WRONG = "0".repeat(32);

/** The same calls for the site's rooms in SQL and for the room in memory. */
const versions = {
  "the site": async () => {
    await sql("delete from rooms");
    let code = "";
    let hostToken = "";
    return {
      create: async (meta) => ({ code, hostToken } = await site.createRoom(meta)),
      list: site.listPublicRooms,
      join: () => site.joinRoom(code),
      hostPoll: (extra = {}) => site.pollAsHost({ code, token: hostToken, cursor: 0, meta: {}, drop: [], ...extra }),
      peerPoll: (peer, cursor = 0) => site.pollAsPeer({ code, peerId: peer.peerId, token: peer.peerToken, cursor }),
      toPeer: (to, body, token = hostToken) => site.sendFromHost(code, token, to, body),
      toHost: (peer, body) => site.sendFromPeer(code, peer.peerId, peer.peerToken, body),
      close: (token = hostToken) => site.closeRoom(code, token),
      relayOut: (out, token = hostToken) => relay.relaySend(code, token, undefined, out),
      relayIn: (peer, body) => relay.relaySend(code, peer.peerToken, peer.peerId, [["host", body]]),
      read: (peer, cursor = 0, stream = false) =>
        relay.relayRead({ code, token: peer?.peerToken ?? hostToken, peerId: peer?.peerId, cursor }, stream, new AbortController().signal),
      age: (seconds) => sql("update rooms set heartbeat_at = now() - make_interval(secs => $1)", [seconds]),
      ageSignals: (seconds) => sql("update room_signals set created_at = created_at - make_interval(secs => $1)", [seconds]),
    };
  },
  "a player's PC": async () => {
    let time = 0;
    let hostToken = "";
    const room = new crew.CrewRoom({ now: () => performance.now() + time });
    const later = (seconds) => (time += seconds * 1000);
    return {
      create: async (meta) => ({ hostToken } = room.create({ ...meta })),
      list: async () => room.list(),
      join: async () => room.join(),
      hostPoll: async (extra = {}) => room.pollAsHost({ token: hostToken, cursor: 0, meta: {}, drop: [], ...extra }),
      peerPoll: async (peer, cursor = 0) => room.pollAsPeer({ peerId: peer.peerId, token: peer.peerToken, cursor }),
      toPeer: async (to, body, token = hostToken) => room.sendFromHost(token, to, body),
      toHost: async (peer, body) => room.sendFromPeer(peer.peerId, peer.peerToken, body),
      close: async (token = hostToken) => room.close(token),
      relayOut: async (out, token = hostToken) => room.relaySend(token, undefined, out),
      relayIn: async (peer, body) => room.relaySend(peer.peerToken, peer.peerId, [["host", body]]),
      read: (peer, cursor = 0, stream = false) =>
        room.relayRead({ token: peer?.peerToken ?? hostToken, peerId: peer?.peerId, cursor }, stream, new AbortController().signal),
      age: async (seconds) => later(seconds),
      ageSignals: async (seconds) => later(seconds),
    };
  },
};

const first = async (lines) => {
  const { value } = await lines.next();
  await lines.return();
  return value;
};
const bodies = (line) => line.m.map(([, from, body]) => [from, body]);

describe.each(Object.entries(versions))("rooms on %s", (_name, open) => {
  let r;
  beforeEach(async () => {
    r = await open();
  });

  it("require the matching token for every operation", async () => {
    await r.create(META);
    const peer = await r.join();
    const stranger = { ...peer, peerToken: WRONG };
    const refused = { code: "room_not_found" };
    await expect(r.hostPoll({ token: WRONG })).rejects.toMatchObject(refused);
    await expect(r.hostPoll({ token: peer.peerToken })).rejects.toMatchObject(refused);
    await expect(r.peerPoll(stranger)).rejects.toMatchObject(refused);
    await expect(r.toHost(stranger, "x")).rejects.toMatchObject(refused);
    await expect(r.toPeer(peer.peerId, "x", peer.peerToken)).rejects.toMatchObject(refused);
    await expect(r.relayOut([[peer.peerId, "x"]], WRONG)).rejects.toMatchObject(refused);
    await expect(r.relayIn(stranger, "x")).rejects.toMatchObject(refused);
    await expect(first(r.read(stranger))).rejects.toMatchObject(refused);
    await expect(r.close(peer.peerToken)).rejects.toMatchObject(refused);
    expect(await r.list()).toHaveLength(1);
  });

  it("give a battle as many places as its format has", async () => {
    await r.create({ ...META, arena: "5x3" });
    const peers = [];
    for (let i = 0; i < 7; i++) peers.push(await r.join());
    await expect(r.join()).rejects.toMatchObject({ code: "room_full" });
    await r.hostPoll({ drop: [peers[0].peerId] });
    await expect(r.join()).resolves.toBeTruthy();
    // The owner may make the battle bigger.
    await r.hostPoll({ meta: { arena: "5x5" } });
    await r.join();
    await r.join();
    await expect(r.join()).rejects.toMatchObject({ code: "room_full" });
  });

  it("a refused host poll changes nothing", async () => {
    await r.create(META);
    const peer = await r.join();
    await r.toHost(peer, "x");
    await expect(r.hostPoll({ token: WRONG, cursor: 1e9, meta: { name: "Взлом" }, drop: [peer.peerId] })).rejects.toThrow();
    expect((await r.list())[0]).toMatchObject({ name: "Тест", players: 2 });
    expect((await r.hostPoll()).map((m) => m.body)).toContain("x");
  });

  it("deliver messages only to their recipient until acknowledged", async () => {
    await r.create(META);
    const a = await r.join();
    const b = await r.join();
    await r.toPeer(a.peerId, "for a");
    await r.toHost(b, "from b");
    await r.peerPoll(b, 1e9);
    const inboxA = await r.peerPoll(a);
    expect(inboxA).toMatchObject([{ from: "host", body: "for a" }]);
    expect(await r.peerPoll(b)).toEqual([]);
    const inbox = await r.hostPoll();
    expect(inbox.map((m) => [m.from, m.body])).toEqual([
      [a.peerId, '[{"t":"join"}]'],
      [b.peerId, '[{"t":"join"}]'],
      [b.peerId, "from b"],
    ]);
    expect(await r.hostPoll({ cursor: inbox[1].id })).toHaveLength(1);
    await r.peerPoll(a, inboxA[0].id);
    expect(await r.peerPoll(a)).toEqual([]);
  });

  it("seat three peers and free dropped seats", async () => {
    await r.create(META);
    const [a] = [await r.join(), await r.join(), await r.join()];
    await expect(r.join()).rejects.toMatchObject({ code: "room_full" });
    await r.hostPoll({ drop: [a.peerId] });
    await expect(r.toPeer(a.peerId, "x")).rejects.toMatchObject({ code: "peer_not_found" });
    await expect(r.join()).resolves.toBeTruthy();
  });

  it("limit queued messages", async () => {
    await r.create(META);
    const a = await r.join();
    const b = await r.join();
    for (let i = 1; i < crew.MAX_QUEUED_PER_ROUTE; i++) await r.toHost(a, "x");
    await expect(r.toHost(a, "x")).rejects.toMatchObject({ code: "queue_full" });
    await expect(r.toHost(b, "x")).resolves.toBeUndefined();
    const flood = async () => {
      for (let i = 0; i < 20; i++) await r.toPeer(b.peerId, "x".repeat(crew.MAX_BODY_BYTES));
    };
    await expect(flood()).rejects.toMatchObject({ code: "queue_full" });
  });

  it("forget messages after 60 s, hide the room after 20 s and drop it after 10 min", async () => {
    await r.create(META);
    const peer = await r.join();
    await r.age(19);
    expect(await r.list()).toHaveLength(1);
    await r.hostPoll();
    await r.ageSignals(61);
    expect(await r.hostPoll()).toEqual([]);
    await r.age(21);
    expect(await r.list()).toEqual([]);
    await expect(r.join()).rejects.toMatchObject({ code: "room_not_found" });
    await expect(r.toHost(peer, "x")).rejects.toMatchObject({ code: "room_not_found" });
    await r.hostPoll();
    await expect(r.toHost(peer, "x")).resolves.toBeUndefined();
    await r.age(601);
    await expect(r.hostPoll()).rejects.toMatchObject({ code: "room_not_found" });
  });

  it("list only a public room with free seats and apply meta updates", async () => {
    await r.create({ ...META, isPublic: false });
    expect(await r.list()).toEqual([]);
    await r.hostPoll({ meta: { isPublic: true, stage: 5, inRun: true, players: 2 } });
    expect(await r.list()).toEqual([{ code: expect.any(String), name: "Тест", players: 2, stage: 5, inRun: true, isPublic: true }]);
    await r.hostPoll({ meta: { players: 4 } });
    expect(await r.list()).toEqual([]);
    await r.close();
    await expect(r.hostPoll()).rejects.toMatchObject({ code: "room_not_found" });
  });

  it("relay frames between the host and its peers in order", async () => {
    await r.create(META);
    const a = await r.join();
    const b = await r.join();
    await expect(r.relayOut([[a.peerId, "early"]])).rejects.toMatchObject({ code: "queue_full" });
    const waiting = first(r.read(a));
    await new Promise((resolve) => setTimeout(resolve, 60));
    await r.relayOut([[a.peerId, "one"], [b.peerId, "other"]]);
    const line = await waiting;
    expect(bodies(line)).toEqual([["host", "one"]]);
    await r.relayOut([[a.peerId, "two"]]);
    await r.relayOut([[a.peerId, "three"]]);
    expect(bodies(await first(r.read(a, line.m[0][0])))).toEqual([["host", "two"], ["host", "three"]]);
    await r.relayIn(b, "up");
    expect(bodies(await first(r.read()))).toEqual([[b.peerId, "up"]]);
    await expect(r.relayOut([["ZZZZZZZZZZ", "x"]])).rejects.toMatchObject({ code: "queue_full" });
  });

  it("tell a streaming reader when the player or the room is gone", async () => {
    await r.create(META);
    const a = await r.join();
    const b = await r.join();
    const lines = r.read(a, 0, true);
    expect((await lines.next()).value).toEqual({ hello: true });
    const dropped = lines.next();
    await r.hostPoll({ drop: [a.peerId] });
    expect((await dropped).value).toEqual({ gone: "peer" });
    const other = r.read(b, 0, true);
    await other.next();
    const closed = other.next();
    await r.close();
    expect((await closed).value).toEqual({ gone: "room" });
  });

  it("serve only the newest reader of a player", async () => {
    await r.create(META);
    const a = await r.join();
    const old = r.read(a, 0, true);
    await old.next();
    const ended = old.next();
    const latest = r.read(a, 0, true);
    await latest.next();
    expect(await ended).toEqual({ done: true, value: undefined });
    const next = latest.next();
    await r.toHost(a, "x");
    await r.relayOut([[a.peerId, "still here"]]);
    expect(bodies((await next).value)).toEqual([["host", "still here"]]);
  });
});

describe("validation is the same on the site and on a player's PC", () => {
  const long = "x".repeat(crew.MAX_BODY_BYTES);
  const cases = {
    parseToken: [WRONG, WRONG.slice(1), "G".repeat(32), 5, undefined],
    parsePeerId: ["ABCDEFGH23", "abcdefgh23", "ABCDEFGH2", null],
    parseCursor: [0, 7, -1, 1.5, "1", Number.MAX_SAFE_INTEGER + 1, undefined],
    parseDrop: [undefined, [], ["ABCDEFGH23"], ["x"], Array(17).fill("ABCDEFGH23"), {}],
    parseBody: ["x", "", "a\0b", long, `${long}x`, "я".repeat(9000), 5],
    parseMeta: [
      META, {}, null, [], { ...META, name: "" }, { ...META, name: " \u202e Имя\u0007 " }, { ...META, name: "я".repeat(25) },
      { ...META, name: "🚋".repeat(24) }, { ...META, players: 0 }, { ...META, players: 5 }, { ...META, stage: 1e4 }, { ...META, inRun: 1 }, { ...META, extra: 1 },
    ],
    parsePartialMeta: [undefined, {}, { stage: 3 }, { stage: "3" }, 5],
    parseOutgoing: [{ ABCDEFGH23: "x" }, {}, { short: "x" }, { ABCDEFGH23: "" }, { ABCDEFGH23: "x".repeat(crew.MAX_RELAY_BODY + 1) }, []],
  };
  const outcome = (parse, value) => {
    try {
      return { value: parse(value) };
    } catch (error) {
      return { error: error.code };
    }
  };
  it.each(Object.entries(cases))("%s", (name, values) => {
    for (const value of values) expect(outcome(crew[name], value)).toEqual(outcome({ ...site, ...relay }[name], value));
  });
});

describe("the room in memory", () => {
  it("hands frames to a waiting reader at once", async () => {
    const room = new crew.CrewRoom();
    const { hostToken } = room.create({ ...META });
    const { peerId, peerToken } = room.join();
    const lines = room.relayRead({ token: peerToken, peerId, cursor: 0 }, true, new AbortController().signal);
    await lines.next();
    let slowest = 0;
    for (let i = 0; i < 50; i++) {
      const next = lines.next();
      await new Promise((resolve) => setTimeout(resolve, 2));
      const sent = performance.now();
      room.relaySend(hostToken, undefined, [[peerId, `frame ${i}`]]);
      expect((await next).value.m[0][2]).toBe(`frame ${i}`);
      slowest = Math.max(slowest, performance.now() - sent);
    }
    await lines.return();
    expect(slowest).toBeLessThan(20);
  });

  it("limits what waits in the relay", () => {
    const room = new crew.CrewRoom();
    const { hostToken } = room.create({ ...META });
    const { peerId, peerToken } = room.join();
    void room.relayRead({ token: peerToken, peerId, cursor: 0 }, true, new AbortController().signal).next();
    const big = "x".repeat(crew.MAX_RELAY_BODY);
    expect(() => {
      for (let i = 0; i < 100; i++) room.relaySend(hostToken, undefined, [[peerId, big]]);
    }).toThrow("queue_full");
  });
});
