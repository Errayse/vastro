import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { clamp, damp, lerp } from "../core/util";
import { WEAPONS, type WeaponId } from "../data/weapons";
import type { GunGear, SkinId } from "../data/gear";
import { weaponMesh } from "./actors";
import { shared } from "./materials";
import { disposeGun } from "./dress";
import { surfaces } from "./surface";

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

/** The star of a shot seen from behind, and two crossed tongues that run forward from the muzzle. */
function FLASH() {
  const face = new THREE.PlaneGeometry(0.44, 0.44);
  const tongue = () => new THREE.PlaneGeometry(0.46, 0.2).rotateY(Math.PI / 2).translate(0, 0, -0.19);
  const g = mergeGeometries([face, tongue(), tongue().rotateZ(Math.PI / 2)]);
  g.setAttribute("aSide", new THREE.Float32BufferAttribute([...Array(4).fill(0), ...Array(8).fill(1)], 1));
  return g;
}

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
    scene.add(new THREE.HemisphereLight(0xcfe8ff, 0x5a4a60, 1.5));
    const key = new THREE.DirectionalLight(0xfff0d8, 2.3);
    key.position.set(-0.6, 1, 0.7);
    scene.add(key);
    this.light = new THREE.PointLight(0xffc070, 0, 3, 1.5);
    scene.add(this.light, this.root);
    this.flash = new THREE.Mesh(
      FLASH(),
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide, uniforms: { uC: { value: new THREE.Color() }, uA: { value: 0 }, uR: { value: 0 }, uMist: surfaces.uMist },
        vertexShader: "attribute float aSide; varying vec2 vU; varying float vSide; void main(){ vU = uv * 2.0 - 1.0; vSide = aSide; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader: `varying vec2 vU; varying float vSide; uniform vec3 uC; uniform float uA, uR; uniform sampler2D uMist;
          void main(){
            float heat;
            if (vSide > 0.5) {
              // Seen from the side: a tongue that leaves the barrel and frays at the end.
              float x = vU.x * 0.5 + 0.5; float n = texture2D(uMist, vec2(x * 0.5 - uR, vU.y * 0.3 + uR)).z;
              float w = mix(0.2, 0.62, smoothstep(0.0, 0.35, x)) * (1.0 - x * x);
              heat = 1.0 - abs(vU.y) / max(w, 0.02) + (n - 0.6) * 1.1 * x - (1.0 - uA) * 0.6;
            } else {
              // Seen from behind: uneven petals around a hard heart.
              float r = length(vU), a = atan(vU.y, vU.x) + uR; float n = texture2D(uMist, vec2(a * 0.32, uR)).x;
              float k = a * 1.114, id = floor(k), own = fract(sin(id * 57.3 + floor(uR * 9.0) * 3.7) * 911.7);
              float star = pow(1.0 - abs(fract(k) - 0.5) * 2.0, 2.6) * (0.35 + 0.95 * own) + (n - 0.6) * 0.25;
              heat = 1.0 - r / (0.24 + 0.85 * star) - (1.0 - uA) * 0.5;
            }
            float body = smoothstep(0.0, 0.14, heat), hot = smoothstep(0.3, 0.7, heat);
            gl_FragColor = vec4((uC * body * 1.5 + hot * vec3(1.2, 1.1, 0.95)) * smoothstep(0.0, 0.3, uA), 1.0); }`,
      }),
    );
    this.flash.renderOrder = 10;
    // The casting hand: a glowing mote that rises on the left.
    this.palm = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.045, 5),
      new THREE.ShaderMaterial({
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
        uniforms: { uC: { value: new THREE.Color() }, uA: { value: 0 }, uTime: shared.uTime, uMist: surfaces.uMist },
        vertexShader: "varying vec3 vP, vN, vV; void main(){ vP = position * 22.0; vN = normalMatrix * normal; vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }",
        fragmentShader: `varying vec3 vP, vN, vV; uniform vec3 uC; uniform float uA, uTime; uniform sampler2D uMist;
          void main(){ float f = max(dot(normalize(vN), normalize(vV)), 0.0); float n = texture2D(uMist, vP.xy * 0.25 + uTime * 0.6).z * texture2D(uMist, vP.yz * 0.3 - uTime * 0.4).z;
            float core = smoothstep(0.75, 0.95, f); float veil = smoothstep(0.3, 0.6, n) * smoothstep(0.0, 0.6, f);
            gl_FragColor = vec4((uC * (0.25 * f + veil * 1.5) + core * (uC + 0.7)) * uA * 1.4, 1.0); }`,
      }),
    );
    this.root.add(this.flash, this.palm);
  }

  /** Makes a weapon before it is needed: the first swap must not wait for it. */
  ready(id: WeaponId) {
    if (!this.guns.has(id)) {
      const { finish, gear } = this.look(id);
      const m = weaponMesh(id, true, finish, gear);
      // A blade turns around the hand, not around its middle.
      if (WEAPONS[id].kind === "melee") {
        const back = WEAPONS[id].length * 0.36;
        m.geometry.translate(0, 0, -back);
        for (const c of m.children) c.position.z -= back;
      }
      m.visible = id === this.cur;
      this.guns.set(id, m);
      this.root.add(m);
    }
  }

  setWeapon(id: WeaponId) {
    this.ready(id);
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
    const pm = (this.palm.material as THREE.ShaderMaterial).uniforms;
    pm.uA.value = c;
    pm.uC.value.copy(this.castColor);
    this.palm.position.set(lerp(-0.34, -0.16, c), lerp(-0.4, -0.12, c), -0.5 - c * 0.12);
    this.palm.scale.setScalar(0.6 + c * 1.5);
  }

  dispose() {
    this.scene.clear();
    for (const g of this.guns.values()) disposeGun(g);
  }
}
