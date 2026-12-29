import * as THREE from "three";
import { assertNever, clamp, clamp01, lerp, type V3 } from "../core/util";
import { ENEMIES, FROZEN_DOLL, ICED, PLATE, SHOCKED, WARD } from "../data/enemies";
import { NATIVE } from "../data/classes";
import { FAR, gunDef, type GunDef } from "../data/gear";
import { isNative, masteryLevel } from "../data/meta";
import { SPELLS, type SpellId } from "../data/spells";
import { ELEMENT_COLOR, ELEMENTS, type Element, type WeaponId } from "../data/weapons";
import type { Game } from "../game";
import { weakPoint, type EnemyView } from "../render/actors";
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
  hookT = 0;
  perpetual = 0;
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
  private readonly tmp = new THREE.Vector3();
  private readonly defs = new Map<WeaponId, GunDef>();

  constructor(private readonly g: Game, weapons: [WeaponId, WeaponId], spells: [SpellId, SpellId]) {
    this.slots = [{ id: weapons[0], ammo: 0 }, { id: weapons[1], ammo: 0 }];
    this.spells = spells.map((id) => ({ id, cd: 0, max: SPELLS[id].cd }));
    for (const s of this.slots) s.ammo = this.magOf(s.id);
    g.vm.setWeapon(this.slots[0].id);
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
    this.reloadT = this.charge = 0;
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
    this.reloadT = this.charge = 0;
    this.swapT = 0.24;
  }
  loadAll() {
    for (const s of this.slots) s.ammo = this.magOf(s.id);
  }
  magOf(id: WeaponId) {
    return Math.max(1, Math.round(this.def(id).mag * this.g.stats.mag));
  }

  update(dt: number, active: boolean) {
    const { input, stats, audio, vm } = this.g;
    this.fireT -= dt;
    this.swapT -= dt;
    this.fired -= dt;
    this.breathT -= dt;
    this.hookT -= dt;
    this.bloom = Math.max(0, this.bloom - dt * 0.09);
    for (const s of this.spells) {
      if (s.cd <= 0) continue;
      // Nobody wants to wait at the range.
      s.cd -= this.g.world.camp ? dt * 4 : dt;
      if (s.cd <= 0) audio.play("spell_ready", { vol: 0.5 });
    }
    for (const [id, p] of this.pins) if ((p.t -= dt) <= 0) this.pins.delete(id);
    this.burning -= dt;
    audio.loop("flame_loop", this.burning > 0 ? 0.75 : 0);
    const slot = this.slots[this.cur];
    const def = this.weapon;
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        const empty = 1 - slot.ammo / this.magOf(slot.id);
        slot.ammo = this.magOf(slot.id);
        audio.play("reload_end", { vol: 0.8 });
        this.g.skills.reloaded(empty);
      }
    }
    if (active) {
      if (input.hit("swap") || (input.hit("w1") && this.cur !== 0) || (input.hit("w2") && this.cur !== 1)) this.swap();
      if (input.hit("reload")) this.reload();
      if (input.hit("spell1")) this.cast(0);
      if (input.hit("spell2")) this.cast(1);
      if (input.hit("fire")) this.queued = true;
      const want = def.auto ? input.down("fire") : this.queued || input.down("fire");
      const ready = this.fireT <= 0 && this.swapT <= 0 && this.reloadT <= 0;
      if (def.kind === "arrow") {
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
    return stats.fireRate * this.g.skills.rate() * (this.breathT > 0 ? 1 + 0.45 * (build.breath ?? 0) : 1);
  }

  swap() {
    this.cur = 1 - this.cur;
    this.reloadT = 0;
    this.charge = 0;
    this.swapT = 0.24;
    this.queued = false;
    this.g.audio.play("weapon_swap", { vol: 0.7 });
    this.g.skills.swapped();
  }

  reload() {
    const s = this.slots[this.cur];
    if (this.reloadT > 0 || s.ammo >= this.magOf(s.id) || this.swapT > 0) return;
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
    if (this.hookT > 0) m += 0.3 * (build.hook ?? 0);
    if (build.perpetual) m += Math.min(1.2, this.perpetual * 0.006);
    if (this.g.inDome) m += 0.2;
    return m + this.g.skills.damage();
  }

  private fire(def: GunDef, slot: Slot) {
    const { body, stats, build, audio, vm, fx, skills } = this.g;
    const last = slot.ammo === 1 && !!build.last;
    if (!skills.shot(body.look(), def.kick)) slot.ammo--;
    this.fireT = 60 / (def.rpm * this.rate());
    this.fired = 0.15;
    const mastery = 1 + 0.02 * masteryLevel(this.g.profile.mastery[def.id] ?? 0) + (isNative(this.g.profile.cls, def.id) ? NATIVE : 0);
    const mul = stats.dmg * mastery * (last ? 5 : 1) * (slot.seal ? SEAL_DMG : 1);
    let volleys = 1 + Math.floor(stats.multishot);
    if (Math.random() < stats.multishot % 1) volleys++;
    const muzzle = this.muzzle();
    const ends: V3[] = [];
    for (let i = 0; i < volleys; i++) this.volley(def, mul, i > 0 ? 0.025 : 0, muzzle, ends);
    skills.afterShot();
    vm.shot(def.kick, last ? 0xfff0a0 : def.color);
    const mag = this.magOf(def.id);
    if (def.kind === "cone") {
      if (this.burning <= 0) audio.play("shot_flame", { vol: 0.8 });
      this.burning = 0.16;
    } else audio.shot(def.id, { vol: def.id === "smg" || def.id === "tesla" || def.id === "needle" ? 0.7 : 0.95, weight: Math.min(1, def.kick * (last ? 1.6 : 0.8)) });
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

  /** Spent brass and a wisp of smoke. */
  private eject(def: GunDef) {
    const { body, fx } = this.g;
    const m = this.muzzle();
    const look = body.look();
    fx.burst(m, { n: def.auto ? 1 : 3, color: 0xb9c0d8, color2: 0x7d84a4, speed: 0.5, up: 0.7, size: 0.14, grow: 0.7, life: 0.55, drag: 2, add: 0, shape: SHAPE.puff, dir: { x: look.x * 1.6 + body.v.x * 0.8, y: look.y * 1.6, z: look.z * 1.6 + body.v.z * 0.8 } });
    fx.burst(m, { n: def.auto ? 2 : 6, color: 0xffffff, color2: def.color, speed: 3, size: 0.05, life: 0.22, streak: 1, gravity: 9, dir: { x: look.x * 9 + body.v.x, y: look.y * 9, z: look.z * 9 + body.v.z } });
    if (def.kind !== "hitscan" || def.id === "revolver" || def.id === "rail") return;
    const eye = body.eyePos();
    const right = { x: -Math.cos(body.yaw), z: Math.sin(body.yaw) };
    const k = 2 + Math.random() * 1.4;
    fx.casings.add({ x: eye.x + right.x * 0.24 + look.x * 0.45, y: eye.y - 0.16 + look.y * 0.45, z: eye.z + right.z * 0.24 + look.z * 0.45 }, { x: right.x * k + body.v.x, y: 2 + Math.random() + Math.max(body.v.y, 0), z: right.z * k + body.v.z }, def.id === "shotgun" ? 0.075 : 0.045, def.id === "shotgun" ? 0xff7a5c : 0xffc46a, 1.5);
  }

  private volley(def: GunDef, mul: number, extra: number, muzzle: V3, ends: V3[]) {
    const { body, fx } = this.g;
    const eye = body.eyePos();
    const look = body.look();
    switch (def.kind) {
      case "hitscan":
        for (let i = 0; i < def.pellets; i++) {
          const d = jitter(look, def.spread + this.bloom + extra);
          const end = this.ray(eye, d, def, mul);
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
        const d = jitter(look, def.spread + this.bloom + extra);
        this.launch(def, eye, look, { x: d.x * 46 * def.speed, y: d.y * 46 * def.speed, z: d.z * 46 * def.speed }, mul * this.situational(12), 0, 0, 0);
        break;
      }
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
    const kind = def.kind === "arrow" ? "arrow" : def.kind === "disc" ? "disc" : "needle";
    this.g.shots.own({ kind, p, v, grav, r, dmg: mul, el: this.rollElement(def), life: kind === "disc" ? 3.4 : 2.4, home: 0, pierce, from: m });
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

  /** A needle stuck: the eighth sets all of them off. */
  pin(v: EnemyView, def: GunDef, mul: number, p: V3) {
    const s = this.pins.get(v.id) ?? { n: 0, t: 0 };
    s.n++;
    s.t = 3.5;
    this.pins.set(v.id, s);
    if (s.n < 8) return;
    this.pins.delete(v.id);
    this.g.audio.play("needle_pop", { at: p, vol: 0.9 });
    this.g.boom(p, def.aoe, def.dmg * 9 * mul, "void", 3);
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
      const s = v.status & SF.elite ? 1.3 : 1;
      const r = def.r * s;
      const t = def.flying ? raySphere(o, d, v, r + pad) : rayCapsule(o, d, v, r, def.h * s, r + pad);
      if (t !== null && t < max) out.push({ v, t, weak: false });
    }
    return out.sort((a, b) => a.t - b.t);
  }

  private ray(o: V3, d: V3, def: GunDef, mul: number): V3 {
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
    }
    return e;
  }

  /** `el` is what the shot carries. Shots that take time to arrive get it when they leave. */
  strike(v: EnemyView, def: GunDef, mul: number, weak: boolean, p: V3, el = this.rollElement(def)) {
    const s = this.g.stats;
    if (v.type === "crab" && plated(v, this.g.body.p)) {
      this.g.audio.play("crab_block", { at: p, vol: 0.8, vary: 0.12, gap: 0.06 });
      this.g.fx.burst(p, { n: 5, color: 0xffffff, color2: 0x8ff0e0, speed: 7, size: 0.16, life: 0.25, streak: 1, gravity: 10 });
      this.hit(v, def.dmg * mul * PLATE, false, "none", p, false);
      return;
    }
    const crit = weak || Math.random() < def.crit + s.crit;
    const body = this.g.body.p;
    const far = def.far !== 1 && Math.hypot(v.x - body.x, v.z - body.z) > FAR ? def.far : 1;
    const dmg = def.dmg * mul * far * (crit ? s.critMul : 1) * (weak ? def.weak : 1);
    this.hit(v, dmg, crit, el, p, true);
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
  hit(v: EnemyView, dmg: number, crit: boolean, el: Element, p: V3, proc: boolean) {
    const { audio, overlay, fx, build, stats } = this.g;
    if (v.state === ES.spawn && ENEMIES[v.type].boss) return;
    const boss = ENEMIES[v.type].boss;
    dmg *= (v.status & SF.ward ? WARD : 1) * (v.type === "doll" && v.state === ES.idle ? FROZEN_DOLL : 1);
    this.hits.push([v.id, Math.round(dmg * 10) / 10 + (build.snuffer && !boss && v.hp < 0.14 ? 9e4 : 0), crit ? 1 : 0, ELEMENTS.indexOf(el)]);
    this.g.meter.add(this.g.simTime, dmg * (v.status & SF.shock ? SHOCKED : 1) * (v.state === ES.frozen ? ICED : 1), crit);
    v.flash = 1;
    overlay.number(p, dmg, crit, el !== "none" ? hex(ELEMENT_COLOR[el]) : crit ? "#ffd35c" : "#fff6e8", v.id);
    overlay.hitmark(crit);
    audio.play(crit ? "hit_crit" : "hit", { vol: crit ? 0.8 : 0.6, vary: 0.08, gap: 0.045 });
    if (stats.lifesteal > 0) this.g.heal(Math.min(dmg * stats.lifesteal, 7), true);
    if (!proc) return;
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
        this.hit(n, dmg * 0.45 * build.ricochet, false, "none", c, false);
      }
    }
    if (build.storm && crit) {
      const seen = new Set([v.id]);
      for (let i = 0; i < 3; i++) {
        const n = this.nearest(p, 11, seen);
        if (!n) break;
        seen.add(n.id);
        const c = center(n);
        fx.lightning(p, c, 0xc69bff, 0.08, 0.14);
        this.hit(n, dmg * 0.3 * build.storm, false, "shock", c, false);
      }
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
  return { x: v.x, y: d.flying ? v.y : v.y + d.h * 0.5 * (v.status & SF.elite ? 1.3 : 1), z: v.z };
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
