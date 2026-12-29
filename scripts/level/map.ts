import { deflateSync } from "node:zlib";
import { clamp, clamp01, lerp, smoothstep } from "../../src/game/core/util";
import type { World } from "../../src/game/world/world";

const SIDE = 480;
const GAP = 8;
const PER_ROW = 4;

function crc(buf: Uint8Array) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return ~c >>> 0;
}
function chunk(type: string, data: Uint8Array) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), body.length + 4);
  return out;
}
function png(w: number, h: number, rgb: Uint8Array) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.alloc(h * (w * 3 + 1));
  for (let y = 0; y < h; y++) raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]);
}

const rgb = (c: number) => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
const MARK: Record<string, [string, number]> = { gate: ["ff5fae", 9], tram: ["ffffff", 7], beacon: ["ffc24a", 7] };

/** Seen from above, one picture per layout: height by colour, light from the side, places as dots. */
export function drawMaps(worlds: readonly World[]): Buffer {
  const rows = Math.ceil(worlds.length / PER_ROW);
  const W = PER_ROW * (SIDE + GAP) + GAP;
  const H = rows * (SIDE + GAP) + GAP;
  const out = new Uint8Array(W * H * 3).fill(16);
  worlds.forEach((w, n) => {
    const { half, grid } = w;
    const ox = GAP + (n % PER_ROW) * (SIDE + GAP);
    const oy = GAP + Math.floor(n / PER_ROW) * (SIDE + GAP);
    const px = (x: number, y: number, c: readonly number[], a = 1) => {
      if (x < 0 || y < 0 || x >= SIDE || y >= SIDE) return;
      const o = ((y + oy) * W + x + ox) * 3;
      for (let q = 0; q < 3; q++) out[o + q] = lerp(out[o + q], clamp(c[q], 0, 255), a);
    };
    const dot = (x: number, z: number, r: number, c: readonly number[], a = 1) => {
      const cx = ((x + half) / (2 * half)) * SIDE;
      const cy = ((z + half) / (2 * half)) * SIDE;
      for (let j = Math.floor(cy - r); j <= cy + r; j++) for (let i = Math.floor(cx - r); i <= cx + r; i++) if (Math.hypot(i - cx, j - cy) <= r) px(i, j, c, a);
    };
    const top = w.heights.reduce((a, b, k) => (w.rock(k) ? a : Math.max(a, b)), 1);
    const [low, high, rock, dirt] = [w.biome.grassA, w.biome.grassB, w.biome.rock, w.biome.dirt].map(rgb);
    for (let j = 0; j < SIDE; j++) {
      for (let i = 0; i < SIDE; i++) {
        const x = (i / SIDE - 0.5) * 2 * half;
        const z = (j / SIDE - 0.5) * 2 * half;
        const h = w.height(x, z);
        if (h < -12 || w.room(x, z) < 1) continue;
        const nn = w.normal(x, z);
        const light = clamp(0.3 + nn.y * 0.75 + (nn.x + nn.z) * -0.55, 0.25, 1.35);
        const flat = smoothstep(0.62, 0.8, nn.y);
        const road = w.trail[Math.round((j / SIDE) * (grid - 1)) * grid + Math.round((i / SIDE) * (grid - 1))] * 0.7;
        px(i, j, low.map((v, q) => lerp(rock[q], lerp(lerp(v, high[q], clamp01(h / top)), dirt[q] * 1.25, road), flat) * light));
      }
    }
    for (const p of w.props) dot(p.x, p.z, p.model.startsWith("tree") ? 2.2 : 1.4, [12, 24, 36], 0.6);
    for (const o of w.islets) dot(o.x, o.z, (o.r / (2 * half)) * SIDE, [210, 220, 255], 0.35);
    for (const p of w.pads) dot(p.x, p.z, 2.5, [120, 255, 140]);
    for (const p of w.pois) {
      const [c, r] = MARK[p.kind] ?? ["7fe9ff", 3.5];
      dot(p.x, p.z, r + 1.5, [10, 12, 30]);
      dot(p.x, p.z, r, rgb(parseInt(c, 16)));
    }
  });
  return png(W, H, out);
}
