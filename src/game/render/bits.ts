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
    const geo = kind === "shard" ? new THREE.TetrahedronGeometry(1, 0).scale(1, 0.55, 0.8) : new THREE.CylinderGeometry(0.3, 0.3, 1, 7);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff, flatShading: true, roughness: kind === "shard" ? 0.55 : 0.3, metalness: kind === "shard" ? 0.05 : 0.7,
      emissive: kind === "shard" ? 0x20243a : 0x5a3a14, emissiveIntensity: 0.8,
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
