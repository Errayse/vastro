import { clamp, type V3 } from "../core/util";
import type { BotPart, Way } from "../data/abyss";
import type { Trial } from "../data/belts";
import type { ClassId } from "../data/classes";
import { ENEMY_IDS, type EnemyId } from "../data/enemies";
import type { Rank } from "../data/ranks";
import type { ReactionId, SpellId } from "../data/spells";
import type { Level } from "../data/levels";
import type { Quest } from "../data/story";
import { WEAPON_IDS, type Element, type WeaponId } from "../data/weapons";

export const MAX_PLAYERS = 4;
export const SNAP_HZ = 20;

/** Enemy animation/behaviour states shared by the simulation and the renderer. */
export const ES = {
  idle: 0, move: 1, wind: 2, leap: 3, attack: 4, fuse: 5, frozen: 6, spawn: 7, slam: 8, swing: 9, roar: 10, cast: 11, roll: 12, stun: 13,
} as const;
export type EnemyState = (typeof ES)[keyof typeof ES];

export const PF = { ground: 1, slide: 2, down: 4, dead: 8, fire: 16, spare: 32, shield: 64, busy: 128 } as const;
export const SF = { burn: 1, chill: 2, shock: 4, elite: 8, void: 16, ward: 32, blaze: 64, haste: 128 } as const;

export interface PlayerState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  pitch: number;
  hp: number;
  weapon: WeaponId;
  flags: number;
}
export interface EnemySnap {
  id: number;
  type: EnemyId;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  state: EnemyState;
  status: number;
  rank: Rank;
  /** Bits in the order of `AFFIXES`. */
  affixes: number;
  /** Foreign parts of the body: see `graftMask`. */
  grafts: number;
}
export interface PlayerSnap extends PlayerState {
  slot: number;
}
export interface Snapshot {
  time: number;
  players: PlayerSnap[];
  enemies: EnemySnap[];
}

/** `camp` is the rest between islands: no foes, no clock. */
export type Phase = "camp" | "beacons" | "gate" | "boss" | "depart" | "delve" | "abyss";

export interface LobbyPlayer {
  slot: number;
  name: string;
  color: number;
  level: number;
  weapons: [WeaponId, WeaponId];
  /** Missing from players on a version without classes. */
  cls?: ClassId;
  /** Place in `SKINS`. */
  skin?: number;
}
export interface HudState {
  k: "hud";
  phase: Phase;
  time: number;
  threat: number;
  level: number;
  xp: number;
  beacons: number[];
  active: number;
  boss: { type: EnemyId; hp: number } | null;
  /** The island's own power: tide, or the gaze. 0 rests, 1 warns, 2 acts; `t` is what is left of it. */
  power: { on: 0 | 1 | 2; t: number };
  quest: QuestState | null;
  /** A hall the dark has shut: people may enter it but not leave until `left` is zero. */
  lock: { x: number; z: number; r: number; left: number; all: number } | null;
  used: number[];
  ready: number[];
  kills: number[];
  /** Who stands ready to go down: at the rift, or at a door of the abyss. */
  votes: number[];
  abyss: AbyssState | null;
}
/** A floor of the abyss as everybody sees it. */
export interface AbyssState {
  depth: number;
  way: Way;
  /** What the floor asks of the crew; empty where its master lives. */
  trial: Trial | "";
  /** The robot walks, is ambushed, waits for a heart to be broken, melts the floor, waits for its master to fall, or rests. */
  st: "walk" | "trap" | "hold" | "drill" | "lair" | "rest";
  t: number;
  /** Metres the robot has walked along its rail. */
  s: number;
  fuel: number;
  light: number;
  /** Metres of the way already swallowed by the dark that follows, or -1. */
  wall: number;
  /** Seconds the light will stay out: the robot has been silenced. */
  hush: number;
  /** Hearts of the dark that still beat. */
  left: number;
  /** Levels in the order of `BOT_IDS`. */
  bot: number[];
  brass: number;
  /** Coal and flares by slot. */
  coal: number[];
  flares: number[];
  ways: [Way, Way];
  items: [id: number, x: number, y: number, z: number][];
  lights: [x: number, y: number, z: number, t: number][];
}
export interface QuestState {
  q: Quest;
  /** The place on the island where it was taken; `STAR_ID` for a fallen star, which has none. */
  id: number;
  n: number;
  max: number;
  /** Seconds left. */
  t: number;
  /** Things to reach: position and progress from 0 to 1. */
  pts: [x: number, y: number, z: number, done: number][];
}
export const STAR_ID = 1_000_000;
export interface RunResult {
  win: boolean;
  time: number;
  stage: number;
  kills: number[];
  beacons: number;
  bosses: number;
  quests: number;
  difficulty: number;
  /** Deepest floor of the abyss reached, 0 without it. */
  depth: number;
}

export type ProjKind = "orb" | "spit" | "queen" | "eclipse" | "spark" | "rock" | "blade";
export type ZoneKind = "fire" | "shock" | "void";
/** Short events that only need a sound and a puff on every screen. */
export type Cue = "charge" | "rev" | "bounce" | "crash" | "scream" | "crack" | "thread" | "throw" | "unward" | "elite" | "pearl" | "valve" | "forge" | "bow" | "bell" | "wrong" | "lantern" | "track"
  | DeepCue;
/** What happens in the abyss. */
export type DeepCue = "ambush" | "clear" | "drill" | "hush" | "coal" | "feed" | "tune" | "flare" | "zap" | "sniff" | "slap" | "slip" | "lunge" | "snuff" | "sigh" | "heart" | "hold" | "rise" | "finish" | "wall" | "hunter" | "prize";

export type HostMsg =
  | { k: "welcome"; slot: number }
  | { k: "lobby"; players: LobbyPlayer[]; difficulty: number; inRun: boolean; code: string }
  | { k: "stage"; seed: number; stage: number; difficulty: number; level: number; isle: Level; sum: number; camp: boolean; delve: boolean; at: [x: number, z: number] | null }
  /** `at` is where the crew stands when it is not the tram: the mouth of the dungeon they came out of. */
  /** The whole island in parts, for a player who built a different one. */
  | { k: "chart"; i: number; n: number; sum: number; part: string }
  | HudState
  | { k: "die"; id: number; by: number; t: EnemyId; p: V3; rank: Rank; affixes: number; crit: boolean; sp: number }
  | { k: "proj"; kind: ProjKind; list: [number, number, number, number, number, number][]; dmg: number; home: number }
  | { k: "tele"; p: V3; r: number; delay: number; dmg: number; color: number; big: boolean }
  | { k: "ring"; p: V3; speed: number; max: number; dmg: number; color: number }
  /** A strip on the ground from `a` to `b`: after `delay` it bursts, its front running the length in `run` seconds. */
  | { k: "line"; a: V3; b: V3; w: number; delay: number; run: number; dmg: number; color: number }
  /** An aimed shot, locked on its line before it leaves. */
  | { k: "snipe"; id: number; a: V3; b: V3; delay: number; dmg: number }
  | { k: "zone"; kind: ZoneKind; p: V3; r: number; dur: number; dmg: number }
  | { k: "cue"; c: Cue; p: V3 }
  | { k: "quest"; q: Quest; state: "start" | "done" | "fail"; id: number }
  | { k: "beams"; id: number; n: number; a0: number; w: number; wind: number; dur: number; len: number; dmg: number }
  /** A lullaby: after `warn` seconds whoever moves is struck, for `dur` seconds. */
  | { k: "lull"; warn: number; dur: number; dmg: number }
  /** Part `i` of a fused body: it has just grown (`on`), or is about to strike. */
  | { k: "graft"; id: number; i: number; on: boolean }
  /** Two foes grow together for `t` seconds; zero when it is over, one way or the other. */
  | { k: "bond"; a: number; b: number; t: number }
  | { k: "pull"; id: number; dur: number; force: number }
  | { k: "boom"; p: V3; r: number; el: Element; by: number }
  | { k: "cast"; s: SpellId; p: V3; d: V3; by: number; r: number; dur: number }
  | { k: "dn"; list: [number, number, number, number][] }
  | { k: "react"; r: ReactionId; p: V3 }
  | { k: "drop"; id: number; p: V3 }
  | { k: "taken"; id: number; by: number }
  | { k: "level"; level: number }
  | { k: "used"; id: number; by: number }
  | { k: "beacon"; i: number; state: "start" | "done" }
  | { k: "phase"; phase: Phase; boss?: EnemyId }
  | { k: "revive"; slot: number; by: number }
  | { k: "respawn" }
  /** A floor of the abyss is passed. */
  | { k: "floor"; depth: number; way: Way }
  | { k: "end"; result: RunResult }
  | { k: "fx"; by: number; fx: PlayerFx }
  | { k: "leave"; slot: number };

export type PlayerFx =
  | { f: "shot"; w: WeaponId; a: V3; b: V3[] }
  | { f: "nade"; p: V3; v: V3 }
  | { f: "throw"; w: WeaponId; p: V3; v: V3 }
  | { f: "dash"; p: V3 }
  /** The right button: a jump from `p` to `to`, a door raised or lowered, a star hung or gone. */
  | { f: "trick"; c: ClassId; p: V3; to: V3 | null; on: boolean }
  | { f: "swarm"; p: V3; ids: number[] }
  | { f: "fireball"; p: V3; v: V3 }
  /** Class ability: `b` is where it goes, or everything it strikes. */
  | { f: "skill"; c: ClassId; p: V3; b: V3[] }
  | { f: "slam"; p: V3; r: number };

export type HitTuple = [id: number, dmg: number, crit: 0 | 1, element: number];

export type ClientMsg =
  | { k: "hello"; name: string; color: number; level: number; weapons: [WeaponId, WeaponId]; cls?: ClassId; skin?: number }
  | { k: "hit"; list: HitTuple[] }
  | { k: "boom"; p: V3; r: number; dmg: number; el: Element; kb: number; fx: boolean; rx: number }
  | { k: "cast"; s: SpellId; p: V3; d: V3; pow: number; r: number; rx: number }
  | { k: "use"; id: number }
  | { k: "take"; id: number }
  | { k: "revive"; slot: number }
  | { k: "ready" }
  /** For the robot: coal, or a better part. */
  | { k: "feed" }
  | { k: "tune"; id: BotPart }
  | { k: "flare"; p: V3 }
  /** Finishes a reeling foe by hand. */
  | { k: "finish"; id: number }
  /** The island here came out different from the host's: send it whole. */
  | { k: "chart" }
  /** What a build changes on the side of the host: experience, burning, the hold of ice, fire that jumps over. */
  | { k: "xp"; mul: number; burn: number; cold: number; spread: number }
  | { k: "fx"; fx: PlayerFx };

const SNAP = 1;
const STATE = 2;
const Q = 64;
const q16 = (v: number) => clamp(Math.round(v * Q), -32768, 32767);
const ang8 = (a: number) => Math.round((a / (Math.PI * 2)) * 256) & 255;
const ang16 = (a: number) => Math.round((a / (Math.PI * 2)) * 65536) & 65535;

function writePlayer(v: DataView, o: number, p: PlayerState) {
  v.setInt16(o, q16(p.x));
  v.setInt16(o + 2, q16(p.y));
  v.setInt16(o + 4, q16(p.z));
  v.setInt8(o + 6, clamp(Math.round(p.vx * 4), -127, 127));
  v.setInt8(o + 7, clamp(Math.round(p.vz * 4), -127, 127));
  v.setUint16(o + 8, ang16(p.yaw));
  v.setInt8(o + 10, clamp(Math.round(p.pitch * 80), -127, 127));
  v.setUint8(o + 11, clamp(Math.round(p.hp * 255), 0, 255));
  v.setUint8(o + 12, WEAPON_IDS.indexOf(p.weapon));
  v.setUint8(o + 13, p.flags);
}
function readPlayer(v: DataView, o: number): PlayerState {
  return {
    x: v.getInt16(o) / Q, y: v.getInt16(o + 2) / Q, z: v.getInt16(o + 4) / Q,
    vx: v.getInt8(o + 6) / 4, vz: v.getInt8(o + 7) / 4,
    yaw: (v.getUint16(o + 8) / 65536) * Math.PI * 2, pitch: v.getInt8(o + 10) / 80,
    hp: v.getUint8(o + 11) / 255, weapon: WEAPON_IDS[v.getUint8(o + 12)] ?? "revolver", flags: v.getUint8(o + 13),
  };
}
const PSIZE = 14;
const ESIZE = 17;

export function encodeState(p: PlayerState): ArrayBuffer {
  const b = new ArrayBuffer(1 + PSIZE);
  const v = new DataView(b);
  v.setUint8(0, STATE);
  writePlayer(v, 1, p);
  return b;
}
export function decodeState(b: ArrayBuffer): PlayerState | null {
  if (b.byteLength !== 1 + PSIZE) return null;
  const v = new DataView(b);
  return v.getUint8(0) === STATE ? readPlayer(v, 1) : null;
}

export function encodeSnapshot(s: Snapshot): ArrayBuffer {
  const b = new ArrayBuffer(7 + s.players.length * (PSIZE + 1) + s.enemies.length * ESIZE);
  const v = new DataView(b);
  v.setUint8(0, SNAP);
  v.setUint32(1, Math.round(s.time * 1000));
  v.setUint8(5, s.players.length);
  v.setUint8(6, s.enemies.length);
  let o = 7;
  for (const p of s.players) {
    v.setUint8(o, p.slot);
    writePlayer(v, o + 1, p);
    o += PSIZE + 1;
  }
  for (const e of s.enemies) {
    v.setUint16(o, e.id);
    v.setUint8(o + 2, ENEMY_IDS.indexOf(e.type));
    v.setInt16(o + 3, q16(e.x));
    v.setInt16(o + 5, q16(e.y));
    v.setInt16(o + 7, q16(e.z));
    v.setUint8(o + 9, ang8(e.yaw));
    v.setUint8(o + 10, clamp(Math.ceil(e.hp * 255), 0, 255));
    v.setUint8(o + 11, e.state);
    v.setUint8(o + 12, e.status);
    v.setUint16(o + 13, (e.rank << 14) | e.affixes);
    v.setUint16(o + 15, e.grafts);
    o += ESIZE;
  }
  return b;
}
export function decodeSnapshot(b: ArrayBuffer): Snapshot | null {
  if (b.byteLength < 7) return null;
  const v = new DataView(b);
  if (v.getUint8(0) !== SNAP) return null;
  const np = v.getUint8(5);
  const ne = v.getUint8(6);
  if (b.byteLength !== 7 + np * (PSIZE + 1) + ne * ESIZE) return null;
  const s: Snapshot = { time: v.getUint32(1) / 1000, players: [], enemies: [] };
  let o = 7;
  for (let i = 0; i < np; i++, o += PSIZE + 1) {
    const slot = v.getUint8(o);
    if (slot < MAX_PLAYERS) s.players.push({ slot, ...readPlayer(v, o + 1) });
  }
  for (let i = 0; i < ne; i++, o += ESIZE) {
    s.enemies.push({
      id: v.getUint16(o), type: ENEMY_IDS[v.getUint8(o + 2)] ?? "shade",
      x: v.getInt16(o + 3) / Q, y: v.getInt16(o + 5) / Q, z: v.getInt16(o + 7) / Q,
      yaw: (v.getUint8(o + 9) / 256) * Math.PI * 2, hp: v.getUint8(o + 10) / 255,
      state: v.getUint8(o + 11) as EnemyState, status: v.getUint8(o + 12),
      rank: (v.getUint16(o + 13) >> 14) as Rank, affixes: v.getUint16(o + 13) & 0x3fff, grafts: v.getUint16(o + 15) & 0xfff,
    });
  }
  return s;
}
