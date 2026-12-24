import http from "node:http";
import net from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createProtocol } from "../protocol.mjs";
import { createDoor } from "./door.mjs";
import { localNetworks } from "./networks.mjs";
import { CrewRoom, ROOM_CODE } from "./rooms.mjs";
import { createCrewServer, KEY_HEADER, LIMITS } from "./server.mjs";

const META = { name: "Тест", isPublic: true, players: 1, stage: 0, inRun: false };
const KEY = "00a1b2c3d4";
const OWNER = "f".repeat(32);
/** Limits spare loopback, so guests come from the computer's own network address. */
const OUTSIDE = localNetworks()[0]?.address;
const cleanup = [];

afterEach(async () => {
  for (const undo of cleanup.splice(0)) await undo();
});

async function open() {
  const onClose = vi.fn();
  const room = new CrewRoom({ onClose });
  const server = createCrewServer({ room, key: KEY, ownerKey: OWNER });
  const port = await server.listen(0);
  cleanup.push(() => server.stop(0));
  return { room, server, port, onClose };
}

function call(port, path, { method = "POST", key = KEY, body = {}, headers = {}, address = "127.0.0.1" } = {}) {
  return new Promise((resolve, reject) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const request = http.request(
      { host: address, port, path, method, agent: false, headers: { "Content-Type": "application/json", ...(key ? { [KEY_HEADER]: key } : {}), ...headers } },
      (answer) => {
        const chunks = [];
        answer.on("data", (chunk) => chunks.push(chunk));
        answer.on("error", reject);
        answer.on("end", () => resolve({ status: answer.statusCode, headers: answer.headers, body: JSON.parse(Buffer.concat(chunks).toString()) }));
      },
    );
    request.on("error", reject);
    request.end(method === "POST" ? text : undefined);
  });
}

describe("the server of a crew", () => {
  it("speaks the room API", async () => {
    const { port, onClose } = await open();
    const created = await call(port, "/api/rooms", { key: OWNER, body: { meta: META } });
    expect(created).toMatchObject({ status: 200, body: { code: ROOM_CODE, hostToken: expect.stringMatching(/^[0-9a-f]{32}$/) } });
    expect(created.headers).toMatchObject({ "cache-control": "no-store", "x-content-type-options": "nosniff" });
    const { hostToken } = created.body;
    expect((await call(port, "/api/rooms", { method: "GET" })).body).toEqual({ rooms: [{ ...META, code: ROOM_CODE }] });
    const { body: peer } = await call(port, `/api/rooms/${ROOM_CODE}/join`);
    const at = (action) => `/api/rooms/${ROOM_CODE}/${action}`;
    expect((await call(port, at("signal"), { body: { token: hostToken, to: peer.peerId, body: "hi" } })).body).toEqual({ ok: true });
    expect((await call(port, at("poll"), { body: { token: peer.peerToken, peerId: peer.peerId, cursor: 0 } })).body.messages).toMatchObject([{ from: "host", body: "hi" }]);
    expect((await call(port, at("close"), { body: { token: hostToken } })).body).toEqual({ ok: true });
    expect(onClose).toHaveBeenCalledOnce();
    expect(await call(port, at("join"))).toMatchObject({ status: 404, body: { error: "room_not_found" } });
  });

  it("answers mistakes with the site's errors", async () => {
    const { port } = await open();
    await call(port, "/api/rooms", { key: OWNER, body: { meta: META } });
    const at = (action) => `/api/rooms/${ROOM_CODE}/${action}`;
    const cases = [
      ["/api/rooms", { key: OWNER, headers: { "Content-Type": "text/plain" } }, 415, "unsupported_media_type"],
      ["/api/rooms", { key: OWNER, body: "[]" }, 400, "bad_request"],
      ["/api/rooms", { key: OWNER, body: "{" }, 400, "bad_request"],
      ["/api/rooms", { method: "DELETE" }, 405, "method_not_allowed"],
      [at("join"), { method: "GET" }, 405, "method_not_allowed"],
      ["/api/rooms/ZZZZZ/join", {}, 404, "room_not_found"],
      [at("poll"), { body: { token: "0".repeat(32), cursor: 0 } }, 404, "room_not_found"],
      [at("signal"), { body: { token: "0".repeat(32), to: "ABCDEFGH23", body: "x".repeat(16 * 1024 + 1) } }, 413, "too_large"],
      [at("join"), { body: `"${"x".repeat(5000)}"` }, 413, "too_large"],
      [at("relay/send"), { body: { token: "0".repeat(32), out: {} } }, 400, "bad_request"],
      [at("relay/read"), { body: { token: "0".repeat(32), cursor: 0 } }, 404, "room_not_found"],
    ];
    for (const [path, options, status, error] of cases) expect(await call(port, path, options)).toMatchObject({ status, body: { error } });
  });

  it("serves nothing else, and nothing without the secret", async () => {
    const { port } = await open();
    for (const path of ["/", "/index.html", "/api/roomsx", "/api/rooms/LOCAL/other", "/api/rooms/LOCAL/constructor", "/api/rooms/../rooms", "/api/rooms?x=1", "http://example.com/api/rooms"]) {
      expect((await call(port, path)).status).toBe(404);
    }
    for (const key of ["", "00a1b2c3d5", `${KEY}0`]) {
      const answer = await call(port, "/api/rooms", { method: "GET", key });
      expect(answer).toMatchObject({ status: 404, body: { error: "not_found" } });
      expect(Object.keys(answer.headers).filter((name) => name.startsWith("access-control"))).toEqual([]);
    }
  });

  it("refuses web pages even with the secret", async () => {
    const { port } = await open();
    for (const headers of [{ Origin: "https://evil.test" }, { Origin: "null" }, { "Sec-Fetch-Site": "cross-site" }, { "Sec-Fetch-Site": "same-origin" }]) {
      expect(await call(port, "/api/rooms", { method: "GET", headers })).toMatchObject({ status: 403, body: { error: "forbidden" } });
    }
    expect((await call(port, "/api/rooms", { method: "OPTIONS", headers: { Origin: "https://evil.test" } })).status).toBe(403);
  });

  it("lets only the owner create the room", async () => {
    const { port } = await open();
    expect((await call(port, "/api/rooms", { body: { meta: META } })).status).toBe(403);
  });
});

describe.skipIf(!OUTSIDE)("limits for strangers", () => {
  it("shut out an address that guesses secrets", async () => {
    const { port } = await open();
    const guess = (key) => call(port, "/api/rooms", { method: "GET", key, address: OUTSIDE }).then((a) => a.status, () => "cut off");
    const answers = [];
    for (let i = 0; i < LIMITS.wrongKeysPerMinute + 2; i++) answers.push(await guess(String(i).padStart(10, "0")));
    expect(answers.filter((a) => a === 404)).toHaveLength(LIMITS.wrongKeysPerMinute - 1);
    expect(answers.at(-1)).toBe("cut off");
    expect(await guess(KEY)).toBe("cut off");
    // The host itself goes on over loopback.
    expect((await call(port, "/api/rooms", { method: "GET" })).status).toBe(200);
  });

  it("cap joins and connections of one address", async () => {
    const { port } = await open();
    const join = () => call(port, `/api/rooms/${ROOM_CODE}/join`, { address: OUTSIDE }).then((a) => a.status);
    const statuses = [];
    for (let i = 0; i <= LIMITS.joinsPerMinute; i++) statuses.push(await join());
    expect(statuses.at(-1)).toBe(429);

    const sockets = Array.from({ length: LIMITS.connectionsPerAddress + 5 }, () => net.connect(port, OUTSIDE));
    let closed = 0;
    for (const socket of sockets) socket.on("error", () => undefined).on("close", () => closed++);
    await vi.waitFor(() => expect(closed).toBeGreaterThanOrEqual(5));
    expect(closed).toBeLessThan(10);
    for (const socket of sockets) socket.destroy();
  });

  it("cut off a client that never finishes its request", async () => {
    const { port } = await open();
    const slow = net.connect(port, OUTSIDE);
    const started = performance.now();
    slow.write("POST /api/rooms HTTP/1.1\r\nHost: x\r\n");
    slow.on("error", () => undefined).resume();
    await new Promise((resolve) => slow.on("close", resolve));
    expect(performance.now() - started).toBeLessThan(LIMITS.headersMs + 3000);
  }, 15_000);
});

describe("the way from the page to a crew", () => {
  const ID = "0123456789abcdef";
  const app = (door) => {
    const crewDoor = vi.fn((id) => (id === ID ? door : undefined));
    const protocol = createProtocol({ root: "/nowhere", site: "https://site.test", fetchSite: vi.fn(), crewDoor });
    return { crewDoor, get: (url, init) => protocol.handle(new Request(`app://vastro${url}`, init)) };
  };

  it("passes relay lines on as they come and ends the reader with the page", async () => {
    const { port, room } = await open();
    const door = createDoor({ address: "127.0.0.1", port, key: OWNER });
    cleanup.push(() => door.close());
    const { get } = app(door);
    const post = (action, body) => get(`/crew/${ID}/api/rooms${action}`, { method: "POST", body: JSON.stringify(body) });
    const { code, hostToken } = await (await post("", { meta: META })).json();
    const peer = await (await post(`/${code}/join`, {})).json();
    const answer = await post(`/${code}/relay/read`, { token: peer.peerToken, peerId: peer.peerId, cursor: 0, stream: true });
    expect(answer.headers.get("content-type")).toBe("application/x-ndjson; charset=utf-8");
    const reader = answer.body.getReader();
    const line = async () => JSON.parse(new TextDecoder().decode((await reader.read()).value));
    expect(await line()).toEqual({ hello: true });
    for (let i = 0; i < 20; i++) {
      const sent = performance.now();
      expect((await post(`/${code}/relay/send`, { token: hostToken, out: { [peer.peerId]: `${i}` } })).status).toBe(200);
      expect((await line()).m[0].slice(1)).toEqual(["host", `${i}`]);
      expect(performance.now() - sent).toBeLessThan(100);
    }
    const ended = vi.spyOn(room, "list");
    await reader.cancel();
    expect(ended).not.toHaveBeenCalled();
    room.shutdown();
  });

  it("reaches only the room API of a known crew", async () => {
    const door = { request: vi.fn(async () => Response.json({})) };
    const { get, crewDoor } = app(door);
    for (const path of ["/", "/api/other", "/api/roomsx", "/api/rooms/../other", "/api/rooms/a%2fb", "//evil.test/api/rooms", "/http://evil.test/api/rooms"]) {
      expect((await get(`/crew/${ID}${path}`)).status).toBe(404);
    }
    expect((await get("/crew/192.168.0.1/api/rooms")).status).toBe(404);
    expect(crewDoor).not.toHaveBeenCalled();
    expect((await get("/crew/ffffffffffffffff/api/rooms")).status).toBe(404);
    expect((await get(`/crew/${ID}/api/rooms`, { method: "DELETE" })).status).toBe(405);
    expect(door.request).not.toHaveBeenCalled();
    await get(`/crew/${ID}/api/rooms?to=evil`);
    expect(door.request).toHaveBeenCalledWith("GET", "/api/rooms", undefined);
  });

  it("does not follow redirects or trust the headers of another computer", async () => {
    const quiet = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const seen = [];
    const evil = http.createServer((request, response) => {
      seen.push(request.url);
      if (seen.length === 1) response.writeHead(302, { Location: "/elsewhere" }).end();
      else response.writeHead(200, { "Content-Type": "text/html", "Set-Cookie": "a=b", "Access-Control-Allow-Origin": "*" }).end("<script>");
    });
    await new Promise((resolve) => evil.listen(0, "127.0.0.1", resolve));
    const door = createDoor({ address: "127.0.0.1", port: evil.address().port, key: KEY });
    cleanup.push(() => door.close(), () => evil.close());
    const { get } = app(door);
    expect((await get(`/crew/${ID}/api/rooms`)).status).toBe(502);
    const answer = await get(`/crew/${ID}/api/rooms`);
    expect([...answer.headers]).toEqual([["cache-control", "no-store"], ["content-type", "application/json; charset=utf-8"], ["x-content-type-options", "nosniff"]]);
    expect(seen).toEqual(["/api/rooms", "/api/rooms"]);
    expect(JSON.stringify(quiet.mock.calls)).not.toContain(KEY);
    quiet.mockRestore();
  });
});
