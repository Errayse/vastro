import * as THREE from "three";

/**
 * Things that wait off stage. A video card builds the shader of a thing when it is first drawn, and forgets it with the last material
 * that uses it. In the middle of a fight either one is a frozen picture, so one of each kind waits here and is drawn once,
 * with no size, before the player sees a new place.
 */
const waiting = new Set<THREE.Object3D>();

/** Hides a thing and keeps it ready. It must already hang in a scene and carry no lights: their number is a part of every shader. */
export function wait<T extends THREE.Object3D>(o: T): T {
  o.visible = false;
  waiting.add(o);
  return o;
}
export function leave(o: THREE.Object3D) {
  waiting.delete(o);
}

/** Shows everything that waits for as long as `draw` runs. */
export function rehearse(draw: () => void) {
  const shown: { o: THREE.Object3D; scale: THREE.Vector3 }[] = [];
  for (const o of waiting) {
    if (o.visible) continue;
    shown.push({ o, scale: o.scale.clone() });
    o.visible = true;
    o.scale.setScalar(0);
  }
  try {
    draw();
  } finally {
    for (const { o, scale } of shown) {
      o.visible = false;
      o.scale.copy(scale);
    }
  }
}
