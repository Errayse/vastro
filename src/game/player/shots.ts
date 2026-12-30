import * as THREE from "three";
import { assertNever, type V3 } from "../core/util";
import { ENEMIES } from "../data/enemies";
import { gunDef } from "../data/gear";
import { KNACK } from "../data/moves";
import { isFlying, type Element, type FlyingKind, type WeaponId } from "../data/weapons";
import type { Game } from "../game";
import type { EnemyView } from "../render/actors";
import type { ProjKind } from "../sim/protocol";
import { SHAPE } from "../render/fx";
import { center } from "./combat";

export interface OwnShot {
  kind: "nade" | "fireball" | "fly" | FlyingKind;
  p: V3;
  v: V3;
  grav: number;
  r: number;
  dmg: number;
  el: Element;
  life: number;
  /** Homing strength, 0 = ballistic. */
  home: number;
  /** Enemies it may still pass through or turn to. For arrows, discs and needles `dmg` is a multiplier of the weapon. */
  pierce?: number;
  /** A coal thrown out by another one: it throws no more. */
  small?: true;
  /** Where the trail starts: the muzzle, while the shot itself flies along the eye line. */
  from?: V3;
}
interface Live extends OwnShot {
  /** False for teammates' shots: they are drawn but never deal damage here. */
  mine: boolean;
  trail: number;
  target: EnemyView | null;
  seen: Set<number>;
  turns: number;
  prev: V3;
  /** Seconds in the air. */
  age: number;
  /** A mine that has found its place, a blade on the way home. */
  set: boolean;
}
interface Foe {
  kind: ProjKind;
  p: V3;
  v: V3;
  dmg: number;
  home: number;
  life: number;
  r: number;
  /** Already whistled past, or already dodged. */
  near: boolean;
}

const CAP = 420;
const FOE: Record<ProjKind, { r: number; color: number }> = {
  orb: { r: 0.42, color: 0x5fe8ff },
  spit: { r: 0.3, color: 0xff7ae6 },
  queen: { r: 0.46, color: 0xff6fe0 },
  eclipse: { r: 0.46, color: 0xffa83c },
  spark: { r: 0.4, color: 0x7affe0 },
  rock: { r: 0.95, color: 0x5fb8d8 },
  blade: { r: 0.36, color: 0xa884ff },
};
const ROCK_G = 20;
const OWN: Record<OwnShot["kind"], { r: number; color: number }> = {
  nade: { r: 0.2, color: 0xff8a3c },
  fireball: { r: 0.42, color: 0xff7a2e },
  fly: { r: 0.12, color: 0xffeaa0 },
  arrow: { r: 0.13, color: 0x9ff0ff },
  disc: { r: 0.3, color: 0xff8ad8 },
  needle: { r: 0.07, color: 0xb59bff },
  star: { r: 0.17, color: 0xffe9a0 },
  ball: { r: 0.42, color: 0xffb45c },
  mine: { r: 0.22, color: 0xff7a2e },
  swift: { r: 0.3, color: 0x7cf0dc },
};
const WEAPON_OF: Record<FlyingKind, WeaponId> = { arrow: "bow", disc: "disc", needle: "needle", star: "pleiad", ball: "cannon", mine: "mine", swift: "swift" };
const PAD: Partial<Record<FlyingKind, number>> = { disc: 0.34, ball: 0.5, swift: 0.6, star: 0.25 };
const STREAK: Record<FlyingKind, number> = { arrow: 0.1, disc: 0.2, needle: 0.045, star: 0.09, ball: 0.3, mine: 0.07, swift: 0.22 };
const MAX_MINES = 8;
const FLY_OUT = 0.5;

/** Every flying thing: own grenades and spells, teammates' copies, enemy orbs. */
export class Shots {
  private own_: Live[] = [];
  private foes: Foe[] = [];
  private readonly mesh: THREE.InstancedMesh;
  private readonly M = new THREE.Matrix4();
  private readonly C = new THREE.Color();

  constructor(private readonly g: Game) {
    // Near-white core plus a saturated halo: unmistakable in a bright fight.
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, premultipliedAlpha: true,
      vertexShader: `varying vec2 vU; varying vec3 vC; varying float vN; void main(){ vU = uv * 2.0 - 1.0; vC = instanceColor;
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.0,0.0,0.0,1.0); float s = length(instanceMatrix[0].xyz);
        vN = smoothstep(0.03, 0.13, s / max(-mv.z, 0.1));
        mv.xy += position.xy * s * 5.0; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec2 vU; varying vec3 vC; varying float vN; void main(){ float r = length(vU) * 2.5; float core = smoothstep(1.0, 0.82, r); float rim = smoothstep(1.12, 0.95, r);
        float halo = pow(max(1.0 - r / 2.5, 0.0), 2.4) * 0.9 * (1.0 - vN * 0.55);
        // Up close the ball shows its colour and a bright edge; a full white core would blind.
        vec3 far = mix(vC, vec3(1.0), smoothstep(0.85, 0.2, r)) * (1.1 + core) * 1.6;
        vec3 close = vC * (0.3 + 1.1 * smoothstep(0.45, 1.0, r)) + vec3(0.8) * smoothstep(0.42, 0.0, r);
        gl_FragColor = vec4(mix(far, close, vN) * rim + vC * halo, rim * mix(0.9, 0.72, vN)); }`,
    });
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), m, CAP);
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 15;
    g.view.scene.add(this.mesh);
  }

  own(s: OwnShot, mine = true) {
    this.own_.push({ ...s, p: { ...s.p }, v: { ...s.v }, mine, trail: 0, target: null, seen: new Set(), turns: 0, prev: { ...(s.from ?? s.p) }, age: 0, set: false });
  }
  /** The weapon behind a shot, with what the bench has done to it. */
  private defOf(kind: FlyingKind) {
    return this.g.combat?.def(WEAPON_OF[kind]) ?? gunDef(WEAPON_OF[kind]);
  }
  /** Sets off every mine this player has laid. */
  detonate() {
    for (const s of this.own_) if (s.kind === "mine" && s.mine && s.age > 0.15) s.life = 0;
  }
  foe(kind: ProjKind, list: [number, number, number, number, number, number][], dmg: number, home: number) {
    for (const [x, y, z, vx, vy, vz] of list) {
      if (this.foes.length > 260) this.foes.shift();
      this.foes.push({ kind, p: { x, y, z }, v: { x: vx, y: vy, z: vz }, dmg, home, life: 6, r: FOE[kind].r, near: false });
    }
  }
  clear() {
    this.own_ = [];
    this.foes = [];
    this.mesh.count = 0;
  }

  update(dt: number) {
    this.updateOwn(dt);
    this.updateFoes(dt);
    let n = 0;
    const put = (p: V3, r: number, color: number) => {
      if (n >= CAP) return;
      this.M.makeScale(r, r, r).setPosition(p.x, p.y, p.z);
      this.mesh.setMatrixAt(n, this.M);
      this.mesh.setColorAt(n++, this.C.set(color));
    };
    for (const f of this.foes) put(f.p, f.r, FOE[f.kind].color);
    for (const s of this.own_) put(s.p, OWN[s.kind].r, OWN[s.kind].color);
    for (const o of this.g.orbiters()) put(o, 0.14, 0xff8a3c);
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  private updateOwn(dt: number) {
    const { world, fx, enemies } = this.g;
    for (let i = this.own_.length - 1; i >= 0; i--) {
      const s = this.own_[i];
      s.life -= dt;
      s.age += dt;
      if (isFlying(s.kind)) {
        if (!this.fly(s, s.kind, dt)) this.own_.splice(i, 1);
        continue;
      }
      if (s.home) {
        if (!s.target || !enemies.views.has(s.target.id)) s.target = this.pickTarget(s);
        const sp = 30;
        if (s.target && s.life < 3) {
          const c = center(s.target);
          const l = Math.hypot(c.x - s.p.x, c.y - s.p.y, c.z - s.p.z) || 1;
          const k = Math.min(1, 7 * dt);
          s.v.x += (((c.x - s.p.x) / l) * sp - s.v.x) * k;
          s.v.y += (((c.y - s.p.y) / l) * sp - s.v.y) * k;
          s.v.z += (((c.z - s.p.z) / l) * sp - s.v.z) * k;
        }
      }
      s.v.y -= s.grav * dt;
      const len = Math.hypot(s.v.x, s.v.y, s.v.z) || 1;
      const d = { x: s.v.x / len, y: s.v.y / len, z: s.v.z / len };
      const step = len * dt;
      s.trail -= dt;
      if (s.trail <= 0) {
        s.trail = 0.022;
        fx.burst(s.p, { n: 1, color: 0xfff0c0, color2: OWN[s.kind].color, speed: 0.8, size: s.kind === "fireball" ? 0.9 : s.small ? 0.2 : s.kind === "nade" ? 0.4 : 0.22, life: 0.32, drag: 3 });
      }
      let hit: { p: V3; v: EnemyView | null } | null = null;
      const foe = this.g.combat?.targets(s.p, d, step + 0.1, 0.28)[0];
      if (foe) hit = { p: { x: s.p.x + d.x * foe.t, y: s.p.y + d.y * foe.t, z: s.p.z + d.z * foe.t }, v: foe.v };
      else {
        const w = world.raycast(s.p, d, step);
        if (w) hit = { p: { x: s.p.x + d.x * w.t, y: s.p.y + d.y * w.t + 0.1, z: s.p.z + d.z * w.t }, v: null };
      }
      if (!hit) {
        s.p.x += s.v.x * dt;
        s.p.y += s.v.y * dt;
        s.p.z += s.v.z * dt;
        if (s.life > 0) continue;
        hit = { p: { ...s.p }, v: null };
      }
      this.own_.splice(i, 1);
      this.impact(s, hit.p, hit.v);
    }
  }

  /** Arrows pass through, discs turn from wall to wall and to the next enemy, needles bend toward theirs. False when it is spent. */
  private fly(s: Live, kind: FlyingKind, dt: number): boolean {
    const { world, fx, audio, combat } = this.g;
    const def = this.defOf(kind);
    const color = OWN[s.kind].color;
    if (s.kind === "needle") {
      if (!s.target || !this.g.enemies.views.has(s.target.id)) s.target = this.ahead(s, 26, 0.86);
      if (s.target) this.steer(s, center(s.target), 9 * dt);
    }
    if (s.kind === "star") {
      if (!s.target || !this.g.enemies.views.has(s.target.id)) s.target = this.ahead(s, 40, 0.3);
      if (s.target && s.age > 0.12) this.steer(s, center(s.target), 6 * dt);
    }
    if (s.kind === "mine" && s.set) return this.wait(s);
    if (s.kind === "swift" && this.homeward(s, dt)) return false;
    s.v.y -= s.grav * dt;
    let left = dt;
    for (let hop = 0; hop < 3 && left > 1e-4; hop++) {
      const len = Math.hypot(s.v.x, s.v.y, s.v.z) || 1;
      const d = { x: s.v.x / len, y: s.v.y / len, z: s.v.z / len };
      const step = len * left;
      const wall = world.raycast(s.p, d, step);
      const max = wall?.t ?? step;
      const foe = s.mine || s.kind === "disc" ? combat?.targets(s.p, d, max + 0.1, PAD[kind] ?? 0.14).find((t) => !s.seen.has(t.v.id)) : undefined;
      const t = foe?.t ?? max;
      s.p = { x: s.p.x + d.x * t, y: s.p.y + d.y * t, z: s.p.z + d.z * t };
      this.streak(s, color);
      if (foe) {
        s.seen.add(foe.v.id);
        fx.impact(s.p, { x: -d.x, y: -d.y, z: -d.z }, foe.weak ? 0xffe08a : color, true);
        if (s.mine && combat) {
          combat.strike(foe.v, def, s.kind === "star" ? s.dmg * (1 + Math.min(1, s.age / 0.9)) : s.dmg, foe.weak, { ...s.p }, s.el);
          if (s.kind === "needle") combat.pin(foe.v, def, s.dmg, { ...s.p });
        }
        if ((s.pierce ?? 0) <= 0) return this.spent(s);
        s.pierce = (s.pierce ?? 0) - 1;
        if (s.kind === "disc") {
          const next = combat?.nearest(s.p, 17, s.seen);
          if (next) {
            const c = center(next);
            const l = Math.hypot(c.x - s.p.x, c.y - s.p.y, c.z - s.p.z) || 1;
            s.v = { x: ((c.x - s.p.x) / l) * len, y: ((c.y - s.p.y) / l) * len, z: ((c.z - s.p.z) / l) * len };
          }
          audio.play("disc_bounce", { at: s.p, vol: 0.6, vary: 0.12, gap: 0.05 });
        }
      } else if (wall) {
        if (s.kind === "mine") {
          s.set = true;
          s.life = s.mine ? 14 : 5;
          s.p = { x: s.p.x + wall.nx * 0.12, y: s.p.y + wall.ny * 0.12, z: s.p.z + wall.nz * 0.12 };
          s.prev = { ...s.p };
          audio.play("mine_set", { at: s.p, vol: 0.5, gap: 0.05 });
          const laid = this.own_.filter((o) => o.kind === "mine" && o.set && o.mine);
          if (s.mine && laid.length > MAX_MINES) laid[0].life = 0;
          return true;
        }
        if (s.kind === "swift") {
          fx.impact(s.p, { x: wall.nx, y: wall.ny, z: wall.nz }, color, false);
          audio.play("disc_bounce", { at: s.p, vol: 0.6, rate: 1.3, gap: 0.05 });
          s.p = { x: s.p.x + wall.nx * 0.2, y: s.p.y + wall.ny * 0.2, z: s.p.z + wall.nz * 0.2 };
          if (++s.turns > 8) return this.caught(s);
          this.turnBack(s);
          break;
        }
        if (s.kind !== "disc" || ++s.turns > 6) {
          fx.impact(s.p, { x: wall.nx, y: wall.ny, z: wall.nz }, color, false);
          return this.spent(s);
        }
        const k = 2 * (d.x * wall.nx + d.y * wall.ny + d.z * wall.nz);
        s.v = { x: (d.x - wall.nx * k) * len, y: (d.y - wall.ny * k) * len, z: (d.z - wall.nz * k) * len };
        s.p = { x: s.p.x + wall.nx * 0.12, y: s.p.y + wall.ny * 0.12, z: s.p.z + wall.nz * 0.12 };
        // Off a wall it looks for somebody to hit, so a blind throw round the corner still pays.
        const next = combat?.nearest(s.p, 20, s.seen);
        if (next && world.clear(s.p, center(next))) this.steer(s, center(next), 1);
        fx.impact(s.p, { x: wall.nx, y: wall.ny, z: wall.nz }, color, false);
        audio.play("disc_bounce", { at: s.p, vol: 0.7, vary: 0.12, gap: 0.05 });
      }
      left -= t / len;
      if (!foe && !wall) break;
    }
    return s.life > 0 || this.spent(s);
  }

  /** A laid mine glows and goes off when an enemy comes close. */
  private wait(s: Live): boolean {
    if (Math.random() < 0.06) this.g.fx.burst(s.p, { n: 1, color: 0xffd070, color2: 0xff5a1e, speed: 0.4, up: 1.4, size: 0.16, life: 0.6 });
    if (s.mine && s.age > 0.4 && this.g.combat?.nearest(s.p, 2.6, new Set())) s.life = 0;
    return s.life > 0 || this.spent(s);
  }

  private turnBack(s: Live) {
    if (!s.set) s.seen.clear();
    s.set = true;
    s.v = { x: -s.v.x, y: -s.v.y, z: -s.v.z };
  }
  /** The blade flies out, then home to the hand. True when it is over. */
  private homeward(s: Live, dt: number): boolean {
    if (!s.set) {
      if (s.age > FLY_OUT) this.turnBack(s);
      return false;
    }
    const b = this.g.body.p;
    const hand = s.mine ? { x: b.x, y: b.y + 1.2, z: b.z } : (s.from ?? s.p);
    const d = Math.hypot(hand.x - s.p.x, hand.y - s.p.y, hand.z - s.p.z);
    if (d < 1.7) return !this.caught(s);
    this.steer(s, hand, 14 * dt + s.age * 0.05);
    return false;
  }
  private caught(s: Live): false {
    const { combat, audio, fx } = this.g;
    if (s.mine && combat?.caught("swift")) {
      audio.play("reload_end", { vol: 0.5, rate: 1.5 });
      fx.burst(s.p, { n: 5, color: 0xffffff, color2: OWN.swift.color, speed: 4, size: 0.2, life: 0.25, streak: 1 });
    }
    return false;
  }

  private streak(s: Live, color: number) {
    const { fx } = this.g;
    if (!isFlying(s.kind)) return;
    fx.beam(s.prev, s.p, color, STREAK[s.kind], s.kind === "needle" ? 0.09 : 0.2);
    if (s.kind === "disc" || s.kind === "swift" || s.kind === "star") fx.burst(s.p, { n: 1, color: 0xffffff, color2: color, speed: 1.5, size: 0.4, life: 0.2, shape: SHAPE.glint });
    else if (s.kind === "arrow" && s.r > 0) fx.burst(s.p, { n: 2, color: 0xffffff, color2: color, speed: 2, size: 0.2, life: 0.5, gravity: 3 });
    s.prev = { ...s.p };
  }

  private spent(s: Live): false {
    const { fx, audio } = this.g;
    if (s.kind === "arrow" && s.r > 0) {
      fx.explosion(s.p, s.r, OWN.arrow.color);
      audio.play("explosion", { at: s.p, vol: 0.55, rate: 1.3 });
      if (s.mine) this.g.boom(s.p, s.r / this.g.stats.aoe, this.defOf("arrow").dmg * 0.55 * s.dmg, "none", 6, false);
    } else if (s.kind === "ball" || s.kind === "mine") {
      const def = this.defOf(s.kind);
      if (s.mine) this.g.boom(s.p, def.aoe, def.dmg * (s.kind === "ball" ? 0.8 : 1) * s.dmg, s.el === "none" ? "fire" : s.el, 12);
      if (s.mine) this.g.shakeAt(s.p, 0.5);
    } else if (s.kind === "disc") fx.burst(s.p, { n: 9, color: 0xffffff, color2: OWN.disc.color, speed: 6, size: 0.24, life: 0.4, streak: 1 });
    return false;
  }

  private steer(s: Live, c: V3, k: number) {
    const sp = Math.hypot(s.v.x, s.v.y, s.v.z);
    const l = Math.hypot(c.x - s.p.x, c.y - s.p.y, c.z - s.p.z) || 1;
    const f = Math.min(1, k);
    s.v.x += (((c.x - s.p.x) / l) * sp - s.v.x) * f;
    s.v.y += (((c.y - s.p.y) / l) * sp - s.v.y) * f;
    s.v.z += (((c.z - s.p.z) / l) * sp - s.v.z) * f;
  }

  /** The enemy closest to the line of flight. */
  private ahead(s: Live, reach: number, cone: number): EnemyView | null {
    const sp = Math.hypot(s.v.x, s.v.y, s.v.z) || 1;
    let best: EnemyView | null = null;
    let score = cone;
    for (const v of this.g.enemies.views.values()) {
      const c = center(v);
      const d = Math.hypot(c.x - s.p.x, c.y - s.p.y, c.z - s.p.z) || 1;
      const dot = ((c.x - s.p.x) * s.v.x + (c.y - s.p.y) * s.v.y + (c.z - s.p.z) * s.v.z) / (d * sp);
      if (d > reach || dot < score) continue;
      score = dot;
      best = v;
    }
    return best;
  }

  private pickTarget(s: Live): EnemyView | null {
    let best: EnemyView | null = null;
    let bs = Infinity;
    for (const v of this.g.enemies.views.values()) {
      const c = center(v);
      const taken = this.own_.filter((o) => o.target === v).length;
      const d = Math.hypot(c.x - s.p.x, c.y - s.p.y, c.z - s.p.z) + taken * (ENEMIES[v.type].boss ? 0 : 7);
      if (d < bs && d < 48) {
        bs = d;
        best = v;
      }
    }
    return best;
  }

  /** A direct hit breaks the coal: pieces of it fall around. */
  private scatter(s: Live, p: V3) {
    const { coals, dmg, r } = KNACK.launcher;
    const turn = Math.random() * Math.PI * 2;
    for (let i = 0; i < coals; i++) {
      const a = turn + (i / coals) * Math.PI * 2;
      this.own({ kind: "nade", p: { ...p, y: p.y + 0.5 }, v: { x: Math.cos(a) * 6, y: 7.5, z: Math.sin(a) * 6 }, grav: 17, r: s.r * r, dmg: s.dmg * dmg, el: s.el, life: 2, home: 0, small: true });
    }
  }

  private impact(s: Live, p: V3, v: EnemyView | null) {
    switch (s.kind) {
      case "arrow":
      case "disc":
      case "needle":
      case "star":
      case "ball":
      case "mine":
      case "swift":
        break;
      case "nade":
      case "fireball":
        this.g.fx.element(p, s.kind === "nade" && s.el === "none" ? "fire" : s.el, s.r || 5);
        this.g.audio.play(s.kind === "nade" ? "explosion" : "explosion_big", { at: p, vol: s.kind === "nade" ? 0.8 : 0.75 });
        this.g.shakeAt(p, 0.5);
        const own = this.g.volcano(s.dmg, s.el);
        if (s.mine && s.kind === "nade" && v && !s.small) this.scatter(s, p);
        if (s.mine) this.g.send({ k: "boom", p, r: s.r, dmg: Math.round(own.dmg), el: own.el, kb: 9, fx: false, rx: 1 + (this.g.build.alchemy ?? 0) });
        break;
      case "fly":
        this.g.fx.burst(p, { n: 5, color: 0xffffff, color2: 0xffe07a, speed: 5, size: 0.25, life: 0.3, streak: 1 });
        if (s.mine && v) {
          this.g.combat?.hit(v, s.dmg, false, "light", p, false);
          this.g.tricks.echo(s.dmg);
        }
        break;
      default:
        assertNever(s.kind);
    }
  }

  private updateFoes(dt: number) {
    const { world, body, fx } = this.g;
    for (let i = this.foes.length - 1; i >= 0; i--) {
      const f = this.foes[i];
      f.life -= dt;
      if (f.home && f.life > 3.4) {
        const sp = Math.hypot(f.v.x, f.v.y, f.v.z);
        const dx = body.p.x - f.p.x;
        const dy = body.p.y + 1 - f.p.y;
        const dz = body.p.z - f.p.z;
        const l = Math.hypot(dx, dy, dz) || 1;
        const k = Math.min(1, f.home * dt);
        f.v.x += ((dx / l) * sp - f.v.x) * k;
        f.v.y += ((dy / l) * sp - f.v.y) * k;
        f.v.z += ((dz / l) * sp - f.v.z) * k;
      }
      if (f.kind === "rock") {
        f.v.y -= ROCK_G * dt;
        fx.burst(f.p, { n: 1, color: 0x8a90ac, color2: 0x58f0ff, speed: 0.6, size: 0.7, grow: 1, life: 0.5, add: 0.2, shape: SHAPE.puff });
      } else if (f.kind === "blade") fx.beam(f.p, { x: f.p.x - f.v.x * 0.05, y: f.p.y - f.v.y * 0.05, z: f.p.z - f.v.z * 0.05 }, 0xa884ff, 0.16, 0.05);
      f.p.x += f.v.x * dt;
      f.p.y += f.v.y * dt;
      f.p.z += f.v.z * dt;
      const dx = f.p.x - body.p.x;
      const dz = f.p.z - body.p.z;
      const cy = Math.max(body.p.y + 0.3, Math.min(f.p.y, body.p.y + body.eye));
      let gone = f.life <= 0;
      if (f.dmg > 0 && Math.hypot(dx, f.p.y - cy, dz) < f.r + 0.34) {
        // A dash passes straight through.
        if (body.invuln <= 0) {
          this.g.hurt(f.dmg, f.p);
          gone = true;
        } else if (body.sinceDash < 0.4 && !f.near) {
          f.near = true;
          this.g.skills.dodged(f.p);
        }
      } else if (this.g.domes.some((d) => Math.hypot(f.p.x - d.p.x, f.p.y - d.p.y, f.p.z - d.p.z) < d.r)) gone = true;
      else if (f.p.y < world.height(f.p.x, f.p.z) || world.near(f.p.x, f.p.z).some((c) => c.t === "c" && f.p.y > c.y0 && f.p.y < c.y1 && Math.hypot(f.p.x - c.x, f.p.z - c.z) < c.r)) gone = true;
      if (!gone && !f.near && Math.hypot(dx, f.p.y - cy, dz) < 1.7) {
        f.near = true;
        this.g.audio.play("whiz", { at: f.p, vol: 0.8, vary: 0.14, gap: 0.08 });
      }
      if (!gone) continue;
      fx.burst(f.p, { n: 5, color: 0xffffff, color2: FOE[f.kind].color, speed: 4, size: 0.28, life: 0.3, streak: 1 });
      this.foes.splice(i, 1);
    }
  }

  dispose() {
    this.g.view.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
