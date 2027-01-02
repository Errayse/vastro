import * as THREE from "three";
import { assertNever, clamp, clamp01, lerp, type V3 } from "../core/util";
import { ENEMIES, FROZEN_DOLL, ICED, PLATE, SHOCKED, WARD } from "../data/enemies";
import { NATIVE } from "../data/classes";
import { FAR, gunDef, type GunDef } from "../data/gear";
import { KNACK, moveAt, MOVES, type Move } from "../data/moves";
import { isNative, masteryLevel } from "../data/meta";
import { sizeOf } from "../data/ranks";
import { SPELLS, type SpellId } from "../data/spells";
import { DARK_MAX } from "../data/abyss";
import { BLOOD_BACK, ELEMENT_COLOR, ELEMENTS, isFlying, type Element, type WeaponDef, type WeaponId } from "../data/weapons";
import type { Game } from "../game";
import { jolt, weakPoint, type EnemyView } from "../render/actors";
import { steadied } from "../render/aim";
import { DECAL } from "../render/decals";
import { SHAPE } from "../render/fx";
import { ES, SF, type HitTuple } from "../sim/protocol";

export interface Slot {
  id: WeaponId;
  ammo: number;
  /** The mark of master Horn: an element and a quarter more damage. */
  seal?: Element;
}
const SEAL_DMG = 1.25;
const LIFE: Partial<Record<WeaponDef["kind"], number>> = { disc: 3.4, star: 3, mine: 16, swift: 4 };
interface RayTarget {
  v: EnemyView;
  t: number;
  weak: boolean;
}

export const spellScale = (stage: number) => 1 + 0.28 * stage;

/** Everything the player shoots and casts. Hits are found on this screen, then reported to the host. */
export class Combat {
  slots: [Slot, Slot];
  cur = 0;
  reloadT = 0;
  reloadDur = 1;
  charge = 0;
  spells: { id: SpellId; cd: number; max: number }[];
  bloom = 0;
  fired = 0;
  breathT = 0;
  /** Seconds a trick just done still helps. */
  trickT = 0;
  perpetual = 0;
  /** Seconds a weapon that lives on kills stays satisfied. */
  private fed = 0;
  private fireT = 0;
  private swapT = 0;
  private novaN = 0;
  private hits: HitTuple[] = [];
  private queued = false;
  /** Needles stuck in each enemy, and how long they hold. */
  private readonly pins = new Map<number, { n: number; t: number }>();
  /** How far the bow was drawn for the arrow being loosed. */
  private draw = 1;
  private burning = 0;
  /** Shots of a burst still to leave. */
  private burst = 0;
  private burstT = 0;
  /** How far the barrels have spun up, 0 to 1. */
  private spun = 0;
  /** A blow that waits for the ground. */
  private plunge: { def: GunDef; mul: number; move: Move; from: number; t: number } | null = null;
  /** Shots of the revolver that found somebody, one after another, and whether this one did. */
  private row = 0;
  private found = false;
  /** Bullets of the smg that hit since the last bee. */
  private hive = 0;
  /** Blows in a row and the time left to go on with them. */
  private combo = 0;
  private comboT = 0;
  /** The enemy a beam rests on and how hot it has become, 0 to 1. */
  private beamOn = -1;
  private beamHeat = 0;
  private readonly tmp = new THREE.Vector3();
  private readonly defs = new Map<WeaponId, GunDef>();

  constructor(private readonly g: Game, weapons: [WeaponId, WeaponId], spells: [SpellId, SpellId]) {
    this.slots = [{ id: weapons[0], ammo: 0 }, { id: weapons[1], ammo: 0 }];
    this.spells = spells.map((id) => ({ id, cd: 0, max: SPELLS[id].cd }));
    for (const s of this.slots) s.ammo = this.magOf(s.id);
    g.vm.setWeapon(this.slots[0].id);
    // Both weapons are built now: the first change of hands must not hold up the game.
    g.vm.ready(weapons);
  }

  get weapon(): GunDef {
    return this.def(this.slots[this.cur].id);
  }
  /** The weapon with everything the workbench did to it. */
  def(id: WeaponId): GunDef {
    let d = this.defs.get(id);
    if (!d) this.defs.set(id, (d = gunDef(id, this.g.profile.gear[id])));
    return d;
  }
  /** The bench or the character changed: magazines keep what fits into them. */
  refit() {
    this.defs.clear();
    for (const s of this.slots) s.ammo = Math.min(s.ammo, this.magOf(s.id));
  }
  /** Puts a found weapon into the hand in use, for the rest of the run. */
  equip(id: WeaponId, seal: Element) {
    const at = this.slots.findIndex((s) => s.id === id);
    if (at >= 0) this.cur = at;
    this.slots[this.cur] = { id, ammo: this.magOf(id), seal };
    this.g.vm.setWeapon(id);
    this.reloadT = this.charge = this.burst = this.spun = 0;
    this.swapT = 0.24;
  }
  /** Lays a weapon into a slot; one that is already in the other slot trades places. */
  hold(i: 0 | 1, id: WeaponId, seal?: Element) {
    const other = this.slots[1 - i];
    if (other.id === id) {
      this.slots = [this.slots[1], this.slots[0]];
      this.slots[i].seal = seal;
    } else this.slots[i] = { id, ammo: this.magOf(id), seal };
    this.cur = i;
    this.g.vm.setWeapon(id);
    this.reloadT = this.charge = this.burst = this.spun = 0;
    this.swapT = 0.24;
  }
  loadAll() {
    for (const s of this.slots) s.ammo = this.magOf(s.id);
  }
  magOf(id: WeaponId) {
    const d = this.def(id);
    return d.kind === "melee" ? 1 : Math.max(1, Math.round(d.mag * this.g.stats.mag));
  }

  update(dt: number, active: boolean) {
    const { input, stats, audio, vm } = this.g;
    this.fireT -= dt;
    this.swapT -= dt;
    this.fired -= dt;
    this.breathT -= dt;
    this.fed -= dt;
    this.trickT -= dt;
    this.bloom = Math.max(0, this.bloom - dt * 0.09);
    for (const s of this.spells) {
      if (s.cd <= 0) continue;
      // Nobody wants to wait at the range.
      s.cd -= (this.g.world.camp ? dt * 4 : dt) * this.g.tricks.focus;
      if (s.cd <= 0) audio.play("spell_ready", { vol: 0.5 });
    }
    for (const [id, p] of this.pins) if ((p.t -= dt) <= 0) this.pins.delete(id);
    this.burning -= dt;
    audio.loop("flame_loop", this.burning > 0 ? 0.75 : 0);
    const slot = this.slots[this.cur];
    const def = this.weapon;
    this.burstT -= dt;
    if ((this.comboT -= dt) <= 0) this.combo = 0;
    // Something else stopped the fall, a pad or a ledge too low to count: the blow must not be lost or kept.
    if (this.plunge && ((this.plunge.t += dt) > 1.5 || (this.plunge.t > 0.1 && this.g.body.grounded))) this.landed();
    this.spun = clamp01(this.spun + (active && input.down("fire") && this.reloadT <= 0 && slot.ammo > 0 && def.spin ? dt / def.spin : -dt * 1.6));
    if (this.fired <= 0) this.beamHeat = Math.max(0, this.beamHeat - dt * 2);
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        // Nobody has fed it: it takes a bite of the hand that holds it.
        if (def.hunger) this.g.bleed(0.07);
        const empty = 1 - slot.ammo / this.magOf(slot.id);
        slot.ammo = this.magOf(slot.id);
        audio.play("reload_end", { vol: 0.8 });
        this.g.skills.reloaded(empty);
      }
    }
    if (active) {
      if (input.hit("swap") || (input.hit("w1") && this.cur !== 0) || (input.hit("w2") && this.cur !== 1)) this.swap();
      if (input.hit("reload")) {
        if (def.kind === "mine") this.g.shots.detonate();
        this.reload();
      }
      if (input.hit("spell1")) this.cast(0);
      if (input.hit("spell2")) this.cast(1);
      if (input.hit("fire")) this.queued = true;
      const want = def.auto ? input.down("fire") : this.queued || input.down("fire");
      const ready = this.fireT <= 0 && this.swapT <= 0 && this.reloadT <= 0;
      if (this.burst > 0) {
        if (slot.ammo <= 0) this.burst = 0;
        else if (this.burstT <= 0) this.fire(def, slot, true);
      } else if (def.kind === "melee" && def.charge > 0) {
        if (input.down("fire") && ready) {
          if (this.charge === 0) audio.play("rail_charge", { vol: 0.35, rate: 0.55 });
          this.charge = Math.min(1, Math.max(0.01, this.charge) + (dt * this.rate()) / def.charge);
        } else if (this.charge > 0) {
          this.draw = Math.max(0.15, this.charge);
          this.charge = 0;
          if (ready) this.fire(def, slot);
        }
      } else if (def.kind === "arrow") {
        if (input.down("fire") && ready && slot.ammo > 0) {
          if (this.charge === 0) audio.play("bow_draw", { vol: 0.7, rate: clamp(this.rate() * 0.9, 0.7, 2) });
          this.charge = Math.min(1, Math.max(0.01, this.charge) + (dt * this.rate()) / def.charge);
        } else if (this.charge > 0) {
          this.draw = Math.max(0.12, this.charge);
          this.charge = 0;
          if (ready && slot.ammo > 0) this.fire(def, slot);
        }
        if (slot.ammo <= 0 && ready) this.reload();
      } else if (def.charge > 0) {
        const speed = this.rate() / def.charge;
        if (input.down("fire") && ready && slot.ammo > 0) {
          if (this.charge === 0) audio.play("rail_charge", { rate: clamp(speed * 0.42, 0.7, 2), vol: 0.6 });
          this.charge = Math.min(1, this.charge + dt * speed);
          if (this.charge >= 1) {
            this.charge = 0;
            this.fire(def, slot);
          }
        } else this.charge = Math.max(0, this.charge - dt * 4);
        if (slot.ammo <= 0 && ready) this.reload();
      } else if (want && ready) {
        if (slot.ammo > 0) this.fire(def, slot);
        else {
          audio.play("empty_click");
          this.reload();
        }
        this.queued = false;
      }
      if (this.fireT < -0.15 && !input.down("fire")) this.queued = false;
    } else this.charge = 0;
    vm.setWeapon(slot.id);
    if (this.hits.length) {
      // Twin bursts can exceed one message: split instead of dropping.
      for (let i = 0; i < this.hits.length; i += 200) this.g.send({ k: "hit", list: this.hits.slice(i, i + 200) });
      this.hits = [];
    }
  }

  private rate() {
    const { stats, build } = this.g;
    const blade = this.weapon.kind === "melee" ? stats.swing : 1;
    const { spin } = this.weapon;
    return stats.fireRate * blade * (spin ? lerp(0.28, 1, this.spun) : 1) * this.g.skills.rate() * this.g.abyss.rate() * (this.fed > 0 && this.weapon.hunger ? 1.5 : 1) * (this.breathT > 0 ? 1 + 0.45 * (build.breath ?? 0) : 1);
  }

  swap() {
    this.cur = 1 - this.cur;
    this.reloadT = 0;
    this.charge = this.burst = this.spun = this.combo = 0;
    this.swapT = 0.24;
    this.queued = false;
    this.g.audio.play("weapon_swap", { vol: 0.7 });
    this.g.skills.swapped();
  }

  reload() {
    const s = this.slots[this.cur];
    if (this.weapon.kind === "melee" || this.reloadT > 0 || s.ammo >= this.magOf(s.id) || this.swapT > 0) return;
    this.reloadDur = this.reloadT = this.weapon.reload / this.g.stats.reload;
    this.charge = 0;
    this.g.audio.play("reload_start", { vol: 0.8 });
  }

  /** Quick partial load from the slide perk. */
  topUp(f: number) {
    for (const s of this.slots) {
      const m = this.magOf(s.id);
      s.ammo = Math.min(m, s.ammo + Math.ceil(m * f));
    }
    this.reloadT = 0;
  }

  /** A thrown blade is back in the hand. */
  caught(id: WeaponId): boolean {
    const s = this.slots.find((q) => q.id === id);
    if (!s || s.ammo >= this.magOf(id)) return false;
    s.ammo++;
    if (s === this.slots[this.cur]) this.reloadT = 0;
    return true;
  }

  /** A foe has fallen to this hero. Weapons of the abyss want to know. */
  killed(at: V3) {
    const slot = this.slots[this.cur];
    const me = this.g.body.p;
    if (slot.id === "shotgun" && Math.hypot(at.x - me.x, at.y - me.y, at.z - me.z) < KNACK.shotgun.near) {
      slot.ammo = Math.min(this.magOf(slot.id), slot.ammo + KNACK.shotgun.back);
      this.g.audio.play("reload_end", { vol: 0.45, rate: 1.4, gap: 0.1 });
    }
    const { blood, hunger, color } = this.weapon;
    const p = this.g.body.p;
    if (blood) {
      this.g.heal(this.g.stats.maxHp * blood * BLOOD_BACK, true);
      this.g.fx.burst({ ...p, y: p.y + 1 }, { n: 8, color: 0xffb0a0, color2: color, speed: 2, up: 2, size: 0.2, life: 0.5, spread: 1.2 });
    }
    if (hunger) {
      slot.ammo = this.magOf(slot.id);
      this.reloadT = 0;
      this.fed = 4;
      this.g.audio.play("deep_sniff", { vol: 0.35, rate: 1.5, gap: 0.3 });
    }
  }

  /** Loads the weapon in hand at once. */
  refill() {
    const s = this.slots[this.cur];
    s.ammo = this.magOf(s.id);
    this.reloadT = 0;
  }

  muzzle(): V3 {
    const cam = this.g.view.camera;
    const k = Math.tan((cam.fov * Math.PI) / 360) / Math.tan((this.g.view.gunCamera.fov * Math.PI) / 360);
    this.g.vm.muzzleLocal(this.tmp);
    this.tmp.x *= k;
    this.tmp.y *= k;
    this.tmp.applyMatrix4(cam.matrixWorld);
    return { x: this.tmp.x, y: this.tmp.y, z: this.tmp.z };
  }

  /** Damage multiplier from the current situation. */
  situational(dist: number) {
    const { body, build } = this.g;
    let m = 1;
    if (!body.grounded) m += 0.35 * (build.falling ?? 0);
    if (dist < 9) m += 0.28 * (build.close ?? 0);
    if (dist > 24) m += 0.28 * (build.far ?? 0);
    if (this.trickT > 0) m += 0.3 * (build.trick ?? 0);
    if (build.perpetual) m += Math.min(0.6, this.perpetual * 0.003);
    if (this.g.inDome) m += 0.2;
    m += this.g.abyss.damage();
    const { blood, gloom } = this.weapon;
    // One of them grows with wounds, another with the dark inside.
    if (blood) m += 1.1 * this.g.wounds;
    if (gloom) m += (gloom * this.g.abyss.gloom) / DARK_MAX;
    if (this.fed > 0) m += 0.25;
    return m + this.g.skills.damage();
  }

  private fire(def: GunDef, slot: Slot, follows = false) {
    const { body, stats, build, audio, vm, fx, skills } = this.g;
    const blade = def.kind === "melee";
    const last = !blade && slot.ammo === 1 && !!build.last;
    if (!skills.shot(body.look(), def.kick) && !blade && !def.blood) slot.ammo--;
    if (def.blood) {
      this.g.hp = Math.max(1, this.g.hp - this.g.stats.maxHp * def.blood);
      if (this.g.wounds > 0.75) this.g.hurtFx = Math.max(this.g.hurtFx, 0.12);
    }
    if (def.gloom) this.g.abyss.soak(0.055);
    if (follows) this.burst--;
    else {
      this.fireT = 60 / (def.rpm * this.rate());
      this.burst = (def.burst ?? 1) - 1;
    }
    this.burstT = 0.065;
    this.fired = 0.15;
    const mastery = 1 + 0.02 * masteryLevel(this.g.profile.mastery[def.id] ?? 0) + (isNative(this.g.profile.cls, def.id) ? NATIVE : 0);
    const mul = stats.dmg * (blade ? stats.melee * skills.blade() : stats.gun) * mastery * (last ? 5 : 1) * (slot.seal ? SEAL_DMG : 1);
    let volleys = 1 + Math.floor(stats.multishot);
    if (Math.random() < stats.multishot % 1) volleys++;
    // A blade cannot fall twice at once: it falls harder.
    const force = blade ? volleys : 1;
    if (blade) volleys = 1;
    const muzzle = this.muzzle();
    const ends: V3[] = [];
    const primed = def.id === "revolver" && this.row >= KNACK.revolver.row;
    const shot = primed ? { ...def, pierce: def.pierce + KNACK.revolver.pierce, color: 0xffffff } : def;
    this.found = false;
    for (let i = 0; i < volleys; i++) this.volley(shot, mul * force * (primed ? KNACK.revolver.dmg : 1), i > 0 ? 0.025 : 0, muzzle, ends);
    if (def.id === "revolver") this.count(primed, muzzle);
    skills.afterShot();
    if (blade) {
      this.audioBlade(def);
      this.g.kick(def.kick * 0.4);
      this.g.send({ k: "fx", fx: { f: "shot", w: def.id, a: round(muzzle), b: ends.slice(0, 7).map(round) } });
      return;
    }
    // A sight steadies the hands, a reflex sight steadies them more.
    const { k: aimed } = vm.aiming;
    body.recoil.shot(def, lerp(1, 0.72 * def.steady, aimed));
    vm.shot(def.kick, last ? 0xfff0a0 : def.color);
    const mag = this.magOf(def.id);
    if (def.kind === "cone") {
      if (this.burning <= 0) audio.play("shot_flame", { vol: 0.8 });
      this.burning = 0.16;
    } else if (def.kind === "beam") audio.play(def.id === "pupil" ? "shot_pupil" : "shot_thread", { vol: 0.5, rate: 0.9 + 0.7 * this.beamHeat, gap: 0.11 });
    else audio.shot(def.id, { vol: def.kick < 0.3 ? 0.7 : 0.95, weight: Math.min(1, def.kick * (last ? 1.6 : 0.8)) });
    // The magazine is heard running out: the last rounds ring higher and higher.
    if (mag > 3 && slot.ammo > 0 && slot.ammo <= Math.max(2, mag * 0.25)) audio.play("ammo_low", { vol: 0.5, rate: 1.35 - (0.35 * slot.ammo) / (mag * 0.25), vary: 0, gap: 0.05 });
    this.eject(def);
    this.g.kick(def.kick * (last ? 1.6 : 1));
    this.bloom = Math.min(0.05, this.bloom + def.kick * (def.auto ? 0.0032 : 0.004));
    if (def.id === "shotgun" && !body.grounded) {
      const d = body.look();
      body.v.x -= d.x * 4.5;
      body.v.y -= d.y * 5.5;
      body.v.z -= d.z * 4.5;
    }
    fx.light(muzzle, def.color, 14, 0.07);
    if (ends.length) this.g.send({ k: "fx", fx: { f: "shot", w: def.id, a: round(muzzle), b: ends.slice(0, 8).map(round) } });
    if (slot.ammo <= 0) this.g.later(0.12, () => this.slots[this.cur] === slot && this.reload());
  }

  /** The revolver keeps the score: five in a row and the sixth is a real one. */
  private count(primed: boolean, muzzle: V3) {
    const { audio, fx } = this.g;
    if (primed) {
      this.row = 0;
      audio.play("shot_rail", { vol: 0.4, rate: 1.4 });
      fx.light(muzzle, 0xffd070, 50, 0.12);
      return;
    }
    this.row = this.found ? this.row + 1 : 0;
    if (this.row) audio.play("duel_hit", { vol: 0.3, rate: 0.85 + this.row * 0.12, vary: 0 });
    if (this.row >= KNACK.revolver.row) fx.burst(muzzle, { n: 10, color: 0xffffff, color2: 0xffb45c, speed: 2.5, size: 0.14, life: 0.5, shape: SHAPE.glint });
  }

  /** Spent brass and a wisp of smoke. */
  private eject(def: GunDef) {
    const { body, fx } = this.g;
    const m = this.muzzle();
    const look = body.look();
    if (def.kind === "beam") return;
    fx.burst(m, { n: def.auto ? 1 : 3, color: 0xc8c2bc, color2: 0x8d8790, speed: 0.5, up: 0.7, size: 0.14, grow: 0.7, life: 0.55, drag: 2, add: 0, shape: SHAPE.puff, dir: { x: look.x * 1.6 + body.v.x * 0.8, y: look.y * 1.6, z: look.z * 1.6 + body.v.z * 0.8 } });
    fx.burst(m, { n: def.auto ? 2 : 6, color: 0xffffff, color2: def.color, speed: 3, size: 0.05, life: 0.22, streak: 1, gravity: 9, dir: { x: look.x * 9 + body.v.x, y: look.y * 9, z: look.z * 9 + body.v.z } });
    if (def.kind !== "hitscan" || def.id === "revolver" || def.id === "rail" || def.id === "hopper") return;
    const eye = body.eyePos();
    const right = { x: -Math.cos(body.yaw), z: Math.sin(body.yaw) };
    const k = 2 + Math.random() * 1.4;
    fx.casings.add({ x: eye.x + right.x * 0.24 + look.x * 0.45, y: eye.y - 0.16 + look.y * 0.45, z: eye.z + right.z * 0.24 + look.z * 0.45 }, { x: right.x * k + body.v.x, y: 2 + Math.random() + Math.max(body.v.y, 0), z: right.z * k + body.v.z }, def.id === "shotgun" ? 0.075 : 0.045, def.id === "shotgun" ? 0xff7a5c : 0xffc46a, 1.5);
  }

  private volley(def: GunDef, mul: number, extra: number, muzzle: V3, ends: V3[]) {
    const { body, fx } = this.g;
    const steady = steadied(this.g.vm.aiming);
    const eye = body.eyePos();
    const look = body.look();
    switch (def.kind) {
      case "hitscan":
        for (let i = 0; i < def.pellets; i++) {
          const d = jitter(look, (def.spread + this.bloom) * (def.pellets > 1 ? lerp(1, steady, 0.4) : steady) + extra);
          const end = this.ray(eye, d, def, mul, def.bounce ?? 0, ends);
          if (def.burst && this.burst === 0) this.g.boom(end, def.aoe, def.dmg * 0.8 * mul, this.rollElement(def), 5, true, def.id);
          ends.push(end);
          fx.beam(muzzle, end, def.color, def.id === "rail" ? 0.22 : 0.05, def.id === "rail" ? 0.3 : 0.075);
        }
        break;
      case "grenade": {
        const d = jitter(look, def.spread + extra * 2);
        const sp = 40 * def.speed;
        const v = { x: d.x * sp + body.v.x * 0.3, y: d.y * sp + 3.5, z: d.z * sp + body.v.z * 0.3 };
        this.g.shots.own({ kind: "nade", p: muzzle, v, grav: 17, r: def.aoe * this.g.stats.aoe, dmg: def.dmg * mul * this.situational(12), el: this.rollElement(def), life: 4, home: 0 });
        this.g.send({ k: "fx", fx: { f: "nade", p: round(muzzle), v: round(v) } });
        break;
      }
      case "arc":
        this.arc(def, mul, muzzle, eye, look, ends);
        break;
      case "arrow": {
        const d = jitter(look, extra * 1.6);
        const k = this.draw;
        const sp = lerp(55, 118, k) * def.speed;
        const v = { x: d.x * sp, y: d.y * sp + 1, z: d.z * sp };
        this.launch(def, eye, look, v, mul * lerp(0.3, 1, k ** 1.4) * this.situational(16), k >= 0.98 ? def.pierce : 0, k >= 0.98 ? def.aoe * this.g.stats.aoe : 0, 9);
        break;
      }
      case "disc": {
        const d = jitter(look, def.spread + extra * 2);
        this.launch(def, eye, look, { x: d.x * 50 * def.speed, y: d.y * 50 * def.speed, z: d.z * 50 * def.speed }, mul * this.situational(12), def.pierce, 0, 0);
        break;
      }
      case "needle": {
        const d = jitter(look, (def.spread + this.bloom) * steady + extra);
        this.launch(def, eye, look, { x: d.x * 46 * def.speed, y: d.y * 46 * def.speed, z: d.z * 46 * def.speed }, mul * this.situational(12), 0, 0, 0);
        break;
      }
      case "star":
        for (let i = 0; i < def.pellets; i++) {
          const d = jitter(look, def.spread + extra);
          this.launch(def, eye, look, { x: d.x * 30 * def.speed, y: d.y * 30 * def.speed + 2, z: d.z * 30 * def.speed }, mul * this.situational(20), 0, 0, 0);
        }
        break;
      case "ball": {
        const d = jitter(look, def.spread + extra);
        this.launch(def, eye, look, { x: d.x * 38 * def.speed, y: d.y * 38 * def.speed + 2, z: d.z * 38 * def.speed }, mul * this.situational(12), def.pierce, def.aoe, 13);
        break;
      }
      case "mine": {
        const d = jitter(look, def.spread + extra * 3);
        this.launch(def, eye, look, { x: d.x * 32 * def.speed, y: d.y * 32 * def.speed + 3, z: d.z * 32 * def.speed }, mul * this.situational(12), 0, def.aoe, 20);
        break;
      }
      case "swift": {
        const d = jitter(look, def.spread + extra * 3);
        this.launch(def, eye, look, { x: d.x * 44 * def.speed, y: d.y * 44 * def.speed, z: d.z * 44 * def.speed }, mul * this.situational(12), def.pierce, 0, 0);
        break;
      }
      case "beam":
        this.beam(def, mul, muzzle, eye, look, ends);
        break;
      case "melee":
        this.slash(def, mul, eye, look, ends);
        break;
      case "cone":
        this.cone(def, mul, muzzle, eye, look, ends);
        break;
      default:
        assertNever(def.kind);
    }
  }

  /** A shot with a body of its own: it leaves from the eye line, so it lands where the crosshair points. */
  private launch(def: GunDef, eye: V3, look: V3, v: V3, mul: number, pierce: number, r: number, grav: number) {
    const m = this.muzzle();
    const p = { x: eye.x + look.x * 0.7, y: eye.y + look.y * 0.7, z: eye.z + look.z * 0.7 };
    const { kind } = def;
    if (!isFlying(kind)) return;
    this.g.shots.own({ kind, p, v, grav, r, dmg: mul, el: this.rollElement(def), life: LIFE[kind] ?? 2.4, home: 0, pierce, from: m });
    this.g.send({ k: "fx", fx: { f: "throw", w: def.id, p: round(m), v: round(v) } });
  }

  /** A breath of fire: everyone close and in front burns, walls stop it. */
  private cone(def: GunDef, mul: number, muzzle: V3, eye: V3, look: V3, ends: V3[]) {
    const { world, fx, body } = this.g;
    const reach = def.range * Math.min(1.35, this.g.stats.aoe);
    for (const v of [...this.g.enemies.views.values()]) {
      const c = center(v);
      const r = ENEMIES[v.type].r;
      const dx = c.x - eye.x;
      const dy = c.y - eye.y;
      const dz = c.z - eye.z;
      const d = Math.hypot(dx, dy, dz) || 1;
      if (d > reach + r) continue;
      const off = Math.acos(clamp((dx * look.x + dy * look.y + dz * look.z) / d, -1, 1));
      if (off > def.spread + Math.atan2(r, d) || !world.clear(eye, c)) continue;
      this.strike(v, def, mul * lerp(1, 0.5, clamp01((d - def.falloff) / (reach - def.falloff))) * this.situational(d), false, c);
    }
    fx.flame(muzzle, look, reach, body.v);
    const end = world.raycast(eye, look, reach)?.t ?? reach;
    const e = { x: eye.x + look.x * end, y: eye.y + look.y * end, z: eye.z + look.z * end };
    if (end < reach && Math.random() < 0.12) fx.mark(e, 1.3, DECAL.scorch, 1.5);
    ends.push(e);
  }

  /** A ray that grows hotter while it rests on one enemy. */
  private beam(def: GunDef, mul: number, muzzle: V3, eye: V3, look: V3, ends: V3[]) {
    const { world, fx } = this.g;
    const max = world.raycast(eye, look, def.range)?.t ?? def.range;
    const all = this.targets(eye, look, max, 0.32);
    if (def.pierce) {
      // It does not stop at the first: whoever stands in line is seen through.
      const end = { x: eye.x + look.x * max, y: eye.y + look.y * max, z: eye.z + look.z * max };
      const wide = 0.08 + 0.16 * (this.g.abyss.gloom / DARK_MAX);
      this.beamHeat = Math.min(1, this.beamHeat + (all.length ? 0.03 : -0.01));
      for (const h of all) this.strike(h.v, def, mul * lerp(1, 1.5, this.beamHeat) * this.situational(h.t), h.weak, { x: eye.x + look.x * h.t, y: eye.y + look.y * h.t, z: eye.z + look.z * h.t });
      fx.beam(muzzle, end, def.color, wide, 0.1);
      fx.beam(muzzle, end, 0x120020, wide * 0.5, 0.1);
      if (Math.random() < 0.5) fx.impact(end, { x: -look.x, y: -look.y, z: -look.z }, def.color, all.length > 0);
      ends.push(end);
      return;
    }
    const hit = all[0];
    const t = hit?.t ?? max;
    const end = { x: eye.x + look.x * t, y: eye.y + look.y * t, z: eye.z + look.z * t };
    if (hit) {
      if (hit.v.id !== this.beamOn) this.beamHeat *= 0.25;
      this.beamOn = hit.v.id;
      this.beamHeat = Math.min(1, this.beamHeat + 0.035);
      this.strike(hit.v, def, mul * lerp(1, 2.5, this.beamHeat) * this.situational(t), hit.weak, end);
    }
    fx.beam(muzzle, end, def.color, 0.05 + 0.13 * this.beamHeat, 0.09);
    if (Math.random() < 0.5) fx.impact(end, { x: -look.x, y: -look.y, z: -look.z }, def.color, !!hit);
    ends.push(end);
  }

  /** A blow: it carries the hero to an enemy just out of reach, then does what the moveset says. Each one hit raises a shield. */
  private slash(def: GunDef, mul: number, eye: V3, look: V3, ends: V3[]) {
    const { body, fx, stats, vm, audio } = this.g;
    const set = MOVES[def.id];
    if (!set) return;
    const charged = def.charge > 0;
    const { move, moment } = moveAt(set, this.combo, charged && this.draw >= 0.98 ? 9 : body.sinceDash, !body.grounded && body.air > 0.12 && (!charged || this.draw >= 0.98));
    // The same dash does not feed two blows.
    if (moment === "dash") body.sinceDash = 9;
    if (moment === "chain") this.combo++;
    this.comboT = 1.1;
    // After a dash even the hammer needs no swing back.
    const power = !charged ? 1 : moment === "dash" ? 1 : this.draw;
    const full = charged && moment === "chain" && power >= 0.98;
    const heavy = full || moment !== "chain" || (!charged && move === set.chain[2]);
    const reach = def.range * stats.reach * move.reach;
    const beat = Math.min(0.36, (52 * move.rest) / (def.rpm * this.rate()));
    this.fireT *= move.rest;
    vm.swing(this.combo + (moment === "chain" ? -1 : 0), full || (move.gesture === "chain" ? false : move.gesture), beat);
    const k = mul * move.dmg * lerp(0.35, 1, power);
    if (move.plunge) {
      this.plunge = { def, mul: k, move, from: body.p.y, t: 0 };
      body.v = { x: body.v.x * 0.5 + look.x * 6, y: -34, z: body.v.z * 0.5 + look.z * 6 };
      audio.play("enemy_leap", { vol: 0.35, rate: 0.8 });
      ends.push(eye, { ...body.p });
      return;
    }
    const near = this.targets(eye, look, 9, 1.1).find((t) => this.g.world.clear(eye, center(t.v)));
    let wait = 0.07;
    if (near && near.t > reach * 0.7) {
      const pull = clamp(near.t * 3.6, 12, 22);
      wait = clamp((near.t - reach * 0.7) / (pull * 0.8), wait, 0.26);
      body.v.x = look.x * pull;
      body.v.z = look.z * pull;
      if (look.y > 0.15 || !body.grounded) body.v.y = Math.max(body.v.y, look.y * pull + 2);
    }
    const right = { x: -Math.cos(body.yaw), z: Math.sin(body.yaw) };
    const side = this.combo % 2 ? 1 : -1;
    const wide = move.arc > 3 ? Math.PI : Math.min(1.2, def.spread * move.arc);
    const arc = Array.from({ length: 7 }, (_, i) => {
      const a = move.gesture === "thrust" ? 0 : ((i / 6) * 2 - 1) * wide * side;
      const c = Math.cos(a) * reach * (move.gesture === "thrust" ? 0.2 + (i / 6) * 0.8 : 0.85);
      const w = Math.sin(a) * reach * 0.85;
      return { x: eye.x + look.x * c + right.x * w, y: eye.y - 0.35 + look.y * c + (i / 6 - 0.5) * 0.7, z: eye.z + look.z * c + right.z * w };
    });
    // The blade leaves its own light in the hands; far from them only the strong blows glow.
    if (heavy) fx.slash(arc, def.color, 0.16, 0.22);
    ends.push(...arc);
    // The blade lands a moment after the click, when the lunge has closed the gap.
    this.g.later(wait, () => this.cut(def, k, move, heavy, full, reach));
  }

  private cut(def: GunDef, mul: number, move: Move, heavy: boolean, full: boolean, reach: number) {
    const { body, fx, stats, world } = this.g;
    if (!this.g.standing) return;
    const eye = body.eyePos();
    const look = body.look();
    const round = move.arc > 3;
    const spread = def.spread * move.arc;
    const hits = [...this.g.enemies.views.values()].flatMap((v) => {
      const c = center(v);
      const r = ENEMIES[v.type].r;
      const d = Math.hypot(c.x - eye.x, c.y - eye.y, c.z - eye.z) || 1;
      if (d - r > reach) return [];
      const off = Math.acos(clamp(((c.x - eye.x) * look.x + (c.y - eye.y) * look.y + (c.z - eye.z) * look.z) / d, -1, 1));
      return (round || off <= spread + Math.atan2(r, d)) && world.clear(eye, c) ? [{ v, c, d }] : [];
    }).sort((a, b) => a.d - b.d).slice(0, Math.max(1, def.pierce + 1 + move.more));
    const seen = new Set(hits.map((h) => h.v.id));
    // A cut that runs ahead meets those the blade itself could not reach.
    if (move.wave) {
      const max = world.raycast(eye, look, move.wave)?.t ?? move.wave;
      const right = { x: -Math.cos(body.yaw), z: Math.sin(body.yaw) };
      for (let i = 1; i <= 5; i++) {
        const t = (max * i) / 5;
        const mid = { x: eye.x + look.x * t, y: eye.y - 0.3 + look.y * t, z: eye.z + look.z * t };
        const end = (k: number) => ({ x: mid.x + right.x * 1.7 * k - look.x * 0.9, y: mid.y, z: mid.z + right.z * 1.7 * k - look.z * 0.9 });
        this.g.later(i * 0.025, () => fx.slash([end(-1), mid, end(1)], def.color, 0.24, 0.16));
      }
      for (const h of this.targets(eye, look, max, 1.5)) if (!seen.has(h.v.id)) hits.push({ v: h.v, c: center(h.v), d: h.t });
    }
    this.wound(def, mul, move, hits, heavy);
    if (hits.length) {
      if (move.float && !body.grounded) body.v.y = Math.max(body.v.y, 3.4);
    } else {
      // Nobody there: stone and wood answer with a clank, empty air with nothing.
      const wall = world.raycast(eye, look, reach);
      if (wall) {
        fx.impact({ x: eye.x + look.x * wall.t, y: eye.y + look.y * wall.t, z: eye.z + look.z * wall.t }, { x: wall.nx, y: wall.ny, z: wall.nz }, def.color, false);
        this.g.audio.play("crab_block", { vol: 0.35, rate: 0.85, vary: 0.12, gap: 0.05 });
        this.g.vm.struck(heavy ? 0.9 : 0.55, true);
        this.g.shake(0.1);
      }
    }
    // Explosions keep their own size: `boom` already knows about wide ones.
    if (move.push) this.g.boom({ x: body.p.x + look.x * 0.8, y: body.p.y + 1, z: body.p.z + look.z * 0.8 }, (reach + 0.8) / stats.aoe, 0, "none", move.push, false);
    const burst = full ? 0.6 : move.burst;
    if (!burst) return;
    const p = { x: eye.x + look.x * reach * 0.6, y: Math.max(eye.y - 0.7 + look.y * reach * 0.6, body.p.y + 0.4), z: eye.z + look.z * reach * 0.6 };
    this.g.boom(p, def.aoe, def.dmg * burst * mul, move.fire ? "fire" : "none", full ? 17 : 8, true, def.id);
    if (full) this.quake(def, { ...p, y: body.p.y }, def.aoe);
  }

  /** What every blade does with those it has reached. */
  private wound(def: GunDef, mul: number, move: Move, hits: readonly { v: EnemyView; c: V3; d: number }[], heavy: boolean) {
    const { fx, stats, skills, body } = this.g;
    if (!hits.length) return;
    const eye = body.eyePos();
    for (const { v, c, d } of hits) {
      this.strike(v, def, mul * this.situational(Math.min(d, 8)), false, c, move.fire ? "fire" : undefined, move.crit);
      // Where the blade enters, not in the middle of the body, or the body would hide it.
      const n = { x: (eye.x - c.x) / d, y: (eye.y - c.y) / d, z: (eye.z - c.z) / d };
      const out = Math.min(ENEMIES[v.type].r, d * 0.4);
      fx.impact({ x: c.x + n.x * out, y: c.y + n.y * out, z: c.z + n.z * out }, n, def.color, true, heavy ? 2.2 : 1.6);
      skills.bladeHit();
    }
    const n = Math.min(3, hits.length);
    this.g.addShield(n * (1 + def.dmg * 0.055) * stats.guard, 0.35);
    if (stats.leech > 0) this.g.heal(n * stats.leech * stats.maxHp * Math.min(2, def.dmg / 45), true);
    if (def.id === "scythe") for (const s of this.spells) if (s.cd > 0) s.cd = Math.max(0.01, s.cd - 0.25 * hits.length);
    this.g.audio.play("blade_hit", { vol: heavy ? 1 : 0.75, rate: clamp(1.35 - def.dmg / 260, 0.8, 1.3), gap: 0.04 });
    this.g.shake(heavy ? 0.4 : 0.14);
    this.g.vm.struck(heavy ? 1 : 0.5);
  }

  private quake(def: GunDef, p: V3, r: number) {
    this.g.fx.slam(p, r, def.color);
    this.g.audio.play("slam", { vol: 0.6, rate: 1.1 });
  }

  /** The feet are on the ground again: a blow that fell with the hero strikes now. */
  landed() {
    const q = this.plunge;
    this.plunge = null;
    if (!q || !this.g.standing) return;
    const { body, stats } = this.g;
    const drop = clamp01((q.from - body.p.y) / 12);
    const r = q.def.aoe * (1 + 0.6 * drop);
    const from = { ...body.p, y: body.p.y + 1 };
    const hits = [...this.g.enemies.views.values()].flatMap((v) => {
      const c = center(v);
      const d = Math.hypot(c.x - from.x, c.y - from.y, c.z - from.z);
      return d - ENEMIES[v.type].r < r * 0.75 && this.g.world.clear(from, c) ? [{ v, c, d }] : [];
    }).sort((a, b) => a.d - b.d).slice(0, q.def.pierce + 1);
    this.wound(q.def, q.mul * (1 + 0.5 * drop), q.move, hits, true);
    this.g.boom({ ...body.p, y: body.p.y + 0.5 }, r / stats.aoe, q.def.dmg * 0.5 * (q.move.burst ?? 0) * q.mul * (1 + 0.5 * drop), q.move.fire ? "fire" : "none", 12, true, q.def.id);
    this.quake(q.def, { ...body.p }, r);
    this.g.shake(0.35 + 0.3 * drop);
    this.g.send({ k: "fx", fx: { f: "slam", p: round(body.p), r: Math.min(40, r) } });
  }

  private audioBlade(def: GunDef) {
    this.g.audio.play(def.id === "hammer" || def.id === "scythe" ? "shot_scythe" : "shot_match", { vol: 0.8, rate: def.id === "twins" ? 1.35 : def.id === "hammer" ? 0.8 : 1, vary: 0.08 });
  }

  /** A needle stuck: the eighth sets all of them off. */
  pin(v: EnemyView, def: GunDef, mul: number, p: V3) {
    const s = this.pins.get(v.id) ?? { n: 0, t: 0 };
    s.n++;
    s.t = 3.5;
    this.pins.set(v.id, s);
    if (s.n < 8) return;
    this.pins.delete(v.id);
    this.g.audio.play("needle_pop", { at: p, vol: 0.9 });
    this.g.boom(p, def.aoe, def.dmg * 9 * mul, "void", 3, true, def.id);
  }

  private rollElement(def: GunDef): Element {
    const s = this.g.stats;
    const k = clamp(def.dmg / 26, 0.45, 1.6);
    const forced = this.g.skills.element();
    if (forced && forced !== "none") return forced;
    const { seal } = this.slots[this.cur];
    if (seal && Math.random() < 0.3 * k) return seal;
    if (def.procK && Math.random() < def.procK * k) return def.proc;
    if (def.kind === "cone" && Math.random() < 0.14) return "fire";
    if (Math.random() < s.burn * k) return "fire";
    if (Math.random() < s.frost * k) return "frost";
    if (Math.random() < s.shock * k || (def.kind === "arc" && Math.random() < 0.06)) return "shock";
    return "none";
  }

  targets(o: V3, d: V3, max: number, pad: number): RayTarget[] {
    const out: RayTarget[] = [];
    for (const v of this.g.enemies.views.values()) {
      const def = ENEMIES[v.type];
      const w = weakPoint(v);
      // The soft back of a crab is behind its shell.
      const tw = v.type === "crab" && plated(v, o) ? null : raySphere(o, d, w, w.r + pad);
      if (tw !== null && tw < max) {
        out.push({ v, t: tw, weak: true });
        continue;
      }
      const s = sizeOf(v);
      const r = def.r * s;
      const t = def.flying ? raySphere(o, d, v, r + pad) : rayCapsule(o, d, v, r, def.h * s, r + pad);
      if (t !== null && t < max) out.push({ v, t, weak: false });
    }
    return out.sort((a, b) => a.t - b.t);
  }

  private ray(o: V3, d: V3, def: GunDef, mul: number, bounces = 0, ends: V3[] = []): V3 {
    const { world, fx, audio } = this.g;
    const wall = world.raycast(o, d, def.range);
    const max = wall?.t ?? def.range;
    let pierce = def.pierce;
    let end = max;
    for (const h of this.targets(o, d, max, def.pellets > 1 ? 0.05 : 0.14)) {
      const p = { x: o.x + d.x * h.t, y: o.y + d.y * h.t, z: o.z + d.z * h.t };
      const fall = lerp(1, 0.45, clamp01((h.t - def.falloff) / Math.max(1, def.range - def.falloff)));
      this.strike(h.v, def, mul * fall * this.situational(h.t), h.weak, p);
      fx.impact(p, { x: -d.x, y: -d.y, z: -d.z }, h.weak ? 0xffe08a : ENEMIES[h.v.type].color, true);
      if (pierce-- <= 0) {
        end = h.t;
        break;
      }
    }
    const e = { x: o.x + d.x * end, y: o.y + d.y * end, z: o.z + d.z * end };
    if (wall && end === max) {
      fx.impact(e, { x: wall.nx, y: wall.ny, z: wall.nz }, def.color, false);
      if (def.pierce) audio.play("explosion", { vol: 0.25, at: e });
      if (bounces > 0) {
        const from = { x: e.x + wall.nx * 0.12, y: e.y + wall.ny * 0.12, z: e.z + wall.nz * 0.12 };
        const k = 2 * (d.x * wall.nx + d.y * wall.ny + d.z * wall.nz);
        let next = { x: d.x - wall.nx * k, y: d.y - wall.ny * k, z: d.z - wall.nz * k };
        const foe = this.nearest(from, 24, new Set());
        const c = foe && center(foe);
        if (c && world.clear(from, c)) {
          const l = Math.hypot(c.x - from.x, c.y - from.y, c.z - from.z) || 1;
          next = { x: (c.x - from.x) / l, y: (c.y - from.y) / l, z: (c.z - from.z) / l };
        }
        const to = this.ray(from, next, def, mul * 1.3, bounces - 1, ends);
        ends.push(to);
        fx.beam(from, to, def.color, 0.06, 0.13);
        audio.play("ricochet", { at: from, vol: 0.5, vary: 0.15, gap: 0.04 });
      }
    }
    return e;
  }

  /** The weapon whose blow is being counted; what the blow sets off is not its own. */
  private by: WeaponId | null = null;
  /** `el` is what the shot carries. Shots that take time to arrive get it when they leave. */
  strike(v: EnemyView, def: GunDef, mul: number, weak: boolean, p: V3, el = this.rollElement(def), sure = false) {
    this.found = true;
    const s = this.g.stats;
    if (v.type === "crab" && plated(v, this.g.body.p)) {
      this.g.audio.play("crab_block", { at: p, vol: 0.8, vary: 0.12, gap: 0.06 });
      this.g.fx.burst(p, { n: 5, color: 0xffffff, color2: 0x8ff0e0, speed: 7, size: 0.16, life: 0.25, streak: 1, gravity: 10 });
      this.by = def.id;
      this.hit(v, def.dmg * mul * PLATE, false, "none", p, false, true);
      return;
    }
    const crit = weak || sure || Math.random() < def.crit + s.crit;
    const body = this.g.body.p;
    const far = def.far !== 1 && Math.hypot(v.x - body.x, v.z - body.z) > FAR ? def.far : 1;
    const dmg = def.dmg * mul * far * (crit ? s.critMul : s.noncrit) * (weak ? def.weak : 1) * this.g.skills.opener(v);
    this.by = def.id;
    this.hit(v, dmg, crit, el, p, true);
    this.by = null;
    if (def.id !== "smg" || ++this.hive < KNACK.smg.row) return;
    this.hive = 0;
    const m = this.muzzle();
    const d = this.g.body.look();
    this.g.shots.own({ kind: "fly", p: m, v: { x: d.x * 14 + (Math.random() - 0.5) * 8, y: d.y * 14 + 5, z: d.z * 14 + (Math.random() - 0.5) * 8 }, grav: 0, r: 0, dmg: def.dmg * mul * KNACK.smg.dmg, el: "none", life: 3, home: 1 });
    this.g.audio.play("shot_needle", { vol: 0.45, rate: 1.5 });
  }

  private arc(def: GunDef, mul: number, muzzle: V3, eye: V3, look: V3, ends: V3[]) {
    const { fx, world } = this.g;
    let best: EnemyView | null = null;
    let score = Math.cos(def.spread);
    for (const v of this.g.enemies.views.values()) {
      const c = center(v);
      const dx = c.x - eye.x;
      const dy = c.y - eye.y;
      const dz = c.z - eye.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > def.range + ENEMIES[v.type].r) continue;
      const dot = (dx * look.x + dy * look.y + dz * look.z) / d + ENEMIES[v.type].r / Math.max(d, 1) * 0.4;
      if (dot > score && world.clear(eye, c)) {
        score = dot;
        best = v;
      }
    }
    if (!best) {
      const d = jitter(look, 0.12);
      const e = { x: eye.x + d.x * 9, y: eye.y + d.y * 9, z: eye.z + d.z * 9 };
      fx.lightning(muzzle, e, def.color, 0.05, 0.08);
      ends.push(e);
      return;
    }
    let from = muzzle;
    let cur: EnemyView | null = best;
    const seen = new Set<number>();
    for (let i = 0; i <= def.pierce && cur; i++) {
      const c = center(cur);
      fx.lightning(from, c, def.color, 0.09 - i * 0.015, 0.1);
      ends.push(c);
      seen.add(cur.id);
      this.strike(cur, def, mul * 0.78 ** i * this.situational(8), false, c);
      from = c;
      cur = this.nearest(c, 9, seen);
    }
  }

  nearest(p: V3, r: number, skip: ReadonlySet<number>): EnemyView | null {
    let best: EnemyView | null = null;
    let bd = r;
    for (const v of this.g.enemies.views.values()) {
      if (skip.has(v.id) || v.state === ES.spawn) continue;
      const c = center(v);
      const d = Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) - ENEMIES[v.type].r;
      if (d < bd) {
        bd = d;
        best = v;
      }
    }
    return best;
  }

  /** Registers damage on this client's behalf. `proc` lets perks chain off it once. */
  hit(v: EnemyView, dmg: number, crit: boolean, el: Element, p: V3, proc: boolean, dull = false) {
    const { audio, overlay, fx, build, stats } = this.g;
    if (v.state === ES.spawn && ENEMIES[v.type].boss) return;
    const boss = ENEMIES[v.type].boss;
    dmg *= (v.status & SF.ward ? WARD : 1) * (v.type === "doll" && v.state === ES.idle ? FROZEN_DOLL : 1);
    // What the ways of the elements add against those already touched by them.
    const cold = (v.status & SF.chill) !== 0 || v.state === ES.frozen;
    if (build.pyre && v.status & SF.burn) dmg *= 1.45;
    if (build.conductor && v.status & SF.shock) dmg *= 1.25;
    if (cold) dmg *= (1 + 0.18 * (build.brittle ?? 0)) * (crit && build.crack ? 1.35 : 1);
    this.hits.push([v.id, Math.round(dmg * 10) / 10 + (build.snuffer && !boss && v.hp < 0.14 ? 9e4 : 0), crit ? 1 : 0, ELEMENTS.indexOf(el)]);
    const took = dmg * (v.status & SF.shock ? SHOCKED : 1) * (v.state === ES.frozen ? ICED : 1);
    this.g.meter.add(this.g.simTime, took, crit);
    if (!this.g.world.camp) this.g.tally.add(this.by ?? el, took);
    this.by = null;
    v.flash = 1;
    const me = this.g.body.p;
    jolt(v, { x: p.x - me.x, z: p.z - me.z }, clamp((0.3 + dmg / 60) * (crit ? 1.25 : 1), 0.3, 1.5) * (dull ? 0.35 : 1));
    overlay.number(p, dmg, crit, el !== "none" ? hex(ELEMENT_COLOR[el]) : crit ? "#ffd35c" : "#fff6e8", v.id);
    overlay.hitmark(crit, dull || (v.status & SF.ward) > 0);
    audio.play(crit ? "hit_crit" : "hit", { vol: crit ? 0.8 : 0.6, vary: 0.08, gap: 0.045 });
    if (stats.lifesteal > 0) this.g.heal(Math.min(dmg * stats.lifesteal, 7), true);
    if (!proc) return;
    this.g.tricks.echo(dmg);
    this.g.skills.hit(v);
    if (build.nova && ++this.novaN >= 12) {
      this.novaN = 0;
      this.g.boom(p, 4.2, 95 * build.nova * stats.dmg * spellScale(this.g.stage), "light", 5);
    }
    if (build.ricochet) {
      const n = this.nearest(p, 13, new Set([v.id]));
      if (n) {
        const c = center(n);
        fx.beam(p, c, 0xffd9a0, 0.05, 0.12);
        audio.play("ricochet", { at: p, vol: 0.45, vary: 0.15, gap: 0.09 });
        this.hit(n, dmg * 0.4 * build.ricochet, false, "none", c, false);
      }
    }
    if (build.storm && crit) this.bolts(v, p, 3, dmg * 0.3 * build.storm);
    if (build.tempest && ++this.tempestN >= 14) {
      this.tempestN = 0;
      this.bolts(v, p, 5, 85 * stats.dmg * spellScale(this.g.stage));
      audio.play("skill_runner", { at: p, vol: 0.4, gap: 0.3 });
    }
    if (build.shards && crit && v.state === ES.frozen && this.g.simTime > this.shardT) {
      this.shardT = this.g.simTime + 0.35;
      this.g.boom(p, 4.2, 90 * stats.dmg * spellScale(this.g.stage), "none", 4);
    }
  }
  private tempestN = 0;
  private shardT = 0;
  /** Lightning from the one that was hit to those around. */
  private bolts(v: EnemyView, p: V3, count: number, dmg: number) {
    const seen = new Set([v.id]);
    for (let i = 0; i < count; i++) {
      const n = this.nearest(p, 11, seen);
      if (!n) break;
      seen.add(n.id);
      const c = center(n);
      this.g.fx.lightning(p, c, 0xc69bff, 0.08, 0.14);
      this.hit(n, dmg, false, "shock", c, false);
    }
  }

  // ------------------------------------------------------------ spells

  private cast(i: number) {
    const { body, stats, build, audio, vm, world, fx } = this.g;
    const s = this.spells[i];
    const blood = s.cd > 0.6 && !!build.blood;
    if (s.cd > 0 && !(blood && this.g.canBleed(0.14))) {
      audio.play("denied", { vol: 0.5, gap: 0.2 });
      return;
    }
    const def = SPELLS[s.id];
    const eye = body.eyePos();
    const look = body.look();
    const r = def.radius * stats.aoe;
    const pow = stats.spell * (this.g.inDome ? 1.2 : 1);
    const dmg = def.dmg * pow * spellScale(this.g.stage);
    const rx = 1 + (build.alchemy ?? 0);
    const send = (p: V3) => this.g.send({ k: "cast", s: s.id, p: round(p), d: round(look), pow, r, rx });
    switch (s.id) {
      case "fire": {
        const v = { x: look.x * 40, y: look.y * 40 + 2, z: look.z * 40 };
        const p = { x: eye.x + look.x * 0.8, y: eye.y - 0.2, z: eye.z + look.z * 0.8 };
        this.g.shots.own({ kind: "fireball", p, v, grav: 6, r, dmg, el: "fire", life: 4, home: 0 });
        this.g.send({ k: "fx", fx: { f: "fireball", p: round(p), v: round(v) } });
        break;
      }
      case "frost":
        send({ ...body.p, y: body.p.y + 1 });
        break;
      case "chain": {
        const seen = new Set<number>();
        let cur: EnemyView | null = this.targets(eye, look, r, 2.2).find((t) => world.clear(eye, center(t.v)))?.v ?? this.nearest(eye, 20, seen);
        if (!cur) {
          audio.play("denied", { vol: 0.5 });
          return;
        }
        let from = this.muzzle();
        for (let n = 0; n < 8 && cur; n++) {
          const c = center(cur);
          seen.add(cur.id);
          fx.lightning(from, c, ELEMENT_COLOR.shock, 0.26, 0.32);
          fx.burst(c, { n: 8, color: 0xffffff, color2: ELEMENT_COLOR.shock, speed: 9, size: 0.25, life: 0.35, streak: 1 });
          this.hit(cur, dmg * 0.9 ** n, false, "shock", c, false);
          from = c;
          cur = this.nearest(c, 14, seen);
        }
        send(eye);
        break;
      }
      case "swarm":
        for (let n = 0; n < 12; n++) {
          const d = jitter(look, 0.6);
          this.g.shots.own({ kind: "fly", p: { x: eye.x + look.x * 0.5, y: eye.y, z: eye.z + look.z * 0.5 }, v: { x: d.x * 17, y: d.y * 17 + 4, z: d.z * 17 }, grav: 0, r: 0, dmg, el: "light", life: 3.2, home: 1 });
        }
        this.g.send({ k: "fx", fx: { f: "swarm", p: round(eye), ids: [] } });
        break;
      case "well": {
        const hit = world.raycast(eye, look, 26);
        const enemy = this.targets(eye, look, hit?.t ?? 26, 0.6)[0];
        const t = Math.max(2, (enemy?.t ?? hit?.t ?? 26) - 0.6);
        const p = { x: eye.x + look.x * t, y: eye.y + look.y * t, z: eye.z + look.z * t };
        p.y = Math.max(p.y, world.height(p.x, p.z) + 1.3);
        send(p);
        break;
      }
      case "dome":
        send(body.p);
        break;
      default:
        assertNever(s.id);
    }
    if (blood) this.g.bleed(0.14);
    vm.cast(ELEMENT_COLOR[def.element]);
    this.g.skills.cast(def.element);
    this.g.lessons?.did("spell");
    audio.play(`spell_${s.id}`);
    this.g.shake(0.18);
    if (Math.random() < 0.35 * (build.echo ?? 0)) {
      this.g.toast("Эхо: заклинание готово", "good");
      s.cd = 0.4;
      s.max = 0.4;
    } else s.cd = s.max = def.cd * stats.spellCd;
  }
}

export function center(v: EnemyView): V3 {
  const d = ENEMIES[v.type];
  return { x: v.x, y: d.flying ? v.y : v.y + d.h * 0.5 * (sizeOf(v)), z: v.z };
}
/** Is the shell of a crab between it and this point? */
function plated(v: EnemyView, from: V3) {
  if (v.state === ES.stun || v.state === ES.frozen || v.state === ES.spawn) return false;
  const dx = from.x - v.x;
  const dz = from.z - v.z;
  return (dx * Math.sin(v.yaw) + dz * Math.cos(v.yaw)) / (Math.hypot(dx, dz) || 1) > 0.25;
}
export const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
export const round = (v: V3): V3 => ({ x: Math.round(v.x * 50) / 50, y: Math.round(v.y * 50) / 50, z: Math.round(v.z * 50) / 50 });

function jitter(d: V3, a: number): V3 {
  if (a <= 0) return d;
  const r = a * Math.sqrt(Math.random());
  const t = Math.random() * Math.PI * 2;
  // Any two axes perpendicular to the aim direction.
  const ux = -d.z;
  const uz = d.x;
  const l = Math.hypot(ux, uz) || 1;
  const u = { x: ux / l, y: 0, z: uz / l };
  const w = { x: d.y * u.z, y: d.z * u.x - d.x * u.z, z: -d.y * u.x };
  const c = Math.cos(t) * r;
  const s = Math.sin(t) * r;
  const o = { x: d.x + u.x * c + w.x * s, y: d.y + w.y * s, z: d.z + u.z * c + w.z * s };
  const n = Math.hypot(o.x, o.y, o.z);
  return { x: o.x / n, y: o.y / n, z: o.z / n };
}
function raySphere(o: V3, d: V3, c: V3, r: number): number | null {
  const x = c.x - o.x;
  const y = c.y - o.y;
  const z = c.z - o.z;
  const t = x * d.x + y * d.y + z * d.z;
  if (t < 0) return null;
  const q = x * x + y * y + z * z - t * t;
  if (q > r * r) return null;
  return Math.max(0, t - Math.sqrt(r * r - q));
}
/** Vertical capsule: closest approach between the ray and the body axis. */
function rayCapsule(o: V3, d: V3, feet: V3, r: number, h: number, pad: number): number | null {
  const y0 = feet.y + Math.min(r, h / 2);
  const y1 = feet.y + Math.max(h - r, h / 2);
  const flat = d.x * d.x + d.z * d.z;
  const x = feet.x - o.x;
  const z = feet.z - o.z;
  const t = flat > 1e-6 ? (x * d.x + z * d.z) / flat : 0;
  const y = clamp(o.y + d.y * Math.max(t, 0), y0, y1);
  return raySphere(o, d, { x: feet.x, y, z: feet.z }, pad);
}
