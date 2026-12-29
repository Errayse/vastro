import { clamp, type V3 } from "../game/core/util";
import { isClass, type ClassId } from "../game/data/classes";
import { ENEMY_IDS, type EnemyId } from "../game/data/enemies";
import type { EnemyState } from "../game/sim/protocol";
import {
  ABILITY_KEYS, BOSSES, BUILDABLE, BUILDING_IDS, CAMPS, CORES, GUNS, isFormat, MAX_HEROES, RANK_KEYS,
  type AbilityKey, type BossId, type BuildingId, type CampId, type Core, type Format, type GunId, type RankKey, type Side, type Team,
} from "./data";
import { ACTIVE, ITEM_IDS, RUNE_IDS, SLOTS, type ItemId, type RuneId, type Seller } from "./gear";

/** Grows when hosts and guests of different builds could not play together. */
export const ARENA_VERSION = 2;

/** Hero flags on the wire. */
export const HF = { ground: 1, slide: 2, dead: 4, stun: 8, slow: 16, burn: 32, guard: 64, recall: 128, wind: 256, buff: 512, wings: 1024, gun: 2048 } as const;

/** The order of guns on the wire. */
export const GUN_IDS = Object.keys(GUNS) as GunId[];

export interface Seat {
  slot: number;
  team: Team;
  name: string;
  cls: ClassId;
  color: number;
  /** Who plays the hero: a person, the computer, or nobody yet. */
  who: "human" | "bot" | "open";
}
export interface Room {
  format: Format;
  bots: boolean;
  /** Extra strength for a team that is short of players. */
  even: boolean;
  /** Found through the search: starts by itself. */
  quick: boolean;
  /** Seconds until such a match starts; -1 when nothing is counting. */
  start: number;
  seats: Seat[];
  live: boolean;
  code: string;
}

export interface HeroState extends V3 {
  vx: number;
  vz: number;
  yaw: number;
  pitch: number;
  flags: number;
  /** Counts the times the host has put this hero somewhere; older states are dropped. */
  epoch: number;
}
export interface HeroSnap extends V3 {
  slot: number;
  vx: number;
  vz: number;
  yaw: number;
  pitch: number;
  flags: number;
  hp: number;
  max: number;
  shield: number;
  level: number;
  core: Core | null;
}
export interface UnitSnap extends V3 {
  id: number;
  type: EnemyId;
  side: Side;
  elite: boolean;
  yaw: number;
  /** Share of full health. */
  hp: number;
  state: EnemyState;
  status: number;
}
export interface WorkSnap {
  id: number;
  kind: BuildingId;
  team: Team;
  level: number;
  at: number;
  hp: number;
  /** Share of the building that stands. */
  done: number;
  core: Core | null;
}
export interface LampSnap {
  owner: Team | null;
  /** From -1, held by the first team, to 1, held by the second. */
  k: number;
  /** Which team is lighting it now. */
  by: Team | null;
}
export interface ArenaSnap {
  time: number;
  heroes: HeroSnap[];
  units: UnitSnap[];
  works: WorkSnap[];
  lamps: LampSnap[];
}

export interface Score {
  slot: number;
  kills: number;
  deaths: number;
  assists: number;
  level: number;
  /** Damage to buildings. */
  siege: number;
}
/** What only one player needs to know. */
export interface ArenaHud {
  k: "hud";
  brass: number;
  income: number;
  sparks: number;
  level: number;
  xp: number;
  next: number;
  points: number;
  ranks: Record<RankKey, number>;
  items: ItemId[];
  /** Which of two was taken at each level of talents. */
  talents: (0 | 1)[];
  cores: Core[];
  infuse: { core: Core; n: number } | null;
  cd: Record<AbilityKey, number>;
  /** Seconds until the hero is back; 0 while alive. */
  respawn: number;
  recall: number;
  /** Pace of the blade, of the legs and of the abilities, for the numbers this screen shows. */
  rate: number;
  haste: number;
  cdr: number;
  reach: number;
  jumps: number;
  dash: number;
  /** Strength left in the guard, from 0 to 1. */
  guard: number;
  /** Who trades beside the hero. */
  shop: 0 | Seller;
  /** The thing the use key works with and seconds until it is ready. */
  active: { id: ItemId; cd: number } | null;
  rune: { id: RuneId; t: number } | null;
  wings: number;
  /** Seconds while the towers of each team stay dark. */
  dark: [number, number];
  /** The night tram: at which stop, and seconds until it leaves; or -1 and seconds until it comes. */
  tram: [stop: number, t: number];
  runes: [id: number, kind: number][];
  drops: [id: number, core: number, x: number, z: number][];
  /** What lives in each camp and seconds until it comes back; 0 while it is there. */
  camps: [id: number, kind: number, wait: number][];
  scores: Score[];
}

export type Note =
  | { n: "lamp"; id: number; team: Team | null }
  | { n: "kill"; by: number; slot: number }
  | { n: "wreck"; by: Team; kind: BuildingId; x: number; z: number }
  | { n: "camp"; team: Team; kind: CampId; brass: number }
  | { n: "boss"; kind: BossId; team: Team | null }
  | { n: "rune"; slot: number; kind: RuneId }
  | { n: "candle"; slot: number }
  | { n: "tram"; id: number; here: 0 | 1 }
  | { n: "beacon"; team: Team }
  | { n: "built"; team: Team; kind: BuildingId; slot: number }
  | { n: "hour" }
  | { n: "ping"; slot: number; x: number; z: number };

/** Short events for the eyes and ears; a lost one does no harm. */
export type Fx =
  | { f: "swing"; s: number; step: number; heavy: 0 | 1 }
  | { f: "shot"; s: number; g: number; e: [number, number, number][] }
  /** A blow met a raised blade; `c` is 1 for a parry and 2 for a broken guard. */
  | { f: "block"; id: number; c: number }
  /** A circle that stays on the ground: burning oil, the light of a thing that was used. */
  | { f: "pool"; p: [number, number, number]; r: number; t: number; c: number }
  /** Where a blow of a boss is about to fall. */
  | { f: "warn"; p: [number, number, number]; r: number; t: number; c: number }
  | { f: "orb"; a: number; b: number; p: [number, number, number]; t: number; c: number }
  | { f: "cast"; s: number; a: AbilityKey; p: [number, number, number]; r: number; d: number; to?: number[] }
  | { f: "boom"; p: [number, number, number]; r: number; c: number }
  | { f: "die"; id: number; p: [number, number, number]; c: number; s: number }
  | { f: "arc"; ids: number[] }
  | { f: "heal"; id: number };

export type HostMsg =
  | { k: "welcome"; slot: number; v: number }
  | { k: "room"; room: Room }
  | { k: "refuse"; why: "version" | "full" | "crew" }
  | { k: "start"; seed: number; sum: number; seats: Seat[]; format: Format; time: number }
  | { k: "place"; x: number; z: number; yaw: number; epoch: number; why: "spawn" | "recall" | "fix" }
  | ArenaHud
  | { k: "fx"; list: Fx[] }
  | { k: "hit"; list: [id: number, dmg: number, head: number][] }
  | { k: "hurt"; dmg: number; x: number; z: number }
  | { k: "no"; why: string }
  | { k: "note"; note: Note }
  | { k: "end"; winner: Team; time: number; scores: Score[]; seats: Seat[] };

export type ClientMsg =
  | { k: "arena"; v: number; name: string; cls: ClassId; color: number }
  | { k: "side"; team: Team }
  | { k: "swing"; heavy: 0 | 1; hits: number[] }
  | { k: "cast"; a: AbilityKey; p: [number, number, number] }
  | { k: "dash" }
  | { k: "build"; kind: (typeof BUILDABLE)[number]; at: number }
  | { k: "up"; id: number }
  | { k: "core"; id: number; core: Core }
  | { k: "buy"; item: ItemId }
  | { k: "shot"; e: [number, number, number][]; hits: [id: number, n: number, head: 0 | 1][]; draw: number }
  | { k: "sell"; i: number }
  | { k: "talent"; side: 0 | 1 }
  | { k: "use" }
  | { k: "rank"; key: RankKey }
  | { k: "recall" }
  | { k: "ping"; x: number; z: number };

// --- binary: positions of heroes and the snapshot ---------------------------

const STATE = 0xa1;
const SNAP = 0xa2;
const pos = (v: number) => Math.round(clamp(v, -320, 320) * 100);
const ang = (v: number) => Math.round((v / (Math.PI * 2)) * 65536) & 0xffff;
const unang = (v: number) => (v / 65536) * Math.PI * 2;
const vel = (v: number) => clamp(Math.round(v * 2), -127, 127);

export function encodeState(s: HeroState): ArrayBuffer {
  const v = new DataView(new ArrayBuffer(16));
  v.setUint8(0, STATE);
  v.setInt16(1, pos(s.x));
  v.setInt16(3, pos(s.y));
  v.setInt16(5, pos(s.z));
  v.setInt8(7, vel(s.vx));
  v.setInt8(8, vel(s.vz));
  v.setUint16(9, ang(s.yaw));
  v.setInt16(11, Math.round(clamp(s.pitch, -1.6, 1.6) * 10000));
  v.setUint16(13, s.flags);
  v.setUint8(15, s.epoch & 255);
  return v.buffer as ArrayBuffer;
}
export function decodeState(b: ArrayBuffer): HeroState | null {
  if (b.byteLength !== 16) return null;
  const v = new DataView(b);
  if (v.getUint8(0) !== STATE) return null;
  return {
    x: v.getInt16(1) / 100, y: v.getInt16(3) / 100, z: v.getInt16(5) / 100, vx: v.getInt8(7) / 2, vz: v.getInt8(8) / 2,
    yaw: unang(v.getUint16(9)), pitch: v.getInt16(11) / 10000, flags: v.getUint16(13), epoch: v.getUint8(15),
  };
}

const HERO_BYTES = 23;
const UNIT_BYTES = 14;
const WORK_BYTES = 8;
const coreCode = (c: Core | null) => (c ? CORES.indexOf(c) + 1 : 0);

export function encodeSnap(s: ArenaSnap): ArrayBuffer {
  const v = new DataView(new ArrayBuffer(10 + s.heroes.length * HERO_BYTES + s.units.length * UNIT_BYTES + s.works.length * WORK_BYTES + s.lamps.length * 2));
  v.setUint8(0, SNAP);
  v.setFloat32(1, s.time);
  v.setUint8(5, s.heroes.length);
  v.setUint8(6, s.units.length);
  v.setUint8(7, s.works.length);
  v.setUint8(8, s.lamps.length);
  let o = 10;
  for (const h of s.heroes) {
    v.setUint8(o, h.slot);
    v.setInt16(o + 1, pos(h.x));
    v.setInt16(o + 3, pos(h.y));
    v.setInt16(o + 5, pos(h.z));
    v.setInt8(o + 7, vel(h.vx));
    v.setInt8(o + 8, vel(h.vz));
    v.setUint16(o + 9, ang(h.yaw));
    v.setInt8(o + 11, clamp(Math.round(h.pitch * 80), -127, 127));
    v.setUint16(o + 21, h.flags);
    v.setUint16(o + 13, clamp(Math.ceil(h.hp), 0, 65535));
    v.setUint16(o + 15, clamp(Math.round(h.max), 1, 65535));
    v.setUint16(o + 17, clamp(Math.round(h.shield), 0, 65535));
    v.setUint8(o + 19, h.level);
    v.setUint8(o + 20, coreCode(h.core));
    o += HERO_BYTES;
  }
  for (const u of s.units) {
    v.setUint16(o, u.id);
    v.setUint8(o + 2, ENEMY_IDS.indexOf(u.type));
    v.setUint8(o + 3, u.side | (u.elite ? 4 : 0));
    v.setInt16(o + 4, pos(u.x));
    v.setInt16(o + 6, pos(u.z));
    v.setUint8(o + 8, ang(u.yaw) >> 8);
    v.setUint8(o + 9, clamp(Math.ceil(u.hp * 255), 0, 255));
    v.setUint8(o + 10, u.state);
    v.setUint8(o + 11, u.status);
    v.setInt16(o + 12, pos(u.y));
    o += UNIT_BYTES;
  }
  for (const w of s.works) {
    v.setUint16(o, w.id);
    v.setUint8(o + 2, BUILDING_IDS.indexOf(w.kind) | (w.team << 2) | (w.level << 3) | (coreCode(w.core) << 5));
    v.setUint16(o + 3, w.at);
    v.setUint16(o + 5, clamp(Math.ceil(w.hp * 65535), 0, 65535));
    v.setUint8(o + 7, Math.floor(clamp(w.done, 0, 1) * 255));
    o += WORK_BYTES;
  }
  for (const l of s.lamps) {
    v.setUint8(o, (l.owner === null ? 0 : l.owner + 1) | ((l.by === null ? 0 : l.by + 1) << 2));
    v.setInt8(o + 1, Math.round(clamp(l.k, -1, 1) * 127));
    o += 2;
  }
  return v.buffer as ArrayBuffer;
}

export function decodeSnap(b: ArrayBuffer): ArenaSnap | null {
  if (b.byteLength < 10) return null;
  const v = new DataView(b);
  if (v.getUint8(0) !== SNAP) return null;
  const [nh, nu, nw, nl] = [v.getUint8(5), v.getUint8(6), v.getUint8(7), v.getUint8(8)];
  if (b.byteLength !== 10 + nh * HERO_BYTES + nu * UNIT_BYTES + nw * WORK_BYTES + nl * 2) return null;
  const s: ArenaSnap = { time: v.getFloat32(1), heroes: [], units: [], works: [], lamps: [] };
  let o = 10;
  for (let i = 0; i < nh; i++, o += HERO_BYTES) {
    s.heroes.push({
      slot: v.getUint8(o), x: v.getInt16(o + 1) / 100, y: v.getInt16(o + 3) / 100, z: v.getInt16(o + 5) / 100, vx: v.getInt8(o + 7) / 2, vz: v.getInt8(o + 8) / 2,
      yaw: unang(v.getUint16(o + 9)), pitch: v.getInt8(o + 11) / 80, flags: v.getUint16(o + 21), hp: v.getUint16(o + 13), max: v.getUint16(o + 15), shield: v.getUint16(o + 17),
      level: v.getUint8(o + 19), core: CORES[v.getUint8(o + 20) - 1] ?? null,
    });
  }
  for (let i = 0; i < nu; i++, o += UNIT_BYTES) {
    const type = ENEMY_IDS[v.getUint8(o + 2)];
    const side = v.getUint8(o + 3);
    if (!type || (side & 3) > 2) return null;
    s.units.push({
      id: v.getUint16(o), type, side: (side & 3) as Side, elite: (side & 4) > 0, x: v.getInt16(o + 4) / 100, z: v.getInt16(o + 6) / 100, y: v.getInt16(o + 12) / 100,
      yaw: unang(v.getUint8(o + 8) << 8), hp: v.getUint8(o + 9) / 255, state: v.getUint8(o + 10) as EnemyState, status: v.getUint8(o + 11),
    });
  }
  for (let i = 0; i < nw; i++, o += WORK_BYTES) {
    const m = v.getUint8(o + 2);
    s.works.push({
      id: v.getUint16(o), kind: BUILDING_IDS[m & 3], team: ((m >> 2) & 1) as Team, level: (m >> 3) & 3, core: CORES[(m >> 5) - 1] ?? null,
      at: v.getUint16(o + 3), hp: v.getUint16(o + 5) / 65535, done: v.getUint8(o + 7) / 255,
    });
  }
  for (let i = 0; i < nl; i++, o += 2) {
    const m = v.getUint8(o);
    s.lamps.push({ owner: m & 3 ? (((m & 3) - 1) as Team) : null, by: m >> 2 ? (((m >> 2) - 1) as Team) : null, k: v.getInt8(o + 1) / 127 });
  }
  return s;
}

// --- text: everything a stranger's machine sends is checked -------------------

type Obj = Record<string, unknown>;
const num = (v: unknown, a: number, b: number): v is number => typeof v === "number" && v >= a && v <= b;
const int = (v: unknown, a: number, b: number): v is number => num(v, a, b) && Number.isInteger(v);
const point = (v: unknown): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every((q) => num(q, -400, 400));
const one = <T>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);
const list = (v: unknown, max: number, f: (q: unknown) => boolean): v is unknown[] => Array.isArray(v) && v.length <= max && v.every(f);

function read(raw: string): Obj | null {
  if (raw.length > 60_000) return null;
  try {
    const m: unknown = JSON.parse(raw);
    return typeof m === "object" && m !== null && !Array.isArray(m) ? (m as Obj) : null;
  } catch {
    return null;
  }
}
/** Control and direction characters could spoof another player's name. */
export const cleanName = (v: string) => [...v.replace(/\p{C}/gu, "").trim()].slice(0, 18).join("") || "Фонарщик";

const CLIENT: { [K in ClientMsg["k"]]: (m: Obj) => boolean } = {
  arena: (m) => int(m.v, 0, 1e6) && typeof m.name === "string" && m.name.length <= 80 && isClass(m.cls) && int(m.color, 0, 7),
  side: (m) => int(m.team, 0, 1),
  shot: (m) => num(m.draw, 0, 1) && list(m.e, 12, point) && list(m.hits, 16, (h) => Array.isArray(h) && h.length === 3 && int(h[0], 0, 65535) && int(h[1], 1, 12) && int(h[2], 0, 1)),
  swing: (m) => int(m.heavy, 0, 1) && list(m.hits, 8, (h) => int(h, 0, 65535)),
  cast: (m) => one(ABILITY_KEYS, m.a) && point(m.p),
  dash: () => true,
  build: (m) => one(BUILDABLE, m.kind) && int(m.at, 0, 65535),
  up: (m) => int(m.id, 0, 65535),
  core: (m) => int(m.id, 0, 65535) && one(CORES, m.core),
  buy: (m) => one(ITEM_IDS, m.item),
  sell: (m) => int(m.i, 0, SLOTS - 1),
  talent: (m) => int(m.side, 0, 1),
  use: () => true,
  rank: (m) => one(RANK_KEYS, m.key),
  recall: () => true,
  ping: (m) => num(m.x, -200, 200) && num(m.z, -200, 200),
};
export function parseClient(raw: string): ClientMsg | null {
  const m = read(raw);
  if (!m || typeof m.k !== "string" || !Object.hasOwn(CLIENT, m.k)) return null;
  return CLIENT[m.k as ClientMsg["k"]](m) ? (m as unknown as ClientMsg) : null;
}

const obj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const seat = (v: unknown) => obj(v) && int(v.slot, 0, MAX_HEROES - 1) && int(v.team, 0, 1) && typeof v.name === "string" && v.name.length <= 40 && isClass(v.cls) && int(v.color, 0, 7) && one(["human", "bot", "open"], v.who);
const score = (v: unknown) => obj(v) && int(v.slot, 0, MAX_HEROES - 1) && ["kills", "deaths", "assists", "level", "siege"].every((k) => num(v[k], 0, 1e9));
const levels = (v: unknown, keys: readonly string[]) => obj(v) && keys.every((k) => num(v[k], 0, 1000));
const FXS = ["swing", "shot", "block", "warn", "pool", "orb", "cast", "boom", "die", "arc", "heal"];
const NOTES = ["lamp", "kill", "wreck", "camp", "boss", "rune", "candle", "tram", "beacon", "built", "hour", "ping"];

/** Names a note may carry: anything else has no text to show. */
const KINDS: readonly string[] = [...BUILDING_IDS, ...Object.keys(CAMPS), ...BOSSES, ...RUNE_IDS];
const tuples = (v: unknown, max: number, n: number) => list(v, max, (d) => Array.isArray(d) && d.length === n && d.every((q) => num(q, -1, 1e6)));

const HOST: { [K in HostMsg["k"]]: (m: Obj) => boolean } = {
  welcome: (m) => int(m.slot, 0, MAX_HEROES - 1) && int(m.v, 0, 1e6),
  room: ({ room: r }) => obj(r) && isFormat(r.format) && typeof r.bots === "boolean" && typeof r.even === "boolean" && typeof r.quick === "boolean" && num(r.start, -1, 1000) && typeof r.live === "boolean" && typeof r.code === "string" && r.code.length <= 40 && list(r.seats, MAX_HEROES, seat),
  refuse: (m) => one(["version", "full", "crew"], m.why),
  start: (m) => int(m.seed, 0, 2 ** 32) && int(m.sum, 0, 2 ** 32) && list(m.seats, MAX_HEROES, seat) && isFormat(m.format) && num(m.time, 0, 1e6),
  place: (m) => num(m.x, -200, 200) && num(m.z, -200, 200) && num(m.yaw, -10, 10) && int(m.epoch, 0, 255) && one(["spawn", "recall", "fix"], m.why),
  hud: (m) => ["brass", "income", "sparks", "level", "xp", "next", "points", "respawn", "recall", "rate", "haste", "cdr", "reach", "jumps", "dash", "guard", "wings"].every((k) => num(m[k], 0, 1e9))
    && levels(m.ranks, RANK_KEYS) && list(m.items, SLOTS, (q) => one(ITEM_IDS, q)) && list(m.talents, 4, (q) => int(q, 0, 1)) && levels(m.cd, ABILITY_KEYS) && list(m.cores, 8, (c) => one(CORES, c))
    && (m.infuse === null || (obj(m.infuse) && one(CORES, m.infuse.core) && int(m.infuse.n, 1, 9))) && int(m.shop, 0, 3)
    && (m.active === null || (obj(m.active) && one(ACTIVE, m.active.id) && num(m.active.cd, 0, 1000))) && (m.rune === null || (obj(m.rune) && one(RUNE_IDS, m.rune.id) && num(m.rune.t, 0, 1000)))
    && Array.isArray(m.dark) && m.dark.length === 2 && m.dark.every((q) => num(q, 0, 1000)) && Array.isArray(m.tram) && m.tram.length === 2 && m.tram.every((q) => num(q, -1, 1e5)) && tuples(m.runes, 8, 2)
    && list(m.drops, 64, (d) => Array.isArray(d) && d.length === 4 && d.every((q) => num(q, -1000, 1e6))) && tuples(m.camps, 32, 3) && list(m.scores, MAX_HEROES, score),
  fx: (m) => list(m.list, 400, (f) => obj(f) && one(FXS, f.f) && (f.p === undefined || point(f.p)) && (f.e === undefined || list(f.e, 12, point)) && (f.f !== "shot" || int(f.g, 0, GUN_IDS.length - 1))
    && ["s", "step", "heavy", "a", "b", "t", "c", "r", "d", "id"].every((k) => f[k] === undefined || (k === "a" && one(ABILITY_KEYS, f.a)) || num(f[k], 0, 1e9))
    && ["to", "ids"].every((k) => f[k] === undefined || list(f[k], 40, (q) => int(q, 0, 65535)))),
  hit: (m) => list(m.list, 400, (h) => Array.isArray(h) && h.length === 3 && h.every((q) => num(q, 0, 1e6))),
  hurt: (m) => num(m.dmg, 0, 1e6) && num(m.x, -400, 400) && num(m.z, -400, 400),
  no: (m) => typeof m.why === "string" && m.why.length <= 200,
  note: ({ note: n }) => obj(n) && one(NOTES, n.n) && ["id", "slot", "brass"].every((k) => n[k] === undefined || num(n[k], 0, 1e6)) && (n.team === undefined || n.team === null || int(n.team, 0, 1))
    && (n.kind === undefined || one(KINDS, n.kind)) && ["x", "z"].every((k) => n[k] === undefined || num(n[k], -400, 400)),
  end: (m) => int(m.winner, 0, 1) && num(m.time, 0, 1e6) && list(m.scores, MAX_HEROES, score) && list(m.seats, MAX_HEROES, seat),
};
export function parseHost(raw: string): HostMsg | null {
  const m = read(raw);
  if (!m || typeof m.k !== "string" || !Object.hasOwn(HOST, m.k)) return null;
  return HOST[m.k as HostMsg["k"]](m) ? (m as unknown as HostMsg) : null;
}
