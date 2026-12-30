import { assertNever, clamp01, lerp, type V3 } from "../core/util";
import { BARRAGE_TIME, CLASSES, HEAT_MAX, STAR_SHOTS, type ClassId } from "../data/classes";
import { ENEMIES } from "../data/enemies";
import type { Flag } from "../data/tree";
import type { Element } from "../data/weapons";
import type { Game } from "../game";
import { SHAPE } from "../render/fx";
import type { EnemyView } from "../render/actors";
import type { Pound } from "./body";
import { center, round, spellScale } from "./combat";

const DUEL_MAX = 15;
const LUNGE_TIME = 0.21;
const SECOND_CD = 45;

/** Class ability, class passive and everything that style cards add to the way the player moves and fights. */
export class Skills {
  readonly cls: ClassId;
  cd = 0;
  max: number;
  /** Seconds of the gunner's barrage left. */
  barrage = 0;
  heat = 0;
  starShots = 0;
  duel = 0;
  planted = false;
  private starEl: Element = "none";
  private barrageMax = BARRAGE_TIME;
  private heatHold = 0;
  private staticT = 0;
  private ironT = 0;
  private rageT = 0;
  private dodgeT = 0;
  private gustT = 0;
  private chaseT = 0;
  private riposteT = 0;
  /** Hits of the frenzy keystone and how long they hold. */
  private fury = 0;
  private furyT = 0;
  private juggleT = 0;
  private still = 0;
  private duelId = -1;
  private shotId = 0;
  private counted = 0;
  private secondCd = 0;
  private lungeT = 9;
  private readonly struck = new Set<number>();
  private last: V3 | null = null;
  private trailT = 0;
  private iceT = 0;
  private streak = 0;
  private streakT = 0;

  constructor(private readonly g: Game) {
    this.cls = g.profile.cls;
    this.max = CLASSES[this.cls].skill.cd;
  }

  private has(id: Flag) {
    return this.g.rules.has(id);
  }
  /** Damage of abilities follows the island, the tree and the damage cards. */
  private get power() {
    const { stats, stage } = this.g;
    return stats.skill * spellScale(stage) * (0.5 + 0.5 * Math.max(stats.dmg, stats.spell));
  }

  // ------------------------------------------------------------ multipliers

  rate(): number {
    const { build, body } = this.g;
    let m = 1 + this.heat * 0.02;
    if (this.barrage > 0) m += 0.4;
    if (this.rageT > 0) m += 0.2;
    if (this.gustT > 0) m += 0.3;
    if (this.chaseT > 0 && this.g.combat?.weapon.kind === "melee") m += 0.25;
    if (this.planted) m += 0.5;
    if (build.glide && body.gliding) m += 0.35;
    return m;
  }
  /** Added to the ordinary damage bonuses of the moment. */
  damage(): number {
    const { build, body } = this.g;
    let m = 0;
    if (this.cls === "runner") m += clamp01((body.speed - 9) / 11) * (0.35 + 0.2 * (build.r_wind ?? 0));
    if (this.has("storm")) m += lerp(-0.3, 0.5, clamp01(body.speed / 13));
    if (this.has("airborne") && !body.grounded) m += 0.25;
    if (build.g_heat) m += this.heat * 0.01;
    if (build.recoil) m += body.grounded ? -0.1 : 0.35;
    if (build.berserk) m += 0.7 * this.g.wounds;
    if (build.duel) m += this.duel * 0.05;
    if (this.juggleT > 0) m += 0.5;
    if (this.dodgeT > 0) m += 0.3;
    if (this.starShots > 0) m += 0.4 + 0.2 * (build.s_charge ?? 0);
    return m;
  }
  /** Share of incoming damage that gets through. */
  taken(): number {
    return (this.planted ? 0.6 : 1) * (this.ironT > 0 ? 0.5 : 1) * (this.has("wall") && this.crowded() ? 0.85 : 1);
  }
  private crowded() {
    const { p } = this.g.body;
    for (const v of this.g.enemies.views.values()) if (Math.hypot(v.x - p.x, v.y - p.y, v.z - p.z) - ENEMIES[v.type].r < 6) return true;
    return false;
  }

  // ------------------------------------------------------------ blades

  /** Multiplier of the next blade swing; a riposte is spent on it. */
  blade(): number {
    const m = (1 + 0.05 * this.fury) * (this.riposteT > 0 ? 2 : 1);
    this.riposteT = 0;
    return m;
  }
  bladeHit() {
    if (!this.has("frenzy")) return;
    this.fury = Math.min(10, this.fury + 1);
    this.furyT = 3;
  }
  /** Extra damage against an enemy nobody has hurt much yet. */
  opener(v: EnemyView): number {
    return this.has("opener") && v.hp > 0.9 ? 1.4 : 1;
  }
  /** Element forced onto the next shot, if any. */
  element(): Element | null {
    if (this.starShots > 0) return this.starEl;
    if (this.staticT > 0) return "shock";
    if (this.barrage > 0) return "fire";
    return null;
  }
  get heatMax() {
    return this.g.build.g_heat ? 18 : HEAT_MAX;
  }

  // ------------------------------------------------------------ combat hooks

  /** Called once per trigger pull. Returns true when the shot is free. */
  shot(look: V3, kick: number): boolean {
    const { body, build } = this.g;
    this.shotId++;
    if (build.recoil && !body.grounded) {
      const k = 3.4 * kick;
      body.v.x -= look.x * k;
      body.v.y -= look.y * k * 1.15;
      body.v.z -= look.z * k;
      const sp = Math.hypot(body.v.x, body.v.y, body.v.z);
      if (sp > 27) for (const a of ["x", "y", "z"] as const) body.v[a] *= 27 / sp;
    }
    if (this.barrage > 0) return true;
    return this.has("thrift") && Math.random() < 0.2;
  }
  /** After the volley, so all its pellets share one charge. */
  afterShot() {
    if (this.starShots > 0) this.starShots--;
  }

  hit(v: EnemyView) {
    if (this.counted === this.shotId) return;
    this.counted = this.shotId;
    const { build, audio } = this.g;
    if (this.cls === "gunner") {
      this.heat = Math.min(this.heatMax, this.heat + (this.has("gunner_a") ? 2 : 1));
      this.heatHold = 1.8;
    }
    if (!build.duel) return;
    if (v.id === this.duelId) this.duel = Math.min(DUEL_MAX, this.duel + 1);
    else {
      this.duelId = v.id;
      this.duel = 0;
    }
    if (this.duel > 0) audio.play("duel_hit", { vol: 0.25 + this.duel * 0.02, rate: 0.8 + this.duel * 0.06, vary: 0, gap: 0.07 });
  }

  kill(id: number) {
    const { build, audio } = this.g;
    if (this.has("rage")) this.rageT = 2.5;
    if (this.has("thaw")) this.g.heal(this.g.stats.maxHp * 0.03, true);
    if (this.has("chase") && this.g.combat?.weapon.kind === "melee") {
      this.chaseT = 2.5;
      this.g.body.dashes = Math.min(this.g.stats.dashes, this.g.body.dashes + 1);
    }
    if (this.barrage > 0 && build.g_chain) this.barrage = Math.min(this.barrageMax, this.barrage + 0.6);
    if (build.r_reset && this.lungeT < 1.2 && this.struck.has(id)) this.ready();
    this.streak = this.streakT > 0 ? this.streak + 1 : 0;
    this.streakT = 2.2;
    if (this.streak > 0) audio.play("streak", { vol: 0.5, rate: 2 ** (Math.min(this.streak, 12) / 12), vary: 0, gap: 0.05 });
  }

  cast(el: Element) {
    if (this.cls === "stargazer") {
      this.starShots = STAR_SHOTS + 4 * (this.g.build.s_charge ?? 0);
      this.starEl = el;
    }
    if (this.has("resonance")) this.g.combat?.refill();
  }
  swapped() {
    if (!this.g.build.juggler) return;
    this.juggleT = 1.5;
    this.g.combat?.refill();
    this.g.audio.play("reload_end", { vol: 0.5, rate: 1.3 });
  }
  reloaded(empty: number) {
    const { build, body, stats, fx, audio } = this.g;
    if (!build.casings || empty < 0.15) return;
    const p = { ...body.p, y: body.p.y + 1 };
    const r = 3.5 + 3.5 * empty;
    this.g.boom(p, r, 120 * empty * stats.dmg * spellScale(this.g.stage), "none", 9, false);
    fx.shell(p, 0.6, r, 0.35, 0xffc878);
    fx.ripple(p, r, 0.03, 0.35);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      fx.casings.add(p, { x: Math.cos(a) * 11, y: 2 + Math.random() * 3, z: Math.sin(a) * 11 }, 0.1, 0xffc46a, 1.6);
    }
    audio.play("reload_nova", { vol: 0.35 + 0.45 * empty });
  }

  /** An enemy projectile went through the player during a dash. */
  dodged(p: V3) {
    const { audio, fx, body, stats } = this.g;
    audio.play("dodge", { vol: 0.8, gap: 0.12 });
    fx.burst(p, { n: 3, color: 0xffffff, color2: 0x7cf0dc, speed: 1, size: 1, life: 0.3, shape: SHAPE.glint });
    if (!this.has("dodge")) return;
    this.dodgeT = 2;
    body.dashes = Math.min(stats.dashes, body.dashes + 1);
  }

  /** The tree's last-moment shield. */
  hurt(hpShare: number) {
    if (this.has("riposte")) this.riposteT = 4;
    if (hpShare > 0.3 || this.secondCd > 0 || !this.has("second")) return;
    this.secondCd = SECOND_CD;
    this.g.addShield(this.g.stats.maxHp * 0.45);
    this.g.fx.shell({ ...this.g.body.p, y: this.g.body.p.y + 1 }, 0.6, 3.4, 0.6, 0xffd98a);
    this.g.audio.play("shield_break", { rate: 1.4, vol: 0.7 });
    this.g.toast("Упрямый огонёк", "gold", "Щит принял удар на себя");
  }

  // ------------------------------------------------------------ movement hooks

  dash() {
    if (this.g.build.ghost) this.g.audio.play("ghost_cut", { vol: 0.8 });
    if (this.has("gust")) this.gustT = 2;
    this.struck.clear();
    this.last = null;
  }
  land(pound: Pound | null, p: V3) {
    if (pound?.skill) this.quake(p);
    else if (pound && this.g.build.meteor) {
      const drop = Math.max(0, pound.from - p.y);
      const k = clamp01((drop - 1) / 14);
      const r = 4 + 5 * k;
      this.g.boom({ ...p, y: p.y + 0.6 }, r, (70 + 210 * k) * this.g.stats.dmg * spellScale(this.g.stage), "none", 14, false);
      this.g.fx.slam(p, r, 0xffc878);
      this.g.audio.play("slam", { vol: 0.5 + 0.5 * k, rate: 1.15 - 0.2 * k });
      this.g.send({ k: "fx", fx: { f: "slam", p: round(p), r } });
      this.g.shake(0.35 + 0.4 * k);
    }
  }
  lungeEnd() {
    const { body, build, fx, audio, combat } = this.g;
    if (build.r_static) this.staticT = 4;
    if (!this.has("runner_b") || !combat) return;
    const from = { ...body.p, y: body.p.y + 1 };
    const seen = new Set<number>();
    for (let i = 0; i < 5; i++) {
      const v = combat.nearest(from, 13, seen);
      if (!v) break;
      seen.add(v.id);
      fx.lightning(from, center(v), 0xc69bff, 0.2, 0.3);
      combat.hit(v, 75 * this.power, false, "shock", center(v), false);
    }
    if (seen.size) audio.play("spell_chain", { vol: 0.8 });
  }
  kicked(enemy: number) {
    const { build, body, enemies, audio, fx } = this.g;
    const v = enemies.views.get(enemy);
    if (!build.harpoon || !v) return;
    const c = center(v);
    this.g.boom(c, 3, 150 * this.g.stats.dmg * spellScale(this.g.stage), "none", 16, false);
    fx.explosion(c, 2.6, 0x7cf0dc);
    audio.play("hook_strike");
    this.g.shake(0.4);
    body.hookCd = 0;
    body.v.y = 10;
    body.jumpsLeft = Math.max(body.jumpsLeft, 1);
    body.invuln = Math.max(body.invuln, 0.35);
  }

  // ------------------------------------------------------------ ability

  private ready() {
    this.cd = 0;
    this.g.audio.play("skill_ready", { vol: 0.7 });
  }

  use() {
    const { audio, body, fx } = this.g;
    if (this.cd > 0 || this.barrage > 0 || body.pound?.skill || body.lungeT > 0) {
      audio.play("denied", { vol: 0.5, gap: 0.2 });
      return;
    }
    const def = CLASSES[this.cls];
    const look = body.look();
    const at = { ...body.p, y: body.p.y + 1 };
    let marks: V3[] = [];
    switch (this.cls) {
      case "gunner":
        this.barrage = this.barrageMax = (BARRAGE_TIME + 2 * (this.g.build.g_long ?? 0)) * (0.7 + 0.3 * this.g.stats.skill);
        this.g.combat?.refill();
        fx.shell(at, 0.5, 5, 0.5, def.color);
        fx.ripple(at, 5, 0.04);
        fx.burst(at, { n: 26, color: 0xfff0c0, color2: def.color, speed: 9, up: 3, size: 0.2, life: 1.1, gravity: -2, drag: 2.5 });
        break;
      case "runner":
        this.struck.clear();
        this.last = null;
        this.lungeT = 0;
        body.lunge(look, LUNGE_TIME);
        fx.ripple(at, 5, 0.05);
        fx.light(at, def.color, 90, 0.35);
        fx.burst(at, { n: 24, color: 0xffffff, color2: 0xc69bff, speed: 11, size: 0.26, life: 0.45, streak: 1, drag: 3 });
        break;
      case "stoker":
        body.leap(look);
        fx.burst(body.p, { n: 16, color: 0xcfc6bb, color2: 0xa79f98, speed: 5, size: 0.9, grow: 3, life: 0.9, drag: 3, add: 0, shape: SHAPE.puff });
        break;
      case "stargazer": {
        const list = this.sky(look);
        if (!list.length) {
          audio.play("denied", { vol: 0.5 });
          this.g.toast("В этой стороне никого", "info");
          return;
        }
        marks = list.map(center);
        this.starfall(list);
        break;
      }
      default:
        assertNever(this.cls);
    }
    audio.play(`skill_${this.cls === "stoker" ? "tank" : this.cls === "stargazer" ? "star" : this.cls}`);
    this.g.vm.cast(def.color);
    this.g.shake(0.25);
    this.cd = this.max = def.skill.cd * this.g.stats.skillCd;
    this.g.lessons?.did("skill");
    this.g.send({ k: "fx", fx: { f: "skill", c: this.cls, p: round(at), b: (this.cls === "runner" ? [{ x: at.x + look.x * 13, y: at.y + look.y * 13, z: at.z + look.z * 13 }] : marks).slice(0, 24).map(round) } });
  }

  private sky(look: V3): EnemyView[] {
    const { body, enemies, build } = this.g;
    const eye = body.eyePos();
    const n = 7 + 4 * (build.s_more ?? 0);
    const seen = [...enemies.views.values()].flatMap((v) => {
      const c = center(v);
      const d = Math.hypot(c.x - eye.x, c.y - eye.y, c.z - eye.z) || 1;
      const dot = ((c.x - eye.x) * look.x + (c.y - eye.y) * look.y + (c.z - eye.z) * look.z) / d;
      return d < 52 && dot > 0.55 ? [{ v, w: d - dot * 30 - (ENEMIES[v.type].boss ? 40 : 0) }] : [];
    }).sort((a, b) => a.w - b.w).map((e) => e.v);
    if (!seen.length) return [];
    // A lone boss takes every star of the sky.
    return Array.from({ length: n }, (_, i) => seen[i % seen.length]).slice(0, seen.some((v) => ENEMIES[v.type].boss) ? n : Math.min(n, seen.length * 2));
  }

  private starfall(list: EnemyView[]) {
    const { fx, audio } = this.g;
    const color = CLASSES.stargazer.color;
    const twice = this.has("stargazer_b");
    // The chart itself: lines between the marked enemies, drawn overhead.
    list.slice(1).forEach((v, i) => {
      const a = center(list[i]);
      const b = center(v);
      fx.beam({ ...a, y: a.y + 3.4 }, { ...b, y: b.y + 3.4 }, color, 0.07, 0.9);
    });
    let last = center(list[0]);
    const strike = (id: number, spot: V3) => {
      const v = this.g.enemies.views.get(id);
      last = v ? center(v) : spot;
      fx.star(last, 0xffe9a0);
      audio.play("star_hit", { at: last, vol: 0.9, vary: 0.12, gap: 0.02 });
      this.g.boom(last, 2.6, 115 * this.power, "light", 5, false);
      this.g.shakeAt(last, 0.25);
      if (this.has("stargazer_a")) this.g.heal(4, true);
    };
    list.forEach((v, i) => {
      const spot = center(v);
      this.g.later(0.3 + i * 0.09, () => strike(v.id, spot));
      if (twice && i % 2) this.g.later(0.75 + i * 0.09, () => strike(v.id, spot));
    });
    if (this.g.build.s_nova) {
      this.g.later(0.55 + list.length * 0.09, () => {
        fx.element(last, "light", 8);
        audio.play("explosion_big", { at: last });
        this.g.boom(last, 8, 260 * this.power, "light", 14, false);
      });
    }
  }

  private quake(p: V3) {
    const { build, fx, audio, enemies } = this.g;
    const hot = this.has("stoker_b");
    const r = 8 * (hot ? 1.25 : 1);
    const wave = (k: number, dmg: number) => {
      this.g.boom({ ...p, y: p.y + 0.6 }, r * k, dmg * this.power, hot ? "fire" : "none", 20, false);
      fx.slam(p, r * k * 0.9, CLASSES.stoker.color);
    };
    let near = 0;
    for (const v of enemies.views.values()) if (Math.hypot(v.x - p.x, v.z - p.z) - ENEMIES[v.type].r < r * this.g.stats.aoe) near++;
    wave(1, 190);
    if (near) this.g.addShield(Math.min(near, 10) * 13);
    if (build.t_iron) this.ironT = 5;
    if (build.t_quake) {
      this.g.later(0.6, () => {
        wave(1.45, 120);
        audio.play("slam", { vol: 0.8, rate: 0.85 });
        this.g.shake(0.5);
      });
    }
    audio.play("slam");
    this.g.shake(0.9);
    this.g.send({ k: "fx", fx: { f: "slam", p: round(p), r } });
  }

  // ------------------------------------------------------------ frame

  update(dt: number, control: boolean) {
    const { body, input, build, stats, fx, audio } = this.g;
    if (this.cd > 0) {
      this.cd -= this.g.world.camp ? dt * 4 : dt;
      if (this.cd <= 0) this.ready();
    }
    for (const k of ["staticT", "ironT", "rageT", "dodgeT", "juggleT", "gustT", "chaseT", "riposteT", "furyT", "secondCd", "streakT"] as const) this[k] = Math.max(0, this[k] - dt);
    if (this.furyT <= 0) this.fury = 0;
    this.lungeT += dt;
    this.heatHold -= dt;
    if (this.heatHold <= 0) this.heat = Math.max(0, this.heat - dt * 7);
    if (this.duel > 0 && !this.g.enemies.views.has(this.duelId)) this.duel = 0;

    if (control && input.hit("skill")) this.use();
    if (this.barrage > 0) {
      this.barrage -= dt;
      const m = this.g.combat?.muzzle();
      if (m && Math.random() < dt * 40) fx.burst(m, { n: 1, color: 0xfff0c0, color2: 0xff7a2e, speed: 1.2, up: 1.4, size: 0.09, life: 0.7, gravity: -2 });
      if (this.barrage <= 0 && this.has("gunner_b")) {
        const p = { ...body.p, y: body.p.y + 1 };
        this.g.boom(p, 8, 150 * this.power, "fire", 14, false);
        fx.slam(body.p, 7, CLASSES.gunner.color);
        audio.play("explosion_big", { vol: 0.8 });
      }
    }
    audio.loop("barrage_loop", this.barrage > 0 ? 0.7 : 0);
    audio.loop("glide_loop", body.gliding ? 0.6 : 0);
    audio.loop("wind_loop", clamp01((Math.hypot(body.speed, body.v.y) - 13) / 22) * 0.75, 0.8 + clamp01(body.speed / 40) * 0.5);
    audio.loop("ice_loop", body.sliding && build.skater ? 0.6 : 0, 0.8 + clamp01(body.speed / 30) * 0.5);

    this.still = body.grounded && body.speed < 1.2 && control ? this.still + dt : 0;
    const plant = !!build.bastion && this.still > 0.5;
    if (plant && !this.planted) {
      fx.shell({ ...body.p, y: body.p.y + 0.8 }, 3, 1.5, 0.35, 0xffd98a);
      audio.play("shield_break", { rate: 0.7, vol: 0.4 });
    }
    this.planted = plant;
    if (plant && Math.random() < dt * 14) {
      const a = Math.random() * 6.28;
      fx.burst({ x: body.p.x + Math.cos(a) * 1.6, y: body.p.y + 0.1, z: body.p.z + Math.sin(a) * 1.6 }, { n: 1, color: 0xffe9b0, color2: 0xffb45c, speed: 0.1, up: 2, size: 0.13, life: 0.8, drag: 0.4 });
    }
    body.haste = build.berserk ? 1 + 0.25 * this.g.wounds : 1;

    this.sweep();
    this.trails(dt, stats.spell);
    this.last = { ...body.p };
  }

  /** Damage along the path of a dash or a lunge: each enemy once. */
  private sweep() {
    const { body, enemies, build, fx } = this.g;
    const lunge = body.lungeT > 0;
    const ram = this.cls === "stoker" && body.dashT > 0;
    const cut = !!build.ghost && body.dashT > 0;
    if (!this.last || !(lunge || ram || cut)) return;
    const a = this.last;
    const b = body.p;
    for (const v of enemies.views.values()) {
      if (this.struck.has(v.id)) continue;
      const c = center(v);
      if (toSegment({ ...c, y: c.y - 1 }, a, b) > ENEMIES[v.type].r + (lunge ? 2 : 1.25)) continue;
      this.struck.add(v.id);
      if (lunge) {
        this.g.combat?.hit(v, 110 * this.power, false, "shock", c, false);
        fx.lightning({ ...b, y: b.y + 1 }, c, 0xc69bff, 0.16, 0.25);
        fx.burst(c, { n: 10, color: 0xffffff, color2: 0xc69bff, speed: 10, size: 0.25, life: 0.4, streak: 1 });
        this.cd = Math.max(0.2, this.cd - 0.6);
        this.g.audio.play("zap", { at: c, gap: 0.03 });
      }
      if (ram) {
        const k = 1 + (build.t_ram ?? 0);
        this.g.boom(c, 1.4, 45 * k * this.power, build.t_ram ? "fire" : "none", 17, false);
        fx.impact(c, { x: 0, y: 1, z: 0 }, 0xffc860, true);
        this.g.audio.play("hook_strike", { at: c, vol: 0.7, gap: 0.05 });
        this.g.shake(0.2);
      }
      if (cut) {
        this.g.combat?.hit(v, 70 * this.g.stats.dmg * spellScale(this.g.stage), true, "none", c, true);
        const n = { x: -(b.z - a.z), z: b.x - a.x };
        const l = Math.hypot(n.x, n.z) || 1;
        fx.beam({ x: c.x - (n.x / l) * 1.8, y: c.y - 0.6, z: c.z - (n.z / l) * 1.8 }, { x: c.x + (n.x / l) * 1.8, y: c.y + 0.7, z: c.z + (n.z / l) * 1.8 }, 0xbdfff0, 0.16, 0.22);
      }
    }
  }

  private trails(dt: number, spell: number) {
    const { body, fx, build, world } = this.g;
    this.trailT -= dt;
    const p = body.p;
    if (this.last && this.trailT <= 0) {
      this.trailT = 0.02;
      const mid = { x: p.x, y: p.y + 0.9, z: p.z };
      if (body.lungeT > 0) {
        fx.lightning({ ...this.last, y: this.last.y + 0.9 }, mid, 0xc69bff, 0.3, 0.45);
        fx.burst(mid, { n: 5, color: 0xffffff, color2: 0x5fe3d0, speed: 4, size: 0.24, life: 0.5, drag: 3, spread: 0.8 });
      } else if (body.dashT > 0) {
        fx.burst(mid, { n: 4, color: 0xe8fff8, color2: build.ghost ? 0x8ff0e0 : 0xffc878, speed: 1.5, size: build.ghost ? 0.7 : 0.34, life: 0.4, drag: 4, spread: 0.7, shape: build.ghost ? SHAPE.puff : SHAPE.glow });
      } else if (body.pound) fx.burst(mid, { n: 3, color: 0xfff0c0, color2: 0xff9a4a, speed: 1, size: 0.4, life: 0.35, drag: 2, spread: 0.7, shape: SHAPE.fire });
    }
    if (body.gliding && Math.random() < dt * 26) {
      const side = Math.random() < 0.5 ? -1 : 1;
      const cs = Math.cos(body.yaw);
      const sn = Math.sin(body.yaw);
      fx.burst({ x: p.x - cs * side * 1.2, y: p.y + 1.5, z: p.z + sn * side * 1.2 }, { n: 1, color: 0xfff6dc, color2: 0xb39bff, speed: 0.5, up: -0.6, size: 0.15, life: 1.1, drag: 1 });
    }
    if (body.sliding) {
      const color = build.skater ? 0x8fe8ff : 0xffc27a;
      if (Math.random() < dt * 45) {
        fx.burst({ ...p, y: p.y + 0.08 }, { n: 1, color: 0xffffff, color2: color, speed: 3, up: 1.6, size: 0.12, life: 0.45, gravity: 9, streak: 1, dir: { x: body.v.x * 0.3, y: 0, z: body.v.z * 0.3 } });
      }
      if (Math.random() < dt * 16) fx.burst(p, { n: 1, color: 0xa79f98, speed: 0.8, up: 0.5, size: 0.4, grow: 1.6, life: 0.7, add: 0, shape: SHAPE.puff });
      this.iceT -= dt;
      if (build.skater && this.iceT <= 0) {
        this.iceT = 0.22;
        fx.mark(p, 1.7, 1, 1.5);
        if (this.g.combat?.nearest({ ...p, y: p.y + 0.8 }, 3, new Set())) this.g.boom({ ...p, y: p.y + 0.6 }, 2.8, 16 * spell * spellScale(this.g.stage), "frost", 2, false);
      }
    } else if (body.grounded && body.speed > 7 && Math.random() < dt * 7) {
      fx.burst({ x: p.x, y: world.height(p.x, p.z) + 0.1, z: p.z }, { n: 1, color: 0x9a928c, speed: 0.6, up: 0.6, size: 0.26, grow: 1.1, life: 0.55, add: 0, shape: SHAPE.puff });
    }
  }

  /** What the HUD shows next to the ability: stacks of the passive, if the class counts any. */
  get pips(): { n: number; max: number } | null {
    switch (this.cls) {
      case "gunner":
        return { n: Math.floor(this.heat), max: this.heatMax };
      case "stargazer":
        return { n: this.starShots, max: STAR_SHOTS + 4 * (this.g.build.s_charge ?? 0) };
      case "runner":
        return { n: Math.round(clamp01((this.g.body.speed - 9) / 11) * 10), max: 10 };
      case "stoker":
        return null;
      default:
        return assertNever(this.cls);
    }
  }
  /** Share of the active effect left, 0 when nothing is running. */
  get active() {
    return this.barrage > 0 ? this.barrage / this.barrageMax : this.ironT > 0 ? this.ironT / 5 : this.staticT > 0 ? this.staticT / 4 : 0;
  }
}

function toSegment(c: V3, a: V3, b: V3) {
  const x = b.x - a.x;
  const y = b.y - a.y;
  const z = b.z - a.z;
  const l = x * x + y * y + z * z;
  const t = l > 1e-6 ? clamp01(((c.x - a.x) * x + (c.y - a.y) * y + (c.z - a.z) * z) / l) : 0;
  return Math.hypot(c.x - a.x - x * t, c.y - a.y - y * t, c.z - a.z - z * t);
}
