import { clamp01, lerp, smoothstep } from "@/game/core/util";
import { INTRO } from "@/game/data/intro";
import { SPEAKERS } from "@/game/story";
import { DustText } from "@/ui/dust";
import plan from "./plan.json";
import logoUrl from "../../public/ui/title/logo.webp?url&no-inline";
import cyrillic from "@fontsource/yeseva-one/files/yeseva-one-cyrillic-400-normal.woff2?url";
import latin from "@fontsource/yeseva-one/files/yeseva-one-latin-400-normal.woff2?url";

/** What lies over the clips: the logo with the closing words and, for the promo cut, the captions. `render.mjs` shoots any frame on demand. */
const FPS = 24;
const WORDS = "Звезда погасла. Ночной трамвай ещё ходит.";
const W = innerWidth;
const H = innerHeight;

const logo = new Image();
logo.src = logoUrl;
await logo.decode();
for (const [name, url] of [["Title", cyrillic], ["TitleLatin", latin]]) document.fonts.add(await new FontFace(name, `url(${url})`).load());

const lengths = plan.scenes.map((s) => s.to - s.from + ("hold" in s && s.hold ? s.hold : 0));
const total = lengths.reduce((a, b) => a + b, 0);
/** The second when the name begins to light up. */
const wakes = total - lengths[lengths.length - 1] + plan.logo;

const out = document.getElementById("out") as HTMLCanvasElement;
out.width = W;
out.height = H;
const ctx = out.getContext("2d")!;
const lit = Object.assign(document.createElement("canvas"), { width: logo.width, height: logo.height });
const litCtx = lit.getContext("2d")!;
const png = (c: HTMLCanvasElement) => c.toDataURL("image/png").split(",")[1];

/** The name lights up from its middle, from the star that woke behind it. */
function title(n: number) {
  ctx.clearRect(0, 0, W, H);
  const wake = n / FPS - wakes;
  if (wake > 0) {
    const h = H * 0.7;
    const w = (h * logo.width) / logo.height;
    const cy = H * 0.45;
    // Where the star woke in the ring.
    const star = H * 0.6;
    // The picture steps back a little so that the name stands out.
    const shade = ctx.createRadialGradient(W / 2, cy, 0, W / 2, cy, w * 0.75);
    shade.addColorStop(0, `rgb(7 10 28 / ${0.5 * smoothstep(0, 1.6, wake)})`);
    shade.addColorStop(1, "rgb(7 10 28 / 0)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);
    const reach = logo.width * 0.85 * smoothstep(0, 1.7, wake);
    const g = litCtx.createRadialGradient(logo.width / 2, logo.height * 0.7, Math.max(0, reach - 320), logo.width / 2, logo.height * 0.7, Math.max(1, reach));
    g.addColorStop(0, "#000");
    g.addColorStop(1, wake > 1.7 ? "#000" : "transparent");
    litCtx.globalCompositeOperation = "copy";
    litCtx.fillStyle = g;
    litCtx.fillRect(0, 0, logo.width, logo.height);
    litCtx.globalCompositeOperation = "source-in";
    litCtx.drawImage(logo, 0, 0);
    ctx.save();
    ctx.shadowColor = "rgb(6 9 26 / 0.8)";
    ctx.shadowBlur = 26;
    const z = lerp(1.05, 1, 1 - Math.exp(-wake * 2.4)) + wake * 0.0015;
    ctx.translate(W / 2, cy);
    ctx.scale(z, z);
    ctx.drawImage(lit, -w / 2, -h / 2, w, h);
    ctx.restore();
    const flash = smoothstep(0, 0.12, wake) * Math.exp(-wake * 2.1);
    const r = W * (0.12 + 0.3 * clamp01(wake));
    const glow = ctx.createRadialGradient(W / 2, star, 0, W / 2, star, r);
    glow.addColorStop(0, `rgb(255 246 222 / ${flash})`);
    glow.addColorStop(0.08, `rgb(255 220 150 / ${flash * 0.85})`);
    glow.addColorStop(0.3, `rgb(255 158 62 / ${flash * 0.38})`);
    glow.addColorStop(1, "rgb(255 120 40 / 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
  }
  const said = smoothstep(plan.words, plan.words + 0.9, wake + plan.logo);
  if (said > 0) {
    ctx.save();
    ctx.globalAlpha = said;
    const g = ctx.createLinearGradient(0, H * 0.76, 0, H);
    g.addColorStop(0, "rgb(8 11 26 / 0)");
    g.addColorStop(1, "rgb(8 11 26 / 0.8)");
    ctx.fillStyle = g;
    ctx.fillRect(0, H * 0.76, W, H * 0.24);
    ctx.font = `${H * 0.05}px Title, TitleLatin`;
    ctx.textAlign = "center";
    ctx.fillStyle = "#f6ead2";
    ctx.shadowColor = "rgb(6 9 20 / 0.95)";
    ctx.shadowBlur = H * 0.02;
    ctx.fillText(WORDS, W / 2, H * 0.9);
    ctx.restore();
  }
  return png(out);
}

const strip = Object.assign(document.createElement("canvas"), { width: 1920, height: 132 });
let spoken: { from: number; dust: DustText } | undefined;
/** The words over one frame of the promo cut, in the same star dust as in the game. */
function caption(n: number) {
  const now = n / FPS;
  const g = strip.getContext("2d")!;
  g.clearRect(0, 0, strip.width, strip.height);
  const line = INTRO.find((c) => now >= c.from && now < c.to);
  if (line) {
    if (spoken?.from !== line.from) spoken = { from: line.from, dust: new DustText({ width: strip.width, height: strip.height, size: 40, font: "Title, TitleLatin" }, line.text, line.who && SPEAKERS[line.who]) };
    spoken.dust.draw(g, now - line.from, line.to - now);
  }
  return png(strip);
}

Object.assign(window, { film: { title, caption, first: Math.round(wakes * FPS), frames: Math.round(total * FPS), captions: INTRO } });
