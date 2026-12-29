// Shoots the opening film frame by frame: node scripts/film/render.mjs [--out DIR] [--size 1920x816] [--every N] [--jobs N] [shot ...]
// Every shot becomes a folder of JPEG frames; `cut.py` joins them with the sound.
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { build } from "vite";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: "string", default: path.join(tmpdir(), "vastro-film") }, size: { type: "string", default: "1920x816" }, every: { type: "string", default: "1" }, jobs: { type: "string", default: "3" } },
});
const [width, height] = values.size.split("x").map(Number);
const every = Number(values.every);
const dist = path.join(values.out, "dist");
process.env.FILM_DIST = dist;
await mkdir(values.out, { recursive: true });
execFileSync("python3", [fileURLToPath(new URL("../logo/build.py", import.meta.url)), "--film"], { stdio: "inherit" });
await build({ configFile: fileURLToPath(new URL("./vite.config.ts", import.meta.url)), logLevel: "warn" });

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml" };
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? "/", "http://film");
  const file = path.join(dist, path.normalize(pathname === "/" ? "/index.html" : pathname));
  try {
    const data = await readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}/`;

async function open(browser, id) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.setDefaultTimeout(0);
  page.on("pageerror", (e) => console.error(id, e.message));
  page.on("console", (m) => m.type() === "error" && !m.text().includes("404") && console.error(id, m.text()));
  await page.goto(`${base}?shot=${id}`);
  await page.waitForFunction(() => "film" in window);
  return page;
}

async function shoot(id) {
  const started = Date.now();
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    const page = await open(browser, id);
    const list = await page.evaluate(() => window.film.list);
    const { frames } = list.find((s) => s.id === id);
    await writeFile(path.join(values.out, "shots.json"), JSON.stringify(list));
    await writeFile(path.join(values.out, "captions.json"), JSON.stringify(await page.evaluate(() => window.film.captions)));
    const dir = path.join(values.out, id);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    for (let n = 0; n < frames; n += every) {
      const jpeg = await page.evaluate((i) => window.film.shoot(i), n);
      await writeFile(path.join(dir, `${String(n).padStart(4, "0")}.jpg`), Buffer.from(jpeg, "base64"));
    }
    console.log(`${id}: ${frames} frames, ${Math.round((Date.now() - started) / 1000)} s`);
  } finally {
    await browser.close();
  }
}

/** The words as pictures for the promo cut; the game writes them itself, over the clean film. */
async function captions() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  const page = await browser.newPage({ viewport: { width: 1920, height: 132 } });
  const list = JSON.parse(await readFile(path.join(values.out, "captions.json"), "utf8"));
  const face = async (name, set) => `@font-face { font-family: "${name}"; src: url(data:font/woff2;base64,${(await readFile(new URL(`../../node_modules/@fontsource/yeseva-one/files/yeseva-one-${set}-400-normal.woff2`, import.meta.url))).toString("base64")}); }`;
  const css = `${await face("Title", "cyrillic")} ${await face("TitleLatin", "latin")}
    body { margin: 0; height: 132px; display: grid; place-content: center; text-align: center; font: 40px/1.2 Title, TitleLatin; color: #f4ecde; } small { font-size: 26px; color: #ffb45c; }`;
  await mkdir(path.join(values.out, "captions"), { recursive: true });
  for (const [i, c] of list.entries()) {
    await page.setContent(`<style>${css}</style>${c.name ? `<small>${c.name}</small>` : ""}<span>${c.text}</span>`);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(values.out, "captions", `${i}.png`), omitBackground: true });
  }
  await browser.close();
}

const source = await readFile(new URL("./shots.ts", import.meta.url), "utf8");
const queue = positionals.length ? [...positionals] : [...source.matchAll(/\bid: "(\w+)", dur/g)].map((m) => m[1]);
await Promise.all(Array.from({ length: Number(values.jobs) }, async () => {
  for (let id = queue.shift(); id; id = queue.shift()) await shoot(id);
}));
await captions();
server.close();
