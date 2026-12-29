import * as THREE from "three";
import { wrapAngle, type V3 } from "../../game/core/util";
import type { ClassId } from "../../game/data/classes";
import { WEAPONS } from "../../game/data/weapons";
import { handOf, makeRig, play, weaponMesh, type Rig } from "../../game/render/actors";
import { HEROES, type ArmId } from "../data";
import { HF, type HeroSnap } from "../protocol";

interface Figure {
  cls: ClassId;
  rig: Rig;
  hand: THREE.Object3D | null;
  guns: Map<ArmId, THREE.Mesh>;
  fireT: number;
  flash: number;
  fallen: boolean;
  /** Seconds since the hero fell. */
  downT: number;
}

/** The other heroes of the match. They carry no lights of their own: ten lamps would cost too much. */
export class Heroes {
  readonly group = new THREE.Group();
  private readonly list = new Map<number, Figure>();
  private readonly at = new THREE.Vector3();

  constructor(private readonly scene: THREE.Scene, private readonly shadow: boolean) {
    scene.add(this.group);
  }

  private figure(slot: number, cls: ClassId): Figure {
    const old = this.list.get(slot);
    if (old?.cls === cls) return old;
    if (old) this.remove(slot);
    const rig = makeRig(`c_${cls}`, 1.7, 1, this.shadow);
    rig.root.rotation.order = "YXZ";
    const f: Figure = { cls, rig, hand: handOf(rig), guns: new Map(), fireT: 0, flash: 0, fallen: false, downT: 9 };
    for (const id of HEROES[cls].arms) {
      const m = weaponMesh(id, false);
      m.castShadow = this.shadow;
      m.scale.setScalar(1.25);
      f.guns.set(id, m);
      this.group.add(m);
    }
    this.group.add(rig.root);
    this.list.set(slot, f);
    return f;
  }

  fired(slot: number) {
    const f = this.list.get(slot);
    if (f) f.fireT = 0.35;
  }
  hurt(slot: number) {
    const f = this.list.get(slot);
    if (f) f.flash = 1;
  }
  /** Where a hero's gun ends. */
  muzzle(h: HeroSnap, cls: ClassId): V3 {
    const arm = HEROES[cls].arms[h.flags & HF.arm2 ? 1 : 0];
    const reach = 0.5 + WEAPONS[arm].length * 0.6;
    return { x: h.x + Math.sin(h.yaw) * reach - Math.cos(h.yaw) * 0.3, y: h.y + 1.35, z: h.z + Math.cos(h.yaw) * reach + Math.sin(h.yaw) * 0.3 };
  }

  update(dt: number, heroes: readonly HeroSnap[], clsOf: (slot: number) => ClassId, me: number) {
    for (const h of heroes) {
      const cls = clsOf(h.slot);
      const f = this.figure(h.slot, cls);
      const dead = (h.flags & HF.dead) > 0;
      f.fireT -= dt;
      f.flash = Math.max(0, f.flash - dt * 7);
      if (dead && !f.fallen) f.downT = 0;
      f.fallen = dead;
      f.downT += dt;
      const shown = dead ? f.downT < 3 : h.slot !== me;
      const { root } = f.rig;
      root.visible = shown;
      for (const g of f.guns.values()) g.visible = false;
      if (!shown) continue;
      root.position.set(h.x, h.y - Math.max(0, f.downT - 2) * (dead ? 1.5 : 0), h.z);
      root.rotation.set(h.flags & HF.slide ? -0.55 : 0, h.yaw, 0);
      f.rig.uFx.value.set(f.flash, h.flags & HF.slow ? 0.45 : 0, h.flags & HF.burn ? 1 : 0, 0);
      const speed = Math.hypot(h.vx, h.vz);
      const back = speed > 1 && Math.abs(wrapAngle(Math.atan2(h.vx, h.vz) - h.yaw)) > 1.9;
      if (dead || h.flags & HF.stun) play(f.rig, "down", { once: true });
      else if (!(h.flags & HF.ground) && !(h.flags & HF.slide)) play(f.rig, "jump", { once: true });
      else if (speed > 1.2) play(f.rig, "run", { speed: (back ? -1 : 1) * Math.min(1.7, speed / 6.5) });
      else play(f.rig, f.fireT > 0 ? "shoot" : "idle");
      f.rig.mixer.update(dt);
      const gun = f.guns.get(HEROES[cls].arms[h.flags & HF.arm2 ? 1 : 0]);
      if (!gun || dead) continue;
      gun.visible = true;
      if (f.hand) f.hand.getWorldPosition(this.at);
      else this.at.set(h.x - Math.cos(h.yaw) * 0.35, h.y + 1.2, h.z + Math.sin(h.yaw) * 0.35);
      gun.position.set(this.at.x + Math.sin(h.yaw) * 0.18, this.at.y + 0.05, this.at.z + Math.cos(h.yaw) * 0.18);
      gun.rotation.set(h.pitch, h.yaw + Math.PI, 0, "YXZ");
    }
  }

  private remove(slot: number) {
    const f = this.list.get(slot);
    if (!f) return;
    this.list.delete(slot);
    this.group.remove(f.rig.root, ...f.guns.values());
    f.rig.mixer.stopAllAction();
    f.rig.root.traverse((o) => {
      if (o instanceof THREE.Mesh) (o.material as THREE.Material).dispose();
      if (o instanceof THREE.SkinnedMesh) o.skeleton.dispose();
    });
    for (const g of f.guns.values()) {
      g.geometry.dispose();
      (g.material as THREE.Material).dispose();
    }
  }
  dispose() {
    for (const k of [...this.list.keys()]) this.remove(k);
    this.scene.remove(this.group);
  }
}
