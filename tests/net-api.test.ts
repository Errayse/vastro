import { beforeEach, describe, expect, it } from "vitest";
import { clientAddress, SMALL_BODY } from "../src/app/api/rooms/http";
import { GET, POST as create } from "../src/app/api/rooms/route";
import { POST as join } from "../src/app/api/rooms/[code]/join/route";
import { POST as poll } from "../src/app/api/rooms/[code]/poll/route";
import { sql } from "../src/lib/db";
import { JOIN_PER_MINUTE, JOIN_PER_MINUTE_TOTAL } from "../src/lib/rooms";

process.env.PGLITE_DIR = "memory://";

const URL_BASE = "http://localhost/api/rooms";
const META = { name: "Тест", isPublic: true, players: 1, stage: 0, inRun: false };

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(URL_BASE, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const at = (code: string) => ({ params: Promise.resolve({ code }) });

beforeEach(async () => {
  await sql("delete from rooms");
  await sql("delete from rate_hits");
});

describe("rooms api", () => {
  it("creates, lists and polls with no-store responses", async () => {
    const created = await create(post({ meta: META }, { "Sec-Fetch-Site": "same-origin" }));
    expect(created.status).toBe(200);
    expect(created.headers.get("cache-control")).toBe("no-store");
    const { code, hostToken } = (await created.json()) as { code: string; hostToken: string };
    const listed = await GET(new Request(URL_BASE));
    expect(listed.headers.get("cache-control")).toBe("no-store");
    expect(await listed.json()).toEqual({ rooms: [{ ...META, code }] });
    const polled = await poll(post({ token: hostToken, cursor: 0 }), at(code));
    expect(await polled.json()).toEqual({ messages: [] });
  });

  it("lists battles apart from crews", async () => {
    await create(post({ meta: META }));
    await create(post({ meta: { ...META, name: "Битва", arena: "5x5" } }));
    await create(post({ meta: { ...META, name: "Дуэль", arena: "1x1" } }));
    const names = async (query: string) => ((await (await GET(new Request(URL_BASE + query))).json()) as { rooms: { name: string }[] }).rooms.map((r) => r.name);
    expect(await names("")).toEqual(["Тест"]);
    expect(await names("?arena=5x5")).toEqual(["Битва"]);
    expect(await names("?arena=1x1")).toEqual(["Дуэль"]);
  });

  it("refuses cross-site, wrongly typed, oversized and malformed requests", async () => {
    const cases: [Request, number, string][] = [
      [post({ meta: META }, { "Sec-Fetch-Site": "cross-site" }), 403, "forbidden"],
      [post({ meta: META }, { "Sec-Fetch-Site": "same-site" }), 403, "forbidden"],
      [post({ meta: META }, { "Content-Type": "text/plain" }), 415, "unsupported_media_type"],
      [post(`"${"x".repeat(SMALL_BODY)}"`), 413, "too_large"],
      [post("{"), 400, "bad_request"],
      [post("[]"), 400, "bad_request"],
      [post({}), 400, "bad_request"],
    ];
    for (const [request, status, error] of cases) {
      const response = await create(request);
      expect([response.status, await response.json()]).toEqual([status, { error }]);
    }
  });

  it("limits code guessing", async () => {
    const guess = () => join(post({}, { "X-Real-IP": "203.0.113.5" }), at("ZZZZZ"));
    for (let i = 0; i < JOIN_PER_MINUTE; i++) expect((await guess()).status).toBe(404);
    expect((await guess()).status).toBe(429);
  });

  it("limits code guessing from forged addresses", async () => {
    let limited = 0;
    for (let i = 0; i <= JOIN_PER_MINUTE_TOTAL; i++) {
      const { status } = await join(post({}, { "X-Real-IP": `10.0.${i >> 8}.${i & 255}` }), at("ZZZZZ"));
      if (status === 429) limited++;
    }
    expect(limited).toBeGreaterThan(0);
  }, 30_000);

  it("uses the proxy's own address entry and groups IPv6 by /64", () => {
    const address = (headers: Record<string, string>) => clientAddress(post({}, headers));
    expect(address({ "X-Forwarded-For": "1.1.1.1, 203.0.113.9" })).toBe("203.0.113.9");
    expect(address({ "X-Real-IP": "2001:db8:1:2:3:4:5:6" })).toBe("2001:db8:1:2");
    expect(address({ "X-Real-IP": "2001:db8::1" })).toBe("2001:db8:0:0");
    expect(address({})).toBe("unknown");
  });
});
