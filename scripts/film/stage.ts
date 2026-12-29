import * as THREE from "three";
import type { Biome } from "@/game/data/biomes";
import type { EnemyId } from "@/game/data/enemies";
import type { ClassId } from "@/game/data/classes";
import type { SkinId } from "@/game/data/gear";
import { PLAYER_COLORS } from "@/game/data/meta";
import type { WeaponId } from "@/game/data/weapons";
import { clamp01, lerp, makeRng, smoothstep, type V3 } from "@/game/core/util";
import { Enemies, makeKeeper, type Keeper } from "@/game/render/actors";
import { staticMesh } from "@/game/render/assets";
import { Environment, type Quality } from "@/game/render/env";
import { Fx, SHAPE } from "@/game/render/fx";
import { shared, stylize } from "@/game/render/materials";
import type { View } from "@/game/render/view";
import { ES, type EnemyState } from "@/game/sim/protocol";
import type { World } from "@/game/world/world";

export const FPS = 24;
export const QUALITY: Quality = { grass: 1, grassDist: 70, shadow: 2048, pixelRatio: 1, bloom: true, smaa: true };
/** Where the star hangs: every island sees it in this direction. */
export const STAR = new THREE.Vector3(0.45, 0.42, -0.79).normalize();
/** The ground directions that go with it: `ahead` leads to the star, `right` lies across. */
export const ahead = new THREE.Vector3(STAR.x, 0, STAR.z).normalize();
export const right = new THREE.Vector3(-ahead.z, 0, ahead.x);

export const ease = (a: number, b: number, t: number) => smoothstep(a, b, t);
export const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export const mix = (a: THREE.Vector3, b: THREE.Vector3, k: number) => a.clone().lerp(b, k);

/** A colder and darker night than the game plays in. */
export const night = (b: Biome): Biome => ({
  ...b, skyTop: 0x03050f, skyMid: 0x0c1734, skyLow: 0x28426a, aurora: 0x1d5a66, fog: 0x1b2f4c, fogDensity: b.fogDensity * 1.1,
  hemiSky: 0x5878a8, hemiGround: 0x101a30, moon: 0xa8c4ff, moonIntensity: 1.25,
});
/** The islands as they were while the star still shone. */
export const day = (b: Biome): Biome => ({
  ...b, skyTop: 0x24508e, skyMid: 0xc99a7c, skyLow: 0xffcf86, aurora: 0x000000, fog: 0xcc9f6c, fogDensity: b.fogDensity * 0.42,
  hemiSky: 0xfff0d0, hemiGround: 0x6a6a4c, moon: 0xffd592, moonIntensity: 4.6,
});

interface SkyParts { dome: THREE.ShaderMaterial; clouds: THREE.ShaderMaterial; shown: number; ignite: number }

/** A set for one shot: an island, its light, actors and effects. */
export class Stage {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly fx: Fx;
  readonly env: Environment;
  readonly enemies: Enemies;
  readonly rng = makeRng(77);
  private readonly heroes: Keeper[] = [];
  private readonly cast = new Map<number, { id: number; type: EnemyId; x: number; y: number; z: number; yaw: number; hp: number; state: EnemyState; status: number }>();
  t = 0;

  constructor(readonly view: View, readonly world: World, look?: Biome) {
    this.scene = view.scene;
    this.camera = view.camera;
    if (look) Object.assign(world, { biome: look });
    this.fx = new Fx(this.scene);
    this.fx.world = world;
    this.env = new Environment(world, this.scene, QUALITY);
    this.enemies = new Enemies(this.scene, true);
  }

  private get sky() {
    return this.env.sky as unknown as SkyParts;
  }
  /** The star at once, without the slow warming of the game. */
  star(k: number) {
    this.sky.shown = this.sky.ignite = k;
  }

  /** Moves every light of the set from one look to another. */
  relight(a: Biome, b: Biome, k: number) {
    const c = (x: number, y: number) => new THREE.Color(x).lerp(new THREE.Color(y), k);
    const u = this.sky.dome.uniforms;
    u.top.value = c(a.skyTop, b.skyTop);
    u.mid.value = c(a.skyMid, b.skyMid);
    u.low.value = c(a.skyLow, b.skyLow);
    u.aur.value = c(a.aurora, b.aurora);
    u.fogC.value = c(a.fog, b.fog);
    this.sky.clouds.uniforms.a.value = c(a.fog, b.fog);
    this.sky.clouds.uniforms.b.value = c(a.skyLow, b.skyLow);
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color = c(a.fog, b.fog);
    fog.density = lerp(a.fogDensity, b.fogDensity, k);
    shared.uRim.value.copy(c(a.hemiSky, b.hemiSky));
    this.env.sun.color = c(a.moon, b.moon);
    this.env.sun.intensity = lerp(a.moonIntensity, b.moonIntensity, k);
    for (const o of this.env.group.children) {
      if (!(o instanceof THREE.HemisphereLight)) continue;
      o.color = c(a.hemiSky, b.hemiSky);
      o.groundColor = c(a.hemiGround, b.hemiGround);
    }
  }

  ground(p: V3, up = 0) {
    return v(p.x, this.world.height(p.x, p.z) + up, p.z);
  }

  prop(name: string, p: V3, yaw: number, s = 1, glow = 1.5) {
    const { geometry, map } = staticMesh(name);
    const m = new THREE.Mesh(geometry, stylize(new THREE.MeshStandardMaterial({ map, roughness: 0.8 }), { glow, rim: 0.4 }));
    m.position.set(p.x, p.y, p.z);
    m.rotation.set(0, yaw, 0, "YXZ");
    m.scale.setScalar(s);
    m.castShadow = m.receiveShadow = true;
    this.scene.add(m);
    return m;
  }

  hero(cls: ClassId, weapon: WeaponId, p: V3, yaw: number, clip = "idle", skin?: SkinId) {
    const color = PLAYER_COLORS[["gunner", "runner", "stoker", "stargazer"].indexOf(cls)];
    const k = makeKeeper(color, true, cls, weapon, { skin });
    k.root.position.set(p.x, p.y, p.z);
    k.root.rotation.y = yaw;
    k.play(clip);
    this.scene.add(k.root, k.gun);
    this.heroes.push(k);
    return k;
  }
  /** Lifts the gun to the shoulder after the pose of this frame is known, and answers where its muzzle is. */
  aim(k: Keeper, pitch = 0) {
    const yaw = k.root.rotation.y;
    k.gun.rotation.set(pitch, yaw + Math.PI, 0, "YXZ");
    k.gun.scale.setScalar(1.25);
    k.gun.position.add(v(Math.sin(yaw) * 0.12, 0.16, Math.cos(yaw) * 0.12));
    return k.gun.position.clone().add(v(Math.sin(yaw) * 0.6, 0.08, Math.cos(yaw) * 0.6));
  }

  foe(id: number, type: EnemyId, p: V3, yaw: number, state: EnemyState = ES.move) {
    this.cast.set(id, { id, type, x: p.x, y: p.y, z: p.z, yaw, hp: 1, state, status: 0 });
  }
  kill(id: number) {
    this.cast.delete(id);
  }

  shoot(from: V3, to: V3, color: number, width = 0.09) {
    this.fx.beam(from, to, color, width, 0.12);
    this.fx.light(from, color, 34, 0.12);
    this.fx.burst(from, { n: 1, color: 0xffffff, color2: color, speed: 0, size: 0.9, life: 0.09, drag: 0, shape: SHAPE.glint });
    this.fx.burst(from, { n: 5, color, speed: 3, size: 0.12, life: 0.3, streak: 1 });
    this.fx.burst(to, { n: 9, color: 0xfff2d0, color2: color, speed: 8, size: 0.16, life: 0.35, streak: 1, gravity: 12 });
  }

  look(from: V3, to: V3, fov: number, roll = 0, shake = 0) {
    const n = (k: number) => Math.sin(this.t * 1.3 * k + k * 7) * 0.6 + Math.sin(this.t * 2.9 * k + k) * 0.4;
    const j = (k: number) => shake * (Math.sin(this.t * 61 * k) + Math.sin(this.t * 47 * k + 2)) * 0.5;
    this.camera.position.set(from.x + n(1) * 0.02 + j(1), from.y + n(1.3) * 0.02 + j(1.2), from.z + n(0.8) * 0.02);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(to.x, to.y, to.z);
    this.camera.rotateZ(roll + j(0.9) * 0.05);
    this.view.setFov(fov);
    this.camera.updateMatrixWorld();
  }

  /** Grows the grass and settles the haze before the first frame. */
  warm(p: V3) {
    for (let i = 0; i < 60; i++) this.env.update(v(p.x, p.y, p.z), v(p.x, p.y, p.z), 0);
  }

  step(dt: number, focus: V3) {
    this.t += dt;
    shared.uTime.value += dt;
    for (const k of this.heroes) k.update(dt);
    this.enemies.apply([...this.cast.values()].map((c) => ({ ...c })));
    this.enemies.update(dt);
    // The game follows the eye with grass, a film follows what it looks at.
    this.env.update(this.camera.position, v(focus.x, focus.y, focus.z), dt);
    this.fx.update(dt);
    this.view.setRipples(this.fx.ripples);
  }

  grade(k: Partial<Record<"uFlash" | "uDead" | "uWarm" | "uSpeed" | "uFocus" | "uSlow", number>>) {
    for (const n of ["uHurt", "uFlash", "uDead", "uWarm", "uSpeed", "uFocus", "uSlow"] as const) this.view.grade.put(n, clamp01((k as Record<string, number>)[n] ?? 0));
  }
}

/** Rails of tram number zero, laid through the air along a curve. */
export function rails(scene: THREE.Scene, curve: THREE.CatmullRomCurve3) {
  const len = curve.getLength();
  const brass = stylize(new THREE.MeshStandardMaterial({ color: 0xd19a4e, roughness: 0.35, metalness: 0.4, emissive: 0x7a4a18, emissiveIntensity: 0.55 }), { rim: 0.6 });
  const wood = stylize(new THREE.MeshStandardMaterial({ color: 0x3d3558, roughness: 0.9 }), { rim: 0.35 });
  const n = Math.round(len / 1.3);
  const ties = new THREE.InstancedMesh(new THREE.BoxGeometry(4.4, 0.22, 0.5), wood, n);
  const bars = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2, 0.24, 1.36), brass, n * 2);
  const o = new THREE.Object3D();
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const p = curve.getPointAt(u);
    const d = curve.getTangentAt(u);
    o.position.copy(p);
    o.lookAt(p.clone().add(d));
    o.updateMatrix();
    ties.setMatrixAt(i, o.matrix);
    for (const s of [-1, 1]) {
      const side = v(s * 1.45, 0.22, 0).applyQuaternion(o.quaternion);
      o.position.copy(p).add(side);
      o.updateMatrix();
      bars.setMatrixAt(i * 2 + (s > 0 ? 1 : 0), o.matrix);
    }
  }
  ties.frustumCulled = bars.frustumCulled = false;
  scene.add(ties, bars);
}
