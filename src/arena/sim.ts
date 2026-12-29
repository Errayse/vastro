import { clamp, wrapAngle, type V3 } from "../game/core/util";
import type { ClassId } from "../game/data/classes";
import { ENEMIES, type EnemyId } from "../game/data/enemies";
import { ES, SF, type EnemyState } from "../game/sim/protocol";
import { Bots } from "./bots";
import {
  ABILITY_KEYS, ARMS, BARRACKS_WAVE, BOSS_ACT, BRASS, BUILDINGS, CAMPS, CAPTURE_TIME, COMBO_TIME, CORE_WAVE, CORES, DARK_TIME, DASH_CD, falloff, FIRST_WAVE, GROWTH, GUARD, GUN_SIEGE, GUNS,
  HANDICAP, HERO_H, HERO_R, HEROES, isBoss, LAMP_R, LANE_WAVE, LAST_HOUR, LEASH, LEVEL_DMG, MAX_CORES, MAX_INFUSE, MAX_LEVEL, PARRY, RANKS, RECALL_TIME, respawnTime,
  SKILL_DEFS, SKILL_LEVELS, SNAP_HZ, SOLDIER_CAP, SPARKS, SPELL_DEFS, STEADY, TICK, UNITS, WAVE_EVERY, WEAPON_RANK, WINGS, xpFor,
  type AbilityDef, type AbilityKey, type ArmDef, type BuildingId, type CampId, type Core, type RankKey, type Side, type SkillKind, type SpellKind, type Team, type UnitDef,
} from "./data";
import {
  ACTIVE, buyProblem, deal, gunOf, ITEMS, noMods, RESALE, RUNE_EVERY, RUNE_FIRST, RUNE_IDS, RUNE_INFO, sumMods, TALENT_LEVELS, TRAM, worth,
  type ItemId, type Mods, type RuneId, type Seller,
} from "./gear";
import { ArenaMap, CLIFF_Y, enemyOf, HALF_X, HALF_Z, SHAPE, type Camp } from "./map";
import { GUN_IDS, HF, type ArenaHud, type ArenaSnap, type ClientMsg, type Fx, type HeroState, type HostMsg, type LampSnap, type Note, type Score, type Seat, type WorkSnap } from "./protocol";
import { besieged, placeProblem, upProblem } from "./rules";
import { RUNES, TRAM_STOPS } from "./terrain";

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
  items: ItemId[];
  talents: (0 | 1)[];
  /** What the items and the talents add up to. */
  mods: Mods;
  /** Seconds until a thing works again. */
  itemCd: Partial<Record<ItemId, number>>;
  cores: Core[];
  infuse: { core: Core; n: number } | null;
  cd: Record<AbilityKey, number>;
  dashT: number;
  /** Swings the host still allows: refills with the pace of the blade. */
  swings: number;
  /** Place in the series of three and the time of the last swing. */
  step: number;
  swungAt: number;
  /** Swings that have hit somebody. */
  landed: number;
  /** Seconds while the first blow after a dash is stronger. */
  rushT: number;
  /** Time left to answer a parried blow with double force, for any hero. */
  answerT: number;
  guard: boolean;
  /** Shots the host still allows and hits that arrows in flight may bring. */
  ammo: number;
  bolts: number;
  guardAt: number;
  stamina: number;
  /** Seconds while a new stun does not take hold. */
  steadyT: number;
  rune: { id: RuneId; t: number } | null;
  hornT: number;
  flaskT: number;
  heat: number;
  heatT: number;
  barrageT: number;
  charged: number;
  recall: number;
  /** Metres the hero may still move this moment. */
  stride: number;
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
  /** Blows a boss has struck: they come in turn. */
  beat: number;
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
  /** Who comes next: the two pits change their masters. */
  kind: CampId;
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
  kind: "well" | "dome" | "lava";
  by: Hero;
  p: V3;
  r: number;
  t: number;
  power: number;
  beat: number;
}
/** What a blow is made of: a raised blade holds back steel and bolts, but not magic. */
type How = "blade" | "bolt" | "magic";
export type Emit = (m: HostMsg, to?: number) => void;

const round = (p: V3): [number, number, number] => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100, Math.round(p.z * 100) / 100];
const flat = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
/** Models that float are drawn from their middle. */
export const lift = (type: EnemyId) => (type === "eclipse" ? 4.2 : type === "mothqueen" ? 2.2 : ENEMIES[type].flying ? 1.5 : 0);
/** Bosses: nothing stuns or drags them. */
const BIG: ReadonlySet<EnemyId> = new Set(["ringer", "mothqueen", "eclipse"]);
/** The order of camps on the wire. */
export const CAMP_IDS = Object.keys(CAMPS) as CampId[];
/** Blades are made for flesh, stone takes less. */
const SIEGE = 0.8;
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
  /** Seconds of wings and of darkness for each team. */
  readonly wings: [number, number] = [0, 0];
  readonly dark: [number, number] = [0, 0];
  /** Gifts of the river that lie there now. */
  readonly runes: (RuneId | null)[] = RUNES.map(() => null);
  private runeT = RUNE_FIRST;
  /** At which stop the night tram stands, or -1, and seconds until that changes. */
  tram = { at: -1, t: TRAM.first as number };
  private lastStop = 1;
  /** Circles where a blow is about to fall, for heroes of the computer to step out of. */
  dangers: { x: number; z: number; r: number; until: number; side: Side; id: number }[] = [];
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
    this.lairs = this.map.camps.map((camp) => ({ camp, kind: camp.kind, units: [], wait: CAMPS[camp.kind].first, done: 0 }));
    this.heroes = seats.map((s) => this.newHero(s));
    for (const h of this.heroes) this.place(h, "spawn");
    this.bots = new Bots(this);
  }

  // --- heroes ---------------------------------------------------------------

  private newHero(seat: Seat): Hero {
    const h: Hero = {
      t: "hero", id: seat.slot, side: seat.team, seat, x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, flags: HF.ground, epoch: 0, hp: 1, max: 1, shield: 0, dead: false, respawn: 0,
      level: 1, xp: 0, points: 1, sparks: SPARKS.start, ranks: { q: 0, e: 0, v: 0, w: 0 }, items: [], talents: [], mods: noMods(), itemCd: {}, cores: [], infuse: null,
      cd: { q: 0, e: 0, v: 0 }, dashT: 0, swings: 2, step: 0, swungAt: -9, landed: 0, rushT: 0, answerT: 0, guard: false, ammo: 1, bolts: 0, guardAt: -9, stamina: GUARD.full, steadyT: 0, rune: null, hornT: 0, flaskT: 0, heat: 0, heatT: 0, barrageT: 0, charged: 0, recall: 0, stride: 10, firm: { x: 0, z: 0 }, calm: 9, hurtBy: new Map(),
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
    return Math.round((d.hp + d.hpUp * (h.level - 1) + h.mods.hp) * (1 + HANDICAP.hp * this.weak[h.side]));
  }
  private regen(h: Hero) {
    return HEROES[h.seat.cls].regen + 0.35 * h.level + h.mods.regen;
  }
  /** Whether the hero has taken this side at this level of talents. */
  has(h: Hero, cls: ClassId, tier: number, side: 0 | 1) {
    return h.seat.cls === cls && h.talents[tier] === side;
  }
  private rune(h: Hero, id: RuneId) {
    return h.rune?.id === id;
  }
  private fury(h: Hero) {
    return (this.rune(h, "rage") ? 0.6 : 0) + (h.hornT > 0 ? 0.25 : 0) + (this.has(h, "stoker", 2, 1) && h.hp < h.max / 2 ? 0.4 : 0);
  }
  power(h: Hero) {
    return (1 + LEVEL_DMG * (h.level - 1)) * (1 + WEAPON_RANK * h.ranks.w + h.mods.dmg + this.fury(h)) * (1 + HANDICAP.dmg * this.weak[h.side]);
  }
  private magic(h: Hero) {
    return (1 + h.mods.spell + this.fury(h)) * (1 + HANDICAP.dmg * this.weak[h.side]);
  }
  rate(h: Hero) {
    return 1 + h.mods.rate + (h.seat.cls === "gunner" ? h.heat * 0.03 : 0) + (h.barrageT > 0 ? SKILL_DEFS.gunner.power[h.ranks.v - 1] ?? 0 : 0);
  }
  haste(h: Hero) {
    const more = h.mods.speed + (this.rune(h, "swift") ? 0.35 : 0) + (h.hornT > 0 ? 0.25 : 0) + (this.wings[h.side] > 0 ? WINGS.speed : 0);
    return HEROES[h.seat.cls].speed * (1 + more) * (h.slowT > 0 ? 1 - h.slow : 1) * (h.barrageT > 0 ? 1.08 : 1);
  }
  dashCd(h: Hero) {
    return DASH_CD * (h.items.includes("boots") ? 0.67 : 1) * (this.has(h, "runner", 0, 1) ? 0.5 : 1);
  }
  jumps(h: Hero) {
    return HEROES[h.seat.cls].jumps + (h.items.includes("feather") ? 1 : 0) + (this.wings[h.side] > 0 ? 1 : 0);
  }
  ability(h: Hero, a: AbilityKey): AbilityDef {
    return a === "v" ? SKILL_DEFS[h.seat.cls] : SPELL_DEFS[HEROES[h.seat.cls][a]];
  }
  /** Who trades beside the hero: 1 the shop at home, 2 a trader in the woods, 3 the night tram. */
  shopAt(h: Hero): 0 | Seller {
    if (h.dead) return 1;
    if (this.tram.at >= 0 && Math.hypot(TRAM_STOPS[this.tram.at][0] - h.x, TRAM_STOPS[this.tram.at][1] - h.z) < 9) return 3;
    const t = this.map.traders.find((q) => (q.team === null || q.team === h.side) && flat(q, h) < 6.5);
    if (t) return t.team === null ? 2 : 1;
    return this.works.some((w) => w.side === h.side && w.done >= 1 && ((w.kind === "beacon" && flat(w, h) < 15) || (w.kind === "forge" && flat(w, h) < 9))) ? 1 : 0;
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
    h.flags = s.flags & (HF.ground | HF.slide | HF.wind | HF.gun);
    this.raise(h, (s.flags & HF.guard) > 0);
  }
  /** Lifts the blade to guard or lets it down; a guard raised just in time turns the blow back. */
  raise(h: Hero, on: boolean) {
    if (on === h.guard) return;
    if (on && (h.dead || h.stunT > 0 || h.stamina < 12)) return;
    if (on) h.guardAt = this.time - h.guardAt > PARRY.again ? this.time : this.time - PARRY.window;
    h.guard = on;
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
        this.shot(h, m.e, m.hits, m.draw);
        return;
      case "swing":
        this.swing(h, m.heavy === 1, m.hits);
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
        no(this.buy(h, m.item));
        this.report(h);
        return;
      case "sell":
        no(this.sell(h, m.i));
        this.report(h);
        return;
      case "talent":
        this.learn(h, m.side);
        this.report(h);
        return;
      case "use":
        no(this.use(h));
        return;
      case "rank":
        this.rank(h, m.key);
        this.report(h);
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

  /** Hits are found on the attacker's screen; the host checks that they were possible and counts the damage. */
  swing(h: Hero, heavy: boolean, ids: readonly number[]) {
    const def: ArmDef = ARMS[HEROES[h.seat.cls].arm];
    if (h.dead || h.stunT > 0) return;
    // A held blow needs the time to be held; quick ones come at the pace of the blade.
    if (heavy ? (this.time - h.swungAt) * this.rate(h) < def.heavy.time * 0.75 : h.swings < 1) return;
    h.swings = heavy ? 0 : h.swings - 1;
    h.step = heavy || this.time - h.swungAt > COMBO_TIME + def.gap ? 0 : (h.step + 1) % 3;
    h.swungAt = this.time;
    h.recall = 0;
    this.fx.push({ f: "swing", s: h.id, step: h.step, heavy: heavy ? 1 : 0 });
    const cls = h.seat.cls;
    const third = !heavy && h.step === 2;
    const reach = (heavy ? def.heavy.range : def.range) * (1 + h.mods.reach) + 1.5;
    let base = def.dmg * (heavy ? def.heavy.mul : def.combo[h.step]);
    if (cls === "runner" && h.rushT > 0) base *= this.has(h, "runner", 0, 0) ? 3 : 2;
    else if (h.answerT > 0) base *= 2;
    const crush = cls === "stoker" && third ? 1 : cls === "gunner" && heavy ? 0.5 : 0;
    const hit: Ent[] = [];
    for (const id of new Set(ids)) {
      if (hit.length >= def.most) break;
      const v = this.find(id);
      if (!v || v.dead || v.side === h.side || flat(h, v) - radius(v) > reach || Math.abs(v.y - h.y) > (v.t === "hero" ? 5 : 9)) continue;
      const off = Math.abs(wrapAngle(Math.atan2(v.x - h.x, v.z - h.z) - h.yaw));
      if (flat(h, v) > radius(v) + 1 && off > def.arc + 0.6 + Math.atan2(radius(v), flat(h, v))) continue;
      if (this.sees(h, v)) hit.push(v);
    }
    if (!hit.length) return;
    h.rushT = 0;
    h.answerT = 0;
    h.landed++;
    for (const v of hit) {
      this.strike(h, v, base, crush);
      if (v.t === "work" || v.dead) continue;
      if (heavy && def.heavy.stun > 0) this.stun(v, def.heavy.stun);
      if (cls === "stargazer" && heavy) this.drag(v, h, 3);
    }
    const first = hit[0];
    if (cls === "gunner" && third) {
      const wide = this.has(h, "gunner", 0, 0) ? 2 : 1;
      const r = 2.4 * (wide > 1 ? 1.7 : 1);
      this.fx.push({ f: "boom", p: round(middle(first)), r, c: 0xffa040 });
      for (const v of this.foes(h.side, first, r)) {
        this.spell(h, v, (18 + h.level * 5) * wide * this.siege(v));
        if (v.t !== "work") this.burn(v, h, 8 + h.level, 2.5);
      }
    }
    if (cls === "stargazer") for (const a of ABILITY_KEYS) h.cd[a] = Math.max(0, h.cd[a] - 0.18 * hit.length);
    if (h.items.includes("storm") && h.landed % 4 === 0) {
      const near = this.foes(h.side, first, 7).filter((o) => o.t !== "work" && !hit.includes(o)).slice(0, 3);
      if (near.length) this.fx.push({ f: "arc", ids: [first.id, ...near.map((o) => o.id)] });
      for (const o of near) this.hurt(o, 30 + h.level * 5, h);
    }
  }

  /** The gun from the traders. A slow arrow is reported twice: when it leaves and, without a trace, for each target it meets. */
  shot(h: Hero, ends: [number, number, number][], claims: [number, number, 0 | 1][], draw: number) {
    const id = gunOf(h.items);
    if (!id) return;
    const def = GUNS[id];
    if (def.kind === "bolt" && !ends.length) {
      if (h.bolts < 1 || !claims.length) return;
      h.bolts--;
      claims = claims.slice(0, 1);
    } else {
      if (h.dead || h.stunT > 0 || h.guard || h.ammo < 1) return;
      h.ammo--;
      h.recall = 0;
      if (def.kind === "bolt") h.bolts = Math.min(h.bolts + def.pierce + 1, (def.pierce + 1) * 6);
    }
    if (ends.length) this.fx.push({ f: "shot", s: h.id, g: GUN_IDS.indexOf(id), e: ends.slice(0, def.pellets) });
    const drawn = def.kind === "bolt" ? 0.3 + 0.7 * draw : 1;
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
      const dmg = def.dmg * got * drawn * falloff(def, dist) * (head ? def.head : 1) * this.power(h) * (v.t === "work" ? GUN_SIEGE : 1);
      this.hurt(v, dmg, h, "bolt", 0, head === 1);
    }
  }

  /** Pulls somebody toward a point as far as the ground lets it. */
  private drag(v: Hero | Unit, to: { x: number; z: number }, by: number) {
    if (v.t === "unit" && BIG.has(v.type)) return;
    if (v.t === "hero" && v.seat.who === "human") {
      this.slow(v, 0.45, 1.2);
      return;
    }
    const d = flat(v, to);
    const k = Math.min(by, d - 1.6);
    if (k <= 0) return;
    const x = v.x + ((to.x - v.x) / d) * k;
    const z = v.z + ((to.z - v.z) / d) * k;
    if (!this.map.open(v.x, v.z, x, z)) return;
    v.x = x;
    v.z = z;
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

  /** One hit of the blade with everything that rides on it. */
  strike(h: Hero, v: Ent, base: number, crush = 0) {
    let dmg = base * this.power(h);
    if (h.charged > 0) {
      dmg *= 1.4;
      h.charged--;
    }
    if (v.t === "work") dmg *= SIEGE * (1 + h.mods.siege);
    h.heat = Math.min(this.has(h, "gunner", 0, 1) ? 20 : 10, h.heat + 1);
    h.heatT = 2.5;
    const inf = h.infuse;
    if (v.t !== "work") {
      if (h.barrageT > 0) this.burn(v, h, 9 + h.level, 2.5);
      if (h.items.includes("ember")) this.burn(v, h, 10 + h.level * 1.5, 3);
      if (inf?.core === "fire") this.burn(v, h, 5 + inf.n * 6 + h.level, 3);
      if (inf?.core === "frost") this.slow(v, 0.12 + inf.n * 0.08, 1.4);
      if (h.items.includes("thorn")) this.slow(v, 0.25, 1.2);
    }
    const done = this.hurt(v, dmg, h, "blade", crush);
    const leech = h.mods.leech + (h.barrageT > 0 && this.has(h, "gunner", 3, 1) ? 0.35 : 0);
    if (leech > 0) this.mend(h, done * leech * (v.t === "hero" ? 1 : 0.5));
    if (inf?.core === "shock" && Math.random() < Math.min(0.6, base / 90)) {
      const next = this.foes(h.side, v, 7).find((o) => o !== v && o.t !== "work");
      if (next) {
        this.fx.push({ f: "arc", ids: [v.id, next.id] });
        this.hurt(next, 14 + inf.n * 14 + h.level * 2, h);
      }
    }
  }
  /** A hit of an ability. */
  private spell(h: Hero, v: Ent, dmg: number) {
    const done = this.hurt(v, dmg, h);
    if (this.has(h, "stargazer", 2, 0)) this.mend(h, done * 0.2);
  }
  private mend(h: Hero, hp: number) {
    if (!h.dead) h.hp = Math.min(h.max, h.hp + hp);
  }

  dash(h: Hero) {
    if (h.dead || h.dashT > 0) return;
    h.dashT = this.dashCd(h) * 0.4;
    h.stride += 6;
    h.rushT = 1;
    if (h.seat.cls !== "stoker") return;
    this.later.push({ t: 0.14, f: () => {
      const big = this.has(h, "stoker", 0, 0) ? 2 : 1;
      for (const v of this.foes(h.side, h, 2.8 * (big > 1 ? 1.7 : 1))) {
        this.hurt(v, (34 + h.level * 6) * big, h);
        if (v.t !== "work") this.stun(v, 0.45);
      }
    } });
  }

  /** Share of the usual wait for abilities. */
  wait(h: Hero) {
    return (1 - h.mods.cdr) * (this.rune(h, "mind") ? 0.5 : 1);
  }
  private lava(h: Hero, p: V3, r: number, power: number) {
    this.zones.push({ kind: "lava", by: h, p, r, t: 5, power, beat: 0 });
    this.fx.push({ f: "pool", p: round(p), r, t: 5, c: 0xff7a30 });
  }

  cast(h: Hero, a: AbilityKey, aim: V3): boolean {
    const rank = h.ranks[a];
    if (h.dead || rank < 1 || h.cd[a] > 0 || h.stunT > 0) return false;
    const def = this.ability(h, a);
    const kind: SpellKind | SkillKind = a === "v" ? h.seat.cls : HEROES[h.seat.cls][a];
    const power = def.power[rank - 1] * this.magic(h);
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
        if (this.has(h, "stoker", 1, 0)) this.after(fly, () => this.lava(h, p, def.radius * 0.8, power * 0.22));
        if (this.has(h, "gunner", 1, 0)) this.after(0.4, () => show(def.radius, fly));
        for (const wait of this.has(h, "gunner", 1, 0) ? [0, 0.4] : [0]) this.after(fly + wait, () => {
          for (const v of near(def.radius)) {
            this.spell(h, v, power * this.siege(v));
            if (v.t !== "work") this.burn(v, h, power * 0.1, 3);
          }
        });
        break;
      }
      case "frost":
        show(def.radius, 0.4);
        for (const v of near(def.radius)) {
          this.spell(h, v, power * this.siege(v));
          if (v.t === "work") continue;
          this.slow(v, 0.5, 2.6);
          if (this.has(h, "runner", 1, 0)) this.stun(v, 1);
        }
        break;
      case "chain": {
        const ids: Ent[] = [];
        const more = this.has(h, "gunner", 1, 1) || this.has(h, "runner", 1, 1) ? 4 : 0;
        let at: V3 = p;
        for (let i = 0; i < 3 + rank + more; i++) {
          const v = near(i ? 9 : def.radius, at).find((o) => !ids.includes(o));
          if (!v) break;
          ids.push(v);
          at = v;
        }
        if (!ids.length) return false;
        show(def.radius, 0, ids.map((v) => v.id));
        ids.forEach((v, i) => this.spell(h, v, power * 0.88 ** i * this.siege(v)));
        break;
      }
      case "swarm": {
        const v = near(def.radius);
        if (!v.length) return false;
        const to = Array.from({ length: this.has(h, "stargazer", 1, 1) ? 12 : 6 }, (_, i) => v[i % v.length]);
        show(def.radius, 0.55, to.map((o) => o.id));
        this.after(0.55, () => to.forEach((o) => this.spell(h, o, power * this.siege(o))));
        break;
      }
      case "well":
      case "dome": {
        const big = this.has(h, "stargazer", 1, 0) || this.has(h, "stoker", 1, 1);
        const r = def.radius * (big ? 1.45 : 1);
        const t = kind === "well" ? (big ? 5 : 3) : big ? 9 : 6;
        show(r, t);
        this.zones.push({ kind, by: h, p, r, t, power, beat: 0 });
        break;
      }
      case "gunner":
        h.barrageT = this.has(h, "gunner", 3, 0) ? 10 : 6;
        show(0, h.barrageT);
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
          for (const v of list) {
            this.spell(h, v, power * this.siege(v));
            if (v.t !== "work" && this.has(h, "runner", 3, 1)) this.stun(v, 1.2);
          }
          h.rushT = 1;
          if (h.seat.who === "bot") this.shove(h, dx * def.reach, dz * def.reach);
        });
        break;
      }
      case "stoker": {
        h.stride += 12;
        const wide = def.radius * (this.has(h, "stoker", 3, 0) ? 1.5 : 1);
        show(wide, 0.9);
        if (h.seat.who === "bot") {
          const l = Math.max(1, d);
          this.shove(h, ((aim.x - h.x) / l) * Math.min(d, 9), ((aim.z - h.z) / l) * Math.min(d, 9));
        }
        this.after(0.9, () => {
          if (h.dead) return;
          const list = near(wide, h);
          this.fx.push({ f: "boom", p: round(h), r: wide, c: 0xffc860 });
          for (const v of list) {
            this.spell(h, v, power * this.siege(v));
            if (v.t !== "work") this.stun(v, this.has(h, "stoker", 3, 0) ? 1.8 : 0.9);
          }
          const k = this.has(h, "stoker", 3, 1) ? 3 : 1;
          h.shield = Math.min(h.max * 0.6 * Math.sqrt(k), h.shield + (60 + list.length * (35 + 15 * rank)) * k);
        });
        break;
      }
      case "stargazer": {
        const v = near(def.radius).slice(0, 5);
        if (!v.length) return false;
        const fall = (list: Ent[]) => list.forEach((o) => {
          this.spell(h, o, power * this.siege(o));
          if (o.t !== "work" && this.has(h, "stargazer", 3, 1)) this.stun(o, 1.2);
        });
        show(def.radius, 0.8, v.map((o) => o.id));
        if (this.has(h, "stargazer", 3, 0)) this.after(1, () => {
          const again = near(def.radius).slice(0, 5);
          if (!again.length) return;
          show(def.radius, 0.8, again.map((o) => o.id));
          this.after(0.8, () => fall(again));
        });
        this.after(0.8, () => fall(v));
        break;
      }
    }
    h.cd[a] = def.cd[rank - 1] * this.wait(h) * (a === "v" && this.has(h, "runner", 3, 0) ? 0.5 : 1);
    h.recall = 0;
    if (h.seat.cls === "stargazer") h.charged = this.has(h, "stargazer", 0, 1) ? 6 : 3;
    return true;
  }
  private siege(v: Ent) {
    return v.t === "work" ? 0.45 : 1;
  }
  private after(t: number, f: () => void) {
    this.later.push({ t, f });
  }
  /** Moves a hero of the computer through open ground. */
  shove(h: Hero, dx: number, dz: number) {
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

  buy(h: Hero, id: ItemId): string | null {
    const why = buyProblem(id, h.items, h.sparks, this.shopAt(h), this.time);
    if (why) return why;
    const o = deal(id, h.items);
    h.sparks -= o.cost;
    h.items = o.bag;
    this.refresh(h);
    return null;
  }
  sell(h: Hero, i: number): string | null {
    const id = h.items[i];
    if (!id) return null;
    if (!this.shopAt(h)) return "Продать можно у любого торговца";
    h.items = h.items.filter((_, k) => k !== i);
    h.sparks += Math.round(worth(id) * RESALE);
    this.refresh(h);
    return null;
  }
  /** One of two talents at levels 5, 10, 15 and 20. */
  learn(h: Hero, side: 0 | 1): boolean {
    const need = TALENT_LEVELS[h.talents.length];
    if (need === undefined || h.level < need) return false;
    h.talents = [...h.talents, side];
    this.refresh(h);
    return true;
  }
  /** The first carried thing that works by a key and is ready. */
  private ready(h: Hero): { id: ItemId; cd: number } | null {
    const own = ACTIVE.filter((id) => h.items.includes(id)).map((id) => ({ id, cd: h.itemCd[id] ?? 0 }));
    return own.length ? own.reduce((a, b) => (b.cd < a.cd ? b : a)) : null;
  }
  use(h: Hero): string | null {
    const o = this.ready(h);
    if (!o) return "Такие вещи продают торговцы в лесу и ночной трамвай";
    if (h.dead || h.stunT > 0) return null;
    if (o.cd > 0) return `${ITEMS[o.id].name}: ещё ${Math.ceil(o.cd)} с`;
    h.itemCd[o.id] = ITEMS[o.id].cd ?? 60;
    if (o.id === "flask") h.flaskT = 4;
    if (o.id === "chrono") for (const a of ABILITY_KEYS) h.cd[a] = 0;
    if (o.id === "horn") for (const m of this.heroes) if (m.side === h.side && !m.dead && flat(m, h) < 16) m.hornT = 7;
    this.fx.push({ f: "pool", p: round(h), r: o.id === "horn" ? 16 : 3, t: o.id === "flask" ? 4 : 1.2, c: o.id === "flask" ? 0x8dffc4 : o.id === "horn" ? 0xffd27a : 0xd49bff });
    return null;
  }
  rank(h: Hero, key: RankKey): boolean {
    if (h.points < 1 || h.ranks[key] >= RANKS[key]) return false;
    if (key === "v" && h.level < SKILL_LEVELS[h.ranks.v]) return false;
    h.points--;
    h.ranks[key]++;
    return true;
  }
  private refresh(h: Hero) {
    h.mods = sumMods(h.seat.cls, h.items, h.talents);
    this.grow(h);
  }
  private grow(h: Hero) {
    const max = this.maxHp(h);
    h.hp = Math.max(1, h.hp + max - h.max);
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
    if (by.t === "hero" && this.has(by, "gunner", 2, 0)) dps *= 2;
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
    if (v.dead || (v.t === "unit" && BIG.has(v.type))) return;
    if (v.t === "hero") {
      if (v.steadyT > 0) return;
      v.steadyT = t + STEADY;
      v.guard = false;
    }
    v.stunT = Math.max(v.stunT, t);
  }

  private inDome(v: Ent, by: Ent | null) {
    return this.zones.some((o) => o.kind === "dome" && o.by.side === v.side && flat(o.p, v) < o.r && !(by && flat(o.p, by) < o.r));
  }

  hurt(v: Ent, amount: number, by: Ent | null, how: How = "magic", crush = 0, head = false): number {
    if (v.dead || this.winner !== null) return 0;
    const slot = by?.t === "hero" ? by.id : -1;
    let dmg = amount;
    if (v.t === "work") {
      if (v.kind === "beacon" && !besieged(this.map, this.lamps.map((l) => l.owner), v.side)) {
        if (slot >= 0) this.tell(slot, v.id, 0, 0);
        return 0;
      }
      v.calm = 0;
      if (by?.t === "hero") by.score.siege += Math.round(Math.min(dmg, v.hp));
    } else if (this.inDome(v, by)) dmg *= 0.5;
    if (v.t === "hero") {
      if (v.guard && by && how !== "magic") dmg = this.parried(v, by, dmg, how, crush);
      dmg *= 1 - v.mods.armor;
    }
    if (v.t === "unit" && v.type === "crab" && by?.t === "hero" && Math.cos(wrapAngle(Math.atan2(by.x - v.x, by.z - v.z) - v.yaw)) > 0.4) dmg *= 0.7;
    if (slot >= 0) this.tell(slot, v.id, dmg, head || crush > 0 || (v.t !== "work" && how === "blade" && by?.t === "hero" && by.step === 2) ? 1 : 0);
    const dealt = Math.min(dmg, v.hp);
    if (v.t === "hero") {
      if (dmg <= 0) return 0;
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
    }
    v.hp -= dmg;
    if (v.hp <= 0) this.die(v, by);
    return dealt;
  }
  /** What is left of a blow that meets a raised blade. */
  private parried(v: Hero, by: Ent, dmg: number, how: How, crush: number): number {
    if (Math.abs(wrapAngle(Math.atan2(by.x - v.x, by.z - v.z) - v.yaw)) > GUARD.arc) return dmg;
    if (this.time - v.guardAt < PARRY.window) {
      this.fx.push({ f: "block", id: v.id, c: 1 });
      if (how === "blade" && by.t !== "work") this.stun(by, by.t === "hero" ? PARRY.stun : PARRY.unit);
      if (this.has(v, "stoker", 0, 1)) this.mend(v, v.max * 0.12);
      // The answer to a parried blow comes faster and harder.
      v.swings = 2;
      v.rushT = Math.max(v.rushT, 1);
      v.answerT = 1;
      return 0;
    }
    v.stamina -= dmg * (GUARD.tire / (1 + v.mods.guard));
    if (crush >= 1 || v.stamina <= 0) {
      v.stamina = 0;
      v.guard = false;
      this.fx.push({ f: "block", id: v.id, c: 2 });
      this.stun(v, GUARD.broken);
      return dmg;
    }
    this.fx.push({ f: "block", id: v.id, c: 0 });
    const held = dmg * GUARD.cut * (1 - crush);
    if (v.items.includes("mirror") && by.t !== "work") this.hurt(by, held * 0.33, v);
    return dmg - held;
  }
  /** Collects the numbers a shooter sees; they leave once per snapshot. */
  private tell(slot: number, id: number, dmg: number, head: number) {
    let m = this.hits.get(slot);
    if (!m) this.hits.set(slot, (m = new Map()));
    const o = m.get(id);
    m.set(id, { dmg: (o?.dmg ?? 0) + dmg, head: Math.max(o?.head ?? 0, head) });
  }

  private die(v: Ent, by: Ent | null) {
    if (v.t === "hero" && v.items.includes("candle") && !((v.itemCd.candle ?? 0) > 0)) {
      v.itemCd.candle = ITEMS.candle.cd;
      v.hp = v.max / 2;
      v.burnT = v.stunT = 0;
      v.steadyT = 2;
      this.note({ n: "candle", slot: v.id });
      this.fx.push({ f: "pool", p: round(v), r: 4, t: 1.5, c: 0xffd98a });
      return;
    }
    v.dead = true;
    v.hp = 0;
    const slot = by?.t === "hero" ? by.id : -1;
    if (v.t === "hero") {
      v.score.deaths++;
      v.respawn = respawnTime(v.level, this.time) * (1 - HANDICAP.respawn * this.weak[v.side]);
      v.shield = v.recall = v.burnT = v.stunT = v.slowT = v.barrageT = v.hornT = v.flaskT = 0;
      v.rune = null;
      v.guard = false;
      // A burn or a soldier may finish it, but the kill belongs to whoever fought last.
      const last = [...v.hurtBy].filter(([, t]) => this.time - t < 9).sort((a, b) => b[1] - a[1]);
      const killer = slot >= 0 ? slot : (last[0]?.[0] ?? -1);
      for (const [s] of last) {
        const o = this.hero(s);
        if (!o) continue;
        if (s === killer) {
          o.score.kills++;
          if (this.has(o, "runner", 2, 0)) {
            o.dashT = 0;
            for (const a of ABILITY_KEYS) o.cd[a] = 0;
          }
        }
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
    const info = CAMPS[c.kind];
    c.units = [];
    c.wait = info.again;
    if (isBoss(c.kind)) this.units.forEach((u) => { if (u.side === 2 && !u.camp && flat(u, c.camp) < 40) u.dead = true; });
    if (side === null) return;
    this.brass[side] += info.brass;
    if (info.core) this.drop(info.core, c.camp.x, c.camp.z);
    this.note({ n: "camp", team: side, kind: c.kind, brass: info.brass });
    if (!isBoss(c.kind)) return;
    for (const h of this.heroes) if (h.side === side && !near.includes(h)) this.gain(h, 120, 120);
    if (c.kind === "bell") {
      const u = this.spawn("ringer", side, c.camp.x, c.camp.z, 1);
      u.hp = u.max *= 0.75;
    } else if (c.kind === "queen") this.wings[side] = WINGS.time;
    else this.dark[enemyOf(side)] = DARK_TIME;
    this.note({ n: "boss", kind: c.kind, team: side });
    if (c.kind !== "eclipse") c.kind = c.kind === "bell" ? "queen" : "bell";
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
      state: ES.spawn, stateT: 0, hitT: 0.4, thinkT: Math.random() * 0.3, target: null, lane, camp, home: { x, z }, hurtBy: new Map(), beat: 0, ...painless(),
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
    this.map.budget = 2;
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
    this.tickGifts(dt);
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
      for (const h of this.heroes) this.report(h);
    }
  }
  /** Sends a player their own numbers. A purchase calls it at once: with bots the match stands still while the shop is open. */
  private report(h: Hero) {
    if (h.seat.who === "human") this.emit(this.hud(h), h.id);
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
    h.rushT -= dt;
    h.answerT -= dt;
    h.steadyT -= dt;
    h.hornT -= dt;
    for (const k in h.itemCd) h.itemCd[k as ItemId] = Math.max(0, (h.itemCd[k as ItemId] ?? 0) - dt);
    if (h.rune && (h.rune.t -= dt) <= 0) h.rune = null;
    if (h.flaskT > 0) {
      h.flaskT -= dt;
      this.mend(h, h.max * 0.1 * dt);
    }
    if (!h.guard && this.time - h.guardAt > GUARD.wait) h.stamina = Math.min(GUARD.full, h.stamina + GUARD.back * dt);
    h.barrageT -= dt;
    h.calm += dt;
    if ((h.heatT -= dt) <= 0) h.heat = Math.max(0, h.heat - dt * 5);
    h.swings = Math.min(1.8, h.swings + (dt / ARMS[HEROES[h.seat.cls].arm].gap) * this.rate(h) * 1.15);
    const gun = gunOf(h.items);
    if (gun) h.ammo = Math.min(2, h.ammo + (dt / (GUNS[gun].gap + GUNS[gun].charge)) * 1.25);
    h.stride = Math.min(14, h.stride + 24 * Math.max(1, this.haste(h)) * dt);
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
        if (o.kind !== "dome") for (const v of this.foes(o.by.side, o.p, o.r)) this.spell(o.by, v, (o.power / 4) * this.siege(v));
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
    if (!def.rate || (w.kind === "tower" && this.dark[w.side] > 0)) return;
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
      this.hurt(v, dmg, w, "bolt");
    });
  }

  /** Units by coarse squares, rebuilt every tick, so a crowd does not compare everybody with everybody. */
  private readonly grid = new Map<number, Unit[]>();
  private index() {
    this.grid.clear();
    for (const u of this.units) {
      const key = Math.floor((u.x + HALF_X) / 4) * 200 + Math.floor((u.z + HALF_Z) / 4);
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
    else if (u.stateT > (BIG.has(u.type) ? 1.5 : 0.45)) this.pose(u, ES.idle);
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
      if (!u.target && far < 5) u.target = this.heroes.find((h) => !h.dead && flat(h, u) < (BIG.has(u.type) ? 8 : 6)) ?? null;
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
    const cx = Math.floor((u.x + HALF_X) / 4);
    const cz = Math.floor((u.z + HALF_Z) / 4);
    for (let i = cx - 1; i <= cx + 1; i++) {
      for (let j = cz - 1; j <= cz + 1; j++) {
        for (const o of this.grid.get(i * 200 + j) ?? []) {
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
    if (BIG.has(u.type)) {
      this.rage(u, v);
      return;
    }
    this.pose(u, u.def.shot ? ES.cast : ES.attack);
    if (!u.def.shot) {
      this.after(0.25, () => {
        if (!u.dead && !v.dead && flat(u, v) - radius(v) < u.def.range + 1.6) this.hurt(v, dmg, u, "blade");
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
      this.hurt(v, dmg, u, "bolt");
    });
  }

  /** Blows of the bosses. Each is drawn on the ground first, so that it can be left in time. */
  private rage(u: Unit, v: Ent) {
    const angry = u.hp < u.max / 2;
    if (angry) u.hitT *= 1 - BOSS_ACT.rage * 0.6;
    const n = u.beat++;
    const color = ENEMIES[u.type].color;
    const blow = (p: { x: number; z: number }, r: number, wait: number, k = 1, slow = 0) => {
      const at = { x: p.x, y: this.map.height(p.x, p.z), z: p.z };
      this.fx.push({ f: "warn", p: round(at), r, t: wait, c: color });
      this.dangers = [...this.dangers.filter((o) => o.until > this.time), { x: p.x, z: p.z, r, until: this.time + wait, side: u.side, id: Math.floor(Math.random() * 1000) }];
      this.after(wait, () => {
        if (u.dead) return;
        this.fx.push({ f: "boom", p: round(at), r, c: color });
        for (const o of this.foes(u.side, at, r)) {
          this.hurt(o, u.dmg * k * (o.t === "work" ? u.def.siege : 1), u);
          if (slow && o.t !== "work") this.slow(o, slow, 2);
        }
      });
    };
    const ahead = (d: number) => ({ x: u.x + Math.sin(u.yaw) * d, z: u.z + Math.cos(u.yaw) * d });
    const prey = () => this.foes(u.side, u, 20).filter((o) => o.t === "hero").slice(0, angry ? 5 : 3);
    if (u.type === "ringer") {
      this.pose(u, ES.slam);
      blow(ahead(4), 5, BOSS_ACT.slam);
      // The third toll of the bell runs out in rings.
      if (n % 3 === 2 && u.side === 2) prey().forEach((o) => blow(o, 3.4, BOSS_ACT.slam + 0.5, 0.7));
      return;
    }
    if (u.type === "mothqueen") {
      if (n % 4 === 3) {
        this.pose(u, ES.roar);
        for (let i = 0; i < BOSS_ACT.brood + (angry ? 2 : 0); i++) {
          const m = this.spawn("moth", 2, u.x + Math.cos(i * 2.1) * 3, u.z + Math.sin(i * 2.1) * 3, 0);
          m.home = u.home;
          m.target = v;
        }
        return;
      }
      this.pose(u, ES.cast);
      const list = prey();
      if (!list.length) blow(v, 3.4, BOSS_ACT.rain, 1, 0.35);
      for (const o of list) blow(o, 3.4, BOSS_ACT.rain, 1, 0.35);
      return;
    }
    this.pose(u, ES.slam);
    if (n % 3 === 0) blow(u, 8.5, 1.3, 1.1);
    else if (n % 3 === 1) for (const o of prey()) for (let i = 0; i < 2; i++) this.after(i * 0.55, () => blow(o, 3.6, BOSS_ACT.rain, 0.7));
    else for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + u.yaw;
      blow({ x: u.x + Math.sin(a) * 11, z: u.z + Math.cos(a) * 11 }, 4.2, 1.2, 0.9);
    }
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
      const other = this.lairs.find((o) => o !== c && o.camp.kind !== "eclipse" && isBoss(o.camp.kind) && o.units.length);
      // Two pits never hold the same master at once.
      if (isBoss(c.kind) && c.kind !== "eclipse" && other?.kind === c.kind) c.kind = c.kind === "bell" ? "queen" : "bell";
      const list = CAMPS[c.kind].list;
      c.units = list.map((type, i) => {
        const a = (i / list.length) * Math.PI * 2;
        const r = list.length > 1 ? 2.2 : 0;
        return this.spawn(type, 2, c.camp.x + Math.cos(a) * r, c.camp.z + Math.sin(a) * r, 0, c);
      });
      if (isBoss(c.kind)) this.note({ n: "boss", kind: c.kind, team: null });
    }
  }

  /** Gifts of the river, the night tram and what the bosses have left to the teams. */
  private tickGifts(dt: number) {
    for (const t of [0, 1] as const) {
      this.wings[t] = Math.max(0, this.wings[t] - dt);
      this.dark[t] = Math.max(0, this.dark[t] - dt);
    }
    if ((this.runeT -= dt) <= 0) {
      this.runeT = RUNE_EVERY;
      this.runes.forEach((_, i) => { this.runes[i] = RUNE_IDS[Math.floor(Math.random() * RUNE_IDS.length)]; });
    }
    this.runes.forEach((id, i) => {
      if (!id) return;
      const h = this.heroes.find((o) => !o.dead && Math.hypot(o.x - RUNES[i][0], o.z - RUNES[i][1]) < 2.6);
      if (!h) return;
      this.runes[i] = null;
      if (id === "ward") h.shield = Math.max(h.shield, h.max * 0.5);
      if (id === "mind") for (const a of ABILITY_KEYS) h.cd[a] = 0;
      h.rune = RUNE_INFO[id].time ? { id, t: RUNE_INFO[id].time } : null;
      this.note({ n: "rune", slot: h.id, kind: id });
    });
    if ((this.tram.t -= dt) > 0) return;
    if (this.tram.at < 0) {
      this.lastStop = 1 - this.lastStop;
      this.tram = { at: this.lastStop, t: TRAM.stay };
      this.note({ n: "tram", id: this.lastStop, here: 1 });
    } else {
      this.note({ n: "tram", id: this.tram.at, here: 0 });
      this.tram = { at: -1, t: TRAM.every - TRAM.stay };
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
      points: h.points, ranks: h.ranks, items: h.items, talents: h.talents, cores: h.cores, infuse: h.infuse, cd: { q: r(h.cd.q), e: r(h.cd.e), v: r(h.cd.v) }, respawn: h.dead ? Math.max(0.1, r(h.respawn)) : 0,
      recall: r(Math.max(0, h.recall)), rate: this.rate(h), haste: this.haste(h), cdr: this.wait(h), reach: 1 + h.mods.reach, jumps: this.jumps(h), dash: this.dashCd(h),
      guard: h.stamina / GUARD.full, shop: this.shopAt(h), active: this.ready(h), rune: h.rune && { id: h.rune.id, t: r(Math.max(0, h.rune.t)) }, wings: r(this.wings[h.side]), dark: [r(this.dark[0]), r(this.dark[1])],
      tram: [this.tram.at, r(Math.max(0, this.tram.t))], runes: this.runes.flatMap((id, i): [number, number][] => (id ? [[i, RUNE_IDS.indexOf(id)]] : [])),
      drops: this.drops.map((d) => [d.id, CORES.indexOf(d.core), r(d.x), r(d.z)]), camps: this.lairs.map((c) => [c.camp.id, CAMP_IDS.indexOf(c.kind), c.units.length ? 0 : Math.max(1, Math.ceil(c.wait))]), scores: this.heroes.map((o) => o.score),
    };
  }

  snapshot(): ArenaSnap {
    return {
      time: this.time,
      heroes: this.heroes.map((h) => ({
        slot: h.id, x: h.x, y: h.y, z: h.z, vx: h.vx, vz: h.vz, yaw: h.yaw, pitch: h.pitch, hp: h.hp, max: h.max, shield: h.shield, level: h.level, core: h.infuse?.core ?? null,
        flags: (h.flags & (HF.ground | HF.slide | HF.wind | HF.gun)) | (h.guard ? HF.guard : 0) | (h.rune || h.hornT > 0 ? HF.buff : 0) | (this.wings[h.side] > 0 ? HF.wings : 0) | (h.dead ? HF.dead : 0) | (h.stunT > 0 ? HF.stun : 0) | (h.slowT > 0 ? HF.slow : 0) | (h.burnT > 0 ? HF.burn : 0) | (h.recall > 0 ? HF.recall : 0),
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
