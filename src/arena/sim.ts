import { clamp, wrapAngle, type V3 } from "../game/core/util";
import type { ClassId } from "../game/data/classes";
import { ENEMIES, type EnemyId } from "../game/data/enemies";
import { ES, SF, type EnemyState } from "../game/sim/protocol";
import { Bots } from "./bots";
import {
  ABILITY_KEYS, ARMOR_FAR, ARMOR_REACH, ARMS, BARRACKS_WAVE, BRASS, BUILDINGS, CAMPS, CAPTURE_TIME, CORE_WAVE, CORES, DASH_CD, falloff, FIRST_WAVE, GROWTH,
  HANDICAP, HERO_H, HERO_R, HEROES, LAMP_R, LANE_WAVE, LAST_HOUR, LEASH, LEVEL_DMG, MAX_CORES, MAX_INFUSE, MAX_LEVEL, RANKS, RECALL_TIME, respawnTime,
  SKILL_DEFS, SKILL_LEVELS, SNAP_HZ, SOLDIER_CAP, SPARKS, SPELL_DEFS, STAT_COST, STATS, TICK, UNITS, WAVE_EVERY, WEAPON_RANK, xpFor,
  type AbilityDef, type AbilityKey, type ArmDef, type BuildingId, type Core, type RankKey, type Side, type SkillKind, type SpellKind, type StatKey, type Team, type UnitDef,
} from "./data";
import { ArenaMap, CLIFF_Y, enemyOf, SHAPE, type Camp } from "./map";
import { HF, type ArenaHud, type ArenaSnap, type ClientMsg, type Fx, type HeroState, type HostMsg, type LampSnap, type Note, type Score, type Seat, type WorkSnap } from "./protocol";
import { besieged, placeProblem, upProblem } from "./rules";

interface Pained {
  slowT: number;
  slow: number;
  burnT: number;
  burn: number;
  burnBy: number;
  stunT: number;
}
const painless = (): Pained => ({ slowT: 0, slow: 0, burnT: 0, burn: 0, burnBy: -1, stunT: 0 });

export interface Hero extends V3, Pained {
  t: "hero";
  id: number;
  side: Team;
  seat: Seat;
  vx: number;
  vz: number;
  yaw: number;
  pitch: number;
  flags: number;
  epoch: number;
  hp: number;
  max: number;
  shield: number;
  dead: boolean;
  respawn: number;
  level: number;
  xp: number;
  points: number;
  sparks: number;
  ranks: Record<RankKey, number>;
  stats: Record<StatKey, number>;
  cores: Core[];
  infuse: { core: Core; n: number } | null;
  cd: Record<AbilityKey, number>;
  dashT: number;
  /** Shots the host still allows: refills with the fire rate of the weapon. */
  ammo: number;
  heat: number;
  heatT: number;
  barrageT: number;
  charged: number;
  recall: number;
  /** Metres the hero may still move this moment. */
  stride: number;
  /** Hits that bolts still in flight may bring. */
  bolts: number;
  /** The last place on firm land. */
  firm: { x: number; z: number };
  /** Seconds since the last wound and the last hit on somebody. */
  calm: number;
  hurtBy: Map<number, number>;
  score: Score;
  /** Where the hero was lately, newest first, for shots that were aimed at what a screen showed. */
  trail: { x: number; y: number; z: number }[];
}
export interface Unit extends V3, Pained {
  t: "unit";
  id: number;
  type: EnemyId;
  side: Side;
  elite: boolean;
  yaw: number;
  hp: number;
  max: number;
  dmg: number;
  dead: boolean;
  def: UnitDef;
  state: EnemyState;
  stateT: number;
  hitT: number;
  thinkT: number;
  target: Ent | null;
  lane: number;
  camp: Lair | null;
  home: { x: number; z: number };
  hurtBy: Map<number, number>;
}
export interface Work extends V3 {
  t: "work";
  id: number;
  kind: BuildingId;
  side: Team;
  at: number;
  sector: number;
  level: number;
  core: Core | null;
  hp: number;
  max: number;
  done: number;
  dead: boolean;
  hitT: number;
  target: Ent | null;
  calm: number;
}
export type Ent = Hero | Unit | Work;
interface Lair {
  camp: Camp;
  units: Unit[];
  wait: number;
  /** Hits on this camp by team: the last blow decides who gets the brass. */
  done: number;
}
interface Drop {
  id: number;
  core: Core;
  x: number;
  z: number;
  t: number;
}
interface Zone {
  kind: "well" | "dome";
  by: Hero;
  p: V3;
  r: number;
  t: number;
  power: number;
  beat: number;
}
export type Emit = (m: HostMsg, to?: number) => void;

const round = (p: V3): [number, number, number] => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100, Math.round(p.z * 100) / 100];
const flat = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
/** Models that float are drawn from their middle. */
export const lift = (type: EnemyId) => (ENEMIES[type].flying ? 1.5 : 0);
export const middle = (e: Ent): V3 => ({ x: e.x, y: e.t === "hero" ? e.y + 1.1 : e.t === "work" ? e.y + 2.4 : e.y + (ENEMIES[e.type].flying ? 0 : ENEMIES[e.type].h * 0.55), z: e.z });
export const radius = (e: Ent) => (e.t === "hero" ? HERO_R : e.t === "work" ? SHAPE[e.kind].r : e.def.r);

/** The match itself. It runs on the host's machine; players own only their movement and aim. */
export class ArenaSim {
  readonly map: ArenaMap;
  readonly heroes: Hero[];
  units: Unit[] = [];
  works: Work[] = [];
  readonly lamps: { owner: Team | null; k: number; by: Team | null }[];
  drops: Drop[] = [];
  readonly lairs: Lair[];
  brass: [number, number] = [BRASS.start, BRASS.start];
  time = 0;
  winner: Team | null = null;
  private readonly bots: Bots;
  private readonly zones: Zone[] = [];
  private later: { t: number; f: () => void }[] = [];
  private fx: Fx[] = [];
  private readonly hits = new Map<number, Map<number, { dmg: number; head: number }>>();
  private nextId = 16;
  private waveT = FIRST_WAVE;
  private slowBeat = 0;
  private hudT = 0;
  private snapT = 0;
  private bellNext = 0;
  private hour = false;
  private readonly weak: [number, number];

  constructor(seed: number, seats: readonly Seat[], even: boolean, private readonly emit: Emit) {
    this.map = new ArenaMap(seed);
    const n = [0, 1].map((t) => seats.filter((s) => s.team === t).length);
    this.weak = even ? [Math.max(0, n[1] / n[0] - 1), Math.max(0, n[0] / n[1] - 1)] : [0, 0];
    this.lamps = this.map.lamps.map((l) => ({ owner: l.home, k: l.home === 0 ? -1 : l.home === 1 ? 1 : 0, by: null }));
    for (const team of [0, 1] as const) {
      const l = this.map.lamps[team];
      this.addWork("beacon", team, this.map.corner("beacon", l.x, l.z)).done = 1;
    }
    this.lairs = this.map.camps.map((camp) => ({ camp, units: [], wait: CAMPS[camp.kind].first, done: 0 }));
    this.heroes = seats.map((s) => this.newHero(s));
    for (const h of this.heroes) this.place(h, "spawn");
    this.bots = new Bots(this);
  }

  // --- heroes ---------------------------------------------------------------

  private newHero(seat: Seat): Hero {
    const h: Hero = {
      t: "hero", id: seat.slot, side: seat.team, seat, x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, flags: HF.ground, epoch: 0, hp: 1, max: 1, shield: 0, dead: false, respawn: 0,
      level: 1, xp: 0, points: 1, sparks: SPARKS.start, ranks: { q: 0, e: 0, v: 0, w: 0 }, stats: { power: 0, body: 0, boots: 0, haste: 0 }, cores: [], infuse: null,
      cd: { q: 0, e: 0, v: 0 }, dashT: 0, ammo: 3, heat: 0, heatT: 0, barrageT: 0, charged: 0, recall: 0, stride: 10, bolts: 0, firm: { x: 0, z: 0 }, calm: 9, hurtBy: new Map(),
      score: { slot: seat.slot, kills: 0, deaths: 0, assists: 0, level: 1, siege: 0 }, trail: [], ...painless(),
    };
    h.max = this.maxHp(h);
    h.hp = h.max;
    return h;
  }
  hero(slot: number) {
    return this.heroes.find((h) => h.id === slot);
  }
  private maxHp(h: Hero) {
    const d = HEROES[h.seat.cls];
    return Math.round((d.hp + d.hpUp * (h.level - 1) + STATS.body.step * h.stats.body) * (1 + HANDICAP.hp * this.weak[h.side]));
  }
  private regen(h: Hero) {
    return HEROES[h.seat.cls].regen + 0.35 * h.level + 2 * h.stats.body;
  }
  power(h: Hero) {
    return (1 + LEVEL_DMG * (h.level - 1)) * (1 + WEAPON_RANK * h.ranks.w + STATS.power.step * h.stats.power) * (1 + HANDICAP.dmg * this.weak[h.side]);
  }
  rate(h: Hero) {
    return 1 + (h.seat.cls === "gunner" ? h.heat * 0.03 : 0) + (h.barrageT > 0 ? SKILL_DEFS.gunner.power[h.ranks.v - 1] ?? 0 : 0);
  }
  haste(h: Hero) {
    return HEROES[h.seat.cls].speed * (1 + STATS.boots.step * h.stats.boots) * (h.slowT > 0 ? 1 - h.slow : 1) * (h.barrageT > 0 ? 1.08 : 1);
  }
  ability(h: Hero, a: AbilityKey): AbilityDef {
    return a === "v" ? SKILL_DEFS[h.seat.cls] : SPELL_DEFS[HEROES[h.seat.cls][a]];
  }
  inShop(h: Hero) {
    return h.dead || this.works.some((w) => w.side === h.side && w.done >= 1 && ((w.kind === "beacon" && flat(w, h) < 15) || (w.kind === "forge" && flat(w, h) < 9)));
  }

  /** Puts a hero at home, or back where the host believes it was. */
  private place(h: Hero, why: "spawn" | "recall" | "fix") {
    if (why !== "fix") {
      const base = this.map.lamps[h.side];
      const mates = this.heroes?.filter((o) => o.side === h.side) ?? [];
      const i = Math.max(0, mates.indexOf(h));
      const s = h.side === 0 ? 1 : -1;
      h.x = base.x + 6.5 * s;
      h.z = base.z + (i - (mates.length - 1) / 2) * 2.2;
      h.y = this.map.height(h.x, h.z);
      h.yaw = Math.PI / 2 * s;
      h.vx = h.vz = 0;
      h.firm = { x: h.x, z: h.z };
    } else if (this.map.height(h.x, h.z) < CLIFF_Y) {
      Object.assign(h, h.firm);
      h.y = this.map.height(h.x, h.z);
    }
    h.stride = 14;
    h.trail = [];
    h.epoch = (h.epoch + 1) & 255;
    this.emit({ k: "place", x: h.x, z: h.z, yaw: h.yaw, epoch: h.epoch, why }, h.id);
  }

  /** The player's own machine moves the hero; the host only refuses what no legs could do. */
  setState(slot: number, s: HeroState) {
    const h = this.hero(slot);
    if (!h || h.dead || h.seat.who !== "human" || s.epoch !== h.epoch) return;
    const d = Math.hypot(s.x - h.x, s.z - h.z);
    // Whoever falls off the island comes back to where he last stood.
    const back = this.map.height(h.x, h.z) < CLIFF_Y && Math.hypot(s.x - h.firm.x, s.z - h.firm.z) < 6;
    if (d > h.stride + 1.5 && !back) {
      this.place(h, "fix");
      return;
    }
    if (!back) h.stride -= d;
    if (this.map.height(s.x, s.z) > -1.5) h.firm = { x: s.x, z: s.z };
    if (h.recall > 0 && d > 0.25) h.recall = 0;
    Object.assign(h, { x: s.x, y: s.y, z: s.z, vx: s.vx, vz: s.vz, yaw: s.yaw, pitch: s.pitch });
    h.flags = s.flags & (HF.ground | HF.slide | HF.arm2);
  }

  /** The computer takes over a hero whose player has left, or gives it back. */
  seat(slot: number, seat: Seat) {
    const h = this.hero(slot);
    if (!h) return;
    h.seat = seat;
    if (seat.who === "human") this.place(h, "fix");
  }

  handle(slot: number, m: ClientMsg) {
    const h = this.hero(slot);
    if (!h || this.winner !== null) return;
    const no = (why: string | null) => {
      if (why) this.emit({ k: "no", why }, slot);
    };
    switch (m.k) {
      case "shot":
        this.shot(h, m.arm, m.e, m.hits, m.draw);
        return;
      case "cast":
        this.cast(h, m.a, { x: m.p[0], y: m.p[1], z: m.p[2] });
        return;
      case "dash":
        this.dash(h);
        return;
      case "build":
        no(this.build(h, m.kind, m.at));
        return;
      case "up":
        no(this.upgrade(h, m.id));
        return;
      case "core":
        no(this.useCore(h, m.core, m.id));
        return;
      case "buy":
        no(this.buy(h, m.stat));
        return;
      case "rank":
        this.rank(h, m.key);
        return;
      case "recall":
        if (!h.dead) h.recall = h.recall > 0 ? 0 : RECALL_TIME;
        return;
      case "ping":
        for (const o of this.heroes) if (o.side === h.side) this.note({ n: "ping", slot, x: m.x, z: m.z }, o.id);
        return;
      case "arena":
      case "side":
        return;
    }
  }

  // --- what a hero does -----------------------------------------------------

  /** Hits are found on the shooter's screen; the host checks that they were possible and counts the damage. */
  shot(h: Hero, arm: 0 | 1, ends: [number, number, number][], claims: [number, number, 0 | 1][], draw: number) {
    const def: ArmDef = ARMS[HEROES[h.seat.cls].arms[arm]];
    // A slow bolt is reported twice: when it leaves and, without a trace, for each target it meets.
    const landed = def.kind === "bolt" && !ends.length;
    if (landed) {
      if (h.bolts < 1 || !claims.length) return;
      h.bolts--;
      claims = claims.slice(0, 1);
    } else {
      if (h.dead || h.stunT > 0 || h.ammo < 1) return;
      h.ammo--;
      h.recall = 0;
      if (def.kind === "bolt") h.bolts = Math.min(h.bolts + def.pierce + 1, (def.pierce + 1) * 12);
    }
    if (ends.length) this.fx.push({ f: "shot", s: h.id, arm, e: ends.slice(0, def.pellets).map((p) => p) });
    const drawn = def.kind === "bolt" && def.charge > 0 ? 0.3 + 0.7 * draw : 1;
    const seen = new Set<number>();
    let pellets = 0;
    for (const [tid, n, head] of claims) {
      const v = this.find(tid);
      if (!v || v.dead || v.side === h.side || seen.has(tid)) continue;
      seen.add(tid);
      const got = Math.min(n, def.pellets - (def.pierce ? 0 : pellets));
      if (got <= 0 || seen.size > (def.pierce ? def.pierce + 1 : def.pellets)) break;
      pellets += got;
      const dist = Math.max(0, flat(h, v) - radius(v));
      if (dist > def.range + 5 || !this.sees(h, v)) continue;
      this.strike(h, v, def.dmg * got * drawn * falloff(def, dist) * (head ? def.head : 1), head === 1);
    }
  }

  private sees(h: Hero, v: Ent) {
    const eye = { x: h.x, y: h.y + 1.6, z: h.z };
    const skip = v.t === "work" ? v.id : -1;
    const m = middle(v);
    if (this.map.clear(eye, m, skip)) return true;
    if (v.t === "work") return this.map.clear(eye, { ...m, y: v.y + SHAPE[v.kind].h * 0.85 }, skip);
    if (this.map.clear(eye, { ...m, y: m.y + 0.7 }, skip)) return true;
    return v.t === "hero" && v.trail.some((p) => this.map.clear(eye, { x: p.x, y: p.y + 1.4, z: p.z }));
  }

  /** One weapon hit with everything that rides on it. */
  strike(h: Hero, v: Ent, base: number, head = false) {
    const moving = Math.hypot(h.vx, h.vz) > 6;
    let dmg = base * this.power(h) * (h.seat.cls === "runner" && moving ? 1.2 : 1);
    if (h.charged > 0) {
      dmg *= 1.4;
      h.charged -= base > 20 ? 1 : 0.25;
    }
    if (v.t === "work" && flat(h, v) - radius(v) > ARMOR_REACH) dmg *= ARMOR_FAR;
    h.heat = Math.min(10, h.heat + 1);
    h.heatT = 2.5;
    const inf = h.infuse;
    if (v.t !== "work") {
      if (h.barrageT > 0) this.burn(v, h, 9 + h.level, 2.5);
      if (inf?.core === "fire") this.burn(v, h, 5 + inf.n * 6 + h.level, 3);
      if (inf?.core === "frost") this.slow(v, 0.12 + inf.n * 0.08, 1.4);
    }
    this.hurt(v, dmg, h, head);
    if (inf?.core === "shock" && Math.random() < Math.min(0.6, base / 60)) {
      const next = this.foes(h.side, v, 7).find((o) => o !== v && o.t !== "work");
      if (next) {
        this.fx.push({ f: "arc", ids: [v.id, next.id] });
        this.hurt(next, 14 + inf.n * 14 + h.level * 2, h);
      }
    }
  }

  dash(h: Hero) {
    if (h.dead || h.dashT > 0) return;
    h.dashT = DASH_CD * 0.4;
    h.stride += 6;
    if (h.seat.cls !== "stoker") return;
    this.later.push({ t: 0.14, f: () => {
      for (const v of this.foes(h.side, h, 3.2)) {
        this.hurt(v, 34 + h.level * 6, h);
        if (v.t !== "work") this.stun(v, 0.45);
      }
    } });
  }

  cast(h: Hero, a: AbilityKey, aim: V3): boolean {
    const rank = h.ranks[a];
    if (h.dead || rank < 1 || h.cd[a] > 0 || h.stunT > 0) return false;
    const def = this.ability(h, a);
    const kind: SpellKind | SkillKind = a === "v" ? h.seat.cls : HEROES[h.seat.cls][a];
    const power = def.power[rank - 1] * (1 + HANDICAP.dmg * this.weak[h.side]);
    const from = { x: h.x, y: h.y + 1.3, z: h.z };
    const d = flat(h, aim);
    const far = def.reach || 1;
    const k = d > far ? far / d : 1;
    const x = def.reach ? h.x + (aim.x - h.x) * k : h.x;
    const z = def.reach ? h.z + (aim.z - h.z) * k : h.z;
    const ground = this.map.height(x, z);
    const p = { x, y: def.reach ? clamp(aim.y, ground, ground + 12) : h.y, z };
    const near = (r: number, at: V3 = p) => this.foes(h.side, at, r);
    const show = (r: number, dur: number, to?: number[]) => this.fx.push({ f: "cast", s: h.id, a, p: round(p), r, d: dur, ...(to && { to }) });
    switch (kind) {
      case "fire": {
        const fly = Math.hypot(p.x - from.x, p.y - from.y, p.z - from.z) / 42;
        show(def.radius, fly);
        this.after(fly, () => {
          for (const v of near(def.radius)) {
            this.hurt(v, power * this.siege(v), h);
            if (v.t !== "work") this.burn(v, h, power * 0.1, 3);
          }
        });
        break;
      }
      case "frost":
        show(def.radius, 0.4);
        for (const v of near(def.radius)) {
          this.hurt(v, power * this.siege(v), h);
          if (v.t !== "work") this.slow(v, 0.5, 2.6);
        }
        break;
      case "chain": {
        const ids: Ent[] = [];
        let at: V3 = p;
        for (let i = 0; i < 3 + rank; i++) {
          const v = near(i ? 9 : def.radius, at).find((o) => !ids.includes(o));
          if (!v) break;
          ids.push(v);
          at = v;
        }
        if (!ids.length) return false;
        show(def.radius, 0, ids.map((v) => v.id));
        ids.forEach((v, i) => this.hurt(v, power * 0.88 ** i * this.siege(v), h));
        break;
      }
      case "swarm": {
        const v = near(def.radius);
        if (!v.length) return false;
        const to = Array.from({ length: 6 }, (_, i) => v[i % v.length]);
        show(def.radius, 0.55, to.map((o) => o.id));
        this.after(0.55, () => to.forEach((o) => this.hurt(o, power * this.siege(o), h)));
        break;
      }
      case "well":
      case "dome":
        show(def.radius, kind === "well" ? 3 : 6);
        this.zones.push({ kind, by: h, p, r: def.radius, t: kind === "well" ? 3 : 6, power, beat: 0 });
        break;
      case "gunner":
        show(0, 6);
        h.barrageT = 6;
        break;
      case "runner": {
        const dx = Math.sin(h.yaw);
        const dz = Math.cos(h.yaw);
        const o = { x: h.x, y: h.y, z: h.z };
        h.stride += def.reach + 6;
        show(def.reach, 0.2);
        this.after(0.12, () => {
          const list = this.foes(h.side, { x: o.x + dx * def.reach * 0.5, z: o.z + dz * def.reach * 0.5 }, def.reach * 0.6 + 2)
            .filter((v) => Math.abs((v.x - o.x) * dz - (v.z - o.z) * dx) < def.radius + radius(v));
          for (const v of list) this.hurt(v, power * this.siege(v), h);
          if (h.seat.who === "bot") this.shove(h, dx * def.reach, dz * def.reach);
        });
        break;
      }
      case "stoker":
        h.stride += 12;
        show(def.radius, 0.9);
        if (h.seat.who === "bot") {
          const l = Math.max(1, d);
          this.shove(h, ((aim.x - h.x) / l) * Math.min(d, 9), ((aim.z - h.z) / l) * Math.min(d, 9));
        }
        this.after(0.9, () => {
          if (h.dead) return;
          const list = near(def.radius, h);
          this.fx.push({ f: "boom", p: round(h), r: def.radius, c: 0xffc860 });
          for (const v of list) {
            this.hurt(v, power * this.siege(v), h);
            if (v.t !== "work") this.stun(v, 0.9);
          }
          h.shield = Math.min(h.max * 0.6, h.shield + 60 + list.length * (30 + 10 * rank));
        });
        break;
      case "stargazer": {
        const v = near(def.radius).slice(0, 5);
        if (!v.length) return false;
        show(def.radius, 0.8, v.map((o) => o.id));
        this.after(0.8, () => v.forEach((o) => this.hurt(o, power * this.siege(o), h)));
        break;
      }
    }
    h.cd[a] = def.cd[rank - 1] * (1 - STATS.haste.step * h.stats.haste);
    h.recall = 0;
    if (h.seat.cls === "stargazer") h.charged = 3;
    return true;
  }
  private siege(v: Ent) {
    return v.t === "work" ? 0.45 : 1;
  }
  private after(t: number, f: () => void) {
    this.later.push({ t, f });
  }
  /** Moves a hero of the computer through open ground. */
  private shove(h: Hero, dx: number, dz: number) {
    for (let i = 0; i < 6; i++) {
      const x = h.x + dx / 6;
      const z = h.z + dz / 6;
      if (!this.map.open(h.x, h.z, x, z)) return;
      h.x = x;
      h.z = z;
    }
  }

  build(h: Hero, kind: "tower" | "barracks" | "forge", at: number): string | null {
    if (h.dead) return "Сначала вернись в строй";
    const owners = this.lamps.map((l) => l.owner);
    const why = placeProblem(this.map, owners, this.works.map((w) => ({ kind: w.kind, team: w.side, sector: w.sector })), h.side, kind, at, h);
    if (why) return why;
    const cost = BUILDINGS[kind].cost[0];
    if (this.brass[h.side] < cost) return "Не хватает латуни";
    this.brass[h.side] -= cost;
    this.addWork(kind, h.side, at);
    this.note({ n: "built", team: h.side, kind, slot: h.id });
    return null;
  }

  upgrade(h: Hero, id: number): string | null {
    const w = this.works.find((v) => v.id === id);
    if (!w || h.dead) return null;
    const why = upProblem(w.kind, w.side === h.side, w.level, w.done, flat(w, h) - radius(w));
    if (why) return why;
    const cost = BUILDINGS[w.kind].cost[w.level];
    if (this.brass[h.side] < cost) return "Не хватает латуни";
    this.brass[h.side] -= cost;
    const hp = BUILDINGS[w.kind].hp[w.level];
    w.hp += hp - w.max;
    w.max = hp;
    w.level++;
    this.note({ n: "built", team: h.side, kind: w.kind, slot: h.id });
    return null;
  }

  /** Puts a core into the hero's own weapon (`id` is the hero's) or into a building of the team. */
  useCore(h: Hero, core: Core, id: number): string | null {
    const i = h.cores.indexOf(core);
    if (i < 0 || h.dead) return "Такого сердечника нет";
    if (id === h.id) {
      if (h.infuse?.core === core) {
        if (h.infuse.n >= MAX_INFUSE) return "Оружие больше не вместит";
        h.infuse = { core, n: h.infuse.n + 1 };
      } else h.infuse = { core, n: 1 };
    } else {
      const w = this.works.find((v) => v.id === id);
      if (!w || w.side !== h.side || (w.kind !== "tower" && w.kind !== "barracks")) return "Сердечник подходит башне и бараку";
      if (flat(w, h) - radius(w) > 7) return "Подойди ближе";
      if (w.core === core) return "Этот сердечник уже стоит";
      w.core = core;
    }
    h.cores.splice(i, 1);
    return null;
  }

  buy(h: Hero, s: StatKey): string | null {
    const n = h.stats[s];
    if (!this.inShop(h)) return "Лавка у маяка и у горна";
    if (n >= STAT_COST.length) return "Уже на пределе";
    if (h.sparks < STAT_COST[n]) return "Не хватает искр";
    h.sparks -= STAT_COST[n];
    h.stats[s]++;
    this.grow(h);
    return null;
  }
  rank(h: Hero, key: RankKey): boolean {
    if (h.points < 1 || h.ranks[key] >= RANKS[key]) return false;
    if (key === "v" && h.level < SKILL_LEVELS[h.ranks.v]) return false;
    h.points--;
    h.ranks[key]++;
    return true;
  }
  private grow(h: Hero) {
    const max = this.maxHp(h);
    h.hp += max - h.max;
    h.max = max;
  }

  gain(h: Hero, xp: number, sparks: number) {
    h.sparks += sparks * (1 + HANDICAP.sparks * this.weak[h.side]);
    if (h.level >= MAX_LEVEL) return;
    h.xp += xp * (1 + HANDICAP.xp * this.weak[h.side]);
    while (h.level < MAX_LEVEL && h.xp >= xpFor(h.level)) {
      h.xp -= xpFor(h.level);
      h.level++;
      h.points++;
      h.score.level = h.level;
      this.grow(h);
    }
  }

  // --- harm -----------------------------------------------------------------

  find(id: number): Ent | undefined {
    return id < 16 ? this.hero(id) : (this.units.find((u) => u.id === id) ?? this.works.find((w) => w.id === id));
  }
  /** Living enemies of a side around a point, the nearest first. */
  foes(side: Side, p: { x: number; z: number }, r: number): Ent[] {
    const out: { e: Ent; d: number }[] = [];
    const look = (e: Ent) => {
      if (e.dead || e.side === side) return;
      const d = flat(e, p) - radius(e);
      if (d < r) out.push({ e, d });
    };
    this.heroes.forEach(look);
    this.units.forEach(look);
    this.works.forEach(look);
    return out.sort((a, b) => a.d - b.d).map((o) => o.e);
  }

  private burn(v: Hero | Unit, by: Hero | Work, dps: number, t: number) {
    if (v.burnT > 0 && v.burn > dps) return;
    v.burn = dps;
    v.burnT = t;
    v.burnBy = by.id;
  }
  private slow(v: Hero | Unit, k: number, t: number) {
    v.slow = v.slowT > 0 ? Math.max(v.slow, k) : k;
    v.slowT = Math.max(v.slowT, t);
  }
  private stun(v: Hero | Unit, t: number) {
    if (v.t === "unit" && v.type === "ringer") return;
    v.stunT = Math.max(v.stunT, t);
  }

  private inDome(v: Ent, by: Ent | null) {
    return this.zones.some((o) => o.kind === "dome" && o.by.side === v.side && flat(o.p, v) < o.r && !(by && flat(o.p, by) < o.r));
  }

  hurt(v: Ent, amount: number, by: Ent | null, head = false) {
    if (v.dead || this.winner !== null) return;
    const slot = by?.t === "hero" ? by.id : -1;
    let dmg = amount;
    if (v.t === "work") {
      if (v.kind === "beacon" && !besieged(this.map, this.lamps.map((l) => l.owner), v.side)) {
        if (slot >= 0) this.tell(slot, v.id, 0, 0);
        return;
      }
      v.calm = 0;
      if (by?.t === "hero") by.score.siege += Math.round(Math.min(dmg, v.hp));
    } else if (this.inDome(v, by)) dmg *= 0.5;
    if (slot >= 0) this.tell(slot, v.id, dmg, head ? 1 : 0);
    if (v.t === "hero") {
      v.calm = 0;
      v.recall = 0;
      if (slot >= 0) v.hurtBy.set(slot, this.time);
      if (by) this.emit({ k: "hurt", dmg: Math.round(dmg), x: by.x, z: by.z }, v.id);
      const soaked = Math.min(v.shield, dmg);
      v.shield -= soaked;
      dmg -= soaked;
    }
    if (v.t === "unit") {
      if (slot >= 0) v.hurtBy.set(slot, this.time);
      if (v.camp && by && by.t !== "work") for (const u of v.camp.units) if (!u.target && !u.dead) u.target = by;
      if (v.type === "crab" && by?.t === "hero" && Math.cos(wrapAngle(Math.atan2(by.x - v.x, by.z - v.z) - v.yaw)) > 0.4) dmg *= 0.7;
    }
    v.hp -= dmg;
    if (v.hp <= 0) this.die(v, by);
  }
  /** Collects the numbers a shooter sees; they leave once per snapshot. */
  private tell(slot: number, id: number, dmg: number, head: number) {
    let m = this.hits.get(slot);
    if (!m) this.hits.set(slot, (m = new Map()));
    const o = m.get(id);
    m.set(id, { dmg: (o?.dmg ?? 0) + dmg, head: Math.max(o?.head ?? 0, head) });
  }

  private die(v: Ent, by: Ent | null) {
    v.dead = true;
    v.hp = 0;
    const slot = by?.t === "hero" ? by.id : -1;
    if (v.t === "hero") {
      v.score.deaths++;
      v.respawn = respawnTime(v.level, this.time) * (1 - HANDICAP.respawn * this.weak[v.side]);
      v.shield = v.recall = v.burnT = v.stunT = v.slowT = v.barrageT = 0;
      // A burn or a soldier may finish it, but the kill belongs to whoever fought last.
      const last = [...v.hurtBy].filter(([, t]) => this.time - t < 9).sort((a, b) => b[1] - a[1]);
      const killer = slot >= 0 ? slot : (last[0]?.[0] ?? -1);
      for (const [s] of last) {
        const o = this.hero(s);
        if (!o) continue;
        if (s === killer) o.score.kills++;
        else o.score.assists++;
        this.gain(o, s === killer ? 70 + v.level * 16 : 40 + v.level * 8, s === killer ? SPARKS.hero + v.level * SPARKS.heroLevel : SPARKS.assist);
      }
      v.hurtBy.clear();
      for (const core of v.cores.splice(0)) this.drop(core, v.x + Math.random() - 0.5, v.z + Math.random() - 0.5);
      this.note({ n: "kill", by: killer, slot: v.id });
      this.fx.push({ f: "die", id: v.id, p: round(middle(v)), c: 0xffe0b0, s: 1.4 });
      return;
    }
    if (v.t === "work") {
      this.map.drop(v.id);
      const foe = enemyOf(v.side);
      if (v.kind === "beacon") {
        this.finish(foe);
        return;
      }
      this.brass[foe] += Math.round(BUILDINGS[v.kind].cost[0] * BRASS.wreck);
      for (const h of this.heroes) if (h.side === foe) this.gain(h, 45, h.id === slot ? SPARKS.building : SPARKS.buildingAll);
      this.note({ n: "wreck", by: foe, kind: v.kind, x: v.x, z: v.z });
      this.fx.push({ f: "boom", p: round(middle(v)), r: 6, c: 0xffa050 });
      return;
    }
    this.fx.push({ f: "die", id: v.id, p: round(middle(v)), c: ENEMIES[v.type].color, s: ENEMIES[v.type].r * 1.6 });
    // Whoever is near learns, whoever strikes last is paid in full.
    const side = by && by.side !== 2 ? by.side : null;
    const near = this.heroes.filter((h) => h.side !== v.side && !h.dead && (v.side !== 2 || h.side === side) && (flat(h, v) < SPARKS.nearR || h.id === slot));
    for (const h of near) this.gain(h, v.def.xp / Math.sqrt(near.length), v.def.sparks * (h.id === slot ? 1 : SPARKS.near));
    const c = v.camp;
    if (!c || c.units.some((u) => !u.dead)) return;
    const info = CAMPS[c.camp.kind];
    c.units = [];
    c.wait = info.again;
    if (side === null) return;
    this.brass[side] += info.brass;
    if (info.core) this.drop(info.core, c.camp.x, c.camp.z);
    this.note({ n: "camp", team: side, kind: c.camp.kind, brass: info.brass });
    if (c.camp.kind === "bell") {
      this.bellNext = 1 - this.bellNext;
      const u = this.spawn("ringer", side, c.camp.x, c.camp.z, 1);
      u.hp = u.max *= 0.75;
      this.note({ n: "bell", team: side });
    }
  }

  private drop(core: Core, x: number, z: number) {
    this.drops.push({ id: this.id(), core, x, z, t: 100 });
  }

  private finish(winner: Team) {
    if (this.winner !== null) return;
    this.winner = winner;
    this.flushFx();
    this.note({ n: "beacon", team: enemyOf(winner) });
    this.emit({ k: "end", winner, time: Math.round(this.time), scores: this.heroes.map((h) => h.score), seats: this.heroes.map((h) => h.seat) });
  }

  // --- the world ------------------------------------------------------------

  private id() {
    for (;;) {
      const id = this.nextId;
      this.nextId = this.nextId >= 65000 ? 16 : this.nextId + 1;
      if (!this.find(id)) return id;
    }
  }
  private addWork(kind: BuildingId, side: Team, at: number): Work {
    const m = this.map.middle(kind, at);
    const max = BUILDINGS[kind].hp[0];
    const w: Work = {
      t: "work", id: this.id(), kind, side, at, x: m.x, y: this.map.height(m.x, m.z), z: m.z, sector: this.map.sector[at], level: 1, core: null,
      hp: kind === "beacon" ? max : max * 0.2, max, done: 0, dead: false, hitT: 0, target: null, calm: 9,
    };
    this.works.push(w);
    this.map.put(w.id, kind, at);
    return w;
  }
  private spawn(type: EnemyId, side: Side, x: number, z: number, lane: number, camp: Lair | null = null): Unit {
    const def = UNITS[type] as UnitDef;
    const k = 1 + GROWTH * (this.time / 60);
    const u: Unit = {
      t: "unit", id: this.id(), type, side, elite: false, x, y: 0, z, yaw: side === 1 ? -Math.PI / 2 : Math.PI / 2, hp: def.hp * k, max: def.hp * k, dmg: def.dmg * k, dead: false, def,
      state: ES.spawn, stateT: 0, hitT: 0.4, thinkT: Math.random() * 0.3, target: null, lane, camp, home: { x, z }, hurtBy: new Map(), ...painless(),
    };
    u.y = this.map.height(x, z) + lift(type);
    this.units.push(u);
    return u;
  }

  /** Soldiers leave the main lighthouse on every road and each barracks on its nearest one. */
  private wave() {
    for (const team of [0, 1] as const) {
      const s = team === 0 ? 1 : -1;
      const first = this.units.length;
      const room = () => this.units.filter((u) => u.side === team).length < SOLDIER_CAP;
      const base = this.map.lamps[team];
      for (let lane = 0; lane < 3; lane++) {
        LANE_WAVE.forEach((type, i) => {
          if (room()) this.spawn(type, team, base.x + 9 * s, base.z + (lane - 1) * 6 + (i - 1) * 1.4, lane);
        });
      }
      for (const w of this.works) {
        if (w.kind !== "barracks" || w.side !== team || w.done < 1) continue;
        const list = [...BARRACKS_WAVE[w.level - 1], ...(w.core ? CORE_WAVE[w.core] : [])];
        const lane = this.map.lamps[w.sector].home !== null ? 1 + Math.sign(Math.round(w.z / 9)) : this.map.lamps[w.sector].lane;
        list.forEach((type, i) => {
          if (!room()) return;
          const a = (i / list.length) * Math.PI * 2;
          const u = this.spawn(type, team, w.x + Math.cos(a) * 4, w.z + Math.sin(a) * 4, clamp(lane, 0, 2));
          const k = 1 + 0.22 * (w.level - 1);
          u.max *= k;
          u.hp = u.max;
          u.dmg *= k;
          u.elite = w.level === 3;
        });
      }
      // One hero cannot stand on three roads, so his soldiers hold them better.
      const k = 1 + HANDICAP.army * this.weak[team];
      if (k === 1) continue;
      for (const u of this.units.slice(first)) {
        u.max *= k;
        u.hp = u.max;
        u.dmg *= k;
      }
    }
  }

  update(dt: number) {
    if (this.winner !== null) return;
    // Whole ticks keep the match the same at any frame rate of the host.
    this.debt = Math.min(this.debt + dt, 0.5);
    while (this.debt >= TICK && this.winner === null) {
      this.debt -= TICK;
      this.tick(TICK);
    }
  }
  private debt = 0;

  private tick(dt: number) {
    this.time += dt;
    const due = this.later.filter((o) => (o.t -= dt) <= 0);
    this.later = this.later.filter((o) => o.t > 0);
    for (const o of due) o.f();
    this.bots.update(dt);
    for (const h of this.heroes) this.tickHero(h, dt);
    this.tickZones(dt);
    for (const w of this.works) this.tickWork(w, dt);
    this.index();
    for (const u of this.units) this.tickUnit(u, dt);
    this.units = this.units.filter((u) => !u.dead);
    this.works = this.works.filter((w) => !w.dead);
    this.tickLamps(dt);
    this.tickLairs(dt);
    this.tickDrops(dt);
    if ((this.waveT -= dt) <= 0) {
      this.waveT = WAVE_EVERY;
      this.wave();
    }
    if ((this.slowBeat += dt) >= 1) {
      this.slowBeat -= 1;
      this.second();
    }
    if ((this.snapT += dt) >= 1 / SNAP_HZ) {
      this.snapT -= 1 / SNAP_HZ;
      this.fresh = true;
      this.flushFx();
    }
    if ((this.hudT += dt) >= 0.2) {
      this.hudT = 0;
      for (const h of this.heroes) if (h.seat.who === "human") this.emit(this.hud(h), h.id);
    }
  }
  /** Set when a new snapshot is due; whoever sends it clears the mark. */
  fresh = false;

  income(team: Team) {
    let n = BRASS.base + BRASS.lamp * this.lamps.filter((l, i) => l.owner === team && i > 1).length;
    for (const w of this.works) if (w.kind === "forge" && w.side === team && w.done >= 1) n += BRASS.forge[w.level - 1];
    return n;
  }

  private second() {
    for (const team of [0, 1] as const) this.brass[team] = Math.min(999, this.brass[team] + this.income(team));
    for (const h of this.heroes) this.gain(h, 1.2, SPARKS.second);
    if (this.time < LAST_HOUR) return;
    if (!this.hour) this.note({ n: "hour" });
    this.hour = true;
    const held = [0, 1].map((t) => this.lamps.filter((l) => l.owner === t).length);
    for (const w of [...this.works]) {
      if (w.kind !== "beacon") continue;
      const behind = held[enemyOf(w.side)] - held[w.side];
      const rate = (0.0016 + Math.max(0, behind) * 0.0009) * (1 + (this.time - LAST_HOUR) / 240);
      w.hp -= w.max * rate;
      if (w.hp <= 0) this.die(w, null);
      if (this.winner !== null) return;
    }
  }

  private tickHero(h: Hero, dt: number) {
    for (const a of ABILITY_KEYS) h.cd[a] = Math.max(0, h.cd[a] - dt);
    if (h.dead) {
      if ((h.respawn -= dt) > 0) return;
      h.dead = false;
      h.respawn = 0;
      h.hp = h.max;
      this.place(h, "spawn");
      return;
    }
    h.dashT -= dt;
    h.barrageT -= dt;
    h.calm += dt;
    if ((h.heatT -= dt) <= 0) h.heat = Math.max(0, h.heat - dt * 5);
    const arm = ARMS[HEROES[h.seat.cls].arms[h.flags & HF.arm2 ? 1 : 0]];
    h.ammo = Math.min(3, h.ammo + (dt / arm.gap) * this.rate(h) * 1.2);
    h.stride = Math.min(14, h.stride + 24 * dt);
    this.pain(h, dt);
    if (h.dead) return;
    const home = this.works.find((w) => w.kind === "beacon" && w.side === h.side);
    let heal = this.regen(h) * (h.calm > 6 ? 2.5 : 1);
    if (home && flat(home, h) < 15) heal += h.max * 0.09;
    for (const w of this.works) if (w.kind === "forge" && w.side === h.side && w.done >= 1 && flat(w, h) < 9) heal += BUILDINGS.forge.dmg[w.level - 1];
    h.hp = Math.min(h.max, h.hp + heal * dt);
    h.shield = Math.max(0, h.shield - dt * 12);
    if (h.trail.unshift({ x: h.x, y: h.y, z: h.z }) > 9) h.trail.pop();
    if (h.recall > 0 && (h.recall -= dt) <= 0) {
      h.recall = 0;
      this.place(h, "recall");
    }
  }

  private pain(v: Hero | Unit, dt: number) {
    v.slowT -= dt;
    v.stunT -= dt;
    if (v.burnT <= 0) return;
    v.burnT -= dt;
    const tick = Math.floor(v.burnT * 3) !== Math.floor((v.burnT + dt) * 3);
    if (tick) this.hurt(v, v.burn / 3, this.find(v.burnBy) ?? null);
  }

  private tickZones(dt: number) {
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const o = this.zones[i];
      o.t -= dt;
      if ((o.beat -= dt) <= 0) {
        o.beat = 0.25;
        if (o.kind === "well") for (const v of this.foes(o.by.side, o.p, o.r)) this.hurt(v, (o.power / 4) * this.siege(v), o.by);
        else for (const h of this.heroes) if (h.side === o.by.side && !h.dead && flat(h, o.p) < o.r) h.hp = Math.min(h.max, h.hp + o.power / 4);
      }
      if (o.kind === "well") {
        for (const v of this.foes(o.by.side, o.p, o.r + 2)) {
          if (v.t === "work" || (v.t === "hero" && v.seat.who === "human")) continue;
          const d = flat(v, o.p);
          if (d < 0.8) continue;
          v.x += ((o.p.x - v.x) / d) * 4.5 * dt;
          v.z += ((o.p.z - v.z) / d) * 4.5 * dt;
          this.map.push(v, 0.5);
        }
      }
      if (o.t <= 0) this.zones.splice(i, 1);
    }
  }

  private tickWork(w: Work, dt: number) {
    const def = BUILDINGS[w.kind];
    if (w.done < 1) {
      const k = Math.min(1 - w.done, dt / def.time);
      w.done += k;
      w.hp = Math.min(w.max, w.hp + w.max * 0.8 * k);
      return;
    }
    w.calm += dt;
    if (w.calm > 12 && w.kind !== "beacon") w.hp = Math.min(w.max, w.hp + w.max * 0.012 * dt);
    if (!def.rate) return;
    w.hitT -= dt;
    if (w.hitT > 0) return;
    const range = def.range[w.level - 1];
    const eye = { x: w.x, y: w.y + SHAPE[w.kind].h * 0.92, z: w.z };
    const ok = (v: Ent) => !v.dead && v.side !== 2 && flat(v, w) - radius(v) < range && this.map.clear(eye, middle(v), w.id);
    if (!w.target || !ok(w.target)) {
      // Soldiers first: walking under a tower with a wave is safer than alone.
      const list = this.foes(w.side, w, range).filter((v) => v.t !== "work" && v.side !== 2);
      w.target = list.find((v) => v.t === "unit" && ok(v)) ?? list.find(ok) ?? null;
    }
    const v = w.target;
    if (!v) {
      w.hitT = 0.25;
      return;
    }
    w.hitT = def.rate;
    const fly = flat(v, w) / 34;
    const dmg = def.dmg[w.level - 1] * (1 + (GROWTH * 0.8 * this.time) / 60);
    this.fx.push({ f: "orb", a: w.id, b: v.id, p: round(middle(v)), t: fly, c: w.core ? CORES.indexOf(w.core) + 1 : 0 });
    this.after(fly, () => {
      if (w.core === "shock") {
        const more = this.foes(w.side, v, 7).filter((o) => o !== v && o.t !== "work" && o.side !== 2).slice(0, 2);
        if (more.length) this.fx.push({ f: "arc", ids: [v.id, ...more.map((o) => o.id)] });
        for (const o of more) this.hurt(o, dmg * 0.6, w);
      }
      if (w.core === "fire") for (const o of this.foes(w.side, v, 3)) {
        if (o.t === "work" || o.side === 2) continue;
        this.burn(o, w, dmg * 0.14, 3);
        if (o !== v) this.hurt(o, dmg * 0.55, w);
      }
      if (w.core === "frost" && v.t !== "work") this.slow(v, 0.4, 1.6);
      this.hurt(v, dmg, w);
    });
  }

  /** Units by coarse squares, rebuilt every tick, so a crowd does not compare everybody with everybody. */
  private readonly grid = new Map<number, Unit[]>();
  private index() {
    this.grid.clear();
    for (const u of this.units) {
      const key = Math.floor((u.x + 120) / 4) * 100 + Math.floor((u.z + 80) / 4);
      const b = this.grid.get(key);
      if (b) b.push(u);
      else this.grid.set(key, [u]);
    }
  }

  private tickUnit(u: Unit, dt: number) {
    u.stateT += dt;
    if (u.state === ES.spawn) {
      if (u.stateT > 0.6) this.pose(u, ES.idle);
      return;
    }
    this.pain(u, dt);
    if (u.dead) return;
    if (u.stunT > 0) {
      this.pose(u, ES.stun);
      return;
    }
    u.hitT -= dt;
    if ((u.thinkT -= dt) <= 0) {
      u.thinkT = 0.3;
      this.choose(u);
    }
    if (u.target?.dead) u.target = null;
    const v = u.target;
    let goal: { x: number; z: number } | null = null;
    if (v) {
      const d = flat(u, v) - radius(v) - u.def.r * 0.5;
      const face = Math.atan2(v.x - u.x, v.z - u.z);
      if (d <= u.def.range && (u.def.shot === 0 || v.t === "work" || this.map.open(u.x, u.z, v.x, v.z))) {
        u.yaw += wrapAngle(face - u.yaw) * Math.min(1, dt * 9);
        if (u.hitT <= 0) this.attack(u, v);
        else if (u.stateT > 0.5) this.pose(u, ES.idle);
      } else goal = v;
    } else goal = this.march(u);
    if (goal && u.state !== ES.attack && u.state !== ES.slam) this.walk(u, goal, dt);
    else if (u.stateT > (u.type === "ringer" ? 1.7 : 0.45)) this.pose(u, ES.idle);
  }
  private pose(u: Unit, s: EnemyState) {
    if (u.state === s) return;
    u.state = s;
    u.stateT = 0;
  }

  private choose(u: Unit) {
    if (u.side === 2) {
      const far = Math.hypot(u.x - u.home.x, u.z - u.home.z);
      if (u.target && (far > LEASH || (u.target.t === "hero" && flat(u.target, u.home) > LEASH + 6))) {
        u.target = null;
        u.hp = Math.min(u.max, u.hp + u.max * 0.35);
      }
      if (!u.target && far < 5) u.target = this.heroes.find((h) => !h.dead && flat(h, u) < 6) ?? null;
      return;
    }
    const big = u.type === "crab" || u.type === "wick" || u.type === "ringer";
    const list = this.foes(u.side, u, 15).filter((v) => v.side !== 2);
    const near = list.find((v) => v.t !== "work" && flat(v, u) < Math.max(8.5, u.def.range + 1));
    const work = list.find((v) => v.t === "work" && (v.kind !== "beacon" || besieged(this.map, this.lamps.map((l) => l.owner), v.side)));
    // Rams walk past soldiers toward stone.
    u.target = (big ? (work ?? near) : (near ?? work)) ?? null;
  }

  /** Where a soldier without an enemy goes: the first dark or foreign lamp of its road, then the enemy lighthouse. */
  private march(u: Unit): { x: number; z: number } | null {
    if (u.side === 2) return Math.hypot(u.x - u.home.x, u.z - u.home.z) > 1 ? u.home : null;
    for (const id of this.map.road(u.side, u.lane)) {
      if (this.lamps[id].owner === u.side) continue;
      const l = this.map.lamps[id];
      const a = u.id * 2.4;
      const p = { x: l.x + Math.cos(a) * 3.4, z: l.z + Math.sin(a) * 3.4 };
      return flat(u, p) > 1.2 ? p : null;
    }
    const b = this.map.lamps[enemyOf(u.side)];
    return { x: b.x, z: b.z };
  }

  private walk(u: Unit, to: { x: number; z: number }, dt: number) {
    const next = this.map.step(u.x, u.z, to.x, to.z);
    if (!next) {
      this.pose(u, ES.idle);
      return;
    }
    this.pose(u, ES.move);
    const d = flat(u, next) || 1;
    let dx = (next.x - u.x) / d;
    let dz = (next.z - u.z) / d;
    // Neighbours keep a little room between them.
    const cx = Math.floor((u.x + 120) / 4);
    const cz = Math.floor((u.z + 80) / 4);
    for (let i = cx - 1; i <= cx + 1; i++) {
      for (let j = cz - 1; j <= cz + 1; j++) {
        for (const o of this.grid.get(i * 100 + j) ?? []) {
          if (o === u) continue;
          const ox = u.x - o.x;
          const oz = u.z - o.z;
          const l = Math.hypot(ox, oz);
          const min = u.def.r + o.def.r + 0.35;
          if (l > min || l < 1e-3) continue;
          const k = (1 - l / min) * 1.6;
          dx += (ox / l) * k;
          dz += (oz / l) * k;
        }
      }
    }
    const l = Math.hypot(dx, dz) || 1;
    const sp = u.def.speed * (u.slowT > 0 ? 1 - u.slow : 1) * dt;
    u.x += (dx / l) * Math.min(sp, d);
    u.z += (dz / l) * Math.min(sp, d);
    this.map.push(u, 0.45);
    u.y = this.map.height(u.x, u.z) + lift(u.type);
    u.yaw += wrapAngle(Math.atan2(dx, dz) - u.yaw) * Math.min(1, dt * 8);
  }

  private attack(u: Unit, v: Ent) {
    u.hitT = u.def.rate;
    const dmg = u.dmg * (v.t === "work" ? u.def.siege : 1);
    if (u.type === "wick") {
      this.fx.push({ f: "boom", p: round(u), r: 3.2, c: 0xff7a40 });
      for (const o of this.foes(u.side, u, 3.2)) this.hurt(o, u.dmg * (o.t === "work" ? u.def.siege : 1), u);
      if (!u.dead) this.die(u, null);
      return;
    }
    if (u.type === "ringer") {
      this.pose(u, ES.slam);
      const p = { x: u.x + Math.sin(u.yaw) * 4, y: u.y, z: u.z + Math.cos(u.yaw) * 4 };
      this.after(0.9, () => {
        if (u.dead) return;
        this.fx.push({ f: "boom", p: round(p), r: 5, c: 0xff7ad0 });
        for (const o of this.foes(u.side, p, 5)) this.hurt(o, u.dmg * (o.t === "work" ? u.def.siege : 1), u);
      });
      return;
    }
    this.pose(u, u.def.shot ? ES.cast : ES.attack);
    if (!u.def.shot) {
      this.after(0.25, () => {
        if (!u.dead && !v.dead && flat(u, v) - radius(v) < u.def.range + 1.6) this.hurt(v, dmg, u);
      });
      return;
    }
    // A bolt flies where the target stood: a hero on the move steps out of its way.
    const at = middle(v);
    const fly = flat(u, v) / u.def.shot;
    this.fx.push({ f: "orb", a: u.id, b: v.t === "hero" ? 65535 : v.id, p: round(at), t: fly, c: u.type === "mourner" ? 2 : u.side === 2 ? 4 : 0 });
    this.after(fly, () => {
      if (v.t === "hero" && Math.hypot(v.x - at.x, v.z - at.z) > 1.5) return;
      if (u.type === "mourner" && v.t !== "work") this.slow(v, 0.25, 1.2);
      this.hurt(v, dmg, u);
    });
  }

  private tickLamps(dt: number) {
    const owners = this.lamps.map((l) => l.owner);
    this.lamps.forEach((l, id) => {
      const m = this.map.lamps[id];
      l.by = null;
      if (m.home !== null) return;
      const force = [0, 0];
      for (const h of this.heroes) if (!h.dead && flat(h, m) < LAMP_R) force[h.side] += 1 + HANDICAP.capture * this.weak[h.side];
      for (const u of this.units) if (u.side !== 2 && flat(u, m) < LAMP_R) force[u.side] += 0.22;
      if ((force[0] > 0) === (force[1] > 0)) return;
      const team: Team = force[0] > 0 ? 0 : 1;
      if (l.owner === team && l.k === (team === 0 ? -1 : 1)) return;
      if (l.owner !== team) {
        if (!m.near.some((n) => owners[n] === team)) return;
        if (l.owner !== null && this.works.some((w) => w.sector === id && w.side === l.owner)) return;
      }
      l.by = team;
      l.k = clamp(l.k + ((team === 0 ? -1 : 1) * Math.min(3, force[team]) * dt) / CAPTURE_TIME, -1, 1);
      const was = l.owner;
      if (l.owner !== null && l.owner !== team && (team === 0 ? l.k <= 0 : l.k >= 0)) l.owner = null;
      if (l.owner === null && l.k === (team === 0 ? -1 : 1)) {
        l.owner = team;
        for (const h of this.heroes) if (h.side === team && !h.dead && flat(h, m) < LAMP_R + 3) this.gain(h, 40, 35);
      }
      if (was !== l.owner) this.note({ n: "lamp", id, team: l.owner });
    });
  }

  private tickLairs(dt: number) {
    for (const c of this.lairs) {
      if (c.units.length) continue;
      if ((c.wait -= dt) > 0) continue;
      const bell = c.camp.kind === "bell";
      // Only one bell-ringer walks the island at a time, now in one hollow, now in the other.
      if (bell && ((c.camp.z < 0 ? 0 : 1) !== this.bellNext || this.units.some((u) => u.type === "ringer"))) continue;
      const list = CAMPS[c.camp.kind].list;
      c.units = list.map((type, i) => {
        const a = (i / list.length) * Math.PI * 2;
        const r = list.length > 1 ? 2.2 : 0;
        return this.spawn(type, 2, c.camp.x + Math.cos(a) * r, c.camp.z + Math.sin(a) * r, 0, c);
      });
      if (bell) this.note({ n: "bell", team: null });
    }
  }

  private tickDrops(dt: number) {
    this.drops = this.drops.filter((d) => {
      if ((d.t -= dt) <= 0) return false;
      const h = this.heroes.find((o) => !o.dead && o.cores.length < MAX_CORES && flat(o, d) < 2.4);
      if (!h) return true;
      h.cores.push(d.core);
      return false;
    });
  }

  // --- reports --------------------------------------------------------------

  note(note: Note, to?: number) {
    this.emit({ k: "note", note }, to);
  }
  private flushFx() {
    if (this.fx.length) this.emit({ k: "fx", list: this.fx.splice(0, 400) });
    for (const [slot, m] of this.hits) this.emit({ k: "hit", list: [...m].map(([id, o]) => [id, Math.round(o.dmg), o.head]) }, slot);
    this.hits.clear();
  }

  hud(h: Hero): ArenaHud {
    const r = (v: number) => Math.round(v * 10) / 10;
    return {
      k: "hud", brass: Math.floor(this.brass[h.side]), income: r(this.income(h.side) * 60), sparks: Math.floor(h.sparks), level: h.level, xp: Math.floor(h.xp), next: h.level >= MAX_LEVEL ? 0 : xpFor(h.level),
      points: h.points, ranks: h.ranks, stats: h.stats, cores: h.cores, infuse: h.infuse, cd: { q: r(h.cd.q), e: r(h.cd.e), v: r(h.cd.v) }, respawn: h.dead ? Math.max(0.1, r(h.respawn)) : 0,
      recall: r(Math.max(0, h.recall)), rate: this.rate(h), haste: this.haste(h), shop: this.inShop(h),
      drops: this.drops.map((d) => [d.id, CORES.indexOf(d.core), r(d.x), r(d.z)]), camps: this.lairs.map((c) => [c.camp.id, c.units.length ? 1 : 0]), scores: this.heroes.map((o) => o.score),
    };
  }

  snapshot(): ArenaSnap {
    return {
      time: this.time,
      heroes: this.heroes.map((h) => ({
        slot: h.id, x: h.x, y: h.y, z: h.z, vx: h.vx, vz: h.vz, yaw: h.yaw, pitch: h.pitch, hp: h.hp, max: h.max, shield: h.shield, level: h.level, core: h.infuse?.core ?? null,
        flags: (h.flags & (HF.ground | HF.slide | HF.arm2)) | (h.dead ? HF.dead : 0) | (h.stunT > 0 ? HF.stun : 0) | (h.slowT > 0 ? HF.slow : 0) | (h.burnT > 0 ? HF.burn : 0) | (h.recall > 0 ? HF.recall : 0),
      })),
      units: this.units.slice(0, 250).map((u) => ({
        id: u.id, type: u.type, side: u.side, elite: u.elite, x: u.x, y: u.y, z: u.z, yaw: u.yaw, hp: u.hp / u.max, state: u.state,
        status: (u.burnT > 0 ? SF.burn : 0) | (u.slowT > 0 ? SF.chill : 0) | (u.elite ? SF.elite : 0),
      })),
      works: this.works.map((w): WorkSnap => ({ id: w.id, kind: w.kind, team: w.side, level: w.level, at: w.at, hp: w.hp / w.max, done: w.done, core: w.core })),
      lamps: this.lamps.map((l): LampSnap => ({ ...l })),
    };
  }
}
export type { ClassId };
