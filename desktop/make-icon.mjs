// Redraws desktop/icon.ico and desktop/icon.png from src/app/icon.svg: node desktop/make-icon.mjs
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
const here = (path) => fileURLToPath(new URL(path, import.meta.url));

const draw = (size) => sharp(here("../src/app/icon.svg"), { density: (72 * size) / 64 }).resize(size, size).ensureAlpha();

/** Windows reads PNG entries reliably only at 256 px; smaller ones are bottom-up BGRA bitmaps. */
async function bitmap(size) {
  const rgba = await draw(size).raw().toBuffer();
  const maskRow = Math.ceil(size / 32) * 4;
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(size * size * 4 + maskRow * size, 20);
  const pixels = Buffer.alloc(size * size * 4);
  const mask = Buffer.alloc(maskRow * size);
  for (let y = 0; y < size; y++) {
    const row = size - 1 - y;
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4;
      const to = (row * size + x) * 4;
      pixels[to] = rgba[from + 2];
      pixels[to + 1] = rgba[from + 1];
      pixels[to + 2] = rgba[from];
      pixels[to + 3] = rgba[from + 3];
      if (rgba[from + 3] === 0) mask[row * maskRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return Buffer.concat([header, pixels, mask]);
}

const images = await Promise.all(SIZES.map((size) => (size === 256 ? draw(size).png().toBuffer() : bitmap(size))));
const directory = Buffer.alloc(6 + SIZES.length * 16);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(SIZES.length, 4);
let offset = directory.length;
SIZES.forEach((size, i) => {
  const at = 6 + i * 16;
  directory.writeUInt8(size % 256, at);
  directory.writeUInt8(size % 256, at + 1);
  directory.writeUInt16LE(1, at + 4);
  directory.writeUInt16LE(32, at + 6);
  directory.writeUInt32LE(images[i].length, at + 8);
  directory.writeUInt32LE(offset, at + 12);
  offset += images[i].length;
});
await writeFile(here("./icon.ico"), Buffer.concat([directory, ...images]));
await draw(256).png().toFile(here("./icon.png"));
