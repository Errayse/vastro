import * as THREE from "three";
import { clamp, clamp01, type V3 } from "../core/util";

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
  icon: "beacon" | "gate" | "tram" | "down" | "chest" | "altar" | "well" | "mate" | "nest";
  clampEdge: boolean;
  progress?: number;
  maxDist?: number;
}

const FONT = "'Golos Text', system-ui, sans-serif";

/** Canvas layer for everything that moves with the world: crosshair, damage numbers, markers. */
export class Overlay {
  private readonly ctx: CanvasRenderingContext2D;
  private nums: Num[] = [];
  private hit = 0;
  private hitCrit = false;
  private killT = 0;
  private hurts: { a: number; t: number }[] = [];
  private readonly v = new THREE.Vector3();
  private w = 0;
  private h = 0;
  private dpr = 1;
  spread = 0;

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
    this.canvas.width = this.w * this.dpr;
    this.canvas.height = this.h * this.dpr;
  }

  number(p: V3, dmg: number, crit: boolean, color: string, key: number) {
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
  hitmark(crit: boolean) {
    this.hit = 1;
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

  draw(dt: number, cam: THREE.PerspectiveCamera, o: { crosshair: boolean; markers: Marker[]; yaw: number; charge: number; spread: number; hookReady: boolean; hookAim: boolean }) {
    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    c.textAlign = "center";
    c.textBaseline = "middle";
    this.markers(cam, o.markers);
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
  }

  private crosshair(dt: number, cx: number, cy: number, o: { charge: number; spread: number; hookReady: boolean; hookAim: boolean }) {
    const c = this.ctx;
    this.spread += (o.spread - this.spread) * (1 - Math.exp(-18 * dt));
    const g = 5 + this.spread * 420;
    c.lineCap = "round";
    const lines = (color: string, w: number) => {
      c.strokeStyle = color;
      c.lineWidth = w;
      c.beginPath();
      for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        c.moveTo(cx + x * g, cy + y * g);
        c.lineTo(cx + x * (g + 6), cy + y * (g + 6));
      }
      c.stroke();
    };
    lines("rgba(6,18,30,.65)", 4.5);
    lines("#fff6e2", 2);
    c.fillStyle = "#fff6e2";
    c.beginPath();
    c.arc(cx, cy, 1.5, 0, 7);
    c.fill();
    if (o.hookReady && o.hookAim) {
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
      c.strokeStyle = k ? "#ff5c8a" : this.hitCrit ? "#ffd35c" : "#ffffff";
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

  private markers(cam: THREE.PerspectiveCamera, list: Marker[]) {
    const c = this.ctx;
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
      }
      const near = Math.hypot(x - this.w / 2, y - this.h / 2) < 90;
      c.globalAlpha = near ? 0.4 : 0.95;
      c.save();
      c.translate(x, y);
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
      this.glyph(m.icon, x, y);
      if (m.progress !== undefined && m.progress > 0) {
        c.beginPath();
        c.lineWidth = 4;
        c.arc(x, y, 22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * m.progress);
        c.stroke();
      }
      const label = m.icon === "mate" ? m.label : `${m.label ? `${m.label}  ` : ""}${Math.round(s.dist)} м`;
      c.font = `600 13px ${FONT}`;
      c.lineWidth = 3;
      c.strokeStyle = "rgba(8,12,28,.7)";
      const ly = m.icon === "mate" ? y - 17 : y + 31;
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
      case "mate":
        break;
      default: {
        const never: never = i;
        throw new Error(String(never));
      }
    }
  }
}
