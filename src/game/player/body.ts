import { clamp, damp, type V3 } from "../core/util";
import type { Stats } from "../data/perks";
import { ABYSS_Y, type World } from "../world/world";
import type { Input } from "./input";

export type BodyEvent =
  | { e: "jump"; air: boolean }
  | { e: "land"; speed: number }
  | { e: "dash" }
  | { e: "slide" }
  | { e: "pad" }
  | { e: "step" }
  | { e: "fall" }
  | { e: "hookEnd"; arrived: boolean };

export interface Hook {
  p: V3;
  enemy: number;
  t: number;
  /** Seconds until the rope reaches the anchor. */
  fly: number;
}

const GRAV = 24;
const R = 0.42;
const HEIGHT = 1.75;
const STEP = 0.62;

/** First-person movement: run, slide, double jump, dash, grapple. All momentum-preserving. */
export class Body {
  p: V3 = { x: 0, y: 0, z: 0 };
  v: V3 = { x: 0, y: 0, z: 0 };
  yaw = 0;
  pitch = 0;
  grounded = false;
  sliding = false;
  dashT = 0;
  invuln = 0;
  jumpsLeft = 2;
  dashes = 2;
  dashFill = 0;
  hook: Hook | null = null;
  hookCd = 0;
  eye = 1.62;
  air = 0;
  private coyote = 0;
  private buffer = 0;
  private slideCd = 0;
  private dashDir: V3 = { x: 0, y: 0, z: 0 };
  private stride = 0;
  private safe: V3 = { x: 0, y: 0, z: 0 };
  private safeT = 0;
  private padCd = 0;
  readonly events: BodyEvent[] = [];

  place(p: V3, yaw: number) {
    this.p = { ...p };
    this.v = { x: 0, y: 0, z: 0 };
    this.safe = { ...p };
    this.yaw = yaw;
    this.pitch = 0;
    this.hook = null;
    this.dashT = 0;
    this.sliding = false;
    this.invuln = 1.5;
  }

  get speed() {
    return Math.hypot(this.v.x, this.v.z);
  }
  look(): V3 {
    const c = Math.cos(this.pitch);
    return { x: Math.sin(this.yaw) * c, y: Math.sin(this.pitch), z: Math.cos(this.yaw) * c };
  }
  eyePos(): V3 {
    return { x: this.p.x, y: this.p.y + this.eye, z: this.p.z };
  }

  startHook(p: V3, enemy: number, dist: number) {
    this.hook = { p: { ...p }, enemy, t: 0, fly: dist / 130 };
  }

  endHook(arrived: boolean, stats: Stats) {
    if (!this.hook) return;
    this.hook = null;
    this.hookCd = 3.6 * stats.hookCd;
    this.jumpsLeft = Math.max(this.jumpsLeft, stats.jumps - 1);
    if (this.v.y > -4) this.v.y = Math.min(this.v.y + 4.5, 16);
    this.events.push({ e: "hookEnd", arrived });
  }

  update(dt: number, input: Input | null, stats: Stats, w: World) {
    this.invuln -= dt;
    this.slideCd -= dt;
    this.padCd -= dt;
    if (!this.hook) this.hookCd -= dt;
    if (this.dashes < stats.dashes) {
      this.dashFill += dt / (2.1 * stats.dashCd);
      if (this.dashFill >= 1) {
        this.dashFill = 0;
        this.dashes++;
      }
    } else this.dashFill = 0;

    const f = (input?.down("up") ? 1 : 0) - (input?.down("down") ? 1 : 0);
    const s = (input?.down("right") ? 1 : 0) - (input?.down("left") ? 1 : 0);
    const sn = Math.sin(this.yaw);
    const cs = Math.cos(this.yaw);
    let wx = sn * f - cs * s;
    let wz = cs * f + sn * s;
    const wl = Math.hypot(wx, wz);
    if (wl > 0) {
      wx /= wl;
      wz /= wl;
    }
    const max = 8.8 * stats.speed;

    if (input?.hit("jump")) this.buffer = 0.13;
    this.buffer -= dt;
    this.coyote = this.grounded ? 0.12 : this.coyote - dt;

    if (input?.hit("dash") && this.dashes > 0 && this.dashT <= 0) {
      this.dashes--;
      this.dashT = 0.17;
      this.invuln = Math.max(this.invuln, 0.26);
      const d = wl > 0 ? { x: wx, y: 0, z: wz } : { x: sn, y: 0, z: cs };
      this.dashDir = d;
      this.sliding = false;
      if (this.hook) this.endHook(false, stats);
      this.events.push({ e: "dash" });
    }

    if (input?.hit("slide") && !this.grounded && this.v.y > -30 && !this.hook) this.v.y = -30;
    if (input?.down("slide") && this.grounded && !this.sliding && this.slideCd <= 0 && this.speed > 3.5) {
      this.sliding = true;
      const sp = Math.max(this.speed * 1.12, 14.5 * stats.speed);
      const k = Math.min(sp, 30) / this.speed;
      this.v.x *= k;
      this.v.z *= k;
      this.events.push({ e: "slide" });
    }
    if (this.sliding && (!input?.down("slide") || this.speed < 5)) {
      this.sliding = false;
      this.slideCd = 0.3;
    }

    if (this.dashT > 0) {
      this.dashT -= dt;
      const sp = this.dashT > 0 ? 30 : Math.max(max * 1.35, 12);
      this.v.x = this.dashDir.x * sp;
      this.v.z = this.dashDir.z * sp;
      this.v.y = this.grounded ? Math.max(this.v.y, 0) : Math.max(this.v.y * 0.4, 0);
    } else if (this.grounded) {
      if (this.sliding) {
        const n = w.normal(this.p.x, this.p.z);
        this.v.x += n.x * 30 * dt + wx * 8 * dt;
        this.v.z += n.z * 30 * dt + wz * 8 * dt;
        const k = Math.exp(-0.75 * dt);
        this.v.x *= k;
        this.v.z *= k;
      } else {
        const sp = this.speed;
        // Extra speed bleeds slowly, stopping is quick.
        const fr = sp > max + 0.5 ? 3.2 : wl > 0 ? 6 : 11;
        const k = Math.max(0, 1 - fr * dt);
        this.v.x *= k;
        this.v.z *= k;
        this.accelerate(wx, wz, max * (wl > 0 ? 1 : 0), 13, dt);
      }
    } else {
      this.accelerate(wx, wz, max * 0.95, 4.2, dt);
    }

    if (this.buffer > 0) {
      const ground = this.coyote > 0;
      if (ground || this.jumpsLeft > 0) {
        this.buffer = 0;
        if (this.hook) this.endHook(false, stats);
        if (ground) {
          this.v.y = this.sliding ? 9.8 : 9.4;
          this.jumpsLeft = stats.jumps - 1;
          this.coyote = 0;
        } else {
          this.jumpsLeft--;
          this.v.y = Math.max(this.v.y, 0) * 0.3 + 9.8;
          // The air jump also redirects momentum toward the keys.
          if (wl > 0) {
            const sp = Math.max(this.speed, max * 0.8);
            this.v.x = this.v.x * 0.35 + wx * sp * 0.65;
            this.v.z = this.v.z * 0.35 + wz * sp * 0.65;
          }
        }
        this.grounded = false;
        this.sliding = false;
        this.dashT = 0;
        this.events.push({ e: "jump", air: !ground });
      }
    }

    let grav = this.v.y < 0 ? GRAV * 1.18 : GRAV;
    if (this.hook) {
      const h = this.hook;
      h.t += dt;
      if (h.t > h.fly) {
        const dx = h.p.x - this.p.x;
        const dy = h.p.y - (this.p.y + 1);
        const dz = h.p.z - this.p.z;
        const d = Math.hypot(dx, dy, dz) || 1;
        grav *= 0.3;
        const pull = 95 * dt;
        this.v.x += (dx / d) * pull;
        this.v.y += (dy / d) * pull;
        this.v.z += (dz / d) * pull;
        const sp = Math.hypot(this.v.x, this.v.y, this.v.z);
        if (sp > 29) {
          const k = 29 / sp;
          this.v.x *= k;
          this.v.y *= k;
          this.v.z *= k;
        }
        const arrived = d < 2.6;
        if (arrived || h.t > 2.4 || !input?.down("hook")) this.endHook(arrived, stats);
      }
    }
    if (this.dashT <= 0) this.v.y = Math.max(this.v.y - grav * dt, -48);

    this.move(dt, w);
    this.pads(w, stats);

    const eye = this.sliding ? 0.95 : 1.62;
    this.eye = damp(this.eye, eye, 14, dt);
    if (this.grounded && !this.sliding && this.speed > 2) {
      this.stride += this.speed * dt;
      if (this.stride > 2.9) {
        this.stride = 0;
        this.events.push({ e: "step" });
      }
    }
    this.safeT -= dt;
    if (this.grounded && this.safeT <= 0 && this.p.y > -1 && w.normal(this.p.x, this.p.z).y > 0.9) {
      this.safe = { ...this.p };
      this.safeT = 0.4;
    }
    if (this.p.y < ABYSS_Y + 2) {
      const s2 = this.safe;
      this.place({ x: s2.x, y: s2.y + 1, z: s2.z }, this.yaw);
      this.events.push({ e: "fall" });
    }
  }

  private accelerate(wx: number, wz: number, wish: number, k: number, dt: number) {
    if (wish <= 0) return;
    const cur = this.v.x * wx + this.v.z * wz;
    const add = wish - cur;
    if (add <= 0) return;
    const a = Math.min(add, k * wish * dt);
    this.v.x += wx * a;
    this.v.z += wz * a;
  }

  private move(dt: number, w: World) {
    // Sub-steps keep a dash from tunnelling through a pillar.
    const n = Math.max(1, Math.ceil((Math.hypot(this.v.x, this.v.y, this.v.z) * dt) / 0.35));
    const h = dt / n;
    const was = this.grounded;
    let fall = this.v.y;
    for (let i = 0; i < n; i++) {
      const ox = this.p.x;
      const oz = this.p.z;
      const oy = this.p.y;
      this.p.x += this.v.x * h;
      this.p.z += this.v.z * h;
      const g0 = w.height(this.p.x, this.p.z);
      // Terrain steeper than a step per move acts as a wall you can scrape along.
      const run = Math.hypot(this.p.x - ox, this.p.z - oz);
      if (g0 > oy + 0.05 && g0 - w.height(ox, oz) > run * 2.1 && run > 1e-4 && w.normal(this.p.x, this.p.z).y < 0.5) {
        const nn = w.normal(this.p.x, this.p.z);
        const l = Math.hypot(nn.x, nn.z) || 1;
        const into = (this.v.x * nn.x + this.v.z * nn.z) / l;
        if (into < 0) {
          this.v.x -= (nn.x / l) * into;
          this.v.z -= (nn.z / l) * into;
          this.p.x = ox + this.v.x * h;
          this.p.z = oz + this.v.z * h;
        }
      }
      if (w.resolve(this.p, R, HEIGHT, this.grounded || this.v.y > 0 ? STEP : 0.25)) {
        const rx = (this.p.x - ox) / h;
        const rz = (this.p.z - oz) / h;
        if (rx * rx + rz * rz < this.v.x * this.v.x + this.v.z * this.v.z) {
          this.v.x = rx;
          this.v.z = rz;
        }
      }
      this.p.y += this.v.y * h;
      if (this.v.y > 0) {
        const c = w.ceiling(this.p.x, this.p.z, oy);
        if (this.p.y + HEIGHT > c) {
          this.p.y = c - HEIGHT;
          this.v.y = 0;
        }
      }
      const g = w.ground(this.p.x, this.p.z, Math.max(oy, this.p.y), STEP);
      const snap = was && this.v.y <= 0.01 && this.dashT <= 0 ? 0.55 : 0;
      if (this.p.y <= g || (snap && this.p.y - g < snap && g > -20)) {
        fall = Math.min(fall, this.v.y);
        this.p.y = g;
        this.v.y = 0;
        this.grounded = true;
      } else this.grounded = false;
    }
    if (this.grounded) {
      this.jumpsLeft = Math.max(this.jumpsLeft, 1);
      if (!was && this.air > 0.12) this.events.push({ e: "land", speed: -fall });
      this.air = 0;
    } else {
      if (was) this.jumpsLeft = Math.max(this.jumpsLeft, 1);
      this.air += dt;
    }
  }

  private pads(w: World, stats: Stats) {
    if (this.padCd > 0) return;
    for (const q of w.pads) {
      if (Math.hypot(q.x - this.p.x, q.z - this.p.z) > 1.7 || Math.abs(this.p.y - q.y) > 1) continue;
      this.v = { x: q.vx, y: q.vy, z: q.vz };
      this.p.y += 0.2;
      this.grounded = this.sliding = false;
      this.jumpsLeft = stats.jumps - 1;
      this.padCd = 0.6;
      this.events.push({ e: "pad" });
      return;
    }
  }

  turn(dx: number, dy: number, sens: number, invert: boolean) {
    const k = 0.0021 * sens;
    this.yaw -= dx * k;
    this.pitch = clamp(this.pitch - dy * k * (invert ? -1 : 1), -1.54, 1.54);
  }
}
