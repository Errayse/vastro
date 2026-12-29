// Shoots the opening film: node scripts/film/render.mjs [--out DIR] [--size 1920x816] [--at 3,10.5] [--jobs N]
// The frames go to DIR/frames, `cut.py` joins them with the sound. `--at` shoots single moments to DIR/stills.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { build } from "vite";

const { values } = parseArgs({
  options: { out: { type: "string", default: path.join(tmpdir(), "vastro-film") }, size: { type: "string", default: "1920x816" }, at: { type: "string" }, jobs: { type: "string", default: "4" } },
});
const [width, height] = values.size.split("x").map(Number);
const folder = path.join(values.out, values.at ? "stills" : "frames");
/** The words of the promo cut; the game writes them itself, over the clean film. */
const strips = path.join(values.out, values.at ? "stills" : "captions");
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

const all = values.at ? values.at.split(",").map((t) => Math.round(Number(t) * 24)) : null;
let queue;

async function worker(first) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    const page = await browser.newPage({ viewport: { width, height } });
    page.setDefaultTimeout(0);
    page.on("pageerror", (e) => console.error(e.message));
    page.on("console", (m) => m.type() === "error" && !m.text().includes("404") && console.error(m.text()));
    await page.goto(base);
    await page.waitForFunction(() => "film" in window);
    if (first) {
      const { list, frames, captions } = await page.evaluate(() => ({ list: window.film.list, frames: window.film.frames, captions: window.film.captions }));
      await writeFile(path.join(values.out, "shots.json"), JSON.stringify(list));
      await writeFile(path.join(values.out, "captions.json"), JSON.stringify(captions));
      queue = all ?? Array.from({ length: frames }, (_, i) => i);
      for (const dir of [folder, strips]) {
        if (!all) await rm(dir, { recursive: true, force: true });
        await mkdir(dir, { recursive: true });
      }
      console.log(`${queue.length} frames`);
    }
    while (!queue) await new Promise((r) => setTimeout(r, 100));
    // Neighbours share their paintings, so frames go out in short runs.
    for (let run = queue.splice(0, 12); run.length; run = queue.splice(0, 12)) for (const n of run) {
      const jpeg = await page.evaluate((i) => window.film.shoot(i), n);
      await writeFile(path.join(folder, `${String(n).padStart(5, "0")}.jpg`), Buffer.from(jpeg, "base64"));
      const words = await page.evaluate((i) => window.film.caption(i), n);
      await writeFile(path.join(strips, `${String(n).padStart(5, "0")}.png`), Buffer.from(words, "base64"));
    }
  } finally {
    await browser.close();
  }
}

await Promise.all(Array.from({ length: Number(values.jobs) }, (_, i) => worker(i === 0)));
server.close();
