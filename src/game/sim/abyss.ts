import { clamp01, range, TAU, type V3 } from "../core/util";
import {
  abyssLevel, BOT_IDS, burnOf, CALM, CARRY, COAL, DRILL, FLARE, FLARES, isLair, lightOf, partCost, plainBot, rollWays, tankOf, WAYS,
  type BotBuild, type BotPart, type Way,
} from "../data/abyss";
import { ENEMIES, STAGE_BOSS, type EnemyId } from "../data/enemies";
import { railOf, World } from "../world/world";
import type { Enemy, HostSim, SimPlayer } from "./host";
import { ES, type AbyssState } from "./protocol";

const SPEED = 3.7;
/** Foes this close to the robot drink its fire, so many a second each. */
const DRINK_R = 5;
const DRINK = 0.55;
/** Where on the way the dark closes in, as shares of its length. */
const TRAPS = [0.36, 0.72] as const;
const TRAP_TIME = 45;
const REACH = 5.5;
const GRAB = 2.6;
/** Coals lie so long, and so many at once. */
const LIE = 45;
const MOST = 20;
/** The dark never lets go: metres at which foes appear, and seconds between groups. */
const NEAR = [15, 30] as const;
const BEAT = [1.5, 3] as const;

/** Seeds of the floors: any two differ, and every screen gets the same. */
const floorSeed = (seed: number, depth: number) => (seed ^ Math.imul(depth + 1, 0x9e3779b1)) >>> 0;

/** The endless way down: a robot, its fire, and what lives around the light. */
export class Abyss {
  depth = 0;
  way: Way = "calm";
  bot: BotBuild = plainBot();
  fuel: number;
  brass = 3;
  /** Metres walked along the rail of this floor. */
  s = 0;
  st: AbyssState["st"] = "walk";
  /** What is left of the drilling, the ambush or the calm. */
  t = 0;
  ways: [Way, Way] = ["calm", "hungry"];
  readonly coal = [0, 0, 0, 0];
  readonly flares = [3, 3, 3, 3];
  /** Slots by the way they have chosen. */
  readonly votes = new Map<number, 0 | 1>();
  private rail: { x: number; z: number; s: number }[] = [];
  private items = new Map<number, V3 & { t: number }>();
  private lights: (V3 & { t: number })[] = [];
  private pack = new Set<number>();
  private sprung = 0;
  private nextItem = 1;
  private spawnT = 3;
  private zapT = 0;

  constructor(private readonly sim: HostSim) {
    this.fuel = tankOf(this.bot);
  }

  /** The world of the next floor; the sim enters it. */
  descend(way: Way): World {
    this.way = way;
    this.depth += WAYS[way].skip ?? 1;
    this.s = this.t = this.sprung = 0;
    this.st = "walk";
    this.votes.clear();
    this.items.clear();
    this.lights = [];
    this.pack.clear();
    this.spawnT = 5;
    this.fuel = Math.max(this.fuel, tankOf(this.bot) * 0.6);
    for (let i = 0; i < 4; i++) this.flares[i] = Math.min(FLARES, this.flares[i] + 1);
    const world = new World(floorSeed(this.sim.seed, this.depth), this.sim.stage, abyssLevel(this.sim.seed, this.depth, way));
    this.rail = railOf(world);
    return world;
  }

  get length() {
    return this.rail[this.rail.length - 1].s;
  }
  get light() {
    return this.st === "rest" && this.t > 0 ? 34 : lightOf(this.bot, this.fuel, this.way);
  }
  get at(): V3 {
    return botAt(this.sim.world, this.rail, this.s);
  }
  /** Kept by the ambush: these never go back into the dark. */
  keeps(e: Enemy) {
    return this.pack.has(e.id);
  }

  tick(dt: number) {
    const { sim } = this;
    const alive = sim.alive();
    const p = this.at;
    const foes = [...sim.enemies.values()].filter((e) => !e.def.boss && Math.hypot(e.x - p.x, e.z - p.z) < DRINK_R).length;
    const calm = this.st === "rest" && this.t > 0;
    if (!calm) {
      const drink = foes * DRINK * (1 - 0.25 * this.bot.shell);
      this.fuel = Math.max(0, this.fuel - (burnOf(this.bot, this.depth, this.way) * (this.st === "rest" ? 2 : 1) + drink) * dt);
    }
    const near = alive.some(({ s }) => Math.hypot(s.x - p.x, s.z - p.z) < Math.max(6, this.light * 0.95));
    switch (this.st) {
      case "walk": {
        if (this.fuel > 0 && near) this.s = Math.min(this.length, this.s + SPEED * (1 + 0.16 * this.bot.legs) * Math.max(0.3, 1 - foes * (0.2 - 0.04 * this.bot.legs)) * dt);
        if (this.sprung < TRAPS.length && this.s > this.length * TRAPS[this.sprung]) this.trap();
        else if (this.s >= this.length) this.arrive();
        break;
      }
      case "trap":
        this.t -= dt;
        for (const id of this.pack) if (!sim.enemies.has(id)) this.pack.delete(id);
        if (!this.pack.size || this.t <= 0) {
          this.pack.clear();
          this.st = "walk";
          sim.emit({ k: "cue", c: "clear", p });
        }
        break;
      case "drill":
        if (this.fuel > 0 && near) this.t -= dt;
        if (this.t <= 0) this.passed();
        break;
      case "lair":
        if (!sim.bossAlive) this.passed();
        break;
      case "rest": {
        const was = this.t;
        this.t = Math.max(0, this.t - dt);
        if (was > 0 && this.t <= 0) sim.emit({ k: "cue", c: "hush", p });
        this.choose(alive);
        break;
      }
    }
    if (sim.abyss !== this || sim.phase !== "abyss") return;
    this.things(alive, dt);
    this.zap(dt);
    this.hunt(alive, dt);
  }

  private trap() {
    const { sim } = this;
    this.sprung++;
    this.st = "trap";
    this.t = TRAP_TIME;
    const n = Math.round((7 + 3 * (sim.players.size - 1) + Math.min(8, this.depth * 0.5)) * (WAYS[this.way].crowd ?? 1));
    const p = this.at;
    for (let i = 0, tries = 0; i < n && tries < n * 12; tries++) {
      const a = (i / n) * TAU + range(sim.rng, -0.4, 0.4);
      const d = range(sim.rng, 13, 22);
      const x = p.x + Math.cos(a) * d;
      const z = p.z + Math.sin(a) * d;
      const type = sim.pick(i === 0 ? 5 : 3);
      if (!this.fits(type, x, z) && !this.fits(type, p.x + Math.cos(a) * 7, p.z + Math.sin(a) * 7)) {
        // A narrow place: try the next side.
        if (tries % 3 === 2) i++;
        continue;
      }
      const at = this.fits(type, x, z) ? { x, z } : { x: p.x + Math.cos(a) * 7, z: p.z + Math.sin(a) * 7 };
      this.pack.add(sim.spawn(type, at.x, at.z, i === 0).id);
      i++;
    }
    sim.emit({ k: "cue", c: "ambush", p });
  }

  private fits(type: EnemyId, x: number, z: number) {
    const w = this.sim.world;
    return w.walk.far(x, z) < Infinity && w.room(x, z) > Math.min(4, ENEMIES[type].h * 1.3 + 0.6);
  }

  /** The robot has come to the end of the way: it drills, unless somebody lives here. */
  private arrive() {
    const { sim } = this;
    if (isLair(this.depth)) {
      this.st = "lair";
      sim.callBoss(STAGE_BOSS[(this.depth / 5 - 1) % STAGE_BOSS.length]);
      return;
    }
    this.st = "drill";
    this.t = DRILL;
    this.spawnT = 0.5;
    sim.emit({ k: "cue", c: "drill", p: this.at });
  }

  private passed() {
    const { sim } = this;
    this.st = "rest";
    this.t = CALM;
    this.brass += 3 + (WAYS[this.way].brass ?? 0) + (isLair(this.depth) ? 4 : 0);
    this.ways = rollWays(sim.rng);
    this.votes.clear();
    for (const e of [...sim.enemies.values()]) sim.kill(e, -1, false);
    sim.raise();
    sim.emit({ k: "floor", depth: this.depth, way: this.way });
  }

  vote(slot: number, id: number) {
    const i = this.sim.world.pois.filter((p) => p.kind === "door").findIndex((p) => p.id === id);
    if (this.st === "rest" && (i === 0 || i === 1)) this.votes.set(slot, i);
  }
  /** Down goes the way most have chosen; on a draw, the one that was chosen first. */
  private choose(alive: readonly SimPlayer[]) {
    for (const slot of this.votes.keys()) if (!alive.some((p) => p.slot === slot)) this.votes.delete(slot);
    if (!alive.length || this.votes.size < alive.length) return;
    const list = [...this.votes.values()];
    const second = list.filter((v) => v === 1).length;
    const pick = second * 2 === list.length ? list[0] : second * 2 > list.length ? 1 : 0;
    this.sim.dive(this.ways[pick]);
  }

  // ---------------------------------------------------------------- fire

  /** What the fallen leave: coal now and then, always from the strong. */
  onKill(e: Enemy, by: number, c: V3) {
    if (by < 0 || e.def.boss) return;
    if (e.elite) {
      this.brass++;
      this.drop(c);
    }
    if (this.sim.rng() < 0.1 + e.def.cost * 0.035) this.drop(c);
  }
  private drop(c: V3) {
    const { world, rng } = this.sim;
    if (this.items.size >= MOST) return;
    const x = c.x + range(rng, -0.8, 0.8);
    const z = c.z + range(rng, -0.8, 0.8);
    this.items.set(this.nextItem++, { x, y: world.height(x, z) + 0.5, z, t: LIE });
  }
  cache(slot: number, p: V3) {
    this.brass += 2;
    this.flares[slot] = Math.min(FLARES, this.flares[slot] + 1);
    for (let i = 0; i < 3; i++) this.drop({ x: p.x + Math.cos(i * 2.1) * 1.8, y: p.y, z: p.z + Math.sin(i * 2.1) * 1.8 });
  }

  private things(alive: readonly SimPlayer[], dt: number) {
    for (const [id, c] of this.items) {
      c.t -= dt;
      if (c.t <= 0) this.items.delete(id);
      const who = alive.find(({ slot, s }) => this.coal[slot] < CARRY && Math.hypot(s.x - c.x, s.y + 0.6 - c.y, s.z - c.z) < GRAB);
      if (!who) continue;
      this.items.delete(id);
      this.coal[who.slot]++;
      this.sim.emit({ k: "cue", c: "coal", p: { x: c.x, y: c.y, z: c.z } });
    }
    for (const f of this.lights) f.t -= dt;
    this.lights = this.lights.filter((f) => f.t > 0);
  }

  private byBot(p: SimPlayer) {
    const b = this.at;
    return Math.hypot(p.s.x - b.x, p.s.z - b.z) < REACH;
  }
  /** Gives the robot as much coal as fits. */
  feed(p: SimPlayer) {
    const room = Math.ceil((tankOf(this.bot) - this.fuel) / COAL);
    const n = Math.min(this.coal[p.slot], Math.max(0, room));
    if (!n || !this.byBot(p)) return;
    this.coal[p.slot] -= n;
    this.fuel = Math.min(tankOf(this.bot), this.fuel + n * COAL);
    this.sim.emit({ k: "cue", c: "feed", p: this.at });
  }
  tune(p: SimPlayer, id: BotPart, max: number) {
    const l = this.bot[id];
    const cost = partCost(l);
    if (l >= max || this.brass < cost || !this.byBot(p)) return;
    this.brass -= cost;
    this.bot[id]++;
    if (id === "tank") this.fuel += 30;
    this.sim.emit({ k: "cue", c: "tune", p: this.at });
  }
  flare(p: SimPlayer, at: V3) {
    if (this.flares[p.slot] <= 0 || Math.hypot(at.x - p.s.x, at.z - p.s.z) > 45) return;
    this.flares[p.slot]--;
    this.lights.push({ ...at, t: FLARE.time });
    if (this.lights.length > 12) this.lights.shift();
    this.sim.emit({ k: "cue", c: "flare", p: at });
  }

  /** The spark thrower of the robot. */
  private zap(dt: number) {
    const l = this.bot.gun;
    this.zapT -= dt;
    if (!l || this.fuel <= 0 || this.zapT > 0) return;
    this.zapT = 1.3;
    const { sim } = this;
    const p = this.at;
    let best: Enemy | null = null;
    let near = this.light;
    for (const e of sim.enemies.values()) {
      const d = Math.hypot(e.x - p.x, e.z - p.z);
      if (d >= near || e.state === ES.spawn) continue;
      best = e;
      near = d;
    }
    if (!best) return;
    const c = sim.center(best);
    sim.emit({ k: "cue", c: "zap", p: c });
    sim.damage(best, l * 45 * (1 + sim.stage * 0.45) * (1 + 0.1 * this.depth), -1, false, "shock", 1, true);
  }

  // ---------------------------------------------------------------- foes

  private hunt(alive: readonly SimPlayer[], dt: number) {
    const { sim } = this;
    if (!alive.length || (this.st === "rest" && this.t > 0) || this.st === "trap") return;
    this.spawnT -= dt;
    const n = sim.players.size;
    const crowd = WAYS[this.way].crowd ?? 1;
    const cap = Math.min(46, (11 + n * 5 + this.depth * 0.8) * crowd * (this.st === "lair" ? 0.5 : 1));
    if (this.spawnT > 0 || sim.enemies.size >= cap) return;
    const press = this.st === "drill" ? 0.75 : this.st === "lair" ? 2.4 : 1;
    this.spawnT = range(sim.rng, BEAT[0], BEAT[1]) * press;
    const one = alive[Math.floor(sim.rng() * alive.length)];
    const at = sim.spawnPoint(one.s, null, NEAR);
    if (!at) return;
    let budget = (2.2 + 0.9 * n + this.depth * 0.22) * crowd;
    const elite = 0.03 + Math.min(0.12, this.depth * 0.008) + (WAYS[this.way].elite ?? 0);
    for (let i = 0; i < 6 && budget >= 1 && sim.enemies.size < cap; i++) {
      const type = sim.pick(budget);
      const x = at.x + range(sim.rng, -3, 3);
      const z = at.z + range(sim.rng, -3, 3);
      if (ENEMIES[type].cost > budget + 0.5) break;
      budget -= ENEMIES[type].cost;
      if (this.fits(type, x, z)) sim.spawn(type, x, z, sim.rng() < elite);
    }
  }

  hud(): AbyssState {
    const r = (v: number) => Math.round(v * 100) / 100;
    return {
      depth: this.depth, way: this.way, st: this.st, t: r(this.t), s: r(this.s), fuel: r(this.fuel), light: r(this.light),
      bot: BOT_IDS.map((id) => this.bot[id]), brass: this.brass, coal: [...this.coal], flares: [...this.flares], ways: [...this.ways],
      items: [...this.items].map(([id, c]) => [id, r(c.x), r(c.y), r(c.z)]), lights: this.lights.map((f) => [r(f.x), r(f.y), r(f.z), r(f.t)]),
    };
  }
}

/** Where on the floor the robot stands after `s` metres. */
export function botAt(world: World, rail: readonly { x: number; z: number; s: number }[], s: number): V3 & { yaw: number } {
  let i = rail.findIndex((p) => p.s >= s);
  if (i < 0) i = rail.length - 1;
  const b = rail[Math.max(1, i)] ?? rail[0];
  const a = rail[Math.max(1, i) - 1] ?? b;
  const k = b.s > a.s ? clamp01((s - a.s) / (b.s - a.s)) : 0;
  const x = a.x + (b.x - a.x) * k;
  const z = a.z + (b.z - a.z) * k;
  return { x, y: world.height(x, z), z, yaw: Math.atan2(b.x - a.x, b.z - a.z) };
}
