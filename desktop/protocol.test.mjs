import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createProtocol, resolveFile } from "./protocol.mjs";

let folder = "";
let root = "";

beforeAll(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), "vastro-protocol-"));
  root = path.join(folder, "client");
  await mkdir(path.join(root, "audio"), { recursive: true });
  await mkdir(path.join(folder, "client-private"));
  await writeFile(path.join(root, "index.html"), "<h1>ok</h1>");
  await writeFile(path.join(root, "audio", "a b.mp3"), "sound");
  await writeFile(path.join(root, "film.webm"), "film");
  await writeFile(path.join(folder, "client-private", "secret.txt"), "secret");
});
afterAll(() => rm(folder, { recursive: true, force: true }));

function setup(fetchSite = vi.fn()) {
  const app = createProtocol({ root, site: "https://site.test", fetchSite, timeout: 50 });
  const get = (url, init) => app.handle(new Request(`app://vastro${url}`, init));
  return { app, get, fetchSite };
}

describe("files", () => {
  it("serves the page with a content security policy", async () => {
    const answer = await setup().get("/?room=ABCDE");
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(answer.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(await answer.text()).toBe("<h1>ok</h1>");
  });

  it("decodes names and knows media types", async () => {
    const answer = await setup().get("/audio/a%20b.mp3");
    expect(answer.headers.get("content-type")).toBe("audio/mpeg");
    expect(await answer.text()).toBe("sound");
    expect((await setup().get("/film.webm")).headers.get("content-type")).toBe("video/webm");
  });

  it("answers 404 for missing files and folders, 405 for writes", async () => {
    const { get } = setup();
    expect((await get("/nope.js")).status).toBe(404);
    expect((await get("/audio")).status).toBe(404);
    expect((await get("/index.html", { method: "POST", body: "x" })).status).toBe(405);
  });

  it("never leaves the client folder", () => {
    for (const name of ["/../client-private/secret.txt", "/..%2fclient-private%2fsecret.txt", "/%2e%2e/%2e%2e/etc/passwd", "/a%00b", "/%zz"]) {
      expect(resolveFile(root, name)).toBeNull();
    }
    expect(resolveFile(root, "//etc/passwd")).toBe(path.join(root, "etc", "passwd"));
  });
});

describe("rooms", () => {
  it("forwards the method and the body, but none of the page's headers", async () => {
    const { get, fetchSite } = setup(vi.fn(async () => Response.json({ error: "room_full" }, { status: 409, headers: { "Set-Cookie": "a=b" } })));
    const answer = await get("/api/rooms/ABCDE/join", { method: "POST", body: '{"a":1}', headers: { "X-Page": "1", Authorization: "secret" } });
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ error: "room_full" });
    expect(answer.headers.has("set-cookie")).toBe(false);
    const [url, init] = fetchSite.mock.calls[0];
    expect(url).toBe("https://site.test/api/rooms/ABCDE/join");
    expect(init).toMatchObject({ method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" } });
    expect(new TextDecoder().decode(init.body)).toBe('{"a":1}');
  });

  it("passes on how long the hosting asks to wait", async () => {
    const { get } = setup(vi.fn(async () => new Response("{}", { status: 429, headers: { "Retry-After": "7" } })));
    expect((await get("/api/rooms")).headers.get("retry-after")).toBe("7");
  });

  it("answers 502 when the site is unreachable or silent", async () => {
    const quiet = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const offline = setup(vi.fn(async () => Promise.reject(new Error("offline"))));
    const silent = setup(vi.fn((_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)))));
    for (const { get } of [offline, silent]) {
      const answer = await get("/api/rooms");
      expect(answer.status).toBe(502);
      expect(await answer.json()).toEqual({ error: "network" });
    }
    quiet.mockRestore();
  });

  it("passes a long answer on line by line, past the time limit", async () => {
    let lines;
    const { get, fetchSite } = setup(vi.fn(async () => new Response(new ReadableStream({ start: (controller) => (lines = controller) }))));
    const reader = (await get("/api/rooms/ABCDE/relay/read", { method: "POST", body: "{}" })).body.getReader();
    const read = async () => new TextDecoder().decode((await reader.read()).value);
    lines.enqueue(new TextEncoder().encode("one\n"));
    expect(await read()).toBe("one\n");
    await new Promise((resolve) => setTimeout(resolve, 80));
    lines.enqueue(new TextEncoder().encode("two\n"));
    expect(await read()).toBe("two\n");
    const { signal } = fetchSite.mock.calls[0][1];
    expect(signal.aborted).toBe(false);
    await reader.cancel();
    expect(signal.aborted).toBe(true);
  });

  it("forwards nothing but the rooms API", async () => {
    const { get, fetchSite } = setup();
    for (const url of ["/api/roomsx", "/api/other", "/api/rooms/../other", "/api/rooms/a%2fb"]) expect((await get(url)).status).toBe(404);
    expect((await get("/api/rooms", { method: "DELETE" })).status).toBe(405);
    expect(fetchSite).not.toHaveBeenCalled();
  });

  it("waits for requests in flight before the app quits", async () => {
    let finish = () => {};
    const { app, get, fetchSite } = setup(vi.fn(() => new Promise((resolve) => (finish = () => resolve(Response.json({}))))));
    const answer = get("/api/rooms/ABCDE/close", { method: "POST", body: "{}" });
    let settled = false;
    const wait = app.settle(0, 2000).then(() => (settled = true));
    await vi.waitFor(() => expect(fetchSite).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(settled).toBe(false);
    finish();
    await Promise.all([answer, wait]);
    expect(settled).toBe(true);
  });
});
