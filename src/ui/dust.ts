import { clamp01, smoothstep } from "@/game/core/util";

/** Seconds a line takes to gather out of star dust and to fall back into it. */
export const DUST = { gather: 1.1, scatter: 1.15 };

export interface DustStyle {
  /** The size of the strip and of the letters, in pixels of the canvas. */
  width: number;
  height: number;
  size: number;
  font: string;
}

interface Grain { x: number; y: number; dx: number; dy: number; bend: number; at: number; r: number; warm: boolean }

const PAPER = "#f4ecde";
const AMBER = "#ffb45c";

const canvas = (width: number, height: number) => Object.assign(document.createElement("canvas"), { width, height });

let sprites: HTMLCanvasElement[] | undefined;
/** Two soft specks of light, a white one and a golden one. */
const specks = () => (sprites ??= ["255 244 220", "255 196 112"].map((c) => {
  const s = canvas(32, 32);
  const g = s.getContext("2d")!;
  const glow = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  glow.addColorStop(0, `rgb(${c})`);
  glow.addColorStop(0.18, `rgb(${c} / 0.75)`);
  glow.addColorStop(0.45, `rgb(${c} / 0.16)`);
  glow.addColorStop(1, `rgb(${c} / 0)`);
  g.fillStyle = glow;
  g.fillRect(0, 0, 32, 32);
  return s;
}));

function wrap(g: CanvasRenderingContext2D, text: string, room: number) {
  const rows = [""];
  for (const word of text.split(" ")) {
    const longer = `${rows.at(-1)} ${word}`.trim();
    if (rows.at(-1) && g.measureText(longer).width > room) rows.push(word);
    else rows[rows.length - 1] = longer;
  }
  return rows;
}

/** One line of the film. The same moment always gives the same picture, so the game and the promo cut show the same dust. */
export class DustText {
  private readonly ink: HTMLCanvasElement;
  private readonly sheet: HTMLCanvasElement;
  private readonly grains: Grain[] = [];
  private readonly left: number;
  private readonly span: number;

  constructor(private readonly style: DustStyle, text: string, name?: string) {
    const { width, height, size, font } = style;
    this.ink = canvas(width, height);
    this.sheet = canvas(width, height);
    const g = this.ink.getContext("2d", { willReadFrequently: true })!;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = `400 ${size}px ${font}`;
    const rows = wrap(g, text, width * 0.88).map((row) => ({ row, size, color: PAPER }));
    if (name) rows.unshift({ row: name, size: size * 0.68, color: AMBER });
    const tall = rows.reduce((sum, r) => sum + r.size * 1.2, 0);
    let y = (height - tall) / 2;
    let widest = 0;
    for (const r of rows) {
      g.font = `400 ${r.size}px ${font}`;
      g.fillStyle = r.color;
      g.fillText(r.row, width / 2, y + r.size * 0.6);
      widest = Math.max(widest, g.measureText(r.row).width);
      y += r.size * 1.2;
    }
    this.left = (width - widest) / 2;
    this.span = Math.max(1, widest);
    this.scatterGrains(g);
    // The dark behind the letters keeps them readable over a bright picture.
    const words = canvas(width, height);
    words.getContext("2d")!.drawImage(this.ink, 0, 0);
    g.clearRect(0, 0, width, height);
    g.shadowColor = "#000";
    for (const blur of [0.5, 0.2]) {
      g.shadowBlur = size * blur;
      g.drawImage(words, 0, 0);
    }
  }

  private scatterGrains(g: CanvasRenderingContext2D) {
    const { width, height, size } = this.style;
    const { data } = g.getImageData(0, 0, width, height);
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const step = Math.max(2, Math.round(size / 11));
    for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
      if (data[(y * width + x) * 4 + 3] < 130 || random() > 0.55) continue;
      const far = size * (0.35 + 1.1 * random() ** 2);
      const turn = -0.45 + (random() - 0.5) * 1.9;
      this.grains.push({
        x, y, dx: Math.cos(turn) * far, dy: Math.sin(turn) * far, bend: (random() - 0.5) * size * 0.5,
        at: ((x - this.left) / this.span) * 0.55 + random() * 0.12, r: size * (0.05 + 0.11 * random() ** 3), warm: random() < 0.4,
      });
    }
  }

  /** `age`: seconds since the line began, `rest`: seconds until it is gone. */
  draw(g: CanvasRenderingContext2D, age: number, rest: number) {
    const { width, height } = this.style;
    g.clearRect(0, 0, width, height);
    if (age < 0 || rest < 0) return;
    const come = age / DUST.gather;
    const go = 1 - rest / DUST.scatter;
    if (come >= 1 && go <= 0) {
      g.drawImage(this.ink, 0, 0);
      return;
    }
    const leaving = go > 0;
    const k = clamp01(leaving ? go : come);
    // The letters open and close with a soft edge that runs along the line.
    const s = this.sheet.getContext("2d")!;
    s.globalCompositeOperation = "copy";
    s.drawImage(this.ink, 0, 0);
    s.globalCompositeOperation = "destination-in";
    const edge = leaving ? k * 1.6 - 0.3 : k * 1.75 - 0.75;
    const mask = s.createLinearGradient(this.left + this.span * edge, 0, this.left + this.span * (edge + 0.35), 0);
    mask.addColorStop(0, leaving ? "transparent" : "#000");
    mask.addColorStop(1, leaving ? "#000" : "transparent");
    s.fillStyle = mask;
    s.fillRect(0, 0, width, height);
    g.drawImage(this.sheet, 0, 0);

    g.save();
    g.globalCompositeOperation = "lighter";
    const [white, gold] = specks();
    for (const p of this.grains) {
      const t = leaving ? (k - 0.02 - p.at) / 0.34 : (k - p.at * 0.9) / 0.4;
      if (t <= 0 || t >= 1) continue;
      // How far the grain is from its letter: it comes from the left below and leaves to the right above.
      const off = leaving ? t ** 1.5 : -((1 - t) ** 2);
      const swing = Math.sin(off * Math.PI) * p.bend;
      const light = leaving ? smoothstep(0, 0.12, t) * (1 - t * t) : smoothstep(0, 0.45, t) * (1 - smoothstep(0.75, 1, t));
      const r = p.r * (leaving ? 1.35 - 0.6 * t : 0.75 + 0.5 * t) * 2;
      g.globalAlpha = light * 0.85;
      g.drawImage(p.warm ? gold : white, p.x + p.dx * off - r, p.y + p.dy * off + swing - r, r * 2, r * 2);
    }
    g.restore();
  }
}
