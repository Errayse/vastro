import type { V3 } from "../core/util";
import { ENEMIES } from "../data/enemies";
import { DIFFICULTIES } from "../data/meta";
import type { Game } from "../game";
import { ES, SF, type HostMsg } from "../sim/protocol";

interface Tele {
  p: V3;
  r: number;
  t: number;
  dmg: number;
  color: number;
  big: boolean;
}
interface Ring {
  p: V3;
  r: number;
  speed: number;
  max: number;
  dmg: number;
  hit: boolean;
}
interface Beams {
  id: number;
  n: number;
  a: number;
  w: number;
  wind: number;
  dur: number;
  len: number;
  dmg: number;
  tick: number;
}

/** Enemy attacks resolved on this client, so what you dodge on screen is what you dodge. */
export class Hazards {
  private teles: Tele[] = [];
  private rings: Ring[] = [];
  private beams: Beams[] = [];
  private pull: { id: number; t: number; force: number } | null = null;
  private readonly bitten = new Map<number, number>();
  constructor(private readonly g: Game) {}

  clear() {
    this.teles = [];
    this.rings = [];
    this.beams = [];
    this.pull = null;
    this.bitten.clear();
    this.g.audio.loop("beam_loop", 0);
  }

  on(m: Extract<HostMsg, { k: "tele" | "ring" | "beams" | "pull" }>) {
    switch (m.k) {
      case "tele":
        this.teles.push({ p: m.p, r: m.r, t: m.delay, dmg: m.dmg, color: m.color, big: m.big });
        if (m.delay > 0) this.g.fx.telegraph(m.p, m.r, m.delay, m.color);
        break;
      case "ring":
        this.rings.push({ p: m.p, r: 0.5, speed: m.speed, max: m.max, dmg: m.dmg, hit: false });
        this.g.fx.ring(m.p, m.speed, m.max, m.color);
        this.g.audio.play("ringer_bell", { at: m.p, reach: 120, vol: 0.9 });
        this.g.shakeAt(m.p, 0.8);
        break;
      case "beams":
        this.beams.push({ id: m.id, n: m.n, a: m.a0, w: m.w, wind: m.wind, dur: m.dur, len: m.len, dmg: m.dmg, tick: 0 });
        this.g.audio.play("beam_charge");
        break;
      case "pull":
        this.pull = { id: m.id, t: m.dur, force: m.force };
        this.g.audio.play("spell_well", { rate: 0.7 });
        break;
      default: {
        const never: never = m;
        throw new Error(String(never));
      }
    }
  }

  update(dt: number) {
    const { body, fx, audio, enemies } = this.g;
    for (let i = this.teles.length - 1; i >= 0; i--) {
      const t = this.teles[i];
      t.t -= dt;
      if (t.t > 0) continue;
      this.teles.splice(i, 1);
      if (t.dmg <= 0) continue;
      fx.explosion({ ...t.p, y: t.p.y + 0.4 }, t.r, t.color);
      audio.play(t.big ? "boss_slam" : "explosion", { at: t.p, vol: t.big ? 0.9 : 0.7 });
      this.g.shakeAt(t.p, t.big ? 0.9 : 0.5);
      const d = Math.hypot(body.p.x - t.p.x, body.p.z - t.p.z);
      if (d < t.r + 0.3 && Math.abs(body.p.y - t.p.y) < (t.big ? 2.2 : 2.6)) this.g.hurt(t.dmg, t.p, 9);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.r += r.speed * dt;
      const d = Math.hypot(body.p.x - r.p.x, body.p.z - r.p.z);
      if (!r.hit && Math.abs(d - r.r) < 0.7 + r.speed * dt) {
        // Jump over the wave: only feet near its base are hit.
        if (Math.abs(body.p.y - r.p.y) < 1.15) {
          r.hit = true;
          this.g.hurt(r.dmg, r.p, 7);
        }
      }
      if (r.r > r.max) this.rings.splice(i, 1);
    }
    this.updateBeams(dt);
    if (this.pull) {
      this.pull.t -= dt;
      const v = enemies.views.get(this.pull.id);
      if (!v || this.pull.t <= 0) this.pull = null;
      else {
        const dx = v.x - body.p.x;
        const dz = v.z - body.p.z;
        const l = Math.hypot(dx, dz) || 1;
        const k = (this.pull.force * dt * Math.min(1, l / 4)) / l;
        body.v.x += dx * k;
        body.v.z += dz * k;
        const a = Math.random() * 6.28;
        const r = 8 + Math.random() * 16;
        fx.burst({ x: v.x + Math.cos(a) * r, y: v.y - 6 + Math.random() * 8, z: v.z + Math.sin(a) * r }, { n: 1, color: 0xffb03c, speed: 0.1, size: 0.3, life: 0.6, streak: 1, drag: 0, dir: { x: -Math.cos(a) * 18, y: 3, z: -Math.sin(a) * 18 } });
      }
    }
    this.contacts(dt);
  }

  private updateBeams(dt: number) {
    const { body, fx, enemies, audio } = this.g;
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      const v = enemies.views.get(b.id);
      b.wind -= dt;
      if (b.wind <= 0) b.dur -= dt;
      if (!v || b.dur <= 0) {
        this.beams.splice(i, 1);
        continue;
      }
      const live = b.wind <= 0;
      if (live) b.a += b.w * dt * Math.min(1, -b.wind + 0.2);
      b.tick -= dt;
      const arena = this.g.world.arena.y;
      for (let k = 0; k < b.n; k++) {
        const a = b.a + (k / b.n) * Math.PI * 2;
        const from = { x: v.x, y: v.y - 1, z: v.z };
        // Beams tilt down and sweep the floor at knee height: jump or slide between them.
        const end = { x: v.x + Math.cos(a) * b.len, y: arena + 0.9, z: v.z + Math.sin(a) * b.len };
        const mid = { x: v.x + Math.cos(a) * 5, y: arena + 0.9, z: v.z + Math.sin(a) * 5 };
        const w = live ? 0.9 : 0.1;
        fx.beam(from, mid, live ? 0xff8a2c : 0xffd9a0, w, dt * 2.2);
        fx.beam(mid, end, live ? 0xff8a2c : 0xffd9a0, w, dt * 2.2);
        if (!live) continue;
        if (Math.random() < dt * 20) {
          const t = Math.random();
          fx.burst({ x: mid.x + (end.x - mid.x) * t, y: arena + 0.4, z: mid.z + (end.z - mid.z) * t }, { n: 3, color: 0xffe0a0, color2: 0xff7a2c, speed: 5, up: 4, size: 0.22, life: 0.5, streak: 1, gravity: 10 });
        }
        const px = body.p.x - v.x;
        const pz = body.p.z - v.z;
        const along = px * Math.cos(a) + pz * Math.sin(a);
        const side = Math.abs(-px * Math.sin(a) + pz * Math.cos(a));
        if (b.tick <= 0 && along > 2 && along < b.len && side < 0.75 && body.p.y < arena + 1.5 && body.p.y + body.eye > arena + 0.6) {
          b.tick = 0.45;
          this.g.hurt(b.dmg, from, 6);
        }
      }
    }
    audio.loop("beam_loop", this.beams.some((b) => b.wind <= 0) ? 0.7 : 0);
  }

  /** Body contact while an enemy is lunging. */
  private contacts(dt: number) {
    const { body, enemies } = this.g;
    const diff = DIFFICULTIES[this.g.difficulty] ?? DIFFICULTIES[0];
    for (const [id, t] of this.bitten) {
      if (t - dt <= 0) this.bitten.delete(id);
      else this.bitten.set(id, t - dt);
    }
    for (const v of enemies.views.values()) {
      // Heavy bodies shove the player aside instead of swallowing the camera.
      if ((v.type === "brute" || v.type === "ringer") && v.state !== ES.spawn && body.p.y < v.y + ENEMIES[v.type].h * 0.8) {
        const dx = body.p.x - v.x;
        const dz = body.p.z - v.z;
        const d = Math.hypot(dx, dz) || 0.01;
        const gap = ENEMIES[v.type].r + 0.9 - d;
        if (gap > 0) {
          const k = Math.min(gap, 14 * dt) / d;
          body.p.x += dx * k;
          body.p.z += dz * k;
        }
      }
      if (v.state !== ES.leap || this.bitten.has(v.id)) continue;
      const def = ENEMIES[v.type];
      if (v.type === "brute" || v.type === "ringer") continue;
      const cy = def.flying ? v.y : v.y + def.h * 0.5;
      const reach = def.r + 0.75;
      const y = Math.max(body.p.y + 0.2, Math.min(cy, body.p.y + 1.7));
      if (Math.hypot(v.x - body.p.x, cy - y, v.z - body.p.z) > reach) continue;
      this.bitten.set(v.id, 1);
      const dmg = def.dmg * diff.dmg * (1 + this.g.stage * 0.24 + (this.g.runTime / 60) * 0.013) * (v.status & SF.elite ? 1.35 : 1);
      this.g.hurt(Math.round(dmg), v, def.boss ? 12 : 3);
    }
  }
}
