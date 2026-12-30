import { clamp, dampAngle, range, TAU, type V3 } from "../core/util";
import { has } from "../data/ranks";
import type { Enemy, HostSim } from "./host";
import { ES, type PlayerState } from "./protocol";

export function rotY(v: V3, a: number): V3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: v.x * c + v.z * s, y: v.y, z: -v.x * s + v.z * c };
}
export function norm(v: V3): V3 {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

const at = (e: V3, h: number): V3 => ({ x: e.x, y: e.y + h, z: e.z });
const pace = (e: Enemy) => (has(e.affixes, "haste") ? 1.35 : 1);

function sees(sim: HostSim, e: Enemy, h: number, t: PlayerState) {
  return sim.world.clear(at(e, h), at(t, 1.3));
}

/** A strip of danger along the ground, its height taken from the terrain. */
export function strip(sim: HostSim, from: V3, yaw: number, back: number, len: number, w: number, delay: number, run: number, dmg: number, color: number) {
  const a = { x: from.x - Math.sin(yaw) * back, y: 0, z: from.z - Math.cos(yaw) * back };
  const b = { x: from.x + Math.sin(yaw) * len, y: 0, z: from.z + Math.cos(yaw) * len };
  a.y = sim.world.height(a.x, a.z);
  b.y = sim.world.height(b.x, b.z);
  sim.emit({ k: "line", a, b, w, delay, run, dmg, color });
}

/** Pack hunter: spreads around the prey, feints aside and may chain two leaps. */
export function aiShade(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const dx = t.x - e.x;
  const dz = t.z - e.z;
  const d = Math.hypot(dx, dz);
  if (e.state === ES.leap) {
    if (!sim.flyLeap(e, dt)) return;
    if (e.sub > 0) {
      e.sub--;
      sim.set(e, ES.wind, 0.24);
      return;
    }
    sim.set(e, ES.move);
    e.cd = range(sim.rng, 1, 2) / pace(e);
    return;
  }
  if (e.state === ES.wind) {
    sim.settle(e, dt);
    e.yaw = dampAngle(e.yaw, Math.atan2(dx, dz), 12, dt);
    if (e.t <= 0) sim.leapTo(e, sim.lead(t, 0.4), clamp(d / 17, 0.34, 0.75));
    return;
  }
  e.state = ES.move;
  if (d < 9.5 && e.cd <= 0) {
    if (d > 4.5 && sim.rng() < 0.32) {
      // A short hop aside breaks the aim, the real leap follows from the new angle.
      const s = sim.rng() < 0.5 ? 1 : -1;
      const p = { x: e.x - (dz / d) * 4.2 * s + (dx / d) * 1.5, y: 0, z: e.z + (dx / d) * 4.2 * s + (dz / d) * 1.5 };
      p.y = sim.world.height(p.x, p.z);
      if (p.y > -3) {
        e.sub = 1;
        sim.leapTo(e, p, 0.36);
        return;
      }
    }
    e.sub = sim.rng() < 0.12 + sim.stage * 0.1 ? 1 : 0;
    sim.set(e, ES.wind, 0.32);
    return;
  }
  // Each one comes from its own side, so a pack closes a ring instead of a queue.
  const side = Math.sin(e.phase) * clamp((d - 4) / 14, 0, 0.85) + Math.sin(sim.time * 2.4 + e.phase) * (d > 6 ? 0.4 : 0.1);
  const back = d < 3 ? -0.5 : 1;
  sim.walk(e, dx * back + dz * side, dz * back - dx * side, e.def.speed * slow * pace(e) * (e.elite ? 1.15 : 1), dt);
}

/** Living bomb: runs, then throws itself and goes off in the air by your side. */
export function aiWick(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const dx = t.x - e.x;
  const dz = t.z - e.z;
  const d = Math.hypot(dx, dz);
  if (e.state === ES.leap) {
    if (sim.flyLeap(e, dt)) sim.set(e, ES.fuse, 0.42);
    return;
  }
  if (e.state === ES.fuse) {
    e.state = ES.move;
    sim.walk(e, dx, dz, e.def.speed * 0.45, dt);
    e.state = ES.fuse;
    if (e.t <= 0) {
      const c = sim.center(e);
      sim.emit({ k: "tele", p: { ...c, y: e.y }, r: 4.4, delay: 0, dmg: sim.dmgOut(e), color: 0xff5fae, big: false });
      sim.emit({ k: "zone", kind: "fire", p: { x: e.x, y: e.y, z: e.z }, r: 2.8, dur: 3.2, dmg: Math.round(sim.dmgOut(e) * 0.2) });
      sim.kill(e, -1, false);
    }
    return;
  }
  e.state = ES.move;
  if (d < 3.4) {
    sim.set(e, ES.fuse, 0.7);
    return;
  }
  if (e.cd <= 0 && d > 6 && d < 12) {
    e.cd = range(sim.rng, 2.4, 4);
    if (sim.rng() < 0.55) {
      sim.leapTo(e, sim.lead(t, 0.45), clamp(d / 16, 0.45, 0.8));
      return;
    }
  }
  sim.walk(e, dx, dz, e.def.speed * slow * pace(e), dt);
}

/** Circles overhead, then spits a fan or folds its wings and dives. */
export function aiMoth(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const face = Math.atan2(t.x - e.x, t.z - e.z);
  if (e.state === ES.leap) {
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    e.z += e.vz * dt;
    const low = e.y < sim.world.height(e.x, e.z) + 0.8;
    if (e.t <= 0 || low) {
      e.vy = 8;
      sim.set(e, ES.move);
      e.cd = range(sim.rng, 1.8, 3.2) / pace(e);
    }
    return;
  }
  if (e.state === ES.wind) {
    e.vx *= 0.9;
    e.vz *= 0.9;
    e.y += dt * 1.5;
    e.yaw = dampAngle(e.yaw, face, 12, dt);
    if (e.t > 0) return;
    if (e.sub === 1) {
      const d = sim.aim(e, t, 19, 0.6);
      e.vx = d.x * 19;
      e.vy = d.y * 19;
      e.vz = d.z * 19;
      sim.set(e, ES.leap, 1.1);
      return;
    }
    const base = sim.aim(e, t, 20, 0.7);
    const fan = e.elite ? 5 : sim.rng() < 0.4 ? 3 : 1;
    sim.shoot(e, "spit", Array.from({ length: fan }, (_, i) => rotY(base, (i - (fan - 1) / 2) * 0.15)), 20, 0);
    sim.set(e, ES.move);
    e.cd = range(sim.rng, 1.6, 2.8) / pace(e);
    return;
  }
  e.state = ES.move;
  e.a += dt * 0.7;
  const r = 8 + Math.sin(e.phase) * 2.5;
  sim.hover(e, t.x + Math.cos(e.a + e.phase) * r, t.y + 4.5 + Math.sin(sim.time * 1.7 + e.phase) * 1.4, t.z + Math.sin(e.a + e.phase) * r, e.def.speed * slow * pace(e), 3, dt);
  e.yaw = dampAngle(e.yaw, face, 7, dt);
  if (e.cd <= 0 && Math.hypot(t.x - e.x, t.z - e.z) < 17) {
    e.sub = sim.rng() < 0.45 ? 1 : 0;
    sim.set(e, ES.wind, e.sub ? 0.5 : 0.35);
  }
}

/** Keeps its distance: orbs that turn after you, and a wave of tears along the ground. */
export function aiMourner(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const dx = t.x - e.x;
  const dz = t.z - e.z;
  const d = Math.hypot(dx, dz);
  if (e.state === ES.cast) {
    sim.settle(e, dt);
    e.yaw = dampAngle(e.yaw, Math.atan2(dx, dz), 8, dt);
    if (e.t > 0) return;
    if (e.move === 1) {
      const n = e.elite ? 3 : 1;
      for (let i = 0; i < n; i++) strip(sim, e, e.yaw + (i - (n - 1) / 2) * 0.4, -1.2, Math.min(30, d + 9), 1.5, 0.5, 0.95, sim.dmgOut(e), 0x6fd8ff);
    } else {
      const from = { x: e.x + Math.sin(e.yaw) * 0.8, y: e.y + 1.4 * e.scale, z: e.z + Math.cos(e.yaw) * 0.8 };
      const base = sim.aim(from, t, 15, 0.5);
      const n = e.elite ? 5 : 3;
      sim.shoot(e, "orb", Array.from({ length: n }, (_, i) => rotY(base, (i - (n - 1) / 2) * 0.17)), 15, 1.1, from);
    }
    sim.set(e, ES.move);
    e.cd = range(sim.rng, 2.2, 3.4) / pace(e);
    return;
  }
  e.state = ES.move;
  if (e.cd <= 0 && d < 34 && sees(sim, e, 1.8, t)) {
    e.move = d < 26 && Math.abs(t.y - e.y) < 3 && sim.rng() < 0.45 ? 1 : 0;
    sim.set(e, ES.cast, 0.85);
    return;
  }
  const want = d > 21 ? 1 : d < 13 ? -1 : 0;
  const side = Math.sin(sim.time * 0.35 + e.phase) > 0 ? 1 : -1;
  sim.walk(e, dx * want + dz * side * 0.7, dz * want - dx * side * 0.7, e.def.speed * slow * pace(e) * (d > 30 ? 1.7 : 1), dt);
  e.yaw = dampAngle(e.yaw, Math.atan2(dx, dz), 10, dt);
}

const ROCK_G = 20;
/** Siege beast: slams, splits the ground ahead, leaps, and throws rocks at those who run. */
export function aiBrute(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const dx = t.x - e.x;
  const dz = t.z - e.z;
  const d = Math.hypot(dx, dz);
  if (e.state === ES.leap) {
    if (sim.flyLeap(e, dt)) {
      sim.set(e, ES.attack, 0.6);
      e.cd = range(sim.rng, 1.8, 2.8);
    }
    return;
  }
  if (e.state === ES.attack) {
    sim.settle(e, dt);
    if (e.sub === 1 && e.t < 0.62) {
      e.sub = 0;
      strip(sim, e, e.yaw, -4, 19, 1.7, 0.12, 0.55, Math.round(sim.dmgOut(e) * 0.8), 0x58f0ff);
    }
    if (e.t <= 0) sim.set(e, ES.move);
    return;
  }
  e.state = ES.move;
  if (e.cd <= 0 && d < 5.4) {
    const p = { x: e.x + (dx / (d || 1)) * 2.6, y: e.y, z: e.z + (dz / (d || 1)) * 2.6 };
    e.yaw = Math.atan2(dx, dz);
    sim.emit({ k: "tele", p, r: 4.6 * e.scale, delay: 0.72, dmg: sim.dmgOut(e), color: 0x58f0ff, big: true });
    sim.set(e, ES.attack, 1.35);
    e.sub = 1;
    e.cd = 2.2;
    return;
  }
  if (e.cd <= 0 && d > 11 && d < 34 && sim.rng() < dt * 1.3) {
    const throws = d > 22 || sim.rng() < 0.45;
    const time = clamp(d / (throws ? 21 : 19), 0.75, 1.4);
    const p = sim.lead(t, time * 0.7);
    p.y = sim.world.height(p.x, p.z);
    if (p.y > -3) {
      const n = throws && e.elite ? 3 : 1;
      for (let i = 0; i < n; i++) {
        const q = { x: p.x + Math.cos(i * 2.4) * i * 3.4, y: 0, z: p.z + Math.sin(i * 2.4) * i * 3.4 };
        q.y = sim.world.height(q.x, q.z);
        sim.emit({ k: "tele", p: q, r: (throws ? 4.2 : 5.4) * e.scale, delay: time, dmg: sim.dmgOut(e), color: 0x58f0ff, big: true });
        if (!throws) continue;
        const from = at(e, 3.1 * e.scale);
        sim.emit({ k: "proj", kind: "rock", dmg: 0, home: 0, list: [[from.x, from.y, from.z, (q.x - from.x) / time, (q.y - from.y) / time + (ROCK_G * time) / 2, (q.z - from.z) / time]] });
      }
      if (throws) {
        e.yaw = Math.atan2(dx, dz);
        sim.emit({ k: "cue", c: "throw", p: at(e, 2) });
        sim.set(e, ES.attack, 1);
        e.sub = 0;
        e.cd = range(sim.rng, 2.2, 3.4);
      } else sim.leapTo(e, p, time);
      return;
    }
  }
  sim.walk(e, dx, dz, e.def.speed * slow * pace(e) * (d > 18 ? 1.5 : 1), dt);
}

/** Walking shield: bullets slide off its front. It charges, then stands open for a moment. */
export function aiCrab(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const dx = t.x - e.x;
  const dz = t.z - e.z;
  const d = Math.hypot(dx, dz);
  const face = Math.atan2(dx, dz);
  if (e.state === ES.stun || e.state === ES.attack) {
    sim.settle(e, dt);
    if (e.t <= 0) sim.set(e, ES.move);
    return;
  }
  if (e.state === ES.wind) {
    sim.settle(e, dt);
    e.yaw = dampAngle(e.yaw, face, 6, dt);
    if (e.t <= 0) {
      e.vx = Math.sin(e.yaw) * 19;
      e.vz = Math.cos(e.yaw) * 19;
      sim.set(e, ES.roll, clamp((d + 7) / 19, 0.6, 1.25));
    }
    return;
  }
  if (e.state === ES.roll) {
    const px = e.x;
    const pz = e.z;
    sim.settle(e, dt);
    const went = Math.hypot(e.x - px, e.z - pz) / dt;
    if (e.t <= 0 || went < 9) {
      const wall = went < 9;
      if (wall) sim.emit({ k: "cue", c: "crash", p: at(e, 1) });
      sim.set(e, ES.stun, wall ? 2.2 : 1.1);
      e.cd = range(sim.rng, 1.6, 2.6) / pace(e);
    }
    return;
  }
  e.state = ES.move;
  if (e.cd <= 0 && d < 3.6) {
    sim.emit({ k: "tele", p: { x: e.x + (dx / (d || 1)) * 2, y: e.y, z: e.z + (dz / (d || 1)) * 2 }, r: 2.9 * e.scale, delay: 0.5, dmg: sim.dmgOut(e), color: 0x5fffd0, big: false });
    sim.set(e, ES.attack, 0.9);
    e.cd = 1.5;
    return;
  }
  if (e.cd <= 0 && d > 5 && d < 18 && Math.abs(t.y - e.y) < 4 && sees(sim, e, 1.2, t)) {
    sim.emit({ k: "cue", c: "charge", p: at(e, 1) });
    sim.set(e, ES.wind, 0.75);
    return;
  }
  // It turns slowly: run around it to reach the soft back.
  const yaw = e.yaw;
  sim.walk(e, dx + dz * 0.25 * Math.sin(e.phase), dz - dx * 0.25 * Math.sin(e.phase), e.def.speed * slow * pace(e) * (d < 3 ? 0.2 : 1), dt);
  e.yaw = dampAngle(yaw, face, 2.4, dt);
}

/** Drifts in pairs with a current between them, and lets go of slow charges. */
export function aiJelly(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const face = Math.atan2(t.x - e.x, t.z - e.z);
  e.yaw = dampAngle(e.yaw, face, 2, dt);
  if (e.state === ES.cast) {
    sim.hover(e, e.x, e.y, e.z, 1, 4, dt);
    if (e.t > 0) return;
    const n = e.elite ? 4 : 2;
    const base = sim.aim(e, t, 8, 0.2);
    sim.shoot(e, "spark", Array.from({ length: n }, (_, i) => rotY(base, (i - (n - 1) / 2) * 0.7)), 8, 1.5);
    sim.set(e, ES.move);
    e.cd = range(sim.rng, 3, 4.6) / pace(e);
    return;
  }
  e.state = ES.move;
  // Neighbours take opposite sides, so the current between them sweeps through the prey.
  const axis = sim.time * 0.35 + Math.floor(e.id / 2) * 1.3;
  const side = e.id % 2 ? 1 : -1;
  const r = 3.6 + Math.sin(sim.time * 0.7 + Math.floor(e.id / 2)) * 1.2;
  sim.hover(e, t.x + Math.cos(axis) * r * side, t.y + 1.7 + Math.sin(sim.time * 1.1) * 0.7, t.z + Math.sin(axis) * r * side, e.def.speed * slow * pace(e), 1.8, dt);
  if (e.cd <= 0 && Math.hypot(t.x - e.x, t.z - e.z) < 24) sim.set(e, ES.cast, 0.6);
}

/** A wheel with a grudge: spins up on the spot, then ricochets off everything around you. */
export function aiCog(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const dx = t.x - e.x;
  const dz = t.z - e.z;
  const d = Math.hypot(dx, dz);
  if (e.state === ES.stun) {
    sim.settle(e, dt);
    if (e.t <= 0) sim.set(e, ES.move);
    return;
  }
  if (e.state === ES.wind) {
    sim.settle(e, dt);
    e.yaw = dampAngle(e.yaw, Math.atan2(dx, dz), 10, dt);
    if (e.t <= 0) roll(sim, e, t, 0.5);
    return;
  }
  if (e.state === ES.roll) {
    const px = e.x;
    const pz = e.z;
    const vx = e.vx;
    const vz = e.vz;
    sim.settle(e, dt);
    const went = Math.hypot(e.x - px, e.z - pz) / dt;
    const far = e.t < e.a - 0.75 && d > 9 && (vx * dx + vz * dz) < 0;
    if (went < 13 || far) {
      if (e.sub <= 0) {
        sim.set(e, ES.stun, 1);
        e.cd = range(sim.rng, 1.4, 2.6) / pace(e);
        return;
      }
      e.sub--;
      sim.emit({ k: "cue", c: "bounce", p: at(e, 1) });
      e.x = px;
      e.z = pz;
      roll(sim, e, t, 0.7);
      return;
    }
    e.vx = vx;
    e.vz = vz;
    e.yaw = Math.atan2(vx, vz);
    if (e.t <= 0) {
      sim.set(e, ES.stun, 0.8);
      e.cd = range(sim.rng, 1.4, 2.6) / pace(e);
    }
    return;
  }
  e.state = ES.move;
  if (e.cd <= 0 && d < 24 && d > 4 && Math.abs(t.y - e.y) < 5) {
    sim.emit({ k: "cue", c: "rev", p: at(e, 1) });
    e.sub = e.elite ? 5 : 2 + Math.floor(sim.rng() * 2);
    sim.set(e, ES.wind, 0.8);
    return;
  }
  const s = Math.sin(e.phase) > 0 ? 1 : -1;
  const close = d < 9 ? -0.3 : 1;
  sim.walk(e, dx * close + dz * s * 0.8, dz * close - dx * s * 0.8, e.def.speed * slow * pace(e), dt);
}
function roll(sim: HostSim, e: Enemy, t: PlayerState, lead: number) {
  const p = sim.lead(t, lead);
  const l = Math.hypot(p.x - e.x, p.z - e.z) || 1;
  const v = has(e.affixes, "haste") ? 27 : 22;
  e.vx = ((p.x - e.x) / l) * v;
  e.vz = ((p.z - e.z) / l) * v;
  e.yaw = Math.atan2(e.vx, e.vz);
  e.a = 1.5;
  sim.set(e, ES.roll, 1.5);
}

/** Marksman: a thin red line, a click, a shot. Then it changes its place. */
export function aiGunner(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const dx = t.x - e.x;
  const dz = t.z - e.z;
  const d = Math.hypot(dx, dz);
  if (e.state === ES.leap) {
    if (sim.flyLeap(e, dt)) {
      sim.set(e, ES.move);
      e.goal = perch(sim, e, t);
    }
    return;
  }
  if (e.state === ES.wind) {
    sim.settle(e, dt);
    e.yaw = dampAngle(e.yaw, Math.atan2(dx, dz), 9, dt);
    if (e.t > 0) return;
    const from = at(e, 1.9 * e.scale);
    const n = e.elite ? 3 : 1;
    for (let i = 0; i < n; i++) {
      const dir = rotY(sim.aim(from, { ...t, y: t.y + 0.1 }, 160, 1), (i - (n - 1) / 2) * 0.09);
      const wall = sim.world.raycast(from, dir, 80)?.t ?? 80;
      sim.emit({ k: "snipe", id: e.id, a: from, b: { x: from.x + dir.x * wall, y: from.y + dir.y * wall, z: from.z + dir.z * wall }, delay: 0.42, dmg: sim.dmgOut(e) });
    }
    sim.set(e, ES.attack, 0.95);
    return;
  }
  if (e.state === ES.attack) {
    sim.settle(e, dt);
    if (e.t > 0) return;
    sim.set(e, ES.move);
    e.cd = range(sim.rng, 1.8, 3) / pace(e);
    e.goal = perch(sim, e, t);
    return;
  }
  e.state = ES.move;
  if (d < 8 && e.cd < 1.2) {
    const p = { x: e.x - (dx / (d || 1)) * 9, y: 0, z: e.z - (dz / (d || 1)) * 9 };
    p.y = sim.world.height(p.x, p.z);
    if (p.y > -3) {
      e.cd = 1.4;
      sim.leapTo(e, p, 0.6);
      return;
    }
  }
  if (e.cd <= 0 && d < 60 && sees(sim, e, 1.9, t)) {
    sim.set(e, ES.wind, 1.15);
    return;
  }
  const gx = e.goal.x - e.x;
  const gz = e.goal.z - e.z;
  if (Math.hypot(gx, gz) < 2.5 || (e.cd <= -2 && sim.rng() < dt)) {
    if (d < 45) {
      sim.settle(e, dt);
      e.yaw = dampAngle(e.yaw, Math.atan2(dx, dz), 8, dt);
      if (e.cd < -1) e.goal = perch(sim, e, t);
      return;
    }
    e.goal = perch(sim, e, t);
  }
  sim.walk(e, gx, gz, e.def.speed * slow * pace(e), dt);
}
/** The highest of a few spots around the target. */
function perch(sim: HostSim, e: Enemy, t: PlayerState): V3 {
  let best: V3 = { x: e.x, y: -99, z: e.z };
  for (let i = 0; i < 6; i++) {
    const a = sim.rng() * TAU;
    const r = range(sim.rng, 18, 30);
    const p = { x: t.x + Math.cos(a) * r, y: 0, z: t.z + Math.sin(a) * r };
    p.y = sim.world.height(p.x, p.z) - Math.hypot(p.x - e.x, p.z - e.z) * 0.15;
    if (p.y > best.y && sim.world.height(p.x, p.z) > -2) best = p;
  }
  return best;
}

/** Never moves while somebody looks. Do not blink for too long. */
export function aiDoll(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const dx = t.x - e.x;
  const dz = t.z - e.z;
  const d = Math.hypot(dx, dz);
  if (e.state === ES.leap) {
    if (sim.flyLeap(e, dt)) {
      sim.set(e, ES.attack, 0.7);
      e.cd = range(sim.rng, 1.2, 2);
    }
    return;
  }
  if (e.state === ES.attack) {
    sim.settle(e, dt);
    if (e.t <= 0) sim.set(e, ES.move);
    return;
  }
  if (e.state === ES.wind) {
    sim.settle(e, dt);
    e.yaw = dampAngle(e.yaw, Math.atan2(dx, dz), 14, dt);
    if (e.t <= 0) sim.leapTo(e, sim.lead(t, 0.25), 0.3);
    return;
  }
  // Within arm's reach a stare no longer helps.
  if (d < 3.6 && e.cd <= 0) {
    sim.emit({ k: "cue", c: "scream", p: at(e, 1.5) });
    sim.set(e, ES.wind, 0.38);
    return;
  }
  const seen = sim.watched(e);
  e.a = seen ? e.a + dt : Math.max(0, e.a - dt * 2);
  // Held by a stare for too long, it breaks loose with a crack and rushes.
  if (e.a > 6) {
    e.a = -1.1;
    sim.emit({ k: "cue", c: "crack", p: at(e, 1.2) });
  }
  if (seen && e.a >= 0) {
    e.state = ES.idle;
    e.vx = e.vz = 0;
    sim.settle(e, dt);
    return;
  }
  e.state = ES.move;
  const w = Math.sin(e.phase) * clamp((d - 3) / 12, 0, 0.6);
  sim.walk(e, dx + dz * w, dz - dx * w, e.def.speed * slow * pace(e), dt);
}

/** Hides behind the others and ties them with threads that hold blows. Cut her down first. */
export function aiWeaver(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const face = Math.atan2(t.x - e.x, t.z - e.z);
  e.yaw = dampAngle(e.yaw, face, 5, dt);
  const friends = [...sim.enemies.values()]
    .filter((o) => o !== e && !o.def.boss && o.type !== "weaver" && o.type !== "anchor" && Math.hypot(o.x - e.x, o.z - e.z) < 17)
    .sort((a, b) => Math.hypot(a.x - t.x, a.z - t.z) - Math.hypot(b.x - t.x, b.z - t.z))
    .slice(0, e.elite ? 6 : 4);
  for (const f of friends) {
    f.thread = 0.3;
    f.hp = Math.min(f.maxHp, f.hp + f.maxHp * 0.035 * dt);
  }
  if (e.state === ES.cast) {
    sim.hover(e, e.x, e.y, e.z, 1, 3, dt);
    if (e.t > 0) return;
    // A web falls across the place where you will be.
    const p = sim.lead(t, 0.9);
    const a0 = sim.rng() * TAU;
    const n = e.elite ? 5 : 3;
    for (let i = 0; i < n; i++) strip(sim, p, a0 + (i / n) * Math.PI, 8, 8, 0.75, 0.95, 0, sim.dmgOut(e), 0xc9a2ff);
    sim.emit({ k: "cue", c: "thread", p: sim.center(e) });
    sim.set(e, ES.move);
    e.cd = range(sim.rng, 3, 4.4) / pace(e);
    return;
  }
  e.state = ES.move;
  const mid = friends[0] ?? e;
  const away = norm({ x: mid.x - t.x, y: 0, z: mid.z - t.z });
  const keep = friends.length ? 9 : 20;
  const gx = (friends.length ? mid.x : t.x) + away.x * keep;
  const gz = (friends.length ? mid.z : t.z) + away.z * keep;
  sim.hover(e, gx, Math.max(t.y, sim.world.height(gx, gz)) + 5.5 + Math.sin(sim.time * 1.3 + e.phase), gz, e.def.speed * slow * pace(e), 2.2, dt);
  if (e.cd <= 0 && Math.hypot(t.x - e.x, t.z - e.z) < 40) sim.set(e, ES.cast, 0.7);
}

/** A lamplighter of the other side: bows first, then dashes, fans of light and a cutting lunge. */
export function aiDuelist(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const dx = t.x - e.x;
  const dz = t.z - e.z;
  const d = Math.hypot(dx, dz);
  const face = Math.atan2(dx, dz);
  const rage = e.hp < e.maxHp * 0.45;
  if (e.state === ES.roar) {
    e.yaw = dampAngle(e.yaw, face, 6, dt);
    sim.settle(e, dt);
    if (e.t <= 0) sim.set(e, ES.move);
    return;
  }
  if (e.state === ES.leap) {
    if (sim.flyLeap(e, dt)) sim.set(e, ES.move);
    return;
  }
  if (e.state === ES.roll) {
    sim.settle(e, dt);
    if (e.t <= 0) {
      sim.set(e, ES.stun, rage ? 0.35 : 0.7);
      e.cd = 0.6;
    }
    return;
  }
  if (e.state === ES.stun) {
    sim.settle(e, dt);
    if (e.t <= 0) sim.set(e, ES.move);
    return;
  }
  if (e.state === ES.wind) {
    sim.settle(e, dt);
    if (e.t <= 0) {
      e.vx = Math.sin(e.yaw) * 34;
      e.vz = Math.cos(e.yaw) * 34;
      sim.set(e, ES.roll, 0.42);
    }
    return;
  }
  if (e.state === ES.cast) {
    sim.settle(e, dt);
    e.yaw = dampAngle(e.yaw, face, 12, dt);
    e.a -= dt;
    if (e.a <= 0) {
      e.a = 0.19;
      const from = { x: e.x + Math.sin(e.yaw) * 0.7, y: e.y + 1.35, z: e.z + Math.cos(e.yaw) * 0.7 };
      const base = sim.aim(from, t, 26, 0.65);
      const n = rage ? 3 : 1;
      sim.shoot(e, "blade", Array.from({ length: n }, (_, i) => rotY(base, (i - (n - 1) / 2) * 0.16)), 26, 0, from);
    }
    if (e.t <= 0) {
      sim.set(e, ES.move);
      e.cd = rage ? 0.5 : 0.9;
    }
    return;
  }
  e.state = ES.move;
  if (e.cd <= 0) {
    const roll3 = sim.rng();
    if (d < 13 && roll3 < 0.42) {
      e.yaw = face;
      strip(sim, e, face, 0, 14, 1.2, 0.45, 0.3, sim.dmgOut(e), 0xb088ff);
      sim.set(e, ES.wind, 0.45);
    } else if (roll3 < 0.75) {
      sim.set(e, ES.cast, rage ? 0.95 : 0.6);
      e.a = 0.15;
    } else {
      const s = sim.rng() < 0.5 ? 1 : -1;
      const p = { x: t.x + (dz / (d || 1)) * 7 * s, y: 0, z: t.z - (dx / (d || 1)) * 7 * s };
      p.y = sim.world.height(p.x, p.z);
      if (p.y > -3) sim.leapTo(e, p, 0.5);
      e.cd = 0.25;
    }
    return;
  }
  const s = Math.sin(sim.time * 0.8 + e.phase) > 0 ? 1 : -1;
  const want = d > 11 ? 1 : d < 6 ? -0.8 : 0.1;
  sim.walk(e, dx * want + dz * s, dz * want - dx * s, e.def.speed * slow, dt);
  e.yaw = dampAngle(e.yaw, face, 14, dt);
}
