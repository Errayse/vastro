import { clamp, type V3 } from "../core/util";
import { ENEMY_IDS, type EnemyId } from "../data/enemies";
import type { ReactionId, SpellId } from "../data/spells";
import { ELEMENTS, WEAPON_IDS, type Element, type WeaponId } from "../data/weapons";

export const MAX_PLAYERS = 4;
export const SNAP_HZ = 20;

/** Enemy animation/behaviour states shared by the simulation and the renderer. */
export const ES = {
  idle: 0, move: 1, wind: 2, leap: 3, attack: 4, fuse: 5, frozen: 6, spawn: 7, slam: 8, swing: 9, roar: 10, cast: 11,
} as const;
export type EnemyState = (typeof ES)[keyof typeof ES];

export const PF = { ground: 1, slide: 2, down: 4, dead: 8, fire: 16, spare: 32, shield: 64, busy: 128 } as const;
export const SF = { burn: 1, chill: 2, shock: 4, elite: 8, void: 16 } as const;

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
}
export interface PlayerSnap extends PlayerState {
  slot: number;
}
export interface Snapshot {
  time: number;
  players: PlayerSnap[];
  enemies: EnemySnap[];
}

export type Phase = "beacons" | "gate" | "boss" | "depart";

export interface LobbyPlayer {
  slot: number;
  name: string;
  color: number;
  level: number;
  weapons: [WeaponId, WeaponId];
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
  used: number[];
  ready: number[];
  kills: number[];
}
export interface RunResult {
  win: boolean;
  time: number;
  stage: number;
  kills: number[];
  beacons: number;
  bosses: number;
  difficulty: number;
}

export type ProjKind = "orb" | "spit" | "queen" | "eclipse";

export type HostMsg =
  | { k: "welcome"; slot: number }
  | { k: "lobby"; players: LobbyPlayer[]; difficulty: number; inRun: boolean; code: string }
  | { k: "stage"; seed: number; stage: number; difficulty: number; level: number }
  | HudState
  | { k: "die"; id: number; by: number; t: EnemyId; p: V3; elite: boolean; crit: boolean; sp: number }
  | { k: "proj"; kind: ProjKind; list: [number, number, number, number, number, number][]; dmg: number; home: number }
  | { k: "tele"; p: V3; r: number; delay: number; dmg: number; color: number; big: boolean }
  | { k: "ring"; p: V3; speed: number; max: number; dmg: number; color: number }
  | { k: "beams"; id: number; n: number; a0: number; w: number; wind: number; dur: number; len: number; dmg: number }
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
  | { k: "end"; result: RunResult }
  | { k: "fx"; by: number; fx: PlayerFx }
  | { k: "leave"; slot: number };

export type PlayerFx =
  | { f: "shot"; w: WeaponId; a: V3; b: V3[] }
  | { f: "nade"; p: V3; v: V3 }
  | { f: "dash"; p: V3 }
  | { f: "hook"; p: V3 | null }
  | { f: "swarm"; p: V3; ids: number[] }
  | { f: "fireball"; p: V3; v: V3 };

export type HitTuple = [id: number, dmg: number, crit: 0 | 1, element: number];

export type ClientMsg =
  | { k: "hello"; name: string; color: number; level: number; weapons: [WeaponId, WeaponId] }
  | { k: "hit"; list: HitTuple[] }
  | { k: "boom"; p: V3; r: number; dmg: number; el: Element; kb: number; fx: boolean; rx: number }
  | { k: "cast"; s: SpellId; p: V3; d: V3; pow: number; r: number; rx: number }
  | { k: "use"; id: number }
  | { k: "take"; id: number }
  | { k: "revive"; slot: number }
  | { k: "ready" }
  | { k: "xp"; mul: number }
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
const ESIZE = 13;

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
  for (let i = 0; i < np; i++, o += PSIZE + 1) s.players.push({ slot: v.getUint8(o), ...readPlayer(v, o + 1) });
  for (let i = 0; i < ne; i++, o += ESIZE) {
    s.enemies.push({
      id: v.getUint16(o), type: ENEMY_IDS[v.getUint8(o + 2)] ?? "shade",
      x: v.getInt16(o + 3) / Q, y: v.getInt16(o + 5) / Q, z: v.getInt16(o + 7) / Q,
      yaw: (v.getUint8(o + 9) / 256) * Math.PI * 2, hp: v.getUint8(o + 10) / 255,
      state: v.getUint8(o + 11) as EnemyState, status: v.getUint8(o + 12),
    });
  }
  return s;
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const vec = (v: unknown): v is V3 => {
  if (typeof v !== "object" || v === null) return false;
  const p = v as Partial<V3>;
  return num(p.x) && num(p.y) && num(p.z) && Math.abs(p.x) < 1000 && Math.abs(p.y) < 1000 && Math.abs(p.z) < 1000;
};

/** Peers are untrusted: a malformed message must never reach the simulation. */
export function parseClientMsg(raw: string): ClientMsg | null {
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof m !== "object" || m === null) return null;
  const ok = (() => {
    switch (m.k) {
      case "hello":
        return typeof m.name === "string" && num(m.color) && num(m.level) && Array.isArray(m.weapons)
          && m.weapons.length === 2 && m.weapons.every((w) => WEAPON_IDS.includes(w as WeaponId));
      case "hit":
        return Array.isArray(m.list) && m.list.length <= 256
          && m.list.every((h) => Array.isArray(h) && h.length === 4 && h.every(num) && h[1] >= 0 && h[1] < 1e6 && ELEMENTS[h[3]] !== undefined);
      case "boom":
        return vec(m.p) && num(m.r) && m.r <= 40 && num(m.dmg) && m.dmg >= 0 && m.dmg < 1e6 && num(m.kb) && num(m.rx)
          && ELEMENTS.includes(m.el as Element);
      case "cast":
        return typeof m.s === "string" && vec(m.p) && vec(m.d) && num(m.pow) && num(m.r) && m.r <= 80 && num(m.rx);
      case "use":
      case "take":
        return num(m.id);
      case "revive":
        return num(m.slot);
      case "xp":
        return num(m.mul) && m.mul >= 1 && m.mul < 4;
      case "ready":
        return true;
      case "fx":
        return typeof m.fx === "object" && m.fx !== null && raw.length < 4000;
      default:
        return false;
    }
  })();
  return ok ? (m as unknown as ClientMsg) : null;
}
