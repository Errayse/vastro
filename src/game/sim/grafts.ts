import { clamp, range, TAU, type V3 } from "../core/util";
import { BODIES, BOND, FUSED, GRAFT, graftMask, GREAT, graftsOf, mostAt, PART_DMG, PART_WARN, partGap, partOf, type GraftId } from "../data/grafts";
import { BOLT, has, sizeOf } from "../data/ranks";
import { norm, rotY, strip } from "./brains";
import type { Enemy, HostSim } from "./host";
import { ES, type PlayerState } from "./protocol";

const flat = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.z - b.z);
/** These do not strike in turn: the wax doll only runs while nobody looks. */
const QUIET: readonly GraftId[] = ["doll"];

/** Puts one more part on a body. Masters grow no healthier from it. */
export function grow(sim: HostSim, e: Enemy, g: GraftId, loud: boolean) {
  const list = graftsOf(e.grafts);
  if (list.length >= 3 || list.includes(g)) return;
  e.grafts = graftMask([...list, g]);
  if (!e.def.boss) {
    // Health of the plain body, whatever has been added to it before.
    const more = (e.maxHp / (1 + FUSED.hp * list.length)) * FUSED.hp;
    e.maxHp += more;
    e.hp += more;
    e.scale = sizeOf(e);
  }
  e.partT = Math.max(e.partT, 1.6);
  if (loud) sim.emit({ k: "graft", id: e.id, i: list.length, on: true });
}

/** The parts of a body strike one after another, each warning first. */
export function partsTick(sim: HostSim, e: Enemy, t: PlayerState, dt: number) {
  const list = graftsOf(e.grafts);
  if (list.includes("doll") && !sim.watched(e)) e.urged = Math.max(e.urged, sim.time + 0.2);
  const loud = list.map((g, i) => [g, i] as const).filter(([g]) => !QUIET.includes(g));
  if (!loud.length) return;
  e.partT -= dt;
  if (e.partGo >= 0) {
    if (e.partT > 0) return;
    const g = list[e.partGo];
    e.partGo = -1;
    e.partT = partGap(loud.length) * range(sim.rng, 0.85, 1.15) * (e.def.boss ? 1.25 : 1);
    if (g) strike(sim, e, g, t);
    return;
  }
  if (e.partT > 0 || flat(t, e) > 32) return;
  // Lightning of its own comes first: the two must never fall together.
  if (has(e.affixes, "storm") && (e.boltT < 2.2 || e.boltT > BOLT.every - 0.9)) return;
  e.part = (e.part + 1) % loud.length;
  e.partGo = loud[e.part][1];
  e.partT = PART_WARN;
  sim.emit({ k: "graft", id: e.id, i: e.partGo, on: false });
}

function strike(sim: HostSim, e: Enemy, g: GraftId, t: PlayerState) {
  const { color } = GRAFT[g];
  const dmg = Math.round(sim.dmgOut(e) * PART_DMG);
  const face = Math.atan2(t.x - e.x, t.z - e.z);
  const c = sim.center(e);
  const ground = { x: e.x, y: sim.world.height(e.x, e.z), z: e.z };
  const shots = (kind: "queen" | "orb" | "spit" | "spark", dirs: V3[], speed: number, home: number) =>
    sim.emit({ k: "proj", kind, dmg, home, list: dirs.map((d) => [c.x, c.y, c.z, d.x * speed, d.y * speed, d.z * speed]) });
  const fan = (n: number, gap: number, speed: number) => {
    const base = sim.aim(c, t, speed, 0.5);
    return Array.from({ length: n }, (_, i) => rotY(base, (i - (n - 1) / 2) * gap));
  };
  const near = (r: number) => [...sim.enemies.values()].filter((o) => o !== e && !o.dead && !o.def.boss && flat(o, e) < r).sort((a, b) => flat(a, e) - flat(b, e));
  switch (g) {
    case "bell":
      sim.emit({ k: "ring", p: ground, speed: 11, max: 20, dmg, color });
      break;
    case "wings":
      shots("queen", fan(7, 0.2, 12), 12, 0);
      break;
    case "eye":
      strip(sim, e, face, 0, 30, 1.2, 0.85, 0.3, Math.round(dmg * 1.2), color);
      break;
    case "cap":
      sim.abyss?.snuff(2.4, c);
      for (const a of [-0.45, 0.45]) strip(sim, e, face + a, 0, 18, 0.9, 0.9, 0.35, dmg, color);
      break;
    case "choir":
      shots("orb", Array.from({ length: 9 }, (_, i) => norm({ x: Math.cos((i / 9) * TAU + e.phase), y: e.def.flying ? -0.2 : 0.02, z: Math.sin((i / 9) * TAU + e.phase) })), 10, 0);
      break;
    case "cradle":
      for (let i = 0; i < 6; i++) strip(sim, e, face + (i / 6) * TAU, 0, 13, 0.75, 0.8, 0.35, dmg, color);
      break;
    case "shell":
      e.thread = Math.max(e.thread, 2.4);
      break;
    case "wick":
      sim.emit({ k: "tele", p: ground, r: 4.6, delay: 0.95, dmg: Math.round(dmg * 1.3), color, big: false });
      break;
    case "jelly":
      shots("spark", fan(3, 0.7, 8), 8, 1.4);
      break;
    case "gunner": {
      const dir = sim.aim(c, { ...t, y: t.y + 0.1 }, 160, 1);
      const wall = sim.world.raycast(c, dir, 60)?.t ?? 60;
      sim.emit({ k: "snipe", id: e.id, a: c, b: { x: c.x + dir.x * wall, y: c.y + dir.y * wall, z: c.z + dir.z * wall }, delay: 0.6, dmg: Math.round(dmg * 1.2) });
      break;
    }
    case "weaver":
      for (const o of near(17).slice(0, 3)) o.thread = Math.max(o.thread, 2.8);
      strip(sim, sim.lead(t, 0.7), sim.rng() * TAU, 7, 7, 0.75, 0.95, 0, dmg, color);
      break;
    case "palm":
      for (let i = 0; i < 5; i++) strip(sim, e, face + (i / 4 - 0.5) * 1.7, -1, 10, 0.62, 0.7, 0.3, dmg, color);
      break;
    case "moth":
      shots("spit", fan(3, 0.15, 18), 18, 0);
      break;
    case "nanny":
      for (const o of [e, ...near(14)]) if (o === e || !o.grafts) o.hp = Math.min(o.maxHp, o.hp + o.maxHp * (o === e ? 0.06 : 0.25));
      break;
    case "doll":
      break;
  }
}

/** The body is dead, its parts are not: what came from a common foe runs on alone, what came from a master bursts. */
export function tearOff(sim: HostSim, e: Enemy) {
  graftsOf(e.grafts).forEach((g, i) => {
    const a = e.phase + i * 2.4;
    const x = e.x + Math.cos(a) * 1.8;
    const z = e.z + Math.sin(a) * 1.8;
    if (GREAT.includes(g)) {
      sim.emit({ k: "tele", p: { x: e.x, y: sim.world.height(e.x, e.z), z: e.z }, r: 5, delay: 0.9, dmg: Math.round(sim.dmgOut(e) * PART_DMG), color: GRAFT[g].color, big: false });
      return;
    }
    if (sim.crowded || sim.world.height(x, z) < -3 || sim.world.walk.far(x, z) === Infinity) return;
    const o = sim.spawn(GRAFT[g].of, x, z, 0);
    o.free = true;
    o.hp *= 0.45;
    o.nest = e.nest;
  });
}

interface Bond { body: Enemy; part: Enemy; g: GraftId; t: number }
/** Two of them walk into each other and become one, unless somebody is quick enough. */
export class Bonds {
  private now: Bond | null = null;
  private wait = 12;

  constructor(private readonly sim: HostSim) {}

  clear() {
    this.now = null;
    this.wait = 12;
  }
  /** The one it is growing together with. */
  mate(e: Enemy): Enemy | null {
    const b = this.now;
    return b?.body === e ? b.part : b?.part === e ? b.body : null;
  }

  tick(dt: number, depth: number, calm: boolean) {
    const { sim } = this;
    const b = this.now;
    if (b) {
      b.t -= dt;
      const left = b.body.dead ? b.part : b.part.dead ? b.body : null;
      if (left || calm) {
        this.end(b);
        // Torn in the middle: whoever is left does not know which half it is.
        if (left && !left.dead) {
          left.frozen = Math.max(left.frozen, BOND.daze);
          left.thread = 0;
        }
        return;
      }
      if (b.t > 0) return;
      // Something held them apart: the bond snaps.
      if (flat(b.body, b.part) > 5) {
        this.end(b);
        return;
      }
      this.end(b);
      this.join(b);
      return;
    }
    if (calm || depth < 2) return;
    this.wait -= dt;
    if (this.wait > 0) return;
    this.wait = 1.5;
    const pair = this.pair(depth);
    if (!pair) return;
    this.wait = range(sim.rng, ...BOND.every);
    this.now = pair;
    sim.emit({ k: "bond", a: pair.body.id, b: pair.part.id, t: BOND.time });
  }

  private end(b: Bond) {
    this.now = null;
    this.sim.emit({ k: "bond", a: b.body.id, b: b.part.id, t: 0 });
  }

  private pair(depth: number): Bond | null {
    const { sim } = this;
    const crew = sim.alive();
    // Near enough for somebody to see it and still stop it.
    const free = [...sim.enemies.values()].filter((e) => !e.def.boss && e.def.speed > 0 && !e.free && e.rank < 2 && e.frozen <= 0 && (e.state === ES.move || e.state === ES.idle)
      && crew.some(({ s }) => { const d = flat(s, e); return d > 5 && d < 34; }));
    let best: Bond | null = null;
    let near: number = BOND.near;
    for (const body of free) {
      const own = graftsOf(body.grafts);
      if (!BODIES.includes(body.type) || own.length >= (body.rank ? 1 : mostAt(depth))) continue;
      for (const part of free) {
        const g = partOf(part.type);
        const d = flat(body, part);
        // The heavier one is the body.
        if (part === body || !g || part.grafts || own.includes(g) || part.type === body.type || part.def.hp > body.def.hp * 1.6 || d >= near || !sim.world.open(body.x, body.z, part.x, part.z)) continue;
        near = d;
        best = { body, part, g, t: BOND.time };
      }
    }
    return best;
  }

  private join({ body, part, g }: Bond) {
    const { sim } = this;
    sim.absorb(part);
    grow(sim, body, g, true);
    body.hp = Math.min(body.maxHp, body.hp + body.maxHp * BOND.heal);
    body.state = ES.move;
    body.cd = Math.max(body.cd, 0.9);
  }

  /** They go to each other and see nothing else. */
  walk(e: Enemy, mate: Enemy, dt: number) {
    const d = flat(e, mate);
    e.state = ES.move;
    e.way = null;
    const speed = d < (e.def.r + mate.def.r) * 1.1 ? 0.2 : clamp(d * 1.2, 3, 7.5);
    if (e.def.flying) this.sim.hover(e, mate.x, this.sim.world.height(mate.x, mate.z) + 1.8, mate.z, speed, 4, dt);
    else this.sim.walk(e, mate.x - e.x, mate.z - e.z, speed, dt);
    e.yaw = Math.atan2(mate.x - e.x, mate.z - e.z);
  }
}
