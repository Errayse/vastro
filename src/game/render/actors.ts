import * as THREE from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { clamp01, damp, lerp, wrapAngle, type V3 } from "../core/util";
import type { ClassId } from "../data/classes";
import { ENEMIES, ENEMY_IDS, type EnemyId } from "../data/enemies";
import { SKINS, type GunGear, type SkinId } from "../data/gear";
import { GRAFT, GRAFTS, graftsOf, MOST_GRAFTS, PART_WARN, type GraftId } from "../data/grafts";
import { RANKS, sizeOf } from "../data/ranks";
import { WEAPONS, type WeaponId } from "../data/weapons";
import { ES, PF, SF, type EnemySnap, type PlayerSnap } from "../sim/protocol";
import { model, staticMesh } from "./assets";
import { disposeGun, dressGun, skinStyle } from "./dress";

import { shared, stuffOf, stylize } from "./materials";
import { leave, wait } from "./wings";

const SKINNED: readonly EnemyId[] = ["brute", "ringer", "duelist"];
const CAP = 64;

/** An enemy as this client sees it: interpolated between snapshots. */
export interface EnemyView extends EnemySnap {
  flash: number;
  /** The glow a blow leaves in the body; it outlives the flash and cools down. */
  heat: number;
  age: number;
  seen: boolean;
  speed: number;
  lean: number;
  stateT: number;
  prevState: number;
  hop: number;
  /** Turns made by a rolling wheel. */
  spin: number;
  /** The blow still felt: how far the body is pushed over in the world, and how fast. `jolted` counts the seconds since. */
  push: Push;
  jolted: number;
  /** Foreign parts by place: how long each has been there, and what is left of its warning. */
  parts: { age: number; warn: number }[];
}

export function weakPoint(e: EnemyView): V3 & { r: number } {
  const d = ENEMIES[e.type];
  const s = sizeOf(e);
  return { x: e.x + Math.sin(e.yaw) * d.weak.z * s, y: e.y + d.weak.y * s, z: e.z + Math.cos(e.yaw) * d.weak.z * s, r: d.weak.r * s };
}

/** How easily a body is shaken: a shade flies back, the ringer only shudders. */
const LIGHTNESS = Object.fromEntries(ENEMY_IDS.map((id) => {
  const { r, h } = ENEMIES[id];
  return [id, id === "dummy" ? 1 : Math.max(0.2, Math.min(1.15, (0.6 + 0.35 * r * h) ** -0.7))];
})) as Record<EnemyId, number>;
/** After this the body stands as if nothing had happened. */
const JOLT = 0.8;

/** How far a body is pushed over, and how fast. */
export interface Push { x: number; z: number; vx: number; vz: number }
/** The body swings back and stands still again. */
export function settle(p: Push, dt: number) {
  for (let left = Math.min(dt, 0.05); left > 1e-5; left -= 0.01) {
    const h = Math.min(left, 0.01);
    p.vx += (-300 * p.x - 15 * p.vx) * h;
    p.vz += (-300 * p.z - 15 * p.vz) * h;
    p.x += p.vx * h;
    p.z += p.vz * h;
  }
}

/** A light bullet leaves a dull red, a hammer makes the body glow. */
export const struckHeat = (power: number) => Math.min(1, 0.2 + 0.6 * power);
/** Heat left after `dt`. */
export const cooled = (heat: number, dt: number) => (heat < 0.02 ? 0 : heat * Math.exp(-5.5 * dt));

/** A hit goes through a body along `d`; `power` is about 1 for a heavy shot. */
export function jolt(v: EnemyView, d: { x: number; z: number }, power: number) {
  const l = Math.hypot(d.x, d.z) || 1;
  const k = 6.2 * LIGHTNESS[v.type] * power * (v.state === ES.frozen ? 0.25 : 1);
  const { push } = v;
  push.vx += (d.x / l) * k;
  push.vz += (d.z / l) * k;
  // Rapid fire adds up only so far.
  const most = 9 * LIGHTNESS[v.type];
  const now = Math.hypot(push.vx, push.vz);
  if (now > most) {
    push.vx *= most / now;
    push.vz *= most / now;
  }
  v.jolted = 0;
  v.heat = Math.max(v.heat, struckHeat(power));
}

interface Swarm {
  mesh: THREE.InstancedMesh;
  fx: THREE.InstancedBufferAttribute;
  move: THREE.InstancedBufferAttribute;
  n: number;
}
export interface Rig {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions: Map<string, THREE.AnimationAction>;
  current: string;
  uFx: { value: THREE.Vector4 };
  /** The bone that bends under a blow, once it has been looked for. */
  spine?: THREE.Object3D | null;
}

export function makeRig(name: string, glow: number, scale: number, shadow: boolean, tint = 0xffffff, skin?: SkinId): Rig {
  const src = model(name);
  const root = new THREE.Group();
  const inner = cloneSkinned(src.scene);
  inner.scale.multiplyScalar(scale);
  root.add(inner);
  const uFx = { value: new THREE.Vector4() };
  inner.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const base = o.material as THREE.MeshStandardMaterial;
    o.material = stylize(new THREE.MeshStandardMaterial({ map: base.map, roughness: 0.7, color: tint }), { glow, rim: 0.7, fx: { uFx }, stuff: stuffOf(name), size: 0.35, ...skinStyle(skin) });
    o.castShadow = shadow;
    o.frustumCulled = false;
  });
  const mixer = new THREE.AnimationMixer(inner);
  const actions = new Map(src.clips.map((c) => [c.name, mixer.clipAction(c)]));
  return { root, mixer, actions, current: "", uFx };
}

export function play(r: Rig, clip: string, opts: { once?: boolean; speed?: number; fade?: number; restart?: boolean } = {}) {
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

/** Places for foreign parts on a body, in shares of its half-width, height and half-depth: the hump, then one shoulder, then the other. The face stays free. */
const SEATS = [
  { x: 0.08, y: 0.93, z: -0.45, pitch: -0.38, roll: 0.1, yaw: 0, k: 1 },
  { x: 0.92, y: 0.68, z: -0.2, pitch: -0.12, roll: -0.75, yaw: 0.45, k: 0.82 },
  { x: -0.95, y: 0.56, z: -0.12, pitch: -0.1, roll: 0.85, yaw: -0.5, k: 0.82 },
] as const;
/** Fused bodies seen at once. */
const FUSED_CAP = 24;
/** One clot for every part of every foe there can be at once. */
const FLESH_CAP = CAP * MOST_GRAFTS;
/** A clot with bumps and creases. */
function lump(): THREE.BufferGeometry {
  const raw = new THREE.IcosahedronGeometry(1, 5);
  raw.deleteAttribute("uv");
  raw.deleteAttribute("normal");
  const g = mergeVertices(raw, 1e-3);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const k = 1 + 0.16 * Math.sin(x * 5.1 + y * 2.3) + 0.13 * Math.sin(y * 6.7 - z * 4.1) + 0.09 * Math.sin(z * 11.3 + x * 7.9);
    p.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}
interface Box { x: number; y: number; z: number; low: number; mid: THREE.Vector3; size: number }
function boxOf(g: THREE.BufferGeometry): Box {
  g.computeBoundingBox();
  const s = new THREE.Vector3();
  const mid = new THREE.Vector3();
  g.boundingBox?.getSize(s);
  g.boundingBox?.getCenter(mid);
  return { x: s.x / 2, y: s.y, z: s.z / 2, low: mid.y - s.y / 2, mid, size: Math.cbrt(s.x * s.y * s.z) };
}

export class Enemies {
  readonly views = new Map<number, EnemyView>();
  readonly group = new THREE.Group();
  private readonly swarms = new Map<EnemyId, Swarm>();
  private readonly rigs = new Map<number, Rig>();
  private readonly pool = new Map<EnemyId, Rig[]>();
  /** Veils around those a weaver or their own rank protects. */
  private readonly veils: THREE.InstancedMesh;
  /** A ring of light at the feet of those who are more than common. */
  private readonly rings: THREE.InstancedMesh;
  /** Parts of other foes grown into a body, and the dark flesh that holds them. */
  private readonly grafts = new Map<GraftId, Swarm & { box: Box }>();
  private readonly flesh: THREE.InstancedMesh;
  private readonly seats = new Map<EnemyId, Box>();
  private readonly L = new THREE.Matrix4();
  private readonly C = new THREE.Color();
  private readonly corpses: { rig: Rig; type: EnemyId; t: number }[] = [];
  private readonly M = new THREE.Matrix4();
  private readonly P = new THREE.Vector3();
  private readonly Q = new THREE.Quaternion();
  private readonly S = new THREE.Vector3();
  private readonly T = new THREE.Quaternion();
  private readonly B = new THREE.Quaternion();
  private readonly A = new THREE.Vector3();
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
    this.rings = new THREE.InstancedMesh(new THREE.RingGeometry(0.82, 1, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }), CAP);
    this.rings.setColorAt(0, this.C);
    this.rings.frustumCulled = false;
    this.rings.count = 0;
    this.group.add(this.rings);
    for (const id of ENEMY_IDS) {
      if (SKINNED.includes(id)) continue;
      const { geometry, map } = id === "dummy" ? staticMesh("camp_dummy") : staticMesh(id);
      geometry.computeBoundingBox();
      const size = new THREE.Vector3();
      geometry.boundingBox?.getSize(size);
      const cap = ENEMIES[id].boss ? 1 : CAP;
      const fx = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
      const move = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2).setUsage(THREE.DynamicDrawUsage);
      // Arms spread wide are not shoulders: the seats keep to the trunk.
      const box = boxOf(geometry);
      const [bx, bz] = [Math.min(box.x, ENEMIES[id].r * 1.1), Math.min(box.z, ENEMIES[id].r * 1.1)];
      this.seats.set(id, { ...box, x: bx, z: bz, size: Math.cbrt(bx * bz * 4 * box.y) * (ENEMIES[id].boss ? 0.8 : 1) });
      geometry.setAttribute("iFx", fx);
      geometry.setAttribute("iMove", move);
      const mat = stylize(new THREE.MeshStandardMaterial({ map, roughness: 0.7, side: THREE.DoubleSide }), {
        instanced: true, stuff: { ...stuffOf(id), moss: 0 }, size: 0.35, glow: ENEMIES[id].boss ? 1.6 : 1.9, rim: 0.9,
        flap: id === "moth" || id === "mothqueen" ? size.x / 2 : undefined, legs: id === "shade" ? size.y * 0.45 : id === "crab" ? size.y * 0.42 : id === "gunner" ? size.y * 0.5 : id === "blind" ? size.y * 0.4 : id === "cradle" ? size.y * 0.3 : undefined,
      });
      const mesh = new THREE.InstancedMesh(geometry, mat, cap);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = shadow;
      mesh.count = 0;
      this.swarms.set(id, { mesh, fx, move, n: 0 });
      this.group.add(mesh);
    }
    for (const id of GRAFTS) {
      const def = GRAFT[id];
      const { geometry, map } = staticMesh(def.model);
      const box = boxOf(geometry);
      const fx = new THREE.InstancedBufferAttribute(new Float32Array(FUSED_CAP * 4), 4).setUsage(THREE.DynamicDrawUsage);
      const move = new THREE.InstancedBufferAttribute(new Float32Array(FUSED_CAP * 2), 2).setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute("iFx", fx);
      geometry.setAttribute("iMove", move);
      const mat = stylize(new THREE.MeshStandardMaterial({ map, roughness: 0.7, side: THREE.DoubleSide }), { instanced: true, stuff: { ...stuffOf(def.model), moss: 0 }, size: 0.35, glow: 1.9, rim: 0.9, flap: id === "wings" || id === "moth" ? box.x : undefined });
      const mesh = new THREE.InstancedMesh(geometry, mat, FUSED_CAP);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = shadow;
      mesh.count = 0;
      this.grafts.set(id, { mesh, fx, move, n: 0, box });
      this.group.add(mesh);
    }
    this.flesh = new THREE.InstancedMesh(lump(), new THREE.MeshStandardMaterial({ color: 0x2a1220, roughness: 0.28, emissive: 0x3a0c28, emissiveIntensity: 0.25 }), FLESH_CAP);
    this.flesh.frustumCulled = false;
    this.flesh.castShadow = shadow;
    this.flesh.count = 0;
    this.group.add(this.flesh);
    scene.add(this.group);
    // One body of each kind is made in advance: building it when the foe appears would stop the picture.
    for (const id of SKINNED) {
      const rig = this.build(id);
      this.group.add(rig.root);
      this.release(id, rig);
      wait(rig.root);
    }
  }

  private build(type: EnemyId): Rig {
    return type === "duelist" ? makeRig("keeper", 1.1, 1, this.shadow, 0x54459a) : makeRig(type, 1.6, 1, this.shadow);
  }

  apply(list: EnemySnap[]) {
    for (const v of this.views.values()) v.seen = false;
    for (const s of list) {
      const v = this.views.get(s.id);
      if (!v || v.type !== s.type) {
        this.views.set(s.id, { ...s, flash: 0, heat: 0, age: 0, seen: true, speed: 0, lean: 0, stateT: 0, prevState: s.state, hop: Math.random() * 6, spin: 0, push: { x: 0, z: 0, vx: 0, vz: 0 }, jolted: 9, parts: [0, 1, 2].map(() => ({ age: 9, warn: 0 })) });
        continue;
      }
      if (v.state !== s.state) v.stateT = 0;
      if (v.grafts !== s.grafts) graftsOf(s.grafts).forEach((_, i) => { if (!((v.grafts >> (i * 4)) & 15)) v.parts[i].age = 0; });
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
    r = this.pool.get(v.type)?.pop() ?? this.build(v.type);
    r.root.visible = true;
    r.root.rotation.set(0, 0, 0);
    this.group.add(r.root);
    this.rigs.set(v.id, r);
    return r;
  }

  update(dt: number) {
    for (const s of this.swarms.values()) s.n = 0;
    for (const s of this.grafts.values()) s.n = 0;
    this.flesh.count = 0;
    let veils = 0;
    let rings = 0;
    for (const v of this.views.values()) {
      v.age += dt;
      v.stateT += dt;
      v.flash = Math.max(0, v.flash - dt * 7);
      v.heat = cooled(v.heat, dt);
      const shaken = this.shaken(v, dt);
      const elite = sizeOf(v);
      const born = v.state === ES.spawn ? clamp01(v.stateT / (ENEMIES[v.type].boss ? 2.4 : 0.6)) : 1;
      const grow = 1 - (1 - born) ** 3;
      const moving = clamp01(v.speed * 12);
      const frozen = v.state === ES.frozen ? 1 : v.status & SF.chill ? 0.4 : 0;
      const burn = v.status & (SF.burn | SF.blaze) ? 1 : 0;
      if (v.rank && rings < CAP) {
        const d = ENEMIES[v.type];
        const r = (d.r + 0.45) * elite * grow * (v.rank === 3 ? 1.1 + 0.1 * Math.sin(v.age * 4) : 1);
        this.M.makeScale(r, 1, r).setPosition(v.x, d.flying ? v.y - d.h * 0.55 * elite : v.y + 0.12, v.z);
        this.rings.setMatrixAt(rings, this.M);
        this.rings.setColorAt(rings++, this.C.set(RANKS[v.rank].color));
      }
      if (v.status & SF.ward && veils < CAP) {
        const d = ENEMIES[v.type];
        const r = Math.max(d.r, d.h * 0.5) * elite * 1.25 * grow;
        this.M.makeScale(r, r, r).setPosition(v.x, d.flying ? v.y : v.y + d.h * 0.5 * elite, v.z);
        this.veils.setMatrixAt(veils++, this.M);
      }
      if (SKINNED.includes(v.type)) {
        const r = this.rigFor(v);
        r.root.position.set(v.x, v.y - (1 - grow) * 3, v.z);
        r.root.rotation.set(0, v.yaw, 0);
        if (shaken) {
          r.root.quaternion.premultiply(this.T);
          r.root.position.x += v.push.x * 0.3;
          r.root.position.z += v.push.z * 0.3;
        }
        r.root.scale.setScalar(elite * (0.4 + 0.6 * grow));
        r.uFx.value.set(v.flash, frozen, burn, v.heat);
        this.animate(r, v);
        r.mixer.update(v.state === ES.frozen ? 0 : dt);
        if (shaken) this.bend(r);
        if (v.grafts) {
          r.root.updateMatrix();
          this.dressed(v, r.root.matrix, dt, frozen, burn, moving);
        }
        continue;
      }
      const s = this.swarms.get(v.type);
      if (!s || s.n >= s.fx.count) continue;
      const i = s.n++;
      this.pose(v, dt, moving);
      this.S.multiplyScalar(elite * Math.max(grow, 0.02));
      if (shaken) {
        // Flyers are thrown aside, those on the ground lean away and are pressed together.
        const far = ENEMIES[v.type].flying ? 0.85 : 0.4;
        this.P.x += v.push.x * far;
        this.P.z += v.push.z * far;
        this.Q.premultiply(this.T);
        const flat = Math.min(0.2, Math.hypot(v.push.x, v.push.z) * 0.55);
        this.S.set(this.S.x * (1 + flat * 0.5), this.S.y * (1 - flat), this.S.z * (1 + flat * 0.5));
      }
      this.M.compose(this.P, this.Q, this.S);
      s.mesh.setMatrixAt(i, this.M);
      if (v.grafts) this.dressed(v, this.M, dt, frozen, burn, moving);
      s.fx.setXYZW(i, v.flash, frozen, burn + (v.status & SF.elite ? 0.5 : 0), (v.id * 0.37) % 1);
      s.move.setXY(i, v.state === ES.frozen ? 0 : moving, v.heat);
    }
    this.rings.count = rings;
    this.rings.instanceMatrix.needsUpdate = true;
    if (this.rings.instanceColor) this.rings.instanceColor.needsUpdate = true;
    this.veils.count = veils;
    this.veils.instanceMatrix.needsUpdate = true;
    for (const s of this.swarms.values()) {
      s.mesh.count = s.n;
      s.mesh.instanceMatrix.needsUpdate = s.fx.needsUpdate = s.move.needsUpdate = true;
    }
    for (const s of this.grafts.values()) {
      s.mesh.count = s.n;
      if (s.n) s.mesh.instanceMatrix.needsUpdate = s.fx.needsUpdate = s.move.needsUpdate = true;
    }
    if (this.flesh.count) this.flesh.instanceMatrix.needsUpdate = true;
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

  /** Part `i` of a fused one draws itself up before it strikes. */
  warn(id: number, i: number) {
    const p = this.views.get(id)?.parts[i];
    if (p) p.warn = PART_WARN;
  }
  /** Sets the foreign parts onto a body that stands at `body`. */
  private dressed(v: EnemyView, body: THREE.Matrix4, dt: number, frozen: number, burn: number, moving: number) {
    const d = ENEMIES[v.type];
    const b = this.seats.get(v.type) ?? { x: d.r * 0.85, y: d.h, z: d.r * 0.6, low: 0, mid: new THREE.Vector3(), size: Math.cbrt(d.r * d.r * 2.4 * d.h) };
    const P = this.P;
    graftsOf(v.grafts).forEach((id, i) => {
      const s = this.grafts.get(id);
      const part = v.parts[i];
      part.age += dt;
      part.warn = Math.max(0, part.warn - dt);
      if (!s || s.n >= FUSED_CAP) return;
      const seat = SEATS[i];
      const t = v.age * 1.7 + i * 2 + v.id;
      // It swells out of the flesh, and shivers before a blow.
      const out = 1 - (1 - clamp01(part.age / 0.7)) ** 3;
      const up = part.warn > 0 ? Math.sin((1 - part.warn / PART_WARN) * Math.PI) : 0;
      const longest = Math.max(s.box.x, s.box.z, s.box.y / 2) * 2;
      const size = b.size * GRAFT[id].size * seat.k * (0.15 + 0.85 * out) * (1 + 0.28 * up + 0.03 * Math.sin(t));
      const k = size / longest;
      const cx = b.mid.x + seat.x * b.x;
      const cy = b.low + seat.y * b.y;
      const cz = b.mid.z + seat.z * b.z;
      this.E.set(seat.pitch + 0.06 * Math.sin(t) - 0.3 * up, seat.yaw + 0.05 * Math.sin(t * 0.7), seat.roll + 0.07 * Math.sin(t * 1.3) + (up > 0 ? 0.07 * Math.sin(v.age * 60) : 0));
      this.B.setFromEuler(this.E);
      // Its own foot is sunk into the body: the middle of the part stands off by less than half of it.
      this.A.set(0, s.box.y * k * 0.3, 0).applyQuaternion(this.B);
      P.copy(s.box.mid).multiplyScalar(-k).applyQuaternion(this.B).add(this.A);
      P.x += cx;
      P.y += cy;
      P.z += cz;
      this.L.compose(P, this.B, this.S.setScalar(k)).premultiply(body);
      const n = s.n++;
      s.mesh.setMatrixAt(n, this.L);
      s.fx.setXYZW(n, Math.max(v.flash, up * 0.75, 1 - out), frozen, burn, (v.id * 0.37 + i * 0.31) % 1);
      s.move.setXY(n, v.state === ES.frozen ? 0 : moving, v.heat);
      if (this.flesh.count >= FLESH_CAP) return;
      const f = b.size * 0.21 * seat.k * (0.7 + 0.3 * out) * (1 + 0.05 * Math.sin(t * 2.2));
      this.E.set(t * 0.02 + i, v.id + i * 2, i);
      this.L.compose(P.set(cx, cy, cz), this.B.setFromEuler(this.E), this.S.set(f * 1.15, f * 0.85, f)).premultiply(body);
      this.flesh.setMatrixAt(this.flesh.count++, this.L);
    });
  }

  /** Moves the blow on through the body. Leaves the lean in `T`; false when there is nothing to show. */
  private shaken(v: EnemyView, dt: number) {
    if (v.jolted > JOLT) return false;
    v.jolted += dt;
    const { push } = v;
    if (v.jolted > JOLT) {
      push.x = push.z = push.vx = push.vz = 0;
      return false;
    }
    settle(push, dt);
    const lean = Math.hypot(push.x, push.z);
    this.T.setFromAxisAngle(this.A.set(push.z, 0, -push.x).multiplyScalar(1 / (lean || 1)), lean * 1.25);
    return true;
  }
  /** The upper body goes further than the feet. */
  private bend(r: Rig) {
    if (r.spine === undefined) {
      r.spine = null;
      r.root.traverse((o) => { if (/spine1$/i.test(o.name)) r.spine = o; });
    }
    const { spine } = r;
    if (!spine?.parent) return;
    r.root.updateMatrixWorld();
    spine.parent.getWorldQuaternion(this.Q);
    // The lean is given in the world: carry it over into the space of the bone.
    this.B.copy(this.Q).invert().multiply(this.T).multiply(this.T).multiply(this.Q);
    spine.quaternion.premultiply(this.B);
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
        y += 0.95 * sizeOf(v);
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
      case "dummy":
        // It rocks back on its spring when hit.
        pitch = -v.flash * 0.22;
        roll = Math.sin(v.stateT * 24) * v.flash * 0.05;
        break;
      case "sooter": {
        // He shuffles, wrapped in himself; at the fire he bends down and holds his hands out.
        const w = Math.sin(t * 5.2);
        roll = w * 0.1 * moving + Math.sin(t * 0.9) * 0.03;
        pitch = 0.1 + 0.05 * moving;
        y += Math.abs(w) * 0.07 * moving;
        if (v.state === ES.cast) {
          pitch = 0.24 + Math.sin(t * 1.3) * 0.03;
          roll = Math.sin(t * 27) * 0.012;
          sy = 0.95;
        } else if (v.state === ES.attack) {
          pitch = lerp(-0.35, 0.62, clamp01((v.stateT - 0.35) * 7));
          sy = v.stateT < 0.4 ? 1.08 : 1;
        }
        break;
      }
      case "blind": {
        const b = Math.sin(t * 17);
        if (v.state === ES.wind) {
          pitch = -0.16;
          sy = 0.82;
          roll = Math.sin(v.stateT * 60) * 0.05;
        } else if (v.state === ES.roll) {
          pitch = 0.1 + b * 0.12;
          y += Math.abs(b) * 0.24;
          sx = 0.94;
        } else if (v.state === ES.stun) {
          pitch = 0.3;
          roll = Math.sin(t * 13) * 0.14;
        } else if (moving < 0.75) {
          // It noses about: the head goes down, then up, then stays.
          pitch = 0.2 + 0.2 * Math.max(-0.6, Math.sin(t * 1.9)) + Math.sin(t * 23) * 0.02;
          roll = Math.sin(t * 1.1) * 0.12;
        } else {
          y += Math.abs(b) * 0.16;
          pitch = b * 0.12;
        }
        break;
      }
      case "palm":
        if (v.state === ES.wind) {
          sy = 1 - 0.28 * clamp01(v.stateT * 3);
          sx = 1.12;
          pitch = -0.2;
          roll = Math.sin(v.stateT * 50) * 0.04;
        } else if (v.state === ES.leap) {
          pitch = lerp(-0.9, 0.5, clamp01(v.stateT * 1.6));
          sy = 1.1;
        } else if (v.state === ES.attack) {
          sy = lerp(0.62, 1, clamp01(v.stateT * 1.6));
          sx = lerp(1.25, 1, clamp01(v.stateT * 1.6));
        } else {
          const b = Math.sin(t * 21);
          y += Math.abs(b) * 0.08 * moving;
          pitch = b * 0.08 * moving;
          roll = Math.sin(t * 14) * 0.08 * moving;
        }
        break;
      case "nanny":
        y += Math.sin(t * 1.3) * 0.18;
        roll = Math.sin(t * 0.8) * 0.13;
        pitch = 0.14 + Math.sin(t * 0.65) * 0.07;
        if (v.state === ES.cast) {
          pitch = -0.2 * clamp01(v.stateT * 2);
          v.flash = Math.max(v.flash, 0.35 * clamp01(v.stateT * 1.4));
        }
        break;
      case "heart": {
        // Two beats and a rest.
        const b = (v.age % 1.5) / 1.5;
        const k = Math.exp(-(((b - 0.06) / 0.05) ** 2)) + 0.65 * Math.exp(-(((b - 0.28) / 0.05) ** 2));
        sx = 1 + 0.1 * k + v.flash * 0.04;
        sy = 1 + 0.06 * k;
        roll = Math.sin(t * 0.7) * 0.03;
        v.flash = Math.max(v.flash, k * 0.28);
        break;
      }
      case "cap": {
        const w = Math.sin(t * 3.1);
        roll = w * 0.07 * moving;
        y += Math.abs(w) * 0.18 * moving;
        pitch = 0.05 * moving;
        if (v.state === ES.slam) pitch = lerp(-0.34, 0.42, clamp01((v.stateT - 0.72) * 6)) * clamp01(2.4 - v.stateT * 1.1);
        else if (v.state === ES.swing) {
          pitch = 0.14;
          roll = lerp(-0.34, 0.3, clamp01((v.stateT - 0.55) * 4)) * clamp01(3 - v.stateT * 1.6);
        } else if (v.state === ES.leap) pitch = lerp(-0.25, 0.35, clamp01(v.stateT));
        else if (v.state === ES.roar) {
          sy = 1 - 0.12 * clamp01(v.stateT * 1.5);
          pitch = 0.18;
        } else if (v.state === ES.stun) pitch = 0.22;
        break;
      }
      case "choir":
        if (v.state === ES.roll) v.spin += dt * 7.5;
        else if (v.state === ES.wind) {
          v.spin += (0 - wrapAngle(v.spin)) * Math.min(1, 6 * dt);
          roll = Math.sin(v.stateT * 42) * 0.05;
        } else v.spin = damp(wrapAngle(v.spin), 0, 3, dt);
        if (v.state === ES.stun) roll = Math.sin(t * 5) * 0.16;
        else if (v.state !== ES.roll) {
          y += Math.sin(t * 1.1) * 0.35;
          roll += Math.sin(t * 0.7) * 0.12;
        }
        if (v.state === ES.cast) sx = sy = 1 + Math.sin(v.stateT * 19) * 0.03;
        break;
      case "cradle": {
        const w = Math.sin(t * 2.6);
        roll = w * 0.05 * moving + Math.sin(t * 0.8) * 0.04;
        y += Math.abs(w) * 0.16 * moving;
        if (v.state === ES.cast) {
          // She rocks it.
          roll = Math.sin(v.stateT * 2.1) * 0.16;
          pitch = 0.1;
        } else if (v.state === ES.swing) {
          y += v.stateT < 0.6 ? v.stateT * 1.2 : 0;
          pitch = lerp(-0.18, 0.16, clamp01((v.stateT - 0.6) * 8));
        } else if (v.state === ES.leap) pitch = lerp(-0.3, 0.25, clamp01(v.stateT));
        else if (v.state === ES.stun) sy = lerp(0.84, 1, clamp01(v.stateT * 1.8));
        break;
      }
      case "stalker": {
        // He copies the way of walking of those before him, a little too late.
        const w = Math.sin(t * 6);
        roll = w * 0.05 * moving + (v.state === ES.move && moving < 0.2 ? Math.round(Math.sin(t * 0.9)) * 0.06 : 0);
        pitch = 0.06 * moving;
        if (v.state === ES.wind) {
          pitch = -0.22 * clamp01(v.stateT * 3);
          roll = Math.sin(v.stateT * 70) * 0.05;
          sy = 1.06;
          v.flash = Math.max(v.flash, 0.5 * clamp01(v.stateT * 1.4));
        } else if (v.state === ES.roll) {
          pitch = 0.75;
          sy = 1.12;
          sx = 0.86;
        } else if (v.state === ES.swing) {
          pitch = 0.2 + 0.25 * Math.max(0, Math.sin(v.stateT * 10));
        } else if (v.state === ES.stun) pitch = 0.4;
        break;
      }
      case "amalgam": {
        // Every leg has an owner of its own.
        const w = Math.sin(t * 2.8);
        roll = w * 0.08 * moving + Math.sin(t * 0.9) * 0.025;
        y += Math.abs(w) * 0.2 * moving;
        pitch = 0.05 * moving;
        if (v.state === ES.slam || v.state === ES.swing) pitch = lerp(-0.3, 0.34, clamp01((v.stateT - 0.7) * 6)) * clamp01(2.6 - v.stateT * 1.2);
        else if (v.state === ES.leap) pitch = lerp(-0.25, 0.35, clamp01(v.stateT));
        else if (v.state === ES.wind) pitch = -0.2 * clamp01(v.stateT * 3);
        else if (v.state === ES.roll) pitch = 0.5;
        else if (v.state === ES.roar || v.state === ES.cast) sx = 1 + Math.sin(v.stateT * 17) * 0.02;
        else if (v.state === ES.stun) {
          roll = Math.sin(v.stateT * 23) * 0.06;
          sx = 1 + Math.sin(v.stateT * 31) * 0.035;
          v.flash = Math.max(v.flash, 0.4 * clamp01(1.6 - v.stateT));
        }
        break;
      }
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
    this.Q.setFromEuler(this.E.set(v.type === "cog" || (v.type === "choir" && v.state === ES.roll) ? v.spin : v.lean, v.yaw, roll));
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
    for (const rigs of this.pool.values()) for (const r of rigs) leave(r.root);
    this.rings.geometry.dispose();
    (this.rings.material as THREE.Material).dispose();
    this.rings.dispose();
    this.veils.geometry.dispose();
    (this.veils.material as THREE.Material).dispose();
    this.veils.dispose();
    this.flesh.geometry.dispose();
    (this.flesh.material as THREE.Material).dispose();
    this.flesh.dispose();
    for (const s of [...this.swarms.values(), ...this.grafts.values()]) {
      s.mesh.geometry.dispose();
      (s.mesh.material as THREE.Material).dispose();
      s.mesh.dispose();
    }
  }
}

export function weaponMesh(id: WeaponId, view: boolean, finish?: SkinId, gear?: GunGear): THREE.Mesh {
  const { geometry, map } = staticMesh(WEAPONS[id].model);
  const hot = view ? { value: new THREE.Vector4() } : undefined;
  const mat = stylize(new THREE.MeshStandardMaterial({ map, roughness: 0.5, metalness: 0.1 }), { hot, glow: view ? 1.3 : 1, rim: view ? 0.22 : 0.4, stuff: stuffOf(WEAPONS[id].model), size: 0.12, ...skinStyle(finish) });
  const gun = new THREE.Mesh(geometry, mat);
  gun.userData.hot = hot;
  dressGun(gun, id, gear);
  return gun;
}

interface Avatar {
  rig: Rig;
  guns: Map<WeaponId, THREE.Mesh>;
  hand: THREE.Object3D | null;
  lamps: Lamps;
  snap: PlayerSnap;
  fireT: number;
  /** Place in `SKINS`. */
  skin: number;
}

/**
 * Other players: the body of their class with a lantern glow in the player colour.
 * The number of lights is a part of every shader, so when one is added or taken away the video card builds them all again.
 * That is why the lamps outlive their owners: they only go dark when somebody falls or leaves.
 */
export class Avatars {
  readonly list = new Map<number, Avatar>();
  readonly group = new THREE.Group();
  private readonly dark: Lamps[] = [];
  constructor(private readonly scene: THREE.Scene, private readonly shadow: boolean) {
    scene.add(this.group);
  }

  ensure(slot: number, color: number, snap: PlayerSnap, cls: ClassId, skin = 0): Avatar {
    const old = this.list.get(slot);
    if (old && old.skin === skin) return old;
    this.remove(slot);
    const rig = makeRig(`c_${cls}`, 1.7, 1, this.shadow, undefined, SKINS[skin]?.id);
    let lamps = this.dark.pop();
    if (!lamps) {
      lamps = lanterns();
      this.group.add(...lamps);
    }
    lamps[0].color.set(color);
    rig.root.rotation.order = "YXZ";
    const a: Avatar = { rig, guns: new Map(), hand: handOf(rig), lamps, snap, fireT: 0, skin };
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

  set(slot: number, color: number, s: PlayerSnap, cls: ClassId, skin?: number) {
    const a = this.ensure(slot, color, s, cls, skin);
    a.snap = s;
    if (s.flags & PF.fire) a.fireT = 0.35;
  }

  remove(slot: number) {
    const a = this.list.get(slot);
    if (!a) return;
    this.group.remove(a.rig.root);
    for (const g of a.guns.values()) this.group.remove(g);
    for (const l of a.lamps) l.intensity = 0;
    this.dark.push(a.lamps);
    this.list.delete(slot);
  }

  /** The crew of a new place is dressed before it is seen. Lamps nobody needs any more go for good. */
  muster(crew: readonly { slot: number; color: number; cls: ClassId; skin: number; weapon: WeaponId }[]) {
    this.clear();
    for (const m of crew) {
      const snap: PlayerSnap = { slot: m.slot, x: 0, y: -99, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: m.weapon, flags: PF.dead };
      this.gun(this.ensure(m.slot, m.color, snap, m.cls, m.skin), m.weapon);
    }
    for (const lamps of this.dark.splice(0)) {
      this.group.remove(...lamps);
      for (const l of lamps) l.dispose();
    }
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
      for (const l of a.lamps) l.intensity = dead ? 0 : LAMP;
      hang(a.lamps, a.rig.root);
      a.rig.uFx.value.set(s.flags & PF.busy ? 0.08 : 0, 0, 0, 0);
      const down = !!(s.flags & PF.down);
      if (down) play(a.rig, "down", { once: true });
      else if (!(s.flags & PF.ground) && !(s.flags & PF.slide)) play(a.rig, "jump", { speed: 1, once: true });
      else if (speed > 1.2) play(a.rig, "run", { speed: (back ? -1 : 1) * Math.min(1.7, speed / 6.5) });
      else play(a.rig, a.fireT > 0 ? "shoot" : "idle");
      a.rig.mixer.update(dt);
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

export type Lamps = readonly [own: THREE.PointLight, warm: THREE.PointLight];
const LAMP = 7;
/** A warm light in front keeps the class colours true, the player's own colour outlines the back. */
export const lanterns = (): Lamps => [new THREE.PointLight(0xffffff, 0, 7, 1.8), new THREE.PointLight(0xffdfb0, 0, 8, 1.6)];
/** Puts the lamps where a body stands. */
function hang(lamps: Lamps, body: THREE.Object3D) {
  lamps[0].position.set(0.5, 1.9, -1).applyQuaternion(body.quaternion).add(body.position);
  lamps[1].position.set(-0.7, 1.9, 1.7).applyQuaternion(body.quaternion).add(body.position);
}

export function handOf(rig: Rig): THREE.Object3D | null {
  const hands: THREE.Object3D[] = [];
  rig.root.traverse((o) => { if (/right.?hand$/i.test(o.name)) hands.push(o); });
  return hands[0] ?? null;
}

/** Lobby and menu figures: the class body with its gun lowered in the right hand. */
export function makeKeeper(color: number, shadow: boolean, cls: ClassId, weapon: WeaponId, look: { skin?: SkinId; finish?: SkinId; gear?: GunGear; lamps?: Lamps } = {}) {
  const rig = makeRig(`c_${cls}`, 1.7, 1, shadow, undefined, look.skin);
  // Lamps that were lent stay where they hang when the figure goes.
  const lamps = look.lamps ?? lanterns();
  lamps[0].color.set(color);
  for (const l of lamps) l.intensity = LAMP;
  const lit = () => hang(lamps, rig.root);
  const hand = handOf(rig);
  const gun = weaponMesh(weapon, false, look.finish, look.gear);
  gun.castShadow = shadow;
  return {
    root: rig.root, gun, lamps: look.lamps ? [] : [...lamps],
    play: (clip: string, once = false) => play(rig, clip, { once, fade: 0.3 }),
    update: (dt: number) => {
      rig.mixer.update(dt);
      lit();
      const yaw = rig.root.rotation.y;
      gun.visible = !!hand;
      hand?.getWorldPosition(gun.position);
      gun.position.x += Math.sin(yaw) * 0.1;
      gun.position.y -= 0.12;
      gun.position.z += Math.cos(yaw) * 0.1;
      gun.rotation.set(-0.85, yaw + Math.PI, 0, "YXZ");
    },
    /** The body's geometry and every texture belong to the loaded model and stay. */
    dispose: () => {
      disposeGun(gun);
      if (look.lamps) for (const l of lamps) l.intensity = 0;
      else for (const l of lamps) l.dispose();
      rig.mixer.stopAllAction();
      rig.root.traverse((o) => {
        if (o instanceof THREE.Mesh) (o.material as THREE.Material).dispose();
        if (o instanceof THREE.SkinnedMesh) o.skeleton.dispose();
      });
    },
  };
}
export type Keeper = ReturnType<typeof makeKeeper>;
