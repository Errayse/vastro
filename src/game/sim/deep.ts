import { clamp, dampAngle, range, TAU, type V3 } from "../core/util";
import { has } from "../data/ranks";
import { ARENA_R } from "../world/world";
import { aiRinger, nextMove } from "./bosses";
import { norm, strip } from "./brains";
import type { Enemy, HostSim } from "./host";
import { ES, PF, type PlayerState } from "./protocol";

/** Cold light of the abyss: danger on the ground, by who makes it. */
const COLD = 0x4fe0ff;
const VIOLET = 0xb58cff;

const flat = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.z - b.z);
const on = (sim: HostSim, x: number, z: number): V3 => ({ x, y: sim.world.height(x, z), z });

/** Walks along the ground to a point that is not a player. The next bend is looked for four times a second. */
function headFor(sim: HostSim, e: Enemy, p: V3, speed: number, dt: number) {
  if (sim.time > e.a) {
    e.a = sim.time + 0.25;
    const q = sim.world.open(e.x, e.z, p.x, p.z) ? p : sim.flowBot()?.next(sim.world, e.x, e.z);
    e.goal = q ? { x: q.x, y: 0, z: q.z } : { ...p };
  }
  e.way = null;
  sim.walk(e, e.goal.x - e.x, e.goal.z - e.z, speed, dt);
}

/** He is cold. He walks to the fire and holds his hands over it, and the fire grows smaller. Only pain makes him look away. */
export function aiSooter(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const d = flat(t, e);
  const face = Math.atan2(t.x - e.x, t.z - e.z);
  if (e.state === ES.attack) {
    sim.settle(e, dt);
    if (e.t <= 0) sim.set(e, ES.move);
    return;
  }
  const a = sim.abyss;
  const fire = a && a.fuel > 0 ? a.at : null;
  const angry = !fire || e.elite || e.hp < e.maxHp * 0.7;
  if (d < 3.6 && e.cd <= 0) {
    e.yaw = face;
    sim.emit({ k: "tele", p: on(sim, e.x + Math.sin(face) * 1.9, e.z + Math.cos(face) * 1.9), r: 2.7 * e.scale, delay: 0.55, dmg: sim.dmgOut(e), color: 0xff9a4a, big: false });
    sim.set(e, ES.attack, 1.15);
    e.cd = range(sim.rng, 1.7, 2.6);
    return;
  }
  if (!angry && fire) {
    if (flat(fire, e) < 2.7) {
      e.state = ES.cast;
      e.yaw = dampAngle(e.yaw, Math.atan2(fire.x - e.x, fire.z - e.z), 6, dt);
      sim.settle(e, dt);
      return;
    }
    e.state = ES.move;
    headFor(sim, e, fire, e.def.speed * slow * 1.15, dt);
    return;
  }
  e.state = ES.move;
  sim.walk(e, t.x - e.x, t.z - e.z, e.def.speed * slow * (d > 12 ? 1.5 : 1.1), dt);
}

/** Blind. A shot, a run or a step right beside it is a shout; whoever stands still is not there. */
export function aiBlind(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  if (e.state === ES.roll) {
    const { vx, vz, x, z } = e;
    sim.settle(e, dt);
    if (e.t <= 0 || Math.hypot(e.x - x, e.z - z) / dt < 8) {
      sim.set(e, ES.stun, 0.55);
      e.cd = range(sim.rng, 0.5, 1.1);
      return;
    }
    e.vx = vx;
    e.vz = vz;
    e.yaw = Math.atan2(vx, vz);
    return;
  }
  if (e.state === ES.stun) {
    sim.settle(e, dt);
    if (e.t <= 0) sim.set(e, ES.move);
    return;
  }
  if (e.state === ES.wind) {
    sim.settle(e, dt);
    e.yaw = dampAngle(e.yaw, Math.atan2(e.goal.x - e.x, e.goal.z - e.z), 14, dt);
    if (e.t > 0) return;
    const l = flat(e.goal, e) || 1;
    const v = 19 * (has(e.affixes, "haste") ? 1.25 : 1);
    e.vx = ((e.goal.x - e.x) / l) * v;
    e.vz = ((e.goal.z - e.z) / l) * v;
    // Past the prey and on: it does not see where to stop.
    sim.set(e, ES.roll, clamp((l + 7) / v, 0.5, 1.3));
    return;
  }
  e.state = ES.move;
  let heard: PlayerState | null = null;
  let near = Infinity;
  for (const p of sim.alive()) {
    const d = flat(p.s, e);
    const loud = p.s.flags & PF.fire ? 60 : Math.hypot(p.s.vx, p.s.vz) > 7.5 ? 24 : Math.hypot(p.s.vx, p.s.vz) > 2 ? 10 : 3.5;
    if (d > loud || d > near) continue;
    near = d;
    heard = p.s;
    e.target = p.slot;
    e.retarget = 1.2;
  }
  if (heard) {
    e.goal = { x: heard.x + heard.vx * 0.25, y: heard.y, z: heard.z + heard.vz * 0.25 };
    e.sub = sim.time + 2.5;
    if (near < 13 && e.cd <= 0 && Math.abs(heard.y - e.y) < 4) {
      if (sim.rng() < 0.4) sim.emit({ k: "cue", c: "sniff", p: { x: e.x, y: e.y + 1, z: e.z } });
      sim.set(e, ES.wind, 0.42);
      return;
    }
    sim.walk(e, heard.x - e.x, heard.z - e.z, e.def.speed * slow * (near < 7 ? 0.6 : 1), dt);
    return;
  }
  // Silence: it goes to where the last sound was, and noses about.
  const far = flat(e.goal, e);
  const hunts = e.sub > sim.time;
  if (hunts && far > 1.5) {
    e.way = null;
    sim.walk(e, e.goal.x - e.x, e.goal.z - e.z, e.def.speed * slow * 0.55, dt);
    return;
  }
  const turn = sim.time * 0.7 + e.phase;
  const home = flat(t, e) > 16 ? 0.8 : 0;
  sim.walk(e, Math.sin(turn) + ((t.x - e.x) / (flat(t, e) || 1)) * home, Math.cos(turn * 0.8) + ((t.z - e.z) / (flat(t, e) || 1)) * home, e.def.speed * slow * 0.28, dt);
}

/** A hand of glazed clay. It jumps, slaps the ground, and five fingers of dark run out from under it. */
export function aiPalm(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const d = flat(t, e);
  const face = Math.atan2(t.x - e.x, t.z - e.z);
  if (e.state === ES.leap) {
    if (!sim.flyLeap(e, dt)) return;
    const n = e.elite ? 7 : 5;
    for (let i = 0; i < n; i++) strip(sim, e, e.yaw + (i / (n - 1) - 0.5) * 2.1, -1, 9.5, 0.62, 0.3, 0.3, Math.round(sim.dmgOut(e) * 0.7), VIOLET);
    sim.emit({ k: "cue", c: "slap", p: { x: e.x, y: e.y, z: e.z } });
    sim.set(e, ES.attack, 1);
    e.cd = range(sim.rng, 1.2, 2.4);
    return;
  }
  if (e.state === ES.attack) {
    sim.settle(e, dt);
    if (e.t <= 0) sim.set(e, ES.move);
    return;
  }
  if (e.state === ES.wind) {
    sim.settle(e, dt);
    e.yaw = dampAngle(e.yaw, face, 10, dt);
    if (e.t > 0) return;
    const time = clamp(d / 18, 0.5, 0.95);
    const p = sim.lead(t, time * 0.8);
    p.y = sim.world.height(p.x, p.z);
    if (p.y > -3) {
      sim.emit({ k: "tele", p, r: 2.6 * e.scale, delay: time, dmg: sim.dmgOut(e), color: VIOLET, big: false });
      sim.leapTo(e, p, time);
    } else sim.set(e, ES.move);
    return;
  }
  e.state = ES.move;
  if (e.cd <= 0 && d < 17) {
    sim.set(e, ES.wind, 0.45);
    return;
  }
  // Fingers run in bursts, then freeze and listen.
  const go = Math.sin(sim.time * 2.6 + e.phase) > -0.55 ? 1.35 : 0.05;
  const side = Math.sin(e.phase * 3 + sim.time * 0.8) * (d > 6 ? 0.5 : 1);
  sim.walk(e, t.x - e.x + (t.z - e.z) * side, t.z - e.z - (t.x - e.x) * side, e.def.speed * slow * go, dt);
}

/** She hums, and whoever falls beside her gets up again. The raising itself is done by the abyss. */
export function aiNanny(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const d = flat(t, e);
  const face = Math.atan2(t.x - e.x, t.z - e.z);
  e.yaw = dampAngle(e.yaw, face, 5, dt);
  if (e.state === ES.cast) {
    sim.hover(e, e.goal.x, e.goal.y, e.goal.z, 1.5, 2, dt);
    if (e.sub === 0 && e.t < 0.35) {
      e.sub = 1;
      const v = sim.aim(sim.center(e), t, 11, 0.5);
      sim.shoot(e, "orb", [-0.22, 0, 0.22].map((a) => norm({ x: v.x * Math.cos(a) + v.z * Math.sin(a), y: v.y, z: v.z * Math.cos(a) - v.x * Math.sin(a) })), 11, 1.1);
    }
    if (e.t <= 0) {
      sim.set(e, ES.move);
      e.cd = range(sim.rng, 2.4, 4);
    }
    return;
  }
  e.state = ES.move;
  if (e.cd <= 0 && d < 26) {
    e.goal = { x: e.x, y: e.y, z: e.z };
    e.sub = 0;
    sim.set(e, ES.cast, 1.1);
    return;
  }
  // Behind the others, and never in reach of a hand.
  const a = Math.atan2(e.x - t.x, e.z - t.z) + Math.sin(sim.time * 0.3 + e.phase) * 0.5;
  sim.hover(e, t.x + Math.sin(a) * 13, sim.world.height(e.x, e.z) + 2.6 + Math.sin(sim.time + e.phase) * 0.4, t.z + Math.cos(a) * 13, e.def.speed * slow, 2, dt);
}

/** It has no legs: it beats, and with every beat something comes to live around it. */
export function heartBeat(sim: HostSim, e: Enemy) {
  if (e.cd > 0) return;
  const close = sim.alive().some(({ s }) => flat(s, e) < 24);
  e.cd = close ? 3.1 : 1;
  if (!close) return;
  sim.emit({ k: "ring", p: { x: e.x, y: e.y, z: e.z }, speed: 10, max: 17, dmg: Math.round(sim.dmgOut(e) * 0.8), color: 0x35e6ff });
  e.sub++;
  if (e.sub % 3 === 0) sim.abyss?.swarm(e, 2 + (sim.players.size > 1 ? 1 : 0));
}

const settleDown = (sim: HostSim, e: Enemy, dt: number, cd: number) => {
  sim.settle(e, dt);
  if (e.t > 0) return;
  sim.set(e, ES.move);
  e.cd = cd;
};
/** Ground masters do not leave their hall. */
function tether(sim: HostSim, e: Enemy, dt: number) {
  const A = sim.world.arena;
  const away = flat(e, A);
  if (away < ARENA_R + 10) return;
  e.x += ((A.x - e.x) / away) * 5 * dt;
  e.z += ((A.z - e.z) / away) * 5 * dt;
}
const rain = (sim: HostSim, e: Enemy, n: number, r: number, gap: number, wide: number, color: number, share = 0.8) => {
  for (const { s } of sim.alive()) for (let i = 0; i < n; i++) {
    const time = 0.85 + i * gap;
    const p = i % 3 === 0 ? { x: s.x + s.vx * time * 0.6, z: s.z + s.vz * time * 0.6 } : { x: s.x + range(sim.rng, -wide, wide), z: s.z + range(sim.rng, -wide, wide) };
    sim.emit({ k: "tele", p: on(sim, p.x, p.z), r, delay: time, dmg: Math.round(sim.dmgOut(e) * share), color, big: false });
  }
};

/** The one who puts lamps out. He does it gently, and the hammer falls all the same. */
export function aiCap(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const rage = e.hp / e.maxHp < 0.5;
  const dx = t.x - e.x;
  const dz = t.z - e.z;
  const d = Math.hypot(dx, dz);
  const dmg = sim.dmgOut(e);
  const ring = (speed: number) => sim.emit({ k: "ring", p: { x: e.x, y: e.y, z: e.z }, speed, max: 36, dmg: Math.round(dmg * 0.75), color: COLD });
  switch (e.state) {
    case ES.leap:
      if (!sim.flyLeap(e, dt)) return;
      ring(16);
      sim.set(e, ES.stun, rage ? 0.8 : 1.3);
      return;
    case ES.slam:
      if (e.sub === 0 && e.t < 0.95) {
        e.sub = 1;
        ring(14);
      }
      if (rage && e.sub === 1 && e.t < 0.5) {
        e.sub = 2;
        ring(21);
      }
      settleDown(sim, e, dt, rage ? 0.6 : 1.2);
      return;
    case ES.swing: {
      // The chain goes one way, and comes back between.
      if (e.sub === 0 && e.t < 1) {
        e.sub = 1;
        for (const a of [-0.55, 0.55]) strip(sim, e, e.yaw + a, 0, 26, 1.1, 0.35, 0.4, Math.round(dmg * 0.8), COLD);
      }
      settleDown(sim, e, dt, rage ? 0.7 : 1.3);
      return;
    }
    case ES.roar:
      sim.settle(e, dt);
      if (e.t > 0) return;
      if (e.sub === 7) {
        // Out of the dark, onto whoever stood still.
        const time = clamp(d / 22, 0.9, 1.4);
        const p = sim.lead(t, time * 0.6);
        p.y = sim.world.height(p.x, p.z);
        sim.emit({ k: "tele", p, r: 7, delay: time, dmg: Math.round(dmg * 1.2), color: COLD, big: true });
        sim.leapTo(e, p, time);
        return;
      }
      sim.set(e, ES.move);
      e.cd = 1;
      return;
    case ES.stun:
      settleDown(sim, e, dt, 0.8);
      return;
  }
  e.state = ES.move;
  sim.walk(e, dx, dz, e.def.speed * slow * (rage ? 1.35 : 1) * (d < 5 ? 0.15 : d > 20 ? 1.6 : 1), dt);
  tether(sim, e, dt);
  if (e.cd > 0) return;
  nextMove(sim, e, 4);
  if (e.move === 0 && d > 13) e.move = 1;
  e.yaw = Math.atan2(dx, dz);
  switch (e.move) {
    case 0:
      sim.emit({ k: "tele", p: on(sim, e.x + (dx / (d || 1)) * 5, e.z + (dz / (d || 1)) * 5), r: 6.2, delay: 0.95, dmg, color: COLD, big: true });
      sim.set(e, ES.slam, 1.9);
      break;
    case 1:
      strip(sim, e, e.yaw, 0, 28, 1.3, 0.75, 0.45, dmg, COLD);
      sim.set(e, ES.swing, 1.9);
      break;
    case 2:
      sim.abyss?.snuff(rage ? 5 : 4, sim.center(e));
      sim.set(e, ES.roar, 1.5);
      e.sub = 7;
      break;
    default:
      rain(sim, e, rage ? 11 : 8, 3, 0.16, 9, 0xff8a3a);
      sim.abyss?.around(["sooter", "sooter", rage ? "blind" : "sooter"], 20);
      sim.set(e, ES.roar, 1.6);
  }
}

/** Many faces in one ball, and no two agree. It screams, looks in all directions, and rolls over whoever listens. */
export function aiChoir(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const rage = e.hp / e.maxHp < 0.5;
  const A = sim.world.arena;
  const dmg = sim.dmgOut(e);
  const face = Math.atan2(t.x - e.x, t.z - e.z);
  const low = () => sim.world.height(e.x, e.z) + e.def.r;
  const launch = () => {
    const l = flat(t, e) || 1;
    const v = rage ? 25 : 21;
    e.vx = ((t.x + t.vx * 0.35 - e.x) / l) * v;
    e.vz = ((t.z + t.vz * 0.35 - e.z) / l) * v;
    e.yaw = face;
    sim.set(e, ES.roll, clamp((l + 12) / v, 0.8, 1.7));
  };
  switch (e.state) {
    case ES.wind:
      e.vx *= 0.9;
      e.vz *= 0.9;
      e.y += (low() - e.y) * Math.min(1, 6 * dt);
      e.yaw = dampAngle(e.yaw, face, 9, dt);
      if (e.t <= 0) launch();
      return;
    case ES.roll: {
      const { x, z, vx, vz } = e;
      e.x += vx * dt;
      e.z += vz * dt;
      sim.world.resolve(e, e.def.r * 0.7, e.def.h, 0);
      e.y = low();
      const stuck = Math.hypot(e.x - x, e.z - z) / dt < 7 || flat(e, A) > ARENA_R + 9;
      if (e.t > 0 && !stuck) return;
      if (stuck) {
        e.x = x;
        e.z = z;
        sim.emit({ k: "cue", c: "crash", p: { x: e.x, y: e.y, z: e.z } });
      }
      e.sub--;
      if (e.sub > 0) sim.set(e, ES.wind, 0.38);
      else sim.set(e, ES.stun, rage ? 1.3 : 2);
      return;
    }
    case ES.stun:
      e.vx = e.vz = 0;
      e.y += (low() - e.y) * Math.min(1, 6 * dt);
      if (e.t <= 0) {
        sim.set(e, ES.move);
        e.cd = 0.8;
      }
      return;
  }
  const busy = e.state === ES.cast || e.state === ES.slam || e.state === ES.roar;
  sim.hover(e, A.x + Math.cos(sim.time * 0.45) * (busy ? 3 : 11), A.y + (e.state === ES.slam ? 4.6 : 6), A.z + Math.sin(sim.time * 0.45) * (busy ? 3 : 11), e.def.speed * slow, 2, dt);
  e.yaw = dampAngle(e.yaw, face, 3.5, dt);
  if (e.state === ES.cast) {
    e.sub -= dt;
    if (e.sub <= 0) {
      e.sub = rage ? 0.19 : 0.25;
      e.a += 0.41;
      const n = rage ? 6 : 4;
      const from = sim.center(e);
      // Two voices turn against each other.
      for (const s of [1, -1]) sim.shoot(e, "orb", Array.from({ length: n }, (_, i) => {
        const a = s * e.a + (i / n) * TAU;
        return norm({ x: Math.cos(a), y: -0.3 - 0.14 * Math.sin(e.a * 1.7), z: Math.sin(a) });
      }), s > 0 ? 12 : 9, 0, from);
    }
  }
  if (busy) {
    if (e.t <= 0) {
      sim.set(e, ES.move);
      e.cd = rage ? 0.8 : 1.4;
    }
    return;
  }
  e.state = ES.move;
  if (e.cd > 0) return;
  nextMove(sim, e, 4);
  switch (e.move) {
    case 0:
      sim.emit({ k: "cue", c: "scream", p: sim.center(e) });
      sim.set(e, ES.cast, rage ? 4 : 3);
      break;
    case 1:
      sim.emit({ k: "beams", id: e.id, n: rage ? 5 : 3, a0: sim.rng() * TAU, w: (sim.rng() < 0.5 ? -1 : 1) * (rage ? 0.75 : 0.55), wind: 1.3, dur: 5, len: 40, dmg: Math.round(dmg * 0.7) });
      sim.set(e, ES.slam, 6.4);
      break;
    case 2:
      e.sub = rage ? 4 : 3;
      sim.set(e, ES.wind, 1);
      break;
    default:
      sim.abyss?.around(rage ? ["doll", "blind", "blind", "doll", "nanny"] : ["doll", "blind", "blind"], 19);
      sim.emit({ k: "ring", p: { ...A }, speed: 12, max: 34, dmg: Math.round(dmg * 0.7), color: 0x58f0e0 });
      sim.set(e, ES.roar, 1.3);
  }
}

/** She rocks a lamp that went out long ago. Whoever moves while she sings wakes it. */
export function aiCradle(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const rage = e.hp / e.maxHp < 0.5;
  const dx = t.x - e.x;
  const dz = t.z - e.z;
  const d = Math.hypot(dx, dz);
  const dmg = sim.dmgOut(e);
  const legs = (turn: number, delay: number) => {
    for (let i = 0; i < 6; i++) strip(sim, e, e.yaw + turn + (i / 6) * TAU, 0, 19, 0.9, delay, 0.4, Math.round(dmg * 0.8), VIOLET);
  };
  switch (e.state) {
    case ES.leap:
      if (!sim.flyLeap(e, dt)) return;
      legs(sim.rng() * TAU, 0.2);
      sim.set(e, ES.stun, 1);
      return;
    case ES.stun:
      settleDown(sim, e, dt, rage ? 0.4 : 0.9);
      return;
    case ES.cast:
      // While all hold their breath, the floor does not.
      if (rage && e.sub === 0 && e.t < 0.9) {
        e.sub = 1;
        legs(0, 1);
      }
      settleDown(sim, e, dt, 0.5);
      return;
    case ES.swing:
      if (e.sub === 0 && e.t < 0.9) {
        e.sub = 1;
        legs(TAU / 12, 0.4);
      }
      settleDown(sim, e, dt, rage ? 0.6 : 1.2);
      return;
    case ES.roar:
      settleDown(sim, e, dt, 1);
      return;
  }
  e.state = ES.move;
  sim.walk(e, dx, dz, e.def.speed * slow * (rage ? 1.3 : 1) * (d < 6 ? 0.2 : 1), dt);
  tether(sim, e, dt);
  if (e.cd > 0) return;
  nextMove(sim, e, 4);
  e.yaw = Math.atan2(dx, dz);
  switch (e.move) {
    case 0:
      sim.emit({ k: "lull", warn: 1.5, dur: rage ? 3.2 : 2.5, dmg: Math.round(dmg * 1.1) });
      sim.set(e, ES.cast, rage ? 5.1 : 4.4);
      break;
    case 1: {
      const time = clamp(d / 20, 0.8, 1.4);
      const p = sim.lead(t, time * 0.6);
      p.y = sim.world.height(p.x, p.z);
      sim.emit({ k: "tele", p, r: 6.5, delay: time, dmg: Math.round(dmg * 1.1), color: VIOLET, big: true });
      sim.leapTo(e, p, time);
      break;
    }
    case 2:
      legs(0, 0.7);
      sim.set(e, ES.swing, 1.7);
      break;
    default:
      rain(sim, e, rage ? 12 : 8, 2.8, 0.14, 10, 0xffe6a0);
      sim.abyss?.around(rage ? ["palm", "palm", "palm", "nanny"] : ["palm", "palm"], 18);
      sim.set(e, ES.roar, 1.5);
  }
}

/** He has walked behind them from the very top. On the way he keeps to the dark and waits; at the bottom there is nowhere left to follow. */
export function aiStalker(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const abyss = sim.abyss;
  if (abyss && abyss.st !== "lair") {
    prowl(sim, e, t, dt, slow, abyss.at, abyss.light);
    return;
  }
  const rage = e.hp / e.maxHp < 0.5;
  const d = flat(t, e);
  const dmg = sim.dmgOut(e);
  const face = Math.atan2(t.x - e.x, t.z - e.z);
  switch (e.state) {
    case ES.wind:
      sim.settle(e, dt);
      e.yaw = dampAngle(e.yaw, face, 12, dt);
      if (e.t <= 0) dash(e, t, rage ? 29 : 25, sim);
      return;
    case ES.roll:
      if (!rush(sim, e, dt)) return;
      e.sub--;
      if (e.sub > 0) vanish(sim, e, t, 0.8, 11);
      else sim.set(e, ES.stun, 1);
      return;
    case ES.stun:
      settleDown(sim, e, dt, rage ? 0.4 : 0.9);
      return;
    case ES.swing: {
      // A hand that is longer than it should be, again and again.
      const beat = Math.floor((3 - e.t) / 0.62);
      if (beat > e.sub && beat < 5) {
        e.sub = beat;
        e.yaw = face;
        for (const a of rage ? [-0.3, 0, 0.3] : [0]) strip(sim, e, face + a, -1, 27, 1.05, 0.52, 0.2, Math.round(dmg * 0.85), 0xe8e4ff);
      }
      settleDown(sim, e, dt, 0.8);
      return;
    }
    case ES.cast: case ES.roar:
      settleDown(sim, e, dt, rage ? 0.4 : 1);
      return;
  }
  e.state = ES.move;
  // After a move he has vanished to: the rush begins as soon as he is seen again.
  if (e.sub > 0 && e.move === 0) {
    sim.set(e, ES.wind, 0.42);
    return;
  }
  sim.walk(e, t.x - e.x, t.z - e.z, e.def.speed * slow * (d < 7 ? -0.4 : 0.8), dt);
  tether(sim, e, dt);
  if (e.cd > 0) return;
  nextMove(sim, e, 4);
  switch (e.move) {
    case 0:
      e.sub = rage ? 4 : 3;
      vanish(sim, e, t, 0.9, 11);
      break;
    case 1:
      sim.set(e, ES.swing, 3);
      break;
    case 2:
      sim.emit({ k: "beams", id: e.id, n: rage ? 4 : 2, a0: face + 0.8, w: (sim.rng() < 0.5 ? -1 : 1) * (rage ? 1.05 : 0.8), wind: 1, dur: 4.5, len: 42, dmg: Math.round(dmg * 0.75) });
      sim.set(e, ES.cast, 5.6);
      break;
    default:
      abyss?.snuff(rage ? 6 : 4.5, sim.center(e));
      rain(sim, e, rage ? 14 : 9, 2.7, 0.17, 8, 0xe8e4ff);
      sim.set(e, ES.roar, 1.4);
  }
}

/** Everybody who was ever put out down here. It fights as each of them in turn, and the next one speaks up when the last grows weak. */
export function aiAmalgam(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const share = e.hp / e.maxHp;
  const voice = share > 0.75 ? 0 : share > 0.5 ? 1 : share > 0.25 ? 2 : 3;
  // The body changes hands only between two blows.
  if (voice !== e.voice && e.state === ES.move) {
    e.voice = voice;
    e.sub = e.move = 0;
    e.cd = 0.8;
    sim.emit({ k: "cue", c: "scream", p: sim.center(e) });
    sim.set(e, ES.stun, 1.6);
    return;
  }
  if (e.state === ES.stun) {
    settleDown(sim, e, dt, 0.7);
    return;
  }
  [aiRinger, aiCap, aiCradle, aiStalker][e.voice](sim, e, t, dt, slow);
}

function dash(e: Enemy, t: PlayerState, v: number, sim: HostSim) {
  const p = sim.lead(t, 0.35);
  const l = flat(p, e) || 1;
  e.vx = ((p.x - e.x) / l) * v;
  e.vz = ((p.z - e.z) / l) * v;
  sim.set(e, ES.roll, clamp((l + 8) / v, 0.45, 1.1));
}
/** True when the rush has ended. */
function rush(sim: HostSim, e: Enemy, dt: number) {
  const { x, z, vx, vz } = e;
  sim.settle(e, dt);
  e.vx = vx;
  e.vz = vz;
  e.yaw = Math.atan2(vx, vz);
  return e.t <= 0 || Math.hypot(e.x - x, e.z - z) / dt < 9;
}
/** Gone, and then behind somebody's back. While he is nowhere, nothing can hit him. */
function vanish(sim: HostSim, e: Enemy, t: PlayerState, time: number, far: number) {
  sim.emit({ k: "cue", c: "slip", p: sim.center(e) });
  const back = t.yaw + Math.PI;
  for (let i = 0; i < 14; i++) {
    const a = back + (i % 2 ? 1 : -1) * i * 0.24;
    const p = on(sim, t.x + Math.sin(a) * far, t.z + Math.cos(a) * far);
    if (p.y < -2 || sim.world.walk.far(p.x, p.z) === Infinity || sim.world.room(p.x, p.z) < 5) continue;
    Object.assign(e, p);
    break;
  }
  e.vx = e.vz = 0;
  e.yaw = Math.atan2(t.x - e.x, t.z - e.z);
  sim.set(e, ES.spawn, time);
}

/** Beyond the edge of the light, always. `a` holds the health he had when he last went away. */
function prowl(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number, fire: V3, light: number) {
  const share = e.hp / e.maxHp;
  if (e.a > 1) e.a = 1;
  const away = () => {
    vanish(sim, e, t, 2.6, light + 12);
    e.a = share;
    e.cd = range(sim.rng, 7, 11);
  };
  if (share < e.a - 0.16) {
    // Driven off, he leaves something behind.
    sim.abyss?.drop(sim.center(e));
    away();
    return;
  }
  const d = flat(t, e);
  const face = Math.atan2(t.x - e.x, t.z - e.z);
  if (e.state === ES.wind) {
    sim.settle(e, dt);
    e.yaw = dampAngle(e.yaw, face, 12, dt);
    if (e.t <= 0) dash(e, t, 27, sim);
    return;
  }
  if (e.state === ES.roll) {
    if (rush(sim, e, dt)) away();
    return;
  }
  e.state = ES.move;
  const out = flat(t, fire) > light;
  // Whoever leaves the light is his at once.
  if (out) e.cd -= dt * 2;
  if (d > light + 26) {
    vanish(sim, e, t, 1.2, light + 9);
    return;
  }
  if (e.cd <= 0 && d < light + 16) {
    sim.emit({ k: "cue", c: "lunge", p: sim.center(e) });
    sim.set(e, ES.wind, 0.95);
    return;
  }
  const f = flat(fire, e) || 1;
  const want = light + 5;
  const s = Math.sin(e.phase) > 0 ? 1 : -1;
  const pull = clamp((f - want) / 4, -1, 1);
  const ux = (fire.x - e.x) / f;
  const uz = (fire.z - e.z) / f;
  e.way = null;
  sim.walk(e, ux * pull + uz * s * 0.7, uz * pull - ux * s * 0.7, e.def.speed * slow * (f < light ? 1.5 : 0.75), dt);
  e.yaw = face;
}
