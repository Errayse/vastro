import * as THREE from "three";
import { TAU, type V3 } from "../core/util";
import type { World } from "../world/world";

type Kind = "shard" | "casing";
interface Bit {
  p: V3;
  v: V3;
  spin: THREE.Vector3;
  rot: THREE.Euler;
  s: number;
  t: number;
  life: number;
  hits: number;
}

/** A shard of a broken shell: a bent plate with a sharp uneven edge. */
function splinter() {
  const rim = [[1, 0], [0.45, 0.72], [-0.3, 0.6], [-0.95, 0.1], [-0.4, -0.66], [0.5, -0.5]];
  const p: number[] = [];
  const at = (k: number, up: number) => { const [x, z] = rim[k % rim.length]; return [x, up - (x * x + z * z) * 0.22, z]; };
  for (let k = 0; k < rim.length; k++) {
    p.push(0, 0.16, 0, ...at(k + 1, 0.16), ...at(k, 0.16), 0, -0.02, 0, ...at(k, -0.02), ...at(k + 1, -0.02));
    p.push(...at(k, 0.16), ...at(k + 1, 0.16), ...at(k, -0.02), ...at(k + 1, 0.16), ...at(k + 1, -0.02), ...at(k, -0.02));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  g.computeVertexNormals();
  return g;
}

/** A spent case with a rim and a neck. */
const casing = () => new THREE.LatheGeometry([[0.0001, -0.5], [0.34, -0.5], [0.34, -0.42], [0.27, -0.4], [0.3, -0.34], [0.3, 0.28], [0.22, 0.4], [0.22, 0.5], [0.17, 0.5], [0.17, 0.2]].map(([r, y]) => new THREE.Vector2(r, y)), 12);

/** Small solid pieces with weight: porcelain shards, stones and spent casings that bounce on the ground. */
export class Bits {
  readonly mesh: THREE.InstancedMesh;
  /** First touch of the ground, for sound. */
  onTouch: ((p: V3) => void) | null = null;
  private readonly bits: Bit[] = [];
  private readonly M = new THREE.Matrix4();
  private readonly Q = new THREE.Quaternion();
  private readonly S = new THREE.Vector3();
  private readonly P = new THREE.Vector3();
  private readonly colors: THREE.Color[] = [];

  constructor(private readonly kind: Kind, private readonly cap: number) {
    const geo = kind === "shard" ? splinter() : casing();
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff, flatShading: kind === "shard", roughness: kind === "shard" ? 0.35 : 0.28, metalness: kind === "shard" ? 0.05 : 0.9,
      emissive: kind === "shard" ? 0x20243a : 0x5a3a14, emissiveIntensity: 0.3,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
  }

  add(p: V3, v: V3, size: number, color: number, life: number) {
    if (this.bits.length >= this.cap) {
      this.bits.shift();
      this.colors.shift();
    }
    const w = () => (Math.random() - 0.5) * 26;
    this.bits.push({ p: { ...p }, v: { ...v }, spin: new THREE.Vector3(w(), w(), w()), rot: new THREE.Euler(w(), w(), w()), s: size, t: 0, life, hits: 0 });
    this.colors.push(new THREE.Color(color));
  }

  spray(p: V3, n: number, color: number, speed: number, size: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      const s = speed * (0.4 + Math.random() * 0.6);
      this.add(p, { x: Math.cos(a) * s * 0.7, y: s * (0.35 + Math.random() * 0.6), z: Math.sin(a) * s * 0.7 }, size * (0.5 + Math.random()), color, 1.5 + Math.random() * 1.2);
    }
  }

  update(dt: number, w: Pick<World, "height" | "normal">) {
    for (let i = this.bits.length - 1; i >= 0; i--) {
      const b = this.bits[i];
      b.t += dt;
      if (b.t > b.life) {
        this.bits.splice(i, 1);
        this.colors.splice(i, 1);
        continue;
      }
      b.v.y -= 23 * dt;
      b.p.x += b.v.x * dt;
      b.p.y += b.v.y * dt;
      b.p.z += b.v.z * dt;
      b.rot.x += b.spin.x * dt;
      b.rot.y += b.spin.y * dt;
      b.rot.z += b.spin.z * dt;
      const g = w.height(b.p.x, b.p.z) + b.s * 0.3;
      if (b.p.y < g && b.v.y < 0 && g > -14) {
        b.p.y = g;
        if (b.hits++ === 0) this.onTouch?.(b.p);
        b.v.y = Math.abs(b.v.y) > 2 ? -b.v.y * 0.36 : 0;
        b.v.x *= 0.55;
        b.v.z *= 0.55;
        b.spin.multiplyScalar(b.v.y ? 0.6 : 0);
      }
    }
    this.mesh.count = this.bits.length;
    this.bits.forEach((b, i) => {
      const s = b.s * Math.min(1, (b.life - b.t) * 3);
      this.M.compose(this.P.set(b.p.x, b.p.y, b.p.z), this.Q.setFromEuler(b.rot), this.S.setScalar(s));
      this.mesh.setMatrixAt(i, this.M);
      this.mesh.setColorAt(i, this.colors[i]);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  clear() {
    this.bits.length = this.colors.length = 0;
    this.mesh.count = 0;
  }
  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
