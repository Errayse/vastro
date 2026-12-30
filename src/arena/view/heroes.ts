import * as THREE from "three";
import { clamp, wrapAngle, type V3 } from "../../game/core/util";
import type { ClassId } from "../../game/data/classes";
import { WEAPONS } from "../../game/data/weapons";
import { cooled, handOf, makeRig, play, settle, struckHeat, weaponMesh, type Push, type Rig } from "../../game/render/actors";
import { HEROES, type ArmId, type GunId } from "../data";
import { HF, type HeroSnap } from "../protocol";

interface Figure {
  cls: ClassId;
  rig: Rig;
  hand: THREE.Object3D | null;
  blade: THREE.Mesh;
  /** The swing under way: time since it began, how long it takes, from which side. */
  swingT: number;
  swingDur: number;
  swingSide: number;
  swingBig: number;
  guardK: number;
  flash: number;
  heat: number;
  /** The blow that still runs through the body. */
  push: Push;
  fallen: boolean;
  /** Seconds since the hero fell. */
  downT: number;
}

/** The other heroes of the match. They carry no lights of their own: ten lamps would cost too much. */
export class Heroes {
  readonly group = new THREE.Group();
  private readonly list = new Map<number, Figure>();
  private readonly at = new THREE.Vector3();
  private readonly tip = new THREE.Quaternion();

  constructor(private readonly scene: THREE.Scene, private readonly shadow: boolean) {
    scene.add(this.group);
  }

  private figure(slot: number, cls: ClassId): Figure {
    const old = this.list.get(slot);
    if (old?.cls === cls) return old;
    if (old) this.remove(slot);
    const rig = makeRig(`c_${cls}`, 1.7, 1, this.shadow);
    rig.root.rotation.order = "YXZ";
    // The hilt is in the hand, so the blade turns around its end.
    const id = HEROES[cls].arm;
    const blade = weaponMesh(id, false);
    const back = WEAPONS[id].length * 0.36;
    blade.geometry.translate(0, 0, -back);
    for (const c of blade.children) c.position.z -= back;
    blade.castShadow = this.shadow;
    blade.scale.setScalar(1.35);
    this.group.add(blade);
    const f: Figure = { cls, rig, hand: handOf(rig), blade, swingT: 9, swingDur: 0.3, swingSide: 1, swingBig: 0, guardK: 0, flash: 0, heat: 0, push: { x: 0, z: 0, vx: 0, vz: 0 }, fallen: false, downT: 9 };
    this.group.add(rig.root);
    this.list.set(slot, f);
    return f;
  }

  swung(slot: number, step: number, heavy: boolean, gap: number) {
    const f = this.list.get(slot);
    if (!f) return;
    f.swingT = 0;
    f.swingDur = Math.min(0.5, gap * 0.9);
    f.swingSide = step % 2 ? 1 : -1;
    f.swingBig = heavy || step === 2 ? 1 : 0;
  }
  /** A hit from the side `d` looks away from. */
  hurt(slot: number, d: { x: number; z: number }, power: number) {
    const f = this.list.get(slot);
    if (!f) return;
    f.flash = 1;
    f.heat = Math.max(f.heat, struckHeat(power));
    const l = Math.hypot(d.x, d.z) || 1;
    f.push.vx = clamp(f.push.vx + (d.x / l) * 5 * power, -7, 7);
    f.push.vz = clamp(f.push.vz + (d.z / l) * 5 * power, -7, 7);
  }
  /** Where a weapon in a hero's hands ends. */
  muzzle(h: HeroSnap, arm: ArmId | GunId): V3 {
    const reach = 0.5 + WEAPONS[arm].length * 0.6;
    return { x: h.x + Math.sin(h.yaw) * reach - Math.cos(h.yaw) * 0.3, y: h.y + 1.35, z: h.z + Math.cos(h.yaw) * reach + Math.sin(h.yaw) * 0.3 };
  }

  update(dt: number, heroes: readonly HeroSnap[], clsOf: (slot: number) => ClassId, me: number) {
    for (const h of heroes) {
      const cls = clsOf(h.slot);
      const f = this.figure(h.slot, cls);
      const dead = (h.flags & HF.dead) > 0;
      f.swingT += dt;
      f.guardK += ((h.flags & HF.guard ? 1 : 0) - f.guardK) * Math.min(1, dt * 16);
      f.flash = Math.max(0, f.flash - dt * 7);
      f.heat = cooled(f.heat, dt);
      settle(f.push, dt);
      if (dead && !f.fallen) f.downT = 0;
      f.fallen = dead;
      f.downT += dt;
      const shown = dead ? f.downT < 3 : h.slot !== me;
      const { root } = f.rig;
      root.visible = shown;
      f.blade.visible = false;
      if (!shown) continue;
      root.position.set(h.x, h.y - Math.max(0, f.downT - 2) * (dead ? 1.5 : 0), h.z);
      root.rotation.set(h.flags & HF.slide ? -0.55 : 0, h.yaw, 0);
      f.rig.uFx.value.set(f.flash, h.flags & HF.slow ? 0.45 : 0, h.flags & HF.burn ? 1 : 0, f.heat);
      const speed = Math.hypot(h.vx, h.vz);
      const back = speed > 1 && Math.abs(wrapAngle(Math.atan2(h.vx, h.vz) - h.yaw)) > 1.9;
      if (dead || h.flags & HF.stun) play(f.rig, "down", { once: true });
      else if (!(h.flags & HF.ground) && !(h.flags & HF.slide)) play(f.rig, "jump", { once: true });
      else if (speed > 1.2) play(f.rig, "run", { speed: (back ? -1 : 1) * Math.min(1.7, speed / 6.5) });
      else play(f.rig, f.swingT < f.swingDur || f.guardK > 0.5 || h.flags & HF.wind ? "shoot" : "idle");
      f.rig.mixer.update(dt);
      if (dead) continue;
      const { blade } = f;
      blade.visible = true;
      // The whole body goes into the blow: it turns with the blade and leans in.
      const t = Math.min(1, f.swingT / f.swingDur);
      const cut = t >= 1 ? 0 : t < 0.45 ? 1 - (1 - t / 0.45) ** 2 : 1 - ((t - 0.45) / 0.55) ** 2;
      const turn = t >= 1 ? 0 : f.swingSide * (1 - 2 * Math.min(1, t / 0.6));
      const wind = h.flags & HF.wind ? 1 : 0;
      root.rotation.y = h.yaw + turn * 0.5 * cut;
      if (cut > 0) root.rotation.x = 0.16 * cut + 0.12 * f.swingBig * cut;
      if (Math.abs(f.push.x) + Math.abs(f.push.z) > 0.002) {
        const lean = Math.hypot(f.push.x, f.push.z);
        root.quaternion.premultiply(this.tip.setFromAxisAngle(this.at.set(f.push.z / lean, 0, -f.push.x / lean), lean * 1.2));
        root.position.x += f.push.x * 0.3;
        root.position.z += f.push.z * 0.3;
        root.updateMatrixWorld();
      }
      if (f.hand) f.hand.getWorldPosition(this.at);
      else this.at.set(h.x - Math.cos(h.yaw) * 0.35, h.y + 1.2, h.z + Math.sin(h.yaw) * 0.35);
      const g = f.guardK;
      const away = 0.12 + 0.35 * cut;
      blade.position.set(this.at.x + Math.sin(h.yaw) * away, this.at.y + 0.05 + 0.25 * g + 0.45 * wind, this.at.z + Math.cos(h.yaw) * away);
      blade.rotation.set(h.pitch * cut + 0.9 * (1 - cut) * (1 - g) + wind * 0.9 - 0.5 * f.swingBig * cut, h.yaw + Math.PI + turn * 1.5 + g * 1.25, g * 0.5 - turn * 0.5, "YXZ");
    }
  }

  private remove(slot: number) {
    const f = this.list.get(slot);
    if (!f) return;
    this.list.delete(slot);
    this.group.remove(f.rig.root, f.blade);
    f.rig.mixer.stopAllAction();
    f.rig.root.traverse((o) => {
      if (o instanceof THREE.Mesh) (o.material as THREE.Material).dispose();
      if (o instanceof THREE.SkinnedMesh) o.skeleton.dispose();
    });
    f.blade.geometry.dispose();
    (f.blade.material as THREE.Material).dispose();
  }
  dispose() {
    for (const k of [...this.list.keys()]) this.remove(k);
    this.scene.remove(this.group);
  }
}
