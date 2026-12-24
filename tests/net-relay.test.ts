import { beforeEach, describe, expect, it } from "vitest";
import { POST as read } from "../src/app/api/rooms/[code]/relay/read/route";
import { POST as send } from "../src/app/api/rooms/[code]/relay/send/route";
import { sql } from "../src/lib/db";
import { MAX_RELAY_BODY, MAX_RELAY_ROOMS, relayRead, relaySend, type Reader, type RelayLine } from "../src/lib/relay";
import { createRoom, joinRoom, pollAsHost } from "../src/lib/rooms";
import { packFrames, unpackFrames } from "../src/net/relay";

process.env.PGLITE_DIR = "memory://";

const META = { name: "Тест", isPublic: false, players: 1, stage: 0, inRun: false };
const never = new AbortController().signal;

async function room() {
  const { code, hostToken } = await createRoom(META);
  const a = await joinRoom(code);
  const b = await joinRoom(code);
  return { code, hostToken, a, b };
}

/** Reads until the first line that carries messages or an ending. */
async function next(who: Reader, stream = false): Promise<RelayLine | undefined> {
  for await (const line of relayRead(who, stream, never)) if (!("hello" in line)) return line;
  return undefined;
}

const post = (body: unknown) =>
  new Request("http://localhost/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

beforeEach(async () => {
  await sql("delete from rooms");
});

describe("relay", () => {
  it("carries batches both ways in order and only to their recipient", async () => {
    const { code, hostToken, a, b } = await room();
    const host = { code, token: hostToken, cursor: 0 };
    const waiting = next(host);
    // The reader opens the relay; before that nothing is stored.
    await new Promise((r) => setTimeout(r, 60));
    await relaySend(code, a.peerToken, a.peerId, [["host", "one"]]);
    const first = await waiting;
    expect(first).toEqual({ m: [[expect.any(Number), a.peerId, "one"]] });
    await relaySend(code, hostToken, undefined, [[a.peerId, "for a"], [b.peerId, "for b"]]);
    await relaySend(code, hostToken, undefined, [[a.peerId, "more"]]);
    const forA = await next({ code, token: a.peerToken, peerId: a.peerId, cursor: 0 });
    expect(forA && "m" in forA && forA.m.map((m) => m[2])).toEqual(["for a", "more"]);
    const forB = await next({ code, token: b.peerToken, peerId: b.peerId, cursor: 0 });
    expect(forB && "m" in forB && forB.m.map((m) => m[2])).toEqual(["for b"]);
  });

  it("refuses strangers, silent rooms and oversized bodies", async () => {
    const { code, hostToken, a, b } = await room();
    const to: [string, string][] = [["host", "x"]];
    await expect(relaySend(code, a.peerToken, a.peerId, to)).rejects.toMatchObject({ code: "queue_full" });
    await expect(relaySend(code, b.peerToken, a.peerId, to)).rejects.toMatchObject({ code: "room_not_found" });
    await expect(next({ code, token: a.peerToken, cursor: 0 })).rejects.toMatchObject({ code: "room_not_found" });
    const at = { params: Promise.resolve({ code }) };
    expect((await send(post({ token: hostToken, out: { [a.peerId]: "x".repeat(MAX_RELAY_BODY + 1) } }), at)).status).toBe(413);
    expect((await send(post({ token: hostToken, out: { nobody: "x" } }), at)).status).toBe(400);
    expect((await read(post({ token: "0".repeat(32), cursor: 0 }), at)).status).toBe(404);
  });

  it("greets a streaming reader at once and tells it when the player or the room is gone", async () => {
    const { code, hostToken, a, b } = await room();
    const response = await read(post({ token: a.peerToken, peerId: a.peerId, cursor: 0, stream: true }), { params: Promise.resolve({ code }) });
    const reader = response.body?.getReader();
    const line = async () => new TextDecoder().decode((await reader?.read())?.value);
    expect(await line()).toBe('{"hello":true}\n');
    await pollAsHost({ code, token: hostToken, cursor: 0, meta: {}, drop: [a.peerId] });
    expect(await line()).toBe('{"gone":"peer"}\n');
    const other = next({ code, token: b.peerToken, peerId: b.peerId, cursor: 0 }, true);
    await new Promise((r) => setTimeout(r, 60));
    await sql("delete from rooms");
    expect(await other).toEqual({ gone: "room" });
  });

  it("serves only the newest reader of a player", async () => {
    const { code, a } = await room();
    const who = { code, token: a.peerToken, peerId: a.peerId, cursor: 0 };
    const old = next(who, true);
    await new Promise((r) => setTimeout(r, 60));
    const latest = next(who, true);
    expect(await old).toBeUndefined();
    await sql("delete from rooms");
    expect(await latest).toEqual({ gone: "room" });
  });

  it("limits how many rooms use the relay at once", async () => {
    const { code, a } = await room();
    for (let i = 0; i < MAX_RELAY_ROOMS; i++) await createRoom(META);
    await sql("update rooms set relay_at = now() where code <> $1", [code]);
    await expect(next({ code, token: a.peerToken, peerId: a.peerId, cursor: 0 })).rejects.toMatchObject({ code: "too_many_rooms" });
  });
});

describe("relay batches", () => {
  it("round-trips text and binary frames and survives nonsense", () => {
    const bytes = new Uint8Array([0, 255, 7]).buffer;
    expect(unpackFrames(packFrames(["a", "\u0001i5"], bytes))).toEqual(["a", "\u0001i5", bytes]);
    for (const bad of ["", "{}", "[1,null,{}]", '[{"b":"*"}]']) expect(unpackFrames(bad)).toEqual([]);
  });
});
