import * as THREE from "three";
import { clamp, clamp01, type V3 } from "../core/util";
import type { Aiming } from "./aim";
import type { ChartImage } from "./chart";

interface Num {
  p: V3;
  text: string;
  color: string;
  size: number;
  t: number;
  life: number;
  vx: number;
  key: number;
  sum: number;
  crit: boolean;
}
export interface Marker {
  p: V3;
  label: string;
  color: string;
  icon: "beacon" | "gate" | "tram" | "down" | "chest" | "altar" | "well" | "mate" | "nest" | "quest" | "goal" | "mailbox" | "shrine" | "font" | "rift" | "bot" | "hearth" | "stash" | "cave" | "haven";
  clampEdge: boolean;
  progress?: number;
  maxDist?: number;
  /** One of many that stand close together: small, and only one of them at a time says its name. */
  quiet?: boolean;
}
/** Which of the quiet markers says its name: the one looked at, or else the one within arm's reach. */
export function named(list: readonly { off: number; dist: number }[], reach: number): number {
  let best = -1;
  for (const [i, m] of list.entries()) if (m.off < reach && (best < 0 || m.off < list[best].off)) best = i;
  if (best < 0) for (const [i, m] of list.entries()) if (m.dist < 7 && (best < 0 || m.dist < list[best].dist)) best = i;
  return best;
}

export interface ChartMark {
  x: number;
  z: number;
  color: string;
  icon: Marker["icon"];
  label: string;
  /** Kept on the rim of the small map when it is out of its view. */
  major: boolean;
  yaw?: number;
}
export interface Chart {
  map: ChartImage;
  x: number;
  z: number;
  yaw: number;
  marks: ChartMark[];
  foes: { x: number; z: number; big: boolean }[];
  title: string;
  sub: string;
  open: boolean;
}
/** Metres across the small map, from its centre to its rim. */
const NEAR = 46;

const FONT = "'Golos Text', system-ui, sans-serif";

/** Canvas layer for everything that moves with the world: crosshair, damage numbers, markers. */
/** A name over a foe. */
export interface Plate { p: V3; name: string; color: string; hp: number; rank: number; traits: string }

export class Overlay {
  private readonly ctx: CanvasRenderingContext2D;
  private nums: Num[] = [];
  private hit = 0;
  private hitCrit = false;
  private hitDull = false;
  private killT = 0;
  private hurts: { a: number; t: number }[] = [];
  private readonly v = new THREE.Vector3();
  private w = 0;
  private h = 0;
  private dpr = 1;
  spread = 0;
  /** The player's taste, from the settings. */
  aim = { color: "#fff6e2", size: 1 };
  showNumbers = true;
  private rem = 16;
  private openK = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const c = canvas.getContext("2d");
    if (!c) throw new Error("Canvas 2D is unavailable");
    this.ctx = c;
    this.resize();
  }
  resize() {
    this.dpr = Math.min(window.devicePixelRatio, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    this.canvas.width = this.w * this.dpr;
    this.canvas.height = this.h * this.dpr;
  }

  number(p: V3, dmg: number, crit: boolean, color: string, key: number) {
    if (!this.showNumbers) return;
    // Rapid hits on one target merge, otherwise an SMG buries the screen in digits.
    const old = this.nums.find((n) => n.key === key && n.t < 0.22 && n.crit === crit && key >= 0);
    if (old) {
      old.sum += dmg;
      old.text = String(Math.round(old.sum));
      old.p = { ...p };
      old.t = Math.min(old.t, 0.06);
      return;
    }
    this.nums.push({
      p: { x: p.x + (Math.random() - 0.5) * 0.7, y: p.y + 0.4 + Math.random() * 0.4, z: p.z + (Math.random() - 0.5) * 0.7 },
      text: String(Math.round(dmg)), sum: dmg, color, crit, size: crit ? 27 : 19, t: 0, life: crit ? 0.95 : 0.7, vx: (Math.random() - 0.5) * 50, key,
    });
    if (this.nums.length > 70) this.nums.shift();
  }
  word(p: V3, text: string, color: string) {
    this.nums.push({ p: { ...p, y: p.y + 1.2 }, text, color, crit: true, size: 21, t: 0, life: 1.1, vx: 0, key: -1, sum: 0 });
  }
  /** `dull`: the blow landed, but a shell or a ward took most of it. */
  hitmark(crit: boolean, dull = false) {
    this.hit = 1;
    this.hitDull = dull;
    this.hitCrit = crit;
  }
  kill() {
    this.killT = 1;
  }
  hurtFrom(angle: number) {
    this.hurts.push({ a: angle, t: 1 });
    if (this.hurts.length > 6) this.hurts.shift();
  }
  clear() {
    this.nums = [];
    this.hurts = [];
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private project(p: V3, cam: THREE.PerspectiveCamera) {
    this.v.set(p.x, p.y, p.z).applyMatrix4(cam.matrixWorldInverse);
    const behind = this.v.z > -0.1;
    const dist = this.v.length();
    this.v.applyMatrix4(cam.projectionMatrix);
    let x = this.v.x;
    let y = this.v.y;
    if (behind) {
      x = -x;
      y = -y;
    }
    return { x: (x * 0.5 + 0.5) * this.w, y: (-y * 0.5 + 0.5) * this.h, behind, dist };
  }

  draw(dt: number, cam: THREE.PerspectiveCamera, o: { plates?: readonly Plate[]; crosshair: boolean; markers: Marker[]; yaw: number; charge: number; spread: number; mark: boolean; chart: Chart | null; aiming?: Aiming; at?: { x: number; y: number } }) {
    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    c.textAlign = "center";
    c.textBaseline = "middle";
    if (o.crosshair && o.aiming?.eye === "scope" && o.aiming.k > 0.7) this.scope(clamp01((o.aiming.k - 0.7) / 0.25), o.at);
    this.markers(cam, o.markers);
    this.plates(cam, o.plates ?? []);
    this.numbers(dt, cam);
    const cx = this.w / 2;
    const cy = this.h / 2;
    if (o.crosshair) this.crosshair(dt, cx, cy, o);
    for (const h of this.hurts) {
      h.t -= dt * 0.9;
      const a = h.a - o.yaw;
      c.save();
      c.translate(cx, cy);
      c.rotate(-a);
      c.globalAlpha = clamp01(h.t) * 0.9;
      c.strokeStyle = "#ff4d6d";
      c.lineWidth = 7;
      c.lineCap = "round";
      c.beginPath();
      c.arc(0, 0, Math.min(this.w, this.h) * 0.19, -Math.PI / 2 - 0.26, -Math.PI / 2 + 0.26);
      c.stroke();
      c.restore();
    }
    this.hurts = this.hurts.filter((h) => h.t > 0);
    c.globalAlpha = 1;
    if (o.chart) {
      this.small(o.chart);
      this.openK += ((o.chart.open ? 1 : 0) - this.openK) * (1 - Math.exp(-16 * Math.max(dt, 0.008)));
      if (this.openK > 0.01) this.big(o.chart, this.openK);
    }
  }

  private dot(m: ChartMark, x: number, y: number, r: number) {
    const c = this.ctx;
    c.fillStyle = "rgba(9,16,32,.86)";
    c.strokeStyle = m.color;
    c.lineWidth = 1.6;
    c.beginPath();
    c.arc(x, y, r, 0, 7);
    c.fill();
    c.stroke();
    if (m.icon === "mate" || m.icon === "goal") {
      c.fillStyle = m.color;
      c.beginPath();
      c.arc(x, y, r * 0.55, 0, 7);
      c.fill();
      return;
    }
    c.save();
    c.translate(x, y);
    c.scale(r / 10.5, r / 10.5);
    c.fillStyle = c.strokeStyle = m.color;
    c.lineWidth = 2;
    this.glyph(m.icon, 0, 0);
    c.restore();
  }

  private arrow(x: number, y: number, a: number, s: number) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.rotate(a);
    c.beginPath();
    c.moveTo(0, -s);
    c.lineTo(s * 0.72, s * 0.8);
    c.lineTo(0, s * 0.42);
    c.lineTo(-s * 0.72, s * 0.8);
    c.closePath();
    c.fillStyle = "#fff6e2";
    c.strokeStyle = "rgba(8,12,28,.9)";
    c.lineWidth = 2;
    c.fill();
    c.stroke();
    c.restore();
  }

  /** The small map turns with the player. */
  private small(m: Chart) {
    const c = this.ctx;
    const R = 5.6 * this.rem;
    const cx = this.w - 1.8 * this.rem - R;
    const cy = 1.5 * this.rem + R;
    const k = R / NEAR;
    const me = m.map.at(m.x, m.z);
    c.save();
    c.beginPath();
    c.arc(cx, cy, R, 0, 7);
    c.fillStyle = "rgba(9,16,32,.6)";
    c.fill();
    c.clip();
    c.translate(cx, cy);
    c.rotate(m.yaw);
    const px = m.map.per;
    c.scale(k / px, k / px);
    c.globalAlpha = 0.92;
    c.drawImage(m.map.img, -me.x, -me.y);
    c.restore();
    c.globalAlpha = 1;
    // A blue rail between two gold lines, like every bar of the interface.
    for (const [r, w, ink] of [[R + 3, 7, "#8a5c33"], [R + 2.5, 5, "#163b85"], [R, 2, "#e9c48a"]] as const) {
      c.strokeStyle = ink;
      c.lineWidth = w;
      c.beginPath();
      c.arc(cx, cy, r, 0, 7);
      c.stroke();
    }
    const cs = Math.cos(m.yaw);
    const sn = Math.sin(m.yaw);
    const place = (x: number, z: number) => {
      const dx = (m.x - x) * k;
      const dz = (m.z - z) * k;
      return { x: dx * cs - dz * sn, y: dx * sn + dz * cs };
    };
    c.fillStyle = "#ff5470";
    for (const f of m.foes) {
      const p = place(f.x, f.z);
      if (Math.hypot(p.x, p.y) > R - 4) continue;
      c.beginPath();
      c.arc(cx + p.x, cy + p.y, f.big ? 4 : 2.2, 0, 7);
      c.fill();
    }
    for (const q of m.marks) {
      const p = place(q.x, q.z);
      const d = Math.hypot(p.x, p.y);
      const lim = R - 2;
      if (d > lim && !q.major) continue;
      const f = d > lim ? lim / d : 1;
      this.dot(q, cx + p.x * f, cy + p.y * f, 0.52 * this.rem * (q.icon === "mate" ? 0.75 : 1));
    }
    this.arrow(cx, cy, 0, 0.55 * this.rem);
  }

  /** The whole island on one sheet; the fight goes on behind it. */
  private big(m: Chart, k: number) {
    const c = this.ctx;
    // The island takes the middle of the chart, so the empty rim may leave the sheet.
    const side = Math.min(this.w * 0.8, this.h * 1.12);
    const x0 = (this.w - side) / 2;
    const y0 = (this.h - side) / 2 + 1.8 * this.rem;
    const s = side / m.map.side;
    c.save();
    c.globalAlpha = k;
    c.fillStyle = "rgba(8,12,26,.72)";
    c.fillRect(0, 0, this.w, this.h);
    c.translate(this.w / 2, this.h / 2);
    c.scale(0.96 + 0.04 * k, 0.96 + 0.04 * k);
    c.translate(-this.w / 2, -this.h / 2);
    c.drawImage(m.map.img, x0, y0, side, side);
    c.textAlign = "center";
    c.fillStyle = "#f4ecde";
    c.font = `400 ${2 * this.rem}px ${getComputedStyle(document.documentElement).getPropertyValue("--font-display") || "Georgia"}, Georgia, serif`;
    c.fillText(m.title, this.w / 2, 2.6 * this.rem);
    c.font = `400 ${0.95 * this.rem}px ${FONT}`;
    c.fillStyle = "#b9bfd0";
    c.fillText(m.sub, this.w / 2, 4.5 * this.rem);
    for (const f of m.foes) {
      if (!f.big) continue;
      const p = m.map.at(f.x, f.z);
      c.fillStyle = "#ff5470";
      c.beginPath();
      c.arc(x0 + p.x * s, y0 + p.y * s, 4, 0, 7);
      c.fill();
    }
    for (const q of m.marks) {
      const p = m.map.at(q.x, q.z);
      const x = x0 + p.x * s;
      const y = y0 + p.y * s;
      const r = 0.72 * this.rem * (q.icon === "mate" || q.icon === "goal" ? 0.6 : 1);
      this.dot(q, x, y, r);
      if (!q.label) continue;
      c.font = `600 ${0.88 * this.rem}px ${FONT}`;
      c.lineWidth = 4;
      c.lineJoin = "round";
      c.strokeStyle = "rgba(8,12,28,.85)";
      c.strokeText(q.label, x, y + r + 0.8 * this.rem);
      c.fillStyle = "#fff6e2";
      c.fillText(q.label, x, y + r + 0.8 * this.rem);
    }
    const p = m.map.at(m.x, m.z);
    this.arrow(x0 + p.x * s, y0 + p.y * s, -m.yaw, 0.85 * this.rem);
    c.restore();
  }

  /** The spyglass: a round picture in a brass rim, everything else is dark. */
  private scope(k: number, at = { x: 0, y: 0 }) {
    const c = this.ctx;
    // The tube lags behind the shot a little, the cross always shows where it goes.
    const x = this.w / 2 + (at.x * this.w) / 2;
    const y = this.h / 2 - (at.y * this.h) / 2;
    const R = Math.min(this.w, this.h) * 0.43;
    const mx = this.w / 2 + (x - this.w / 2) * 0.4;
    const my = this.h / 2 + (y - this.h / 2) * 0.4;
    c.globalAlpha = k;
    c.fillStyle = "#070a12";
    c.beginPath();
    c.rect(0, 0, this.w, this.h);
    c.arc(mx, my, R, 0, Math.PI * 2, true);
    c.fill();
    for (const [r, w, ink] of [[R + 5, 12, "#5d3b1e"], [R + 4, 7, "#c08b4a"], [R, 1.5, "#ffe2a8"]] as const) {
      c.strokeStyle = ink;
      c.lineWidth = w;
      c.beginPath();
      c.arc(mx, my, r, 0, Math.PI * 2);
      c.stroke();
    }
    c.strokeStyle = "rgba(10,14,24,.8)";
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      for (const [from, to, w] of [[R * 0.04, R * 0.5, 1.2], [R * 0.5, R * 0.93, 4]]) {
        c.lineWidth = w;
        c.beginPath();
        c.moveTo(x + dx * from, y + dy * from);
        c.lineTo(x + dx * to, y + dy * to);
        c.stroke();
      }
    }
    c.fillStyle = "#ff5a48";
    c.beginPath();
    c.arc(x, y, 1.8, 0, 7);
    c.fill();
    c.globalAlpha = 1;
  }

  private crosshair(dt: number, cx: number, cy: number, o: { charge: number; spread: number; mark: boolean; aiming?: Aiming; at?: { x: number; y: number } }) {
    const c = this.ctx;
    this.spread += (o.spread - this.spread) * (1 - Math.exp(-18 * dt));
    const { color: ink, size } = this.aim;
    const g = 5 * size + this.spread * 420;
    const len = 6 * size;
    c.lineCap = "round";
    const lines = (color: string, w: number) => {
      c.strokeStyle = color;
      c.lineWidth = w;
      c.beginPath();
      for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        c.moveTo(cx + x * g, cy + y * g);
        c.lineTo(cx + x * (g + len), cy + y * (g + len));
      }
      c.stroke();
    };
    // At the eye the sight itself shows where the shot goes: the lines on the glass step aside.
    const free = 1 - clamp01((o.aiming?.k ?? 0) * 1.6);
    c.globalAlpha = free;
    if (free > 0.02) {
      lines("rgba(6,18,30,.65)", 2.5 + 2 * size);
      lines(ink, 2 * size);
    }
    // Open sights keep the point: a doll's front sight is too thick to aim small.
    c.globalAlpha = o.aiming && o.aiming.eye !== "iron" ? free : 1;
    c.fillStyle = ink;
    c.beginPath();
    c.arc(cx, cy, 1.5 * size, 0, 7);
    c.fill();
    c.globalAlpha = 1;
    if (o.mark) {
      c.strokeStyle = "rgba(120,240,220,.85)";
      c.lineWidth = 2;
      for (const s of [-1, 1]) {
        c.beginPath();
        c.arc(cx, cy, 21, s > 0 ? -0.5 : Math.PI - 0.5, s > 0 ? 0.5 : Math.PI + 0.5);
        c.stroke();
      }
    }
    if (o.charge > 0) {
      c.strokeStyle = "#7ef0ff";
      c.lineWidth = 3;
      c.beginPath();
      c.arc(cx, cy, 26, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * o.charge);
      c.stroke();
    }
    this.hit = Math.max(0, this.hit - dt * 7);
    this.killT = Math.max(0, this.killT - dt * 3.6);
    if (this.hit > 0 || this.killT > 0) {
      const k = this.killT > 0;
      const s = k ? 9 + (1 - this.killT) * 7 : 7 + this.hit * 3;
      c.globalAlpha = k ? this.killT : this.hit;
      c.strokeStyle = k ? "#ff5c8a" : this.hitDull ? "#9aa6b8" : this.hitCrit ? "#ffd35c" : "#ffffff";
      c.lineWidth = k ? 3.4 : 2.4;
      c.beginPath();
      for (const [x, y] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        c.moveTo(cx + x * s, cy + y * s);
        c.lineTo(cx + x * (s + (k ? 10 : 7)), cy + y * (s + (k ? 10 : 7)));
      }
      c.stroke();
      c.globalAlpha = 1;
    }
  }

  private numbers(dt: number, cam: THREE.PerspectiveCamera) {
    const c = this.ctx;
    for (const n of this.nums) {
      n.t += dt;
      const s = this.project(n.p, cam);
      if (s.behind) continue;
      const k = n.t / n.life;
      const pop = n.t < 0.09 ? 0.6 + (n.t / 0.09) * 0.75 : 1.35 - Math.min((n.t - 0.09) / 0.12, 1) * 0.35;
      c.globalAlpha = clamp01((1 - k) * 2.4);
      c.font = `800 ${n.size * pop * clamp(1.15 - s.dist / 90, 0.7, 1.1)}px ${FONT}`;
      const x = s.x + n.vx * n.t;
      const y = s.y - 58 * n.t + 38 * n.t * n.t;
      c.lineJoin = "round";
      c.lineWidth = 4;
      c.strokeStyle = "rgba(8,12,28,.75)";
      c.strokeText(n.text, x, y);
      c.fillStyle = n.color;
      c.fillText(n.text, x, y);
    }
    this.nums = this.nums.filter((n) => n.t < n.life);
    c.globalAlpha = 1;
  }

  /** The marked show a plate only near the crosshair; the rare and the named always do, with all that hangs on them. */
  private plates(cam: THREE.PerspectiveCamera, list: readonly Plate[]) {
    const c = this.ctx;
    for (const m of list) {
      const s = this.project(m.p, cam);
      if (s.behind || s.x < 0 || s.x > this.w || s.y < 0 || s.y > this.h) continue;
      const near = Math.hypot(s.x - this.w / 2, s.y - this.h / 2) < this.h * 0.24;
      if (m.rank === 1 && !near) continue;
      const k = m.rank === 3 ? 1.25 : m.rank === 2 ? 1 : 0.85;
      const w = 92 * k;
      const text = (t: string, y: number, size: number, ink: string) => {
        c.font = `700 ${Math.round(size * k)}px ${FONT}`;
        c.lineWidth = 3;
        c.strokeStyle = "rgba(8,12,28,.8)";
        c.strokeText(t, s.x, y);
        c.fillStyle = ink;
        c.fillText(t, s.x, y);
      };
      c.globalAlpha = near ? 1 : 0.8;
      c.fillStyle = "rgba(8,12,28,.75)";
      c.fillRect(s.x - w / 2 - 2, s.y - 4, w + 4, 8);
      c.fillStyle = m.color;
      c.fillRect(s.x - w / 2, s.y - 2, w * clamp01(m.hp), 4);
      if (near || s.dist < 20) text(m.traits, s.y - 13, 12, "#fff6e2");
      text(m.name, s.y - (near || s.dist < 20 ? 29 : 14), 15, m.color);
    }
    c.globalAlpha = 1;
  }

  private markers(cam: THREE.PerspectiveCamera, list: Marker[]) {
    const c = this.ctx;
    // The corner under the small map belongs to the task list.
    const edge = { x: this.w - 20 * this.rem, y: 26 * this.rem };
    const parked: { x: number; y: number }[] = [];
    const quiet = list.filter((m) => m.quiet).map((m) => ({ m, s: this.project(m.p, cam) }))
      .filter(({ m, s }) => !s.behind && s.x > 0 && s.x < this.w && s.y > 0 && s.y < this.h && s.dist <= (m.maxDist ?? Infinity));
    const told = quiet[named(quiet.map(({ s }) => ({ off: Math.hypot(s.x - this.w / 2, s.y - this.h / 2), dist: s.dist })), this.h * 0.2)]?.m;
    for (const m of list) {
      const s = this.project(m.p, cam);
      if (m.maxDist && s.dist > m.maxDist) continue;
      const pad = 56;
      let { x, y } = s;
      const off = s.behind || x < pad || x > this.w - pad || y < pad || y > this.h - pad;
      if (off) {
        if (!m.clampEdge) continue;
        const dx = x - this.w / 2;
        const dy = y - this.h / 2;
        const k = Math.min((this.w / 2 - pad) / Math.max(Math.abs(dx), 1), (this.h / 2 - pad) / Math.max(Math.abs(dy), 1));
        const f = s.behind ? k : Math.min(k, 1);
        x = this.w / 2 + dx * f;
        y = this.h / 2 + dy * f;
        if (x > edge.x && y < edge.y) y = edge.y;
        for (const q of parked) if (Math.abs(q.x - x) < 34 && Math.abs(q.y - y) < 46) y = q.y + 46;
        if (y > this.h - 170 && x > edge.x) continue;
        if (y > this.h - 20) continue;
        parked.push({ x, y });
      }
      const near = Math.hypot(x - this.w / 2, y - this.h / 2) < 90;
      const under = !off && x > edge.x && y < edge.y;
      const small = m.quiet && m !== told;
      c.globalAlpha = under ? 0.25 : small ? 0.85 : near && !m.quiet ? 0.4 : 0.95;
      c.save();
      c.translate(x, y);
      if (small) c.scale(0.65, 0.65);
      c.save();
      c.rotate(Math.PI / 4);
      c.fillStyle = "rgba(9,18,36,.72)";
      c.strokeStyle = m.color;
      c.lineWidth = 2;
      const r = m.icon === "mate" ? 5 : 11;
      c.beginPath();
      c.rect(-r, -r, r * 2, r * 2);
      c.fill();
      c.stroke();
      c.restore();
      c.strokeStyle = c.fillStyle = m.color;
      c.lineWidth = 2;
      this.glyph(m.icon, 0, 0);
      c.restore();
      if (m.progress !== undefined && m.progress > 0) {
        c.beginPath();
        c.lineWidth = 4;
        c.arc(x, y, 22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * m.progress);
        c.stroke();
      }
      if (under || small) {
        c.globalAlpha = 1;
        continue;
      }
      const label = m.icon === "mate" ? m.label : `${m.label ? `${m.label}  ` : ""}${Math.round(s.dist)} м`;
      c.font = `600 13px ${FONT}`;
      c.lineWidth = 3;
      c.strokeStyle = "rgba(8,12,28,.7)";
      const ly = m.icon === "mate" ? y - 17 : m.quiet ? y - 21 : y + 31;
      c.strokeText(label, x, ly);
      c.fillStyle = "#fff6e2";
      c.fillText(label, x, ly);
      c.globalAlpha = 1;
    }
  }

  private glyph(i: Marker["icon"], x: number, y: number) {
    const c = this.ctx;
    c.beginPath();
    switch (i) {
      case "beacon":
        c.moveTo(x - 3, y + 6); c.lineTo(x - 2, y - 3); c.lineTo(x + 2, y - 3); c.lineTo(x + 3, y + 6); c.closePath(); c.fill();
        c.beginPath(); c.arc(x, y - 5, 2.6, 0, 7); c.fill();
        break;
      case "gate":
        c.arc(x, y, 5.5, 0, 7); c.stroke(); c.beginPath(); c.arc(x, y, 2, 0, 7); c.fill();
        break;
      case "tram":
        c.rect(x - 6, y - 4, 12, 7); c.stroke(); c.beginPath(); c.moveTo(x - 6, y + 6); c.lineTo(x + 6, y + 6); c.stroke();
        break;
      case "down":
        c.moveTo(x, y - 6); c.lineTo(x, y + 6); c.moveTo(x - 6, y); c.lineTo(x + 6, y); c.stroke();
        break;
      case "chest":
        c.rect(x - 6, y - 4, 12, 9); c.moveTo(x - 6, y); c.lineTo(x + 6, y); c.stroke();
        break;
      case "nest":
        c.moveTo(x - 6, y - 5); c.lineTo(x + 6, y + 5); c.moveTo(x + 6, y - 5); c.lineTo(x - 6, y + 5); c.stroke();
        break;
      case "altar":
        c.moveTo(x, y - 6); c.lineTo(x + 5, y + 2); c.lineTo(x, y + 6); c.lineTo(x - 5, y + 2); c.closePath(); c.fill();
        break;
      case "well":
        c.moveTo(x, y - 7); c.quadraticCurveTo(x + 7, y + 3, x, y + 6); c.quadraticCurveTo(x - 7, y + 3, x, y - 7); c.fill();
        break;
      case "quest":
        c.moveTo(x - 1.6, y - 7); c.lineTo(x + 1.6, y - 7); c.lineTo(x + 0.9, y + 1.6); c.lineTo(x - 0.9, y + 1.6); c.closePath(); c.fill();
        c.beginPath(); c.arc(x, y + 5, 1.6, 0, 7); c.fill();
        break;
      case "goal":
        c.arc(x, y, 3.4, 0, 7); c.fill();
        break;
      case "mailbox":
        c.rect(x - 6.5, y - 4.5, 13, 9); c.moveTo(x - 6.5, y - 4.5); c.lineTo(x, y + 1); c.lineTo(x + 6.5, y - 4.5); c.stroke();
        break;
      case "shrine":
        c.moveTo(x, y - 7); c.lineTo(x + 6, y - 1); c.lineTo(x + 2.5, y + 6); c.lineTo(x - 2.5, y + 6); c.lineTo(x - 6, y - 1); c.closePath(); c.stroke();
        c.beginPath(); c.arc(x, y, 1.8, 0, 7); c.fill();
        break;
      case "font":
        c.arc(x, y - 1, 6, 0, Math.PI); c.closePath(); c.moveTo(x, y + 5); c.lineTo(x, y + 7); c.moveTo(x, y - 7); c.lineTo(x, y - 3); c.stroke();
        break;
      case "rift":
        c.arc(x, y - 1, 5, 0.6, 5.6); c.moveTo(x - 3, y + 3); c.lineTo(x, y + 7); c.lineTo(x + 3, y + 3); c.stroke();
        break;
      case "bot":
        c.arc(x, y + 1, 5, 0, 7); c.moveTo(x, y - 4); c.lineTo(x, y - 7); c.stroke();
        c.beginPath(); c.arc(x - 1.8, y, 1.1, 0, 7); c.arc(x + 1.8, y, 1.1, 0, 7); c.fill();
        break;
      case "hearth":
        c.moveTo(x, y - 7); c.quadraticCurveTo(x + 6, y - 1, x + 4, y + 3); c.quadraticCurveTo(x, y + 6, x - 4, y + 3); c.quadraticCurveTo(x - 5, y, x, y - 7); c.fill();
        c.beginPath(); c.moveTo(x - 6, y + 7); c.lineTo(x + 6, y + 7); c.stroke();
        break;
      case "haven":
        c.moveTo(x, y - 7); c.quadraticCurveTo(x + 7, y, x + 4, y + 5); c.lineTo(x - 4, y + 5); c.quadraticCurveTo(x - 7, y, x, y - 7); c.fill();
        break;
      case "stash":
        c.moveTo(x, y - 6); c.lineTo(x + 1.8, y - 1.8); c.lineTo(x + 6, y); c.lineTo(x + 1.8, y + 1.8); c.lineTo(x, y + 6); c.lineTo(x - 1.8, y + 1.8); c.lineTo(x - 6, y); c.lineTo(x - 1.8, y - 1.8); c.closePath(); c.fill();
        break;
      case "cave":
        c.moveTo(x - 6, y + 6); c.lineTo(x - 6, y - 1); c.arc(x, y - 1, 6, Math.PI, 0); c.lineTo(x + 6, y + 6); c.closePath(); c.stroke();
        c.beginPath(); c.moveTo(x - 2.6, y + 1); c.lineTo(x, y + 4.4); c.lineTo(x + 2.6, y + 1); c.stroke();
        break;
      case "mate":
        break;
      default: {
        const never: never = i;
        throw new Error(String(never));
      }
    }
  }
}
