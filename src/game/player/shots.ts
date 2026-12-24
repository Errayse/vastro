import * as THREE from "three";
import { assertNever, type V3 } from "../core/util";
import { ENEMIES } from "../data/enemies";
import type { Element } from "../data/weapons";
import type { Game } from "../game";
import type { EnemyView } from "../render/actors";
import type { ProjKind } from "../sim/protocol";
import { center } from "./combat";

export interface OwnShot {
  kind: "nade" | "fireball" | "fly";
  p: V3;
  v: V3;
  grav: number;
  r: number;
  dmg: number;
  el: Element;
  life: number;
  /** Homing strength, 0 = ballistic. */
  home: number;
}
interface Live extends OwnShot {
  /** False for teammates' shots: they are drawn but never deal damage here. */
  mine: boolean;
  trail: number;
  target: EnemyView | null;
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
};
const OWN: Record<OwnShot["kind"], { r: number; color: number }> = {
  nade: { r: 0.2, color: 0xff8a3c },
  fireball: { r: 0.42, color: 0xff7a2e },
  fly: { r: 0.12, color: 0xffeaa0 },
};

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
      vertexShader: `varying vec2 vU; varying vec3 vC; void main(){ vU = uv * 2.0 - 1.0; vC = instanceColor;
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.0,0.0,0.0,1.0); float s = length(instanceMatrix[0].xyz);
        mv.xy += position.xy * s * 5.0; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec2 vU; varying vec3 vC; void main(){ float r = length(vU) * 2.5; float core = smoothstep(1.0, 0.82, r); float rim = smoothstep(1.12, 0.95, r);
        float halo = pow(max(1.0 - r / 2.5, 0.0), 2.4) * 0.9; vec3 c = mix(vC, vec3(1.0), smoothstep(0.85, 0.2, r)) * (1.1 + core);
        gl_FragColor = vec4(c * rim * 1.6 + vC * halo, rim * 0.9); }`,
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
    this.own_.push({ ...s, p: { ...s.p }, v: { ...s.v }, mine, trail: 0, target: null });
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
        fx.burst(s.p, { n: 1, color: 0xfff0c0, color2: OWN[s.kind].color, speed: 0.8, size: s.kind === "fireball" ? 0.9 : s.kind === "nade" ? 0.4 : 0.22, life: 0.32, drag: 3 });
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

  private impact(s: Live, p: V3, v: EnemyView | null) {
    switch (s.kind) {
      case "nade":
      case "fireball":
        this.g.fx.element(p, s.kind === "nade" && s.el === "none" ? "fire" : s.el, s.r || 5);
        this.g.audio.play(s.kind === "nade" ? "explosion" : "explosion_big", { at: p, vol: s.kind === "nade" ? 0.8 : 0.75 });
        this.g.shakeAt(p, 0.5);
        if (s.mine) this.g.send({ k: "boom", p, r: s.r, dmg: Math.round(s.dmg), el: s.el, kb: 9, fx: false, rx: 1 + (this.g.build.alchemy ?? 0) });
        break;
      case "fly":
        this.g.fx.burst(p, { n: 5, color: 0xffffff, color2: 0xffe07a, speed: 5, size: 0.25, life: 0.3, streak: 1 });
        if (s.mine && v) this.g.combat?.hit(v, s.dmg, false, "light", p, false);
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
      f.p.x += f.v.x * dt;
      f.p.y += f.v.y * dt;
      f.p.z += f.v.z * dt;
      const dx = f.p.x - body.p.x;
      const dz = f.p.z - body.p.z;
      const cy = Math.max(body.p.y + 0.3, Math.min(f.p.y, body.p.y + body.eye));
      let gone = f.life <= 0;
      if (Math.hypot(dx, f.p.y - cy, dz) < f.r + 0.34) {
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
