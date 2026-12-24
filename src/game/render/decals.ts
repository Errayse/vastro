import * as THREE from "three";
import type { V3 } from "../core/util";

export const DECAL = { scorch: 0, frost: 1, shock: 2, void: 3, star: 4 } as const;
export type DecalKind = (typeof DECAL)[keyof typeof DECAL];

const MAX = 56;
const LIFE: Record<DecalKind, number> = { 0: 14, 1: 9, 2: 2.2, 3: 6, 4: 3.2 };

/** Marks that fights leave on the ground: cooling scorches, ice, burnt lightning and star charts. */
export class Decals {
  readonly mesh: THREE.Mesh;
  private readonly geo = new THREE.InstancedBufferGeometry();
  private readonly pos = new Float32Array(MAX * 3);
  private readonly nor = new Float32Array(MAX * 3);
  /** Radius, kind, seed, share of life left. */
  private readonly dat = new Float32Array(MAX * 4);
  private readonly t = new Float32Array(MAX);
  private readonly life = new Float32Array(MAX);
  private head = 0;

  constructor() {
    const quad = new THREE.PlaneGeometry(2, 2);
    this.geo.index = quad.index;
    this.geo.setAttribute("position", quad.getAttribute("position"));
    const dyn = (a: Float32Array, n: number) => new THREE.InstancedBufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute("iP", dyn(this.pos, 3));
    this.geo.setAttribute("iN", dyn(this.nor, 3));
    this.geo.setAttribute("iD", dyn(this.dat, 4));
    this.geo.instanceCount = MAX;
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `attribute vec3 iP, iN; attribute vec4 iD; varying vec2 vU; varying vec4 vD;
        void main(){ vU = position.xy; vD = iD;
          if (iD.w <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          vec3 t = normalize(cross(iN, vec3(0.0, 0.0, 1.0))), b = cross(iN, t);
          float c = cos(iD.z), s = sin(iD.z);
          vec2 q = vec2(position.x * c - position.y * s, position.x * s + position.y * c) * iD.x;
          gl_Position = projectionMatrix * viewMatrix * vec4(iP + iN * 0.07 + t * q.x + b * q.y, 1.0); }`,
      fragmentShader: `varying vec2 vU; varying vec4 vD;
        float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
        float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + 1.0), f.x), f.y); }
        void main(){
          float r = length(vU); if (r > 1.0) discard;
          float a = atan(vU.y, vU.x); vec2 q = vU * 4.0 + vD.z * 7.0;
          float f = n(q) * 0.6 + n(q * 2.7) * 0.4;
          float left = vD.w, fade = smoothstep(0.0, 0.25, left), young = 1.0 - left;
          vec3 c = vec3(0.0); float al = 0.0;
          if (vD.y < 0.5) {
            float ray = n(vec2(a * 5.0 + vD.z, 3.0));
            float blot = smoothstep(1.0, 0.35, r + (f - 0.5) * 0.5 + (ray - 0.5) * 0.45);
            al = blot * 0.72 * fade;
            float crack = smoothstep(0.09, 0.0, abs(n(q * 1.4) - 0.5)) * smoothstep(0.85, 0.2, r);
            float heat = exp(-young * 9.0);
            c = vec3(1.0, 0.36, 0.08) * (crack * 2.2 + smoothstep(0.55, 0.0, r) * 0.8) * heat * blot + vec3(0.02, 0.018, 0.035) * al;
          } else if (vD.y < 1.5) {
            float spike = 0.62 + 0.38 * abs(sin(a * 7.0 + vD.z)) * n(vec2(a * 3.0, vD.z));
            float ice = smoothstep(spike, spike - 0.3, r);
            float vein = smoothstep(0.07, 0.0, abs(n(q * 1.8) - 0.5));
            al = ice * 0.42 * fade; c = (vec3(0.55, 0.86, 1.0) * 0.55 + vein * 0.5) * ice * fade;
          } else if (vD.y < 2.5) {
            float b = abs(sin(a * 4.5 + n(vec2(r * 7.0, vD.z)) * 5.0));
            float line = smoothstep(0.1, 0.0, b * r) * smoothstep(1.0, 0.3, r);
            al = smoothstep(0.7, 0.0, r) * 0.4 * fade; c = vec3(0.78, 0.6, 1.0) * line * 2.4 * left * left;
          } else if (vD.y < 3.5) {
            float sw = sin(a * 3.0 + r * 11.0 - young * 22.0) * 0.5 + 0.5;
            float d = smoothstep(1.0, 0.2, r); al = d * 0.7 * fade; c = vec3(0.75, 0.2, 0.85) * sw * d * fade * 0.8;
          } else {
            float ring = smoothstep(0.035, 0.0, abs(r - 0.86)) + smoothstep(0.03, 0.0, abs(r - 0.52)) * 0.7;
            float star = max(0.0, 1.0 - abs(sin(a * 2.0)) * r * 9.0) * smoothstep(0.86, 0.1, r);
            float tick = step(0.9, abs(sin(a * 12.0))) * step(0.72, r) * step(r, 0.86) * 0.7;
            c = vec3(1.0, 0.86, 0.55) * (ring + star + tick) * left * 1.6;
          }
          gl_FragColor = vec4(c, al);
        }`,
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  add(p: V3, n: V3, r: number, kind: DecalKind) {
    const k = this.head;
    this.head = (this.head + 1) % MAX;
    this.pos.set([p.x, p.y, p.z], k * 3);
    this.nor.set([n.x, n.y, n.z], k * 3);
    this.dat.set([r, kind, Math.random() * 6.28, 1], k * 4);
    this.t[k] = this.life[k] = LIFE[kind];
    this.geo.getAttribute("iP").needsUpdate = this.geo.getAttribute("iN").needsUpdate = true;
  }

  update(dt: number) {
    for (let k = 0; k < MAX; k++) {
      if (this.t[k] <= 0) continue;
      this.t[k] -= dt;
      this.dat[k * 4 + 3] = Math.max(0, this.t[k] / this.life[k]);
    }
    this.geo.getAttribute("iD").needsUpdate = true;
  }

  clear() {
    this.t.fill(0);
    for (let k = 0; k < MAX; k++) this.dat[k * 4 + 3] = 0;
    this.geo.getAttribute("iD").needsUpdate = true;
  }
  dispose() {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
