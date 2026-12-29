import * as THREE from "three";
import type { V3 } from "../core/util";
import type { Eye } from "./dress";

/** How far the weapon is raised to the eye, 0 to 1, and what the eye looks through. */
export interface Aiming {
  k: number;
  eye: Eye["kind"];
}
/** Share of the ordinary view that is left when the weapon is at the eye. */
const ZOOM: Record<Eye["kind"], number> = { iron: 0.82, window: 0.72, scope: 0.4 };

const scale = (a: Aiming) => 1 + (ZOOM[a.eye] - 1) * a.k;
/** The field of view through a sight. */
export const zoomed = (fov: number, a: Aiming) => (a.k <= 0 ? fov : (Math.atan(Math.tan((fov * Math.PI) / 360) * scale(a)) * 360) / Math.PI);
/** The mouse slows down with the picture, so that the hand moves the same way over the target. */
export const slowed = (sensitivity: number, a: Aiming) => sensitivity * scale(a);
/** What aiming leaves of the scatter. */
export const steadied = (a: Aiming) => 1 - 0.62 * a.k;

const v = new THREE.Vector3();
/** Where a direction from the eye lies on the screen, from -1 to 1. */
export function onScreen(cam: THREE.PerspectiveCamera, d: V3) {
  v.set(d.x, d.y, d.z).transformDirection(cam.matrixWorldInverse);
  const t = Math.tan((cam.fov * Math.PI) / 360);
  const z = Math.max(0.01, -v.z);
  return { x: v.x / z / t / cam.aspect, y: v.y / z / t };
}
