import { clamp01, range, TAU, type V3 } from "../core/util";
import {
  abyssLevel, BOT_IDS, burnOf, CALM, CARRY, COAL, DRILL, FLARE, FLARES, isLair, lightOf, partCost, plainBot, rollWays, tankOf, trialOf, WAYS,
  type BotBuild, type BotPart, type Way,
} from "../data/abyss";
import { beltOf, masterOf, type Belt, type Trial } from "../data/belts";
import { ENEMIES, type EnemyId } from "../data/enemies";
import { BODIES, fusedOdds, GRAFT, graftsOf, MASTER_GRAFTS, rollGrafts } from "../data/grafts";
import { Flow } from "../world/flow";
import { botAt, offRail, railOf, type Rail } from "../world/rail";
import { World } from "../world/world";
import { Bonds, grow } from "./grafts";
import type { Enemy, HostSim, SimPlayer } from "./host";
import { ES, type AbyssState } from "./protocol";

const SPEED = 4.3;
/** Pace of the robot when the dark is at its heels, and of the dark itself. */
const RUN = 7;
const WALL = 5;
/** The dark starts so far behind, and never falls back further than this. */
const WALL_START = -26;
const WALL_FAR = 32;
/** Foes this close to the robot drink its fire, so many a second each. Those who came to warm themselves drink more. */
const DRINK_R = 5;
const DRINK = 0.5;
const TRAP_AT = 0.45;
const TRAP_TIME = 45;
/** Where on the way the three hearts beat, as shares of its length. */
const HEARTS = [0.2, 0.48, 0.76] as const;
/** The robot is silenced every so often, for so long, a moment after its sigh. */
const MUTE = { every: [15, 21], warn: 1.7, dark: 6.5, light: 4 } as const;
/** The fallen rise beside a nurse after so long, this close to her. */
const RISE = { after: 2.4, r: 16 } as const;
const REACH = 5.5;
const GRAB = 2.6;
/** Coals lie so long, and so many at once. */
const LIE = 45;
const MOST = 20;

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
  trial: Trial | "" = "";
  private rail: Rail = [];
  private belt: Belt = beltOf(1);
  /** Metres swallowed by the dark behind. */
  private wall = -1;
  /** Hearts of this floor, each with the place on the way where the robot waits for it. */
  private hearts: { s: number; id: number }[] = [];
  private muteT = 0;
  private darkT = 0;
  private darkIn = -1;
  private hunter = -1;
  private readonly fallen: { type: EnemyId; at: V3; t: number }[] = [];
  private readonly risen = new Set<number>();
  private items = new Map<number, V3 & { t: number }>();
  private lights: (V3 & { t: number })[] = [];
  private pack = new Set<number>();
  private sprung = false;
  private nextItem = 1;
  private zapT = 0;
  readonly bonds: Bonds;
  /** Somebody fused has already come out on this floor. */
  private fused = false;

  constructor(private readonly sim: HostSim) {
    this.fuel = tankOf(this.bot);
    this.bonds = new Bonds(sim);
  }

  /** The world of the next floor; the sim enters it. */
  descend(way: Way): World {
    this.way = way;
    this.depth += WAYS[way].skip ?? 1;
    this.s = this.t = 0;
    this.sprung = false;
    this.fused = false;
    this.bonds.clear();
    this.trial = isLair(this.depth) ? "" : trialOf(this.sim.seed, this.depth);
    this.belt = beltOf(this.depth);
    this.wall = this.trial === "chase" ? WALL_START : -1;
    this.muteT = 9;
    this.darkT = 0;
    this.darkIn = -1;
    this.hunter = -1;
    this.hearts = [];
    this.fallen.length = 0;
    this.risen.clear();
    this.st = "walk";
    this.votes.clear();
    this.items.clear();
    this.lights = [];
    this.pack.clear();
    this.fuel = Math.max(this.fuel, tankOf(this.bot) * 0.6);
    for (let i = 0; i < 4; i++) this.flares[i] = Math.min(FLARES, this.flares[i] + 1);
    const world = new World(floorSeed(this.sim.seed, this.depth), this.sim.stage, abyssLevel(this.sim.seed, this.depth, way));
    this.rail = railOf(world);
    return world;
  }

  /** Called when the crew stands on the new floor. */
  settle() {
    if (this.trial === "hearts") this.plant();
  }

  get length() {
    return this.rail[this.rail.length - 1].s;
  }
  get light() {
    if (this.st === "rest" && this.t > 0) return 34;
    // In a lair he is so scared that he burns with all he has.
    const light = lightOf(this.bot, this.fuel, this.way) * (this.st === "lair" ? 1.45 : 1);
    return this.darkT > 0 ? Math.min(light, MUTE.light) : light;
  }
  get at(): V3 {
    return botAt(this.sim.world, this.rail, this.s);
  }
  /** How often a foe of this floor has a power of its own. */
  get elite() {
    return Math.min(0.12, this.depth * 0.008) + (WAYS[this.way].elite ?? 0);
  }
  /** Foes that must be around the crew beyond the usual, for the depth. */
  get crowd() {
    return Math.min(6, 1 + Math.floor(this.depth / 3));
  }
  /** Kept by the ambush: these never go back into the dark. */
  keeps(e: Enemy) {
    return this.pack.has(e.id) || e.type === "heart" || e.id === this.hunter;
  }

  tick(dt: number) {
    const { sim } = this;
    const alive = sim.alive();
    const p = this.at;
    const close = [...sim.enemies.values()].filter((e) => !e.def.boss && Math.hypot(e.x - p.x, e.z - p.z) < DRINK_R);
    const foes = close.length;
    const calm = this.st === "rest" && this.t > 0;
    if (!calm) {
      const drink = close.reduce((a, e) => a + (e.type === "sooter" ? 2.2 : 1), 0) * DRINK * (1 - 0.25 * this.bot.shell);
      this.fuel = Math.max(0, this.fuel - (burnOf(this.bot, this.depth, this.way) * (this.st === "rest" ? 2 : 1) + drink) * dt);
    }
    const near = alive.some(({ s }) => Math.hypot(s.x - p.x, s.z - p.z) < Math.max(6, this.light * 0.95));
    switch (this.st) {
      case "walk": {
        const chased = this.trial === "chase";
        const pace = (chased ? RUN : SPEED) * (1 + 0.14 * this.bot.legs);
        if (this.fuel > 0 && near) this.s = Math.min(this.length, this.s + pace * Math.max(chased ? 0.4 : 0.3, 1 - foes * (0.2 - 0.04 * this.bot.legs)) * dt);
        if (chased) this.follow(dt);
        const heart = this.hearts.find((h) => sim.enemies.has(h.id));
        if (heart && this.s >= heart.s) {
          this.st = "hold";
          sim.emit({ k: "cue", c: "hold", p });
        } else if (this.trial === "hunt" && this.hunter < 0 && this.s > 14) this.hunt();
        else if (!this.sprung && (this.trial === "siege" || (this.trial === "mute" && this.depth > 10)) && this.s > this.length * TRAP_AT) this.trap();
        else if (this.s >= this.length) this.arrive();
        break;
      }
      case "hold":
        if (!this.hearts.some((h) => h.s <= this.s && sim.enemies.has(h.id))) this.st = "walk";
        break;
      case "trap":
        this.t = Math.max(0, this.t - dt);
        for (const id of this.pack) if (!sim.enemies.has(id)) this.pack.delete(id);
        if (!this.pack.size || this.t <= 0) {
          this.pack.clear();
          this.t = 0;
          this.st = "walk";
          sim.emit({ k: "cue", c: "clear", p });
        }
        break;
      case "drill":
        if (this.fuel > 0 && near) this.t -= dt;
        if (this.t <= 0) this.passed();
        break;
      case "lair":
        // The master is all there is: the crew can wait for nothing.
        if (!sim.bossAlive) this.passed();
        else for (const e of sim.enemies.values()) if (e.def.boss) this.sprout(e);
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
    // The director sends foes; the floor only says how hard it presses and when it holds its breath.
    sim.pause = (this.st === "rest" && this.t > 0) || this.st === "trap";
    sim.pressure = (WAYS[this.way].crowd ?? 1) * (1.15 + this.depth * 0.06) * (this.st === "drill" ? 1.45 : this.st === "lair" ? 0.3 : this.trial === "hunt" ? 0.75 : this.trial === "chase" ? 1.2 : 1);
    this.silence(dt);
    this.raise(dt);
    this.bonds.tick(dt, this.depth, this.st === "rest" || this.st === "lair");
    this.things(alive, dt);
    this.zap(dt);
  }

  /** Some come out of the dark already fused, and at least one on every floor below the first. Returns how many parts it got. */
  fuse(e: Enemy): number {
    const { sim } = this;
    if (e.rank > 1 || e.free || !BODIES.includes(e.type)) return 0;
    const due = !this.fused && this.depth > 1 && this.s > this.length * 0.2;
    if (!due && sim.rng() >= fusedOdds(this.depth)) return 0;
    this.fused = true;
    // Whoever is marked already has a power of his own.
    const list = rollGrafts(sim.rng, e.type, this.depth).slice(0, e.rank ? 1 : 3);
    for (const g of list) grow(sim, e, g, false);
    return list.length;
  }
  /** The master weakens, and those who fell before him grow into him. */
  private sprout(e: Enemy) {
    const has = graftsOf(e.grafts);
    for (const [share, g] of MASTER_GRAFTS[e.type] ?? []) {
      if (e.hp / e.maxHp > share || has.includes(g) || e.state === ES.spawn) continue;
      grow(this.sim, e, g, true);
      this.sim.emit({ k: "ring", p: { x: e.x, y: this.sim.world.height(e.x, e.z), z: e.z }, speed: 13, max: 26, dmg: Math.round(this.sim.dmgOut(e) * 0.6), color: GRAFT[g].color });
      return;
    }
  }

  private trap() {
    const { sim } = this;
    this.sprung = true;
    this.st = "trap";
    this.t = TRAP_TIME;
    const n = Math.round((7 + 3 * (sim.players.size - 1) + Math.min(8, this.depth * 0.5)) * (WAYS[this.way].crowd ?? 1));
    const p = this.at;
    for (let i = 0, tries = 0; i < n && tries < n * 12; tries++) {
      const a = (i / n) * TAU + range(sim.rng, -0.4, 0.4);
      const d = range(sim.rng, 13, 22);
      const x = p.x + Math.cos(a) * d;
      const z = p.z + Math.sin(a) * d;
      const type = i % 3 === 2 ? this.belt.pack : sim.pick(i === 0 ? 5 : 3);
      if (!this.fits(type, x, z) && !this.fits(type, p.x + Math.cos(a) * 7, p.z + Math.sin(a) * 7)) {
        // A narrow place: try the next side.
        if (tries % 3 === 2) i++;
        continue;
      }
      const at = this.fits(type, x, z) ? { x, z } : { x: p.x + Math.cos(a) * 7, z: p.z + Math.sin(a) * 7 };
      const e = sim.spawn(type, at.x, at.z, i === 0);
      this.fuse(e);
      this.pack.add(e.id);
      i++;
    }
    sim.emit({ k: "cue", c: "ambush", p });
  }

  // ---------------------------------------------------------------- trials

  /** The dark behind comes on without haste, and hurries only when it has been left far back. */
  private follow(dt: number) {
    const gap = this.s - this.wall;
    this.wall = Math.min(this.s - 0.5, this.wall + (WALL + Math.min(1, this.depth * 0.03)) * (gap > WALL_FAR ? 1.7 : 1) * dt);
    if (gap < 3) this.fuel = Math.max(0, this.fuel - 9 * dt);
  }

  /** Hearts beat aside from the way, just beyond the reach of the light. */
  private plant() {
    const { sim } = this;
    const { world } = sim;
    for (const share of HEARTS) {
      const s = this.length * share;
      const p = botAt(world, this.rail, s);
      const walk = new Flow(world.footing, p.x, p.z, 75);
      let best: { x: number; z: number } | null = null;
      let score = Infinity;
      for (let i = 0; i < 90; i++) {
        const a = sim.rng() * TAU;
        const d = range(sim.rng, 17, 32);
        const x = p.x + Math.cos(a) * d;
        const z = p.z + Math.sin(a) * d;
        const far = walk.far(x, z);
        if (far > 60 || world.room(x, z) < 4.6 || offRail(this.rail, x, z) < 14 || this.hearts.some((h) => { const e = sim.enemies.get(h.id); return e && Math.hypot(e.x - x, e.z - z) < 14; })) continue;
        const v = Math.abs(far - 34);
        if (v >= score) continue;
        score = v;
        best = { x, z };
      }
      if (!best) continue;
      const e = sim.spawn("heart", best.x, best.z, false);
      e.maxHp = e.hp = e.hp * (0.8 + 0.2 * this.hearts.length);
      this.hearts.push({ s, id: e.id });
    }
    // A floor with no room for them is held like any other.
    if (!this.hearts.length) this.trial = "siege";
  }

  /** Somebody walks behind the crew. */
  private hunt() {
    const { sim } = this;
    const p = botAt(sim.world, this.rail, Math.max(0, this.s - this.light - 8));
    const e = sim.spawn("stalker", p.x, p.z, false);
    e.maxHp = e.hp = e.hp * 0.24;
    e.a = 1;
    e.cd = 6;
    e.scale = 1;
    this.hunter = e.id;
    sim.emit({ k: "cue", c: "hunter", p: sim.center(e) });
  }

  /** Puts the light out for a while. */
  snuff(time: number, p: V3) {
    this.darkT = Math.max(this.darkT, time);
    this.sim.emit({ k: "cue", c: "snuff", p });
  }

  private silence(dt: number) {
    const { sim } = this;
    this.darkT = Math.max(0, this.darkT - dt);
    if (this.trial !== "mute" || (this.st !== "walk" && this.st !== "drill")) return;
    if (this.darkIn >= 0) {
      this.darkIn -= dt;
      if (this.darkIn >= 0) return;
      this.darkIn = -1;
      this.snuff(MUTE.dark, this.at);
      this.muteT = range(sim.rng, ...MUTE.every) + MUTE.dark;
      this.swarm(this.at, 3 + sim.players.size, 15);
      return;
    }
    this.muteT -= dt;
    if (this.muteT > 0) return;
    this.darkIn = MUTE.warn;
    sim.emit({ k: "cue", c: "sigh", p: this.at });
  }

  /** A few of the weakest dwellers of the belt come out around a place. */
  swarm(p: { x: number; z: number }, n: number, far = 9) {
    this.around(Array.from({ length: n }, () => this.belt.pack), far, p);
  }
  around(list: readonly EnemyId[], far: number, p: { x: number; z: number } = this.sim.world.arena) {
    const turn = this.sim.rng() * TAU;
    if (this.sim.enemies.size > 48) return;
    list.forEach((type, i) => {
      for (let k = 0; k < 6; k++) {
        const a = turn + ((i + k * 0.3) / list.length) * TAU;
        const d = far * (1 - k * 0.1);
        const x = p.x + Math.cos(a) * d;
        const z = p.z + Math.sin(a) * d;
        if (!this.fits(type, x, z)) continue;
        this.sim.spawn(type, x, z, false);
        break;
      }
    });
  }

  private nurse(e: V3) {
    return [...this.sim.enemies.values()].some((n) => n.type === "nanny" && !n.dead && n.frozen <= 0 && Math.hypot(n.x - e.x, n.z - e.z) < RISE.r);
  }
  /** Beside a nurse the fallen get up, once each. */
  private raise(dt: number) {
    const { sim } = this;
    for (let i = this.fallen.length - 1; i >= 0; i--) {
      const f = this.fallen[i];
      f.t -= dt;
      if (f.t > 0) continue;
      this.fallen.splice(i, 1);
      if (!this.nurse(f.at) || this.st === "rest") continue;
      const e = sim.spawn(f.type, f.at.x, f.at.z, false);
      e.hp = e.maxHp * 0.5;
      this.risen.add(e.id);
      sim.emit({ k: "cue", c: "rise", p: { x: e.x, y: e.y + 0.6, z: e.z } });
    }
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
      sim.callBoss(masterOf(this.depth));
      return;
    }
    this.st = "drill";
    // Whoever has just run or broken hearts need not hold out as long.
    this.t = this.trial === "siege" ? DRILL : DRILL * 0.65;
    sim.emit({ k: "cue", c: "drill", p: this.at });
  }

  private passed() {
    const { sim } = this;
    this.st = "rest";
    this.t = CALM;
    this.brass += 3 + (WAYS[this.way].brass ?? 0) + (isLair(this.depth) ? 4 : 0);
    this.darkT = 0;
    this.darkIn = -1;
    this.ways = rollWays(sim.rng);
    this.votes.clear();
    // Whoever has not caught the crew stays behind, and leaves no prize.
    this.hunter = -1;
    for (const e of [...sim.enemies.values()]) sim.kill(e, -1, false, true);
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
    // The robot's spark may be the last blow as well as any.
    if (e.id === this.hunter) {
      this.brass += 6;
      for (let i = 0; i < 4; i++) this.drop(c);
      this.sim.emit({ k: "cue", c: "prize", p: c });
    }
    if (by < 0 || e.def.boss) return;
    if (e.type === "heart") {
      // Where it stood, it is light for a while.
      this.lights.push({ x: c.x, y: this.sim.world.height(c.x, c.z) + 0.6, z: c.z, t: 28 });
      this.drop(c);
      this.drop(c);
      this.brass++;
      this.sim.emit({ k: "cue", c: "heart", p: c });
      return;
    }
    if (e.type !== "nanny" && !e.elite && !this.risen.has(e.id) && this.nurse(e)) this.fallen.push({ type: e.type, at: { x: e.x, y: e.y, z: e.z }, t: RISE.after });
    if (e.elite) {
      this.brass++;
      this.drop(c);
    }
    if (this.sim.rng() < 0.1 + e.def.cost * 0.035) this.drop(c);
  }
  drop(c: V3) {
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

  hud(): AbyssState {
    const r = (v: number) => Math.round(v * 100) / 100;
    return {
      depth: this.depth, way: this.way, trial: this.trial, wall: r(Math.max(-1, this.wall)), hush: r(Math.max(0, this.darkT)), left: this.hearts.filter((h) => this.sim.enemies.has(h.id)).length, st: this.st, t: r(this.t), s: r(this.s), fuel: r(this.fuel), light: r(this.light),
      bot: BOT_IDS.map((id) => this.bot[id]), brass: this.brass, coal: [...this.coal], flares: [...this.flares], ways: [...this.ways],
      items: [...this.items].map(([id, c]) => [id, r(c.x), r(c.y), r(c.z)]), lights: this.lights.map((f) => [r(f.x), r(f.y), r(f.z), r(f.t)]),
    };
  }
}
