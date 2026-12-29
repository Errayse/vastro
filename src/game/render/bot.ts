import * as THREE from "three";
import { damp } from "../core/util";

/** The little robot of the abyss: a brass belly on six legs, a lamp for a head. Built from simple shapes, so it needs no file. */
export class Bot {
  readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly legs: { hip: THREE.Group; phase: number }[] = [];
  private readonly flame: THREE.Mesh;
  private readonly glass: THREE.MeshStandardMaterial;
  private readonly eyes: THREE.MeshBasicMaterial;
  private readonly lamp: THREE.PointLight;
  private readonly head = new THREE.Group();
  private readonly drillBit: THREE.Mesh;
  private readonly trash: { dispose(): void }[] = [];
  private walk = 0;
  private radius = 0;
  private blink = 3;

  constructor() {
    const keep = <T extends { dispose(): void }>(d: T) => { this.trash.push(d); return d; };
    const brass = keep(new THREE.MeshStandardMaterial({ color: 0xc8924a, metalness: 0.55, roughness: 0.42, emissive: 0x2a1605 }));
    const dark = keep(new THREE.MeshStandardMaterial({ color: 0x4a3524, metalness: 0.5, roughness: 0.6 }));
    this.glass = keep(new THREE.MeshStandardMaterial({ color: 0xffe2b0, emissive: 0xffa640, emissiveIntensity: 1.6, transparent: true, opacity: 0.55, roughness: 0.15 }));
    this.eyes = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff2c8).multiplyScalar(1.8) }));
    const add = (to: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
      const mesh = new THREE.Mesh(keep(g), m);
      mesh.position.set(x, y, z);
      to.add(mesh);
      return mesh;
    };
    this.root.scale.setScalar(0.8);
    this.root.add(this.body);
    this.body.position.y = 0.62;
    add(this.body, new THREE.SphereGeometry(0.42, 20, 14).scale(1, 0.78, 1.12), brass);
    add(this.body, new THREE.TorusGeometry(0.42, 0.045, 8, 28).rotateX(Math.PI / 2).scale(1.02, 1, 1.14), dark);
    // The door that is fed with coal.
    add(this.body, new THREE.CylinderGeometry(0.15, 0.15, 0.07, 16).rotateX(Math.PI / 2), dark, 0, -0.02, -0.46);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      add(this.body, new THREE.SphereGeometry(0.035, 6, 5), dark, Math.cos(a) * 0.36, 0.17, Math.sin(a) * 0.41);
    }
    this.body.add(this.head);
    this.head.position.set(0, 0.36, 0.06);
    add(this.head, new THREE.CylinderGeometry(0.2, 0.24, 0.08, 16), brass);
    add(this.head, new THREE.SphereGeometry(0.25, 18, 14).scale(1, 1.15, 1), this.glass, 0, 0.27, 0);
    this.flame = add(this.head, new THREE.OctahedronGeometry(0.13, 1).scale(0.8, 1.35, 0.8), keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc060).multiplyScalar(1.35) })), 0, 0.27, 0);
    add(this.head, new THREE.ConeGeometry(0.27, 0.16, 16), brass, 0, 0.61, 0);
    add(this.head, new THREE.TorusGeometry(0.07, 0.018, 6, 14), brass, 0, 0.74, 0);
    for (const x of [-0.1, 0.1]) add(this.head, new THREE.SphereGeometry(0.052, 10, 8), this.eyes, x, 0.28, 0.235);
    for (let i = 0; i < 6; i++) {
      const side = i < 3 ? -1 : 1;
      const hip = new THREE.Group();
      hip.position.set(side * 0.34, -0.08, ((i % 3) - 1) * 0.32);
      this.body.add(hip);
      add(hip, new THREE.CylinderGeometry(0.04, 0.035, 0.42, 7).rotateZ(side * 1.05), dark, side * 0.17, 0.08, 0);
      add(hip, new THREE.CylinderGeometry(0.035, 0.02, 0.62, 7).rotateZ(side * 0.18), brass, side * 0.39, -0.14, 0);
      this.legs.push({ hip, phase: (i % 2) * Math.PI + (i < 3 ? 0 : Math.PI) });
    }
    this.drillBit = add(this.body, new THREE.ConeGeometry(0.17, 0.5, 9).rotateX(Math.PI), dark, 0, -0.42, 0);
    this.lamp = new THREE.PointLight(0xffbe74, 0, 30, 1.25);
    this.lamp.position.y = 2.6;
    this.root.add(this.lamp);
  }

  /** `light` is the radius that keeps the dark away, `fuel` from 0 to 1. */
  update(dt: number, o: { x: number; y: number; z: number; yaw: number; speed: number; light: number; fuel: number; drill: boolean; t: number }) {
    const { root, body, head } = this;
    root.position.set(o.x, o.y, o.z);
    const turn = Math.atan2(Math.sin(o.yaw - root.rotation.y), Math.cos(o.yaw - root.rotation.y));
    root.rotation.y += turn * (1 - Math.exp(-6 * dt));
    this.walk += dt * o.speed * 4.6;
    const on = o.fuel > 0;
    body.position.y = damp(body.position.y, on ? 0.62 : 0.4, 5, dt) + (on ? Math.abs(Math.sin(this.walk)) * 0.012 * o.speed : 0);
    body.rotation.x = o.drill ? Math.sin(o.t * 46) * 0.03 : 0;
    body.rotation.z = o.drill ? Math.cos(o.t * 39) * 0.03 : Math.sin(this.walk) * 0.02 * Math.min(1, o.speed);
    this.drillBit.visible = o.drill;
    this.drillBit.rotation.y += dt * 22;
    head.rotation.y = Math.sin(o.t * 0.7) * 0.4 * (o.speed > 0.3 ? 0.3 : 1);
    head.rotation.x = on ? 0 : 0.5;
    for (const l of this.legs) {
      const k = Math.min(1, o.speed / 2.5);
      l.hip.rotation.y = Math.sin(this.walk + l.phase) * 0.42 * k;
      l.hip.rotation.x = 0;
      l.hip.position.y = -0.08 + Math.max(0, Math.cos(this.walk + l.phase)) * 0.1 * k;
    }
    this.blink -= dt;
    if (this.blink < -0.12) this.blink = 2 + Math.random() * 3;
    this.eyes.color.setHex(0xfff2c8).multiplyScalar(this.blink < 0 ? 0.1 : on ? 1.8 : 0.25);
    const flicker = 1 + 0.05 * Math.sin(o.t * 11) + 0.04 * Math.sin(o.t * 23 + 1) - (o.fuel < 0.2 ? 0.22 * Math.max(0, Math.sin(o.t * 17)) : 0);
    this.flame.scale.setScalar((0.35 + 0.75 * Math.min(1, o.fuel)) * flicker);
    this.glass.emissiveIntensity = (on ? 0.35 + 0.65 * Math.min(1, o.fuel) : 0.05) * flicker;
    this.radius = damp(this.radius, o.light, 3, dt);
    // Bright in the middle, gone just past the edge that matters.
    this.lamp.distance = this.radius * 1.45;
    this.lamp.intensity = this.radius * 3.9 * flicker;
  }

  dispose() {
    for (const d of this.trash) d.dispose();
    this.lamp.dispose();
  }
}
