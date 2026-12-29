import * as THREE from "three";
import { FIT_BY_ID, FIT_SLOTS, skinOf, type FitSlot, type GunGear, type SkinId } from "../data/gear";
import { WEAPONS, type WeaponId } from "../data/weapons";
import type { StyleOptions } from "./materials";

/** The colours of a skin for `stylize`; nothing when the painted ones stay. */
export const skinStyle = (id: SkinId | undefined): Pick<StyleOptions, "tones"> => {
  const { tones } = skinOf(id);
  return tones ? { tones } : {};
};

const metal = (color: number, glow = 0) => new THREE.MeshStandardMaterial({ color, roughness: 0.38, metalness: 0.45, emissive: color, emissiveIntensity: glow });
const BRASS = 0xc79a5b;

function part(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  return m;
}
/** A tube along the barrel, centred on the origin. */
const tube = (r0: number, r1: number, l: number, sides = 14, open = false) => new THREE.CylinderGeometry(r0, r1, l, sides, 1, open).rotateX(-Math.PI / 2);

/** Origin of every part is where it touches the weapon. */
function build(slot: FitSlot, id: string, color: number): THREE.Group {
  const g = new THREE.Group();
  const main = metal(color);
  const brass = metal(BRASS);
  if (slot === "barrel") {
    if (id === "long") g.add(part(tube(0.02, 0.024, 0.2), main, 0, 0, -0.09), part(tube(0.029, 0.029, 0.018), brass, 0, 0, -0.18), part(tube(0.031, 0.031, 0.022), brass, 0, 0, -0.01));
    else if (id === "heavy") g.add(part(tube(0.042, 0.046, 0.13, 8), main, 0, 0, -0.045), part(tube(0.05, 0.05, 0.016, 8), brass, 0, 0, -0.1), part(tube(0.05, 0.05, 0.016, 8), brass, 0, 0, 0.01));
    else {
      g.add(part(tube(0.034, 0.03, 0.09, 6), main, 0, 0, -0.03));
      for (const z of [-0.055, -0.03, -0.005]) g.add(part(new THREE.BoxGeometry(0.084, 0.012, 0.01), metal(0x2a2f45), 0, 0, z));
    }
  } else if (slot === "sight") {
    const glass = metal(color, 1.6);
    g.add(part(new THREE.BoxGeometry(0.018, 0.03, 0.05), brass, 0, 0.012, 0));
    if (id === "lens") g.add(part(new THREE.TorusGeometry(0.03, 0.006, 8, 22), brass, 0, 0.055, 0), part(new THREE.CircleGeometry(0.027, 20), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }), 0, 0.055, 0));
    else if (id === "needle_eye") g.add(part(new THREE.TorusGeometry(0.02, 0.005, 6, 4).rotateZ(Math.PI / 4), glass, 0, 0.052, 0), part(new THREE.ConeGeometry(0.006, 0.03, 6), brass, 0, 0.034, 0));
    else g.add(part(tube(0.017, 0.022, 0.14), brass, 0, 0.045, 0), part(tube(0.0255, 0.0255, 0.014), main, 0, 0.045, 0.065), part(tube(0.0165, 0.0165, 0.004), glass, 0, 0.045, -0.071));
  } else if (slot === "mag") {
    if (id === "bigdrum") g.add(part(new THREE.CylinderGeometry(0.058, 0.058, 0.05, 18).rotateZ(Math.PI / 2), main, 0, -0.045, 0), part(new THREE.CylinderGeometry(0.022, 0.022, 0.058, 10).rotateZ(Math.PI / 2), metal(0x2a2f45), 0, -0.045, 0));
    else if (id === "latch") g.add(part(new THREE.BoxGeometry(0.034, 0.07, 0.05), metal(0x3a4266), 0, -0.03, 0), part(new THREE.BoxGeometry(0.042, 0.012, 0.058), metal(color, 0.7), 0, -0.05, 0));
    else for (let i = 0; i < 5; i++) g.add(part(new THREE.TorusGeometry(0.02, 0.005, 6, 14).rotateX(Math.PI / 2), main, 0, -0.012 - i * 0.014, 0));
  } else {
    g.add(part(new THREE.OctahedronGeometry(0.021, 0), metal(color, 2.4), 0.012, 0, 0), part(new THREE.TorusGeometry(0.026, 0.005, 6, 16).rotateY(Math.PI / 2), brass, 0.004, 0, 0));
  }
  return g;
}

/** Hangs what the bench made onto a weapon. The places are felt out on the model, so every gun and any later one gets them. */
export function dressGun(gun: THREE.Mesh, id: WeaponId, gear?: GunGear) {
  if (!gear) return;
  gun.geometry.computeBoundingBox();
  const box = gun.geometry.boundingBox as THREE.Box3;
  const len = WEAPONS[id].length;
  const probe = new THREE.Mesh(gun.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const ray = new THREE.Raycaster();
  const touch = (from: THREE.Vector3, to: THREE.Vector3) => {
    ray.set(from, to);
    return ray.intersectObject(probe)[0]?.point ?? null;
  };
  // The bore: the middle of whatever stands closest to the muzzle.
  const front = new THREE.Vector3();
  const pos = gun.geometry.getAttribute("position");
  let n = 0;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getZ(i) > box.min.z + len * 0.06) continue;
    front.x += pos.getX(i);
    front.y += pos.getY(i);
    n++;
  }
  front.divideScalar(Math.max(1, n)).setZ(box.min.z);
  for (const slot of FIT_SLOTS) {
    const f = FIT_BY_ID.get(gear.fit[slot] as never);
    if (!f) continue;
    const m = build(slot, f.id, f.color);
    if (slot === "barrel") m.position.copy(front);
    else if (slot === "sight") m.position.copy(touch(new THREE.Vector3(0, box.max.y + 1, len * 0.06), new THREE.Vector3(0, -1, 0)) ?? new THREE.Vector3(0, box.max.y, 0));
    else if (slot === "mag") m.position.copy(touch(new THREE.Vector3(0, box.min.y - 1, -len * 0.16), new THREE.Vector3(0, 1, 0)) ?? new THREE.Vector3(0, 0, -len * 0.16));
    else {
      // On the side the player sees.
      m.position.copy(touch(new THREE.Vector3(box.min.x - 1, front.y * 0.5, len * 0.02), new THREE.Vector3(1, 0, 0)) ?? new THREE.Vector3(box.min.x, 0, 0));
      m.rotation.y = Math.PI;
    }
    m.scale.setScalar(Math.min(1.35, Math.max(0.85, len / 0.62)));
    gun.add(m);
  }
  probe.material.dispose();
}

export function disposeGun(gun: THREE.Mesh) {
  gun.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.geometry.dispose();
    (o.material as THREE.Material).dispose();
  });
}
