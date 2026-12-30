import * as THREE from "three";
import { clamp01, damp } from "../core/util";
import { makeRig, play, type Rig } from "./actors";
import { shared } from "./materials";

/** Metres from the soles to the crown. */
const TALL = 1.5;

export interface BotMood {
  x: number; y: number; z: number; yaw: number;
  speed: number;
  /** Radius that keeps the dark away. */
  light: number;
  /** Fire left, 0 to 1. */
  fuel: number;
  melting: boolean;
  /** Foes are close, 0 to 1: it trembles and looks around. */
  fear: number;
  /** The light has been put out for a while. */
  hushed: boolean;
}

/** The little robot of the abyss and the only light the crew has. */
export class Bot {
  readonly root = new THREE.Group();
  private readonly rig: Rig;
  private readonly inner: THREE.Object3D;
  readonly lamp: THREE.PointLight;
  /** The pool of melted floor under its feet. */
  private readonly pool: THREE.Mesh<THREE.CircleGeometry, THREE.ShaderMaterial>;
  private readonly halo: THREE.Sprite;
  private radius = 0;
  private heat = 0;
  private joy = 0;
  private glow = 1;
  private frame = 0;

  constructor(private readonly shadow: number) {
    this.rig = makeRig("kroha", 1.7, TALL, false);
    this.inner = this.rig.root.children[0];
    // In its file it looks along +x and stands around the middle.
    this.inner.rotation.y = -Math.PI / 2;
    this.inner.position.y = TALL / 2;
    this.root.add(this.rig.root);
    this.lamp = new THREE.PointLight(0xffb468, 0, 30, 1.15);
    if (shadow) {
      // Long shadows that walk along the walls: they are half of the fear.
      this.lamp.castShadow = true;
      this.lamp.shadow.mapSize.set(shadow, shadow);
      this.lamp.shadow.camera.near = 0.5;
      this.lamp.shadow.bias = -0.004;
      this.lamp.shadow.normalBias = 0.06;
      this.lamp.shadow.radius = 3;
      this.lamp.shadow.autoUpdate = false;
    }
    this.root.add(this.lamp);
    this.pool = new THREE.Mesh(new THREE.CircleGeometry(3.1, 48).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
      uniforms: { uTime: shared.uTime, uK: { value: 0 } },
      vertexShader: "varying vec2 vU; void main(){ vU = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `varying vec2 vU; uniform float uTime, uK;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + 1.0), f.x), f.y); }
        void main(){
          float r = length(vU); float w = n(vU * 5.0 + uTime * 0.35) * 0.6 + n(vU * 11.0 - uTime * 0.6) * 0.4;
          float edge = uK * (0.72 + 0.28 * w);
          float in_ = smoothstep(edge, edge - 0.16, r);
          float crust = smoothstep(0.42, 0.6, w);
          vec3 c = mix(vec3(1.0, 0.72, 0.26), vec3(0.9, 0.16, 0.03), smoothstep(0.1, 0.9, r / max(edge, 0.01)));
          gl_FragColor = vec4(c * in_ * (1.35 - 0.95 * crust) * 1.4, in_);
          #include <colorspace_fragment>
        }`,
    }));
    this.pool.position.y = 0.16;
    this.pool.renderOrder = 2;
    this.root.add(this.pool);
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d");
    if (g) {
      const f = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      for (let i = 0; i <= 16; i++) f.addColorStop(i / 16, `rgba(255,${190 - i * 4},${120 - i * 5},${0.62 * (1 - i / 16) ** 3.2})`);
      g.fillStyle = f;
      g.fillRect(0, 0, 128, 128);
    }
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    this.halo.position.y = TALL * 0.75;
    this.root.add(this.halo);
  }

  /** Fed: it jumps for joy. */
  cheer() {
    this.joy = 0.9;
  }

  update(dt: number, o: BotMood) {
    const { root, rig, inner } = this;
    const t = shared.uTime.value;
    root.position.set(o.x, o.y, o.z);
    const turn = Math.atan2(Math.sin(o.yaw - root.rotation.y), Math.cos(o.yaw - root.rotation.y));
    root.rotation.y += turn * (1 - Math.exp(-7 * dt));
    const on = o.fuel > 0;
    this.joy = Math.max(0, this.joy - dt);
    if (this.joy > 0) play(rig, "jump", { speed: 1.3 });
    else if (o.speed > 5.4) play(rig, "run", { speed: o.speed / 6 });
    else if (o.speed > 0.4) play(rig, "walk", { speed: Math.max(0.6, o.speed / 3) });
    else play(rig, "idle", { speed: on ? 1 : 0.35 });
    rig.mixer.update(dt);
    // It trembles when they are near, and presses itself down when it has been silenced.
    const shiver = on ? o.fear * 0.014 : 0;
    inner.position.set((Math.random() - 0.5) * shiver, TALL / 2 + Math.random() * shiver * 0.4, (Math.random() - 0.5) * shiver);
    const crouch = o.hushed ? 0.82 : on ? 1 : 0.9;
    rig.root.scale.y = damp(rig.root.scale.y, crouch, 6, dt);
    rig.root.rotation.x = damp(rig.root.rotation.x, o.speed > 5.4 ? 0.14 : on ? 0 : 0.2, 6, dt);
    this.heat = damp(this.heat, o.melting ? 1 : 0, o.melting ? 0.5 : 2.5, dt);
    this.pool.visible = this.heat > 0.02;
    this.pool.material.uniforms.uK.value = this.heat;
    const weak = clamp01(1 - o.fuel / 0.25);
    const flicker = 1 + 0.045 * Math.sin(t * 11) + 0.035 * Math.sin(t * 23 + 1) - weak * 0.4 * Math.max(0, Math.sin(t * 17) * Math.sin(t * 5.3)) - (o.hushed ? 0.3 * Math.max(0, Math.sin(t * 8)) : 0);
    this.glow = damp(this.glow, o.hushed ? 0.1 : on ? 0.6 + 0.4 * Math.min(1, o.fuel * 1.4) : 0.12, o.hushed ? 14 : 4, dt);
    // Out at once, back slowly.
    this.radius = damp(this.radius, o.light, o.light < this.radius ? 9 : 2, dt);
    this.lamp.position.set(0, 2.05 + 0.1 * Math.sin(t * 2.1) + (o.speed > 0.4 ? 0.06 * Math.sin(t * 9) : 0), 0.15);
    this.lamp.distance = this.radius * 1.5;
    this.lamp.intensity = (this.radius * 3.6 + this.heat * 22) * flicker;
    this.lamp.color.setHex(0xffb468).lerp(RED, weak * 0.5);
    this.halo.scale.setScalar((3.4 + this.heat * 3) * flicker);
    this.halo.material.opacity = this.glow * 0.8;
    rig.uFx.value.set(0, 0, 0, 0);
    if (this.shadow && this.frame++ % 2 === 0) this.lamp.shadow.needsUpdate = true;
  }

  dispose() {
    this.rig.mixer.stopAllAction();
    this.rig.root.traverse((o) => { if (o instanceof THREE.Mesh) (o.material as THREE.Material).dispose(); });
    this.pool.geometry.dispose();
    this.pool.material.dispose();
    this.halo.material.map?.dispose();
    this.halo.material.dispose();
    this.lamp.dispose();
  }
}
const RED = new THREE.Color(0xff5a2a);
