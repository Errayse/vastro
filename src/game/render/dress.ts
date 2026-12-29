import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { FIT_BY_ID, skinOf, slotsOf, type FitSlot, type GunGear, type SkinId } from "../data/gear";
import { WEAPONS, type WeaponId } from "../data/weapons";
import type { StyleOptions } from "./materials";

/** The colours of a skin for `stylize`; nothing when the painted ones stay. */
export const skinStyle = (id: SkinId | undefined): Pick<StyleOptions, "tones"> => {
  const { tones } = skinOf(id);
  return tones ? { tones } : {};
};

const metal = (color: number, glow = 0) => new THREE.MeshStandardMaterial({ color, roughness: glow ? 0.25 : 0.32, metalness: glow ? 0.2 : 0.88, emissive: color, emissiveIntensity: glow });
const BRASS = 0xc79a5b;
const STEEL = 0x4a5270;

/** Where the shots go on the screen, from -1 to 1, and the shape of the screen. */
export const aimUniforms = { uAim: { value: new THREE.Vector2() }, uAspect: { value: 16 / 9 }, uDot: { value: new THREE.Color(0xff3226) }, uLive: { value: 0 } };
/**
 * The window of a reflex sight. Its dot is drawn where the bullet will go, not on the glass:
 * the housing may jump with the shot, the dot stays on the target and is seen only through the window.
 */
function reflex(r: number, tint: number, ring: boolean) {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { ...aimUniforms, uTint: { value: new THREE.Color(tint) } },
    vertexShader: "varying vec4 vC; varying vec2 vU; void main(){ vU = uv * 2.0 - 1.0; vC = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = vC; }",
    fragmentShader: `varying vec4 vC; varying vec2 vU; uniform vec2 uAim; uniform vec3 uTint, uDot; uniform float uAspect, uLive;
      void main(){ float edge = length(vU); vec2 p = (vC.xy / vC.w - uAim) * vec2(uAspect, 1.0); float d = length(p);
        float w = fwidth(d) + 0.0004;
        float dot = smoothstep(0.0062 + w, 0.0062 - w, d); float halo = exp(-d * d * 5200.0) * 0.4;
        float hoop = ${ring ? "smoothstep(0.0028 + w, 0.0028 - w, abs(d - 0.05)) * 0.5" : "0.0"};
        float light = (dot * 2.6 + halo + hoop) * uLive * smoothstep(1.0, 0.94, edge);
        // The coating shows only near the rim, the middle stays clear.
        float coat = 0.035 + 0.3 * smoothstep(0.6, 1.0, edge) + 0.08 * smoothstep(0.35, 0.0, abs(vU.x + vU.y - 0.75));
        gl_FragColor = vec4(uTint * coat * 0.45 + uDot * light, clamp(coat + light, 0.0, 1.0)); }`,
  });
  return new THREE.Mesh(new THREE.CircleGeometry(r, 40), mat);
}

/** The point the eye looks through, in the metres of the weapon. */
export interface Eye {
  y: number;
  z: number;
  /** A telescope fills the whole view, a window is looked through, bare iron only guides the eye. */
  kind: "scope" | "window" | "iron";
}

function part(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  return m;
}
/** A body turned on a lathe along the barrel. Points are [distance forward, radius]; every edge given twice stays sharp. */
function turned(points: readonly (readonly [number, number])[], sides = 28) {
  const g = new THREE.LatheGeometry(points.map(([z, r]) => new THREE.Vector2(Math.max(r, 0.0001), z)), sides);
  return g.rotateX(-Math.PI / 2);
}
/** A band with rounded lips. */
const band = (z: number, r: number, w: number): [number, number][] => [[z, r * 0.9], [z + w * 0.12, r], [z + w * 0.35, r * 1.02], [z + w * 0.65, r * 1.02], [z + w * 0.88, r], [z + w, r * 0.9]];
/** Height of the axis of each sight over the rail. */
const AXIS = { lens: 0.058, needle_eye: 0.056, spyglass: 0.047 } as const;
const slab = (w: number, h: number, d: number, round = 0.004) => new RoundedBoxGeometry(w, h, d, 3, Math.min(round, w / 2.1, h / 2.1, d / 2.1));
/** Small screws around a ring. */
function screws(g: THREE.Group, n: number, r: number, z: number, mat: THREE.Material) {
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * Math.PI * 2;
    const m = part(new THREE.SphereGeometry(0.0034, 8, 6), mat, Math.cos(a) * r, Math.sin(a) * r, z);
    g.add(m);
  }
}

/** Origin of every part is where it touches the weapon. */
function build(slot: FitSlot, id: string, color: number): THREE.Group {
  const g = new THREE.Group();
  const main = metal(color);
  const brass = metal(BRASS);
  const steel = metal(STEEL);
  const bore = new THREE.MeshStandardMaterial({ color: 0x08080c, roughness: 0.9 });
  if (slot === "barrel") {
    if (id === "long") {
      g.add(part(turned([[-0.012, 0.024], ...band(-0.01, 0.031, 0.022), [0.014, 0.0245], [0.06, 0.0215], [0.062, 0.0235], [0.068, 0.0235], [0.07, 0.0212], [0.12, 0.0202], [0.122, 0.0222], [0.128, 0.0222], [0.13, 0.02], [0.168, 0.0195]]), main));
      g.add(part(turned([...band(0.166, 0.029, 0.026), [0.192, 0.017], [0.176, 0.014]]), brass), part(turned([[0.178, 0.0001], [0.178, 0.0142]]), bore));
      // A blade of a foresight.
      g.add(part(slab(0.005, 0.014, 0.018, 0.002), brass, 0, 0.033, -0.178));
      screws(g, 6, 0.031, -0.001, steel);
    } else if (id === "heavy") {
      g.add(part(turned([[-0.02, 0.04], [-0.014, 0.047], [0.004, 0.05], [0.012, 0.044], [0.05, 0.0425], [0.058, 0.047], [0.088, 0.0475], [0.096, 0.043], [0.102, 0.05], [0.114, 0.0515], [0.122, 0.047], [0.122, 0.034], [0.1, 0.029]], 8), main));
      g.add(part(turned([[0.1, 0.0001], [0.1, 0.03]]), bore), part(turned(band(0.018, 0.0465, 0.012)), brass), part(turned(band(0.036, 0.0465, 0.012)), brass));
      screws(g, 8, 0.0475, -0.073, brass);
    } else {
      g.add(part(turned([[-0.01, 0.03], [0, 0.034], [0.012, 0.0355], [0.066, 0.0345], [0.076, 0.031], [0.076, 0.02], [0.05, 0.018]], 6), main), part(turned([[0.052, 0.0001], [0.052, 0.019]]), bore));
      // Slits on both sides let the blast out sideways.
      for (const z of [-0.052, -0.034, -0.016]) for (const x of [-1, 1]) g.add(part(slab(0.012, 0.026, 0.008, 0.003), bore, x * 0.0295, 0, z), part(slab(0.004, 0.032, 0.003, 0.001), brass, x * 0.036, 0, z - 0.0065));
    }
  } else if (slot === "sight") {
    const glass = metal(color, 1.6);
    // A rail with a clamp and two knobs.
    g.add(part(slab(0.02, 0.012, 0.062), steel, 0, 0.005, 0), part(slab(0.012, 0.022, 0.034), brass, 0, 0.02, 0));
    for (const z of [-0.018, 0.018]) g.add(part(new THREE.CylinderGeometry(0.005, 0.005, 0.03, 10).rotateZ(Math.PI / 2), brass, 0, 0.006, z));
    if (id === "lens") {
      g.add(part(new THREE.TorusGeometry(0.03, 0.0055, 12, 40), brass, 0, 0.058, 0), part(new THREE.TorusGeometry(0.0262, 0.002, 8, 36), steel, 0, 0.058, 0.004));
      const window = reflex(0.0268, color, true);
      window.position.set(0, 0.058, 0.001);
      // The lamp that throws the dot onto the glass.
      g.add(window, part(slab(0.012, 0.01, 0.02, 0.003), steel, 0, 0.0245, 0.02), part(new THREE.SphereGeometry(0.0024, 8, 6), metal(0xff4a34, 2), 0, 0.03, 0.014));
      for (let i = 0; i < 4; i++) g.add(part(new THREE.SphereGeometry(0.0038, 8, 6), steel, Math.cos((i + 0.5) * (Math.PI / 2)) * 0.034, 0.058 + Math.sin((i + 0.5) * (Math.PI / 2)) * 0.034, 0));
    } else if (id === "needle_eye") {
      g.add(part(new THREE.TorusGeometry(0.021, 0.0042, 10, 4).rotateZ(Math.PI / 4), glass, 0, 0.056, 0), part(new THREE.TorusGeometry(0.027, 0.0026, 8, 4).rotateZ(Math.PI / 4), brass, 0, 0.056, 0));
      const window = reflex(0.0185, color, false);
      window.position.set(0, 0.056, 0.001);
      g.add(part(new THREE.ConeGeometry(0.0045, 0.022, 10), brass, 0, 0.034, 0), window);
    } else {
      g.add(part(turned([[-0.07, 0.0145], [-0.07, 0.024], [-0.06, 0.0255], [-0.048, 0.0235], [-0.04, 0.0175], [-0.012, 0.0165], [-0.01, 0.02], [0.012, 0.02], [0.014, 0.0165], [0.04, 0.0175], [0.05, 0.0225], [0.064, 0.024], [0.072, 0.0225], [0.072, 0.0165]]), brass, 0, 0.047, 0));
      g.add(part(turned(band(-0.028, 0.0205, 0.01)), main, 0, 0.047, 0), part(turned(band(0.022, 0.0205, 0.01)), main, 0, 0.047, 0), part(turned([[0.07, 0.0001], [0.0685, 0.017]]), glass, 0, 0.047, 0), part(turned([[-0.069, 0.0001], [-0.068, 0.0165]]), new THREE.MeshPhysicalMaterial({ color: 0x182840, roughness: 0.04, clearcoat: 1 }), 0, 0.047, 0));
      g.add(part(new THREE.CylinderGeometry(0.008, 0.009, 0.012, 14), steel, 0, 0.071, 0), part(new THREE.CylinderGeometry(0.008, 0.009, 0.012, 14).rotateZ(-Math.PI / 2), steel, 0.024, 0.047, 0));
    }
  } else if (slot === "mag") {
    if (id === "bigdrum") {
      const drum = new THREE.Group();
      drum.add(part(turned([[-0.028, 0.0001], [-0.028, 0.012], [-0.03, 0.014], [-0.03, 0.02], [-0.026, 0.024], [-0.025, 0.05], [-0.02, 0.057], [-0.008, 0.059], [0.008, 0.059], [0.02, 0.057], [0.025, 0.05], [0.026, 0.024], [0.03, 0.02], [0.03, 0.0001]], 36), main));
      drum.add(part(turned(band(-0.005, 0.0605, 0.01)), brass));
      for (const z of [-0.026, 0.026]) for (let i = 0; i < 8; i++) drum.add(part(new THREE.SphereGeometry(0.004, 8, 6), brass, Math.cos((i / 8) * Math.PI * 2) * 0.039, Math.sin((i / 8) * Math.PI * 2) * 0.039, z));
      drum.rotation.y = Math.PI / 2;
      drum.position.y = -0.047;
      g.add(drum, part(slab(0.026, 0.02, 0.04), steel, 0, 0, 0));
    } else if (id === "latch") {
      g.add(part(slab(0.034, 0.074, 0.05, 0.007), steel, 0, -0.03, 0), part(slab(0.041, 0.012, 0.057, 0.005), brass, 0, -0.064, 0), part(slab(0.04, 0.008, 0.056), metal(color, 0.7), 0, -0.047, 0));
      for (const x of [-1, 1]) for (const y of [-0.012, -0.022, -0.032]) g.add(part(slab(0.003, 0.004, 0.032, 0.0014), brass, x * 0.0175, y, 0));
      g.add(part(slab(0.012, 0.024, 0.008, 0.003), brass, 0, -0.012, -0.029));
    } else {
      const coil = Array.from({ length: 121 }, (_, i) => new THREE.Vector3(Math.cos((i / 24) * Math.PI * 2) * 0.02, -0.006 - (i / 120) * 0.066, Math.sin((i / 24) * Math.PI * 2) * 0.02));
      g.add(part(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coil), 140, 0.0042, 8), main), part(new THREE.CylinderGeometry(0.009, 0.009, 0.07, 14), metal(color, 0.5), 0, -0.038, 0));
      g.add(part(new THREE.CylinderGeometry(0.024, 0.026, 0.008, 22), brass, 0, -0.002, 0), part(new THREE.CylinderGeometry(0.026, 0.022, 0.009, 22), brass, 0, -0.076, 0));
    }
  } else {
    // The heart: a cut stone in a claw setting.
    g.add(part(new THREE.IcosahedronGeometry(0.019, 0).scale(0.75, 1.1, 1), metal(color, 2.4), 0.013, 0, 0), part(new THREE.TorusGeometry(0.0255, 0.0045, 10, 32).rotateY(Math.PI / 2), brass, 0.004, 0, 0), part(new THREE.TorusGeometry(0.031, 0.002, 8, 32).rotateY(Math.PI / 2), steel, 0.002, 0, 0));
    for (let i = 0; i < 4; i++) {
      const a = (i + 0.5) * (Math.PI / 2);
      const claw = part(new THREE.ConeGeometry(0.0035, 0.02, 8), brass, 0.013, Math.cos(a) * 0.02, Math.sin(a) * 0.02);
      claw.rotation.set(a, 0, 0.5);
      g.add(claw);
    }
  }
  return g;
}

/** The highest point over the middle line, between two distances from the middle: nothing may stand in front of the eye. */
function crest(gun: THREE.Mesh, from: number, to: number, half = 0.03) {
  const pos = gun.geometry.getAttribute("position");
  let top = -Infinity;
  for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getX(i)) < half && pos.getZ(i) >= from && pos.getZ(i) <= to) top = Math.max(top, pos.getY(i));
  return top;
}
/** Where to look along a weapon that has no sight on it. */
export function ironEye(gun: THREE.Mesh, id: WeaponId): Eye {
  const len = WEAPONS[id].length;
  return { y: crest(gun, -len, len * 0.3) + 0.014, z: len * 0.1, kind: "iron" };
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
  for (const slot of slotsOf(id)) {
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
    const size = Math.min(1.35, Math.max(0.85, len / 0.62));
    m.scale.setScalar(size);
    if (slot === "sight") {
      const axis = AXIS[f.id as keyof typeof AXIS] ?? 0.055;
      // Chimneys and spools in front would hide the target, so the mount grows until the eye sees over them.
      const low = m.position.y + (axis - 0.03) * size;
      const lift = Math.max(0, crest(gun, -len, m.position.z - 0.035 * size) - low);
      if (lift > 0.004) m.add(part(slab(0.012, lift / size + 0.008, 0.026), metal(STEEL), 0, -lift / size / 2 + 0.002, 0), part(slab(0.022, 0.008, 0.05), metal(BRASS), 0, -lift / size, 0));
      m.position.y += lift;
      gun.userData.eye = { y: m.position.y + axis * size, z: m.position.z, kind: f.id === "spyglass" ? "scope" : "window" } satisfies Eye;
    }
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
