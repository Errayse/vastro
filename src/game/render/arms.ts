import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { ClassId } from "../data/classes";
import type { SkinId } from "../data/gear";
import { skinStyle } from "./dress";
import { stylize } from "./materials";

/** Bones of one arm: shoulder, forearm, hand, four fingers and a thumb of three bones each. */
const UPPER = 0;
const FORE = 1;
const HAND = 2;
const FINGER = 3;
const THUMB = 15;
const BONES = 18;

/** How a hand is closed: three bends for each finger from the index on, and the thumb: turn in, lift, two bends. */
export interface Grip {
  f: readonly (readonly [number, number, number])[];
  t: readonly [number, number, number, number];
  spread: number;
}
const same = (a: number, b: number, c: number, spread: number, t: Grip["t"]): Grip => ({ f: [[a, b, c], [a, b, c], [a, b, c], [a, b, c]], t, spread });
export const GRIPS = {
  /** Around a handle, the index finger on the trigger. */
  trigger: { f: [[0.45, 0.95, 0.45], [1.15, 1.35, 0.7], [1.2, 1.38, 0.72], [1.25, 1.4, 0.75]], t: [0.55, -0.35, 0.5, 0.45], spread: 0 } as Grip,
  fist: same(1.15, 1.38, 0.72, 0, [0.75, -0.5, 0.6, 0.6]),
  under: { f: [[0.5, 0.72, 0.4], [0.48, 0.72, 0.42], [0.5, 0.74, 0.42], [0.56, 0.76, 0.42]], t: [0.1, 0.1, 0.25, 0.2], spread: 0.08 } as Grip,
  cup: { f: [[0.95, 0.95, 0.5], [0.98, 0.98, 0.5], [1, 1, 0.5], [1.05, 1, 0.5]], t: [0.35, -0.3, 0.3, 0.3], spread: 0 } as Grip,
  loose: { f: [[0.3, 0.45, 0.25], [0.42, 0.55, 0.3], [0.52, 0.62, 0.35], [0.6, 0.7, 0.4]], t: [0.15, 0, 0.2, 0.2], spread: 0.05 } as Grip,
  /** Spread wide around a spell. */
  open: { f: [[-0.05, 0.3, 0.2], [-0.12, 0.25, 0.18], [-0.05, 0.3, 0.2], [0.05, 0.4, 0.25]], t: [-0.35, 0.3, 0.1, 0.1], spread: 0.3 } as Grip,
  pinch: { f: [[0.75, 0.8, 0.4], [0.8, 0.85, 0.45], [0.95, 0.95, 0.5], [1.05, 1, 0.55]], t: [0.5, -0.1, 0.35, 0.3], spread: 0 } as Grip,
} satisfies Record<string, Grip>;

interface Look {
  /** Size of the hand against that of the doll. */
  size: number;
  /** Roundness of the shapes: 2 is an ellipse, more is a box. */
  square: number;
  skin: number;
  joint: number;
  /** A glove over the palm, and over the first bones of the fingers. */
  glove?: number;
  fingers?: number;
  sleeve: "cuff" | "wrap" | "gauntlet" | "robe";
  cloth: number;
  trim: number;
}
const PORCELAIN = 0xe9e2d8;
const BRASS = 0xb8813c;
const LOOKS: Record<ClassId, Look> = {
  gunner: { size: 1, square: 2.6, skin: PORCELAIN, joint: BRASS, sleeve: "cuff", cloth: 0x6a3420, trim: 0x3e1c12 },
  runner: { size: 0.93, square: 2.5, skin: 0xe6d9cf, joint: 0xa89a90, glove: 0x4c2c22, fingers: 0x4c2c22, sleeve: "wrap", cloth: 0x4c2c22, trim: BRASS },
  stoker: { size: 1.2, square: 4.6, skin: 0x47424a, joint: 0x2a262d, sleeve: "gauntlet", cloth: 0x4b444b, trim: 0x6d6670 },
  stargazer: { size: 0.93, square: 2.4, skin: 0xc3bfe2, joint: BRASS, sleeve: "robe", cloth: 0x3a2366, trim: 0xb48a4a },
};

/** A cross-section: place along -z, half height, half thickness and a shift of the middle. */
type Ring = readonly [z: number, h: number, w: number, ox?: number, oy?: number];

/** A closed skin over cross-sections, painted in one colour that darkens toward `dim`. */
function loft(rings: readonly Ring[], square: number, color: number, bone: number, sides = 14, dim: (i: number) => number = () => 1): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color(color);
  rings.forEach(([z, h, w, ox = 0, oy = 0], i) => {
    const k = dim(i);
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const r = (Math.abs(Math.cos(a)) ** square + Math.abs(Math.sin(a)) ** square) ** (-1 / square);
      pos.push(Math.cos(a) * r * w + ox, Math.sin(a) * r * h + oy, -z);
      col.push(c.r * k, c.g * k, c.b * k);
    }
  });
  for (let i = 0; i + 1 < rings.length; i++) {
    for (let s = 0; s < sides; s++) {
      const a = i * sides + s;
      const b = i * sides + ((s + 1) % sides);
      idx.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }
  for (const [i, turn] of [[0, 1], [rings.length - 1, 0]] as const) {
    const [z, , , ox = 0, oy = 0] = rings[i];
    const mid = pos.length / 3;
    const k = dim(i);
    pos.push(ox, oy, -z);
    col.push(c.r * k, c.g * k, c.b * k);
    for (let s = 0; s < sides; s++) {
      const a = i * sides + s;
      const b = i * sides + ((s + 1) % sides);
      if (turn) idx.push(mid, a, b);
      else idx.push(mid, b, a);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return owned(g, bone);
}
function owned(g: THREE.BufferGeometry, bone: number) {
  const n = g.getAttribute("position").count;
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(Array.from({ length: n }, () => [bone, 0, 0, 0]).flat(), 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [1, 0, 0, 0]).flat(), 4));
  return g;
}
function ball(r: number, color: number, bone: number, x = 0, y = 0, z = 0, detail = 12) {
  const g = new THREE.SphereGeometry(r, detail, Math.ceil(detail * 0.7)).translate(x, y, z);
  const c = new THREE.Color(color);
  g.deleteAttribute("uv");
  g.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: g.getAttribute("position").count }, () => [c.r, c.g, c.b]).flat(), 3));
  return owned(g, bone);
}

/** Roots, lengths and thickness of the fingers, index first. */
const ROOTS: readonly (readonly [y: number, z: number])[] = [[0.0295, 0.083], [0.0102, 0.087], [-0.0092, 0.085], [-0.0275, 0.079]];
const LENGTHS: readonly (readonly [number, number, number])[] = [[0.037, 0.025, 0.02], [0.041, 0.028, 0.021], [0.038, 0.026, 0.02], [0.03, 0.02, 0.018]];
const THICK = [0.0098, 0.0101, 0.0096, 0.0086];
const THUMB_LENGTHS = [0.034, 0.031, 0.025] as const;
const THUMB_ROOT = [-0.007, 0.021, -0.024] as const;
/** The thumb leaves the palm forward, up and inward. */
const THUMB_WAY = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), new THREE.Vector3(-0.42, 0.62, -0.66).normalize());

const UPPER_LEN = 0.3;
const FORE_LEN = 0.27;
/** The middle of what the fist closes on, from the wrist, in the right hand. */
const PALM = new THREE.Vector3(-0.034, 0, -0.064);
/** Where the open palm touches what lies on it. */
const FLAT = new THREE.Vector3(-0.019, 0, -0.066);

/** The right arm of a hero; the left one is its mirror image. */
function armGeometry(cls: ClassId): THREE.BufferGeometry {
  const l = LOOKS[cls];
  const n = l.square;
  const parts: THREE.BufferGeometry[] = [];
  const palm = l.glove ?? l.skin;
  // The palm, fuller at the root of the thumb.
  parts.push(loft([[-0.006, 0.0175, 0.0135], [0.004, 0.0215, 0.015], [0.018, 0.028, 0.0168, -0.001, 0.001], [0.036, 0.0355, 0.0178, -0.001, 0.001], [0.058, 0.0392, 0.0168], [0.074, 0.0398, 0.0148], [0.084, 0.0385, 0.012], [0.0885, 0.035, 0.0075]], n, palm, HAND, 22, (i) => (i === 0 || i === 7 ? 0.7 : 1)));
  // The ball of the thumb.
  parts.push(loft([[0.008, 0.006, 0.006, -0.009, 0.016], [0.016, 0.0125, 0.0115, -0.0105, 0.017], [0.034, 0.0145, 0.013, -0.012, 0.018], [0.05, 0.011, 0.01, -0.01, 0.018], [0.058, 0.005, 0.005, -0.008, 0.018]], 2.2, palm, HAND, 12));
  const bone = (len: number, r: number, color: number, at: number, tip: boolean) => {
    const w = r * (l.sleeve === "gauntlet" ? 1.08 : 0.94);
    parts.push(loft(tip
      ? [[0.001, r * 0.62, w * 0.62], [len * 0.1, r * 0.95, w * 0.95], [len * 0.4, r * 0.97, w * 0.96], [len * 0.72, r * 0.84, w * 0.82], [len * 0.92, r * 0.56, w * 0.52], [len, r * 0.2, w * 0.2]]
      : [[0.001, r * 0.62, w * 0.62], [len * 0.1, r * 0.97, w * 0.97], [len * 0.35, r * 1.02, w], [len * 0.65, r * 0.95, w * 0.95], [len * 0.9, r * 0.93, w * 0.93], [len * 0.99, r * 0.62, w * 0.62]],
    Math.min(n, 3.6), color, at, 12, (i) => (i === 0 || i === 5 ? 0.62 : 1)));
  };
  LENGTHS.forEach((len, f) => {
    len.forEach((v, j) => {
      const r = THICK[f] * [1, 0.94, 0.87][j];
      const at = FINGER + f * 3 + j;
      bone(v, r, j === 0 ? (l.fingers ?? l.skin) : l.skin, at, j === 2);
      parts.push(ball(r * (j ? 0.8 : 0.96), l.joint, at, 0, 0, 0, 10));
    });
    // Iron knuckles over the glove.
    if (l.sleeve === "gauntlet") parts.push(ball(0.0062, l.trim, HAND, 0.0125, ROOTS[f][0], -0.074, 8));
  });
  THUMB_LENGTHS.forEach((v, j) => {
    const r = [0.0122, 0.0112, 0.0104][j];
    bone(v, r, j === 0 ? palm : l.skin, THUMB + j, j === 2);
    if (j) parts.push(ball(r * 0.84, l.joint, THUMB + j, 0, 0, 0, 10));
  });
  if (l.sleeve === "gauntlet") {
    // A plate over the back of the hand.
    parts.push(loft([[0.012, 0.024, 0.004, 0.0165], [0.016, 0.029, 0.0055, 0.017], [0.05, 0.034, 0.006, 0.0175], [0.066, 0.034, 0.0045, 0.0165], [0.069, 0.031, 0.002, 0.016]], 5, l.cloth, HAND, 16));
  }

  // The wrist joint, then the forearm. Its origin is the elbow and it runs to the wrist.
  const E = FORE_LEN;
  parts.push(ball(0.0185, l.joint, FORE, 0, 0, -E, 16));
  const at = (d: number, h: number, w = h, oy = 0): Ring => [E - d, h, w, 0, oy];
  // Under the robe the arm is thinner and only its end is seen.
  parts.push(loft(l.sleeve === "robe" ? [at(0.1, 0.012), at(0.09, 0.019), at(0.03, 0.017), at(0.014, 0.0155), at(0.01, 0.012)] : [at(E, 0.028), at(E - 0.02, 0.033), at(0.19, 0.0355, 0.034), at(0.12, 0.031, 0.029), at(0.05, 0.0225, 0.021), at(0.018, 0.0195, 0.018), at(0.012, 0.014)], 2.2, l.sleeve === "gauntlet" || l.sleeve === "cuff" ? PORCELAIN : l.skin, FORE, 18));
  const hoop = (d: number, r: number, thick: number, color: number, oy = 0, tall = 1) => parts.push(loft([at(d + thick, r * 0.97 * tall, r * 0.97, oy), at(d + thick * 0.85, (r + 0.003) * tall, r + 0.003, oy), at(d + thick * 0.15, (r + 0.003) * tall, r + 0.003, oy), at(d, r * 0.97 * tall, r * 0.97, oy)], l.sleeve === "gauntlet" ? 2.6 : 2, color, FORE, 24));
  if (l.sleeve === "cuff") {
    // A leather cuff that opens toward the elbow, stitched and hemmed.
    parts.push(loft([at(0.088, 0.03), at(0.09, 0.0485), at(0.086, 0.0505), at(0.05, 0.041), at(0.024, 0.0345), at(0.014, 0.0315), at(0.012, 0.021)], 2.1, l.cloth, FORE, 26, (i) => [0.4, 0.75, 1.1, 1, 0.95, 0.85, 0.4][i]));
    hoop(0.078, 0.0482, 0.009, l.trim);
    hoop(0.015, 0.0325, 0.006, l.trim);
    for (let i = 0; i < 2; i++) parts.push(ball(0.0042, l.joint, FORE, 0.0385 - i * 0.0005, 0.012 - i * 0.024, -E + 0.045, 8));
  } else if (l.sleeve === "wrap") {
    // A racing glove: it ends in a strap with a buckle.
    parts.push(loft([at(0.06, 0.02), at(0.062, 0.0275), at(0.052, 0.0285), at(0.03, 0.0235), at(0.01, 0.0225), at(0.002, 0.02)], 2.2, l.cloth, FORE, 20, (i) => [0.5, 0.85, 1.05, 1, 0.95, 0.7][i]));
    hoop(0.022, 0.0238, 0.013, 0x2e1a16);
    parts.push(loft([[E - 0.037, 0.0085, 0.002, 0.0268], [E - 0.0355, 0.0095, 0.003, 0.0272], [E - 0.0215, 0.0095, 0.003, 0.0272], [E - 0.02, 0.0085, 0.002, 0.0268]], 6, l.trim, FORE, 12));
    parts.push(loft([at(0.186, 0.034), at(0.184, 0.0392, 0.0377), at(0.172, 0.0388, 0.0373), at(0.17, 0.034)], 2.2, l.trim, FORE, 20));
  } else if (l.sleeve === "gauntlet") {
    parts.push(loft([at(0.165, 0.034), at(0.168, 0.058), at(0.16, 0.0605), at(0.1, 0.052), at(0.045, 0.0435), at(0.012, 0.0385), at(0.008, 0.03)], 2.8, l.cloth, FORE, 26, (i) => [0.35, 0.8, 1, 1, 1, 0.9, 0.5][i]));
    hoop(0.146, 0.0592, 0.018, l.trim);
    hoop(0.012, 0.0402, 0.015, l.trim);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      parts.push(ball(0.0042, 0x8c8490, FORE, Math.cos(a) * 0.0635, Math.sin(a) * 0.0635, -E + 0.155, 7), ball(0.0035, 0x8c8490, FORE, Math.cos(a) * 0.0442, Math.sin(a) * 0.0442, -E + 0.019, 7));
    }
  } else {
    // A wide sleeve: it hangs under the arm and shows the dark inside.
    const oy = (d: number) => -0.012 - 0.03 * (1 - d);
    parts.push(loft([at(0.05, 0.03, 0.027, -0.012), at(0.046, 0.066, 0.05, oy(0)), at(0.043, 0.07, 0.0535, oy(0)), at(0.052, 0.0705, 0.0535, oy(0)), at(0.1, 0.064, 0.05, oy(0.2)), at(0.17, 0.054, 0.046, oy(0.5)), at(E, 0.045, 0.043, oy(1))].reverse(), 2.1, l.cloth, FORE, 28, (i) => [1, 1, 1, 0.95, 0.8, 0.45, 0.2][i]));
    parts.push(loft([at(0.056, 0.0705, 0.0535, oy(0)), at(0.055, 0.0732, 0.0562, oy(0)), at(0.043, 0.0732, 0.0562, oy(0)), at(0.0415, 0.0705, 0.0535, oy(0))], 2.1, l.trim, FORE, 28));
    hoop(0.006, 0.0165, 0.012, l.trim);
  }

  // The elbow and what is seen of the upper arm.
  const cloth = l.sleeve === "wrap" ? l.skin : l.sleeve === "gauntlet" ? PORCELAIN : l.cloth;
  const fat = l.sleeve === "robe" ? 1.25 : l.sleeve === "gauntlet" ? 1.3 : 1;
  parts.push(ball(0.031 * fat, l.sleeve === "robe" ? l.cloth : BRASS, FORE, 0, 0, 0, 16));
  parts.push(loft([[0, 0.044 * fat, 0.042 * fat], [0.1, 0.044 * fat, 0.042 * fat], [UPPER_LEN - 0.06, 0.038 * fat, 0.036 * fat], [UPPER_LEN - 0.02, 0.034 * fat, 0.032 * fat], [UPPER_LEN - 0.012, 0.024, 0.024]], 2.1, cloth, UPPER, 18));
  const g = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return g;
}

function mirror(g: THREE.BufferGeometry) {
  const m = g.clone();
  m.scale(-1, 1, 1);
  const i = m.index as THREE.BufferAttribute;
  for (let k = 0; k < i.count; k += 3) {
    const a = i.getX(k);
    i.setX(k, i.getX(k + 1));
    i.setX(k + 1, a);
  }
  return m;
}

const Y = new THREE.Vector3(0, 1, 0);
const M = new THREE.Matrix4();
const A = new THREE.Vector3();
const B = new THREE.Vector3();
const C = new THREE.Vector3();
const D = new THREE.Vector3();

/** One arm: put the hand where it is wanted and the elbow finds its own place. */
export class Arm {
  readonly mesh: THREE.SkinnedMesh;
  private readonly bones: THREE.Bone[];
  private readonly side: 1 | -1;
  private readonly size: number;
  /** Present bends, eased toward the wanted grip. */
  private readonly bends = new Float32Array(17);

  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, left: boolean, size: number) {
    this.side = left ? -1 : 1;
    this.size = size;
    this.bones = Array.from({ length: BONES }, () => new THREE.Bone());
    this.mesh = new THREE.SkinnedMesh(geometry, material);
    this.mesh.frustumCulled = false;
    const { bones } = this;
    this.mesh.add(bones[UPPER], bones[FORE], bones[HAND]);
    LENGTHS.forEach((len, f) => {
      const [y, z] = ROOTS[f];
      const root = bones[FINGER + f * 3];
      root.position.set(0, y, -z);
      bones[HAND].add(root);
      for (const j of [1, 2]) {
        bones[FINGER + f * 3 + j].position.z = -len[j - 1];
        bones[FINGER + f * 3 + j - 1].add(bones[FINGER + f * 3 + j]);
      }
    });
    bones[THUMB].position.set(THUMB_ROOT[0] * this.side, THUMB_ROOT[1], THUMB_ROOT[2]);
    bones[HAND].add(bones[THUMB]);
    for (const j of [1, 2]) {
      bones[THUMB + j].position.z = -THUMB_LENGTHS[j - 1];
      bones[THUMB + j - 1].add(bones[THUMB + j]);
    }
    // The shape is drawn around each bone, so the bones start from zero.
    this.mesh.bind(new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4())), new THREE.Matrix4());
    bones[HAND].scale.setScalar(size);
    this.close(GRIPS.loose, 1);
  }

  /** Bends the fingers, `k` of the way. */
  close(g: Grip, k: number) {
    const { bends, bones, side } = this;
    const to = (i: number, v: number) => (bends[i] += (v - bends[i]) * k);
    for (let f = 0; f < 4; f++) {
      const wide = to(16, g.spread) * [1, 0.25, -0.45, -1.2][f];
      for (let j = 0; j < 3; j++) bones[FINGER + f * 3 + j].rotation.set(j ? 0 : wide, to(f * 3 + j, g.f[f][j]) * side, 0, "YXZ");
    }
    const [turn, lift, b1, b2] = g.t.map((v, i) => to(12 + i, v));
    bones[THUMB].quaternion.copy(THUMB_WAY);
    if (side < 0) {
      bones[THUMB].quaternion.y *= -1;
      bones[THUMB].quaternion.z *= -1;
    }
    bones[THUMB].rotateY(turn * side).rotateX(lift);
    bones[THUMB + 1].rotation.y = b1 * side;
    bones[THUMB + 2].rotation.y = b2 * side;
  }

  /** `p` is where the palm holds or touches, `q` turns the hand; `shoulder` is the root of the arm. */
  reach(p: THREE.Vector3, q: THREE.Quaternion, shoulder: THREE.Vector3, flat: boolean) {
    const { bones, side, size } = this;
    const hand = bones[HAND];
    A.copy(flat ? FLAT : PALM).multiplyScalar(size);
    A.x *= side;
    hand.quaternion.copy(q);
    hand.position.copy(p).sub(A.applyQuaternion(q));
    // Two bones between the shoulder and the wrist; a hand too far away brings the shoulder along.
    const a = UPPER_LEN;
    const b = FORE_LEN;
    const root = B.copy(shoulder);
    const way = C.copy(hand.position).sub(root);
    let d = way.length();
    const max = (a + b) * 0.985;
    if (d > max) {
      root.addScaledVector(way, (d - max) / d);
      d = max;
    }
    way.normalize();
    d = Math.max(d, 0.06);
    const along = (a * a - b * b + d * d) / (2 * d);
    const out = Math.sqrt(Math.max(0, a * a - along * along));
    // The elbow hangs down and a little outward.
    D.set(0.45 * side, -1, 0.1);
    D.addScaledVector(way, -D.dot(way)).normalize();
    const elbow = A.copy(root).addScaledVector(way, along).addScaledVector(D, out);
    bones[UPPER].position.copy(root);
    bones[UPPER].quaternion.setFromRotationMatrix(M.lookAt(root, elbow, Y));
    bones[FORE].position.copy(elbow);
    bones[FORE].quaternion.setFromRotationMatrix(M.lookAt(elbow, hand.position, Y));
  }

  /** The middle of the closed palm. */
  palm(out: THREE.Vector3) {
    const hand = this.bones[HAND];
    out.copy(PALM).multiplyScalar(this.size);
    out.x *= this.side;
    return out.applyQuaternion(hand.quaternion).add(hand.position);
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.skeleton.dispose();
  }
}

export interface Arms {
  right: Arm;
  left: Arm;
  dispose(): void;
}
export function makeArms(cls: ClassId, skin?: SkinId): Arms {
  const g = armGeometry(cls);
  const iron = LOOKS[cls].sleeve === "gauntlet";
  const mat = stylize(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), { glow: 0, rim: 0.28, stuff: { metal: 1, gloss: iron ? 0.45 : 0.6, relief: 0, grain: iron ? 0.9 : 0.35 }, size: 0.16, ...skinStyle(skin) });
  const right = new Arm(g, mat, false, LOOKS[cls].size);
  const left = new Arm(mirror(g), mat, true, LOOKS[cls].size);
  return {
    right, left,
    dispose: () => {
      right.dispose();
      left.dispose();
      mat.dispose();
    },
  };
}
