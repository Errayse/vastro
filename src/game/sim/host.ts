import { assertNever, clamp, clamp01, dampAngle, makeRng, range, TAU, type Rng, type V3 } from "../core/util";
import { ENEMIES, STAGE_BOSS, type EnemyDef, type EnemyId } from "../data/enemies";
import { DIFFICULTIES } from "../data/meta";
import { REACTIONS, SPELLS, type ReactionId } from "../data/spells";
import { ELEMENTS, type Element, type WeaponId } from "../data/weapons";
import { ABYSS_Y, ARENA_R, World, type Poi } from "../world/world";
import {
  encodeSnapshot, ES, PF, SF, type ClientMsg, type EnemyState, type HostMsg, type HudState, type LobbyPlayer, type Phase,
  type PlayerState, type RunResult,
} from "./protocol";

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
  elite: boolean;
  scale: number;
  burn: number;
  burnDps: number;
  burnBy: number;
  burnTick: number;
  chill: number;
  frozen: number;
  shock: number;
  voided: number;
  reactCd: number;
  phase: number;
  /** Boss script position and scratch values. */
  move: number;
  sub: number;
  a: number;
  goal: V3;
  nest: boolean;
  dead: boolean;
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

export const xpNeed = (level: number) => Math.round(55 * 1.19 ** (level - 1) + 25 * level);

const STEP = 1 / 30;
const ENEMY_CAP = 58;

export class HostSim {
  world!: World;
  readonly players = new Map<number, SimPlayer>();
  readonly enemies = new Map<number, Enemy>();
  phase: Phase = "beacons";
  stage = 0;
  time = 0;
  level = 1;
  xp = 0;
  beacons = [0, 0, 0];
  active = -1;
  ended = false;
  private seed = 1;
  private rng: Rng = Math.random;
  private nextId = 1;
  private credits = 0;
  private spawnT = 4;
  private wells: Well[] = [];
  private drops = new Map<number, V3>();
  private used = new Set<number>();
  private ready = new Set<number>();
  private lit = 0;
  private litTotal = 0;
  private bosses = 0;
  private boss: Enemy | null = null;
  private acc = 0;
  private hudT = 0;
  private wipeT = 0;
  private endT = -1;
  private dnQueue = new Map<number, [number, number, number, number][]>();
  private nestId = -1;
  private nestAwake = false;

  constructor(private readonly emit: (m: HostMsg, to?: number) => void, readonly difficulty: number) {}

  addPlayer(p: LobbyPlayer) {
    this.players.set(p.slot, {
      ...p,
      s: { x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: p.weapons[0], flags: 0 },
      seen: false, xpMul: 1, kills: 0,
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
    this.emit({ k: "leave", slot });
  }

  start(seed: number) {
    this.seed = seed;
    this.rng = makeRng(seed ^ 0x5bd1e995);
    this.loadStage(0);
  }

  private stageMsg(): HostMsg {
    return { k: "stage", seed: this.seed, stage: this.stage, difficulty: this.difficulty, level: this.level };
  }

  loadStage(stage: number) {
    this.stage = stage;
    this.world = new World(this.seed, stage);
    this.enemies.clear();
    this.wells = [];
    this.drops.clear();
    this.used.clear();
    this.ready.clear();
    this.beacons = [0, 0, 0];
    this.active = -1;
    this.lit = 0;
    this.boss = null;
    this.phase = "beacons";
    this.credits = 0;
    this.spawnT = 6;
    this.nestAwake = false;
    this.nestId = this.world.pois.find((p) => p.kind === "nest")?.id ?? -1;
    for (const p of this.players.values()) p.seen = false;
    this.emit(this.stageMsg());
    this.emit({ k: "phase", phase: "beacons" });
  }

  get diff() {
    return DIFFICULTIES[this.difficulty] ?? DIFFICULTIES[0];
  }
  get threat() {
    return 1 + this.stage * 1.15 + (this.time / 60) * 0.13 + this.lit * 0.16;
  }
  private alive() {
    return [...this.players.values()].filter((p) => p.seen && !(p.s.flags & (PF.down | PF.dead)));
  }

  setState(slot: number, s: PlayerState) {
    const p = this.players.get(slot);
    if (!p) return;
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
        if (this.phase === "depart") this.ready.add(slot);
        break;
      case "xp":
        p.xpMul = m.mul;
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
      case "chest":
      case "altar":
        this.used.add(id);
        this.emit({ k: "used", id, by: p.slot });
        break;
      case "well":
        this.used.add(id);
        this.emit({ k: "used", id, by: p.slot });
        break;
      case "nest":
        if (!this.nestAwake || [...this.enemies.values()].some((e) => e.nest)) return;
        this.used.add(id);
        this.emit({ k: "used", id, by: p.slot });
        break;
      case "gate":
        if (this.phase !== "gate") return;
        this.startBoss();
        break;
      case "tram":
        if (this.phase === "depart") this.ready.add(p.slot);
        break;
      default:
        assertNever(poi.kind);
    }
  }

  private startBoss() {
    const type = STAGE_BOSS[this.stage % STAGE_BOSS.length];
    this.phase = "boss";
    for (const e of [...this.enemies.values()]) if (!e.elite) this.kill(e, -1, false);
    const n = this.players.size;
    const a = this.world.arena;
    const b = this.spawn(type, a.x, a.z, false);
    b.maxHp = b.hp = b.def.hp * this.diff.hp * (1 + 0.55 * (n - 1)) * (1 + (this.time / 60) * 0.018);
    b.state = ES.spawn;
    b.t = 3.2;
    b.y = a.y + (b.def.flying ? 11 : 0);
    this.boss = b;
    this.emit({ k: "phase", phase: "boss", boss: type });
  }

  spawn(type: EnemyId, x: number, z: number, elite: boolean): Enemy {
    const def = ENEMIES[type];
    const n = this.players.size;
    const hpMul = this.diff.hp * (1 + this.stage * 0.62 + (this.time / 60) * 0.05) * (1 + 0.3 * (n - 1)) * (elite ? 3 : 1);
    const ground = this.world.height(x, z);
    const e: Enemy = {
      id: this.nextId++ & 0xffff, type, def, x, z, y: ground + (def.flying ? 5 : 0), vx: 0, vy: 0, vz: 0, kx: 0, kz: 0, yaw: this.rng() * TAU,
      hp: def.hp * hpMul, maxHp: def.hp * hpMul, state: ES.spawn, t: 0.75, cd: range(this.rng, 0.4, 1.8), target: -1, retarget: 0,
      elite, scale: elite ? 1.3 : 1, burn: 0, burnDps: 0, burnBy: -1, burnTick: 0, chill: 0, frozen: 0, shock: 0, voided: 0, reactCd: 0,
      phase: this.rng() * TAU, move: 0, sub: 0, a: this.rng() * TAU, goal: { x, y: ground, z }, nest: false, dead: false,
    };
    this.enemies.set(e.id, e);
    return e;
  }

  private dmgOut(e: Enemy) {
    return Math.round(e.def.dmg * this.diff.dmg * (1 + this.stage * 0.24 + (this.time / 60) * 0.013) * (e.elite ? 1.35 : 1));
  }

  // ---------------------------------------------------------------- damage

  damage(e: Enemy, dmg: number, by: number, crit: boolean, el: Element, rx: number, silent: boolean) {
    if (e.dead || (e.state === ES.spawn && e.def.boss)) return;
    if (e.shock > 0) dmg *= 1.15;
    if (e.frozen > 0) dmg *= 1.2;
    e.hp -= dmg;
    if (!silent) this.queueDn(by, e.id, dmg, crit, el);
    if (el !== "none") this.applyElement(e, el, by, dmg, rx);
    if (e.hp <= 0) this.kill(e, by, crit);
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
    switch (el) {
      case "fire":
        e.burn = 4;
        e.burnDps = Math.max(e.burnDps * 0.7, Math.min(dmg * 0.22 + 8, 160));
        e.burnBy = by;
        break;
      case "frost":
        if (e.chill > 0 && !boss) e.frozen = Math.max(e.frozen, 1.5);
        e.chill = boss ? 1.5 : 4;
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

  private push(e: Enemy, dx: number, dz: number, k: number) {
    if (e.def.boss) return;
    const l = Math.hypot(dx, dz) || 1;
    const m = e.type === "brute" ? 0.3 : 1;
    e.kx += (dx / l) * k * m;
    e.kz += (dz / l) * k * m;
  }

  private kill(e: Enemy, by: number, crit: boolean) {
    if (e.dead) return;
    e.dead = true;
    this.enemies.delete(e.id);
    const c = this.center(e);
    const p = this.players.get(by);
    if (p) p.kills++;
    const sp = Math.round(e.def.sparks * (e.elite ? 4 : 1) * (0.8 + this.rng() * 0.6));
    this.emit({ k: "die", id: e.id, by, t: e.type, p: c, elite: e.elite, crit, sp });
    if (by >= 0) this.addXp(e.def.xp * (e.elite ? 3.5 : 1) * (p?.xpMul ?? 1));
    if (this.active >= 0) this.charge(0.006 + e.def.cost * 0.002);
    if (e.type === "wick" && by >= 0) this.explode(c, 4.6, 70 * (1 + this.stage * 0.5), "fire", 9, by, 1);
    if (e.type === "wick") this.emit({ k: "boom", p: c, r: 4.6, el: "void", by: -1 });
    if (e.def.boss) this.bossDown(c);
    else if (by >= 0 && (e.elite || this.rng() < 0.055 + e.def.cost * 0.008)) {
      const n = e.elite ? 2 : 1;
      for (let i = 0; i < n; i++) this.dropAt(c.x + range(this.rng, -1.5, 1.5), c.z + range(this.rng, -1.5, 1.5));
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

  private addXp(v: number) {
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
    this.emit({ k: "respawn" });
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
      k: "hud", phase: this.phase, time: this.time, threat: this.threat, level: this.level, xp: this.xp / xpNeed(this.level),
      beacons: this.beacons.map((b) => Math.round(b * 1000) / 1000), active: this.active,
      boss: this.boss ? { type: this.boss.type, hp: Math.max(0, this.boss.hp / this.boss.maxHp) } : null,
      used: [...this.used], ready: [...this.ready], kills: Array.from(kills, (k) => k ?? 0),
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
          | (e.elite ? SF.elite : 0) | (e.voided > 0 ? SF.void : 0),
      })),
    });
  }

  private tick(dt: number) {
    this.time += dt;
    this.objectives(dt);
    this.director(dt);
    this.wellsTick(dt);
    for (const e of [...this.enemies.values()]) if (!e.dead) this.enemyTick(e, dt);
    this.separate();
    this.checkWipe(dt);
    if (this.endT > 0) {
      this.endT -= dt;
      if (this.endT <= 0) this.finish(true);
    }
  }

  private checkWipe(dt: number) {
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
      win, time: this.time, stage: this.stage, kills: Array.from(kills, (k) => k ?? 0), beacons: this.litTotal, bosses: this.bosses,
      difficulty: this.difficulty,
    };
    this.emit({ k: "end", result });
  }

  private beaconPois() {
    return this.world.pois.filter((p) => p.kind === "beacon");
  }

  private charge(v: number) {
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
    this.emit({ k: "respawn" });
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
    if (this.phase === "depart" && this.endT < 0) {
      const people = [...this.players.values()].filter((p) => p.seen);
      if (people.length && people.every((p) => this.ready.has(p.slot))) this.loadStage(this.stage + 1);
    }
    if (!this.nestAwake && this.nestId >= 0) {
      const n = this.world.pois[this.nestId];
      if (this.alive().some((p) => Math.hypot(p.s.x - n.x, p.s.z - n.z) < 24)) this.wakeNest(n);
    }
  }

  private wakeNest(n: Poi) {
    this.nestAwake = true;
    const guards: [EnemyId, boolean][] = this.stage === 0
      ? [["mourner", true], ["shade", false], ["shade", false], ["shade", false], ["shade", false]]
      : [["brute", true], ["mourner", false], ["mourner", false], ["shade", false], ["shade", false], ["shade", false]];
    guards.forEach(([t, elite], i) => {
      const a = (i / guards.length) * TAU;
      this.spawn(t, n.x + Math.cos(a) * 5, n.z + Math.sin(a) * 5, elite).nest = true;
    });
  }

  private director(dt: number) {
    if (this.phase === "depart" || this.phase === "gate") return;
    const alive = this.alive();
    if (!alive.length) return;
    const n = this.players.size;
    const swell = 0.75 + 0.45 * Math.sin(this.time * 0.13);
    const mood = this.phase === "boss" ? 0.32 : this.active >= 0 ? 1.25 : 0.42 * swell;
    this.credits += dt * (0.8 + this.threat * 0.62) * (0.65 + 0.45 * n) * mood;
    this.spawnT -= dt;
    if (this.spawnT > 0) return;
    const cap = Math.min(ENEMY_CAP, 20 + n * 7 + this.stage * 4);
    const budget = this.credits;
    this.spawnT = this.active >= 0 ? range(this.rng, 1.8, 3.2) : range(this.rng, 4, 7);
    if (budget < 2 || this.enemies.size >= cap) return;

    const anchor = alive[Math.floor(this.rng() * alive.length)];
    const at = this.spawnPoint(anchor.s, this.active >= 0 ? this.beaconPois()[this.active] : null);
    if (!at) return;
    const eliteChance = clamp((this.threat - 1.7) * 0.035 + this.difficulty * 0.02, 0, 0.22);
    let spent = 0;
    let guard = 0;
    while (spent < budget && this.enemies.size < cap && guard++ < 10) {
      const options = (["shade", "wick", "moth", "mourner", "brute"] as const).filter(
        (t) => ENEMIES[t].cost <= budget - spent + 0.5 && ENEMIES[t].minThreat <= this.threat,
      );
      if (!options.length) break;
      const weights = options.map((t) => ({ shade: 5, wick: 1.5, moth: 2, mourner: 1.7, brute: 1.6 })[t]);
      let roll = this.rng() * weights.reduce((a, b) => a + b, 0);
      const type = options[Math.max(0, weights.findIndex((w) => (roll -= w) < 0))];
      const elite = this.rng() < eliteChance && budget - spent > ENEMIES[type].cost * 2;
      const x = at.x + range(this.rng, -4, 4);
      const z = at.z + range(this.rng, -4, 4);
      if (this.world.height(x, z) < -3) continue;
      this.spawn(type, x, z, elite);
      spent += ENEMIES[type].cost * (elite ? 2.5 : 1);
    }
    this.credits = Math.max(0, this.credits - spent);
  }

  private spawnPoint(p: V3 & { yaw: number }, center: V3 | null) {
    const c = center ?? p;
    let best: { x: number; z: number } | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < 14; i++) {
      const a = this.rng() * TAU;
      const d = range(this.rng, center ? 19 : 26, center ? 32 : 46);
      const x = c.x + Math.cos(a) * d;
      const z = c.z + Math.sin(a) * d;
      const h = this.world.height(x, z);
      if (h < -2) continue;
      // Prefer ground on the player's level so a wave arrives together.
      const score = -Math.abs(h - p.y) + this.rng() * 5;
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
          const k = (e.type === "brute" ? 9 : 26) * dt;
          e.kx += (dx / (d || 1)) * k * Math.min(1, d / 2) - e.kx * 3 * dt;
          e.kz += (dz / (d || 1)) * k * Math.min(1, d / 2) - e.kz * 3 * dt;
        }
        if (hit) this.damage(e, w.dps * 0.5, w.by, false, "void", w.rx, false);
      }
    }
    this.wells = this.wells.filter((w) => w.t > 0);
  }

  // ---------------------------------------------------------------- enemies

  private targetOf(e: Enemy): PlayerState | null {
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

  private set(e: Enemy, s: EnemyState, t = 0) {
    e.state = s;
    e.t = t;
  }

  private enemyTick(e: Enemy, dt: number) {
    e.retarget -= dt;
    e.reactCd -= dt;
    e.chill -= dt;
    e.shock -= dt;
    e.voided -= dt;
    if (e.burn > 0) {
      e.burn -= dt;
      e.burnTick -= dt;
      if (e.burnTick <= 0) {
        e.burnTick = 0.5;
        this.damage(e, e.burnDps * 0.5, e.burnBy, false, "none", 1, false);
        if (e.dead) return;
      }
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
    const slow = e.chill > 0 ? (e.def.boss ? 0.85 : 0.55) : 1;
    switch (e.type) {
      case "shade": this.aiShade(e, target, dt, slow); break;
      case "wick": this.aiWick(e, target, dt, slow); break;
      case "moth": this.aiMoth(e, target, dt, slow); break;
      case "mourner": this.aiMourner(e, target, dt, slow); break;
      case "brute": this.aiBrute(e, target, dt, slow); break;
      case "mothqueen": this.aiQueen(e, target, dt, slow); break;
      case "ringer": this.aiRinger(e, target, dt, slow); break;
      case "eclipse": this.aiEclipse(e, target, dt, slow); break;
      default: assertNever(e.type);
    }
  }

  /** Moves on the ground, sliding around obstacles and climbing any slope. */
  private walk(e: Enemy, dx: number, dz: number, speed: number, dt: number) {
    const l = Math.hypot(dx, dz) || 1;
    e.vx += ((dx / l) * speed - e.vx) * Math.min(1, 7 * dt);
    e.vz += ((dz / l) * speed - e.vz) * Math.min(1, 7 * dt);
    this.settle(e, dt);
    e.yaw = dampAngle(e.yaw, Math.atan2(dx, dz), 9, dt);
  }

  private settle(e: Enemy, dt: number) {
    const still = e.frozen > 0 || (e.state !== ES.move && e.state !== ES.leap);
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

  /** Ballistic arc toward a point. */
  private leapTo(e: Enemy, p: V3, time: number) {
    e.vx = (p.x - e.x) / time;
    e.vz = (p.z - e.z) / time;
    e.vy = (p.y - e.y) / time + 13 * time;
    e.yaw = Math.atan2(e.vx, e.vz);
    this.set(e, ES.leap, time);
  }

  private flyLeap(e: Enemy, dt: number) {
    e.vy -= 26 * dt;
    e.x += (e.vx + e.kx) * dt;
    e.z += (e.vz + e.kz) * dt;
    e.y += e.vy * dt;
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

  private lead(t: PlayerState, time: number): V3 {
    return { x: t.x + t.vx * time * 0.8, y: t.y, z: t.z + t.vz * time * 0.8 };
  }

  private aiShade(e: Enemy, t: PlayerState, dt: number, slow: number) {
    const dx = t.x - e.x;
    const dz = t.z - e.z;
    const d = Math.hypot(dx, dz);
    if (e.state === ES.leap) {
      if (this.flyLeap(e, dt)) {
        this.set(e, ES.move);
        e.cd = range(this.rng, 1, 2);
      }
      return;
    }
    if (e.state === ES.wind) {
      this.settle(e, dt);
      e.yaw = dampAngle(e.yaw, Math.atan2(dx, dz), 12, dt);
      if (e.t <= 0) this.leapTo(e, this.lead(t, 0.4), clamp(d / 17, 0.34, 0.75));
      return;
    }
    e.state = ES.move;
    if (d < 9.5 && e.cd <= 0) {
      this.set(e, ES.wind, 0.32);
      return;
    }
    // Weave while closing in: a straight line is a boring target.
    const w = Math.sin(this.time * 2.4 + e.phase) * (d > 6 ? 0.55 : 0.1);
    const back = d < 3 ? -0.5 : 1;
    this.walk(e, dx * back + dz * w, dz * back - dx * w, e.def.speed * slow * (e.elite ? 1.15 : 1), dt);
  }

  private aiWick(e: Enemy, t: PlayerState, dt: number, slow: number) {
    const dx = t.x - e.x;
    const dz = t.z - e.z;
    const d = Math.hypot(dx, dz);
    if (e.state === ES.fuse) {
      e.state = ES.move;
      this.walk(e, dx, dz, e.def.speed * 0.45, dt);
      e.state = ES.fuse;
      if (e.t <= 0) {
        const c = this.center(e);
        this.emit({ k: "tele", p: { ...c, y: e.y }, r: 4.4, delay: 0, dmg: this.dmgOut(e), color: 0xff5fae, big: false });
        this.kill(e, -1, false);
      }
      return;
    }
    e.state = ES.move;
    if (d < 3.4) {
      this.set(e, ES.fuse, 0.7);
      return;
    }
    this.walk(e, dx, dz, e.def.speed * slow, dt);
  }

  private hover(e: Enemy, gx: number, gy: number, gz: number, speed: number, accel: number, dt: number) {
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

  private shoot(e: Enemy, kind: "orb" | "spit" | "queen" | "eclipse", dirs: V3[], speed: number, home: number, from?: V3) {
    const c = from ?? this.center(e);
    this.emit({
      k: "proj", kind, dmg: this.dmgOut(e), home,
      list: dirs.map((d) => [c.x, c.y, c.z, d.x * speed, d.y * speed, d.z * speed]),
    });
  }

  private aim(from: V3, t: PlayerState, speed: number, lead: number): V3 {
    const time = (Math.hypot(t.x - from.x, t.z - from.z) / speed) * lead;
    const x = t.x + t.vx * time - from.x;
    const y = t.y + 1 - from.y;
    const z = t.z + t.vz * time - from.z;
    const l = Math.hypot(x, y, z) || 1;
    return { x: x / l, y: y / l, z: z / l };
  }

  private aiMoth(e: Enemy, t: PlayerState, dt: number, slow: number) {
    const face = Math.atan2(t.x - e.x, t.z - e.z);
    if (e.state === ES.leap) {
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      e.z += e.vz * dt;
      const low = e.y < this.world.height(e.x, e.z) + 0.8;
      if (e.t <= 0 || low) {
        e.vy = 8;
        this.set(e, ES.move);
        e.cd = range(this.rng, 1.8, 3.2);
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
        const d = this.aim(e, t, 19, 0.6);
        e.vx = d.x * 19;
        e.vy = d.y * 19;
        e.vz = d.z * 19;
        this.set(e, ES.leap, 1.1);
      } else {
        this.shoot(e, "spit", [this.aim(e, t, 20, 0.7)], 20, 0);
        this.set(e, ES.move);
        e.cd = range(this.rng, 1.6, 2.8);
      }
      return;
    }
    e.state = ES.move;
    e.a += dt * 0.7;
    const r = 8 + Math.sin(e.phase) * 2.5;
    this.hover(e, t.x + Math.cos(e.a + e.phase) * r, t.y + 4.5 + Math.sin(this.time * 1.7 + e.phase) * 1.4, t.z + Math.sin(e.a + e.phase) * r, e.def.speed * slow, 3, dt);
    e.yaw = dampAngle(e.yaw, face, 7, dt);
    if (e.cd <= 0 && Math.hypot(t.x - e.x, t.z - e.z) < 17) {
      e.sub = this.rng() < 0.45 ? 1 : 0;
      this.set(e, ES.wind, e.sub ? 0.5 : 0.35);
    }
  }

  private aiMourner(e: Enemy, t: PlayerState, dt: number, slow: number) {
    const dx = t.x - e.x;
    const dz = t.z - e.z;
    const d = Math.hypot(dx, dz);
    if (e.state === ES.cast) {
      this.settle(e, dt);
      e.yaw = dampAngle(e.yaw, Math.atan2(dx, dz), 8, dt);
      if (e.t <= 0) {
        const from = { x: e.x + Math.sin(e.yaw) * 0.8, y: e.y + 1.4 * e.scale, z: e.z + Math.cos(e.yaw) * 0.8 };
        const base = this.aim(from, t, 15, 0.5);
        const n = e.elite ? 5 : 3;
        const dirs = Array.from({ length: n }, (_, i) => rotY(base, (i - (n - 1) / 2) * 0.17));
        this.shoot(e, "orb", dirs, 15, 1.1, from);
        this.set(e, ES.move);
        e.cd = range(this.rng, 2.2, 3.4);
      }
      return;
    }
    e.state = ES.move;
    if (e.cd <= 0 && d < 34 && this.world.clear({ x: e.x, y: e.y + 1.8, z: e.z }, { x: t.x, y: t.y + 1.3, z: t.z })) {
      this.set(e, ES.cast, 0.85);
      return;
    }
    const want = d > 21 ? 1 : d < 13 ? -1 : 0;
    const side = Math.sin(this.time * 0.35 + e.phase) > 0 ? 1 : -1;
    this.walk(e, dx * want + (dz * side * 0.7), dz * want - dx * side * 0.7, e.def.speed * slow * (d > 30 ? 1.7 : 1), dt);
    e.yaw = dampAngle(e.yaw, Math.atan2(dx, dz), 10, dt);
  }

  private aiBrute(e: Enemy, t: PlayerState, dt: number, slow: number) {
    const dx = t.x - e.x;
    const dz = t.z - e.z;
    const d = Math.hypot(dx, dz);
    if (e.state === ES.leap) {
      if (this.flyLeap(e, dt)) {
        this.set(e, ES.attack, 0.6);
        e.cd = range(this.rng, 1.8, 2.8);
      }
      return;
    }
    if (e.state === ES.attack) {
      this.settle(e, dt);
      if (e.t <= 0) this.set(e, ES.move);
      return;
    }
    e.state = ES.move;
    if (e.cd <= 0 && d < 5.4) {
      const p = { x: e.x + (dx / (d || 1)) * 2.6, y: e.y, z: e.z + (dz / (d || 1)) * 2.6 };
      e.yaw = Math.atan2(dx, dz);
      this.emit({ k: "tele", p, r: 4.6 * e.scale, delay: 0.72, dmg: this.dmgOut(e), color: 0x58f0ff, big: true });
      this.set(e, ES.attack, 1.35);
      e.cd = 2.2;
      return;
    }
    if (e.cd <= 0 && d > 11 && d < 30 && this.rng() < dt * 0.9) {
      const time = clamp(d / 19, 0.75, 1.3);
      const p = this.lead(t, time * 0.7);
      p.y = this.world.height(p.x, p.z);
      if (p.y > -3) {
        this.emit({ k: "tele", p, r: 5.4 * e.scale, delay: time, dmg: this.dmgOut(e), color: 0x58f0ff, big: true });
        this.leapTo(e, p, time);
        return;
      }
    }
    this.walk(e, dx, dz, e.def.speed * slow * (d > 18 ? 1.5 : 1), dt);
  }

  // ---------------------------------------------------------------- bosses

  /** Picks the next boss move without repeating the last one. */
  private nextMove(e: Enemy, count: number) {
    e.move = (e.move + 1 + Math.floor(this.rng() * (count - 1))) % count;
    e.sub = 0;
  }
  private arenaPlayers() {
    return this.alive().map((p) => p.s);
  }

  private aiQueen(e: Enemy, t: PlayerState, dt: number, slow: number) {
    const rage = e.hp / e.maxHp < 0.5;
    const A = this.world.arena;
    const face = Math.atan2(t.x - e.x, t.z - e.z);
    if (e.state === ES.leap) {
      e.x += e.vx * dt;
      e.z += e.vz * dt;
      const g = Math.max(this.world.height(e.x, e.z), A.y);
      const k = Math.abs(e.t / e.a - 0.5) * 2;
      e.y += (g + 2.4 + k * k * 9 - e.y) * Math.min(1, 7 * dt);
      if (e.t <= 0) {
        e.sub++;
        if (rage && e.sub < 3) this.queenSwoop(e, t, 0.45);
        else {
          this.set(e, ES.move);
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
        this.set(e, ES.leap, time);
      }
      return;
    }
    if (e.state === ES.cast) {
      e.yaw = dampAngle(e.yaw, face, 4, dt);
      this.hover(e, A.x + Math.cos(this.time * 0.4) * 5, A.y + 11, A.z + Math.sin(this.time * 0.4) * 5, 7, 2, dt);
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
        this.shoot(e, "queen", dirs, 13, 0, from);
      }
      if (e.t <= 0) {
        this.set(e, ES.move);
        e.cd = 1.6;
      }
      return;
    }
    if (e.state === ES.roar) {
      if (e.t <= 0) this.set(e, ES.move);
      return;
    }
    e.state = ES.move;
    this.hover(e, A.x + Math.cos(this.time * 0.35) * 14, A.y + 10 + Math.sin(this.time) * 1.5, A.z + Math.sin(this.time * 0.35) * 14, e.def.speed * slow, 2, dt);
    e.yaw = dampAngle(e.yaw, face, 4, dt);
    if (e.cd > 0) return;
    this.nextMove(e, 4);
    switch (e.move) {
      case 0:
        this.set(e, ES.cast, rage ? 4.2 : 3.2);
        break;
      case 1:
        this.queenSwoop(e, t, 0.8);
        break;
      case 2:
        for (const p of this.arenaPlayers()) {
          for (let i = 0; i < (rage ? 9 : 6); i++) {
            const a = this.rng() * TAU;
            const d = i === 0 ? 0 : range(this.rng, 2, 10);
            const q = { x: p.x + Math.cos(a) * d + p.vx * 0.5, y: 0, z: p.z + Math.sin(a) * d + p.vz * 0.5 };
            q.y = this.world.height(q.x, q.z);
            this.emit({ k: "tele", p: q, r: 3.4, delay: 1 + i * 0.16, dmg: this.dmgOut(e), color: 0xff6fe0, big: false });
          }
        }
        this.set(e, ES.roar, 1.4);
        e.cd = 2;
        break;
      default:
        for (let i = 0; i < 3 + this.players.size; i++) this.spawn("moth", e.x + range(this.rng, -5, 5), e.z + range(this.rng, -5, 5), false);
        for (let i = 0; i < 3; i++) this.spawn("shade", A.x + range(this.rng, -20, 20), A.z + range(this.rng, -20, 20), false);
        this.set(e, ES.roar, 1.2);
        e.cd = 3;
    }
  }
  private queenSwoop(e: Enemy, t: PlayerState, wind: number) {
    const l = Math.hypot(t.x - e.x, t.z - e.z) || 1;
    for (let i = 0; i < 6; i++) {
      const d = l - 9 + i * 4.4;
      const p = { x: e.x + ((t.x - e.x) / l) * d, y: 0, z: e.z + ((t.z - e.z) / l) * d };
      p.y = this.world.height(p.x, p.z);
      this.emit({ k: "tele", p, r: 3, delay: wind + 0.35 + (d / (l + 16)) * 1.2, dmg: 0, color: 0xff6fe0, big: false });
    }
    this.set(e, ES.wind, wind);
  }

  private aiRinger(e: Enemy, t: PlayerState, dt: number, slow: number) {
    const rage = e.hp / e.maxHp < 0.5;
    const A = this.world.arena;
    const dx = t.x - e.x;
    const dz = t.z - e.z;
    const d = Math.hypot(dx, dz);
    const dmg = this.dmgOut(e);
    const ring = (delayless = 15) =>
      this.emit({ k: "ring", p: { x: e.x, y: e.y, z: e.z }, speed: delayless, max: 38, dmg: Math.round(dmg * 0.8), color: 0xff7ad0 });
    if (e.state === ES.leap) {
      if (this.flyLeap(e, dt)) {
        ring(17);
        this.set(e, ES.attack, 0.9);
        e.cd = rage ? 0.7 : 1.3;
      }
      return;
    }
    if (e.state === ES.slam || e.state === ES.swing || e.state === ES.roar || e.state === ES.attack) {
      this.settle(e, dt);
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
            this.shoot(e, "queen", Array.from({ length: n }, (_, i) => ({ x: Math.cos((i / n) * TAU + beat * 0.26), y: 0, z: Math.sin((i / n) * TAU + beat * 0.26) })), 12, 0, from);
          }
        }
      }
      if (e.t <= 0) {
        this.set(e, ES.move);
        e.cd = rage ? 0.8 : 1.5;
      }
      return;
    }
    e.state = ES.move;
    this.walk(e, dx, dz, e.def.speed * slow * (rage ? 1.3 : 1) * (d < 5 ? 0.2 : 1), dt);
    const away = Math.hypot(e.x - A.x, e.z - A.z);
    if (away > ARENA_R + 14) {
      e.x += ((A.x - e.x) / away) * 4 * dt;
      e.z += ((A.z - e.z) / away) * 4 * dt;
    }
    if (e.cd > 0) return;
    if (d > 19) {
      const time = clamp(d / 24, 0.9, 1.5);
      const p = this.lead(t, time * 0.5);
      p.y = this.world.height(p.x, p.z);
      if (p.y > -2) {
        this.emit({ k: "tele", p, r: 7.5, delay: time, dmg, color: 0xff7ad0, big: true });
        this.leapTo(e, p, time);
        return;
      }
    }
    this.nextMove(e, 4);
    const fx = dx / (d || 1);
    const fz = dz / (d || 1);
    switch (e.move) {
      case 0:
        e.yaw = Math.atan2(dx, dz);
        this.emit({ k: "tele", p: { x: e.x + fx * 5, y: e.y, z: e.z + fz * 5 }, r: 6.5, delay: 0.95, dmg, color: 0xff7ad0, big: true });
        this.set(e, ES.slam, 2);
        break;
      case 1:
        e.yaw = Math.atan2(dx, dz);
        for (const a of [-0.9, 0, 0.9]) {
          const v = rotY({ x: fx, y: 0, z: fz }, a);
          this.emit({ k: "tele", p: { x: e.x + v.x * 7, y: e.y, z: e.z + v.z * 7 }, r: 5, delay: 0.8 + (a + 0.9) * 0.12, dmg, color: 0xff7ad0, big: false });
        }
        this.set(e, ES.swing, 1.6);
        break;
      case 2:
        this.set(e, ES.roar, 3);
        break;
      default:
        for (let i = 0; i < 3 + this.players.size + (rage ? 2 : 0); i++) {
          const a = this.rng() * TAU;
          this.spawn(i % 3 === 2 ? "mourner" : "wick", A.x + Math.cos(a) * 22, A.z + Math.sin(a) * 22, false);
        }
        this.set(e, ES.roar, 1.2);
        e.sub = 9;
        e.cd = 2;
    }
  }

  private aiEclipse(e: Enemy, t: PlayerState, dt: number, slow: number) {
    const f = e.hp / e.maxHp;
    const stage = f < 0.33 ? 2 : f < 0.66 ? 1 : 0;
    const A = this.world.arena;
    const face = Math.atan2(t.x - e.x, t.z - e.z);
    const busy = e.state === ES.cast || e.state === ES.roar || e.state === ES.slam;
    const lift = e.state === ES.slam ? 5 : 8.5;
    this.hover(e, A.x + Math.cos(this.time * 0.25) * (busy ? 2 : 11), A.y + lift + Math.sin(this.time * 0.9), A.z + Math.sin(this.time * 0.25) * (busy ? 2 : 11), e.def.speed * slow, 1.6, dt);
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
        this.shoot(e, "eclipse", dirs, 15, 0, from);
        if (Math.floor(e.t * 6) % 5 === 0) this.shoot(e, "eclipse", [this.aim(from, t, 24, 0.7)], 24, 0, from);
      }
    }
    if (busy) {
      if (e.t <= 0) {
        this.set(e, ES.move);
        e.cd = [1.7, 1.2, 0.8][stage];
      }
      return;
    }
    e.state = ES.move;
    if (e.cd > 0) return;
    this.nextMove(e, 5);
    const dmg = this.dmgOut(e);
    switch (e.move) {
      case 0:
        this.set(e, ES.cast, 3.4 + stage * 0.6);
        break;
      case 1: {
        const w = (this.rng() < 0.5 ? -1 : 1) * (0.5 + stage * 0.12);
        this.emit({ k: "beams", id: e.id, n: 3 + stage, a0: this.rng() * TAU, w, wind: 1.3, dur: 5.5, len: 46, dmg: Math.round(dmg * 0.7) });
        this.set(e, ES.slam, 6.9);
        break;
      }
      case 2:
        this.emit({ k: "pull", id: e.id, dur: 2.6, force: 15 + stage * 3 });
        this.emit({ k: "tele", p: { ...A }, r: 15, delay: 2.9, dmg: Math.round(dmg * 1.6), color: 0xffb03c, big: true });
        this.set(e, ES.roar, 3.2);
        break;
      case 3:
        for (const p of this.arenaPlayers()) {
          for (let i = 0; i < 7 + stage * 2; i++) {
            const time = 0.8 + i * 0.28;
            const q = { x: p.x + p.vx * time * 0.7 + range(this.rng, -3, 3), y: 0, z: p.z + p.vz * time * 0.7 + range(this.rng, -3, 3) };
            q.y = this.world.height(q.x, q.z);
            this.emit({ k: "tele", p: q, r: 3.8, delay: time, dmg, color: 0xffb03c, big: false });
          }
        }
        this.set(e, ES.roar, 1.6);
        break;
      default:
        for (let i = 0; i < 4 + this.players.size + stage; i++) {
          const a = this.rng() * TAU;
          const kind = (["shade", "moth", "mourner", "wick"] as const)[i % 4];
          this.spawn(kind, A.x + Math.cos(a) * 22, A.z + Math.sin(a) * 22, i === 0 && stage > 0);
        }
        this.set(e, ES.roar, 1.2);
    }
  }

  private separate() {
    const list = [...this.enemies.values()].filter((e) => !e.def.boss && e.state !== ES.leap);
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

function rotY(v: V3, a: number): V3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: v.x * c + v.z * s, y: v.y, z: -v.x * s + v.z * c };
}
function norm(v: V3): V3 {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}
