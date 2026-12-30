import type { V3 } from "../core/util";
import { BOT_IDS, WAY_IDS } from "../data/abyss";
import { TRIALS } from "../data/belts";
import { BIOMES } from "../data/biomes";
import { isClass } from "../data/classes";
import { ENEMY_IDS } from "../data/enemies";
import { SKINS } from "../data/gear";
import { levelProblems, MAX_DEPTH } from "../data/levels";
import { DIFFICULTIES } from "../data/meta";
import { REACTIONS, SPELL_IDS } from "../data/spells";
import { QUESTS } from "../data/story";
import { ELEMENTS, WEAPON_IDS } from "../data/weapons";
import { MAX_PARTS } from "../world/dump";
import { MAX_PLAYERS, type ClientMsg, type Cue, type HostMsg, type Phase, type PlayerFx, type ProjKind, type ZoneKind } from "./protocol";

type Fields = Record<string, unknown>;
type Check = (v: unknown) => boolean;
type Checks<K extends string> = Record<K, (m: Fields) => boolean>;

const PHASES: readonly Phase[] = ["camp", "beacons", "gate", "boss", "depart", "delve", "abyss"];
const PROJ_KINDS: readonly ProjKind[] = ["orb", "spit", "queen", "eclipse", "spark", "rock", "blade"];
const ZONES: readonly ZoneKind[] = ["fire", "shock", "void"];
const CUES: readonly Cue[] = ["charge", "rev", "bounce", "crash", "scream", "crack", "thread", "throw", "unward", "elite", "pearl", "valve", "forge", "bow", "bell", "wrong", "lantern", "track",
  "ambush", "clear", "drill", "hush", "coal", "feed", "tune", "flare", "zap", "sniff", "slap", "slip", "lunge", "snuff", "sigh", "heart", "hold", "rise", "finish", "wall", "hunter", "prize"];

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const within = (v: unknown, lo: number, hi: number) => num(v) && v >= lo && v <= hi;
const int = (v: unknown, lo: number, hi: number) => within(v, lo, hi) && Number.isInteger(v);
const bool: Check = (v) => typeof v === "boolean";
const oneOf = (list: readonly unknown[], v: unknown) => list.includes(v);
const list = (v: unknown, max: number, each: Check) => Array.isArray(v) && v.length <= max && v.every(each);
const obj = (v: unknown): v is Fields => typeof v === "object" && v !== null && !Array.isArray(v);
const vec = (v: unknown): v is V3 => obj(v) && within(v.x, -1000, 1000) && within(v.y, -1000, 1000) && within(v.z, -1000, 1000);

const id: Check = (v) => int(v, 0, 2 ** 31);
const slot: Check = (v) => int(v, 0, MAX_PLAYERS - 1);
/** A slot, or -1 when nobody in the crew caused it. */
const by: Check = (v) => int(v, -1, MAX_PLAYERS - 1);
const level: Check = (v) => int(v, 1, 1e6);
const damage: Check = (v) => within(v, 0, 1e6);
const color: Check = (v) => int(v, 0, 0xffffff);
const difficulty: Check = (v) => int(v, 0, DIFFICULTIES.length - 1);
const stage: Check = (v) => int(v, 0, BIOMES.length - 1);
const weapons: Check = (v) => Array.isArray(v) && v.length === 2 && v.every((w) => oneOf(WEAPON_IDS, w));

const cls: Check = (v) => v === undefined || isClass(v);
const skin: Check = (v) => v === undefined || int(v, 0, SKINS.length - 1);

const FX: Checks<PlayerFx["f"]> = {
  shot: (f) => oneOf(WEAPON_IDS, f.w) && vec(f.a) && list(f.b, 8, vec),
  nade: (f) => vec(f.p) && vec(f.v),
  throw: (f) => oneOf(WEAPON_IDS, f.w) && vec(f.p) && vec(f.v),
  fireball: (f) => vec(f.p) && vec(f.v),
  dash: (f) => vec(f.p),
  trick: (f) => isClass(f.c) && vec(f.p) && (f.to === null || vec(f.to)) && bool(f.on),
  swarm: (f) => vec(f.p) && list(f.ids, 32, id),
  skill: (f) => isClass(f.c) && vec(f.p) && list(f.b, 24, vec),
  slam: (f) => vec(f.p) && within(f.r, 0, 40),
};

const CLIENT: Checks<ClientMsg["k"]> = {
  hello: (m) => typeof m.name === "string" && int(m.color, 0, 255) && level(m.level) && weapons(m.weapons) && cls(m.cls) && skin(m.skin),
  hit: (m) => list(m.list, 256, (h) => Array.isArray(h) && h.length === 4 && h.every(num) && within(h[1], 0, 1e6) && int(h[3], 0, ELEMENTS.length - 1)),
  boom: (m) => vec(m.p) && within(m.r, 0, 40) && damage(m.dmg) && num(m.kb) && num(m.rx) && oneOf(ELEMENTS, m.el) && bool(m.fx),
  cast: (m) => oneOf(SPELL_IDS, m.s) && vec(m.p) && vec(m.d) && within(m.pow, 0, 1e6) && within(m.r, 0, 80) && num(m.rx),
  use: (m) => id(m.id),
  take: (m) => id(m.id),
  revive: (m) => slot(m.slot),
  ready: () => true,
  feed: () => true,
  tune: (m) => oneOf(BOT_IDS, m.id),
  flare: (m) => vec(m.p),
  finish: (m) => id(m.id),
  chart: () => true,
  xp: (m) => num(m.mul) && m.mul >= 1 && m.mul < 4 && within(m.burn, 0, 10) && within(m.cold, 0, 5) && within(m.spread, 0, 20),
  fx: (m) => obj(m.fx) && known(FX, m.fx.f, m.fx),
};

const quest: Check = (v) => v === null || (obj(v) && oneOf(QUESTS, v.q) && id(v.id) && within(v.n, 0, 1000) && within(v.max, 0, 1000) && within(v.t, 0, 1000)
  && list(v.pts, 12, (p) => Array.isArray(p) && p.length === 4 && p.every((x) => within(x, -1000, 1000))));

const nums = (v: unknown, n: number, lo: number, hi: number) => Array.isArray(v) && v.length === n && v.every((x) => within(x, lo, hi));
const abyss: Check = (v) => v === null || (obj(v) && int(v.depth, 1, MAX_DEPTH) && oneOf(WAY_IDS, v.way) && oneOf(["walk", "trap", "hold", "drill", "lair", "rest"], v.st) && within(v.t, 0, 1000) && oneOf(["", ...TRIALS], v.trial) && within(v.wall, -1, 5000) && within(v.hush, 0, 60) && int(v.left, 0, 9)
  && within(v.s, 0, 5000) && within(v.fuel, 0, 1000) && within(v.light, 0, 100) && nums(v.bot, BOT_IDS.length, 0, 9) && int(v.brass, 0, 1e6)
  && nums(v.coal, MAX_PLAYERS, 0, 99) && nums(v.flares, MAX_PLAYERS, 0, 99) && Array.isArray(v.ways) && v.ways.length === 2 && v.ways.every((w) => oneOf(WAY_IDS, w))
  && list(v.items, 64, (p) => nums(p, 4, -1000, 2 ** 31)) && list(v.lights, 32, (p) => nums(p, 4, -1000, 1000)));

const HOST: Checks<HostMsg["k"]> = {
  welcome: (m) => int(m.slot, 1, MAX_PLAYERS - 1),
  lobby: (m) => list(m.players, MAX_PLAYERS, (p) => obj(p) && slot(p.slot) && typeof p.name === "string" && p.name.length <= 40 && int(p.color, 0, 7) && level(p.level) && weapons(p.weapons) && cls(p.cls) && skin(p.skin))
    && difficulty(m.difficulty) && bool(m.inRun) && typeof m.code === "string" && /^[A-Z0-9]{0,8}$/.test(m.code),
  stage: (m) => int(m.seed, 0, 2 ** 32) && stage(m.stage) && difficulty(m.difficulty) && int(m.level, 1, 500) && levelProblems(m.isle).length === 0 && int(m.sum, 0, 2 ** 32) && bool(m.camp) && bool(m.delve)
    && (m.at === null || (Array.isArray(m.at) && m.at.length === 2 && m.at.every((v) => within(v, -512, 512)))),
  chart: (m) => int(m.n, 1, MAX_PARTS) && int(m.i, 0, MAX_PARTS - 1) && int(m.sum, 0, 2 ** 32) && typeof m.part === "string" && m.part.length <= 30_000,
  hud: (m) => oneOf(PHASES, m.phase) && within(m.time, 0, 1e6) && num(m.threat) && level(m.level) && num(m.xp)
    && Array.isArray(m.beacons) && m.beacons.length === 3 && m.beacons.every((b) => within(b, 0, 1)) && int(m.active, -1, 2)
    && (m.boss === null || (obj(m.boss) && oneOf(ENEMY_IDS, m.boss.type) && within(m.boss.hp, 0, 1)))
    && obj(m.power) && int(m.power.on, 0, 2) && within(m.power.t, 0, 1000) && quest(m.quest)
    && (m.lock === null || (obj(m.lock) && within(m.lock.x, -512, 512) && within(m.lock.z, -512, 512) && within(m.lock.r, 1, 60) && int(m.lock.left, 0, 255) && int(m.lock.all, 1, 255)))
    && list(m.used, 256, id) && list(m.ready, MAX_PLAYERS, slot) && list(m.kills, MAX_PLAYERS, id)
    && list(m.votes, MAX_PLAYERS, slot) && abyss(m.abyss),
  die: (m) => id(m.id) && by(m.by) && oneOf(ENEMY_IDS, m.t) && vec(m.p) && int(m.rank, 0, 3) && int(m.affixes, 0, 0x3fff) && bool(m.crit) && within(m.sp, 0, 1000),
  proj: (m) => oneOf(PROJ_KINDS, m.kind) && damage(m.dmg) && num(m.home)
    && list(m.list, 256, (p) => Array.isArray(p) && p.length === 6 && p.every((v) => within(v, -1000, 1000))),
  tele: (m) => vec(m.p) && within(m.r, 0, 100) && within(m.delay, 0, 60) && damage(m.dmg) && color(m.color) && bool(m.big),
  ring: (m) => vec(m.p) && within(m.speed, 0.1, 500) && within(m.max, 0, 500) && damage(m.dmg) && color(m.color),
  line: (m) => vec(m.a) && vec(m.b) && within(m.w, 0, 20) && within(m.delay, 0, 60) && within(m.run, 0, 20) && damage(m.dmg) && color(m.color),
  snipe: (m) => id(m.id) && vec(m.a) && vec(m.b) && within(m.delay, 0, 10) && damage(m.dmg),
  zone: (m) => oneOf(ZONES, m.kind) && vec(m.p) && within(m.r, 0, 40) && within(m.dur, 0, 60) && damage(m.dmg),
  cue: (m) => oneOf(CUES, m.c) && vec(m.p),
  quest: (m) => oneOf(QUESTS, m.q) && oneOf(["start", "done", "fail"], m.state) && id(m.id),
  beams: (m) => id(m.id) && int(m.n, 1, 32) && num(m.a0) && num(m.w) && within(m.wind, 0, 60) && within(m.dur, 0, 60) && within(m.len, 0, 500) && damage(m.dmg),
  lull: (m) => within(m.warn, 0, 10) && within(m.dur, 0, 20) && damage(m.dmg),
  graft: (m) => id(m.id) && int(m.i, 0, 2) && bool(m.on),
  bond: (m) => id(m.a) && id(m.b) && within(m.t, 0, 10),
  pull: (m) => id(m.id) && within(m.dur, 0, 60) && within(m.force, 0, 500),
  boom: (m) => vec(m.p) && within(m.r, 0, 40) && oneOf(ELEMENTS, m.el) && by(m.by),
  cast: (m) => oneOf(SPELL_IDS, m.s) && vec(m.p) && vec(m.d) && by(m.by) && within(m.r, 0, 80) && within(m.dur, 0, 60),
  dn: (m) => list(m.list, 4096, (d) => Array.isArray(d) && d.length === 4 && d.every(num)),
  react: (m) => typeof m.r === "string" && Object.hasOwn(REACTIONS, m.r) && vec(m.p),
  drop: (m) => id(m.id) && vec(m.p),
  taken: (m) => id(m.id) && by(m.by),
  level: (m) => level(m.level),
  used: (m) => id(m.id) && by(m.by),
  beacon: (m) => int(m.i, 0, 2) && oneOf(["start", "done"], m.state),
  phase: (m) => oneOf(PHASES, m.phase) && (m.boss === undefined || oneOf(ENEMY_IDS, m.boss)),
  revive: (m) => slot(m.slot) && by(m.by),
  respawn: () => true,
  floor: (m) => int(m.depth, 1, MAX_DEPTH) && oneOf(WAY_IDS, m.way),
  end: ({ result: r }) => obj(r) && bool(r.win) && within(r.time, 0, 1e6) && stage(r.stage) && list(r.kills, MAX_PLAYERS, id)
    && int(r.beacons, 0, BIOMES.length * 3) && int(r.bosses, 0, BIOMES.length) && int(r.quests, 0, 1000) && difficulty(r.difficulty) && int(r.depth, 0, MAX_DEPTH),
  fx: (m) => slot(m.by) && obj(m.fx) && known(FX, m.fx.f, m.fx),
  leave: (m) => slot(m.slot),
};

function known(checks: Record<string, (m: Fields) => boolean>, kind: unknown, m: Fields) {
  return typeof kind === "string" && Object.hasOwn(checks, kind) && checks[kind](m);
}

function parse(raw: string, checks: Record<string, (m: Fields) => boolean>): unknown {
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  return obj(m) && known(checks, m.k, m) ? m : null;
}

/** Peers are untrusted: a malformed message must never reach the simulation. */
export const parseClientMsg = (raw: string) => parse(raw, CLIENT) as ClientMsg | null;
/** So is the host: anyone can open a room and share its link. */
export const parseHostMsg = (raw: string) => parse(raw, HOST) as HostMsg | null;
