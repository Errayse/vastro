import { clamp01, wrapAngle, type V3 } from "../core/util";
import { ENEMIES } from "../data/enemies";
import { DIFFICULTIES } from "../data/meta";
import type { Game } from "../game";
import type { EnemyView } from "../render/actors";
import { SHAPE } from "../render/fx";
import { ES, SF, type HostMsg, type ZoneKind } from "../sim/protocol";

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

interface Line {
  a: V3;
  b: V3;
  len: number;
  w: number;
  t: number;
  run: number;
  dmg: number;
  color: number;
  hit: boolean;
  puff: number;
}
interface Snipe {
  id: number;
  a: V3;
  b: V3;
  t: number;
  dmg: number;
}
interface Pool {
  kind: ZoneKind;
  p: V3;
  r: number;
  t: number;
  dmg: number;
}
const POOL_COLOR: Record<ZoneKind, number> = { fire: 0xff7a2e, shock: 0xb98cff, void: 0xff5fd2 };
/** Longest gap between two jellies that still carries a current. */
const FENCE = 11;
const HEAVY: readonly string[] = ["brute", "ringer", "crab", "anchor", "heart", "cap", "cradle"];

/** Enemy attacks resolved on this client, so what you dodge on screen is what you dodge. */
export class Hazards {
  private teles: Tele[] = [];
  private rings: Ring[] = [];
  private beams: Beams[] = [];
  private pull: { id: number; t: number; force: number } | null = null;
  private lines: Line[] = [];
  private snipes: Snipe[] = [];
  private pools: Pool[] = [];
  private beat = 0;
  private chipT = 0;
  private readonly bitten = new Map<number, number>();
  constructor(private readonly g: Game) {}

  clear() {
    this.teles = [];
    this.rings = [];
    this.beams = [];
    this.pull = null;
    this.lines = [];
    this.snipes = [];
    this.pools = [];
    this.bitten.clear();
    for (const l of ["beam_loop", "zone_loop"]) this.g.audio.loop(l, 0);
  }

  on(m: Extract<HostMsg, { k: "tele" | "ring" | "beams" | "pull" | "line" | "snipe" | "zone" }>) {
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
      case "line":
        this.lines.push({ a: m.a, b: m.b, len: Math.hypot(m.b.x - m.a.x, m.b.z - m.a.z), w: m.w, t: -m.delay, run: m.run, dmg: m.dmg, color: m.color, hit: false, puff: 0 });
        this.g.fx.strip(m.a, m.b, m.w, m.delay, m.run, m.color);
        break;
      case "snipe":
        this.snipes.push({ id: m.id, a: m.a, b: m.b, t: m.delay, dmg: m.dmg });
        break;
      case "zone":
        if (this.pools.length > 40) this.pools.shift();
        this.pools.push({ kind: m.kind, p: m.p, r: m.r, t: m.dur, dmg: m.dmg });
        this.g.fx.pool(m.p, m.r, m.dur, POOL_COLOR[m.kind]);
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
    this.chipT -= dt;
    this.beat = this.beat <= 0 ? 0.055 : this.beat - dt;
    this.updateLines(dt);
    this.updateSnipes(dt);
    this.updatePools(dt);
    this.fences();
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

  private updateLines(dt: number) {
    const { body, fx, audio, world } = this.g;
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const l = this.lines[i];
      const was = l.t;
      l.t += dt;
      if (l.t < 0) continue;
      if (was < 0) {
        audio.play("tear_wave", { at: l.run ? l.a : mix(l.a, l.b, 0.5), vol: 0.8, gap: 0.06 });
        if (!l.run) fx.beam({ ...l.a, y: l.a.y + 0.25 }, { ...l.b, y: l.b.y + 0.25 }, l.color, l.w * 1.6, 0.35);
      }
      const f = l.run ? l.t / l.run : 0.5;
      // The front throws up light where it passes.
      l.puff -= dt;
      if (l.puff <= 0 && l.t < Math.max(l.run, 0.05)) {
        l.puff = 0.03;
        for (let n = 0; n < (l.run ? 2 : 9); n++) {
          const p = mix(l.a, l.b, l.run ? f : Math.random());
          p.x += (Math.random() - 0.5) * l.w * 1.6;
          p.z += (Math.random() - 0.5) * l.w * 1.6;
          p.y = world.height(p.x, p.z) + 0.2;
          fx.burst(p, { n: 2, color: 0xffffff, color2: l.color, speed: 1.5, up: 7, size: 0.35, life: 0.45, streak: 1, gravity: 14 });
          fx.burst(p, { n: 1, color: l.color, speed: 0.6, up: 3.5, size: 0.8, grow: 1.4, life: 0.5, shape: SHAPE.puff });
        }
        if (l.run) this.g.shakeAt(mix(l.a, l.b, f), 0.12);
      }
      if (!l.hit) {
        const ux = (l.b.x - l.a.x) / (l.len || 1);
        const uz = (l.b.z - l.a.z) / (l.len || 1);
        const px = body.p.x - l.a.x;
        const pz = body.p.z - l.a.z;
        const along = px * ux + pz * uz;
        const side = Math.abs(px * uz - pz * ux);
        const reach = l.run ? Math.abs(along - f * l.len) < 1.1 + (l.len / l.run) * dt : along > -0.3 && along < l.len + 0.3;
        if (reach && along < l.len + 1 && side < l.w + 0.3 && body.p.y - world.height(body.p.x, body.p.z) < 1.05) {
          l.hit = true;
          this.g.hurt(l.dmg, mix(l.a, l.b, l.run ? Math.max(0, f - 0.1) : 0), 5);
        }
      }
      if (l.t > Math.max(l.run, 0.12)) this.lines.splice(i, 1);
    }
  }

  private updateSnipes(dt: number) {
    const { body, fx, audio, enemies } = this.g;
    // While it aims, the marksman's thread already shows whom it has chosen.
    for (const v of enemies.views.values()) {
      if (v.type !== "gunner" || v.state !== ES.wind) continue;
      if (v.stateT < 0.05) audio.play("gunner_aim", { at: v, reach: 90, vol: 0.9, gap: 0.3 });
      const from = { x: v.x, y: v.y + 1.9 * scaleOf(v), z: v.z };
      const p = this.prey(v);
      if (p) fx.beam(from, { x: p.x, y: p.y + 1.1, z: p.z }, 0xff3b30, 0.022 + 0.02 * clamp01(v.stateT), Math.max(dt * 1.6, 0.02));
    }
    for (let i = this.snipes.length - 1; i >= 0; i--) {
      const s = this.snipes[i];
      s.t -= dt;
      if (!enemies.views.has(s.id)) {
        this.snipes.splice(i, 1);
        continue;
      }
      if (s.t > 0) {
        fx.beam(s.a, s.b, 0xffc0a0, 0.1 * (1 - s.t / 0.42) + 0.03, Math.max(dt * 1.6, 0.02));
        continue;
      }
      this.snipes.splice(i, 1);
      fx.beam(s.a, s.b, 0xff5a3c, 0.34, 0.32);
      fx.beam(s.a, s.b, 0xffffff, 0.1, 0.2);
      fx.light(s.a, 0xff7a4a, 60, 0.12);
      fx.explosion(s.b, 1.1, 0xff7a4a);
      audio.play("gunner_shot", { at: s.a, reach: 120 });
      const c = { x: body.p.x, y: body.p.y + body.eye * 0.6, z: body.p.z };
      const near = toSegment(c, s.a, s.b);
      if (near.d < 0.62) this.g.hurt(s.dmg, s.a, 8);
      else if (near.d < 2.2) audio.play("whiz", { at: near.p, vol: 1 });
    }
  }

  private updatePools(dt: number) {
    const { body, fx, audio } = this.g;
    let close = 0;
    for (const p of this.pools) {
      p.t -= dt;
      const d = Math.hypot(body.p.x - p.p.x, body.p.z - p.p.z);
      close = Math.max(close, 1 - (d - p.r) / 14);
      if (this.beat <= 0 && d < 45) {
        const a = Math.random() * 6.28;
        const r = Math.sqrt(Math.random()) * p.r;
        fx.burst({ x: p.p.x + Math.cos(a) * r, y: p.p.y + 0.15, z: p.p.z + Math.sin(a) * r }, { n: 1, color: 0xffe0a0, color2: POOL_COLOR[p.kind], speed: 0.4, up: 2.2, size: 0.5, grow: -0.2, life: 0.55, shape: SHAPE.fire });
      }
      if (d < p.r && body.p.y - p.p.y < 0.9 && body.p.y - p.p.y > -2) this.chip(p.dmg);
    }
    this.pools = this.pools.filter((p) => p.t > 0);
    audio.loop("zone_loop", close > 0 && this.pools.length ? Math.min(0.5, close * 0.5) : 0);
  }

  /** The current between two jellies: every screen finds the same pairs on its own. */
  private fences() {
    const { body, fx, audio, enemies } = this.g;
    const list = [...enemies.views.values()].filter((v) => v.type === "jelly" && v.state !== ES.spawn && v.state !== ES.frozen);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > FENCE) continue;
        if (this.beat <= 0) fx.lightning(a, b, 0x8affe6, 0.07, 0.075);
        const c = { x: body.p.x, y: Math.max(body.p.y + 0.3, Math.min(body.p.y + body.eye, (a.y + b.y) / 2)), z: body.p.z };
        if (toSegment(c, a, b).d > 0.6) continue;
        if (this.chip(this.power(a) * 0.8)) audio.play("jelly_zap", { vol: 0.9 });
      }
    }
  }

  /** Small repeated harm that gives no moment of safety. */
  private chip(dmg: number) {
    if (this.chipT > 0) return false;
    this.chipT = 0.45;
    this.g.chip(dmg);
    return true;
  }

  /** Whoever this enemy is facing. */
  private prey(v: EnemyView): V3 | null {
    const { body, avatars } = this.g;
    let best: V3 | null = null;
    let score = 0.5;
    for (const p of [body.p, ...[...avatars.list.values()].map((a) => a.snap)]) {
      const off = Math.abs(wrapAngle(Math.atan2(p.x - v.x, p.z - v.z) - v.yaw));
      if (off >= score) continue;
      score = off;
      best = p;
    }
    return best;
  }

  private power(v: EnemyView) {
    const diff = DIFFICULTIES[this.g.difficulty] ?? DIFFICULTIES[0];
    return Math.round(ENEMIES[v.type].dmg * diff.dmg * (1 + this.g.stage * 0.24 + (this.g.runTime / 60) * 0.013) * (v.status & SF.elite ? 1.35 : 1) * this.g.abyss.harm);
  }

  /** Body contact while an enemy is lunging. */
  private contacts(dt: number) {
    const { body, enemies } = this.g;
    for (const [id, t] of this.bitten) {
      if (t - dt <= 0) this.bitten.delete(id);
      else this.bitten.set(id, t - dt);
    }
    for (const v of enemies.views.values()) {
      // Heavy bodies shove the player aside instead of swallowing the camera.
      if (HEAVY.includes(v.type) && v.state !== ES.spawn && !(v.type === "crab" && v.state === ES.roll) && body.p.y < v.y + ENEMIES[v.type].h * 0.8) {
        const dx = body.p.x - v.x;
        const dz = body.p.z - v.z;
        const d = Math.hypot(dx, dz) || 0.01;
        const gap = ENEMIES[v.type].r + (v.type === "brute" || v.type === "ringer" || v.type === "cap" || v.type === "cradle" ? 0.9 : 0.5) - d;
        if (gap > 0) {
          const k = Math.min(gap, 14 * dt) / d;
          body.p.x += dx * k;
          body.p.z += dz * k;
        }
      }
      if ((v.state !== ES.leap && v.state !== ES.roll) || this.bitten.has(v.id)) continue;
      const def = ENEMIES[v.type];
      if (v.type === "brute" || v.type === "ringer" || v.type === "gunner" || v.type === "wick" || v.type === "palm" || v.type === "cap" || v.type === "cradle") continue;
      const cy = def.flying ? v.y : v.y + def.h * 0.5;
      const reach = def.r + 0.75;
      const y = Math.max(body.p.y + 0.2, Math.min(cy, body.p.y + 1.7));
      if (Math.hypot(v.x - body.p.x, cy - y, v.z - body.p.z) > reach) continue;
      this.bitten.set(v.id, 1);
      this.g.hurt(this.power(v), v, def.boss ? 12 : v.state === ES.roll ? 15 : 3);
    }
  }
}

const scaleOf = (v: EnemyView) => (v.status & SF.elite ? 1.3 : 1);
const mix = (a: V3, b: V3, t: number): V3 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
function toSegment(p: V3, a: V3, b: V3): { d: number; p: V3 } {
  const x = b.x - a.x;
  const y = b.y - a.y;
  const z = b.z - a.z;
  const t = clamp01(((p.x - a.x) * x + (p.y - a.y) * y + (p.z - a.z) * z) / (x * x + y * y + z * z || 1));
  const q = mix(a, b, t);
  return { d: Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z), p: q };
}
