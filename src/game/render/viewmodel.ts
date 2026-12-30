import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Spring } from "../core/spring";
import { clamp, clamp01, damp, lerp, smoothstep } from "../core/util";
import type { ClassId } from "../data/classes";
import type { Gesture } from "../data/moves";
import type { GunGear, SkinId } from "../data/gear";
import { WEAPONS, type WeaponId } from "../data/weapons";
import { weaponMesh } from "./actors";
import { GRIPS, makeArms, type Arms, type Grip } from "./arms";
import { aimUniforms, disposeGun, ironEye, type Eye } from "./dress";
import { BEATS, blowAt, FENCES, HOLDS, mirrored, type Blow, type Fence, type Key } from "./holds";
import { shared } from "./materials";
import { surfaces } from "./surface";
import { leave, wait } from "./wings";

/** A weapon ready for the hands. */
interface Held {
  /** Turns around the right hand. */
  hold: THREE.Group;
  gun: THREE.Mesh;
  /** The second of a pair, in the left hand. */
  twin: THREE.Group | null;
  eye: Eye;
  /** The middle of the muzzle and the place under the barrel where the magazine goes in, from the right hand. */
  muzzle: THREE.Vector3;
  mag: THREE.Vector3;
  left: THREE.Vector3;
}

export interface HandState {
  speed: number;
  grounded: boolean;
  sliding: boolean;
  dx: number;
  dy: number;
  reload: number;
  vy: number;
  charge: number;
  visible: boolean;
  guard?: number;
  /** The stoker's boiler door: what it can still take and how hot it is, 0 to 1. */
  door?: { left: number; heat: number } | null;
  /** The aim button is held. */
  aim?: boolean;
  /** Where the shots go on the screen, from -1 to 1. */
  at?: { x: number; y: number };
  aspect?: number;
}

const REST: Key = [0.2, -0.17, -0.44, 0.4, 0.8, -0.3];
/** Distance from the eye to a sight. */
const EYE = { window: 0.27, scope: 0.2, iron: 0.36 } as const;

const lerpKey = (a: Key, b: Key, k: number) => a.map((v, i) => v + (b[i] - v) * k) as unknown as Key;

/** The left hand lies under the barrel with the fingers pointing forward and to the right. */
const UNDER = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0.1, 0.995, 0).normalize(), new THREE.Vector3(-0.776, 0.078, -0.626).normalize(), new THREE.Vector3(-0.622, 0.063, 0.78).normalize()));
/** Over a handle, palm down. */
const OVER = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0)));

const TRAIL = 64;
const TRAIL_LIFE = 0.3;
/** The strokes a blade leaves in the air, in the space of the eye: torn lines that hang for a moment after the blade is gone. */
class Trail {
  readonly mesh: THREE.Mesh;
  private readonly at = new Float32Array(TRAIL * 6);
  private readonly age = new Float32Array(TRAIL * 2).fill(9);
  /** How far the tip had come, so that the tears stay where they are while the stroke grows. */
  private readonly run = new Float32Array(TRAIL * 2);
  private n = 0;
  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.at, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aAge", new THREE.BufferAttribute(this.age, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aRun", new THREE.BufferAttribute(this.run, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aEdge", new THREE.BufferAttribute(Float32Array.from({ length: TRAIL * 2 }, (_, i) => i % 2), 1));
    g.setIndex(Array.from({ length: TRAIL - 1 }, (_, i) => [i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3]).flat());
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uC: { value: new THREE.Color() }, uK: { value: 1 }, uSeed: { value: 0 }, uMist: surfaces.uMist },
      vertexShader: "attribute float aAge, aEdge, aRun; varying float vA, vE, vR; void main(){ vA = aAge; vE = aEdge; vR = aRun; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `varying float vA, vE, vR; uniform vec3 uC; uniform float uK, uSeed; uniform sampler2D uMist;
        // One stroke of a dry brush: it thins and tears as it grows old.
        float stroke(float at, float w, float row, float old) {
          float n = texture2D(uMist, vec2(vR * 0.55 + uSeed, row + uSeed)).z;
          float body = smoothstep(0.3, 0.5, n + 0.42 - old * 1.05);
          return smoothstep(w * body, w * body * 0.55, abs(vE - at)) * step(0.02, body);
        }
        void main(){
          float a = clamp(vA, 0.0, 1.0);
          // A crescent: thin at the blade, full behind it, thin again where it dies.
          float full = smoothstep(-0.12, 0.3, a) * (1.0 - 0.6 * a);
          float s = stroke(0.86, 0.15 * full, 0.13, a) + stroke(0.6, 0.055 * full, 0.47, a * 1.2 + 0.24) * 0.8 + stroke(0.42, 0.03 * full, 0.81, a * 1.3 + 0.34) * 0.65;
          float veil = smoothstep(0.1, 0.9, vE) * smoothstep(1.0, 0.96, vE) * (1.0 - a) * (1.0 - a) * 0.16;
          // White where the blade has just been, its own colour behind, an ember at the end.
          vec3 c = mix(uC + 0.55, uC, smoothstep(0.0, 0.45, a)) * mix(1.25, 0.5, a);
          gl_FragColor = vec4((c * s + uC * veil) * smoothstep(1.0, 0.8, a) * uK, 1.0); }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }
  /** Adds the blade as it is now: its root and its tip. */
  add(root: THREE.Vector3, tip: THREE.Vector3) {
    this.at.copyWithin(6, 0, (TRAIL - 1) * 6);
    this.age.copyWithin(2, 0, (TRAIL - 1) * 2);
    const far = this.n ? this.run[0] + Math.hypot(tip.x - this.at[9], tip.y - this.at[10], tip.z - this.at[11]) : 0;
    this.run.copyWithin(2, 0, (TRAIL - 1) * 2);
    this.run[0] = this.run[1] = far;
    this.at.set([root.x, root.y, root.z, tip.x, tip.y, tip.z]);
    this.age[0] = this.age[1] = 0;
    this.n = Math.min(TRAIL, this.n + 1);
  }
  start(color: number, power: number) {
    this.age.fill(9);
    this.n = 0;
    const u = (this.mesh.material as THREE.ShaderMaterial).uniforms;
    u.uC.value.set(color);
    u.uK.value = power;
    u.uSeed.value = Math.random();
  }
  update(dt: number) {
    let live = 0;
    // The hands turn a corner in the middle of a blow; the stroke rounds it off, as a brush would.
    for (let i = 1; i < this.n - 1; i++) for (let k = 0; k < 6; k++) this.at[i * 6 + k] = this.at[i * 6 + k] * 0.4 + (this.at[i * 6 + k - 6] + this.at[i * 6 + k + 6]) * 0.3;
    for (let i = 0; i < this.n * 2; i++) if ((this.age[i] += dt / TRAIL_LIFE) < 1) live++;
    // What was never written lies on the last real place, so that no stray corner is drawn.
    for (let i = Math.max(this.n, 1); i < TRAIL; i++) for (let k = 0; k < 6; k++) this.at[i * 6 + k] = this.at[(Math.max(this.n, 1) - 1) * 6 + k];
    this.run.fill(this.run[(Math.max(this.n, 1) - 1) * 2], Math.max(this.n, 1) * 2);
    this.mesh.visible = live > 2;
    if (!this.mesh.visible) return;
    for (const k of ["position", "aAge", "aRun"]) this.mesh.geometry.getAttribute(k).needsUpdate = true;
  }
  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** Scratch space of one frame. */
const P = new THREE.Vector3();
const P2 = new THREE.Vector3();
const Q = new THREE.Quaternion();
const Q2 = new THREE.Quaternion();
const E = new THREE.Euler(0, 0, 0, "YXZ");
const SR = new THREE.Vector3();
const SL = new THREE.Vector3();
const X = new THREE.Vector3(1, 0, 0);

/** Broken arcs that turn around a growing heart and close in on it; a full charge sends rings out. */
function COIL() {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.44), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    uniforms: { uC: { value: new THREE.Color() }, uK: { value: 0 }, uFull: { value: 0 }, uTime: shared.uTime },
    vertexShader: "varying vec2 vU; void main(){ vU = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `varying vec2 vU; uniform vec3 uC; uniform float uK, uFull, uTime;
      float arc(float r, float a, float at, float turn, float len) {
        float t = fract((a + turn) / 6.2832) / len;
        float w = 0.035 * smoothstep(0.0, 0.7, t) * smoothstep(1.0, 0.85, t);
        return smoothstep(0.012, 0.0, abs(r - at) - w) * step(t, 1.0) * step(0.002, w);
      }
      void main(){
        float r = length(vU), a = atan(vU.y, vU.x);
        float near = mix(0.8, 0.34, uK);
        float v = arc(r, a, near, -uTime * 9.0, 0.3) + arc(r, a, near * 1.17, -uTime * 6.5 - 2.4, 0.17) + arc(r, a, near * 0.8, uTime * 11.0 + 1.0, 0.2);
        float heart = smoothstep(0.02, 0.0, r - 0.13 * uK);
        float halo = pow(max(0.0, 1.0 - r / (0.2 + 0.4 * uK)), 2.0) * uK;
        float p = fract(uFull * 1.5);
        float ring = uFull > 0.0 ? smoothstep(0.03, 0.0, abs(r - 0.2 - 0.75 * p)) * (1.0 - p) : 0.0;
        gl_FragColor = vec4(uC * (v * 1.3 + halo * 0.9 + ring * 0.8) * smoothstep(0.0, 0.2, uK) + (uC + 0.6) * heart * 1.1 + 0.35 * v * uK, 1.0); }`,
  }));
  m.renderOrder = 9;
  m.visible = false;
  return m;
}

/** The star of a shot seen from behind, and two crossed tongues that run forward from the muzzle. */
function FLASH() {
  const face = new THREE.PlaneGeometry(0.44, 0.44);
  const tongue = () => new THREE.PlaneGeometry(0.46, 0.2).rotateY(Math.PI / 2).translate(0, 0, -0.19);
  const g = mergeGeometries([face, tongue(), tongue().rotateZ(Math.PI / 2)]);
  g.setAttribute("aSide", new THREE.Float32BufferAttribute([...Array(4).fill(0), ...Array(8).fill(1)], 1));
  return g;
}

/** The gun in the player's hands: sway, bob, recoil springs, aiming, reload and swap motion, blows and the arms that do it all. */
export class ViewModel {
  readonly root = new THREE.Group();
  private readonly guns = new Map<WeaponId, Held>();
  private readonly flash: THREE.Mesh;
  private readonly light: THREE.PointLight;
  private readonly palm: THREE.Mesh;
  /** Light that gathers at the end of a weapon while it is being charged. */
  private readonly coil: THREE.Mesh;
  /** How hot the weapon is: blows, shots and a gathered charge heat it. */
  private heat = 0;
  private readonly tint = new THREE.Color();
  private readonly shell: THREE.Mesh;
  private readonly trail: Trail;
  private arms: Arms | null = null;
  private armsKey = "";
  private cur: WeaponId = "revolver";
  /** What the shot does to the weapon: back into the shoulder, nose up, nose aside, roll, and a sideways shove. */
  private readonly back = new Spring(260, 24);
  private readonly rise = new Spring(210, 19);
  private readonly aside = new Spring(190, 17);
  private readonly roll = new Spring(170, 15);
  /** Pain, landings and stopped blades push the hands down. */
  private readonly sink = new Spring(150, 17);
  private swayX = 0;
  private swayY = 0;
  private swapT = 1;
  private bob = 0;
  private breath = 0;
  private flashT = 0;
  private castT = 1;
  private readonly castColor = new THREE.Color();
  private throwT = 1;
  private lift = 0;
  /** 0 at the hip, 1 at the eye. */
  private sight = 0;
  private grounded = true;
  /** The blow under way. */
  private blow: { r: Blow | null; l: Blow | null; fromR: Key; fromL: Key; t: number; dur: number; big: boolean } | null = null;
  private stop = 0;
  private poseR: Key = REST;
  private poseL: Key = REST;
  private drawn = 0;
  private guard = 0;
  private doorK = 0;
  private door: { root: THREE.Group; grate: THREE.MeshBasicMaterial } | null = null;

  /** `look` tells how a weapon left the bench, `who` whose arms these are. */
  private warm = 3;
  /** Whose hands these are when it is not the hero of the profile. */
  hero: ClassId | null = null;

  constructor(private readonly scene: THREE.Scene, private readonly look: (id: WeaponId) => { finish?: SkinId; gear?: GunGear }, private readonly who: (cls: ClassId | null) => { cls: ClassId; skin?: SkinId } = (cls) => ({ cls: cls ?? "gunner" })) {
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
    // A fresh magazine on its way to the gun.
    this.shell = new THREE.Mesh(new THREE.CapsuleGeometry(0.017, 0.04, 6, 14), new THREE.MeshStandardMaterial({ color: 0xc08a48, metalness: 0.9, roughness: 0.3, emissive: 0xffa040, emissiveIntensity: 0.25 }));
    this.shell.visible = false;
    this.trail = new Trail();
    this.coil = COIL();
    this.root.add(this.flash, this.palm, this.shell, this.trail.mesh, this.coil);
  }


  /** The arms of the hero who plays now. */
  private dressArms() {
    const { cls, skin } = this.who(this.hero);
    const key = `${cls}/${skin ?? ""}`;
    if (key === this.armsKey) return;
    this.armsKey = key;
    if (this.arms) {
      this.root.remove(this.arms.right.mesh, this.arms.left.mesh);
      this.arms.dispose();
    }
    if (cls === "stoker") this.door ??= boilerDoor(this.root);
    this.arms = makeArms(cls, skin);
    this.root.add(this.arms.right.mesh, this.arms.left.mesh);
  }

  private make(id: WeaponId): Held {
    const { finish, gear } = this.look(id);
    const h = HOLDS[id];
    const gun = weaponMesh(id, true, finish, gear);
    const hold = new THREE.Group();
    const from = (z: number, y: number, x = 0) => new THREE.Vector3(x, y - h.grip[1], z - h.grip[0]).multiplyScalar(h.scale);
    gun.scale.setScalar(h.scale);
    gun.position.copy(from(0, 0));
    hold.add(gun);
    gun.geometry.computeBoundingBox();
    const box = gun.geometry.boundingBox as THREE.Box3;
    // The bore: the middle of whatever stands closest to the muzzle.
    const pos = gun.geometry.getAttribute("position");
    let y = 0;
    let n = 0;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getZ(i) > box.min.z + WEAPONS[id].length * 0.06) continue;
      y += pos.getY(i);
      n++;
    }
    let twin: THREE.Group | null = null;
    if (FENCES[id]?.pair) {
      twin = new THREE.Group();
      const second = new THREE.Mesh(gun.geometry, gun.material);
      second.scale.copy(gun.scale);
      second.position.copy(gun.position);
      twin.add(second);
      this.root.add(twin);
    }
    this.root.add(hold);
    const eye = (gun.userData.eye as Eye | undefined) ?? (h.scope ? { z: h.scope[0], y: h.scope[1], kind: "scope" as const } : ironEye(gun, id));
    return { hold, gun, twin, eye, muzzle: from(box.min.z, y / Math.max(1, n)), mag: from(-WEAPONS[id].length * 0.12, box.min.y * 0.7), left: h.left ? from(h.left.at[0], h.left.at[1]) : new THREE.Vector3() };
  }

  /** Builds weapons ahead of time, so that the first change of hands costs nothing. */
  ready(ids: readonly WeaponId[]) {
    this.dressArms();
    for (const id of ids) if (!this.guns.has(id)) this.guns.set(id, this.make(id));
    this.show();
  }
  private show() {
    for (const [k, h] of this.guns) {
      h.hold.visible = k === this.cur;
      if (h.twin) h.twin.visible = k === this.cur;
    }
  }

  setWeapon(id: WeaponId) {
    const fresh = !this.guns.has(id);
    if (fresh) this.guns.set(id, this.make(id));
    if (id === this.cur && !fresh) return;
    if (id !== this.cur) {
      this.swapT = 0;
      this.heat = 0;
      this.blow = null;
      this.sight = 0;
      this.poseR = FENCES[id]?.rest ?? REST;
      this.poseL = mirrored(this.poseR);
    }
    this.cur = id;
    this.dressArms();
    this.show();
  }

  /** The bench changed something: the weapons are put together anew. */
  refit() {
    const ids = [...this.guns.keys()];
    this.clearGuns();
    this.armsKey = "";
    this.ready(ids.includes(this.cur) ? ids : [this.cur, ...ids]);
  }
  private clearGuns() {
    for (const h of this.guns.values()) {
      this.root.remove(h.hold);
      if (h.twin) this.root.remove(h.twin);
      disposeGun(h.gun);
    }
    this.guns.clear();
  }

  /** How far the weapon is raised to the eye, and what the eye looks through. */
  get aiming() {
    const eye = this.guns.get(this.cur)?.eye.kind ?? "iron";
    return { k: this.sight, eye: WEAPONS[this.cur].kind === "melee" ? ("iron" as const) : eye };
  }

  shot(kick: number, color: number) {
    const w = HOLDS[this.cur].weight;
    // Through a sight the shoulder takes the push: the weapon goes back more than it jumps.
    const free = lerp(1, 0.42, this.sight);
    const k = kick ** 0.75;
    this.back.v += (4.2 * k * lerp(1, 0.7, this.sight)) / w ** 0.4;
    this.rise.v += (7.2 * k * free) / w ** 0.6;
    this.aside.v += ((Math.random() - 0.42) * 3.4 * k * free) / w ** 0.5;
    this.roll.v += (Math.random() - 0.5) * 5 * k * free;
    this.back.k = 300 / w;
    this.rise.k = 230 / w;
    this.flashT = 1;
    this.heat = Math.min(0.9, this.heat + 0.2 * kick);
    const u = (this.flash.material as THREE.ShaderMaterial).uniforms;
    u.uC.value.set(color);
    u.uR.value = Math.random() * 6;
    this.light.color.set(color);
  }

  /** Blow `step` of a series (0, 1, 2), the strong one after a held button, or one outside the series. */
  swing(step: number, heavy: boolean | Exclude<Gesture, "chain">, dur: number) {
    const f = FENCES[this.cur];
    if (!f) return;
    const i = ((step % 3) + 3) % 3;
    const b = typeof heavy === "string" ? f[heavy] : heavy ? f.heavy : f.chain[i];
    const who = heavy ? "both" : (f.pair?.[i] ?? "r");
    const big = !!heavy || i === 2;
    this.blow = { r: who !== "l" ? b : null, l: f.pair && who !== "r" ? (b.map(mirrored) as unknown as Blow) : null, fromR: this.poseR, fromL: this.poseL, t: 0, dur: Math.max(0.12, dur), big };
    this.trail.start(WEAPONS[this.cur].color, big ? 1.25 : 0.85);
    this.drawn = 0;
  }
  /** The blade met something: it stops for a blink. `hard` is stone and iron, which throw it back. */
  struck(power: number, hard = false) {
    this.stop = Math.max(this.stop, 0.035 + 0.045 * power);
    this.heat = Math.max(this.heat, (hard ? 0.35 : 0.6) + 0.4 * power);
    this.sink.v -= 0.5 * power;
    this.roll.v += (Math.random() - 0.5) * 6 * power;
    if (!hard) return;
    this.back.v += 3.2 * power;
    this.rise.v += 5 * power;
  }
  /** Pain runs through the hands. */
  flinch(power: number) {
    this.sink.v -= 1.1 * power;
    this.rise.v += 2.4 * power;
    this.roll.v += (Math.random() < 0.5 ? -1 : 1) * 4 * power;
  }
  cast(color: number) {
    this.castT = 0;
    this.castColor.set(color);
  }
  /** The left hand throws the harpoon or a flare. */
  toss() {
    this.throwT = 0;
  }

  /** Muzzle position in view space, for tracers. */
  muzzleLocal(out: THREE.Vector3) {
    const h = this.guns.get(this.cur);
    if (!h) return out.set(0.2, -0.15, -0.9);
    return out.copy(h.muzzle).applyQuaternion(h.hold.quaternion).add(h.hold.position);
  }

  update(dt: number, o: HandState) {
    this.root.visible = o.visible;
    const h = this.guns.get(this.cur);
    const w = HOLDS[this.cur];
    const blade = WEAPONS[this.cur].kind === "melee";
    this.swayX = damp(this.swayX, clamp(-o.dx * 0.0011, -0.05, 0.05), 10, dt);
    this.swayY = damp(this.swayY, clamp(o.dy * 0.0011, -0.05, 0.05), 10, dt);
    this.lift = damp(this.lift, clamp(-o.vy * 0.004, -0.05, 0.07), 9, dt);
    if (o.grounded && !this.grounded) this.sink.v -= 0.55;
    this.grounded = o.grounded;
    this.swapT = Math.min(1, this.swapT + dt / 0.3);
    this.castT = Math.min(1, this.castT + dt / 0.5);
    this.throwT = Math.min(1, this.throwT + dt / 0.42);
    this.breath += dt;
    if (o.grounded && !o.sliding) this.bob += o.speed * dt * 1.08;
    const busy = o.reload > 0 || this.swapT < 0.8 || blade;
    this.sight = clamp01(damp(this.sight, o.aim && !busy ? 1.02 : -0.02, w.weight > 1.2 ? 13 : 17, dt));
    const hip = 1 - this.sight;
    const still = lerp(0.12, 1, hip);
    const amp = (o.grounded && !o.sliding ? Math.min(o.speed / 9, 1.2) : 0.15) * still;
    const sway = { x: this.swayX * lerp(0.35, 1, hip), y: this.swayY * lerp(0.35, 1, hip) };
    const bx = Math.sin(this.bob) * 0.013 * amp;
    const by = -Math.abs(Math.cos(this.bob)) * 0.012 * amp + Math.sin(this.breath * 1.7) * 0.0022 * still;
    const sw = 1 - (1 - this.swapT) ** 3;
    const back = this.back.update(dt);
    const rise = this.rise.update(dt);
    const aside = this.aside.update(dt);
    const roll = this.roll.update(dt);
    const sink = this.sink.update(dt);
    const shake = o.charge > 0 ? (Math.random() - 0.5) * 0.005 * o.charge * still : 0;
    this.guard = o.guard ?? 0;
    this.root.position.set(0, 0, 0);
    if (h && this.arms) {
      if (blade) this.fence(dt, h, o);
      else {
        const re = reloading(o.reload);
        h.hold.position.set(w.rest[0], w.rest[1], w.rest[2]);
        E.set(re.tilt * 0.42, 0.03 + re.tilt * 0.3, re.tilt * 0.55);
        if (this.sight > 0) {
          // The eye, the sight and the target on one line.
          P.set(0, h.eye.y - w.grip[1], h.eye.z - w.grip[0]).multiplyScalar(w.scale);
          const k = smoothstep(0, 1, this.sight);
          h.hold.position.lerp(P2.set(-P.x, -P.y, -EYE[h.eye.kind] - P.z), k);
          E.y *= 1 - k;
        }
        h.hold.position.y -= re.tilt * 0.03;
        h.hold.position.z += re.bump * 0.02;
        E.x += re.bump * 0.05;
        h.hold.rotation.copy(E);
      }
      const { position: p } = h.hold;
      p.x += bx + sway.x + shake + aside * 0.012;
      p.y += by + sway.y + this.lift * still - (1 - sw) * 0.36 + shake + sink * 0.5;
      p.z += back * 0.42 + o.charge * (blade ? 0 : 0.03);
      Q.setFromEuler(E.set(rise * 0.62 - (1 - sw) * 0.95 + sway.y * 1.4 * still, sway.x * 2 * still + aside * 0.32, roll * 0.3 + (o.sliding ? 0.3 * hip : 0) + sway.x * 1.6 * still));
      h.hold.quaternion.premultiply(Q);
      if (h.twin) {
        h.twin.position.x += bx + sway.x + shake;
        h.twin.position.y += by + sway.y + this.lift - (1 - sw) * 0.36 + sink * 0.5;
        h.twin.position.z += back * 0.42;
        h.twin.quaternion.premultiply(Q);
      }
      this.shut(dt, o, h);
      h.hold.updateMatrix();
      this.pose(dt, h, o, blade);
      this.muzzleLocal(this.flash.position);
      this.flash.quaternion.copy(h.hold.quaternion);
      if (blade) this.streak();
      this.glow(dt, h, o, blade);
      // A telescope fills the view: the weapon itself would only be in the way.
      if (h.eye.kind === "scope" && this.sight > 0.86) this.root.position.y = -9;
    }
    this.trail.update(dt);
    // Everything that lights up only now and then is drawn unseen at first, so that no blow or spell waits for its shader.
    if (this.warm > 0 && this.root.visible) {
      this.warm--;
      for (const m of [this.trail.mesh, this.palm, this.shell, this.coil]) {
        if (m.visible) continue;
        m.visible = true;
        m.scale.setScalar(m === this.trail.mesh ? 1 : 1e-4);
      }
    }
    this.flashT = Math.max(0, this.flashT - dt * 17);
    (this.flash.material as THREE.ShaderMaterial).uniforms.uA.value = this.flashT;
    this.flash.scale.setScalar((0.7 + this.flashT * 0.6) * lerp(1, 0.55, this.sight));
    this.light.position.copy(this.flash.position);
    this.light.intensity = this.flashT * 5 + (1 - this.castT) * 2;
    if (o.at) aimUniforms.uAim.value.set(o.at.x, o.at.y);
    aimUniforms.uAspect.value = o.aspect ?? 16 / 9;
    aimUniforms.uLive.value = 1;
  }

  /** Blades: a blow, a raised guard, a blow being gathered, or rest. */
  private fence(dt: number, h: Held, o: HandState) {
    const f = FENCES[this.cur] as Fence;
    this.drawn = damp(this.drawn, this.blow && this.blow.t < BEATS.end ? 0 : Math.min(1, o.charge * 2.2), 15, dt);
    let calm = lerpKey(f.rest, f.guard, this.guard);
    if (this.drawn > 0.001) calm = lerpKey(calm, f.heavy[0], smoothstep(0, 1, this.drawn));
    const calmL = f.pair ? mirrored(calm) : calm;
    const b = this.blow;
    if (this.stop > 0) this.stop -= dt;
    else if (b) {
      const was = b.t;
      b.t += dt / b.dur;
      // The trail follows the true curve, however few frames the blow takes.
      if (was < BEATS.end + 0.05 && b.t > BEATS.wind * 0.6) this.steps = { from: Math.max(was, BEATS.wind * 0.6), to: Math.min(b.t, BEATS.end + 0.05) };
    }
    const follow = (blow: Blow | null, from: Key, now: Key, rest: Key): Key => {
      if (b && blow && b.t < HOLD_BLOW && this.guard < 0.3) return blowAt(from, blow, b.t);
      const k = 1 - Math.exp(-(this.guard > 0.05 || this.drawn > 0.05 ? 24 : 9) * dt);
      return lerpKey(now, rest, k);
    };
    this.poseR = follow(b?.r ?? null, b?.fromR ?? REST, this.poseR, calm);
    if (f.pair) this.poseL = follow(b?.l ?? null, b?.fromL ?? REST, this.poseL, calmL);
    if (b && b.t > HOLD_BLOW + 1.5) this.blow = null;
    place(h.hold, this.poseR);
    if (h.twin) place(h.twin, this.poseL);
  }
  /** The boiler door rises before the hero on his left arm, the weapon makes way for it. */
  private shut(dt: number, o: HandState, h: Held) {
    this.doorK = damp(this.doorK, o.door ? 1 : 0, o.door ? 26 : 14, dt);
    if (!this.door) return;
    const { root, grate } = this.door;
    root.visible = this.doorK > 0.02;
    if (!root.visible) return;
    const k = this.doorK;
    const push = this.back.x;
    root.position.set(-0.12 + this.swayX * 0.6, -0.72 + 0.54 * k + this.swayY * 0.6 + this.sink.x * 0.3, -0.62 + push * 0.5);
    root.rotation.set(-0.06 + push * 0.4, 0.16, 0.05 + this.roll.x * 0.12);
    const heat = o.door?.heat ?? 0;
    const flicker = 0.85 + 0.15 * Math.sin(this.breath * 23);
    // A door about to give way glows red instead of gold.
    grate.color.setRGB(0.5 + 2.6 * heat * flicker, 0.16 + 1.2 * heat * flicker * (0.35 + 0.65 * (o.door?.left ?? 1)), 0.05 + 0.35 * heat);
    h.hold.position.x += 0.1 * k;
    h.hold.position.y -= 0.09 * k;
    h.hold.position.z += 0.05 * k;
  }
  private steps: { from: number; to: number } | null = null;

  /** Heat in the metal and the charge at the end of it. */
  private glow(dt: number, h: Held, o: HandState, blade: boolean) {
    this.heat = Math.max(0, this.heat * Math.exp(-(blade ? 5 : 2.6) * dt) - 0.02 * dt);
    this.tint.set(WEAPONS[this.cur].color);
    const hot = Math.max(this.heat, o.charge * 0.85);
    (h.gun.userData.hot as { value: THREE.Vector4 } | undefined)?.value.set(this.tint.r, this.tint.g, this.tint.b, hot < 0.01 ? 0 : hot);
    this.coil.visible = o.charge > 0.02;
    if (!this.coil.visible) return;
    this.muzzleLocal(this.coil.position);
    this.coil.scale.setScalar((blade ? 0.8 : 1) * lerp(1, 0.6, this.sight));
    const u = (this.coil.material as THREE.ShaderMaterial).uniforms;
    u.uC.value.copy(this.tint);
    u.uK.value = o.charge;
    u.uFull.value = o.charge > 0.98 ? u.uFull.value + dt : 0;
  }

  private streak() {
    const s = this.steps;
    const b = this.blow;
    this.steps = null;
    if (!s || !b || s.to <= s.from) return;
    const { length } = WEAPONS[this.cur];
    const w = HOLDS[this.cur];
    const blow = b.r ?? b.l;
    const from = b.r ? b.fromR : b.fromL;
    if (!blow) return;
    const tip = (-length * 0.5 - w.grip[0]) * w.scale;
    const root = tip * (this.cur === "hammer" || this.cur === "scythe" ? 0.62 : 0.3);
    const n = Math.min(28, Math.ceil((s.to - s.from) / 0.016));
    for (let i = 1; i <= n; i++) {
      const [x, y, z, yaw, pitch, roll] = blowAt(from, blow, lerp(s.from, s.to, i / n));
      Q2.setFromEuler(E.set(pitch, yaw, roll));
      this.trail.add(P.set(0, 0, root).applyQuaternion(Q2).add(P2.set(x, y, z)), SR.set(0, 0, tip).applyQuaternion(Q2).add(P2));
    }
  }

  /** Puts both hands where the weapon and the moment want them. */
  private pose(dt: number, h: Held, o: HandState, blade: boolean) {
    const { right, left } = this.arms as Arms;
    const w = HOLDS[this.cur];
    const { hold } = h;
    const quick = 1 - Math.exp(-22 * dt);
    SR.set(0.23, -0.36, 0.1);
    SL.set(-0.23, -0.36, 0.1);
    Q.copy(hold.quaternion).multiply(Q2.setFromAxisAngle(X, -w.lean));
    right.reach(hold.position, Q, SR, false);
    right.close(blade ? GRIPS.fist : GRIPS.trigger, quick);

    // The left hand: at its place on the weapon, or away on business of its own.
    let grip: Grip = GRIPS.loose;
    let flat = false;
    if (h.twin) {
      P.copy(h.twin.position);
      Q.copy(h.twin.quaternion).multiply(Q2.setFromAxisAngle(X, -w.lean));
      grip = GRIPS.fist;
    } else if (w.left) {
      P.copy(h.left).applyQuaternion(hold.quaternion).add(hold.position);
      Q.copy(hold.quaternion);
      if (w.left.way === "under") {
        Q.multiply(UNDER);
        grip = GRIPS.under;
        flat = true;
      } else if (w.left.way === "over") {
        Q.multiply(OVER);
        grip = GRIPS.fist;
      } else {
        Q.multiply(Q2.setFromAxisAngle(X, -(w.left.lean ?? w.lean)));
        grip = w.left.way === "cup" ? GRIPS.cup : GRIPS.fist;
        if (w.left.way === "cup") P.add(P2.set(-0.012, -0.012, -0.022).applyQuaternion(hold.quaternion));
      }
    } else {
      // A free hand keeps the balance: low and open, higher when the blade is raised to block.
      const g = this.guard;
      const s = this.blow ? Math.sin(clamp01(this.blow.t) * Math.PI) : 0;
      P.set(-0.2 - 0.03 * s + 0.1 * g, -0.22 - 0.03 * s + 0.1 * g + Math.sin(this.breath * 1.7) * 0.003 + this.lift, -0.4 + 0.07 * s - 0.05 * g);
      P.y += Math.sin(this.bob) * 0.008 - (1 - Math.min(1, this.swapT * 1.4)) * 0.3;
      Q.setFromEuler(E.set(0.35 + 0.3 * g, -0.35 - 0.5 * g, 0.3));
    }
    this.shell.visible = false;
    if (o.reload > 0 && !blade) {
      const r = o.reload;
      // To the magazine, down with it, back with a fresh one, and home.
      const out = P2.copy(h.mag).applyQuaternion(hold.quaternion).add(hold.position);
      const go = smoothstep(0.04, 0.2, r) * (1 - smoothstep(0.86, 0.99, r));
      const down = smoothstep(0.24, 0.42, r) * (1 - smoothstep(0.55, 0.77, r));
      out.x -= 0.07 * down;
      out.y -= 0.34 * down;
      out.z += 0.12 * down;
      P.lerp(out, go);
      Q2.setFromEuler(E.set(0.5, -0.55, 0.75));
      Q.slerp(Q2, go);
      if (go > 0.5) {
        grip = GRIPS.pinch;
        flat = false;
      }
      this.shell.visible = r > 0.45 && r < 0.82;
    }
    if (this.door && this.doorK > 0.05) {
      P.lerp(P2.copy(this.door.root.position).add(SL.set(-0.06, -0.03, 0.1)), this.doorK);
      SL.set(-0.23, -0.36, 0.1);
      Q.slerp(Q2.setFromEuler(E.set(0.9, -0.2, 0.5)), this.doorK);
      grip = GRIPS.fist;
      flat = false;
    }
    if (this.throwT < 1) {
      const t = this.throwT;
      const k = Math.sin(Math.min(1, t * 1.25) * Math.PI) * 0.999;
      P.lerp(P2.set(-0.17, -0.09 + 0.05 * k, lerp(-0.3, -0.62, smoothstep(0.05, 0.35, t))), Math.max(0, k) ** 0.7);
      Q.slerp(Q2.setFromEuler(E.set(0.25, -0.05, 0.5)), Math.max(0, k));
      if (t < 0.75) grip = GRIPS.open;
      flat = false;
    }
    const c = this.castT < 1 ? Math.sin(this.castT * Math.PI) : 0;
    if (c > 0) {
      P.lerp(P2.set(-0.15, -0.13 + 0.03 * c, -0.48 - 0.08 * c), smoothstep(0, 0.7, c));
      // The palm faces ahead and up, the spell sits before it.
      Q.slerp(Q2.setFromEuler(E.set(1.05, -0.5, 0.95)), smoothstep(0, 0.7, c));
      grip = GRIPS.open;
      flat = false;
    }
    left.reach(P, Q, SL, flat);
    left.close(grip, quick);
    if (this.shell.visible) {
      this.shell.scale.setScalar(1);
      left.palm(this.shell.position);
      this.shell.position.y += 0.025;
      this.shell.rotation.set(0.3, 0, 0.35);
    }
    const pm = (this.palm.material as THREE.ShaderMaterial).uniforms;
    pm.uA.value = c;
    pm.uC.value.copy(this.castColor);
    this.palm.visible = c > 0;
    if (c > 0) {
      left.palm(this.palm.position);
      this.palm.position.add(P2.set(0.01, 0.055, -0.045));
      this.palm.scale.setScalar(0.35 + c * 1.05);
    }
  }

  dispose() {
    this.scene.clear();
    this.clearGuns();
    this.arms?.dispose();
    if (this.door) leave(this.door.root);
    this.door?.root.traverse((m) => {
      if (!(m instanceof THREE.Mesh)) return;
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    });
    this.trail.dispose();
    for (const m of [this.flash, this.palm, this.shell, this.coil]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}

/** The door of a boiler: a round iron plate in a brass rim, rivets, a hinge and a grate with the fire behind it. */
function boilerDoor(parent: THREE.Group) {
  const root = new THREE.Group();
  const iron = new THREE.MeshStandardMaterial({ color: 0x4b4f5c, metalness: 0.85, roughness: 0.42 });
  const brass = new THREE.MeshStandardMaterial({ color: 0xc8954a, metalness: 0.95, roughness: 0.28 });
  const grate = new THREE.MeshBasicMaterial({ color: 0x55200a });
  const add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    root.add(mesh);
  };
  const flat = (g: THREE.BufferGeometry) => g.rotateX(Math.PI / 2);
  add(flat(new THREE.CylinderGeometry(0.225, 0.225, 0.02, 48)), iron);
  add(new THREE.TorusGeometry(0.225, 0.016, 12, 56), brass);
  add(new THREE.TorusGeometry(0.115, 0.009, 10, 40), brass, 0, 0.02, 0.012);
  add(new THREE.CircleGeometry(0.11, 32), grate, 0, 0.02, 0.0115);
  for (let i = -2; i <= 2; i++) add(new THREE.BoxGeometry(0.009, 2 * Math.sqrt(0.11 ** 2 - (i * 0.036) ** 2), 0.012), iron, i * 0.036, 0.02, 0.015);
  const rivets = Array.from({ length: 14 }, (_, i) => new THREE.SphereGeometry(0.009, 10, 8).translate(Math.cos((i / 14) * Math.PI * 2) * 0.185, Math.sin((i / 14) * Math.PI * 2) * 0.185, 0.012));
  add(mergeGeometries(rivets), brass);
  add(new THREE.CapsuleGeometry(0.012, 0.12, 6, 12), brass, 0.232, 0, 0);
  parent.add(root);
  // The first block of a fight must not wait for its shader.
  wait(root);
  return { root, grate };
}

/** How long the blade stays where the blow left it, waiting for the next one: a share of the blow. */
const HOLD_BLOW = 1.15;

function place(g: THREE.Object3D, [x, y, z, yaw, pitch, roll]: Key) {
  g.position.set(x, y, z);
  g.quaternion.setFromEuler(E.set(pitch, yaw, roll));
}

/** The weapon during a reload: how far it is turned toward the free hand, and the knock when the magazine goes in. */
function reloading(r: number) {
  if (r <= 0) return { tilt: 0, bump: 0 };
  const tilt = smoothstep(0, 0.18, r) * (1 - smoothstep(0.84, 1, r));
  const knock = (at: number) => Math.max(0, 1 - Math.abs(r - at) / 0.05);
  return { tilt, bump: knock(0.24) * -0.8 + knock(0.79) * 1.6 };
}
