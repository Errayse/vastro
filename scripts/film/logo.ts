import { clamp01, lerp, smoothstep } from "@/game/core/util";
import art from "./art/track.json";
import dark from "./art/dark.svg?url&no-inline";
import lit from "./art/lit.svg?url&no-inline";
import tram from "./art/tram.svg?url&no-inline";

import cyrillic from "@fontsource/yeseva-one/files/yeseva-one-cyrillic-400-normal.woff2?url";
import latin from "@fontsource/yeseva-one/files/yeseva-one-latin-400-normal.woff2?url";

type Draw = (ctx: CanvasRenderingContext2D, t: number) => void;
/** When the tram stops, when its light reaches the star, and when the words come. */
export const LOGO = { stop: 2.1, wake: 2.75, words: 4 };
const WORDS = "Звезда погасла. Ночной трамвай ещё ходит.";

async function picture(url: string, w: number, h: number) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = Math.ceil(w);
  c.height = Math.ceil(h);
  c.getContext("2d")?.drawImage(img, 0, 0, w, h);
  return c;
}

/** The logo over the last shot: the tram rides in, its light runs along the rail, the star wakes and lights the word. */
export async function overlayLogo(w: number, h: number): Promise<Draw> {
  // The Cyrillic file has no full stop, so the Latin one stands behind it.
  for (const [name, url] of [["Title", cyrillic], ["TitleLatin", latin]]) document.fonts.add(await new FontFace(name, `url(${url})`).load());
  const width = w * 0.7;
  const k = width / art.width;
  const height = art.height * k;
  const x0 = (w - width) / 2;
  const y0 = h * 0.45 - height / 2;
  const [on, off, car] = await Promise.all([picture(lit, width, height), picture(dark, width, height), picture(tram, 940 * art.car * k, 340 * art.car * k)]);
  const mask = document.createElement("canvas");
  mask.width = on.width;
  mask.height = on.height;
  const m = mask.getContext("2d") as CanvasRenderingContext2D;
  const [cx, cy, r] = art.star.map((n) => n * k);
  const spot = (i: number) => {
    const a = art.track[Math.max(0, Math.min(art.track.length - 1, Math.floor(i)))];
    const b = art.track[Math.min(art.track.length - 1, Math.floor(i) + 1)];
    const f = i - Math.floor(i);
    return { x: lerp(a[0], b[0], f) * k, y: lerp(a[1], b[1], f) * k };
  };

  return (ctx, t) => {
    const shade = smoothstep(0, 0.9, t) * 0.5;
    ctx.fillStyle = `rgb(6 9 20 / ${shade})`;
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    // A slow push in, as if the camera kept moving.
    const z = 0.965 + 0.035 * smoothstep(0, 6.5, t) + 0.012 * Math.exp(-Math.max(0, t - LOGO.wake) * 5) * (t > LOGO.wake ? 1 : 0);
    ctx.translate(w / 2, h * 0.45);
    ctx.scale(z, z);
    ctx.translate(-w / 2, -h * 0.45);
    ctx.translate(x0, y0);

    ctx.globalAlpha = smoothstep(0.15, 1.1, t);
    ctx.drawImage(off, 0, 0);
    ctx.globalAlpha = 1;

    const wake = t - LOGO.wake;
    if (wake > 0) {
      // Light spreads from the star over the letters.
      const reach = lerp(r * 0.7, width * 1.35, smoothstep(0, 1.15, wake) ** 1.3);
      const g = m.createRadialGradient(cx, cy, Math.max(0, reach - width * 0.16), cx, cy, reach);
      g.addColorStop(0, "#000");
      g.addColorStop(1, "transparent");
      m.globalCompositeOperation = "copy";
      m.fillStyle = g;
      m.fillRect(0, 0, mask.width, mask.height);
      m.globalCompositeOperation = "source-in";
      m.drawImage(on, 0, 0);
      ctx.drawImage(mask, 0, 0);
      const flash = Math.exp(-wake * 2.6);
      const halo = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * (2 + wake * 3));
      halo.addColorStop(0, `rgb(255 236 196 / ${0.95 * flash})`);
      halo.addColorStop(0.3, `rgb(255 170 80 / ${0.5 * flash})`);
      halo.addColorStop(1, "rgb(255 140 50 / 0)");
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = halo;
      ctx.fillRect(-x0, -y0, w, h);
      ctx.globalCompositeOperation = "source-over";
    }

    const go = 1 - (1 - clamp01((t - 0.35) / (LOGO.stop - 0.35))) ** 2.6;
    const i = lerp(-2, art.stop, go);
    if (t > 0.3) {
      const p = spot(Math.max(0, i));
      const q = spot(Math.max(0, i) + 4);
      ctx.save();
      ctx.globalAlpha = smoothstep(0.35, 0.8, t);
      ctx.translate(p.x, p.y - 16 * k);
      ctx.rotate(Math.atan2(q.y - p.y, q.x - p.x));
      ctx.drawImage(car, -260 * art.car * k, -240 * art.car * k);
      ctx.restore();
    }
    // The signal: a spark that runs ahead of the tram along the rail.
    const run = (t - LOGO.stop + 0.1) / (LOGO.wake - LOGO.stop + 0.1);
    if (run > 0 && run < 1) {
      ctx.globalCompositeOperation = "lighter";
      const end = art.track.findIndex((p) => p[0] >= art.star[0]);
      for (let n = 0; n < 26; n++) {
        const at = lerp(art.stop + 16, end, run ** 1.4) - n * 1.5;
        if (at < art.stop + 14) break;
        const p = spot(at);
        const rad = (n === 0 ? 70 : 46) * k * (1 - n / 28) * 1.6;
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad);
        g.addColorStop(0, `rgb(255 226 170 / ${0.8 * (1 - n / 26)})`);
        g.addColorStop(1, "rgb(255 140 50 / 0)");
        ctx.fillStyle = g;
        ctx.fillRect(p.x - rad, p.y - rad, rad * 2, rad * 2);
      }
    }
    ctx.restore();

    const said = smoothstep(LOGO.words, LOGO.words + 0.9, t);
    if (said > 0) {
      ctx.save();
      ctx.globalAlpha = said;
      ctx.font = `${h * 0.05}px Title, TitleLatin`;
      ctx.textAlign = "center";
      ctx.fillStyle = "#f4ecde";
      ctx.shadowColor = "rgb(6 9 20 / 0.9)";
      ctx.shadowBlur = h * 0.02;
      ctx.fillText(WORDS, w / 2, y0 + height + h * 0.075);
      ctx.restore();
    }
  };
}
