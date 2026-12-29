import { afterEach, beforeEach, expect, it, vi } from "vitest";

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: ArrayBuffer) => new TextDecoder().decode(b);
const index = [{ file: "aa.bin", size: 9, files: { "models/a.glb": [0, 4], "ui/b.webp": [4, 5] } }];

type Files = typeof import("../src/lib/files");
let files: Files;
let asked: string[];
let answer: (url: string) => Response;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  asked = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return answer(url);
  });
  files = await import("../src/lib/files");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const site = (url: string) => (url === "/pack/index.json" ? Response.json(index) : url === "/pack/aa.bin" ? new Response(bytes("modelpict")) : new Response("", { status: 404 }));

it("reads many files from one download", async () => {
  answer = site;
  const progress: number[] = [];
  expect(await files.openPacks((f) => progress.push(f))).toBe(true);
  expect(text(await files.readFile("models/a.glb"))).toBe("mode");
  expect(text(await files.readFile("ui/b.webp"))).toBe("lpict");
  expect(asked).toEqual(["/pack/index.json", "/pack/aa.bin"]);
  expect(progress.at(-1)).toBe(1);
});

it("waits as long as the hosting asks and tries again", async () => {
  let refusals = 2;
  answer = (url) => (url === "/pack/aa.bin" && refusals-- > 0 ? new Response("", { status: 429, headers: { "retry-after": "40" } }) : site(url));
  await files.openPacks(() => {});
  const got = files.readFile("models/a.glb");
  await vi.advanceTimersByTimeAsync(39_000);
  expect(asked.filter((u) => u === "/pack/aa.bin")).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(42_000);
  expect(text(await got)).toBe("mode");
});

it("falls back to separate files where there are no packs", async () => {
  answer = (url) => (url === "/models/a.glb" ? new Response(bytes("alone")) : site(url === "/pack/index.json" ? "/none" : url));
  expect(await files.openPacks(() => {})).toBe(false);
  expect(text(await files.readFile("models/a.glb"))).toBe("alone");
  await expect(files.readFile("models/none.glb")).rejects.toThrow("404");
});
