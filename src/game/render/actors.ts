import * as THREE from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { clamp01, damp, lerp, wrapAngle, type V3 } from "../core/util";
import { CLASSES, type ClassId } from "../data/classes";
import { ENEMIES, ENEMY_IDS, type EnemyId } from "../data/enemies";
import { WEAPONS, type WeaponId } from "../data/weapons";
import { ES, PF, SF, type EnemySnap, type PlayerSnap } from "../sim/protocol";
import { model, staticMesh } from "./assets";
import { shared, stylize } from "./materials";

const SKINNED: readonly EnemyId[] = ["brute", "ringer", "duelist"];
const CAP = 64;

/** An enemy as this client sees it: interpolated between snapshots. */
export interface EnemyView extends EnemySnap {
  flash: number;
  age: number;
  seen: boolean;
  speed: number;
  lean: number;
  stateT: number;
  prevState: number;
  hop: number;
  /** Turns made by a rolling wheel. */
  spin: number;
}

export function weakPoint(e: EnemyView): V3 & { r: number } {
  const d = ENEMIES[e.type];
  const s = e.status & SF.elite ? 1.3 : 1;
  return { x: e.x + Math.sin(e.yaw) * d.weak.z * s, y: e.y + d.weak.y * s, z: e.z + Math.cos(e.yaw) * d.weak.z * s, r: d.weak.r * s };
}

interface Swarm {
  mesh: THREE.InstancedMesh;
  fx: THREE.InstancedBufferAttribute;
  move: THREE.InstancedBufferAttribute;
  n: number;
}
interface Rig {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions: Map<string, THREE.AnimationAction>;
  current: string;
  uFx: { value: THREE.Vector4 };
}

function makeRig(name: string, glow: number, scale: number, shadow: boolean, tint = 0xffffff): Rig {
  const src = model(name);
  const root = new THREE.Group();
  const inner = cloneSkinned(src.scene);
  inner.scale.multiplyScalar(scale);
  root.add(inner);
  const uFx = { value: new THREE.Vector4() };
  inner.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const base = o.material as THREE.MeshStandardMaterial;
    o.material = stylize(new THREE.MeshStandardMaterial({ map: base.map, roughness: 0.7, color: tint }), { glow, rim: 0.7, fx: { uFx } });
    o.castShadow = shadow;
    o.frustumCulled = false;
  });
  const mixer = new THREE.AnimationMixer(inner);
  const actions = new Map(src.clips.map((c) => [c.name, mixer.clipAction(c)]));
  return { root, mixer, actions, current: "", uFx };
}

function play(r: Rig, clip: string, opts: { once?: boolean; speed?: number; fade?: number; restart?: boolean } = {}) {
  const a = r.actions.get(clip);
  if (!a) return;
  a.timeScale = opts.speed ?? 1;
  if (r.current === clip && !opts.restart) return;
  const prev = r.actions.get(r.current);
  a.reset();
  a.setLoop(opts.once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
  a.clampWhenFinished = !!opts.once;
  a.play();
  if (prev && prev !== a) prev.crossFadeTo(a, opts.fade ?? 0.18, false);
  r.current = clip;
}

export class Enemies {
  readonly views = new Map<number, EnemyView>();
  readonly group = new THREE.Group();
  private readonly swarms = new Map<EnemyId, Swarm>();
  private readonly rigs = new Map<number, Rig>();
  private readonly pool = new Map<EnemyId, Rig[]>();
  /** Veils around those a weaver or their own rank protects. */
  private readonly veils: THREE.InstancedMesh;
  private readonly corpses: { rig: Rig; type: EnemyId; t: number }[] = [];
  private readonly M = new THREE.Matrix4();
  private readonly P = new THREE.Vector3();
  private readonly Q = new THREE.Quaternion();
  private readonly S = new THREE.Vector3();
  private readonly E = new THREE.Euler(0, 0, 0, "YXZ");

  constructor(scene: THREE.Scene, private readonly shadow: boolean) {
    this.veils = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 3), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: shared.uTime },
      vertexShader: `varying float vF; varying vec3 vP; void main(){ vP = position; vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        vF = 1.0 - abs(dot(normalize(mat3(modelViewMatrix) * mat3(instanceMatrix) * normal), normalize(mv.xyz))); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vF; varying vec3 vP; uniform float uTime;
        void main(){ float w = smoothstep(0.86, 1.0, sin(vP.y * 11.0 + vP.x * 5.0 + uTime * 1.6)) + smoothstep(0.86, 1.0, sin(vP.x * 9.0 - vP.z * 8.0 - uTime * 1.2));
          float a = pow(vF, 2.6) * 0.9 + w * 0.16; gl_FragColor = vec4(vec3(0.72, 0.52, 1.0) * a, a); }`,
    }), CAP);
    this.veils.frustumCulled = false;
    this.veils.count = 0;
    this.group.add(this.veils);
    for (const id of ENEMY_IDS) {
      if (SKINNED.includes(id)) continue;
      const { geometry, map } = staticMesh(id);
      geometry.computeBoundingBox();
      const size = new THREE.Vector3();
      geometry.boundingBox?.getSize(size);
      const cap = ENEMIES[id].boss ? 1 : CAP;
      const fx = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
      const move = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute("iFx", fx);
      geometry.setAttribute("iMove", move);
      const mat = stylize(new THREE.MeshStandardMaterial({ map, roughness: 0.7, side: THREE.DoubleSide }), {
        instanced: true, glow: ENEMIES[id].boss ? 1.6 : 1.9, rim: 0.9,
        flap: id === "moth" || id === "mothqueen" ? size.x / 2 : undefined, legs: id === "shade" ? size.y * 0.45 : id === "crab" ? size.y * 0.42 : id === "gunner" ? size.y * 0.5 : undefined,
      });
      const mesh = new THREE.InstancedMesh(geometry, mat, cap);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = shadow;
      mesh.count = 0;
      this.swarms.set(id, { mesh, fx, move, n: 0 });
      this.group.add(mesh);
    }
    scene.add(this.group);
  }

  apply(list: EnemySnap[]) {
    for (const v of this.views.values()) v.seen = false;
    for (const s of list) {
      const v = this.views.get(s.id);
      if (!v || v.type !== s.type) {
        this.views.set(s.id, { ...s, flash: 0, age: 0, seen: true, speed: 0, lean: 0, stateT: 0, prevState: s.state, hop: Math.random() * 6, spin: 0 });
        continue;
      }
      if (v.state !== s.state) v.stateT = 0;
      v.speed = Math.hypot(s.x - v.x, s.z - v.z);
      Object.assign(v, s);
      v.seen = true;
    }
    for (const [id, v] of this.views) if (!v.seen) this.remove(id, v);
  }

  /** Drops a view at once when its death event arrives before the next snapshot. */
  remove(id: number, v = this.views.get(id)) {
    if (!v) return;
    this.views.delete(id);
    const rig = this.rigs.get(id);
    if (!rig) return;
    this.rigs.delete(id);
    if (rig.actions.has("death")) {
      play(rig, "death", { once: true, fade: 0.1 });
      this.corpses.push({ rig, type: v.type, t: 0 });
    } else this.release(v.type, rig);
  }

  private release(type: EnemyId, rig: Rig) {
    rig.root.visible = false;
    rig.mixer.stopAllAction();
    rig.current = "";
    this.pool.set(type, [...(this.pool.get(type) ?? []), rig]);
  }

  private rigFor(v: EnemyView): Rig {
    let r = this.rigs.get(v.id);
    if (r) return r;
    r = this.pool.get(v.type)?.pop() ?? (v.type === "duelist" ? makeRig("keeper", 1.1, 1, this.shadow, 0x54459a) : makeRig(v.type, 1.6, 1, this.shadow));
    r.root.visible = true;
    r.root.rotation.set(0, 0, 0);
    this.group.add(r.root);
    this.rigs.set(v.id, r);
    return r;
  }

  update(dt: number) {
    for (const s of this.swarms.values()) s.n = 0;
    let veils = 0;
    for (const v of this.views.values()) {
      v.age += dt;
      v.stateT += dt;
      v.flash = Math.max(0, v.flash - dt * 7);
      const elite = v.status & SF.elite ? 1.3 : 1;
      const born = v.state === ES.spawn ? clamp01(v.stateT / (ENEMIES[v.type].boss ? 2.4 : 0.6)) : 1;
      const grow = 1 - (1 - born) ** 3;
      const moving = clamp01(v.speed * 12);
      const frozen = v.state === ES.frozen ? 1 : v.status & SF.chill ? 0.4 : 0;
      const burn = v.status & (SF.burn | SF.blaze) ? 1 : 0;
      if (v.status & SF.ward && veils < CAP) {
        const d = ENEMIES[v.type];
        const r = Math.max(d.r, d.h * 0.5) * elite * 1.25 * grow;
        this.M.makeScale(r, r, r).setPosition(v.x, d.flying ? v.y : v.y + d.h * 0.5 * elite, v.z);
        this.veils.setMatrixAt(veils++, this.M);
      }
      if (SKINNED.includes(v.type)) {
        const r = this.rigFor(v);
        r.root.position.set(v.x, v.y - (1 - grow) * 3, v.z);
        r.root.rotation.y = v.yaw;
        r.root.scale.setScalar(elite * (0.4 + 0.6 * grow));
        r.uFx.value.set(v.flash, frozen, burn, 0);
        this.animate(r, v);
        r.mixer.update(v.state === ES.frozen ? 0 : dt);
        continue;
      }
      const s = this.swarms.get(v.type);
      if (!s || s.n >= s.fx.count) continue;
      const i = s.n++;
      this.pose(v, dt, moving);
      this.S.multiplyScalar(elite * Math.max(grow, 0.02));
      this.M.compose(this.P, this.Q, this.S);
      s.mesh.setMatrixAt(i, this.M);
      s.fx.setXYZW(i, v.flash, frozen, burn + (v.status & SF.elite ? 0.5 : 0), (v.id * 0.37) % 1);
      s.move.setX(i, v.state === ES.frozen ? 0 : moving);
    }
    this.veils.count = veils;
    this.veils.instanceMatrix.needsUpdate = true;
    for (const s of this.swarms.values()) {
      s.mesh.count = s.n;
      s.mesh.instanceMatrix.needsUpdate = s.fx.needsUpdate = s.move.needsUpdate = true;
    }
    for (let i = this.corpses.length - 1; i >= 0; i--) {
      const c = this.corpses[i];
      c.t += dt;
      c.rig.mixer.update(dt);
      const hold = c.type === "ringer" ? 4 : 1.6;
      if (c.t > hold) c.rig.root.position.y -= dt * 2.4;
      if (c.t > hold + 1.6) {
        this.release(c.type, c.rig);
        this.corpses.splice(i, 1);
      }
    }
  }

  /** Procedural body language for models without a skeleton. */
  private pose(v: EnemyView, dt: number, moving: number) {
    let y = v.y;
    let pitch = 0;
    let roll = 0;
    let sx = 1;
    let sy = 1;
    const t = v.age + v.hop;
    switch (v.type) {
      case "shade": {
        if (v.state === ES.wind) {
          sy = 1 - 0.32 * clamp01(v.stateT * 5);
          sx = 1.16;
          pitch = 0.2;
        } else if (v.state === ES.leap) {
          pitch = lerp(-0.55, 0.5, clamp01(v.stateT * 1.9));
          sy = 1.12;
        } else {
          const b = Math.sin(t * 19);
          y += Math.abs(b) * 0.16 * moving;
          pitch = b * 0.13 * moving;
          sy = 1 + 0.05 * Math.sin(t * 3);
        }
        break;
      }
      case "wick": {
        y += 0.55 + Math.abs(Math.sin(t * 9)) * 0.45 * moving;
        roll = Math.sin(t * 9) * 0.3 * moving;
        pitch = 0.2 * moving;
        if (v.state === ES.fuse) {
          sx = sy = 1 + clamp01(v.stateT / 0.7) * 0.55 + Math.sin(v.stateT * 60) * 0.07;
          v.flash = Math.max(v.flash, 0.5 + 0.5 * Math.sin(v.stateT * 45));
        } else sy = 1 + 0.12 * Math.sin(t * 18) * moving;
        break;
      }
      case "moth":
        pitch = v.state === ES.leap ? 0.7 : v.state === ES.wind ? -0.6 : 0.15 + 0.3 * moving;
        roll = Math.sin(t * 2.3) * 0.18;
        break;
      case "mourner":
        y += 0.35 + Math.sin(t * 2.1) * 0.16;
        pitch = v.state === ES.cast ? -0.16 : 0.16 * moving;
        roll = Math.sin(t * 1.4) * 0.06;
        if (v.state === ES.cast) {
          sy = 1 + 0.08 * clamp01(v.stateT * 2);
          v.flash = Math.max(v.flash, 0.3 * clamp01((v.stateT - 0.45) * 3));
        }
        break;
      case "mothqueen":
        pitch = v.state === ES.leap ? 0.35 : v.state === ES.wind ? -0.45 : v.state === ES.roar ? -0.3 : 0.08;
        roll = Math.sin(t * 1.1) * 0.08;
        break;
      case "eclipse":
        y += Math.sin(t * 1.3) * 0.4;
        roll = t * (v.state === ES.slam ? 1.6 : 0.15);
        sx = sy = v.state === ES.roar ? 1 + Math.sin(v.stateT * 16) * 0.035 : 1;
        break;
      case "crab":
        if (v.state === ES.wind) {
          pitch = -0.16;
          sy = 0.9;
          roll = Math.sin(v.stateT * 55) * 0.05;
        } else if (v.state === ES.roll) {
          pitch = 0.24;
          y += Math.abs(Math.sin(t * 26)) * 0.1;
        } else if (v.state === ES.stun) {
          pitch = -0.32;
          roll = Math.sin(t * 7) * 0.14;
        } else if (v.state === ES.attack) pitch = lerp(-0.4, 0.3, clamp01((v.stateT - 0.3) * 6));
        else {
          y += Math.abs(Math.sin(t * 11)) * 0.07 * moving;
          roll = Math.sin(t * 11) * 0.07 * moving;
        }
        break;
      case "jelly": {
        const b = Math.sin(t * 2.6);
        sy = 1 + 0.13 * b;
        sx = 1 - 0.09 * b;
        roll = Math.sin(t * 0.9) * 0.12;
        if (v.state === ES.cast) v.flash = Math.max(v.flash, 0.55 * clamp01(v.stateT * 1.6));
        break;
      }
      case "cog": {
        const fast = v.state === ES.roll ? 25 : v.state === ES.wind ? 34 * clamp01(v.stateT * 1.6) : v.state === ES.stun ? 3 : 7 * moving;
        v.spin += (v.state === ES.wind ? -fast : fast) * dt;
        y += 0.95 * (v.status & SF.elite ? 1.3 : 1);
        roll = v.state === ES.stun ? 0.5 + Math.sin(t * 9) * 0.1 : Math.sin(t * 3) * 0.08;
        if (v.state === ES.wind) roll += Math.sin(v.stateT * 70) * 0.04;
        break;
      }
      case "gunner":
        if (v.state === ES.wind) sy = 0.94;
        else if (v.state === ES.attack) pitch = v.stateT > 0.42 ? -0.3 * clamp01(1 - (v.stateT - 0.42) * 3) : 0;
        else {
          y += Math.abs(Math.sin(t * 8)) * 0.18 * moving;
          pitch = 0.14 * moving;
        }
        break;
      case "doll":
        // No idle motion at all: a statue until it is not.
        roll = Math.sin(v.id * 3.7) * 0.09;
        pitch = Math.sin(v.id * 1.9) * 0.07;
        if (v.state === ES.wind) {
          roll += Math.sin(v.stateT * 80) * 0.14;
          sy = 1.08;
        } else if (v.state === ES.leap) pitch = 0.6;
        else if (v.state === ES.move) roll += Math.round(Math.sin(t * 17)) * 0.16;
        break;
      case "weaver":
        y += Math.sin(t * 1.9) * 0.22;
        roll = Math.sin(t * 1.3) * 0.16;
        pitch = v.state === ES.cast ? -0.35 * clamp01(v.stateT * 3) : 0.12;
        if (v.state === ES.cast) v.flash = Math.max(v.flash, 0.4 * clamp01(v.stateT * 1.5));
        break;
      case "anchor":
        roll = Math.sin(t * 0.8) * 0.04 + v.flash * 0.05;
        break;
      case "duelist":
      case "brute":
      case "ringer":
        break;
      default: {
        const never: never = v.type;
        throw new Error(String(never));
      }
    }
    v.lean = damp(v.lean, pitch, 14, dt);
    this.P.set(v.x, y, v.z);
    this.Q.setFromEuler(this.E.set(v.type === "cog" ? v.spin : v.lean, v.yaw, roll));
    this.S.set(sx, sy, sx);
  }

  private animate(r: Rig, v: EnemyView) {
    const once = (clip: string, speed: number) => play(r, clip, { once: true, speed, restart: v.stateT < 0.02 && r.current !== clip });
    const dur = (clip: string) => r.actions.get(clip)?.getClip().duration ?? 1;
    if (v.type === "brute") {
      if (v.state === ES.attack) once("attack", dur("attack") / 1.4);
      else if (v.state === ES.leap) once("attack", dur("attack") / 2.2);
      else if (v.state === ES.idle || v.state === ES.spawn) play(r, "idle");
      else play(r, v.speed > 0.12 ? "run" : "walk", { speed: 1.15 });
      return;
    }
    if (v.type === "duelist") {
      if (v.state === ES.roar || v.state === ES.spawn) once("cheer", 1);
      else if (v.state === ES.cast) play(r, "shoot", { speed: 1.4 });
      else if (v.state === ES.leap) once("jump", 1.2);
      else if (v.state === ES.wind || v.state === ES.stun) play(r, "idle");
      else play(r, v.speed > 0.03 || v.state === ES.roll ? "run" : "idle", { speed: v.state === ES.roll ? 2.4 : 1.25 });
      return;
    }
    switch (v.state) {
      case ES.slam: once("slam", dur("slam") / 2); break;
      case ES.leap: once("slam", dur("slam") / 2.4); break;
      case ES.swing: once("swing", dur("swing") / 1.6); break;
      case ES.roar: case ES.spawn: play(r, "roar", { speed: 1 }); break;
      case ES.attack: case ES.idle: play(r, "idle"); break;
      default: play(r, "walk", { speed: 1.25 });
    }
  }

  clear() {
    for (const [id, v] of [...this.views]) {
      const rig = this.rigs.get(id);
      if (rig) this.release(v.type, rig);
    }
    for (const c of this.corpses) this.release(c.type, c.rig);
    this.corpses.length = 0;
    this.rigs.clear();
    this.views.clear();
  }

  dispose(scene: THREE.Scene) {
    this.clear();
    scene.remove(this.group);
    this.veils.geometry.dispose();
    (this.veils.material as THREE.Material).dispose();
    this.veils.dispose();
    for (const s of this.swarms.values()) {
      s.mesh.geometry.dispose();
      (s.mesh.material as THREE.Material).dispose();
      s.mesh.dispose();
    }
  }
}

export function weaponMesh(id: WeaponId, view: boolean): THREE.Mesh {
  const { geometry, map } = staticMesh(WEAPONS[id].model);
  const mat = stylize(new THREE.MeshStandardMaterial({ map, roughness: 0.5, metalness: 0.1 }), { glow: view ? 1.3 : 1, rim: view ? 0.22 : 0.4 });
  return new THREE.Mesh(geometry, mat);
}

interface Avatar {
  rig: Rig;
  guns: Map<WeaponId, THREE.Mesh>;
  hand: THREE.Object3D | null;
  lamp: THREE.PointLight;
  snap: PlayerSnap;
  fireT: number;
  kit: ClassKit;
}

/** Other players: the porcelain lamplighter with a coloured lantern glow. */
export class Avatars {
  readonly list = new Map<number, Avatar>();
  readonly group = new THREE.Group();
  constructor(private readonly scene: THREE.Scene, private readonly shadow: boolean) {
    scene.add(this.group);
  }

  ensure(slot: number, color: number, snap: PlayerSnap, cls: ClassId): Avatar {
    const old = this.list.get(slot);
    if (old) return old;
    const rig = makeRig("keeper", 1.7, 1, this.shadow);
    let hand: THREE.Object3D | null = null;
    rig.root.traverse((o) => {
      if (!hand && /right.?hand$/i.test(o.name)) hand = o;
    });
    const lamp = new THREE.PointLight(color, 9, 9, 1.8);
    lamp.position.set(0, 1.25, 0.45);
    rig.root.add(lamp);
    rig.root.rotation.order = "YXZ";
    const kit = classKit(cls);
    rig.root.add(kit.root);
    rig.root.scale.setScalar(CLASSES[cls].scale);
    const a: Avatar = { rig, guns: new Map(), hand, lamp, snap, fireT: 0, kit };
    this.group.add(rig.root);
    this.list.set(slot, a);
    return a;
  }

  private gun(a: Avatar, id: WeaponId) {
    for (const [k, m] of a.guns) m.visible = k === id;
    if (a.guns.has(id)) return;
    const m = weaponMesh(id, false);
    m.castShadow = this.shadow;
    a.guns.set(id, m);
    this.group.add(m);
  }

  set(slot: number, color: number, s: PlayerSnap, cls: ClassId) {
    const a = this.ensure(slot, color, s, cls);
    a.snap = s;
    if (s.flags & PF.fire) a.fireT = 0.35;
  }

  remove(slot: number) {
    const a = this.list.get(slot);
    if (!a) return;
    this.group.remove(a.rig.root);
    a.kit.dispose();
    for (const g of a.guns.values()) this.group.remove(g);
    this.list.delete(slot);
  }

  muzzle(slot: number): V3 | null {
    const a = this.list.get(slot);
    if (!a) return null;
    const s = a.snap;
    return { x: s.x + Math.sin(s.yaw) * 0.8 - Math.cos(s.yaw) * 0.3, y: s.y + 1.35, z: s.z + Math.cos(s.yaw) * 0.8 + Math.sin(s.yaw) * 0.3 };
  }

  update(dt: number) {
    const hp = new THREE.Vector3();
    for (const a of this.list.values()) {
      const s = a.snap;
      a.fireT -= dt;
      const dead = !!(s.flags & PF.dead);
      a.rig.root.visible = !dead;
      a.rig.root.position.set(s.x, s.y, s.z);
      const speed = Math.hypot(s.vx, s.vz);
      const back = speed > 1 && Math.abs(wrapAngle(Math.atan2(s.vx, s.vz) - s.yaw)) > 1.9;
      a.rig.root.rotation.y = s.yaw;
      a.rig.root.rotation.x = s.flags & PF.slide ? -0.55 : 0;
      a.rig.uFx.value.set(s.flags & PF.busy ? 0.25 : 0, 0, 0, 0);
      const down = !!(s.flags & PF.down);
      if (down) play(a.rig, "down", { once: true });
      else if (!(s.flags & PF.ground) && !(s.flags & PF.slide)) play(a.rig, "jump", { speed: 1, once: true });
      else if (speed > 1.2) play(a.rig, "run", { speed: (back ? -1 : 1) * Math.min(1.7, speed / 6.5) });
      else play(a.rig, a.fireT > 0 ? "shoot" : "idle");
      a.rig.mixer.update(dt);
      a.kit.update(dt);
      this.gun(a, s.weapon);
      const g = a.guns.get(s.weapon);
      if (g) {
        g.visible = !dead && !down;
        if (a.hand) a.hand.getWorldPosition(hp);
        else hp.set(s.x - Math.cos(s.yaw) * 0.35, s.y + 1.2, s.z + Math.sin(s.yaw) * 0.35);
        // The gun follows the hand but points where the player looks.
        g.position.copy(hp).add(new THREE.Vector3(Math.sin(s.yaw) * 0.18, 0.05, Math.cos(s.yaw) * 0.18));
        g.rotation.set(s.pitch, s.yaw + Math.PI, 0, "YXZ");
        g.scale.setScalar(1.25);
      }
    }
  }

  clear() {
    for (const k of [...this.list.keys()]) this.remove(k);
  }
  dispose() {
    this.clear();
    this.scene.remove(this.group);
  }
}

interface ClassKit {
  root: THREE.Group;
  update: (dt: number) => void;
  dispose: () => void;
}
/** Things that float around a keeper and tell the class at a glance. */
function classKit(cls: ClassId): ClassKit {
  const root = new THREE.Group();
  const spin = new THREE.Group();
  root.add(spin);
  const color = new THREE.Color(CLASSES[cls].color);
  const metal = new THREE.MeshStandardMaterial({ color: 0xc89a4a, metalness: 0.7, roughness: 0.35, emissive: 0x3a2410 });
  const glow = new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(1.7) });
  const veil = new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(1.2), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const put = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, to: THREE.Group = root) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    to.add(m);
    return m;
  };
  let t = Math.random() * 9;
  let tick: () => void;
  switch (cls) {
    case "gunner": {
      const body = new THREE.CylinderGeometry(0.035, 0.035, 0.15, 8);
      const tip = new THREE.ConeGeometry(0.035, 0.07, 8);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        put(body, metal, Math.cos(a) * 0.58, 1.02, Math.sin(a) * 0.58, spin);
        put(tip, glow, Math.cos(a) * 0.58, 1.13, Math.sin(a) * 0.58, spin);
      }
      tick = () => {
        spin.rotation.y = t * 1.3;
        spin.position.y = Math.sin(t * 2) * 0.03;
      };
      break;
    }
    case "runner": {
      // Two swept vanes on the back that beat like wings.
      const vane = new THREE.BufferGeometry();
      vane.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 0.85, 0.5, -0.35, 0.5, 0.05, -0.25, 0, -0.06, 0, 0.62, -0.02, -0.4, 0.3, -0.28, -0.2], 3));
      const wings = [1, -1].map((side) => {
        const m = put(vane, veil, side * 0.08, 1.28, -0.2);
        m.scale.x = side;
        return m;
      });
      tick = () => wings.forEach((m, i) => { m.rotation.y = (i ? -1 : 1) * (0.25 + Math.sin(t * 5) * 0.22); });
      break;
    }
    case "stoker": {
      put(new THREE.CylinderGeometry(0.2, 0.22, 0.5, 14), metal, 0, 1.12, -0.32);
      put(new THREE.CylinderGeometry(0.205, 0.205, 0.05, 14), glow, 0, 1.0, -0.32);
      for (const side of [-1, 1]) {
        const pipe = put(new THREE.CylinderGeometry(0.04, 0.05, 0.42, 8), metal, side * 0.15, 1.5, -0.38);
        pipe.rotation.z = -side * 0.22;
      }
      const heat = [-1, 1].map((side) => put(new THREE.SphereGeometry(0.045, 8, 6), glow, side * 0.2, 1.72, -0.38));
      tick = () => heat.forEach((m, i) => m.scale.setScalar(0.8 + 0.4 * Math.sin(t * 6 + i * 2)));
      break;
    }
    case "stargazer": {
      put(new THREE.TorusGeometry(0.42, 0.012, 6, 44), glow, 0, 0, 0, spin);
      const outer = put(new THREE.TorusGeometry(0.52, 0.007, 6, 44), veil, 0, 0, 0, spin);
      const star = new THREE.OctahedronGeometry(0.05);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        put(star, glow, Math.cos(a) * 0.47, Math.sin(a) * 0.47, 0, spin);
      }
      spin.position.set(0, 1.62, -0.24);
      tick = () => {
        spin.rotation.z = t * 0.5;
        outer.rotation.x = Math.sin(t * 0.7) * 0.5;
      };
      break;
    }
    default: {
      const never: never = cls;
      throw new Error(String(never));
    }
  }
  return {
    root,
    update: (dt) => {
      t += dt;
      tick();
    },
    dispose: () => {
      root.traverse((o) => { if (o instanceof THREE.Mesh) (o.geometry as THREE.BufferGeometry).dispose(); });
      for (const m of [metal, glow, veil]) m.dispose();
    },
  };
}

/** Lobby and menu figures. */
export function makeKeeper(color: number, shadow: boolean, cls: ClassId) {
  const rig = makeRig("keeper", 1.7, 1, shadow);
  const lamp = new THREE.PointLight(color, 7, 8, 1.8);
  lamp.position.set(0, 1.3, 0.5);
  const kit = classKit(cls);
  rig.root.add(lamp, kit.root);
  rig.root.scale.setScalar(CLASSES[cls].scale);
  return { root: rig.root, lamp, dispose: kit.dispose, play: (clip: string, once = false) => play(rig, clip, { once, fade: 0.3 }), update: (dt: number) => { rig.mixer.update(dt); kit.update(dt); } };
}
export type Keeper = ReturnType<typeof makeKeeper>;
