import { assertNever, clamp01, type V3 } from "../core/util";
import { CLASSES, HEAT_MAX, type ClassId } from "../data/classes";
import { ENEMIES } from "../data/enemies";
import type { Game } from "../game";
import { SHAPE } from "../render/fx";
import type { EnemyView } from "../render/actors";
import { center, round } from "./combat";

/** The feather: metres per second, seconds in the air, seconds it waits where it stuck. */
const FEATHER = { speed: 62, fly: 0.75, wait: 4, touch: 40, strike: 150 } as const;
/** The boiler door: strength, half of the angle it covers, seconds of a perfect catch, share kept per second of rest. */
export const DOOR = { base: 60, health: 0.35, half: 1.15, perfect: 0.22, mend: 0.28, wait: 1.4, broken: 5, slow: 0.62, gap: 2.2 } as const;
/** The star: seconds of life, reach, share of a hit it repeats, how often it may answer. */
export const STAR = { life: 6, reach: 14, share: 0.45, beat: 0.12, near: 8 } as const;

interface Feather {
  p: V3;
  d: V3;
  t: number;
  /** Enemy it stuck in, -1 for a wall, -2 while it flies. */
  in: number;
  /** Outward from the wall. */
  n: V3 | null;
}
interface Star {
  p: V3;
  t: number;
  /** Damage waiting for the next answer, and everything gathered for the fall. */
  due: number;
  sum: number;
  beat: number;
}

/** What the right button does: a trick of his own for every hero. */
export class Tricks {
  readonly cls: ClassId;
  cd = 0;
  max = 1;
  feather: Feather | null = null;
  star: Star | null = null;
  /** The door is up; how much it can still take, from 0 to 1; the harm it has swallowed. */
  guarding = false;
  door = 1;
  steam = 0;
  private held = 0;
  private rest = 9;
  private wake = 9;
  private prey = -1;
  private glow = 0;

  constructor(private readonly g: Game) {
    this.cls = g.profile.cls;
    this.max = CLASSES[this.cls].trick.cd;
  }

  private get might() {
    return this.g.skills.might;
  }
  private get doorMax() {
    return DOOR.base + DOOR.health * this.g.stats.maxHp;
  }
  /** How much of the harm is waiting behind the door, 0 to 1. */
  get heat() {
    return clamp01(this.steam / this.doorMax);
  }
  /** Legs under a raised door are slow. */
  get slow() {
    return this.guarding ? DOOR.slow : 1;
  }
  /** Near his star the stargazer remembers spells sooner. */
  get focus() {
    const { p } = this.g.body;
    return this.star && this.g.rules.has("stargazer_c") && Math.hypot(p.x - this.star.p.x, p.z - this.star.p.z) < STAR.near ? 1.4 : 1;
  }
  /** Share of readiness, and whether something of the hero's is out there now. */
  get ui() {
    const on = this.guarding || !!this.feather || !!this.star;
    const k = this.cls === "stoker" ? Math.min(this.door, this.cd > 0 ? 1 - this.cd / this.max : 1) : this.star ? this.star.t / STAR.life : clamp01(1 - this.cd / this.max);
    return { cls: this.cls, k: clamp01(k), cd: Math.max(0, this.cd), on };
  }

  private spend(seconds: number) {
    this.cd = this.max = Math.max(0.01, seconds * this.g.stats.trickCd);
  }
  private tell(p: V3, to: V3 | null, on: boolean) {
    this.g.send({ k: "fx", fx: { f: "trick", c: this.cls, p: round(p), to: to && round(to), on } });
  }
  /** What cards add to any trick. */
  private used() {
    this.g.lessons?.did("trick");
    const { build, combat, body, stats } = this.g;
    if (build.trick && combat) combat.trickT = 2.5;
    if (!build.trickster) return;
    body.dashes = Math.min(stats.dashes, body.dashes + 1);
    combat?.topUp(0.33);
  }

  /** The hero fell or was carried off: nothing stays behind. */
  drop() {
    if (this.guarding || this.star) this.tell(this.g.body.p, null, false);
    this.feather = this.star = null;
    this.guarding = false;
    this.steam = this.held = 0;
  }

  update(dt: number, control: boolean) {
    const { input } = this.g;
    if (this.cd > 0) this.cd -= this.g.world.camp ? dt * 4 : dt;
    this.wake += dt;
    this.glow -= dt;
    switch (this.cls) {
      case "gunner":
        if (control && input.hit("trick")) this.exhaust();
        break;
      case "runner":
        if (control && input.hit("trick")) this.feather ? this.follow(this.feather) : this.throwFeather();
        this.flight(dt);
        break;
      case "stoker":
        this.hold(dt, control && input.down("trick"));
        break;
      case "stargazer":
        if (control && input.hit("trick")) this.star ? this.fall(this.star) : this.hang();
        this.shine(dt);
        break;
      default:
        assertNever(this.cls);
    }
  }

  private deny(): boolean {
    if (this.cd <= 0) return false;
    this.g.audio.play("denied", { vol: 0.5, gap: 0.2 });
    return true;
  }

  // ------------------------------------------------------------ the gunner lets the heat out

  private exhaust() {
    if (this.deny()) return;
    const { skills, body, combat, fx, audio, vm, stats, rules } = this.g;
    if (!combat) return;
    const { heat } = skills;
    const full = heat >= HEAT_MAX - 0.5;
    const look = body.look();
    const eye = body.eyePos();
    const p = { x: eye.x + look.x * 0.8, y: eye.y + look.y * 0.8 - 0.1, z: eye.z + look.z * 0.8 };
    const v = { x: look.x * 72, y: look.y * 72, z: look.z * 72 };
    this.g.shots.own({ kind: "fireball", p, v, grav: 2, r: (2.8 + 0.16 * heat) * stats.aoe, dmg: (55 + 15 * heat) * this.might, el: "fire", life: 2, home: 0 });
    this.g.send({ k: "fx", fx: { f: "fireball", p: round(p), v: round(v) } });
    skills.heat = rules.has("gunner_c") ? heat / 2 : 0;
    // A barrel that has given everything away is clean again.
    if (full) {
      combat.refill();
      audio.play("reload_end", { vol: 0.8, rate: 1.2 });
    }
    const m = combat.muzzle();
    fx.burst(m, { n: 10 + Math.round(heat), color: 0xfff0c0, color2: 0xff7a2e, speed: 6, size: 0.4, life: 0.45, shape: SHAPE.fire, dir: { x: look.x * 9, y: look.y * 9, z: look.z * 9 } });
    fx.light(m, 0xff8a3c, 30 + heat * 5, 0.15);
    body.v.x -= look.x * (2 + heat * 0.35);
    body.v.y -= look.y * (2 + heat * 0.35);
    body.v.z -= look.z * (2 + heat * 0.35);
    vm.shot(1.4 + heat * 0.1, 0xff8a3c);
    this.g.kick(1.2 + heat * 0.08);
    audio.play("shot_cannon", { vol: 0.75, rate: 1.35 - heat * 0.03 });
    this.spend(CLASSES.gunner.trick.cd);
    this.used();
  }

  // ------------------------------------------------------------ the runner throws a feather and goes after it

  private throwFeather() {
    if (this.deny()) return;
    const { body, audio, vm } = this.g;
    const d = body.look();
    const eye = body.eyePos();
    this.feather = { p: { x: eye.x + d.x * 0.5, y: eye.y + d.y * 0.5, z: eye.z + d.z * 0.5 }, d, t: 0, in: -2, n: null };
    vm.toss();
    audio.play("shot_swift", { vol: 0.8, rate: 1.25 });
  }
  private flight(dt: number) {
    const f = this.feather;
    if (!f) return;
    const { world, combat, fx, enemies, audio } = this.g;
    f.t += dt;
    if (f.in === -2) {
      const step = FEATHER.speed * dt;
      const wall = world.raycast(f.p, f.d, step);
      const foe = combat?.targets(f.p, f.d, wall?.t ?? step, 0.45)[0];
      const t = foe?.t ?? wall?.t ?? step;
      const to = { x: f.p.x + f.d.x * t, y: f.p.y + f.d.y * t, z: f.p.z + f.d.z * t };
      fx.beam(f.p, to, 0x9ff7e8, 0.09, 0.22);
      f.p = to;
      if (foe && combat) {
        f.in = foe.v.id;
        f.t = 0;
        combat.hit(foe.v, FEATHER.touch * this.might, false, "none", to, false);
        audio.play("grapple_attach", { at: to });
      } else if (wall) {
        f.in = -1;
        f.n = { x: wall.nx, y: wall.ny, z: wall.nz };
        f.t = 0;
        fx.impact(to, f.n, 0x7cf0dc, false);
        audio.play("grapple_attach", { at: to });
      } else if (f.t > FEATHER.fly) this.lose();
      return;
    }
    if (f.in >= 0) {
      const v = enemies.views.get(f.in);
      if (v) f.p = center(v);
      // It outlives the one it struck and hangs where he fell.
      else f.in = -1;
    }
    if (Math.random() < dt * 30) fx.burst(f.p, { n: 1, color: 0xffffff, color2: 0x5fe3d0, speed: 0.6, up: 1.2, size: 0.5, life: 0.4, shape: SHAPE.glint });
    if (f.t > FEATHER.wait) this.lose();
  }
  private lose() {
    this.feather = null;
    this.spend(1.5);
  }
  private follow(f: Feather) {
    const { body, world, fx, audio, combat, enemies, stats } = this.g;
    const from = { ...body.p, y: body.p.y + 1 };
    const v = f.in >= 0 ? enemies.views.get(f.in) : undefined;
    const to = { ...f.p };
    if (v) {
      // An arm's length before the enemy, on the side he came from.
      const c = center(v);
      const x = body.p.x - c.x;
      const z = body.p.z - c.z;
      const l = Math.hypot(x, z) || 1;
      const gap = ENEMIES[v.type].r + 1.5;
      const at = { x: c.x + (x / l) * Math.min(gap, l), y: c.y, z: c.z + (z / l) * Math.min(gap, l) };
      const free = world.clear(c, at);
      to.x = free ? at.x : c.x;
      to.z = free ? at.z : c.z;
      to.y = c.y - 0.9;
    } else {
      const n = f.n ?? { x: -f.d.x, y: 0, z: -f.d.z };
      to.x += n.x * 0.6;
      to.z += n.z * 0.6;
      // On top of a ledge, beside a wall, or under a ceiling.
      to.y += n.y > 0.5 ? 0.05 : n.y < -0.5 ? -2 : -0.9;
    }
    to.y = Math.max(to.y, world.ground(to.x, to.z, to.y + 0.6, 0.6));
    if (world.roof) {
      // The vault may be too low there: the feather stays the hero's best guess, one step back.
      if (world.room(to.x, to.z) < 2.4) {
        to.x = f.p.x - f.d.x * 2;
        to.z = f.p.z - f.d.z * 2;
        to.y = Math.max(f.p.y - f.d.y * 2 - 0.9, world.height(to.x, to.z));
      }
      if (world.room(to.x, to.z) < 2.4) {
        this.lose();
        audio.play("denied", { vol: 0.5 });
        return;
      }
      to.y = Math.min(to.y, world.vault(to.x, to.z) - 1.8);
    }
    body.blink(to, { x: f.d.x * 7, y: 4.5, z: f.d.z * 7 });
    body.dashes = Math.min(stats.dashes, body.dashes + 1);
    const end = { ...to, y: to.y + 1 };
    fx.lightning(from, end, 0x5fe3d0, 0.16, 0.3);
    fx.burst(from, { n: 14, color: 0xffffff, color2: 0x5fe3d0, speed: 5, size: 0.5, life: 0.4, drag: 4, shape: SHAPE.puff });
    fx.ripple(end, 4, 0.04);
    audio.play("ghost_cut", { vol: 0.9 });
    this.tell(from, end, true);
    this.feather = null;
    this.spend(CLASSES.runner.trick.cd);
    if (v && combat) {
      this.prey = v.id;
      this.wake = 0;
      const c = center(v);
      combat.hit(v, FEATHER.strike * this.might, true, "none", c, true);
      fx.beam({ x: c.x - f.d.z * 1.7, y: c.y - 0.7, z: c.z + f.d.x * 1.7 }, { x: c.x + f.d.z * 1.7, y: c.y + 0.8, z: c.z - f.d.x * 1.7 }, 0xbdfff0, 0.2, 0.25);
      this.g.shake(0.35);
      this.g.vm.swing(2, "thrust", 0.3);
    }
    this.used();
  }

  // ------------------------------------------------------------ the stoker stands behind a boiler door

  private hold(dt: number, want: boolean) {
    const { audio, fx, body } = this.g;
    if (this.guarding) {
      this.held += dt;
      this.rest = 0;
      if (!want) this.vent();
      else if (this.steam > 0 && Math.random() < dt * (6 + this.steam * 0.2)) {
        const d = body.look();
        fx.burst({ x: body.p.x + d.x, y: body.p.y + 1.1, z: body.p.z + d.z }, { n: 1, color: 0xffffff, color2: 0xffb45c, speed: 1, up: 2, size: 0.35, grow: 1.2, life: 0.6, add: 0.3, shape: SHAPE.puff });
      }
      return;
    }
    this.rest += dt;
    if (this.rest > DOOR.wait) this.door = Math.min(1, this.door + (dt * DOOR.mend) / this.g.stats.trickCd);
    if (!want || this.cd > 0) return;
    this.guarding = true;
    this.held = this.steam = 0;
    audio.play("valve", { vol: 0.6, rate: 1.3 });
    this.tell(body.p, null, true);
  }
  /** What is left of a blow after the door. Only what comes from the front meets it. */
  block(dmg: number, from: V3): number {
    if (!this.guarding) return dmg;
    const { body, audio, fx, stats, vm } = this.g;
    const dx = from.x - body.p.x;
    const dz = from.z - body.p.z;
    const l = Math.hypot(dx, dz);
    if (l > 0.4 && (dx * Math.sin(body.yaw) + dz * Math.cos(body.yaw)) / l < Math.cos(DOOR.half)) return dmg;
    const perfect = this.held < DOOR.perfect;
    const room = this.door * this.doorMax;
    const took = perfect ? dmg : Math.min(room, dmg);
    this.steam = Math.min(this.doorMax * 1.5, this.steam + took * (perfect ? 2 : 1));
    if (!perfect) this.door = (room - took) / this.doorMax;
    if (this.g.rules.has("stoker_c")) this.g.addShield(took * 0.5);
    const at = { x: body.p.x + (dx / (l || 1)) * 0.9, y: body.p.y + 1.2, z: body.p.z + (dz / (l || 1)) * 0.9 };
    fx.burst(at, { n: perfect ? 18 : 8, color: 0xffffff, color2: 0xffc860, speed: 8, size: 0.18, life: 0.3, streak: 1, gravity: 9 });
    audio.play("crab_block", { vol: 0.9, rate: perfect ? 1.35 : 0.8, gap: 0.05 });
    if (perfect) fx.ripple(at, 4, 0.05);
    vm.struck(perfect ? 0.5 : 0.9, true);
    this.g.shake(0.15);
    if (this.door <= 0.001) {
      this.vent();
      this.spend(DOOR.broken);
      audio.play("shield_break", { rate: 0.7 });
      this.g.toast("Заслонку сорвало", "bad", "Дай ей остыть");
    }
    return dmg - took;
  }
  /** The door opens and everything it has swallowed goes out. */
  private vent() {
    const { body, enemies, combat, fx, audio } = this.g;
    this.guarding = false;
    this.tell(body.p, null, false);
    // A door that was only touched does not push.
    if (this.held < 0.12 || !combat) return;
    const look = body.look();
    const eye = body.eyePos();
    const k = this.heat;
    const reach = 5 + 4 * k;
    const dmg = 35 * this.might + this.steam * 2.4 * this.might;
    for (const v of [...enemies.views.values()]) {
      const c = center(v);
      const d = Math.hypot(c.x - eye.x, c.y - eye.y, c.z - eye.z) || 1;
      if (d - ENEMIES[v.type].r > reach || ((c.x - eye.x) * look.x + (c.y - eye.y) * look.y + (c.z - eye.z) * look.z) / d < 0.5 || !this.g.world.clear(eye, c)) continue;
      combat.hit(v, dmg * (1 - 0.4 * clamp01(d / reach)), false, k > 0.4 ? "fire" : "none", c, true);
    }
    // The push itself is the host's business.
    this.g.boom({ x: body.p.x + look.x * 1.2, y: body.p.y + 1, z: body.p.z + look.z * 1.2 }, reach / this.g.stats.aoe, 0, "none", 12 + 10 * k, false);
    fx.flame({ x: eye.x + look.x * 0.6, y: eye.y - 0.3, z: eye.z + look.z * 0.6 }, look, reach, body.v);
    for (let i = 0; i < 8 + 18 * k; i++) fx.burst({ x: eye.x + look.x, y: eye.y - 0.3, z: eye.z + look.z }, { n: 1, color: 0xffffff, color2: 0xffd9a0, speed: 3.5, size: 0.7, grow: 2.4, life: 0.7, drag: 2.2, add: 0.25, shape: SHAPE.puff, dir: { x: look.x * 14, y: look.y * 14, z: look.z * 14 } });
    audio.play("geyser", { vol: 0.5 + 0.4 * k, rate: 1.3 - 0.3 * k });
    this.g.shake(0.2 + 0.4 * k);
    this.g.vm.cast(0xffc860);
    this.steam = 0;
    this.spend(DOOR.gap);
    this.used();
  }

  // ------------------------------------------------------------ the stargazer hangs a star that repeats him

  private hang() {
    if (this.deny()) return;
    const { body, world, combat, audio, vm, fx } = this.g;
    const eye = body.eyePos();
    const look = body.look();
    const wall = world.raycast(eye, look, 18);
    const foe = combat?.targets(eye, look, wall?.t ?? 18, 0.4)[0];
    const t = Math.max(1.5, (foe?.t ?? wall?.t ?? 18) - 1);
    const p = { x: eye.x + look.x * t, y: eye.y + look.y * t, z: eye.z + look.z * t };
    p.y = Math.max(p.y, world.height(p.x, p.z) + 2.2);
    if (world.roof) p.y = Math.min(p.y, world.vault(p.x, p.z) - 0.6);
    this.star = { p, t: STAR.life, due: 0, sum: 0, beat: 0 };
    fx.beam(this.g.combat?.muzzle() ?? eye, p, CLASSES.stargazer.color, 0.1, 0.3);
    fx.shell(p, 0.3, 2.4, 0.4, 0xffe9a0);
    audio.play("star_hit", { at: p, vol: 0.9, rate: 0.75 });
    vm.cast(0xffe9a0);
    this.tell(p, null, true);
    this.used();
  }
  /** One hit of the hero, by a weapon or a spell: the star remembers its share of it. */
  echo(dmg: number) {
    if (!this.star) return;
    this.star.due += dmg * STAR.share;
  }
  private shine(dt: number) {
    const s = this.star;
    if (!s) return;
    const { fx, combat, audio } = this.g;
    s.t -= dt;
    s.beat -= dt;
    if (this.glow <= 0) {
      this.glow = 0.05;
      fx.burst(s.p, { n: 1, color: 0xffffff, color2: 0xffe07a, speed: 0.2, size: 1.5, life: 0.16, shape: SHAPE.glint });
      if (Math.random() < 0.5) fx.burst(s.p, { n: 1, color: 0xffe9a0, color2: 0xb39bff, speed: 1.4, size: 0.16, life: 0.7, spread: 0.3 });
    }
    if (s.due > 0 && s.beat <= 0) {
      s.beat = STAR.beat;
      const v = combat?.nearest(s.p, STAR.reach, new Set());
      if (v && combat) {
        const c = center(v);
        fx.beam(s.p, c, 0xffe9a0, 0.09, 0.16);
        combat.hit(v, s.due, false, "none", c, false);
        audio.play("star_hit", { at: s.p, vol: 0.35, rate: 1.6, vary: 0.2, gap: 0.08 });
        s.sum += s.due;
        // With nobody near it keeps the blow for the next one to come.
        s.due = 0;
      }
    }
    if (s.t <= 0) this.fall(s);
  }
  /** The star comes down: a second press calls it early, on the heads one likes. */
  private fall(s: Star) {
    const { fx, audio } = this.g;
    this.star = null;
    fx.star(s.p, 0xffe9a0);
    fx.element(s.p, "light", 5.5);
    audio.play("explosion_big", { at: s.p, vol: 0.7, rate: 1.2 });
    this.g.boom(s.p, 5.5, 80 * this.might + Math.min(s.sum * 0.4, 420 * this.might), "light", 9, false);
    this.g.shakeAt(s.p, 0.4);
    this.tell(s.p, null, false);
    this.spend(CLASSES.stargazer.trick.cd);
  }

  // ------------------------------------------------------------ what the fight tells

  killed(id: number) {
    if (this.cls === "runner" && this.wake < 1.2 && id === this.prey && this.g.rules.has("runner_c")) {
      this.cd = 0;
      this.g.audio.play("skill_ready", { vol: 0.6, rate: 1.2 });
    }
  }
  /** Something of the hero's to be drawn on the crosshair: a feather that waits to be followed. */
  get mark() {
    return !!this.feather && this.feather.in !== -2;
  }
  /** An enemy that carries the feather. */
  marked(v: EnemyView) {
    return this.feather?.in === v.id;
  }
}
