import * as THREE from "three";
import { TAU, type V3 } from "../core/util";
import type { World } from "../world/world";
import { shared } from "./materials";

const MAX = 72;

/** Ice that shoots up from the ground, stands for a breath and sinks in splinters. */
export class Spikes {
  readonly mesh: THREE.InstancedMesh;
  private readonly list: { m: THREE.Matrix4; h: number; w: number; t: number; wait: number; life: number }[] = [];
  private readonly M = new THREE.Matrix4();

  constructor() {
    // A hexagonal crystal: a stem that widens and a slanted point.
    const geo = new THREE.CylinderGeometry(0.62, 0.36, 0.72, 6, 1, true).translate(0, 0.36, 0).toNonIndexed();
    const tip = new THREE.ConeGeometry(0.62, 0.34, 6, 1, true).translate(0, 0.89, 0).toNonIndexed();
    const a = geo.getAttribute("position").array;
    const b = tip.getAttribute("position").array;
    const p = new Float32Array(a.length + b.length);
    p.set(a);
    p.set(b, a.length);
    for (let i = a.length; i < p.length; i += 3) if (p[i + 1] > 1) p[i] = 0.22;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    g.computeVertexNormals();
    geo.dispose();
    tip.dispose();
    this.mesh = new THREE.InstancedMesh(g, new THREE.ShaderMaterial({
      transparent: true, side: THREE.DoubleSide, uniforms: { uKey: shared.uKey, uFill: shared.uFill, uSun: shared.uSunDir },
      vertexShader: `varying vec3 vN, vV; varying float vH; void main(){ vH = position.y; mat3 m = mat3(instanceMatrix); vec3 s = vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2]));
        vN = normalize(m * (normal / s)); vec4 w = instanceMatrix * vec4(position, 1.0); vV = cameraPosition - w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `varying vec3 vN, vV; varying float vH; uniform vec3 uKey, uFill, uSun;
        void main(){ vec3 n = normalize(gl_FrontFacing ? vN : -vN), v = normalize(vV);
          float f = pow(1.0 - max(dot(n, v), 0.0), 2.5); float shine = pow(max(dot(reflect(-v, n), uSun), 0.0), 24.0);
          vec3 ice = mix(vec3(0.12, 0.42, 0.62), vec3(0.62, 0.93, 1.0), smoothstep(0.0, 1.0, vH));
          vec3 c = ice * (uFill * 0.7 + uKey * (0.25 + 0.75 * max(dot(n, uSun), 0.0))) + ice * 0.25 * vH + vec3(0.8, 0.96, 1.0) * (f * 0.7 + shine * 1.6);
          gl_FragColor = vec4(c, mix(0.95, 0.72, vH) + f * 0.2); }`,
    }), MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 6;
  }

  /** A crown of spikes around a place: low in the middle, leaning out, the outer ones a moment later. */
  crown(p: V3, r: number, n: number, w: Pick<World, "height"> | null) {
    for (let i = 0; i < n; i++) {
      const a = ((i + Math.random() * 0.8) / n) * TAU * 2;
      const f = Math.sqrt((i + 0.6) / n);
      const x = p.x + Math.cos(a) * f * r * 0.8;
      const z = p.z + Math.sin(a) * f * r * 0.8;
      const lean = 0.18 + f * 0.75;
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(Math.cos(a) * lean, 1, Math.sin(a) * lean).normalize());
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x, (w?.height(x, z) ?? p.y) - 0.15, z), q, new THREE.Vector3(1, 1, 1));
      if (this.list.length >= MAX) this.list.shift();
      const h = r * (0.22 + Math.random() * 0.24) * (1.15 - f * 0.4);
      this.list.push({ m, h, w: h * (0.2 + Math.random() * 0.1), t: 0, wait: f * 0.09, life: 0.75 + Math.random() * 0.45 });
    }
  }

  update(dt: number) {
    let n = 0;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const s = this.list[i];
      s.t += dt;
      if (s.t > s.life + s.wait) {
        this.list.splice(i, 1);
        continue;
      }
      const t = s.t - s.wait;
      if (t <= 0) continue;
      const up = Math.min(1, t / 0.09);
      const over = up < 1 ? up * 1.12 : 1 + 0.12 * Math.exp(-(t - 0.09) * 14);
      const gone = Math.max(0, (t - s.life + 0.25) / 0.25);
      const k = 1 - gone * gone;
      this.mesh.setMatrixAt(n++, this.M.copy(s.m).scale(new THREE.Vector3(s.w * k, Math.max(0.01, s.h * over * k), s.w * k)));
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear() {
    this.list.length = 0;
    this.mesh.count = 0;
  }
  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
