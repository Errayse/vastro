import * as THREE from "three";
import { clamp, damp, lerp } from "../core/util";
import { WEAPONS, type WeaponId } from "../data/weapons";
import type { GunGear, SkinId } from "../data/gear";
import { weaponMesh } from "./actors";
import { disposeGun } from "./dress";

interface Pose {
  x: number;
  y: number;
  z: number;
  s: number;
}
const POSE: Record<WeaponId, Pose> = {
  revolver: { x: 0.2, y: -0.17, z: -0.42, s: 0.95 },
  smg: { x: 0.2, y: -0.2, z: -0.42, s: 0.85 },
  shotgun: { x: 0.2, y: -0.2, z: -0.46, s: 0.85 },
  rail: { x: 0.2, y: -0.21, z: -0.5, s: 0.75 },
  launcher: { x: 0.23, y: -0.23, z: -0.46, s: 0.8 },
  tesla: { x: 0.21, y: -0.2, z: -0.46, s: 0.8 },
  bow: { x: 0.2, y: -0.2, z: -0.5, s: 0.8 },
  flame: { x: 0.22, y: -0.22, z: -0.46, s: 0.85 },
  disc: { x: 0.21, y: -0.21, z: -0.46, s: 0.85 },
  needle: { x: 0.2, y: -0.19, z: -0.44, s: 0.9 },
  salute: { x: 0.2, y: -0.2, z: -0.46, s: 0.85 },
  spinner: { x: 0.24, y: -0.25, z: -0.5, s: 0.8 },
  match: { x: 0.27, y: -0.27, z: -0.42, s: 0.8 },
  hopper: { x: 0.2, y: -0.2, z: -0.44, s: 0.85 },
  swift: { x: 0.21, y: -0.2, z: -0.46, s: 0.85 },
  twins: { x: 0.25, y: -0.23, z: -0.38, s: 0.85 },
  cannon: { x: 0.23, y: -0.23, z: -0.46, s: 0.8 },
  mine: { x: 0.22, y: -0.22, z: -0.44, s: 0.85 },
  hammer: { x: 0.28, y: -0.32, z: -0.42, s: 0.75 },
  thread: { x: 0.2, y: -0.2, z: -0.5, s: 0.8 },
  pleiad: { x: 0.2, y: -0.2, z: -0.48, s: 0.8 },
  scythe: { x: 0.28, y: -0.34, z: -0.42, s: 0.75 },
};

/** The gun in the player's hands: sway, bob, recoil spring, reload and swap motion. */
export class ViewModel {
  readonly root = new THREE.Group();
  private readonly guns = new Map<WeaponId, THREE.Mesh>();
  private readonly flash: THREE.Mesh;
  private readonly light: THREE.PointLight;
  private readonly palm: THREE.Mesh;
  private cur: WeaponId = "revolver";
  private kick = 0;
  private kickV = 0;
  private roll = 0;
  private swayX = 0;
  private swayY = 0;
  private swapT = 1;
  private bob = 0;
  private flashT = 0;
  private castT = 1;
  private castColor = new THREE.Color();
  private lift = 0;
  /** The blow under way: where it goes, how long it takes, how far it is. */
  private swingT = 1;
  private swingDur = 0.25;
  private swingSide = 1;
  private swingBig = 0;

  /** `look` tells how a weapon left the bench. */
  constructor(private readonly scene: THREE.Scene, private readonly look: (id: WeaponId) => { finish?: SkinId; gear?: GunGear }) {
    scene.add(new THREE.HemisphereLight(0xcfe8ff, 0x5a4a60, 2.2));
    const key = new THREE.DirectionalLight(0xfff0d8, 2.3);
    key.position.set(-0.6, 1, 0.7);
    scene.add(key);
    this.light = new THREE.PointLight(0xffc070, 0, 3, 1.5);
    scene.add(this.light, this.root);
    this.flash = new THREE.Mesh(
      new THREE.PlaneGeometry(0.42, 0.42),
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
        uniforms: { uC: { value: new THREE.Color() }, uA: { value: 0 }, uR: { value: 0 } },
        vertexShader: "varying vec2 vU; void main(){ vU = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader: `varying vec2 vU; uniform vec3 uC; uniform float uA, uR;
          void main(){ float r = length(vU); float a = atan(vU.y, vU.x) + uR; float star = pow(abs(cos(a * 2.5)), 6.0);
            float v = max(0.0, 1.0 - r / (0.32 + 0.68 * star)); v = v * v + pow(max(0.0, 1.0 - r * 2.2), 2.0);
            gl_FragColor = vec4((uC + v * 0.8) * v * uA * 2.4, v * uA); }`,
      }),
    );
    this.flash.renderOrder = 10;
    // The casting hand: a glowing mote that rises on the left.
    this.palm = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.045, 2),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.root.add(this.flash, this.palm);
  }

  setWeapon(id: WeaponId) {
    if (!this.guns.has(id)) {
      const { finish, gear } = this.look(id);
      const m = weaponMesh(id, true, finish, gear);
      // A blade turns around the hand, not around its middle.
      if (WEAPONS[id].kind === "melee") {
        const back = WEAPONS[id].length * 0.36;
        m.geometry.translate(0, 0, -back);
        for (const c of m.children) c.position.z -= back;
      }
      this.guns.set(id, m);
      this.root.add(m);
    }
    if (id !== this.cur) this.swapT = 0;
    this.cur = id;
    for (const [k, m] of this.guns) m.visible = k === id;
  }

  /** The bench changed something: the weapons are put together anew. */
  refit() {
    for (const m of this.guns.values()) {
      this.root.remove(m);
      disposeGun(m);
    }
    this.guns.clear();
    this.setWeapon(this.cur);
  }

  shot(kick: number, color: number) {
    this.kickV += 3.2 * kick;
    this.roll = (Math.random() - 0.5) * 0.12 * Math.min(kick, 1.4);
    this.flashT = 1;
    (this.flash.material as THREE.ShaderMaterial).uniforms.uC.value.set(color);
    (this.flash.material as THREE.ShaderMaterial).uniforms.uR.value = Math.random() * 6;
    this.light.color.set(color);
  }
  swing(side: number, big: boolean, dur: number) {
    this.swingT = 0;
    this.swingDur = dur;
    this.swingSide = side;
    this.swingBig = big ? 1 : 0;
  }
  cast(color: number) {
    this.castT = 0;
    this.castColor.set(color);
  }

  /** Muzzle position in view space, for tracers. */
  muzzleLocal(out: THREE.Vector3) {
    const p = POSE[this.cur];
    return out.set(p.x, p.y + 0.05, p.z - WEAPONS[this.cur].length * p.s * 0.55);
  }

  update(dt: number, o: { speed: number; grounded: boolean; sliding: boolean; dx: number; dy: number; reload: number; vy: number; charge: number; visible: boolean; guard?: number }) {
    this.root.visible = o.visible;
    const p = POSE[this.cur];
    const g = this.guns.get(this.cur);
    // Critically damped recoil spring.
    const k = 260;
    this.kickV += (-k * this.kick - 26 * this.kickV) * dt;
    this.kick = clamp(this.kick + this.kickV * dt, -0.1, 0.5);
    this.roll = damp(this.roll, 0, 12, dt);
    this.swayX = damp(this.swayX, clamp(-o.dx * 0.0011, -0.05, 0.05), 10, dt);
    this.swayY = damp(this.swayY, clamp(o.dy * 0.0011, -0.05, 0.05), 10, dt);
    this.lift = damp(this.lift, clamp(-o.vy * 0.004, -0.05, 0.07), 9, dt);
    this.swapT = Math.min(1, this.swapT + dt / 0.26);
    this.castT = Math.min(1, this.castT + dt / 0.45);
    if (o.grounded && !o.sliding) this.bob += o.speed * dt * 1.08;
    const amp = o.grounded && !o.sliding ? Math.min(o.speed / 9, 1.2) : 0.15;
    const bx = Math.sin(this.bob) * 0.013 * amp;
    const by = -Math.abs(Math.cos(this.bob)) * 0.012 * amp;
    const sw = 1 - (1 - this.swapT) ** 2;
    const re = o.reload > 0 ? Math.sin(Math.min(1, o.reload) * Math.PI) : 0;
    const shake = o.charge > 0 ? (Math.random() - 0.5) * 0.006 * o.charge : 0;
    if (g) {
      g.scale.setScalar(p.s);
      g.position.set(
        p.x + bx + this.swayX + shake,
        p.y + by + this.swayY + this.lift - (1 - sw) * 0.35 - re * 0.09 + shake,
        p.z + this.kick * 0.3 + o.charge * 0.03,
      );
      g.rotation.set(
        this.kick * 0.85 + re * 0.75 - (1 - sw) * 0.9 + this.swayY * 1.4,
        this.swayX * 2 + 0.03 + re * 0.25,
        this.roll + (o.sliding ? 0.3 : 0) + re * 0.5 + this.swayX * 1.6,
      );
      if (WEAPONS[this.cur].kind === "melee") {
        this.swingT = Math.min(1, this.swingT + dt / this.swingDur);
        const t = this.swingT;
        // Fast through the target, slow back to rest.
        const cut = t < 0.45 ? 1 - (1 - t / 0.45) ** 2 : 1 - ((t - 0.45) / 0.55) ** 2;
        const s = this.swingSide * cut;
        g.position.x += -0.16 * cut - 0.12 * s;
        g.position.y += 0.1 * cut + o.charge * 0.1;
        g.position.z -= 0.16 * cut;
        g.rotation.x += 0.75 - cut * (0.75 + 0.55 * this.swingBig) + o.charge * 0.9;
        g.rotation.y += 0.3 + 1.25 * s;
        g.rotation.z += -0.25 - 0.9 * s;
        // A raised blade lies across the view.
        const up = o.guard ?? 0;
        g.position.x -= 0.2 * up;
        g.position.y += 0.13 * up;
        g.rotation.x += 0.35 * up;
        g.rotation.y += 1.15 * up;
        g.rotation.z += 0.5 * up;
      }
      this.flash.position.set(g.position.x - 0.005, g.position.y + 0.055 + this.kick * 0.1, g.position.z - WEAPONS[this.cur].length * p.s * 0.52);
    }
    this.flashT = Math.max(0, this.flashT - dt * 17);
    (this.flash.material as THREE.ShaderMaterial).uniforms.uA.value = this.flashT;
    this.flash.scale.setScalar(0.7 + this.flashT * 0.6);
    this.light.position.copy(this.flash.position);
    this.light.intensity = this.flashT * 5 + (1 - this.castT) * 2;
    const c = this.castT < 1 ? Math.sin(this.castT * Math.PI) : 0;
    const pm = this.palm.material as THREE.MeshBasicMaterial;
    pm.opacity = c;
    pm.color.copy(this.castColor).multiplyScalar(2.6);
    this.palm.position.set(lerp(-0.34, -0.16, c), lerp(-0.4, -0.12, c), -0.5 - c * 0.12);
    this.palm.scale.setScalar(0.6 + c * 1.5);
  }

  dispose() {
    this.scene.clear();
    for (const g of this.guns.values()) disposeGun(g);
  }
}
