import { afterEach, describe, expect, it, vi } from "vitest";
import { Relay } from "../src/net/relay";

/** The hosting's limit: a refilling allowance per address, and refused requests ask for a pause. */
function hosting(perSecond: number, burst: number) {
  let left = burst;
  let at = performance.now();
  const seen = { sent: 0, refused: 0, bodies: [] as string[] };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/read")) return new Promise(() => {});
    left = Math.min(burst, left + ((performance.now() - at) / 1000) * perSecond);
    at = performance.now();
    if (left < 1) {
      seen.refused++;
      return new Response("Too many requests", { status: 429, headers: { "retry-after": "1" } });
    }
    left--;
    seen.sent++;
    seen.bodies.push(String(init.body));
    return Response.json({ ok: true });
  });
  return seen;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(() => vi.unstubAllGlobals());

describe("relay pace", () => {
  it("slows down when the hosting refuses requests, and keeps talking", async () => {
    const seen = hosting(5, 6);
    const relay = new Relay({ api: "/api/rooms", code: "ABCDE", token: "t" }, { onFrame: () => {}, onGone: () => {} });
    const port = relay.port("PEER");
    port.start();
    const feed = setInterval(() => port.send(new Uint8Array([1, 2, 3]).buffer, false), 30);
    await wait(5000);
    const refused = seen.refused;
    const sent = seen.sent;
    await wait(3000);
    clearInterval(feed);
    relay.close();
    expect(refused).toBeGreaterThan(0);
    expect(refused).toBeLessThan(8);
    expect(seen.sent - sent).toBeGreaterThan(5);
  }, 15_000);
  it("passes every snapshot on when a player's PC keeps the room", async () => {
    const seen = hosting(1000, 1000);
    const relay = new Relay({ api: "/crew/0123456789abcdef/api/rooms", code: "LOCAL", token: "t" }, { onFrame: () => {}, onGone: () => {} });
    const port = relay.port("PEER");
    port.start();
    const feed = setInterval(() => port.send(new Uint8Array([1, 2, 3]).buffer, false), 50);
    await wait(2000);
    clearInterval(feed);
    relay.close();
    // The site's pace would let through 17.
    expect(seen.sent).toBeGreaterThan(28);
  });
});
