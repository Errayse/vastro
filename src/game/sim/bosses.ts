import { clamp, dampAngle, range, TAU } from "../core/util";
import { ARENA_R } from "../world/world";
import { norm, rotY } from "./brains";
import type { Enemy, HostSim } from "./host";
import { ES, type PlayerState } from "./protocol";

/** Picks the next boss move without repeating the last one. */
export function nextMove(sim: HostSim, e: Enemy, count: number) {
  e.move = (e.move + 1 + Math.floor(sim.rng() * (count - 1))) % count;
  e.sub = 0;
}

export function aiQueen(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const rage = e.hp / e.maxHp < 0.5;
  const A = sim.world.arena;
  const face = Math.atan2(t.x - e.x, t.z - e.z);
  if (e.state === ES.leap) {
    e.x += e.vx * dt;
    e.z += e.vz * dt;
    const g = Math.max(sim.world.height(e.x, e.z), A.y);
    const k = Math.abs(e.t / e.a - 0.5) * 2;
    e.y += (g + 2.4 + k * k * 9 - e.y) * Math.min(1, 7 * dt);
    if (e.t <= 0) {
      e.sub++;
      if (rage && e.sub < 3) queenSwoop(sim, e, t, 0.45);
      else {
        sim.set(e, ES.move);
        e.cd = rage ? 1.1 : 1.8;
      }
    }
    return;
  }
  if (e.state === ES.wind) {
    e.yaw = dampAngle(e.yaw, face, 8, dt);
    e.vx *= 0.92;
    e.vz *= 0.92;
    e.y += dt * 2;
    if (e.t <= 0) {
      const time = 1.5;
      const l = Math.hypot(t.x - e.x, t.z - e.z) || 1;
      const reach = l + 16;
      e.vx = ((t.x - e.x) / l) * (reach / time);
      e.vz = ((t.z - e.z) / l) * (reach / time);
      e.a = time;
      e.yaw = face;
      sim.set(e, ES.leap, time);
    }
    return;
  }
  if (e.state === ES.cast) {
    e.yaw = dampAngle(e.yaw, face, 4, dt);
    sim.hover(e, A.x + Math.cos(sim.time * 0.4) * 5, A.y + 11, A.z + Math.sin(sim.time * 0.4) * 5, 7, 2, dt);
    e.sub -= dt;
    if (e.sub <= 0) {
      e.sub = rage ? 0.2 : 0.28;
      e.a += 0.36;
      const n = rage ? 7 : 5;
      const from = { x: e.x, y: e.y - 0.5, z: e.z };
      const dirs = Array.from({ length: n }, (_, i) => {
        const a = e.a + (i / n) * TAU;
        return norm({ x: Math.cos(a), y: -0.42 - 0.18 * Math.sin(e.a * 2.3), z: Math.sin(a) });
      });
      sim.shoot(e, "queen", dirs, 13, 0, from);
    }
    if (e.t <= 0) {
      sim.set(e, ES.move);
      e.cd = 1.6;
    }
    return;
  }
  if (e.state === ES.roar) {
    if (e.t <= 0) sim.set(e, ES.move);
    return;
  }
  e.state = ES.move;
  sim.hover(e, A.x + Math.cos(sim.time * 0.35) * 14, A.y + 10 + Math.sin(sim.time) * 1.5, A.z + Math.sin(sim.time * 0.35) * 14, e.def.speed * slow, 2, dt);
  e.yaw = dampAngle(e.yaw, face, 4, dt);
  if (e.cd > 0) return;
  nextMove(sim, e, 4);
  switch (e.move) {
    case 0:
      sim.set(e, ES.cast, rage ? 4.2 : 3.2);
      break;
    case 1:
      queenSwoop(sim, e, t, 0.8);
      break;
    case 2:
      for (const p of sim.alive().map((p) => p.s)) {
        for (let i = 0; i < (rage ? 9 : 6); i++) {
          const a = sim.rng() * TAU;
          const d = i === 0 ? 0 : range(sim.rng, 2, 10);
          const q = { x: p.x + Math.cos(a) * d + p.vx * 0.5, y: 0, z: p.z + Math.sin(a) * d + p.vz * 0.5 };
          q.y = sim.world.height(q.x, q.z);
          sim.emit({ k: "tele", p: q, r: 3.4, delay: 1 + i * 0.16, dmg: sim.dmgOut(e), color: 0xff6fe0, big: false });
        }
      }
      sim.set(e, ES.roar, 1.4);
      e.cd = 2;
      break;
    default:
      for (let i = 0; i < 2 + sim.players.size; i++) sim.spawn(rage && i % 3 === 2 ? "jelly" : "moth", e.x + range(sim.rng, -5, 5), e.z + range(sim.rng, -5, 5), false);
      for (let i = 0; i < 3; i++) sim.spawn("shade", A.x + range(sim.rng, -20, 20), A.z + range(sim.rng, -20, 20), false);
      sim.set(e, ES.roar, 1.2);
      e.cd = 3;
  }
}
function queenSwoop(sim: HostSim, e: Enemy, t: PlayerState, wind: number) {
  const l = Math.hypot(t.x - e.x, t.z - e.z) || 1;
  for (let i = 0; i < 6; i++) {
    const d = l - 9 + i * 4.4;
    const p = { x: e.x + ((t.x - e.x) / l) * d, y: 0, z: e.z + ((t.z - e.z) / l) * d };
    p.y = sim.world.height(p.x, p.z);
    sim.emit({ k: "tele", p, r: 3, delay: wind + 0.35 + (d / (l + 16)) * 1.2, dmg: 0, color: 0xff6fe0, big: false });
  }
  sim.set(e, ES.wind, wind);
}

export function aiRinger(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const rage = e.hp / e.maxHp < 0.5;
  const A = sim.world.arena;
  const dx = t.x - e.x;
  const dz = t.z - e.z;
  const d = Math.hypot(dx, dz);
  const dmg = sim.dmgOut(e);
  const ring = (delayless = 15) =>
    sim.emit({ k: "ring", p: { x: e.x, y: e.y, z: e.z }, speed: delayless, max: 38, dmg: Math.round(dmg * 0.8), color: 0xff7ad0 });
  if (e.state === ES.leap) {
    if (sim.flyLeap(e, dt)) {
      ring(17);
      sim.set(e, ES.attack, 0.9);
      e.cd = rage ? 0.7 : 1.3;
    }
    return;
  }
  if (e.state === ES.slam || e.state === ES.swing || e.state === ES.roar || e.state === ES.attack) {
    sim.settle(e, dt);
    if (e.state === ES.slam && e.sub === 0 && e.t < 1.1) {
      e.sub = 1;
      ring();
    }
    if (e.state === ES.slam && rage && e.sub === 1 && e.t < 0.65) {
      e.sub = 2;
      ring(20);
    }
    if (e.state === ES.roar) {
      const beat = Math.floor((3 - e.t) / 0.75);
      if (beat > e.sub && beat <= (rage ? 4 : 3)) {
        e.sub = beat;
        ring(13);
        if (rage) {
          const n = 12;
          const from = { x: e.x, y: e.y + 1.5, z: e.z };
          sim.shoot(e, "queen", Array.from({ length: n }, (_, i) => ({ x: Math.cos((i / n) * TAU + beat * 0.26), y: 0, z: Math.sin((i / n) * TAU + beat * 0.26) })), 12, 0, from);
        }
      }
    }
    if (e.t <= 0) {
      sim.set(e, ES.move);
      e.cd = rage ? 0.8 : 1.5;
    }
    return;
  }
  e.state = ES.move;
  sim.walk(e, dx, dz, e.def.speed * slow * (rage ? 1.3 : 1) * (d < 5 ? 0.2 : 1), dt);
  const away = Math.hypot(e.x - A.x, e.z - A.z);
  if (away > ARENA_R + 14) {
    e.x += ((A.x - e.x) / away) * 4 * dt;
    e.z += ((A.z - e.z) / away) * 4 * dt;
  }
  if (e.cd > 0) return;
  if (d > 19) {
    const time = clamp(d / 24, 0.9, 1.5);
    const p = sim.lead(t, time * 0.5);
    p.y = sim.world.height(p.x, p.z);
    if (p.y > -2) {
      sim.emit({ k: "tele", p, r: 7.5, delay: time, dmg, color: 0xff7ad0, big: true });
      sim.leapTo(e, p, time);
      return;
    }
  }
  nextMove(sim, e, 4);
  const fx = dx / (d || 1);
  const fz = dz / (d || 1);
  switch (e.move) {
    case 0:
      e.yaw = Math.atan2(dx, dz);
      sim.emit({ k: "tele", p: { x: e.x + fx * 5, y: e.y, z: e.z + fz * 5 }, r: 6.5, delay: 0.95, dmg, color: 0xff7ad0, big: true });
      sim.set(e, ES.slam, 2);
      break;
    case 1:
      e.yaw = Math.atan2(dx, dz);
      for (const a of [-0.9, 0, 0.9]) {
        const v = rotY({ x: fx, y: 0, z: fz }, a);
        sim.emit({ k: "tele", p: { x: e.x + v.x * 7, y: e.y, z: e.z + v.z * 7 }, r: 5, delay: 0.8 + (a + 0.9) * 0.12, dmg, color: 0xff7ad0, big: false });
      }
      sim.set(e, ES.swing, 1.6);
      break;
    case 2:
      sim.set(e, ES.roar, 3);
      break;
    default:
      for (let i = 0; i < 3 + sim.players.size + (rage ? 2 : 0); i++) {
        const a = sim.rng() * TAU;
        sim.spawn(i % 3 === 2 ? "cog" : "wick", A.x + Math.cos(a) * 22, A.z + Math.sin(a) * 22, false);
      }
      sim.set(e, ES.roar, 1.2);
      e.sub = 9;
      e.cd = 2;
  }
}

export function aiEclipse(sim: HostSim, e: Enemy, t: PlayerState, dt: number, slow: number) {
  const f = e.hp / e.maxHp;
  const stage = f < 0.33 ? 2 : f < 0.66 ? 1 : 0;
  const A = sim.world.arena;
  const face = Math.atan2(t.x - e.x, t.z - e.z);
  const busy = e.state === ES.cast || e.state === ES.roar || e.state === ES.slam;
  const lift = e.state === ES.slam ? 5 : 8.5;
  sim.hover(e, A.x + Math.cos(sim.time * 0.25) * (busy ? 2 : 11), A.y + lift + Math.sin(sim.time * 0.9), A.z + Math.sin(sim.time * 0.25) * (busy ? 2 : 11), e.def.speed * slow, 1.6, dt);
  e.yaw = dampAngle(e.yaw, face, 3.5, dt);
  if (e.state === ES.cast) {
    e.sub -= dt;
    if (e.sub <= 0) {
      e.sub = 0.17;
      e.a += 0.5 + stage * 0.12;
      const from = { x: e.x, y: e.y - 1, z: e.z };
      const n = 3 + stage;
      const dirs = Array.from({ length: n }, (_, i) => {
        const a = e.a + (i / n) * TAU;
        return norm({ x: Math.cos(a), y: -0.36 - 0.14 * Math.sin(e.a * 0.7), z: Math.sin(a) });
      });
      sim.shoot(e, "eclipse", dirs, 15, 0, from);
      if (Math.floor(e.t * 6) % 5 === 0) sim.shoot(e, "eclipse", [sim.aim(from, t, 24, 0.7)], 24, 0, from);
    }
  }
  if (busy) {
    if (e.t <= 0) {
      sim.set(e, ES.move);
      e.cd = [1.7, 1.2, 0.8][stage];
    }
    return;
  }
  e.state = ES.move;
  if (e.cd > 0) return;
  nextMove(sim, e, 5);
  const dmg = sim.dmgOut(e);
  switch (e.move) {
    case 0:
      sim.set(e, ES.cast, 3.4 + stage * 0.6);
      break;
    case 1: {
      const w = (sim.rng() < 0.5 ? -1 : 1) * (0.5 + stage * 0.12);
      sim.emit({ k: "beams", id: e.id, n: 3 + stage, a0: sim.rng() * TAU, w, wind: 1.3, dur: 5.5, len: 46, dmg: Math.round(dmg * 0.7) });
      sim.set(e, ES.slam, 6.9);
      break;
    }
    case 2:
      sim.emit({ k: "pull", id: e.id, dur: 2.6, force: 15 + stage * 3 });
      sim.emit({ k: "tele", p: { ...A }, r: 15, delay: 2.9, dmg: Math.round(dmg * 1.6), color: 0xffb03c, big: true });
      sim.set(e, ES.roar, 3.2);
      break;
    case 3:
      for (const p of sim.alive().map((p) => p.s)) {
        for (let i = 0; i < 7 + stage * 2; i++) {
          const time = 0.8 + i * 0.28;
          const q = { x: p.x + p.vx * time * 0.7 + range(sim.rng, -3, 3), y: 0, z: p.z + p.vz * time * 0.7 + range(sim.rng, -3, 3) };
          q.y = sim.world.height(q.x, q.z);
          sim.emit({ k: "tele", p: q, r: 3.8, delay: time, dmg, color: 0xffb03c, big: false });
        }
      }
      sim.set(e, ES.roar, 1.6);
      break;
    default:
      for (let i = 0; i < 4 + sim.players.size + stage; i++) {
        const a = sim.rng() * TAU;
        const kind = (["shade", "doll", "mourner", "moth"] as const)[i % 4];
        sim.spawn(kind, A.x + Math.cos(a) * 22, A.z + Math.sin(a) * 22, i === 0 && stage > 0);
      }
      sim.set(e, ES.roar, 1.2);
  }
}
