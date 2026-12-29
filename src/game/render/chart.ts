import { clamp, clamp01 } from "../core/util";
import type { World } from "../world/world";

/** A finished map: its picture and how to find a place on it. North is +z and the right side is -x, as the player sees it facing north. */
export interface ChartImage {
  img: HTMLCanvasElement;
  /** Pixels per side and per metre. */
  side: number;
  per: number;
  at(x: number, z: number): { x: number; y: number };
}
const PER = 2.3;

const rgb = (c: number) => [(c >> 16) & 255, (c >> 8) & 255, c & 255] as const;

/** A hand-tinted map of the island, drawn once: land by height, light from the north-west, contour lines. */
export function drawChart(world: World): ChartImage {
  const { grid, half } = world;
  const CHART = Math.min(2048, Math.round(half * 2 * PER));
  const toChart = (x: number, z: number) => ({ x: ((half - x) / (half * 2)) * CHART, y: ((half - z) / (half * 2)) * CHART });
  const done = (img: HTMLCanvasElement): ChartImage => ({ img, side: CHART, per: CHART / (half * 2), at: toChart });
  const small = document.createElement("canvas");
  small.width = small.height = grid;
  const s = small.getContext("2d");
  const out = document.createElement("canvas");
  out.width = out.height = CHART;
  const c = out.getContext("2d");
  if (!s || !c) return done(out);
  const img = s.createImageData(grid, grid);
  // Under the ground only halls and tunnels are drawn.
  const h = world.heights.map((v, k) => (world.rock(k) ? -99 : v));
  let top = 1;
  for (const v of h) top = Math.max(top, v);
  const b = world.biome;
  const low = rgb(b.grassA);
  const mid = rgb(b.grassB);
  const high = rgb(b.rockHi);
  for (let j = 0; j < grid; j++) {
    for (let i = 0; i < grid; i++) {
      const v = h[j * grid + i];
      const o = ((grid - 1 - j) * grid + (grid - 1 - i)) * 4;
      if (v < -6) continue;
      const e = h[j * grid + Math.min(i + 1, grid - 1)];
      const n = h[Math.min(j + 1, grid - 1) * grid + i];
      const k = clamp01(v / top);
      const light = clamp(1 + ((e - v) - (n - v)) * 0.16, 0.5, 1.45) * (0.72 + 0.4 * k);
      const step = world.biome.land.step || 5;
      const line = Math.floor(v / step) !== Math.floor(e / step) || Math.floor(v / step) !== Math.floor(n / step) ? 0.74 : 1;
      for (let q = 0; q < 3; q++) {
        const base = k < 0.5 ? low[q] + (mid[q] - low[q]) * k * 2 : mid[q] + (high[q] - mid[q]) * (k - 0.5) * 2;
        img.data[o + q] = clamp(base * light * line, 0, 255);
      }
      img.data[o + 3] = 255 * clamp01((v + 6) / 5);
    }
  }
  s.putImageData(img, 0, 0);
  c.imageSmoothingQuality = "high";
  c.shadowColor = "rgba(0,0,0,.55)";
  c.shadowBlur = 16;
  c.drawImage(small, 0, 0, CHART, CHART);
  c.shadowBlur = 0;
  const m = CHART / (half * 2);
  for (const p of world.props) {
    const q = toChart(p.x, p.z);
    const tree = p.model.startsWith("tree");
    c.fillStyle = tree ? `rgba(${low.map((v) => Math.round(v * 0.45)).join()},.75)` : "rgba(20,18,40,.5)";
    c.beginPath();
    c.arc(q.x, q.y, (tree ? 1.5 : 1.1) * p.s * m, 0, 7);
    c.fill();
  }
  c.strokeStyle = "rgba(255,214,160,.9)";
  c.lineWidth = 2;
  for (const v of world.vents) {
    const q = toChart(v.x, v.z);
    c.beginPath();
    c.arc(q.x, q.y, 4, 0, 7);
    c.stroke();
  }
  c.strokeStyle = "rgba(120,240,255,.9)";
  for (const v of world.pads) {
    const q = toChart(v.x, v.z);
    c.beginPath();
    c.moveTo(q.x - 4, q.y + 2);
    c.lineTo(q.x, q.y - 3);
    c.lineTo(q.x + 4, q.y + 2);
    c.stroke();
  }
  return done(out);
}
