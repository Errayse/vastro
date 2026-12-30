import * as THREE from "three";
import { clamp01, TAU, type V3 } from "../core/util";
import type { World } from "../world/world";
import { shared } from "./materials";

/** Pairs of eyes at once. */
const PAIRS = 22;
/** Nobody's eyes come nearer to the player than this. */
const SHY = 7.5;

interface Pair {
  p: V3;
  /** Half the distance between the eyes, and how tall they are. */
  size: number;
  /** 0 is shut, 1 open. */
  open: number;
  want: number;
  /** What is left of its stay, and the time to the next blink. */
  life: number;
  blink: number;
  /** Seconds somebody has been looking straight at it. */
  seen: number;
  /** Looks at the player rather than at the light. */
  bold: boolean;
  /** Leans aside by so much, like a head. */
  tilt: number;
}

export interface Watch {
  /** The light and how far it reaches. */
  bot: V3;
  light: number;
  /** Eye and look of the player. */
  eye: V3;
  look: V3;
  /** How many should be looking, 0 to 1. */
  crowd: number;
  /** Where the walking wall of dark stands, and where it goes. */
  wall: (V3 & { yaw: number }) | null;
}

/** Whoever stands beyond the light. They do nothing. They look, blink, and are gone when looked at. */
export class Eyes {
  private readonly pairs: Pair[] = [];
  private readonly mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly at: THREE.InstancedBufferAttribute;
  private readonly state: THREE.InstancedBufferAttribute;
  private readonly curtain: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private wait = 0;

  constructor(private readonly world: World, color: number) {
    const g = new THREE.PlaneGeometry(2, 1);
    this.at = new THREE.InstancedBufferAttribute(new Float32Array(PAIRS * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.state = new THREE.InstancedBufferAttribute(new Float32Array(PAIRS * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("iAt", this.at);
    g.setAttribute("iState", this.state);
    this.mesh = new THREE.InstancedMesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uC: { value: new THREE.Color(color) }, uTime: shared.uTime },
      vertexShader: `attribute vec4 iAt, iState; varying vec2 vQ; varying vec4 vS;
        void main(){ vQ = position.xy * vec2(1.0, 2.0); vS = iState;
          vec4 mv = viewMatrix * vec4(iAt.xyz, 1.0); float c = cos(iState.w), s = sin(iState.w);
          vec2 q = position.xy * iAt.w * vec2(2.3, 2.3); mv.xy += vec2(q.x * c - q.y * s, q.x * s + q.y * c);
          gl_Position = projectionMatrix * mv; if (iState.x <= 0.01) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }`,
      // Two almonds that shine from inside, each with a slit that follows its prey.
      fragmentShader: `varying vec2 vQ; varying vec4 vS; uniform vec3 uC; uniform float uTime;
        void main(){ vec2 p = vQ; float side = sign(p.x); p.x = abs(p.x) - 0.44; p.y -= p.x * 0.22;
          float lid = max(vS.x, 0.02) * 0.42;
          float e = length(vec2(p.x / 0.27, p.y / lid));
          float ball = smoothstep(1.0, 0.72, e);
          float pupil = smoothstep(0.03, 0.075, abs(p.x * side - vS.y * 0.1) + abs(p.y) * 0.12);
          float halo = exp(-e * 1.55) * 0.26;
          float a = (ball * (0.35 + 0.65 * pupil) + halo) * vS.z;
          gl_FragColor = vec4(mix(uC, vec3(1.0), ball * pupil * 0.35) * a * 1.25, a); }`,
    }), PAIRS);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.curtain = new THREE.Mesh(new THREE.PlaneGeometry(90, 44, 1, 1), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uC: { value: new THREE.Color(color) }, uTime: shared.uTime, uK: { value: 0 } },
      vertexShader: "varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `varying vec2 vP; uniform vec3 uC; uniform float uTime, uK;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + 1.0), f.x), f.y); }
        void main(){
          vec2 p = vP * 0.16; float t = uTime * 0.6;
          vec2 q = p + vec2(n(p * 1.7 + t * 0.4), n(p * 1.3 - t * 0.7)) * 1.6 + vec2(0.0, t);
          float f = n(q) * 0.55 + n(q * 2.3) * 0.3 + n(q * 5.1) * 0.15;
          float thread = smoothstep(0.035, 0.0, abs(f - 0.5)) * smoothstep(0.35, 0.75, n(p * 0.7 + t * 0.3));
          float a = smoothstep(0.12, 0.42, f) * uK;
          gl_FragColor = vec4(uC * thread * 0.3, max(a * 0.985, thread * uK));
          #include <colorspace_fragment>
        }`,
    }));
    this.curtain.visible = false;
    this.curtain.renderOrder = 5;
  }

  get objects(): THREE.Object3D[] {
    return [this.mesh, this.curtain];
  }

  update(dt: number, w: Watch) {
    this.wait -= dt;
    const want = Math.round(PAIRS * clamp01(w.crowd));
    if (this.pairs.length < want && this.wait <= 0) {
      const p = this.place(w);
      if (p) this.pairs.push({ p, size: 0.1 + Math.random() ** 2 * 0.17, open: 0, want: 1, life: w.wall ? 3 + Math.random() * 4 : 5 + Math.random() * 14, blink: 1 + Math.random() * 5, seen: 0, bold: Math.random() < 0.55, tilt: (Math.random() - 0.5) * 0.5 });
      this.wait = w.crowd > 0.8 ? 0.04 : 0.15 + Math.random() * 0.8;
    }
    for (let i = this.pairs.length - 1; i >= 0; i--) {
      const e = this.pairs[i];
      const { p } = e;
      const dx = p.x - w.eye.x;
      const dy = p.y - w.eye.y;
      const dz = p.z - w.eye.z;
      const d = Math.hypot(dx, dy, dz) || 1;
      const stared = (dx * w.look.x + dy * w.look.y + dz * w.look.z) / d > 0.992;
      e.seen = stared ? e.seen + dt : Math.max(0, e.seen - dt * 0.5);
      e.life -= dt;
      // The light has come, or the player, or a look that lasted too long.
      if (Math.hypot(p.x - w.bot.x, p.z - w.bot.z) < w.light + 0.8 || d < SHY || e.seen > 0.7) e.life = Math.min(e.life, 0);
      e.blink -= dt;
      if (e.blink < -0.13) e.blink = 1.5 + Math.random() * 6;
      const goal = e.life <= 0 || e.blink < 0 ? 0 : e.want;
      e.open += (goal - e.open) * (1 - Math.exp(-(goal < e.open ? 26 : 9) * dt));
      if (e.life <= 0 && e.open < 0.02) this.pairs.splice(i, 1);
    }
    for (let i = 0; i < PAIRS; i++) {
      const e = this.pairs[i];
      if (!e) {
        this.state.setX(i, 0);
        continue;
      }
      const to = e.bold ? w.eye : w.bot;
      const a = Math.atan2(to.x - e.p.x, to.z - e.p.z) - Math.atan2(w.eye.x - e.p.x, w.eye.z - e.p.z);
      this.at.setXYZW(i, e.p.x, e.p.y, e.p.z, e.size);
      this.state.setXYZW(i, e.open, Math.sin(a), 0.55 + 0.45 * Math.min(1, e.size / 0.16), e.tilt + Math.sin(shared.uTime.value * 0.4 + e.p.x) * 0.06);
    }
    this.at.needsUpdate = this.state.needsUpdate = true;
    this.mesh.count = PAIRS;
    const { curtain } = this;
    const k = curtain.material.uniforms.uK;
    k.value += ((w.wall ? 1 : 0) - k.value) * (1 - Math.exp(-2 * dt));
    curtain.visible = k.value > 0.02;
    if (w.wall) {
      curtain.position.set(w.wall.x, w.wall.y + 9, w.wall.z);
      curtain.rotation.y = w.wall.yaw;
    }
  }

  /** Just beyond the light, where there is ground to stand on; or in the wall that walks behind. */
  private place(w: Watch): V3 | null {
    const { world } = this;
    for (let i = 0; i < 8; i++) {
      let x: number;
      let z: number;
      if (w.wall) {
        const side = (Math.random() - 0.5) * 34;
        x = w.wall.x + Math.cos(w.wall.yaw) * side + Math.sin(w.wall.yaw) * 0.6;
        z = w.wall.z - Math.sin(w.wall.yaw) * side + Math.cos(w.wall.yaw) * 0.6;
      } else {
        const a = Math.random() * TAU;
        const d = w.light + 1.6 + Math.random() ** 1.5 * 13;
        x = w.bot.x + Math.cos(a) * d;
        z = w.bot.z + Math.sin(a) * d;
      }
      if (world.room(x, z) < 2.6) continue;
      const y = world.height(x, z) + (Math.random() < 0.16 ? 2.6 + Math.random() * 1.6 : 0.4 + Math.random() * 1.5);
      if (y > world.vault(x, z) - 0.3 || Math.hypot(x - w.eye.x, z - w.eye.z) < SHY + 2) continue;
      if (!world.clear(w.eye, { x, y, z })) continue;
      return { x, y, z };
    }
    return null;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
    this.curtain.geometry.dispose();
    this.curtain.material.dispose();
  }
}
