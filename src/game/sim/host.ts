import { assertNever, clamp, clamp01, dampAngle, makeRng, range, TAU, type Rng, type V3 } from "../core/util";
import { BOT_PARTS, deepHarm, deepHp, FINISH_R, REEL, WAYS, type Way } from "../data/abyss";
import { ENEMIES, FROZEN_DOLL, ICED, SHOCKED, NEST_GUARDS, STAGE_BOSS, WARD, type EnemyDef, type EnemyId } from "../data/enemies";
import { FUSED, graftsOf } from "../data/grafts";
import { delveUnder, planRun, type Level } from "../data/levels";
import { DIFFICULTIES } from "../data/meta";
import { BOLT, harmOf, has, LEAD, MEND, payOf, RANKS, rankOdds, rollAffixes, STOUT, UNIQUE_ODDS, UNIQUES, type Rank } from "../data/ranks";
import { REACTIONS, SPELLS, type ReactionId } from "../data/spells";
import { ELEMENTS, type Element, type WeaponId } from "../data/weapons";
import { campWorld } from "../world/camp";
import { HAVEN_R } from "../world/haven";
import { ABYSS_Y, World, type Poi } from "../world/world";
import { dumpWorld } from "../world/dump";
import { Flow } from "../world/flow";
import { Abyss } from "./abyss";
import { aiEclipse, aiQueen, aiRinger } from "./bosses";
import { aiBrute, aiCog, aiCrab, aiDoll, aiDuelist, aiGunner, aiJelly, aiMoth, aiMourner, aiShade, aiWeaver, aiWick } from "./brains";
import { aiAmalgam, aiBlind, aiCap, aiChoir, aiCradle, aiNanny, aiPalm, aiSooter, aiStalker, heartBeat } from "./deep";
import { partsTick, tearOff } from "./grafts";
import { Island } from "./island";
import {
  encodeSnapshot, ES, PF, SF, type ClientMsg, type EnemyState, type HostMsg, type HudState, type LobbyPlayer, type Phase,
  type PlayerState, type ProjKind, type RunResult,
} from "./protocol";

/** A boss outlives any build: damage faster than its whole health in `BOSS_TIME` seconds, past a first burst of `BOSS_ROOM`, counts for `BOSS_OVER`. */
const BOSS_TIME = 30;
const BOSS_ROOM = 0.12;
const BOSS_OVER = 0.15;

export interface Enemy extends V3 {
  id: number;
  type: EnemyId;
  def: EnemyDef;
  vx: number;
  vy: number;
  vz: number;
  /** External push that decays: knockback and gravity wells. */
  kx: number;
  kz: number;
  yaw: number;
  hp: number;
  maxHp: number;
  state: EnemyState;
  t: number;
  cd: number;
  target: number;
  retarget: number;
  rank: Rank;
  affixes: number;
  /** Rare or known by name: such foes fight with everything they have. */
  elite: boolean;
  /** Small fry that ran out of a dead one: nobody is paid for it twice. */
  free: boolean;
  /** When it was last wounded, when the next lightning falls, and until when a leader drives it on. */
  hurtAt: number;
  boltT: number;
  urged: number;
  scale: number;
  /** Foreign parts, the seconds to the next blow of one, which one it is, and the turn they keep. */
  grafts: number;
  partT: number;
  partGo: number;
  part: number;
  /** Whose way of fighting it has taken. */
  voice: number;
  burn: number;
  burnDps: number;
  burnBy: number;
  burnTick: number;
  chill: number;
  frozen: number;
  shock: number;
  voided: number;
  reactCd: number;
  /** Share of health a boss can still lose at full price; see `BOSS_ROOM`. */
  room: number;
  phase: number;
  /** Boss script position and scratch values. */
  move: number;
  sub: number;
  a: number;
  goal: V3;
  /** The nest it guards, or -1. */
  nest: number;
  dead: boolean;
  /** The veil of an elite still holds. */
  veil: boolean;
  /** Seconds the weaver's thread keeps protecting it. */
  thread: number;
  /** Time to the next fiery footprint. */
  trail: number;
  /** The next bend on the way around a wall or a gap, and the prey it leads to; null when the way is straight. */
  way: { x: number; z: number; to: V3; who: number; until: number } | null;
  wayT: number;
  /** Where it stood a second ago, to notice when it is wedged between two trees, and until when it backs out. */
  mark: { x: number; z: number; t: number };
  slip: number;
}

export interface SimPlayer {
  slot: number;
  name: string;
  color: number;
  level: number;
  weapons: [WeaponId, WeaponId];
  s: PlayerState;
  seen: boolean;
  xpMul: number;
  /** What the build does to fire and ice: see the `xp` message. */
  burn: number;
  cold: number;
  spread: number;
  kills: number;
}

interface Well extends V3 {
  t: number;
  r: number;
  dps: number;
  by: number;
  tick: number;
  rx: number;
}

/** Experience for all levels up to this one: the first comes in a minute, about the eighth by the end of an island, the sixteenth by the end of a run. */
const xpTotal = (level: number) => 58 * (level - 1) ** 2.35;
export const xpNeed = (level: number) => Math.round(xpTotal(level + 1) - xpTotal(level));

/** Health of foes by island, on top of what the clock adds. It keeps up with the cards of a run: see `npm run balance`. */
export const STAGE_HP: readonly number[] = [1, 1.5, 2.2];
/** The same for the abyss, by the island it was entered from: a hero comes down with about half of the shards he used to have, so foes fall in about the same time as before. */
const ABYSS_HP: readonly number[] = [0.7, 1, 1.2];

const STEP = 1 / 30;
const ENEMY_CAP = 58;
/** Metres from everybody at which an enemy is given up, and the reach of the search for a way to a player. */
const LEFT = 125;
const CHASE = 260;
/** The pace under the ground: no rest between the waves, foes close by, halls that shut until they are clean. */
export const DELVE = {
  /** Metres from a player where foes come out, and at which they are given up. */
  near: 14, far: 30, left: 75,
  /** Seconds between two groups. */
  gap: [1.5, 3],
  /** Foes that must always be around the crew, and how many more for each friend. */
  crowd: 5, crowdMore: 2,
  mood: 1.4, elite: 0.05,
  /** An ambush in a hall: its size, more for each friend, and seconds after which the hall opens anyway. */
  ambush: 8, ambushMore: 3, shut: 75,
} as const;
/** Fastest a leap can carry an enemy, m/s. */
const LEAP_SPEED = 45;

export class HostSim {
  world!: World;
  island!: Island;
  /** Set once the crew has gone through the rift; there is no way back. */
  abyss: Abyss | null = null;
  /** Who stands at the rift. */
  private readonly divers = new Set<number>();
  private quests = 0;
  readonly players = new Map<number, SimPlayer>();
  readonly enemies = new Map<number, Enemy>();
  phase: Phase = "beacons";
  stage = 0;
  time = 0;
  /** Seconds spent in camps: they neither count nor make the night harder. */
  private rest = 0;
  level = 1;
  xp = 0;
  beacons = [0, 0, 0];
  active = -1;
  ended = false;
  seed = 1;
  private camps = false;
  rng: Rng = Math.random;
  private nextId = 1;
  private credits = 0;
  private spawnT = 4;
  private wells: Well[] = [];
  private drops = new Map<number, V3>();
  private used = new Set<number>();
  private ready = new Set<number>();
  private lit = 0;
  /** The one with a name has already come to this island. */
  private named = false;
  private litTotal = 0;
  private bosses = 0;
  private boss: Enemy | null = null;
  private acc = 0;
  private hudT = 0;
  private wipeT = 0;
  private endT = -1;
  private dnQueue = new Map<number, [number, number, number, number][]>();
  private readonly nests = new Set<number>();
  /** How hard the last seconds were for the crew, 0 to 1, and the breath of the night: it presses until they have had enough, holds, then leaves them alone. */
  private stress = 0;
  private breath: "build" | "peak" | "rest" = "build";
  private breathT = 0;
  private farT = 0;
  private lock: { x: number; z: number; r: number; t: number; all: number; wait: number; ids: Set<number> } | null = null;
  private readonly cleared = new Set<number>();
  private rested = false;
  /** Set from outside for the depths: how hard the dark presses, and whether it holds its breath. */
  pressure = 1;
  pause = false;
  /** The island left overhead while the crew is in the dungeon under it. */
  private above: { world: World; island: Island; phase: Phase; used: number[]; nests: number[]; drops: [number, V3][]; mouth: Poi } | null = null;
  /** Walking distances to every player, made anew as they move. */
  private readonly flows = new Map<number, { at: number; t: number; flow: Flow }>();

  constructor(readonly emit: (m: HostMsg, to?: number) => void, readonly difficulty: number) {}

  addPlayer(p: LobbyPlayer) {
    this.players.set(p.slot, {
      ...p,
      s: { x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: p.weapons[0], flags: 0 },
      seen: false, xpMul: 1, burn: 1, cold: 1, spread: 0, kills: 0,
    });
    if (this.world) {
      this.emit(this.stageMsg(), p.slot);
      this.emit(this.hud(), p.slot);
      for (const [id, pos] of this.drops) this.emit({ k: "drop", id, p: pos }, p.slot);
    }
  }
  removePlayer(slot: number) {
    this.players.delete(slot);
    this.ready.delete(slot);
    this.divers.delete(slot);
    this.abyss?.votes.delete(slot);
    this.emit({ k: "leave", slot });
  }

  /** With `camps` the crew rests in a camp before every island. */
  start(seed: number, camps = false) {
    this.seed = seed;
    this.rng = makeRng(seed ^ 0x5bd1e995);
    this.camps = camps;
    this.next(0);
  }

  private next(stage: number) {
    if (this.camps) this.loadCamp(stage);
    else this.loadStage(stage);
  }

  private stageMsg(at: [number, number] | null = null): HostMsg {
    return { k: "stage", delve: this.above !== null, at, seed: this.above || this.abyss ? this.world.seed : this.seed, stage: this.stage, difficulty: this.difficulty, level: this.level, isle: this.world.level, sum: this.world.sum, camp: this.world.camp !== null };
  }

  loadStage(stage: number, level: Level = planRun(this.seed)[stage]) {
    this.enter(stage, new World(this.seed, stage, level), "beacons");
  }

  /** The camp before an island: its range is set up, and nothing else stirs. */
  loadCamp(stage: number) {
    const world = campWorld(stage);
    this.enter(stage, world, "camp");
    for (const t of world.camp?.targets ?? []) {
      const e = this.spawn("dummy", t.x, t.z, false);
      e.yaw = t.yaw;
      e.goal = { x: t.x, y: t.swing, z: t.z };
      e.phase = 0;
    }
  }

  /** Through the rift, and from floor to floor. Everything above stays behind. */
  dive(way: Way = "calm") {
    this.abyss ??= new Abyss(this);
    this.enter(this.stage, this.abyss.descend(way), "abyss");
    this.abyss.settle();
  }

  /** The whole crew must want it, and stand together at the rift. */
  private gather() {
    const rift = this.divers.size ? this.world.pois.find((p) => p.kind === "rift") : undefined;
    if (!rift) return;
    const alive = this.alive();
    for (const slot of this.divers) if (!alive.some((p) => p.slot === slot && Math.hypot(p.s.x - rift.x, p.s.z - rift.z) < 14)) this.divers.delete(slot);
    if (alive.length && this.divers.size >= alive.length) this.dive();
  }

  private enter(stage: number, world: World, phase: Phase) {
    this.stage = stage;
    this.quests += (this.island?.done ?? 0) + (this.above?.island.done ?? 0);
    this.above = null;
    this.settleIn(world, new Island(this, stage, world), phase);
    this.beacons = [0, 0, 0];
    this.active = -1;
    this.lit = 0;
    this.named = false;
    this.boss = null;
    this.emit(this.stageMsg());
    this.emit({ k: "phase", phase });
  }

  /** What any new ground needs, an island or a dungeon. */
  private settleIn(world: World, island: Island, phase: Phase) {
    this.world = world;
    this.island = island;
    this.phase = phase;
    this.flows.clear();
    this.enemies.clear();
    this.wells = [];
    this.drops.clear();
    this.used.clear();
    this.ready.clear();
    this.divers.clear();
    this.nests.clear();
    this.credits = 0;
    this.spawnT = phase === "delve" ? 2.5 : 6;
    this.lock = null;
    this.cleared.clear();
    this.rested = false;
    this.pressure = 1;
    this.pause = false;
    this.stress = this.breathT = 0;
    this.breath = "build";
    for (const p of this.players.values()) p.seen = false;
  }

  /** Down into the dungeon. The island waits overhead as it was left. */
  descend(mouth: Poi) {
    if (this.above) return;
    this.above = { world: this.world, island: this.island, phase: this.phase, used: [...this.used], nests: [...this.nests], drops: [...this.drops], mouth };
    const world = new World((this.seed ^ Math.imul(this.stage + 1, 0x2545f491)) >>> 0, this.stage, delveUnder(this.world.level));
    this.settleIn(world, new Island(this, this.stage, world), "delve");
    this.emit(this.stageMsg());
    this.emit(this.hud());
  }

  /** Back to the island through the same mouth, which falls in behind the crew. */
  ascend() {
    const { above } = this;
    if (!above) return;
    this.quests += this.island.done;
    this.above = null;
    this.settleIn(above.world, above.island, above.phase);
    for (const id of [...above.used, above.mouth.id]) this.used.add(id);
    // Guards that were awake have gone back to sleep.
    for (const id of above.nests) if (this.used.has(id)) this.nests.add(id);
    const { x, z, yaw } = above.mouth;
    this.emit(this.stageMsg([x + Math.sin(yaw) * 5, z + Math.cos(yaw) * 5]));
    this.emit(this.hud());
    for (const [id, p] of above.drops) {
      this.drops.set(id, p);
      this.emit({ k: "drop", id, p });
    }
  }

  /** The mouth of a dungeon takes the crew only together. */
  private passage() {
    if (!this.ready.size || (this.phase !== "beacons" && this.phase !== "gate" && this.phase !== "delve")) return;
    const mouth = this.world.pois.find((p) => p.kind === "cave");
    if (!mouth) return;
    const people = this.alive();
    for (const { slot, s } of people) if (Math.hypot(s.x - mouth.x, s.z - mouth.z) > 12) this.ready.delete(slot);
    if (this.active >= 0 || !people.length || !people.every((p) => this.ready.has(p.slot))) return;
    if (this.above) this.ascend();
    else this.descend(mouth);
  }

  get diff() {
    return DIFFICULTIES[this.difficulty] ?? DIFFICULTIES[0];
  }
  /** Time of the run without the camps. */
  get age() {
    return this.time - this.rest;
  }
  get threat() {
    return 1 + this.stage * 1.15 + this.minutes * 0.13 + this.lit * 0.16;
  }
  /** Minutes by the clock the night grows stronger by. Wide islands take longer, so it runs slower than the real one. */
  private get minutes() {
    return (this.age / 60) * 0.7;
  }
  alive() {
    return [...this.players.values()].filter((p) => p.seen && !(p.s.flags & (PF.down | PF.dead)));
  }

  setState(slot: number, s: PlayerState) {
    const p = this.players.get(slot);
    if (!p) return;
    const fell = s.flags & PF.down && !(p.s.flags & PF.down);
    if (p.seen) this.stress = clamp01(this.stress + Math.max(0, p.s.hp - s.hp) * 1.1 + (fell ? 0.6 : 0));
    p.s = s;
    p.seen = true;
  }

  handle(slot: number, m: ClientMsg) {
    const p = this.players.get(slot);
    if (!p || !this.world || this.ended) return;
    switch (m.k) {
      case "hello":
        break;
      case "hit":
        for (const [id, dmg, crit, el] of m.list) {
          const e = this.enemies.get(id);
          if (e) this.damage(e, dmg, slot, crit === 1, ELEMENTS[el], 1, true);
        }
        break;
      case "boom":
        if (m.fx) this.emit({ k: "boom", p: m.p, r: m.r, el: m.el, by: slot });
        this.explode(m.p, m.r, m.dmg, m.el, m.kb, slot, m.rx);
        break;
      case "cast":
        this.cast(slot, m);
        break;
      case "use":
        this.use(p, m.id);
        break;
      case "take":
        if (this.drops.delete(m.id)) this.emit({ k: "taken", id: m.id, by: slot });
        break;
      case "revive":
        this.emit({ k: "revive", slot: m.slot, by: slot });
        break;
      case "ready":
        if (this.phase === "depart" || this.phase === "camp") this.ready.add(slot);
        break;
      case "feed":
        this.abyss?.feed(p);
        this.emit(this.hud());
        break;
      case "tune":
        this.abyss?.tune(p, m.id, BOT_PARTS.find((b) => b.id === m.id)?.max ?? 0);
        this.emit(this.hud());
        break;
      case "flare":
        this.abyss?.flare(p, m.p);
        break;
      case "finish": {
        const e = this.enemies.get(m.id);
        if (!this.abyss || !e || e.def.boss || e.type === "heart" || e.state === ES.spawn || e.hp > e.maxHp * REEL || Math.hypot(e.x - p.s.x, e.z - p.s.z) > FINISH_R + 3) return;
        this.emit({ k: "cue", c: "finish", p: this.center(e) });
        if (this.rng() < 0.5) this.abyss.drop(e);
        this.kill(e, slot, true);
        break;
      }
      case "chart":
        dumpWorld(this.world).forEach((part, i, all) => this.emit({ k: "chart", i, n: all.length, sum: this.world.sum, part }, slot));
        break;
      case "xp":
        p.xpMul = m.mul;
        p.burn = m.burn;
        p.cold = m.cold;
        p.spread = m.spread;
        break;
      case "fx":
        this.emit({ k: "fx", by: slot, fx: m.fx });
        break;
      default:
        assertNever(m);
    }
  }

  private use(p: SimPlayer, id: number) {
    const poi = this.world.pois[id];
    if (!poi || this.used.has(id)) return;
    if (Math.hypot(poi.x - p.s.x, poi.z - p.s.z) > 9) return;
    switch (poi.kind) {
      case "beacon": {
        const i = this.world.pois.filter((q) => q.kind === "beacon").indexOf(poi);
        if (this.phase !== "beacons" || this.active >= 0 || this.beacons[i] >= 1) return;
        this.active = i;
        this.credits = Math.max(this.credits, 5 + this.threat * 2);
        this.spawnT = 0.5;
        this.emit({ k: "beacon", i, state: "start" });
        break;
      }
      case "quest":
        this.island.start(poi);
        break;
      case "font":
      case "hearth":
        break;
      case "rift":
        if (this.phase !== "boss") this.divers.add(p.slot);
        break;
      case "door":
        this.abyss?.vote(p.slot, id);
        break;
      case "cache":
        this.abyss?.cache(p.slot, poi);
        this.used.add(id);
        this.emit({ k: "used", id, by: p.slot });
        break;
      case "shrine":
      case "chest":
      case "altar":
      case "mailbox":
      case "well":
      case "stash":
        this.used.add(id);
        this.emit({ k: "used", id, by: p.slot });
        break;
      case "nest":
        if (!this.nests.has(id) || [...this.enemies.values()].some((e) => e.nest === id)) return;
        this.used.add(id);
        this.emit({ k: "used", id, by: p.slot });
        break;
      case "cave":
        if (this.active >= 0 || !this.island.idle || (this.phase !== "beacons" && this.phase !== "gate" && this.phase !== "delve")) return;
        this.ready.add(p.slot);
        break;
      case "gate":
        if (this.phase !== "gate") return;
        this.startBoss();
        break;
      case "haven":
        return;
      case "tram":
        if (this.phase === "depart" || this.phase === "camp") this.ready.add(p.slot);
        break;
      default:
        assertNever(poi.kind);
    }
  }

  markUsed(id: number) {
    this.used.add(id);
    this.emit({ k: "used", id, by: -1 });
  }

  get bossAlive() {
    return this.boss !== null;
  }
  /** The master of a lair in the abyss: it comes without a seal, and its fall ends only the floor. */
  callBoss(type: EnemyId) {
    const a = this.world.arena;
    const b = this.spawn(type, a.x, a.z, false);
    b.maxHp = b.hp = b.def.hp * this.diff.hp * (1 + 0.55 * (this.players.size - 1)) * (1 + 0.06 * (this.abyss?.depth ?? 0)) * 1.045 ** Math.max(0, (this.abyss?.depth ?? 0) - 8);
    b.t = 2.4;
    b.y = a.y + (b.def.flying ? 11 : 0);
    this.boss = b;
    this.emit({ k: "phase", phase: "abyss", boss: type });
  }

  private startBoss() {
    const type = STAGE_BOSS[this.stage % STAGE_BOSS.length];
    this.phase = "boss";
    for (const e of [...this.enemies.values()]) if (!e.elite) this.kill(e, -1, false);
    const n = this.players.size;
    const a = this.world.arena;
    const b = this.spawn(type, a.x, a.z, false);
    b.maxHp = b.hp = b.def.hp * this.diff.hp * (1 + 0.55 * (n - 1)) * (1 + this.minutes * 0.018);
    b.state = ES.spawn;
    b.t = 3.2;
    b.y = a.y + (b.def.flying ? 11 : 0);
    this.boss = b;
    this.emit({ k: "phase", phase: "boss", boss: type });
  }

  /** `rank` true means a rare one. Bosses, targets and those bound to a quest have no rank. */
  spawn(type: EnemyId, x: number, z: number, strong: boolean | Rank): Enemy {
    const def = ENEMIES[type];
    const rank: Rank = def.boss || !def.cost ? 0 : strong === true ? 2 : strong || 0;
    const affixes = rollAffixes(this.rng, type, rank, this.stage);
    const n = this.players.size;
    const hpMul = this.diff.hp * (this.abyss ? (ABYSS_HP[this.stage] ?? 1) * (1 + this.minutes * (0.05 / (1 + this.stage * 0.62))) : (STAGE_HP[this.stage] ?? 1) * (1 + this.minutes * 0.05)) * (1 + 0.3 * (n - 1)) * RANKS[rank].hp * (has(affixes, "stout") ? STOUT : 1) * (this.abyss ? deepHp(this.abyss.depth) : 1);
    const ground = this.world.height(x, z);
    const e: Enemy = {
      id: this.nextId++ & 0xffff, type, def, x, z, y: ground + (def.flying ? 5 : 0), vx: 0, vy: 0, vz: 0, kx: 0, kz: 0, yaw: this.rng() * TAU,
      hp: def.hp * hpMul, maxHp: def.hp * hpMul, state: ES.spawn, t: 0.75, cd: range(this.rng, 0.4, 1.8), target: -1, retarget: 0,
      rank, affixes, elite: rank > 1, free: false, hurtAt: -99, boltT: range(this.rng, 1.5, BOLT.every), urged: 0, scale: RANKS[rank].size, grafts: 0, partT: range(this.rng, 1.5, 3), partGo: -1, part: 0, voice: 0, burn: 0, burnDps: 0, burnBy: -1, burnTick: 0, chill: 0, frozen: 0, shock: 0, voided: 0, reactCd: 0, room: BOSS_ROOM,
      phase: this.rng() * TAU, move: 0, sub: 0, a: this.rng() * TAU, goal: { x, y: ground, z }, nest: -1, dead: false,
      veil: has(affixes, "ward"), thread: 0, trail: 0, way: null, wayT: this.rng() * 0.25, mark: { x, z, t: this.time + 1 }, slip: 0,
    };
    if (e.elite) {
      this.emit({ k: "cue", c: "elite", p: { x, y: e.y, z } });
    }
    this.enemies.set(e.id, e);
    return e;
  }

  dmgOut(e: Enemy) {
    return Math.round(e.def.dmg * this.diff.dmg * (1 + this.stage * 0.24 + this.minutes * 0.013) * harmOf(e) * (this.abyss ? deepHarm(this.abyss.depth) * (WAYS[this.abyss.way].harm ?? 1) : 1));
  }

  // ---------------------------------------------------------------- damage

  damage(e: Enemy, dmg: number, by: number, crit: boolean, el: Element, rx: number, silent: boolean) {
    if (e.dead || (e.state === ES.spawn && e.def.boss)) return;
    // Hits found by a client already account for the veil: it saw the same one.
    if (!silent) dmg *= (e.veil || e.thread > 0 ? WARD : 1) * (e.type === "doll" && e.state === ES.idle ? FROZEN_DOLL : 1);
    if (e.shock > 0) dmg *= SHOCKED;
    if (e.frozen > 0) dmg *= ICED;
    if (e.def.boss) {
      const full = Math.min(dmg, e.room * e.maxHp);
      e.room -= full / e.maxHp;
      dmg = full + (dmg - full) * BOSS_OVER;
    }
    // A target of the range takes any beating.
    if (e.type !== "dummy") e.hp -= dmg;
    e.hurtAt = this.time;
    if (!silent) this.queueDn(by, e.id, dmg, crit, el);
    if (el !== "none") this.applyElement(e, el, by, dmg, rx);
    if (e.hp <= 0) this.kill(e, by, crit);
    else if (e.veil && e.hp < e.maxHp * 0.5) {
      e.veil = false;
      this.emit({ k: "cue", c: "unward", p: this.center(e) });
    }
  }

  private queueDn(by: number, id: number, dmg: number, crit: boolean, el: Element) {
    if (by < 0) return;
    const q = this.dnQueue.get(by);
    const row: [number, number, number, number] = [id, Math.round(dmg), crit ? 1 : 0, ELEMENTS.indexOf(el)];
    if (q) q.push(row);
    else this.dnQueue.set(by, [row]);
  }

  private applyElement(e: Enemy, el: Element, by: number, dmg: number, rx: number) {
    const has = { fire: e.burn > 0, frost: e.chill > 0 || e.frozen > 0, shock: e.shock > 0, void: e.voided > 0 };
    let r: ReactionId | null = null;
    if (e.reactCd <= 0) {
      if ((el === "void" && (has.fire || has.frost || has.shock)) || (has.void && (el === "fire" || el === "frost" || el === "shock"))) r = "singularity";
      else if ((el === "fire" && has.frost) || (el === "frost" && has.fire)) r = "steam";
      else if ((el === "frost" && has.shock) || (el === "shock" && has.frost)) r = "shatter";
      else if ((el === "fire" && has.shock) || (el === "shock" && has.fire)) r = "overload";
    }
    const boss = e.def.boss;
    const cold = this.players.get(by)?.cold ?? 1;
    switch (el) {
      case "fire":
        e.burn = 4;
        e.burnDps = Math.max(e.burnDps * 0.7, Math.min(dmg * 0.22 + 8 * (1 + this.stage * 0.5), 160) * (this.players.get(by)?.burn ?? 1));
        e.burnBy = by;
        break;
      case "frost":
        if (e.chill > 0 && !boss) e.frozen = Math.max(e.frozen, 1.5 * cold);
        e.chill = (boss ? 1.5 : 4) * cold;
        break;
      case "shock":
        e.shock = 4;
        break;
      case "void":
        e.voided = 3;
        break;
      case "light":
      case "none":
        break;
      default:
        assertNever(el);
    }
    if (!r) return;
    e.reactCd = 0.9;
    e.burn = e.chill = e.shock = e.voided = 0;
    const def = REACTIONS[r];
    const c = this.center(e);
    this.emit({ k: "react", r, p: c });
    const power = def.dmg * (1 + this.stage * 0.45) * rx;
    this.explode(c, def.radius * (1 + (rx - 1) * 0.2), power, "none", 5, by, rx);
  }

  center(e: Enemy): V3 {
    return { x: e.x, y: e.def.flying ? e.y : e.y + e.def.h * 0.5 * e.scale, z: e.z };
  }

  explode(p: V3, r: number, dmg: number, el: Element, kb: number, by: number, rx: number) {
    for (const e of [...this.enemies.values()]) {
      const c = this.center(e);
      const d = Math.hypot(c.x - p.x, (c.y - p.y) * 0.7, c.z - p.z) - e.def.r;
      if (d > r) continue;
      const fall = 1 - 0.55 * clamp01(d / r);
      this.push(e, c.x - p.x, c.z - p.z, kb * fall);
      if (dmg > 0) this.damage(e, dmg * fall, by, false, el, rx, false);
    }
  }

  push(e: Enemy, dx: number, dz: number, k: number) {
    if (e.def.boss || e.type === "anchor" || e.type === "heart" || e.type === "dummy") return;
    const l = Math.hypot(dx, dz) || 1;
    const m = e.type === "brute" ? 0.3 : e.type === "crab" || e.type === "duelist" || e.type === "palm" ? 0.45 : 1;
    e.kx += (dx / l) * k * m;
    e.kz += (dz / l) * k * m;
  }

  /** `gone` is for those who are only taken away with the floor: nobody is paid for them. */
  kill(e: Enemy, by: number, crit: boolean, gone = false) {
    if (e.dead) return;
    e.dead = true;
    this.enemies.delete(e.id);
    const c = this.center(e);
    const p = this.players.get(by);
    if (p) p.kills++;
    const parts = e.def.boss ? 0 : graftsOf(e.grafts).length;
    // Rounded by chance, so that the smallest pay still adds up to its mean.
    const sp = gone || e.free ? 0 : Math.floor(payOf(e.type, e.rank, e.affixes) * (1 + FUSED.pay * parts) * (0.8 + this.rng() * 0.4) + this.rng());
    this.emit({ k: "die", id: e.id, by, t: e.type, p: c, rank: e.rank, affixes: e.affixes, crit, sp });
    if (by >= 0 && !e.free) this.addXp(e.def.xp * RANKS[e.rank].xp * (1 + FUSED.xp * parts) * (p?.xpMul ?? 1));
    if (p?.spread && e.burn > 0) this.wildfire(e, c, p);
    if (has(e.affixes, "split") && by >= 0 && !gone) this.scatter(e);
    if (parts && by >= 0 && !gone) tearOff(this, e);
    if (this.active >= 0) this.charge(0.006 + e.def.cost * 0.002);
    if (e.type === "wick" && by >= 0) this.explode(c, 4.6, 70 * (1 + this.stage * 0.5), "fire", 9, by, 1);
    if (e.type === "wick") this.emit({ k: "boom", p: c, r: 4.6, el: "void", by: -1 });
    this.island.onKill(e, by);
    this.abyss?.onKill(e, by, c);
    if (has(e.affixes, "blaze")) this.emit({ k: "zone", kind: "fire", p: { x: e.x, y: this.world.height(e.x, e.z), z: e.z }, r: 3.6, dur: 5, dmg: Math.round(this.dmgOut(e) * 0.25) });
    if (e.def.boss && this.abyss) this.boss = this.boss === e ? null : this.boss;
    else if (e.def.boss) this.bossDown(c);
    else if (by >= 0 && (e.elite || this.rng() < 0.055 + e.def.cost * 0.008)) {
      const n = e.elite ? e.rank : 1;
      for (let i = 0; i < n; i++) this.dropAt(c.x + range(this.rng, -1.5, 1.5), c.z + range(this.rng, -1.5, 1.5));
    }
  }

  /** Gone into another body: nobody killed it, and nothing is left of it. */
  absorb(e: Enemy) {
    if (e.dead) return;
    e.dead = true;
    this.enemies.delete(e.id);
    this.emit({ k: "die", id: e.id, by: -1, t: e.type, p: this.center(e), rank: e.rank, affixes: e.affixes, crit: false, sp: 0 });
  }
  get crowded() {
    return this.enemies.size >= ENEMY_CAP;
  }

  /** Fire of a burning foe jumps over to those around it. */
  private wildfire(from: Enemy, c: V3, p: SimPlayer) {
    for (const e of this.enemies.values()) {
      const at = this.center(e);
      if (e.dead || Math.hypot(at.x - c.x, at.y - c.y, at.z - c.z) - e.def.r > p.spread) continue;
      e.burn = 4;
      e.burnDps = Math.max(e.burnDps, from.burnDps * 0.85);
      e.burnBy = p.slot;
    }
    this.emit({ k: "boom", p: c, r: p.spread, el: "fire", by: -1 });
  }
  /** What ran out of a dead one. Small foes leave their like, the rest leave shades. */
  private scatter(e: Enemy) {
    const type = e.def.cost < 1.7 ? e.type : "shade";
    const hall = this.lock?.ids.has(e.id) ? this.lock : null;
    for (let i = 0; i < 1 + e.rank && this.enemies.size < ENEMY_CAP; i++) {
      const a = e.a + (i / (1 + e.rank)) * TAU;
      const x = e.x + Math.cos(a) * 1.6;
      const z = e.z + Math.sin(a) * 1.6;
      if (this.world.height(x, z) < -3 || this.world.walk.far(x, z) === Infinity) continue;
      const small = this.spawn(type, x, z, 0);
      small.free = true;
      small.maxHp = small.hp *= 0.7;
      small.nest = e.nest;
      hall?.ids.add(small.id);
    }
  }

  private dropAt(x: number, z: number) {
    const y = this.world.height(x, z);
    if (y < ABYSS_Y + 8) return;
    const id = this.nextId++;
    const p = { x, y: y + 0.6, z };
    this.drops.set(id, p);
    this.emit({ k: "drop", id, p });
  }

  addXp(v: number) {
    this.xp += v;
    while (this.xp >= xpNeed(this.level)) {
      this.xp -= xpNeed(this.level);
      this.level++;
      this.emit({ k: "level", level: this.level });
    }
  }

  private bossDown(c: V3) {
    this.boss = null;
    this.bosses++;
    for (const e of [...this.enemies.values()]) this.kill(e, -1, false);
    for (let i = 0; i < 6; i++) this.dropAt(c.x + Math.cos((i / 6) * TAU) * 4, c.z + Math.sin((i / 6) * TAU) * 4);
    this.raise();
    this.phase = "depart";
    this.ready.clear();
    this.emit({ k: "phase", phase: "depart" });
    if (this.stage >= STAGE_BOSS.length - 1) this.endT = 6;
  }

  // ---------------------------------------------------------------- spells

  private cast(slot: number, m: Extract<ClientMsg, { k: "cast" }>) {
    const def = SPELLS[m.s];
    if (!def) return;
    this.emit({ k: "cast", s: m.s, p: m.p, d: m.d, by: slot, r: m.r, dur: def.duration });
    const dmg = def.dmg * m.pow * (1 + this.stage * 0.28);
    switch (m.s) {
      case "frost":
        for (const e of [...this.enemies.values()]) {
          const c = this.center(e);
          if (Math.hypot(c.x - m.p.x, (c.y - m.p.y) * 0.6, c.z - m.p.z) - e.def.r > m.r) continue;
          if (!e.def.boss) e.frozen = def.duration;
          this.push(e, c.x - m.p.x, c.z - m.p.z, 4);
          this.damage(e, dmg, slot, false, "frost", m.rx, false);
        }
        break;
      case "well":
        this.wells.push({ ...m.p, t: def.duration, r: m.r, dps: dmg, by: slot, tick: 0, rx: m.rx });
        break;
      case "dome":
      case "fire":
      case "chain":
      case "swarm":
        break;
      default:
        assertNever(m.s);
    }
  }

  // ---------------------------------------------------------------- main loop

  update(dt: number) {
    if (!this.world || this.ended) return;
    this.acc = Math.min(this.acc + dt, 0.25);
    while (this.acc >= STEP) {
      this.acc -= STEP;
      this.tick(STEP);
      if (this.ended) return;
    }
    for (const [slot, list] of this.dnQueue) if (list.length) this.emit({ k: "dn", list }, slot);
    this.dnQueue.clear();
    this.hudT -= dt;
    if (this.hudT <= 0) {
      this.hudT = 0.25;
      this.emit(this.hud());
    }
  }

  hud(): HudState {
    const kills: number[] = [];
    for (const p of this.players.values()) kills[p.slot] = p.kills;
    return {
      k: "hud", phase: this.phase, time: this.age, threat: this.threat, level: this.level, xp: this.xp / xpNeed(this.level),
      beacons: this.beacons.map((b) => Math.round(b * 1000) / 1000), active: this.active,
      boss: this.boss ? { type: this.boss.type, hp: Math.max(0, this.boss.hp / this.boss.maxHp) } : null,
      ...this.island.hud(), lock: this.lock && { x: this.lock.x, z: this.lock.z, r: this.lock.r, left: this.lock.ids.size + this.lock.wait, all: this.lock.all }, used: [...this.used], ready: [...this.ready], kills: Array.from(kills, (k) => k ?? 0),
      votes: this.abyss ? [...this.abyss.votes.keys()] : [...this.divers], abyss: this.abyss?.hud() ?? null,
    };
  }

  snapshot(): ArrayBuffer {
    return encodeSnapshot({
      time: this.time,
      players: [...this.players.values()].filter((p) => p.seen).map((p) => ({ slot: p.slot, ...p.s })),
      enemies: [...this.enemies.values()].slice(0, 255).map((e) => ({
        id: e.id, type: e.type, x: e.x, y: e.y, z: e.z, yaw: e.yaw, hp: e.hp / e.maxHp,
        state: e.frozen > 0 && !e.def.boss ? ES.frozen : e.state,
        status: (e.burn > 0 ? SF.burn : 0) | (e.chill > 0 || e.frozen > 0 ? SF.chill : 0) | (e.shock > 0 ? SF.shock : 0)
          | (e.elite ? SF.elite : 0) | (e.voided > 0 ? SF.void : 0)
          | (e.veil || e.thread > 0 ? SF.ward : 0) | (has(e.affixes, "blaze") ? SF.blaze : 0) | (has(e.affixes, "haste") ? SF.haste : 0),
        rank: e.rank, affixes: e.affixes, grafts: e.grafts,
      })),
    });
  }

  private tick(dt: number) {
    this.time += dt;
    const camp = this.phase === "camp";
    if (camp) this.rest += dt;
    this.objectives(dt);
    if (!camp) {
      this.island.tick(dt);
      this.abyss?.tick(dt);
      this.director(dt);
      this.gather();
    }
    this.wellsTick(dt);
    for (const e of [...this.enemies.values()]) if (!e.dead) this.enemyTick(e, dt);
    this.separate();
    if ((this.farT -= dt) <= 0) {
      this.farT = 1;
      this.forget();
    }
    if (this.phase !== "camp") this.checkWipe(dt);
    if (this.endT > 0) {
      this.endT -= dt;
      if (this.endT <= 0) this.finish(true);
    }
  }

  /** Puts everybody back on their feet. Word of it takes a moment, so the count towards a defeat starts over. */
  raise() {
    this.wipeT = 0;
    this.emit({ k: "respawn" });
  }

  private checkWipe(dt: number) {
    // The last boss is down: nothing can take the victory back.
    if (this.endT > 0) return;
    const seen = [...this.players.values()].filter((p) => p.seen);
    const lost = seen.length > 0 && seen.every((p) => p.s.flags & (PF.down | PF.dead) && !(p.s.flags & PF.spare));
    this.wipeT = lost ? this.wipeT + dt : 0;
    if (this.wipeT > 1.6) this.finish(false);
  }

  finish(win: boolean) {
    if (this.ended) return;
    this.ended = true;
    const kills: number[] = [];
    for (const p of this.players.values()) kills[p.slot] = p.kills;
    const result: RunResult = {
      win, time: this.age, stage: this.stage, kills: Array.from(kills, (k) => k ?? 0), beacons: this.litTotal, bosses: this.bosses, quests: this.quests + this.island.done + (this.above?.island.done ?? 0),
      difficulty: this.difficulty, depth: this.abyss?.depth ?? 0,
    };
    this.emit({ k: "end", result });
  }

  private beaconPois() {
    return this.world.pois.filter((p) => p.kind === "beacon");
  }

  charge(v: number) {
    if (this.active < 0) return;
    this.beacons[this.active] = clamp01(this.beacons[this.active] + v);
    if (this.beacons[this.active] >= 1) this.beaconDone(this.active);
  }

  private beaconDone(i: number) {
    const poi = this.beaconPois()[i];
    this.beacons[i] = 1;
    this.active = -1;
    this.lit++;
    this.litTotal++;
    this.credits = 0;
    this.spawnT = 9;
    this.emit({ k: "beacon", i, state: "done" });
    this.raise();
    for (const e of [...this.enemies.values()]) {
      if (Math.hypot(e.x - poi.x, e.z - poi.z) > 42) continue;
      if (e.elite || e.type === "brute") this.damage(e, e.maxHp * 0.4, -1, false, "none", 1, true);
      else this.kill(e, -1, false);
    }
    this.addXp(28 + 14 * this.stage);
    if (this.lit >= 3) {
      this.phase = "gate";
      this.emit({ k: "phase", phase: "gate" });
    }
  }

  private objectives(dt: number) {
    if (this.active >= 0) {
      const b = this.beaconPois()[this.active];
      const inside = this.alive().filter((p) => Math.hypot(p.s.x - b.x, p.s.z - b.z) < 14).length;
      if (inside) this.charge((dt / 38) * (1 + 0.45 * (inside - 1)));
      else this.beacons[this.active] = Math.max(0, this.beacons[this.active] - dt / 90);
    }
    if (this.phase === "camp" || (this.phase === "depart" && this.endT < 0)) {
      // The fallen cannot walk to the tram: the others take them along.
      const people = this.alive();
      if (people.length && people.every((p) => this.ready.has(p.slot))) {
        if (this.phase === "camp") this.loadStage(this.stage);
        else this.next(this.stage + 1);
        return;
      }
    }
    const { world } = this;
    this.passage();
    if (world !== this.world) return;
    if (this.phase === "delve") this.halls(dt);
    for (const n of this.world.pois) {
      if (n.kind === "nest" && !this.nests.has(n.id) && this.alive().some((p) => Math.hypot(p.s.x - n.x, p.s.z - n.z) < 24)) this.wakeNest(n);
    }
  }

  private wakeNest(n: Poi) {
    this.nests.add(n.id);
    const guards = NEST_GUARDS[this.stage % NEST_GUARDS.length];
    // The treasure at the bottom of a dungeon has two strong guards.
    const deep = this.phase === "delve" && Math.hypot(n.x - this.world.arena.x, n.z - this.world.arena.z) < 20;
    guards.forEach((t, i) => {
      const a = (i / guards.length) * TAU;
      this.spawn(t, n.x + Math.cos(a) * 5, n.z + Math.sin(a) * 5, i === 0 || (deep && i === 1)).nest = n.id;
    });
  }

  /** Under the ground nobody gets a rest. */
  private get deep() {
    return this.phase === "delve" || this.phase === "abyss";
  }
  /** Is this place in the light of the underground camp, or within `more` metres of it? */
  sheltered(x: number, z: number, more = 0) {
    const fire = this.world.haven?.line;
    return !!fire && Math.hypot(x - fire.x, z - fire.z) < HAVEN_R + more;
  }

  /** Whoever walks into a hall is shut in with what waits there. */
  private halls(dt: number) {
    const people = this.alive();
    if (!this.rested && people.some(({ s }) => this.sheltered(s.x, s.z))) {
      // The fire gives back those who fell on the way.
      this.rested = true;
      this.raise();
    }
    const { lock } = this;
    if (lock) {
      lock.t += dt;
      for (const id of lock.ids) if (!this.enemies.has(id)) lock.ids.delete(id);
      if (lock.wait && lock.ids.size <= 3) this.ambush(lock.wait, 0);
      const inside = people.some(({ s }) => Math.hypot(s.x - lock.x, s.z - lock.z) < lock.r + 1);
      if (!(lock.ids.size + lock.wait) || lock.t > DELVE.shut || !inside) {
        this.lock = null;
        this.spawnT = 2;
      }
      return;
    }
    const at = this.world.halls.findIndex((h, i) => !this.cleared.has(i) && people.some(({ s }) => Math.hypot(s.x - h.x, s.z - h.z) < h.r * 0.6));
    if (at < 0) return;
    this.cleared.add(at);
    const { x, z, r } = this.world.halls[at];
    const all = DELVE.ambush + DELVE.ambushMore * (this.players.size - 1);
    this.lock = { x, z, r: r + 1, t: 0, all, wait: 0, ids: new Set() };
    this.ambush(Math.ceil(all * 0.6), Math.floor(all * 0.4));
  }

  /** `now` foes rise around the hall, the first one stronger; `later` come when most of them are dead. */
  private ambush(now: number, later: number) {
    const { lock } = this;
    if (!lock) return;
    lock.wait = later;
    const turn = this.rng() * TAU;
    for (let i = 0; i < now; i++) {
      for (let tries = 0; tries < 12; tries++) {
        const a = turn + ((i + tries * 0.37) / now) * TAU;
        const d = lock.r * range(this.rng, 0.5, 0.85);
        const x = lock.x + Math.cos(a) * d;
        const z = lock.z + Math.sin(a) * d;
        if (this.world.walk.far(x, z) === Infinity || (tries < 9 && this.alive().some(({ s }) => Math.hypot(s.x - x, s.z - z) < 5))) continue;
        lock.ids.add(this.spawn(this.pick(4), x, z, i === 0 && later > 0).id);
        break;
      }
    }
  }

  private director(dt: number) {
    if (this.lock || this.pause) return;
    if (this.phase === "depart" || (this.phase === "gate" && !this.island.quest)) return;
    const { deep } = this;
    const alive = this.alive().filter(({ s }) => !this.sheltered(s.x, s.z));
    if (!alive.length) return;
    const n = this.players.size;
    const close = this.breathe(alive, dt);
    // A trodden road belongs to people: the dark comes out there less.
    const lit = alive.every(({ s }) => this.world.onTrail(s.x, s.z)) ? 0.7 : 1;
    const mood = deep ? DELVE.mood * this.pressure : this.phase === "boss" ? 0.32 : this.active >= 0 ? 1.25 : (this.breath === "rest" ? 0.1 : this.breath === "peak" ? 0.9 : 0.6) * lit;
    this.credits += dt * (0.8 + this.threat * 0.62) * (0.65 + 0.45 * n) * mood;
    this.spawnT -= dt;
    if (this.spawnT > 0 || (this.breath === "rest" && this.active < 0 && this.phase !== "boss" && !deep)) return;
    if (deep && close < DELVE.crowd + (this.abyss?.crowd ?? 0) + DELVE.crowdMore * (n - 1)) this.credits = Math.max(this.credits, 4 * this.pressure);
    const cap = Math.min(ENEMY_CAP, 20 + n * 7 + this.stage * 4);
    const budget = this.credits;
    this.spawnT = deep ? range(this.rng, ...DELVE.gap) : this.active >= 0 ? range(this.rng, 1.8, 3.2) : range(this.rng, 4, 7);
    if (budget < 2 || this.enemies.size >= cap) return;

    const anchor = alive[Math.floor(this.rng() * alive.length)];
    const at = deep ? this.spawnPoint(anchor.s, null, DELVE.near, DELVE.far, this.flowTo(anchor.slot)) : this.spawnPoint(anchor.s, this.active >= 0 ? this.beaconPois()[this.active] : null);
    if (!at) return;
    const odds = rankOdds(this.threat, this.difficulty, (deep ? DELVE.elite : 0) + (this.abyss?.elite ?? 0));
    let spent = 0;
    let guard = 0;
    while (spent < budget && this.enemies.size < cap && guard++ < 10) {
      const type = this.pick(budget - spent + 0.5);
      if (ENEMIES[type].cost > budget - spent + 0.5) break;
      const { cost } = ENEMIES[type];
      const roll = this.rng();
      let rank: Rank = budget - spent <= cost * 1.4 ? 0 : roll < odds.rare && budget - spent > cost * 2 ? 2 : roll < odds.rare + odds.marked ? 1 : 0;
      // The one with a name comes once, and not in the first minutes of a run.
      if (!this.named && UNIQUES[type] && this.phase !== "boss" && this.age > 150 && this.rng() < UNIQUE_ODDS) {
        this.named = true;
        rank = 3;
      }
      const x = at.x + range(this.rng, -4, 4);
      const z = at.z + range(this.rng, -4, 4);
      if (this.world.height(x, z) < -3 || this.world.walk.far(x, z) === Infinity) continue;
      const e = this.spawn(type, x, z, rank);
      spent += cost * (RANKS[rank].cost + 0.6 * (this.abyss?.fuse(e) ?? 0));
    }
    this.credits = Math.max(0, this.credits - spent);
  }

  /** Returns how many foes are close to the crew. */
  private breathe(alive: readonly SimPlayer[], dt: number) {
    const close = [...this.enemies.values()].filter((e) => alive.some(({ s }) => Math.hypot(s.x - e.x, s.z - e.z) < 38)).length;
    this.stress = clamp01(this.stress + (close ? close * 0.0035 : -0.05) * dt);
    this.breathT += dt;
    const turn = (to: "build" | "peak" | "rest") => {
      this.breath = to;
      this.breathT = 0;
    };
    // The light of a beacon and the master of the island set a pace of their own; both leave the crew a rest after them.
    if (this.active >= 0 || this.phase === "boss") turn("peak");
    else if (this.breath === "build" && (this.stress > 0.75 || this.breathT > 75)) turn("peak");
    else if (this.breath === "peak" && this.breathT > 6) turn("rest");
    else if (this.breath === "rest" && (close > 3 ? this.breathT > 45 : this.breathT > 26)) {
      this.stress = 0;
      turn("build");
    }
    return close;
  }

  /** Those left far behind go back into the dark, or the island would fill up with them. */
  private forget() {
    const alive = this.alive();
    if (!alive.length || this.phase === "camp") return;
    for (const e of [...this.enemies.values()]) {
      if (e.def.boss || e.nest >= 0 || this.island.keeps(e) || this.abyss?.keeps(e)) continue;
      if (alive.every(({ s }) => Math.hypot(s.x - e.x, s.z - e.z) > (this.deep ? DELVE.left : LEFT))) this.enemies.delete(e.id);
      // While everybody sits by the fire, what waits outside goes away unseen.
      else if (alive.every(({ s }) => this.sheltered(s.x, s.z)) && !this.lock?.ids.has(e.id) && !this.watched(e)) this.enemies.delete(e.id);
    }
  }

  /** One of this island's own, by weight, no dearer than the price when there is a choice. */
  pick(price: number): EnemyId {
    const all = Object.entries(this.world.level.enemies) as [EnemyId, number][];
    const fits = all.filter(([t]) => ENEMIES[t].cost <= price && ENEMIES[t].minThreat <= this.threat);
    if (!fits.length) return all[0][0];
    let roll = this.rng() * fits.reduce((a, [, w]) => a + w, 0);
    return (fits.find(([, w]) => (roll -= w) < 0) ?? fits[0])[0];
  }

  /** Is anybody looking at it with nothing in between? */
  watched(e: Enemy): boolean {
    const c = this.center(e);
    return this.alive().some(({ s }) => {
      const eye = { x: s.x, y: s.y + 1.6, z: s.z };
      const dx = c.x - eye.x;
      const dy = c.y - eye.y;
      const dz = c.z - eye.z;
      const d = Math.hypot(dx, dy, dz) || 1;
      if (d > 48) return false;
      const flat = Math.cos(s.pitch);
      const dot = (dx * Math.sin(s.yaw) * flat + dy * Math.sin(s.pitch) + dz * Math.cos(s.yaw) * flat) / d;
      return dot > 0.8 && this.world.clear(eye, c);
    });
  }

  /** Distances on foot to a player; null while nobody could walk there, on a floating rock or a cliff. */
  private flowTo(slot: number): Flow | null {
    const s = this.players.get(slot)?.s;
    return s ? this.flowOf(slot, s) : null;
  }
  /** The same to the robot of the abyss. */
  flowBot(): Flow | null {
    return this.abyss ? this.flowOf(-1, this.abyss.at) : null;
  }
  private flowOf(slot: number, s: { x: number; z: number }): Flow {
    const at = Flow.at(this.world.grid, s.x, s.z);
    let f = this.flows.get(slot);
    if (!f || (f.at !== at && this.time - f.t > 0.4)) {
      f = { at, t: this.time, flow: new Flow(this.world.footing, s.x, s.z, CHASE) };
      this.flows.set(slot, f);
    }
    return f.flow;
  }

  /** `way` holds the distances on foot to the one they come for: behind a wall of rock twenty metres may be a hundred. */
  private spawnPoint(p: V3 & { yaw: number }, center: V3 | null, near = center ? 19 : 26, far = center ? 32 : 46, way: Flow | null = null) {
    const c = center ?? p;
    const { walk } = this.world;
    let best: { x: number; z: number } | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < 14; i++) {
      const a = this.rng() * TAU;
      const d = range(this.rng, near, far);
      const x = c.x + Math.cos(a) * d;
      const z = c.z + Math.sin(a) * d;
      const h = this.world.height(x, z);
      if (h < -2 || walk.far(x, z) === Infinity || this.sheltered(x, z, 5)) continue;
      // Prefer ground on the player's level so a wave arrives together.
      let score = -Math.abs(h - p.y) + this.rng() * 5;
      if (way) {
        // Ahead of the crew rather than behind, and around a corner rather than in plain sight.
        score -= Math.max(0, Math.min(way.far(x, z), 200) - far * 1.4) * 0.5;
        score += (Math.sin(p.yaw) * Math.cos(a) + Math.cos(p.yaw) * Math.sin(a)) * 5;
        if (!this.world.clear({ x: p.x, y: p.y + 1.6, z: p.z }, { x, y: h + 1.4, z })) score += 4;
      }
      if (score > bestScore) {
        bestScore = score;
        best = { x, z };
      }
    }
    return best;
  }

  private wellsTick(dt: number) {
    for (const w of this.wells) {
      w.t -= dt;
      w.tick -= dt;
      const hit = w.tick <= 0;
      if (hit) w.tick = 0.5;
      for (const e of [...this.enemies.values()]) {
        const c = this.center(e);
        const dx = w.x - c.x;
        const dz = w.z - c.z;
        const d = Math.hypot(dx, dz);
        if (d > w.r + e.def.r || Math.abs(c.y - w.y) > w.r) continue;
        if (!e.def.boss) {
          const k = (e.type === "anchor" || e.type === "heart" ? 0 : e.type === "brute" ? 9 : 26) * dt;
          e.kx += (dx / (d || 1)) * k * Math.min(1, d / 2) - e.kx * 3 * dt;
          e.kz += (dz / (d || 1)) * k * Math.min(1, d / 2) - e.kz * 3 * dt;
        }
        if (hit) this.damage(e, w.dps * 0.5, w.by, false, "void", w.rx, false);
      }
    }
    this.wells = this.wells.filter((w) => w.t > 0);
  }

  // ---------------------------------------------------------------- enemies

  targetOf(e: Enemy): PlayerState | null {
    const cur = this.players.get(e.target);
    const ok = cur && cur.seen && !(cur.s.flags & (PF.down | PF.dead));
    if (ok && e.retarget > 0) return cur.s;
    e.retarget = 1.2;
    let best: SimPlayer | null = null;
    let bd = Infinity;
    for (const p of this.alive()) {
      const d = Math.hypot(p.s.x - e.x, p.s.z - e.z) * (p.slot === e.target ? 0.8 : 1);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    e.target = best?.slot ?? -1;
    return best?.s ?? null;
  }

  set(e: Enemy, s: EnemyState, t = 0) {
    e.state = s;
    e.t = t;
  }

  private enemyTick(e: Enemy, dt: number) {
    const px = e.x;
    const pz = e.z;
    this.act(e, dt);
    // Whatever moved it, its own will or a push while it was frozen.
    if ((this.world.roof || this.world.edge) && !e.dead) this.confine(e, px, pz);
  }

  private act(e: Enemy, dt: number) {
    e.retarget -= dt;
    e.reactCd -= dt;
    e.room = Math.min(BOSS_ROOM, e.room + dt / BOSS_TIME);
    e.chill -= dt;
    e.shock -= dt;
    e.voided -= dt;
    e.thread -= dt;
    if (e.burn > 0) {
      e.burn -= dt;
      e.burnTick -= dt;
      if (e.burnTick <= 0) {
        e.burnTick = 0.5;
        this.damage(e, e.burnDps * 0.5, e.burnBy, false, "none", 1, false);
        if (e.dead) return;
      }
    }
    if (e.type === "anchor" || e.type === "heart" || e.type === "dummy") {
      if (e.type === "dummy" && e.frozen <= 0 && e.goal.y > 0) {
        // One of them rides its rail across the lane.
        e.phase += dt * (e.chill > 0 ? 0.55 : 1);
        const k = Math.sin(e.phase * 0.7) * e.goal.y;
        e.x = e.goal.x + Math.cos(e.yaw) * k;
        e.z = e.goal.z - Math.sin(e.yaw) * k;
        e.y = this.world.height(e.x, e.z);
      }
      e.frozen -= dt;
      e.t -= dt;
      if (e.state === ES.spawn && e.t <= 0) this.set(e, ES.move);
      if (e.type === "heart" && e.state === ES.move && e.frozen <= 0) {
        e.cd -= dt;
        heartBeat(this, e);
      }
      return;
    }
    e.kx *= Math.exp(-5 * dt);
    e.kz *= Math.exp(-5 * dt);
    if (e.frozen > 0) {
      e.frozen -= dt;
      if (!e.def.flying) this.settle(e, dt);
      return;
    }
    e.t -= dt;
    e.cd -= dt;
    if (e.state === ES.spawn) {
      if (e.t <= 0) this.set(e, ES.move);
      return;
    }
    const target = this.targetOf(e);
    if (!target) {
      e.state = ES.idle;
      if (!e.def.flying) this.settle(e, dt);
      return;
    }
    if (has(e.affixes, "blaze") && !e.def.flying && (e.trail -= dt) <= 0) {
      e.trail = 1.3;
      this.emit({ k: "zone", kind: "fire", p: { x: e.x, y: this.world.height(e.x, e.z), z: e.z }, r: 1.9, dur: 3.2, dmg: Math.round(this.dmgOut(e) * 0.18) });
    }
    if (!e.def.flying && (e.wayT -= dt) <= 0) {
      e.wayT = 0.25;
      // A bend is kept until reached, or for a while: switching at once to the straight way could lead back behind the corner.
      const { way } = e;
      if (!way || way.who !== e.target || way.until < this.time || Math.hypot(way.x - e.x, way.z - e.z) < 1) {
        const p = this.world.open(e.x, e.z, target.x, target.z) ? null : this.flowTo(e.target)?.next(this.world, e.x, e.z);
        e.way = p ? { ...p, to: target, who: e.target, until: this.time + 1.5 } : null;
      }
    }
    if (e.way) e.way.to = target;
    const mate = this.abyss?.bonds.mate(e);
    if (mate) {
      this.abyss?.bonds.walk(e, mate, dt);
      return;
    }
    this.gifted(e, target, dt);
    if (e.grafts) partsTick(this, e, target, dt);
    const slow = (this.time < e.urged ? LEAD.pace : 1) * (e.chill > 0 ? (e.def.boss ? 0.85 : 0.55) : 1) * this.wade(e);
    switch (e.type) {
      case "shade": aiShade(this, e, target, dt, slow); break;
      case "wick": aiWick(this, e, target, dt, slow); break;
      case "moth": aiMoth(this, e, target, dt, slow); break;
      case "mourner": aiMourner(this, e, target, dt, slow); break;
      case "brute": aiBrute(this, e, target, dt, slow); break;
      case "crab": aiCrab(this, e, target, dt, slow); break;
      case "jelly": aiJelly(this, e, target, dt, slow); break;
      case "cog": aiCog(this, e, target, dt, slow); break;
      case "gunner": aiGunner(this, e, target, dt, slow); break;
      case "doll": aiDoll(this, e, target, dt, slow); break;
      case "weaver": aiWeaver(this, e, target, dt, slow); break;
      case "duelist": aiDuelist(this, e, target, dt, slow); break;
      case "mothqueen": aiQueen(this, e, target, dt, slow); break;
      case "ringer": aiRinger(this, e, target, dt, slow); break;
      case "eclipse": aiEclipse(this, e, target, dt, slow); break;
      case "sooter": aiSooter(this, e, target, dt, slow); break;
      case "blind": aiBlind(this, e, target, dt, slow); break;
      case "palm": aiPalm(this, e, target, dt, slow); break;
      case "nanny": aiNanny(this, e, target, dt, slow); break;
      case "cap": aiCap(this, e, target, dt, slow); break;
      case "choir": aiChoir(this, e, target, dt, slow); break;
      case "cradle": aiCradle(this, e, target, dt, slow); break;
      case "stalker": aiStalker(this, e, target, dt, slow); break;
      case "amalgam": aiAmalgam(this, e, target, dt, slow); break;
      default: assertNever(e.type);
    }
    this.island.hold(e);
  }

  /** What the affixes do by themselves. */
  private gifted(e: Enemy, target: PlayerState, dt: number) {
    if (!e.affixes) return;
    if (has(e.affixes, "mend") && this.time - e.hurtAt > MEND.after) e.hp = Math.min(e.maxHp, e.hp + e.maxHp * MEND.rate * dt);
    if (has(e.affixes, "leader")) for (const o of this.enemies.values()) if (o !== e && !o.def.boss && Math.hypot(o.x - e.x, o.z - e.z) < LEAD.r) o.urged = this.time + 0.3;
    if (!has(e.affixes, "storm") || (e.boltT -= dt) > 0) return;
    e.boltT = BOLT.every;
    if (Math.hypot(target.x - e.x, target.z - e.z) > BOLT.reach) return;
    this.emit({ k: "tele", p: { x: target.x, y: this.world.height(target.x, target.z), z: target.z }, r: BOLT.r, delay: BOLT.delay, dmg: Math.round(this.dmgOut(e) * BOLT.dmg), color: 0xb79bff, big: false });
  }

  /** Under a vault nobody walks into the rock or flies through the ceiling. */
  private confine(e: Enemy, px: number, pz: number) {
    const w = this.world;
    // A boss stays where it fits whole. The rest may bow their heads in the lowest tunnels rather than get stuck.
    const tall = (e.def.flying ? e.def.r * 2 + 0.3 : e.def.h * e.scale) + 0.4;
    const need = e.def.boss ? tall : Math.min(4, tall);
    const fire = w.haven?.line;
    const { lock } = this;
    // The light of the camp keeps them out, a shut hall keeps its own in.
    const bound = fire && this.sheltered(e.x, e.z) ? { x: fire.x, z: fire.z, r: HAVEN_R } : lock?.ids.has(e.id) && Math.hypot(e.x - lock.x, e.z - lock.z) > lock.r ? lock : null;
    if (bound) {
      const d = Math.hypot(e.x - bound.x, e.z - bound.z) || 1;
      e.x = bound.x + ((e.x - bound.x) / d) * bound.r;
      e.z = bound.z + ((e.z - bound.z) / d) * bound.r;
    }
    const now = w.room(e.x, e.z);
    if (now < need && now < w.room(px, pz)) {
      // Along the wall if one of the two axes is free.
      if (w.room(e.x, pz) >= need) e.z = pz;
      else if (w.room(px, e.z) >= need) e.x = px;
      else {
        e.x = px;
        e.z = pz;
      }
    }
    const floor = w.height(e.x, e.z);
    const top = w.vault(e.x, e.z) - (e.def.flying ? e.def.r + 0.3 : e.def.h * e.scale);
    if (e.y > top) {
      e.y = Math.max(floor + (e.def.flying ? e.def.r : 0), top);
      e.vy = Math.min(e.vy, 0);
    }
  }

  /** The sea is home for some and a burden for the rest. */
  private wade(e: Enemy) {
    if (this.world.rule !== "tide" || e.def.boss) return 1;
    const level = this.island.tide;
    if (e.type === "jelly") return this.island.power.on === 2 ? 1.25 : 1;
    if (e.def.flying || e.y > level - 0.4) return 1;
    return e.type === "crab" ? 1.3 : 0.72;
  }

  /** Moves on the ground, sliding around obstacles and climbing any slope. */
  walk(e: Enemy, dx: number, dz: number, speed: number, dt: number) {
    // Whoever comes closer goes around walls and gaps; circling and backing off stay as they are.
    if (e.way && dx * (e.way.to.x - e.x) + dz * (e.way.to.z - e.z) > 0) {
      dx = e.way.x - e.x;
      dz = e.way.z - e.z;
    }
    const prey = this.players.get(e.target)?.s;
    if (this.time > e.mark.t) {
      if (this.time - e.mark.t < 0.2 && prey && Math.hypot(prey.x - e.x, prey.z - e.z) > 6 && Math.hypot(e.x - e.mark.x, e.z - e.mark.z) < 0.8) {
        e.slip = this.time + 0.8;
        e.phase += Math.PI;
      }
      e.mark = { x: e.x, z: e.z, t: this.time + 1 };
    }
    if (e.slip > this.time) {
      const s = Math.sin(e.phase) > 0 ? 1 : -1;
      [dx, dz] = [-dx * 0.5 - dz * s, -dz * 0.5 + dx * s];
    }
    const l = Math.hypot(dx, dz) || 1;
    e.vx += ((dx / l) * speed - e.vx) * Math.min(1, 7 * dt);
    e.vz += ((dz / l) * speed - e.vz) * Math.min(1, 7 * dt);
    this.settle(e, dt);
    e.yaw = dampAngle(e.yaw, Math.atan2(dx, dz), 9, dt);
  }

  settle(e: Enemy, dt: number) {
    const still = e.frozen > 0 || (e.state !== ES.move && e.state !== ES.leap && e.state !== ES.roll);
    if (still) {
      e.vx *= Math.exp(-9 * dt);
      e.vz *= Math.exp(-9 * dt);
    }
    const px = e.x;
    const pz = e.z;
    e.x += (e.vx + e.kx) * dt;
    e.z += (e.vz + e.kz) * dt;
    if (this.world.height(e.x, e.z) < -6) {
      e.x = px;
      e.z = pz;
      e.vx *= -0.3;
      e.vz *= -0.3;
    }
    if (this.world.resolve(e, e.def.r * 0.8, e.def.h, 0.7)) {
      // Sidestep along the obstacle so nobody stays stuck behind a tree.
      const s = Math.sin(e.phase + this.time * 0.4) > 0 ? 1 : -1;
      const ox = -e.vz * s * 0.9 * dt;
      e.z += e.vx * s * 0.9 * dt;
      e.x += ox;
    }
    const g = this.world.height(e.x, e.z);
    if (e.y > g + 0.05) {
      e.vy -= 26 * dt;
      e.y = Math.max(g, e.y + e.vy * dt);
    } else {
      e.y = Math.min(g, e.y + 16 * dt);
      e.vy = 0;
    }
  }

  /** Ballistic arc toward a point. A target that got far away in the meantime is not reached. */
  leapTo(e: Enemy, p: V3, time: number) {
    const dx = p.x - e.x;
    const dz = p.z - e.z;
    const k = Math.min(1 / time, LEAP_SPEED / (Math.hypot(dx, dz) || 1));
    e.vx = dx * k;
    e.vz = dz * k;
    e.vy = (p.y - e.y) / time + 13 * time;
    e.yaw = Math.atan2(e.vx, e.vz);
    this.set(e, ES.leap, time);
  }

  flyLeap(e: Enemy, dt: number) {
    e.vy -= 26 * dt;
    const { x, z } = e;
    e.x += (e.vx + e.kx) * dt;
    e.z += (e.vz + e.kz) * dt;
    e.y += e.vy * dt;
    // A master who jumps after somebody at the brink stops above it: his fight must not end in the void.
    if (e.def.boss && this.world.height(e.x, e.z) < -3) {
      e.x = x;
      e.z = z;
    }
    this.world.resolve(e, e.def.r * 0.7, e.def.h, 0.7);
    const g = this.world.height(e.x, e.z);
    if (e.y <= g && e.vy < 0) {
      e.y = g;
      e.vy = 0;
      if (g < -8) this.kill(e, -1, false);
      return true;
    }
    return false;
  }

  lead(t: PlayerState, time: number): V3 {
    return { x: t.x + t.vx * time * 0.8, y: t.y, z: t.z + t.vz * time * 0.8 };
  }

  hover(e: Enemy, gx: number, gy: number, gz: number, speed: number, accel: number, dt: number) {
    const dx = gx - e.x;
    const dy = gy - e.y;
    const dz = gz - e.z;
    const l = Math.hypot(dx, dy, dz) || 1;
    const s = Math.min(speed, l * 2.2);
    const k = Math.min(1, accel * dt);
    e.vx += ((dx / l) * s - e.vx) * k;
    e.vy += ((dy / l) * s - e.vy) * k;
    e.vz += ((dz / l) * s - e.vz) * k;
    e.x += (e.vx + e.kx) * dt;
    e.y += e.vy * dt;
    e.z += (e.vz + e.kz) * dt;
    this.world.resolve(e, e.def.r * 0.7, e.def.h, 0);
    e.y = Math.max(e.y, this.world.height(e.x, e.z) + e.def.r + 0.4);
  }

  shoot(e: Enemy, kind: ProjKind, dirs: V3[], speed: number, home: number, from?: V3) {
    const c = from ?? this.center(e);
    this.emit({
      k: "proj", kind, dmg: this.dmgOut(e), home,
      list: dirs.map((d) => [c.x, c.y, c.z, d.x * speed, d.y * speed, d.z * speed]),
    });
  }

  aim(from: V3, t: PlayerState, speed: number, lead: number): V3 {
    const time = (Math.hypot(t.x - from.x, t.z - from.z) / speed) * lead;
    const x = t.x + t.vx * time - from.x;
    const y = t.y + 1 - from.y;
    const z = t.z + t.vz * time - from.z;
    const l = Math.hypot(x, y, z) || 1;
    return { x: x / l, y: y / l, z: z / l };
  }

  private separate() {
    const list = [...this.enemies.values()].filter((e) => !e.def.boss && e.state !== ES.leap && e.state !== ES.roll);
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const min = (a.def.r + b.def.r) * 1.15;
        if (Math.abs(dx) > min || Math.abs(dz) > min || Math.abs(a.y - b.y) > 2) continue;
        const d = Math.hypot(dx, dz) || 0.01;
        if (d >= min) continue;
        const k = ((min - d) / d) * 0.25;
        const wa = b.def.r / (a.def.r + b.def.r);
        a.x -= dx * k * wa;
        a.z -= dz * k * wa;
        b.x += dx * k * (1 - wa);
        b.z += dz * k * (1 - wa);
      }
    }
  }
}
