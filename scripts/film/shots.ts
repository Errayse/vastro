import * as THREE from "three";
import { BIOMES } from "@/game/data/biomes";
import { HOME } from "@/game/data/levels";
import { makeRig, play } from "@/game/render/actors";
import { SHAPE } from "@/game/render/fx";
import type { View } from "@/game/render/view";
import { ES } from "@/game/sim/protocol";
import { campWorld } from "@/game/world/camp";
import { World } from "@/game/world/world";
import { ahead, day, ease, mix, night, rails, right, Stage, STAR, v } from "./stage";

export interface Shot {
  id: string;
  /** Seconds. The sum of all shots is the length of the film; the sound in `sound.py` is laid along the same times. */
  dur: number;
  /** Builds the set and returns what happens in every frame: `t` in seconds, `k` from 0 to 1. */
  make: (view: View) => (t: number, k: number, dt: number) => void;
}

const AMBER = 0xffb45c;
/** One bar of the music under the second half of the film, 132 beats a minute: the cuts fall on it. */
const BAR = (4 * 60) / 132;
/** A point `f` metres toward the star and `s` metres to the right of `o`. */
const from = (o: THREE.Vector3, f: number, s: number, up = 0) => o.clone().addScaledVector(ahead, f).addScaledVector(right, s).add(v(0, up, 0));
const yawTo = (a: THREE.Vector3, b: THREE.Vector3) => Math.atan2(b.x - a.x, b.z - a.z);
const gardens = () => new World(20261, 0, HOME[0]);
/** Fells what would stand between the eye and the star. */
function open(w: World, eye: THREE.Vector3, to: THREE.Vector3, wide: number) {
  const d = to.clone().sub(eye).setY(0).normalize();
  const free = (p: { x: number; z: number }) => {
    const f = (p.x - eye.x) * d.x + (p.z - eye.z) * d.z;
    const s = Math.abs(-(p.x - eye.x) * d.z + (p.z - eye.z) * d.x);
    return f < -30 || f > 130 || s > wide + f * 0.35;
  };
  w.props = w.props.filter((p) => free(p) || Math.hypot(p.x - eye.x, p.z - eye.z) > 46);
  w.islets = w.islets.filter(free);
}

/** The highest place behind the middle of the island, from where the star stands over it. */
function vista(w: World) {
  const c = v(w.arena.x, 0, w.arena.z);
  let best = c;
  let top = -Infinity;
  for (let f = -110; f < -20; f += 6) {
    for (let s = -40; s <= 40; s += 8) {
      const p = from(c, f, s);
      const h = w.height(p.x, p.z);
      if (h > top) [top, best] = [h, v(p.x, h, p.z)];
    }
  }
  return best;
}

function starShot(broken: boolean): Shot["make"] {
  return (view) => {
    const b = BIOMES[0];
    const w = gardens();
    const eye = vista(w).add(v(0, 5, 0));
    open(w, eye, from(eye, 10, 0), 18);
    const st = new Stage(view, w, day(b));
    st.warm(eye);
    const far = eye.clone().addScaledVector(STAR, 300);
    return (t, k, dt) => {
      if (!broken) {
        st.star(0.72);
        st.relight(day(b), day(b), 0);
        const p = from(eye, -4 + t * 0.9, -3, 7 - ease(0, 5, t) * 2);
        const down = far.clone().add(v(0, 50 - ease(0.3, 5.8, t) * 150, 0));
        st.look(p, down, 72);
        st.grade({ uFlash: 0.10 * (1 - ease(0, 1.4, t)) });
      } else {
        const hit = 1.15;
        const dead = ease(hit, hit + 1.7, t);
        const flare = t < hit ? 0.72 + ease(0.2, hit, t) * 1 : (1.7 * (1 - ease(hit, hit + 1.3, t)));
        st.star(Math.max(0, flare) + (t > hit + 1.3 ? 0.06 * Math.max(0, 1 - (t - hit - 1.3) / 1.2) : 0));
        st.relight(day(b), night(b), dead);
        if (Math.abs(t - hit) < dt / 2) {
          st.fx.ripple(eye.clone().addScaledVector(STAR, 60), 90, 0.09, 1.5);
          st.fx.burst(eye.clone().addScaledVector(STAR, 120), { n: 130, color: 0xffe0a0, color2: 0xff7a2a, speed: 46, size: 2.2, life: 2.6, drag: 0.5, gravity: 9, streak: 0.6 });
        }
        const p = from(eye, 0, -3, 6);
        st.look(p, far.clone().add(v(0, 8 - ease(1.4, 4.6, t) * 60, 0)), 52 + ease(hit, hit + 3, t) * 16, 0, t > hit ? 0.09 * Math.exp(-(t - hit) * 2.2) : 0);
        st.grade({ uFlash: Math.max(0, 1.5 * Math.exp(-Math.abs(t - hit) * (t < hit ? 9 : 2.8))), uDead: 0.35 * dead });
      }
      st.step(dt, eye);
    };
  };
}

export const SHOTS: readonly Shot[] = [
  { id: "light", dur: 6.5, make: starShot(false) },
  { id: "crack", dur: 5, make: starShot(true) },
  {
    // The hush comes for the last lamp.
    id: "hush", dur: 7,
    make: (view) => {
      const w = campWorld(0);
      w.props = w.props.filter((p) => p.model !== "lamp");
      const b = night(BIOMES[0]);
      const st = new Stage(view, w, { ...b, fogDensity: 0.021 });
      const o = v(w.arena.x, w.arena.y, w.arena.z);
      const lampAt = st.ground(from(o, 1, 1.2));
      const lamp = st.prop("lamp", lampAt, yawTo(lampAt, from(o, -8, 0)), 1, 2.2);
      const glow = new THREE.PointLight(AMBER, 60, 26, 1.5);
      glow.position.copy(lampAt).add(v(0, 3.3, 0));
      st.scene.add(glow);
      st.warm(o);
      const mat = lamp.material as THREE.MeshStandardMaterial;
      return (t, k, dt) => {
        const out = 5.1;
        const flicker = t < 2.4 ? 1 : 0.55 + 0.45 * Math.sin(t * 31) * Math.sin(t * 17);
        const on = t < out ? flicker * (1 - ease(2.4, out, t) * 0.45) : Math.max(0, 0.35 - (t - out) * 2);
        glow.intensity = 60 * on;
        mat.color.setScalar(0.16 + 0.84 * on);
        for (let i = 0; i < 9; i++) {
          const a = i * 2.4 + t * (0.8 + (i % 3) * 0.25);
          const r = 9 - ease(0.2, out, t) * (7.3 - (i % 4) * 0.35);
          const p = lampAt.clone().add(v(Math.cos(a) * r, 3.4 + Math.sin(t * 1.9 + i * 2) * 0.8 + (r - 2) * 0.35, Math.sin(a) * r));
          st.foe(i + 1, "moth", p, -a + (i % 2 ? 0.2 : -0.2));
        }
        ([[13, -5.2, 2.3], [16, 4.6, 1.9], [21, -0.8, 2.6], [24, 9, 2], [25, -10, 2.1]] as const).forEach(([f, s, speed], i) => {
          const p = st.ground(from(o, f - Math.max(0, t - 0.8) * speed, s * (1 - k * 0.45)));
          st.foe(20 + i, "mourner", p, yawTo(p, from(o, -8, 0)));
        });
        for (let i = 0; i < 8; i++) {
          const p = st.ground(from(o, 15 + (i % 3) * 2 - Math.max(0, t - 1.2) * (2.7 + (i % 2) * 0.6), (i - 3.5) * 2.1));
          st.foe(30 + i, "shade", p, yawTo(p, from(o, -8, 0)));
        }
        if (Math.abs(t - out) < dt / 2) st.fx.burst(glow.position, { n: 30, color: 0xffd9a0, color2: 0xff8a3a, speed: 2.5, up: 1, size: 0.14, life: 1.6, gravity: 2 });
        st.look(from(o, -9 + t * 0.42, -2.4 + t * 0.12, 1.5), from(o, 4, 0.7, 2.7 - k * 0.5), 66);
        st.grade({ uDead: 0.2 + 0.5 * ease(out - 0.2, out + 1.2, t), uFlash: 0 });
        st.star(0);
        st.step(dt, o);
      };
    },
  },
  {
    // Those who did not look away.
    id: "porcelain", dur: 3.2,
    make: (view) => {
      const w = campWorld(2);
      const st = new Stage(view, w, { ...night(BIOMES[2]), skyLow: 0x5a5a98, fog: 0x34386a, hemiSky: 0x8a90c8, moonIntensity: 1.9, moon: 0xd0d4ff, fogDensity: 0.013 });
      const o = v(w.arena.x, w.arena.y, w.arena.z);
      ([[2, -3.4, 0.9], [5.5, 3.2, 1.05], [10, -6.4, 1], [12, 1.2, 1.15], [17, 8, 1.1], [18, -4, 1.25]] as const).forEach(([f, s, size], i) => {
        const p = st.ground(from(o, f, s), -0.05);
        st.prop("statue", p, yawTo(p, from(o, -20, i % 2 ? 9 : -9)), size, 0.3);
      });
      st.warm(o);
      return (t, k, dt) => {
        st.star(0.02);
        st.look(from(o, -7 + t * 0.7, 1.3 - t * 0.5, 1.7), from(o, 12, 0.3, 4.6 - k * 0.6), 68);
        st.grade({ uDead: 0.3 });
        st.step(dt, o);
      };
    },
  },
  {
    // A wick catches fire inside an automaton.
    id: "wick", dur: 4.3,
    make: (view) => {
      const w = campWorld(2);
      const st = new Stage(view, w, { ...night(BIOMES[2]), hemiSky: 0x5a64a0, moonIntensity: 0.8, fog: 0x232a56, fogDensity: 0.02 });
      const o = st.ground(v(w.arena.x, w.arena.y, w.arena.z));
      const face = yawTo(o, from(o, -10, 3));
      const hero = st.hero("runner", "swift", o, face, "down");
      const lights: { l: THREE.PointLight; i: number }[] = [];
      const mats: THREE.MeshStandardMaterial[] = [];
      hero.root.traverse((q) => {
        if (q instanceof THREE.PointLight) lights.push({ l: q, i: q.intensity });
        if (q instanceof THREE.Mesh) mats.push(q.material as THREE.MeshStandardMaterial);
      });
      const heart = new THREE.PointLight(0xffa850, 0, 9, 1.6);
      st.scene.add(heart);
      st.warm(o);
      let up = false;
      return (t, k, dt) => {
        const lit = t < 0.9 ? 0 : ease(0.9, 1.5, t) * (t < 1.9 ? 0.55 + 0.45 * Math.abs(Math.sin(t * 23)) : 1);
        for (const { l, i } of lights) l.intensity = i * lit * 1.1;
        for (const m of mats) m.color.setScalar(0.3 + 0.7 * lit);
        heart.position.copy(o).add(v(Math.sin(face) * 0.8, 1.25, Math.cos(face) * 0.8));
        heart.intensity = 13 * lit;
        if (!up && t > 1.7) {
          up = true;
          hero.play("idle");
        }
        if (Math.abs(t - 1) < dt / 2 || Math.abs(t - 1.9) < dt / 2) st.fx.burst(heart.position, { n: 34, color: 0xfff0c0, color2: AMBER, speed: 1, up: 0.5, size: 0.035, life: 1.8, gravity: -0.2, spread: 0.6 });
        hero.gun.visible = false;
        const eye = o.clone().add(v(Math.sin(face + 0.42) * (2.5 - k * 1), 0.85 + ease(1.4, 2.9, t) * 0.4, Math.cos(face + 0.42) * (2.5 - k * 1)));
        st.look(eye, o.clone().add(v(0, 0.72 + ease(1.5, 2.9, t) * 0.42, 0)), 62);
        st.grade({ uDead: 0.3 * (1 - lit) });
        st.star(0.03);
        st.step(dt, o);
        hero.gun.visible = false;
      };
    },
  },
  {
    // Vera and tram number zero.
    id: "vera", dur: 6,
    make: (view) => {
      const w = campWorld(0);
      const st = new Stage(view, w, { ...night(BIOMES[0]), skyMid: 0x123a4c, skyLow: 0x3f8a8a, aurora: 0x3cc89c, fog: 0x1f4c5c, moonIntensity: 1.7, hemiSky: 0x7ab0c8 });
      const tram = w.props.find((p) => p.model === "tram");
      const at = v(w.spawn.x, w.spawn.y, w.spawn.z);
      const door = tram ? v(tram.x, tram.y, tram.z) : at;
      const out = at.clone().sub(door).setY(0).normalize();
      const along = v(-out.z, 0, out.x);
      const stand = st.ground(door.clone().addScaledVector(out, 4.7).addScaledVector(along, 1.2));
      const vera = makeRig("vera", 1.3, 1, true);
      const yaw = Math.atan2(out.x, out.z) + 0.25;
      vera.root.position.copy(stand);
      vera.root.rotation.y = yaw;
      play(vera, "idle");
      st.scene.add(vera.root);
      const warm = new THREE.PointLight(0xffd0a0, 9, 7, 1.7);
      warm.position.copy(stand).addScaledVector(out, 1.6).addScaledVector(along, -1.4).add(v(0, 2.3, 0));
      const cabin = new THREE.PointLight(0xffb060, 7, 12, 1.5);
      cabin.position.copy(door).addScaledVector(out, 3.4).add(v(0, 3.4, 0));
      st.scene.add(warm, cabin);
      st.warm(stand);
      return (t, k, dt) => {
        vera.mixer.update(dt);
        const eye = stand.clone().addScaledVector(out, 4.6 - ease(0, 6, t) * 2.3).addScaledVector(along, -2.3 + k * 1.2).add(v(0, 1.25 + 0.2 * (1 - k), 0));
        eye.y = Math.max(eye.y, w.height(eye.x, eye.z) + 0.9);
        st.look(eye, stand.clone().addScaledVector(along, -1.5 + k * 0.85).add(v(0, 1.75 - k * 0.45, 0)), 72);
        st.star(0.08);
        st.grade({});
        st.step(dt, stand);
      };
    },
  },
  {
    // The line that ends in the sky.
    id: "ride", dur: BAR * 6 - 6,
    make: (view) => {
      const w = gardens();
      const st = new Stage(view, w, { ...night(BIOMES[0]), skyMid: 0x14324e, skyLow: 0x3b7486, aurora: 0x40d8a4, fog: 0x1e4356, fogDensity: 0.0058, moonIntensity: 1.8, hemiSky: 0x7aa4c8 });
      const c = v(w.arena.x, 34, w.arena.z);
      const curve = new THREE.CatmullRomCurve3([[-190, 50, 6], [-120, 34, 9], [-60, 12, 18], [0, -6, 30], [70, -10, 44], [150, 10, 74], [270, 4, 130]].map(([f, s, up]) => from(c, f, s, up)));
      rails(st.scene, curve);
      for (let i = 0; i < 22; i++) {
        const u = 0.16 + i * 0.026;
        const p = curve.getPointAt(u);
        const d = curve.getTangentAt(u);
        const s = i % 2 ? 1 : -1;
        st.prop("lamp", p.clone().add(v(-d.z * 3.1 * s, -0.5, d.x * 3.1 * s)), Math.atan2(d.x, d.z), 0.95, 1.7);
      }
      const car = new THREE.Group();
      const body = st.prop("tram", v(0, 0.62, 0), 0, 1, 1.9);
      car.add(body);
      const head = new THREE.SpotLight(0xffe0a8, 900, 90, 0.42, 0.7, 1.3);
      head.position.set(0, 2.4, 6);
      head.target.position.set(0, 0.5, 30);
      const inside = new THREE.PointLight(0xffb060, 50, 18, 1.5);
      inside.position.set(3.2, 2.6, 0);
      car.add(head, head.target, inside);
      st.scene.add(car);
      st.warm(c);
      return (t, k, dt) => {
        const u = 0.27 + k * 0.23;
        const p = curve.getPointAt(u);
        const d = curve.getTangentAt(u);
        car.position.copy(p);
        car.lookAt(p.clone().add(d));
        const side = v(-d.z, 0, d.x).normalize();
        for (const s of [-1, 1]) {
          const wheel = p.clone().addScaledVector(d, -4).addScaledVector(side, s * 1.45).add(v(0, 0.5, 0));
          st.fx.burst(wheel, { n: 3, color: 0xfff0c0, color2: 0xff8a30, speed: 3.4, up: 1.2, size: 0.13, life: 0.7, gravity: 9, streak: 1, dir: d.clone().multiplyScalar(-9) });
        }
        const eye = p.clone().addScaledVector(d, -15 + k * 1.5).addScaledVector(side, -9.5 + k * 5).add(v(0, 5.4 - k * 2.1, 0));
        st.look(eye, p.clone().addScaledVector(d, 22).addScaledVector(side, 1.5).add(v(0, 6.5 + k * 4, 0)), 84, -0.05 + k * 0.06, 0.012);
        st.star(0.1);
        st.grade({ uSpeed: 0.12 });
        st.step(dt, p);
      };
    },
  },
  {
    id: "gunner", dur: BAR,
    make: (view) => {
      const w = campWorld(1);
      const st = new Stage(view, w, BIOMES[1]);
      const o = st.ground(v(w.arena.x, 0, w.arena.z));
      const to = from(o, 0, 14);
      const yaw = yawTo(o, to);
      const hero = st.hero("gunner", "revolver", o, yaw, "shoot");
      st.warm(o);
      let n = 0;
      return (t, _k, dt) => {
        [[8, -2.4], [10, 0.4], [12, 2.8], [7.5, 2.4]].forEach(([d, s], i) => {
          if (t < 0.32 * i + 0.4) st.foe(i + 1, "shade", st.ground(from(o, s, d - t * 2.2)), yaw + Math.PI);
          else if (t < 0.32 * i + 0.4 + dt) {
            const p = st.ground(from(o, s, d - t * 2.2), 0.6);
            st.kill(i + 1);
            st.fx.death(p, 0x9a6cff, 1.6);
          }
        });
        st.look(from(o, -1.5 + t * 0.25, 3 - t * 0.35, 1.2), from(o, 0.25, 0, 1.5), 66, 0.05);
        st.star(0.2);
        st.step(dt, o);
        const m = st.aim(hero);
        if (t >= 0.08 + n * 0.32 && n < 4) {
          const [d, s] = [[8, -2.4], [10, 0.4], [12, 2.8], [7.5, 2.4]][n++];
          st.shoot(m, st.ground(from(o, s, d - t * 2.2), 0.6), 0xffc070, 0.11);
        }
        st.grade({ uFlash: 0.05 });
      };
    },
  },
  {
    id: "runner", dur: BAR,
    make: (view) => {
      const w = campWorld(0);
      const st = new Stage(view, w, BIOMES[0]);
      const o = v(w.arena.x, 0, w.arena.z);
      const hero = st.hero("runner", "smg", o, 0, "run");
      const line = w.camp?.line.yaw ?? 0;
      const go = v(Math.sin(line), 0, Math.cos(line));
      const across = v(-go.z, 0, go.x);
      const start = v(w.camp?.line.x ?? 0, 0, w.camp?.line.z ?? 0);
      st.warm(start.clone().addScaledVector(go, 12));
      return (t, k, dt) => {
        const p = st.ground(start.clone().addScaledVector(go, 2 + t * 12.5));
        hero.root.position.copy(p);
        hero.root.rotation.y = line;
        st.fx.burst(p.clone().add(v(0, 0.9, 0)).addScaledVector(go, -0.4), { n: 4, color: 0x8ffff0, color2: 0x2ac8c0, speed: 0.7, size: 0.22, life: 0.5, drag: 1 });
        st.fx.beam(p.clone().add(v(0, 0.95, 0)).addScaledVector(go, -0.3), p.clone().add(v(0, 0.95, 0)).addScaledVector(go, -1.1), 0x5fe3d0, 0.22, 0.32);
        [[8, 1.7], [12.5, 2.2], [17, 1.6]].forEach(([f, s], i) => {
          const q = st.ground(start.clone().addScaledVector(go, f).addScaledVector(across, s), 0);
          const passed = 2 + t * 12.5 > f - 0.5;
          if (!passed) st.foe(i + 1, "crab", q, line + Math.PI, ES.wind);
          else if (2 + (t - dt) * 12.5 <= f - 0.5) {
            st.kill(i + 1);
            st.fx.death(q.clone().add(v(0, 0.6, 0)), 0x5fe3d0, 2);
          }
        });
        st.look(p.clone().addScaledVector(go, 2.9 - k * 0.9).addScaledVector(across, -1.7).add(v(0, 0.8, 0)), p.clone().addScaledVector(go, 0.2).add(v(0, 1.05, 0)), 82, -0.07, 0.02);
        st.star(0.2);
        st.grade({ uSpeed: 0.9 });
        st.step(dt, p);
      };
    },
  },
  {
    id: "stoker", dur: BAR,
    make: (view) => {
      const w = campWorld(1);
      const st = new Stage(view, w, { ...BIOMES[1], skyLow: 0xd8743c });
      const o = st.ground(from(v(w.arena.x, 0, w.arena.z), 0, 0));
      const to = from(o, 3, 12);
      const yaw = yawTo(o, to);
      const hero = st.hero("stoker", "flame", o, yaw, "shoot");
      st.warm(o);
      const dir = to.clone().sub(o).setY(0).normalize();
      return (t, k, dt) => {
        [[7, -1.6], [8.5, 1.4], [6.4, 0.4], [10, -0.4]].forEach(([f, s], i) => {
          const p = st.ground(o.clone().addScaledVector(dir, f - t * 1.2).addScaledVector(v(-dir.z, 0, dir.x), s));
          const end = 0.5 + i * 0.24;
          if (t < end) st.foe(i + 1, i === 3 ? "brute" : "wick", p, yaw + Math.PI, i === 3 ? ES.wind : ES.move);
          else if (t < end + dt) {
            st.kill(i + 1);
            st.fx.explosion(p.clone().add(v(0, 0.8, 0)), 3.4, 0xff7a2a, 0xffe0a0, "fire");
          }
        });
        st.look(o.clone().addScaledVector(dir, 4.6 - k * 0.6).addScaledVector(v(-dir.z, 0, dir.x), 2.7).add(v(0, 1, 0)), o.clone().addScaledVector(dir, 0.9).add(v(0, 1.4, 0)), 78, 0.05, 0.02);
        st.star(0.2);
        st.step(dt, o);
        const m = st.aim(hero);
        // Several puffs a frame, spread along the way, or the jet falls apart into beads.
        for (let i = 0; i < 6; i++) {
          st.fx.burst(m.clone().addScaledVector(dir, i * 0.11), { n: 1, color: 0xff8a2a, color2: 0xd02c06, speed: 0.9, up: 0.4, size: 0.34, grow: 2.6, life: 0.55, drag: 1.6, add: 0.55, dir: dir.clone().multiplyScalar(16), shape: SHAPE.puff });
        }
        if (Math.round(t / dt) % 3 === 0) st.fx.light(m.clone().addScaledVector(dir, 2), 0xff8a3a, 70, 0.2);
        st.grade({ uWarm: 0.3 });
      };
    },
  },
  {
    id: "stargazer", dur: BAR,
    make: (view) => {
      const w = campWorld(2);
      const st = new Stage(view, w, BIOMES[2]);
      const o = st.ground(v(w.arena.x, 0, w.arena.z));
      const yaw = yawTo(o, from(o, 4, -12));
      const hero = st.hero("stargazer", "tesla", o, yaw, "shoot");
      const dir = v(Math.sin(yaw), 0, Math.cos(yaw));
      const side = v(-dir.z, 0, dir.x);
      st.warm(o);
      return (t, k, dt) => {
        const foes = [[3.4, -1.8], [4.6, -2.8], [2.2, -3.2], [5.6, -1.4]].map(([f, s]) => o.clone().addScaledVector(dir, f - t).addScaledVector(side, s).add(v(0, 2.3, 0)));
        foes.forEach((p, i) => {
          if (t < 1.05 + i * 0.08) st.foe(i + 1, "moth", p, yaw + Math.PI, ES.stun);
          else if (t < 1.05 + i * 0.08 + dt) {
            st.kill(i + 1);
            st.fx.death(p, 0x9db4ff, 1.8);
          }
        });
        st.look(o.clone().addScaledVector(dir, 3.3 - k * 0.5).addScaledVector(side, 2.1).add(v(0, 0.95, 0)), o.clone().addScaledVector(dir, 0.7).addScaledVector(side, -0.7).add(v(0, 1.7, 0)), 78, -0.05);
        st.star(0.2);
        st.step(dt, o);
        const m = st.aim(hero, 0.1);
        if (t > 0.15 && t < 1.25 && Math.round(t / dt) % 2 === 0) {
          let a: THREE.Vector3 = m;
          for (const p of foes) {
            st.fx.lightning(a, p, 0xa8b8ff, 0.16, 0.14);
            a = p;
          }
          st.fx.light(foes[1], 0x9db4ff, 60, 0.15);
          st.fx.light(m, 0x9db4ff, 24, 0.15);
        }
        st.grade({});
      };
    },
  },
  {
    // A lighthouse wakes up.
    id: "beacon", dur: BAR * 2,
    make: (view) => {
      const w = campWorld(0);
      const st = new Stage(view, w, { ...night(BIOMES[0]), skyMid: 0x123a4c, skyLow: 0x2f7274, fog: 0x1a4250, moonIntensity: 1.5 });
      const o = st.ground(v(w.arena.x, 0, w.arena.z));
      const at = st.ground(from(o, 4, 0));
      st.prop("beacon", at, yawTo(at, from(o, -10, 0)), 1, 1.8);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.6, 220, 20, 1, true).translate(0, 110, 0), new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uOn: { value: 0 } },
        vertexShader: "varying vec2 vU; varying float vF; void main(){ vU = uv; vec4 mv = modelViewMatrix * vec4(position,1.0); vF = abs(dot(normalize(normalMatrix * normal), normalize(mv.xyz))); gl_Position = projectionMatrix * mv; }",
        fragmentShader: "varying vec2 vU; varying float vF; uniform float uOn; void main(){ float a = pow(vF, 2.2) * pow(1.0 - vU.y, 1.6) * uOn; gl_FragColor = vec4(vec3(1.0, 0.7, 0.36) * a * 1.5, a); }",
      }));
      beam.position.copy(at).add(v(0, 7.4, 0));
      beam.frustumCulled = false;
      const lamp = new THREE.PointLight(AMBER, 0, 60, 1.2);
      lamp.position.copy(at).add(v(0, 7.6, 0));
      st.scene.add(beam, lamp);
      const crew = ([["gunner", "revolver", -3.4, -0.6], ["runner", "smg", -1.4, 1.1], ["stoker", "flame", 1.6, 0.7], ["stargazer", "tesla", 3.8, -0.4]] as const).map(([cls, gun, s, f]) => {
        const p = st.ground(from(o, f, s));
        return st.hero(cls, gun, p, yawTo(p, from(at, 0, s * 0.4)), "idle");
      });
      st.warm(o);
      return (t, k, dt) => {
        const on = ease(0.55, 0.95, t);
        const u = beam.material as THREE.ShaderMaterial;
        u.uniforms.uOn.value = on * (1 + 1.4 * Math.exp(-Math.max(0, t - 0.7) * 3));
        beam.scale.set(0.5 + on, 1, 0.5 + on);
        lamp.intensity = 260 * on;
        if (Math.abs(t - 0.65) < dt / 2) {
          st.fx.ripple(lamp.position, 26, 0.05, 0.9);
          st.fx.ring(at, 26, 60, AMBER);
          st.fx.burst(lamp.position, { n: 90, color: 0xfff0c8, color2: 0xff9a40, speed: 11, up: 3, size: 0.24, life: 2.4, gravity: 4, streak: 0.7 });
        }
        if (Math.abs(t - 1.9) < dt / 2) for (const c of crew) c.play("cheer");
        st.look(from(o, -9.6 + k * 1.2, -1.6 + k * 1.2, 1.1), from(o, 4, 0, 4.7 + ease(0.6, 3.4, t) * 1.3), 86);
        st.star(0.1 + 0.25 * on);
        st.grade({ uFlash: 0.7 * Math.exp(-Math.abs(t - 0.7) * (t < 0.7 ? 18 : 4)) });
        st.step(dt, o);
      };
    },
  },
  {
    // The bell-ringer.
    id: "ringer", dur: BAR,
    make: (view) => {
      const w = campWorld(1);
      const st = new Stage(view, w, { ...BIOMES[1], skyTop: 0x140a2c, skyMid: 0x5a2448, skyLow: 0xd8743c, fog: 0x6a3444 });
      const o = st.ground(v(w.arena.x, 0, w.arena.z));
      const boss = st.ground(from(o, 9, 0));
      const hero = st.hero("stoker", "cannon", st.ground(from(o, -3.2, -1.7)), yawTo(o, boss), "shoot");
      const rig = makeRig("ringer", 1.6, 1, true);
      rig.root.position.copy(boss);
      rig.root.rotation.y = yawTo(boss, o);
      play(rig, "slam", { once: true });
      rig.mixer.update(0.45);
      st.scene.add(rig.root);
      st.warm(o);
      return (t, k, dt) => {
        rig.mixer.update(dt);
        const hit = 0.85;
        if (Math.abs(t - hit) < dt / 2) {
          const p = st.ground(from(o, 5, 0), 0.4);
          st.fx.explosion(p, 7, 0xff9a40, 0xffe2a0);
          st.fx.ring(p, 22, 40, 0xffa850);
        }
        st.look(from(o, -7.4 + k * 0.8, 1.9, 1.2), from(o, 6, -0.2, 4.4), 86, 0.03, t > hit ? 0.2 * Math.exp(-(t - hit) * 4) : 0);
        st.star(0.25);
        st.grade({ uFlash: t > hit ? 0.35 * Math.exp(-(t - hit) * 7) : 0 });
        st.step(dt, o);
        st.aim(hero, 0.25);
      };
    },
  },
  {
    // The queen of the moths flies over.
    id: "queen", dur: BAR,
    make: (view) => {
      const w = campWorld(0);
      const st = new Stage(view, w, { ...BIOMES[0], skyTop: 0x060d24, skyMid: 0x12405a, skyLow: 0x3f8a8a, fog: 0x1f5562 });
      const o = st.ground(v(w.arena.x, 0, w.arena.z));
      const a = st.hero("gunner", "shotgun", st.ground(from(o, -1, -1.5)), yawTo(o, from(o, 10, 0)), "shoot");
      const b = st.hero("stargazer", "pleiad", st.ground(from(o, -0.6, 1.6)), yawTo(o, from(o, 10, 0)), "shoot");
      st.warm(o);
      return (t, k, dt) => {
        const p = from(o, 30 - t * 15, 2 - k * 2, 11 - k * 2.2);
        st.foe(1, "mothqueen", p, yawTo(p, o), ES.leap);
        for (let i = 0; i < 8; i++) {
          const q = from(o, 27 - t * 12 + (i % 3) * 3, (i - 3.5) * 3.6, 5 + Math.sin(t * 3 + i) + (i % 2) * 2);
          st.foe(10 + i, "moth", q, yawTo(q, o));
        }
        st.look(from(o, -6.2, 0.5 + k * 0.4, 0.8), from(o, 9, 0, 5.2 + k * 2.2), 88, -0.04, 0.03 * k);
        st.star(0.3);
        st.grade({});
        st.step(dt, o);
        [a, b].forEach((h, i) => {
          const m = st.aim(h, 0.42);
          if ((Math.round(t / dt) + i * 3) % 6 === 0) st.shoot(m, p.clone().add(v((st.rng() - 0.5) * 3, -0.6, (st.rng() - 0.5) * 3)), i ? 0xb0c0ff : 0xffc070, 0.13);
        });
      };
    },
  },
  {
    // She hears them.
    id: "star", dur: 4.2,
    make: (view) => {
      const w = gardens();
      const eye = vista(w);
      w.props = [];
      w.islets = [];
      const st = new Stage(view, w, night(BIOMES[0]));
      st.warm(eye);
      return (t, k, dt) => {
        const beat = Math.exp(-(((t - 1.1) % 1.6) + 1.6) % 1.6 * 2.6);
        st.star(0.04 + ease(0.4, 3.6, t) * 0.5 + 0.22 * beat * ease(0.8, 1.2, t));
        st.look(from(eye, 0, 0, 8), eye.clone().add(v(0, 8, 0)).addScaledVector(STAR, 300), 46 - k * 12);
        st.grade({});
        st.step(dt, eye);
      };
    },
  },
  {
    // The sky behind the logo; the logo itself is drawn over it in film.ts.
    id: "logo", dur: 7.6,
    make: (view) => {
      const b = { ...night(BIOMES[0]), skyMid: 0x112a48, skyLow: 0x2c5a72, aurora: 0x35c498, fog: 0x1c3a52 };
      const w = gardens();
      const eye = vista(w);
      open(w, eye, from(eye, -60, 120), 30);
      const st = new Stage(view, w, b);
      st.warm(eye);
      return (t, k, dt) => {
        // The star is in the logo now, so the camera looks away from the one in the sky.
        st.look(from(eye, 0, 0, 9 - k), from(eye, -60, 120, 34), 74);
        st.star(0.3);
        st.grade({});
        st.step(dt, eye);
      };
    },
  },
];
