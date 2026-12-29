// Draws what lies over the clips of the opening film: node scripts/film/render.mjs [--out DIR] [--jobs N]
// DIR/title gets the logo with the closing words, DIR/captions the words of the promo cut. `cut.py` lays them over the clips.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { build } from "vite";

const { values } = parseArgs({
  options: { out: { type: "string", default: path.join(tmpdir(), "vastro-film") }, jobs: { type: "string", default: "4" } },
});
const titles = path.join(values.out, "title");
/** The words of the promo cut; the game writes them itself, over the clean film. */
const strips = path.join(values.out, "captions");
const dist = path.join(values.out, "dist");
process.env.FILM_DIST = dist;
await mkdir(values.out, { recursive: true });
await build({ configFile: fileURLToPath(new URL("./vite.config.ts", import.meta.url)), logLevel: "warn" });

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".webp": "image/webp" };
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

let queue;
const name = (n) => `${String(n).padStart(5, "0")}.png`;

async function worker(first) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 816 } });
    page.setDefaultTimeout(0);
    page.on("pageerror", (e) => console.error(e.message));
    await page.goto(base);
    await page.waitForFunction(() => "film" in window);
    if (first) {
      const film = await page.evaluate(() => ({ from: window.film.first, frames: window.film.frames, captions: window.film.captions }));
      await writeFile(path.join(values.out, "captions.json"), JSON.stringify(film.captions));
      for (const dir of [titles, strips]) {
        await rm(dir, { recursive: true, force: true });
        await mkdir(dir, { recursive: true });
      }
      queue = Array.from({ length: film.frames }, (_, n) => ({ n, title: n >= film.from }));
      console.log(`${film.frames} frames`);
    }
    while (!queue) await new Promise((r) => setTimeout(r, 100));
    // Neighbours share their line of dust, so frames go out in runs.
    for (let run = queue.splice(0, 24); run.length; run = queue.splice(0, 24)) for (const { n, title } of run) {
      await writeFile(path.join(strips, name(n)), Buffer.from(await page.evaluate((i) => window.film.caption(i), n), "base64"));
      if (title) await writeFile(path.join(titles, name(n)), Buffer.from(await page.evaluate((i) => window.film.title(i), n), "base64"));
    }
  } finally {
    await browser.close();
  }
}

await Promise.all(Array.from({ length: Number(values.jobs) }, (_, i) => worker(i === 0)));
server.close();
