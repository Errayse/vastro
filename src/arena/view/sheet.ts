import * as THREE from "three";
import { clamp01, type V3 } from "../../game/core/util";
import { BUILDINGS, CAMPS, CORE_INFO, CORES, TEAMS, type Side, type Team } from "../data";
import { CELL, cellOf, COLS, HALF_X, HALF_Z, ROWS, type ArenaMap } from "../map";
import { WATER_Y, wayAt } from "../terrain";
import type { LampSnap, WorkSnap } from "../protocol";

const FONT = "'Golos Text', system-ui, sans-serif";
const LAND = 4;
const INK = "rgba(8,12,28,.85)";

export interface Bar {
  p: V3;
  hp: number;
  shield: number;
  color: string;
  name: string;
  level: number;
  width: number;
}
export interface Blip {
  x: number;
  z: number;
  yaw?: number;
  color: string;
  r: number;
}
export interface MapView {
  me: { x: number; z: number; yaw: number };
  team: Team;
  lamps: readonly LampSnap[];
  works: readonly WorkSnap[];
  camps: readonly (readonly [number, number])[];
  drops: readonly { core: (typeof CORES)[number]; x: number; z: number }[];
  heroes: readonly Blip[];
  units: readonly { x: number; z: number; side: Side }[];
  pings: readonly { x: number; z: number; t: number }[];
  open: boolean;
}

/** What is drawn flat over the battle: health above heads and the map of territories. */
export class Sheet {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly base = document.createElement("canvas");
  private readonly shade: Float32Array;
  /** The land as it looks from above, before anybody owns it. */
  private readonly paper: Uint8ClampedArray;
  private owners = "";
  private readonly v = new THREE.Vector3();
  private openK = 0;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly map: ArenaMap) {
    const c = canvas.getContext("2d");
    if (!c) throw new Error("Canvas 2D is unavailable");
    this.ctx = c;
    this.base.width = COLS * LAND;
    this.base.height = ROWS * LAND;
    this.shade = new Float32Array(this.base.width * this.base.height);
    this.paper = new Uint8ClampedArray(this.shade.length * 3);
    const step = CELL / LAND;
    for (let j = 0; j < this.base.height; j++) {
      for (let i = 0; i < this.base.width; i++) {
        const k = j * this.base.width + i;
        const x = (i + 0.5) * step - HALF_X;
        const z = (j + 0.5) * step - HALF_Z;
        const h = map.height(x, z);
        if (h < -3) continue;
        const n = map.normal(x, z);
        const t = clamp01(h / 26);
        const way = wayAt(x, z) < -1;
        const c = h < WATER_Y ? [46, 122, 158] : h > 24 && map.solid[cellOf(x, z)] ? [214, 224, 238] : way ? [150 + 50 * t, 134 + 50 * t, 104 + 70 * t] : [58 + 78 * t, 104 + 34 * t, 88 + 40 * t];
        const light = h < WATER_Y ? 1 : Math.max(0.35, Math.min(1.3, 0.78 - (n.x + n.z) * 0.62));
        this.shade[k] = light;
        c.forEach((v, q) => { this.paper[k * 3 + q] = v * light; });
      }
    }
  }

  /** The land is painted again only when a lamp changes hands. */
  private paint(lamps: readonly LampSnap[]) {
    const key = lamps.map((l) => l.owner ?? "-").join("");
    if (key === this.owners) return;
    this.owners = key;
    const { width: w, height: h } = this.base;
    const c = this.base.getContext("2d");
    if (!c) return;
    const img = c.createImageData(w, h);
    const tint = [[255, 177, 74], [150, 128, 255], [120, 142, 160]];
    const step = CELL / LAND;
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const k = j * w + i;
        const s = this.shade[k];
        if (s <= 0) continue;
        const cell = cellOf((i + 0.5) * step - HALF_X, (j + 0.5) * step - HALF_Z);
        const sector = this.map.sector[cell];
        const own = lamps[sector]?.owner ?? null;
        const rim = this.map.sector[Math.min(cell + 1, COLS * ROWS - 1)] !== sector || this.map.sector[Math.min(cell + COLS, COLS * ROWS - 1)] !== sector;
        const t = tint[own ?? 2];
        const k2 = rim ? 0.6 : own === null ? 0 : 0.3;
        for (let q = 0; q < 3; q++) img.data[k * 4 + q] = this.paper[k * 3 + q] * (1 - k2) + t[q] * Math.min(1.1, s) * k2;
        img.data[k * 4 + 3] = 245;
      }
    }
    c.putImageData(img, 0, 0);
  }

  bars(cam: THREE.PerspectiveCamera, list: readonly Bar[]) {
    const c = this.ctx;
    const w = window.innerWidth;
    const h = window.innerHeight;
    c.textAlign = "center";
    c.textBaseline = "middle";
    for (const b of list) {
      this.v.set(b.p.x, b.p.y, b.p.z).applyMatrix4(cam.matrixWorldInverse);
      if (this.v.z > -0.4) continue;
      const dist = this.v.length();
      this.v.applyMatrix4(cam.projectionMatrix);
      const x = (this.v.x * 0.5 + 0.5) * w;
      const y = (-this.v.y * 0.5 + 0.5) * h;
      if (x < -80 || y < -20 || x > w + 80 || y > h + 20) continue;
      const k = Math.max(0.62, Math.min(1.25, 16 / dist + 0.35));
      const bw = b.width * k;
      const bh = (b.name ? 7 : 4.5) * k;
      c.globalAlpha = clamp01(1.6 - dist / 70);
      c.fillStyle = INK;
      c.fillRect(x - bw / 2 - 1.5, y - bh / 2 - 1.5, bw + 3, bh + 3);
      c.fillStyle = b.color;
      c.fillRect(x - bw / 2, y - bh / 2, bw * clamp01(b.hp), bh);
      if (b.shield > 0) {
        c.fillStyle = "#cfeaff";
        c.fillRect(x - bw / 2, y - bh / 2, bw * clamp01(b.shield), bh * 0.35);
      }
      if (!b.name) continue;
      c.font = `600 ${Math.round(12.5 * k)}px ${FONT}`;
      c.lineWidth = 3;
      c.lineJoin = "round";
      c.strokeStyle = INK;
      const text = b.level ? `${b.level}  ${b.name}` : b.name;
      c.strokeText(text, x, y - 12 * k);
      c.fillStyle = "#fff6e2";
      c.fillText(text, x, y - 12 * k);
    }
    c.globalAlpha = 1;
  }

  draw(dt: number, m: MapView) {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    this.paint(m.lamps);
    const w = 17 * rem;
    if (!m.open) this.sheet(m, window.innerWidth - w - 1.8 * rem, 1.5 * rem, w, 1, false, rem);
    this.openK += ((m.open ? 1 : 0) - this.openK) * (1 - Math.exp(-16 * Math.max(dt, 0.008)));
    if (this.openK < 0.02) return;
    const c = this.ctx;
    c.globalAlpha = this.openK;
    c.fillStyle = "rgba(8,12,26,.78)";
    c.fillRect(0, 0, window.innerWidth, window.innerHeight);
    // The table of scores takes the lower part of the screen.
    const room = window.innerHeight - 16.5 * rem;
    const big = Math.min(window.innerWidth * 0.8, (room * COLS) / ROWS);
    this.sheet(m, (window.innerWidth - big) / 2, 1.6 * rem, big, this.openK, true, rem);
    c.globalAlpha = 1;
  }

  /** One drawing of the map. Everybody sees his own home on the left. */
  private sheet(m: MapView, x0: number, y0: number, w: number, alpha: number, big: boolean, rem: number) {
    const c = this.ctx;
    const h = (w * ROWS) / COLS;
    const k = w / (HALF_X * 2);
    const s = m.team === 0 ? 1 : -1;
    const at = (x: number, z: number): [number, number] => [x0 + (HALF_X + x * s) * k, y0 + (HALF_Z + z * s) * k];
    c.save();
    c.globalAlpha = alpha * (big ? 1 : 0.94);
    if (!big) {
      c.fillStyle = "rgba(9,16,32,.62)";
      c.fillRect(x0 - 4, y0 - 4, w + 8, h + 8);
      c.strokeStyle = "rgba(199,154,91,.6)";
      c.lineWidth = 1.5;
      c.strokeRect(x0 - 4, y0 - 4, w + 8, h + 8);
    }
    c.save();
    c.translate(x0 + w / 2, y0 + h / 2);
    c.scale(s, s);
    c.imageSmoothingEnabled = true;
    c.drawImage(this.base, -w / 2, -h / 2, w, h);
    c.restore();
    c.textAlign = "center";
    c.textBaseline = "middle";
    const label = (text: string, x: number, y: number, size: number, color = "#fff6e2") => {
      c.font = `600 ${size}px ${FONT}`;
      c.lineWidth = 4;
      c.lineJoin = "round";
      c.strokeStyle = INK;
      c.strokeText(text, x, y);
      c.fillStyle = color;
      c.fillText(text, x, y);
    };

    for (const [id, alive] of m.camps) {
      const camp = this.map.camps[id];
      if (!camp || !alive) continue;
      const [x, y] = at(camp.x, camp.z);
      const core = CAMPS[camp.kind].core;
      const r = (big ? 6 : 3) * (camp.kind === "bell" ? 1.7 : 1);
      c.fillStyle = core ? css(CORE_INFO[core].color) : camp.kind === "bell" ? "#ff7ad0" : "#9fe0c8";
      c.strokeStyle = INK;
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(x, y - r);
      c.lineTo(x + r, y);
      c.lineTo(x, y + r);
      c.lineTo(x - r, y);
      c.closePath();
      c.stroke();
      c.fill();
      if (big) label(CAMPS[camp.kind].name, x, y + r + 0.75 * rem, 0.8 * rem, "#d5dae6");
    }
    for (const q of m.works) {
      const p = this.map.middle(q.kind, q.at);
      const [x, y] = at(p.x, p.z);
      const r = (q.kind === "beacon" ? 7 : BUILDINGS[q.kind].size + 0.4) * (big ? 1.9 : 1);
      c.fillStyle = TEAMS[q.team].css;
      c.strokeStyle = INK;
      c.lineWidth = big ? 2 : 1.2;
      c.beginPath();
      if (q.kind === "beacon") c.arc(x, y, r, 0, 7);
      else if (q.kind === "tower") {
        c.moveTo(x, y - r);
        c.lineTo(x + r, y + r);
        c.lineTo(x - r, y + r);
        c.closePath();
      } else if (q.kind === "barracks") c.rect(x - r, y - r * 0.8, r * 2, r * 1.6);
      else c.arc(x, y, r * 0.8, 0, 7);
      c.fill();
      c.stroke();
    }
    m.lamps.forEach((l, i) => {
      const lamp = this.map.lamps[i];
      if (!lamp || lamp.home !== null) return;
      const [x, y] = at(lamp.x, lamp.z);
      const r = big ? 10 : 5.2;
      c.beginPath();
      c.arc(x, y, r, 0, 7);
      c.fillStyle = l.owner === null ? "#5c6b80" : TEAMS[l.owner].css;
      c.fill();
      c.lineWidth = big ? 3 : 2;
      c.strokeStyle = "#0a1020";
      c.stroke();
      if (Math.abs(l.k) > 0.01 && Math.abs(l.k) < 0.99) {
        c.beginPath();
        c.arc(x, y, r + (big ? 4 : 2.5), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.abs(l.k));
        c.strokeStyle = TEAMS[l.k < 0 ? 0 : 1].css;
        c.stroke();
      }
    });
    for (const u of m.units) {
      const [x, y] = at(u.x, u.z);
      c.fillStyle = u.side === 2 ? "#9fe0c8" : u.side === m.team ? "#8dffc4" : "#ff6078";
      c.fillRect(x - 1.2, y - 1.2, big ? 3.6 : 2.4, big ? 3.6 : 2.4);
    }
    for (const d of m.drops) {
      const [x, y] = at(d.x, d.z);
      c.beginPath();
      c.arc(x, y, big ? 6 : 3.4, 0, 7);
      c.fillStyle = css(CORE_INFO[d.core].color);
      c.fill();
      c.strokeStyle = "#fff";
      c.lineWidth = 1.4;
      c.stroke();
    }
    for (const b of m.heroes) {
      const [x, y] = at(b.x, b.z);
      c.beginPath();
      c.arc(x, y, b.r * (big ? 1.8 : 1), 0, 7);
      c.fillStyle = b.color;
      c.fill();
      c.lineWidth = 1.6;
      c.strokeStyle = "#0a1020";
      c.stroke();
    }
    for (const p of m.pings) {
      const [x, y] = at(p.x, p.z);
      c.beginPath();
      c.arc(x, y, 4 + ((p.t * 14) % 12), 0, 7);
      c.strokeStyle = "#7cf0dc";
      c.lineWidth = 2;
      c.stroke();
    }
    const [x, y] = at(m.me.x, m.me.z);
    c.translate(x, y);
    c.rotate(s > 0 ? Math.PI - m.me.yaw : -m.me.yaw);
    const r = big ? 11 : 7;
    c.beginPath();
    c.moveTo(0, -r);
    c.lineTo(r * 0.72, r * 0.8);
    c.lineTo(0, r * 0.42);
    c.lineTo(-r * 0.72, r * 0.8);
    c.closePath();
    c.fillStyle = "#fff";
    c.strokeStyle = INK;
    c.lineWidth = 2;
    c.fill();
    c.stroke();
    c.restore();
  }
}
const css = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
