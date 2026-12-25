// Joins the small files of public/ into a few packs. The hosting limits requests per minute from one
// address, and hundreds of separate files used it up on the second visit.
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PUBLIC = fileURLToPath(new URL("../public/", import.meta.url));
const OUT = path.join(PUBLIC, "pack");
const LIMIT = 4 * 1024 * 1024;

const list = async (dir, ext) => (await readdir(path.join(PUBLIC, dir))).filter((f) => f.endsWith(ext)).sort().map((f) => `${dir}/${f}`);
// Voice lines in audio/voice stay apart: they are fetched one by one when somebody speaks.
const groups = [
  [...(await list("ui", ".webp")), ...(await list("ui/art", ".webp"))],
  await list("models", ".glb"),
  ["audio/manifest.json", ...(await list("audio", ".mp3"))],
];

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const packs = [];

async function write(parts) {
  const body = Buffer.concat(parts.map((p) => p.data));
  const file = `${createHash("sha256").update(body).digest("hex").slice(0, 16)}.bin`;
  await writeFile(path.join(OUT, file), body);
  let from = 0;
  const files = {};
  for (const { name, data } of parts) {
    files[name] = [from, data.length];
    from += data.length;
  }
  packs.push({ file, size: body.length, files });
}

for (const names of groups) {
  let parts = [];
  let size = 0;
  for (const name of names) {
    const data = await readFile(path.join(PUBLIC, name));
    if (parts.length && size + data.length > LIMIT) {
      await write(parts);
      parts = [];
      size = 0;
    }
    parts.push({ name, data });
    size += data.length;
  }
  if (parts.length) await write(parts);
}
await writeFile(path.join(OUT, "index.json"), JSON.stringify(packs));
console.log(`pack: ${groups.flat().length} files in ${packs.length} packs`);
