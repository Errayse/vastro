import { clamp, makeNoise, makeRng, range, TAU, type Rng, type V3 } from "../core/util";
import { isLair } from "../data/abyss";
import type { Biome } from "../data/biomes";
import { levelLook } from "../data/looks";
import { planRun, type Level } from "../data/levels";
import { PLACED, type Quest } from "../data/story";
import type { Camp } from "./camp";
import { restAt, restSolids } from "./haven";
import type { Dump } from "./dump";
import { Flow } from "./flow";
import { offRail, railOf } from "./rail";
import { layVoid } from "./voids";
import { ARENA_R, CELL, CLIMB, gridOf, halfOf, LAND, layGround, scaleOf, VOID, type Place } from "./lands";

export { ARENA_R, CELL };
export const ABYSS_Y = -26;
/** Layouts tried before the level is taken as it is. */
const ATTEMPTS = 12;

export interface Cylinder {
  t: "c";
  x: number;
  z: number;
  r: number;
  y0: number;
  y1: number;
}
export interface Box {
  t: "b";
  x: number;
  z: number;
  hx: number;
  hz: number;
  c: number;
  s: number;
  y0: number;
  y1: number;
}
export type Collider = Cylinder | Box;

export interface Prop {
  model: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  s: number;
}
export interface Islet {
  x: number;
  y: number;
  z: number;
  r: number;
  seed: number;
}
export interface Pad extends V3 {
  vx: number;
  vy: number;
  vz: number;
}
export type PoiKind = "beacon" | "chest" | "altar" | "well" | "gate" | "tram" | "nest" | "quest" | "mailbox" | "stash" | "cave" | "haven" | "shrine" | "font" | "rift" | "cache" | "door" | "hearth";
export interface Poi extends V3 {
  id: number;
  kind: PoiKind;
  yaw: number;
  quest?: Quest;
  /** It stands on a floating rock: a pad under it throws there. */
  high?: boolean;
}
/** A steam grate: it erupts on the run's clock, so every screen sees the same eruption without a message. */
export interface Vent extends V3 {
  shift: number;
}
export const VENT_R = 1.7;
const VENT_PERIOD = 9;
const VENT_WARN = 1.3;
const VENT_BLOW = 1.1;
export interface RayHit {
  t: number;
  nx: number;
  ny: number;
  nz: number;
}

/** Collision size per model at scale 1: ground radius and height of the solid part. */
export const SOLID: Record<string, { r: number; h: number } | undefined> = {
  tree_a: { r: 0.55, h: 6 }, tree_b: { r: 0.5, h: 5.5 }, tree_c: { r: 0.45, h: 6 }, mushroom: { r: 0.9, h: 3.4 },
  rock_a: { r: 1.7, h: 2.5 }, rock_b: { r: 1.4, h: 5 }, pillar: { r: 0.8, h: 4.6 }, crystal: { r: 1, h: 2.3 },
  lamp: { r: 0.2, h: 4 }, gear: { r: 1.8, h: 4 }, statue: { r: 1.25, h: 4 }, beacon: { r: 1.45, h: 9 },
  boat: { r: 1.7, h: 2.4 }, shellbig: { r: 0.95, h: 3 }, boiler: { r: 1.5, h: 4.4 }, clock: { r: 1, h: 6.2 }, face: { r: 2.1, h: 3.4 }, hand: { r: 1.1, h: 4 },
  heap: { r: 1.7, h: 2.6 }, snuffer: { r: 1.2, h: 4.2 }, cups: { r: 1.25, h: 4 }, horse: { r: 1.3, h: 2.6 }, blocks: { r: 1.5, h: 3.4 }, doorway: { r: 1.1, h: 4.4 }, chair: { r: 0.9, h: 5.4 },
  valve: { r: 0.45, h: 1.4 }, forge: { r: 0.8, h: 1.4 }, mailbox: { r: 0.3, h: 1.4 },
  stash: { r: 0.5, h: 0.8 }, chest: { r: 0.7, h: 0.9 }, altar: { r: 0.9, h: 1.1 }, well: { r: 0.95, h: 0.7 }, shrine: { r: 0.9, h: 1.1 }, font: { r: 0.95, h: 0.7 }, cache: { r: 0.7, h: 0.9 },
};

/** Flat room an errand needs around its place. */
const QUEST_ROOM: Record<Quest, number> = { fireflies: 5, pearls: 5, valves: 5, forge: 8, anchors: 5, duel: 12, race: 5, bells: 9, hunt: 5, star: 5 };

const BUCKET = 10;
/** Pull on a body going up and coming down, as in `Body`. */
const RISE = 24;
const FALL = RISE * 1.18;

/** Points no closer to each other than `gap`. */
class Spread {
  private readonly cells = new Map<number, { x: number; z: number }[]>();
  constructor(private readonly gap: number) {}
  add(x: number, z: number) {
    const i = Math.floor(x / this.gap);
    const j = Math.floor(z / this.gap);
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) if (this.cells.get(a * 4096 + b)?.some((o) => Math.hypot(o.x - x, o.z - z) < this.gap)) return false;
    const key = i * 4096 + j;
    const cell = this.cells.get(key);
    if (cell) cell.push({ x, z });
    else this.cells.set(key, [{ x, z }]);
    return true;
  }
}

export class World {
  readonly biome: Biome;
  /** Points along one side of the height grid, metres from the middle to its edge, and how many times wider than the first islands it is. */
  readonly grid: number;
  readonly half: number;
  readonly scale: number;
  heights!: Float32Array;
  /** The vault over an underground level, on the same grid. Null under the open sky. */
  roof: Float32Array | null = null;
  /** Metres to the edge of the ground, below zero over the emptiness: only in the abyss, where pieces of ground hang in the dark. */
  edge: Float32Array | null = null;
  /** The same heights without the rock, for whoever looks for a way on foot. */
  footing!: Float32Array;
  /** Trodden roads on the same grid, 0 to 1. */
  trail!: Float32Array;
  colliders: Collider[] = [];
  props: Prop[] = [];
  islets: Islet[] = [];
  pads: Pad[] = [];
  pois: Poi[] = [];
  vents: Vent[] = [];
  /** Water surface at high tide; about a third of the island goes under. */
  tideY = 0;
  spawn: V3 = { x: 0, y: 0, z: 0 };
  arena: V3 = { x: 0, y: 0, z: 0 };
  tramYaw = 0;
  /** Zones kept free of grass and trees: the arena, the tram and the beacons first. */
  clearings: { x: number; z: number; r: number }[] = [];
  /** Set only in a camp. */
  camp: Camp | null = null;
  /** The camp under the ground, on levels that have one. */
  haven: Camp | null = null;
  /** Walking distances from the tram. */
  walk!: Flow;
  /** Layouts thrown away before this one, and what is still wrong with it. */
  attempt = 0;
  faults: string[] = [];
  /** The same number on every screen that built the same island. */
  readonly sum: number;
  private readonly buckets = new Map<number, Collider[]>();
  private noise!: ReturnType<typeof makeNoise>;
  places: Place[] = [];
  private links: [number, number][] = [];

  constructor(readonly seed: number, readonly stage: number, readonly level: Level = planRun(seed)[stage], dump?: Dump) {
    this.biome = levelLook(level);
    this.scale = scaleOf(level);
    this.grid = gridOf(level);
    this.half = halfOf(this.grid);
    if (dump) {
      const { colliders, ...rest } = dump;
      Object.assign(this, rest);
      this.grid = Math.round(Math.sqrt(this.heights.length));
      this.half = halfOf(this.grid);
      for (const c of colliders) this.addCollider(c);
      this.footing = this.walkable();
      this.walk = new Flow(this.footing, this.spawn.x, this.spawn.z);
    } else {
      for (; ; this.attempt++) {
        this.build(makeRng(seed ^ (stage * 7919 + 13) ^ Math.imul(this.attempt, 0x9e3779b1)));
        this.faults = this.inspect();
        if (!this.faults.length || this.attempt >= ATTEMPTS - 1) break;
      }
    }
    this.haven = restAt(this);
    this.sum = this.checksum();
  }

  /** The island's own power; a camp has none. */
  get rule() {
    return this.camp || this.level.depth ? null : this.level.rule;
  }

  private build(rng: Rng) {
    this.colliders = [];
    this.props = [];
    this.islets = [];
    this.pads = [];
    this.pois = [];
    this.vents = [];
    this.clearings = [];
    this.buckets.clear();
    this.noise = makeNoise(Math.floor(rng() * 2 ** 31));
    const ground = this.level.land === "abyss" ? layVoid(this.level, rng, this.noise) : layGround(this.level, this.biome, rng, this.noise);
    this.heights = ground.heights;
    this.roof = ground.roof;
    this.edge = ground.edge;
    this.footing = this.walkable();
    this.trail = ground.trail;
    this.places = ground.places;
    this.links = ground.links;
    this.tideY = this.shareBelow(0.34) + 0.5;
    const [gate, tram, ...rest] = this.places;
    const beacons = rest.filter((p) => p.k === "beacon");
    for (const p of [gate, tram, ...beacons]) this.clearings.push({ x: p.x, z: p.z, r: p.r * 0.9 });

    const rest0 = rest.find((p) => p.k === "haven");
    if (rest0) {
      this.clearings.push({ x: rest0.x, z: rest0.z, r: 13 });
      this.addPoi("haven", rest0.x, rest0.z, Math.atan2(gate.x - rest0.x, gate.z - rest0.z));
      const camp = restAt(this);
      if (camp) for (const c of restSolids(camp)) this.addCollider(c);
    }

    this.arena = { x: gate.x, y: this.height(gate.x, gate.z), z: gate.z };
    const tramA = Math.atan2(tram.z, tram.x);
    this.tramYaw = tramA;
    if (this.level.depth) {
      this.layAbyss(rng, tramA);
      return;
    }
    // At the bottom of a dungeon the floor has given way: that is the road into the abyss. The treasure stands aside.
    if (this.level.delve) {
      this.addPoi("nest", gate.x + 13, gate.z, 0);
      this.addPoi("rift", gate.x, gate.z, 0);
    } else this.addPoi("gate", gate.x, gate.z, 0);
    for (const b of beacons) {
      this.addPoi("beacon", b.x, b.z, Math.atan2(gate.x - b.x, gate.z - b.z));
      this.solid("beacon", b.x, b.z, 1);
    }
    if (!this.level.delve) this.addPoi("tram", tram.x, tram.z, tramA);
    const ty = this.height(tram.x, tram.z);
    // The tram lies tangent to the island edge.
    const tx = tram.x + Math.cos(tramA) * 6;
    const tz = tram.z + Math.sin(tramA) * 6;
    if (this.level.delve) {
      // Lamps show the size of the hall at the bottom.
      for (let i = 0; i < 6; i++) {
        const x = gate.x + Math.cos((i / 6) * TAU + 0.5) * 15;
        const z = gate.z + Math.sin((i / 6) * TAU + 0.5) * 15;
        this.props.push({ model: "lamp", x, y: this.height(x, z) - 0.1, z, yaw: i, s: 1.15 });
        this.solid("lamp", x, z, 1.15);
      }
    }
    if (this.level.delve) this.mouth(tx, tz, Math.atan2(-Math.cos(tramA), -Math.sin(tramA)));
    else {
      this.addCollider({ t: "b", x: tx, z: tz, hx: 1.8, hz: 5.8, c: Math.cos(-tramA), s: Math.sin(-tramA), y0: ty - 1, y1: ty + 4 });
      this.props.push({ model: "tram", x: tx, y: ty + 0.3, z: tz, yaw: -tramA, s: 1 });
    }
    this.spawn = { x: tram.x - Math.cos(tramA) * 3, y: ty, z: tram.z - Math.sin(tramA) * 3 };
    this.walk = new Flow(this.footing, this.spawn.x, this.spawn.z);

    this.scatterIslets(rng);
    this.scatterPois(rng);
    if (!this.level.delve) this.fillGaps(rng);
    if (this.level.rule === "geysers") this.scatterVents(rng);
    this.scatterProps(rng);
    this.scatterPads(rng);
  }

  /** A floor of the abyss: the way down through the halls, hidden stores off it, and a hall at the end where the robot drills. */
  private layAbyss(rng: Rng, a: number) {
    const [gate, tram] = this.places;
    this.spawn = { x: tram.x - Math.cos(a) * 3, y: this.height(tram.x, tram.z), z: tram.z - Math.sin(a) * 3 };
    this.walk = new Flow(this.footing, this.spawn.x, this.spawn.z);
    const from = Math.atan2(this.spawn.z - gate.z, this.spawn.x - gate.x);
    const put = (kind: PoiKind, x: number, z: number, r: number) => {
      this.addPoi(kind, x, z, Math.atan2(gate.x - x, gate.z - z));
      this.clearings.push({ x, z, r });
      this.solid(kind, x, z, 1);
    };
    for (const turn of [Math.PI - 0.55, Math.PI + 0.55]) put("door", gate.x + Math.cos(from + turn) * 17, gate.z + Math.sin(from + turn) * 17, 4);
    // Water that washes the foul off stands only behind a master.
    if (isLair(this.level.depth ?? 1)) put("font", gate.x + Math.cos(from + Math.PI / 2) * 14, gate.z + Math.sin(from + Math.PI / 2) * 14, 3);
    // Room for a small camp: the crew rests here while the floor is quiet.
    put("hearth", gate.x + Math.cos(from - Math.PI / 2) * 12, gate.z + Math.sin(from - Math.PI / 2) * 12, 6);
    // Stores lie away from the robot's way: whoever wants them leaves the light.
    const rail = railOf(this);
    const halls = this.places.slice(2).map((p) => ({ p, d: offRail(rail, p.x, p.z) })).filter((o) => o.d > 11 && this.walk.far(o.p.x, o.p.z) < Infinity).sort((q, w) => q.d - w.d);
    for (const { p } of halls.slice(0, 6)) put("cache", p.x, p.z, 4);
    this.scatterProps(rng);
  }

  /** The halls where the dark can shut people in, the last one at the bottom. */
  get halls(): readonly { x: number; z: number; r: number }[] {
    return [...this.places.filter((p) => p.k === "spot"), ...this.places.slice(0, 1)];
  }

  /** What would spoil a run on this layout. */
  private inspect(): string[] {
    const out: string[] = [];
    if (this.level.depth) {
      const caches = this.pois.filter((p) => p.kind === "cache").length;
      if (this.pois.some((p) => this.walk.far(p.x, p.z) === Infinity)) out.push("не дойти в бездне");
      if (caches < 3) out.push("не хватило места: cache");
      const rail = railOf(this);
      const end = rail[rail.length - 1];
      if (Math.hypot(end.x - this.arena.x, end.z - this.arena.z) > 4 || end.s < 70 || end.s > 340) out.push("не дойти: arena");
      return out;
    }
    const count = (k: PoiKind) => this.pois.filter((p) => p.kind === k).length;
    for (const p of this.pois) if (!p.high && this.walk.far(p.x, p.z) === Infinity) out.push(`не дойти: ${p.kind}`);
    if (this.level.haven && !count("haven")) out.push("нет места для лагеря");
    if (count("beacon") !== 3 && !this.level.delve) out.push("маяков не три");
    for (const [k, n] of this.wanted()) if (count(k) < n) out.push(`не хватило места: ${k}`);
    if (this.level.rule === "geysers" && this.vents.length < this.many(6)) out.push("мало гейзеров");
    if (!this.roof && this.pads.length < this.many(3)) out.push("мало батутов");
    if (this.level.rule === "gaze" && this.shelter() < 0.6) out.push("негде прятаться от взгляда");
    if (this.level.rule === "tide") {
      const land = this.heights.filter((h, k) => h > -4 && !this.rock(k));
      const wet = land.filter((h) => h < this.tideY).length / land.length;
      if (wet > 0.55) out.push("прилив топит больше половины");
    }
    return out;
  }

  /** Share of the ground on foot that has something to hide behind within a short run. */
  private shelter() {
    const { half } = this;
    const step = 9 * this.scale;
    let all = 0;
    let safe = 0;
    for (let x = -half; x < half; x += step) {
      for (let z = -half; z < half; z += step) {
        if (this.walk.far(x, z) === Infinity) continue;
        all++;
        const y = this.height(x, z);
        if (this.colliders.some((c) => c.y1 > y + 2.6 && Math.hypot(c.x - x, c.z - z) < 18)) safe++;
      }
    }
    return safe / Math.max(1, all);
  }

  private checksum() {
    let h = 0x811c9dc5;
    const add = (v: number) => { h = Math.imul(h ^ Math.round(v * 32), 0x01000193); };
    for (const v of this.heights) add(v);
    for (const v of this.roof ?? []) add(v);
    for (const v of this.edge ?? []) add(v);
    for (const c of this.colliders) { add(c.x); add(c.z); add(c.y1); }
    for (const p of [...this.pois, ...this.pads, ...this.vents]) { add(p.x); add(p.z); add(p.y); }
    return h >>> 0;
  }

  /** Solid ground all around a point. */
  firm(x: number, z: number, r: number) {
    if (this.height(x, z) < -1 || this.room(x, z) < 3) return false;
    for (let i = 0; i < 8; i++) {
      const px = x + Math.cos((i / 8) * TAU) * r;
      const pz = z + Math.sin((i / 8) * TAU) * r;
      if (this.height(px, pz) < -3 || this.room(px, pz) < 3) return false;
    }
    return true;
  }

  /** Can one walk straight from one point to the other? */
  open(ax: number, az: number, bx: number, bz: number) {
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.ceil(d / CELL);
    let was = this.height(ax, az);
    for (let i = 1; i <= n; i++) {
      const h = this.height(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n);
      if (h < -3 || (this.roof && this.room(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n) < 2.4) || Math.abs(h - was) > (d / n) * CLIMB * 1.15) return false;
      was = h;
    }
    return true;
  }

  /** Height that the given share of the land lies below. */
  private shareBelow(share: number) {
    const land = this.heights.filter((h, k) => h > -3 && !this.rock(k)).sort();
    return land[Math.floor(land.length * share)] ?? 0;
  }

  /** 0 rests, 1 hisses, 2 blows; `k` runs from 0 to 1 within the state. */
  vent(v: Vent, time: number): { on: 0 | 1 | 2; k: number; n: number } {
    const t = time + v.shift;
    const n = Math.floor(t / VENT_PERIOD);
    const at = t - n * VENT_PERIOD;
    const rest = VENT_PERIOD - VENT_WARN - VENT_BLOW;
    if (at < rest) return { on: 0, k: at / rest, n };
    if (at < rest + VENT_WARN) return { on: 1, k: (at - rest) / VENT_WARN, n };
    return { on: 2, k: (at - rest - VENT_WARN) / VENT_BLOW, n };
  }

  height(x: number, z: number) {
    if (this.edge && this.sample(this.edge, x, z) < 0) return VOID;
    return this.sample(this.heights, x, z);
  }
  /** Height of the vault, endless under the open sky. */
  vault(x: number, z: number) {
    return this.roof ? this.sample(this.roof, x, z) : Infinity;
  }
  /** Metres between the floor and the vault, below zero inside the rock. */
  room(x: number, z: number) {
    return this.roof ? this.sample(this.roof, x, z) - this.sample(this.heights, x, z) : Infinity;
  }
  /** Is this grid point inside the rock, or off the ground of the abyss? */
  rock(k: number) {
    return (this.roof !== null && this.roof[k] - this.heights[k] < 1) || (this.edge !== null && this.edge[k] < 0);
  }

  private walkable() {
    const { heights, roof, edge } = this;
    if (edge) return heights.map((h, k) => (edge[k] < 0.5 ? VOID : h));
    return roof ? heights.map((h, k) => (roof[k] - h < 3 ? VOID : h)) : heights;
  }

  private sample(H: Float32Array, x: number, z: number) {
    const { grid, half } = this;
    const fx = clamp((x + half) / CELL, 0, grid - 1.001);
    const fz = clamp((z + half) / CELL, 0, grid - 1.001);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const u = fx - i;
    const v = fz - j;
    const k = j * grid + i;
    // Same diagonal as the render mesh, so feet never sink into a triangle.
    return u + v < 1
      ? H[k] + (H[k + 1] - H[k]) * u + (H[k + grid] - H[k]) * v
      : H[k + grid + 1] + (H[k + grid] - H[k + grid + 1]) * (1 - u) + (H[k + 1] - H[k + grid + 1]) * (1 - v);
  }

  normal(x: number, z: number): V3 {
    const e = 0.9;
    const nx = this.height(x - e, z) - this.height(x + e, z);
    const nz = this.height(x, z - e) - this.height(x, z + e);
    const l = Math.hypot(nx, 2 * e, nz);
    return { x: nx / l, y: (2 * e) / l, z: nz / l };
  }

  private addPoi(kind: PoiKind, x: number, z: number, yaw: number, quest?: Quest, high?: number) {
    this.pois.push({ id: this.pois.length, kind, x, y: high ?? this.height(x, z), z, yaw, ...(quest && { quest }), ...(high !== undefined && { high: true }) });
  }

  addCollider(c: Collider) {
    this.colliders.push(c);
    const r = c.t === "c" ? c.r : Math.hypot(c.hx, c.hz);
    const x0 = Math.floor((c.x - r - 2) / BUCKET);
    const x1 = Math.floor((c.x + r + 2) / BUCKET);
    const z0 = Math.floor((c.z - r - 2) / BUCKET);
    const z1 = Math.floor((c.z + r + 2) / BUCKET);
    for (let i = x0; i <= x1; i++) {
      for (let j = z0; j <= z1; j++) {
        const key = (i + 64) * 256 + j + 64;
        const b = this.buckets.get(key);
        if (b) b.push(c);
        else this.buckets.set(key, [c]);
      }
    }
  }

  near(x: number, z: number): readonly Collider[] {
    return this.buckets.get((Math.floor(x / BUCKET) + 64) * 256 + Math.floor(z / BUCKET) + 64) ?? [];
  }

  private solid(model: string, x: number, z: number, s: number, yOff = 0) {
    const d = SOLID[model];
    if (!d) return;
    const y = this.height(x, z) + yOff;
    this.addCollider({ t: "c", x, z, r: d.r * s, y0: y - 3, y1: y + d.h * s });
  }

  private free(x: number, z: number, r: number, shore = 8) {
    return this.firm(x, z, shore) && !this.clearings.some((c) => Math.hypot(c.x - x, c.z - z) < c.r + r);
  }
  /** A number that was right for the first islands, for one of this width. */
  private many(n: number, power = 1) {
    return Math.max(n, Math.round(n * this.scale ** power));
  }
  onTrail(x: number, z: number) {
    const i = Math.round((x + this.half) / CELL);
    const j = Math.round((z + this.half) / CELL);
    return (this.trail[j * this.grid + i] ?? 0) > 0.25;
  }

  /** What a level of this width must offer besides the beacons. */
  private wanted(): [PoiKind, number][] {
    // What only the dungeons have.
    const only: [PoiKind, number][] = this.roof ? [["shrine", 1], ["font", 1]] : [];
    if (this.level.delve) return [["nest", 1], ["chest", 3], ["altar", 1], ["well", 1], ...only];
    return [["cave", 1], ["quest", Math.min(PLACED.length, this.many(2, 1.2))], ["nest", this.many(1, 1.25)], ["altar", this.many(1, 0.8)], ["mailbox", 1], ["chest", this.many(4, 0.8)], ["well", this.many(2)], ...only];
  }

  private scatterPois(rng: Rng) {
    const kinds = this.wanted().flatMap(([k, n]) => Array.from({ length: n }, () => k));
    // The level's own errands come first. A wide island has more of them, no two alike.
    const others = PLACED.filter((q) => !this.level.events.includes(q));
    const errands: Quest[] = [...this.level.events];
    while (others.length) errands.push(...others.splice(Math.floor(rng() * others.length), 1));
    const rest = this.places.filter((p) => p.k === "spot");
    // The best of the floating rocks carry a chest each.
    const rocks = this.islets.filter((o) => o.r > 4.2 && this.walk.far(o.x, o.z) < Infinity && o.y - this.height(o.x, o.z) < 14);
    // Nobody can reach a rock without a pad that throws there.
    const lifts = new Map(rocks.map((o) => [o, this.lift(o)]));
    for (let i = rocks.length - 1; i >= 0; i--) if (!lifts.get(rocks[i])) rocks.splice(i, 1);
    let high = this.many(this.level.secrets ?? 1, 0.8) * Math.sign(this.level.secrets ?? 1);
    const lone = 60 * this.scale ** 0.4;
    for (const kind of kinds) {
      const quest = kind === "quest" ? errands.shift() : undefined;
      if (kind === "chest" && high > 0 && rocks.length) {
        high--;
        const [o] = rocks.splice(Math.floor(rng() * rocks.length), 1);
        const pad = lifts.get(o);
        if (pad) {
          this.pads.push(pad);
          // Nothing grows in the way of the throw.
          for (const k of [0, 0.25, 0.5]) this.clearings.push({ x: pad.x + (o.x - pad.x) * k, z: pad.z + (o.z - pad.z) * k, r: 2.6 });
        }
        this.addPoi(kind, o.x, o.z, rng() * TAU, undefined, o.y);
        this.addCollider({ t: "c", x: o.x, z: o.z, r: 0.7, y0: o.y - 0.5, y1: o.y + 0.9 });
        continue;
      }
      const r = kind === "nest" || kind === "cave" ? 9 : quest ? QUEST_ROOM[quest] : 4;
      const put = (x: number, z: number) => {
        if (kind === "cave") {
          this.clearings.push({ x, z, r });
          this.mouth(x, z, Math.atan2(this.spawn.x - x, this.spawn.z - z));
          return;
        }
        this.addPoi(kind, x, z, Math.atan2(this.arena.x - x, this.arena.z - z), quest);
        this.clearings.push({ x, z, r });
        this.solid(kind === "nest" ? "chest" : quest === "forge" ? "forge" : kind, x, z, 1);
      };
      // Places of the route come first, then any free ground. Errands lie apart from each other.
      const apart = (x: number, z: number, d: number) => !quest || !this.pois.some((p) => p.quest && Math.hypot(p.x - x, p.z - z) < d);
      const at = rest.findIndex((p) => apart(p.x, p.z, lone));
      if (at >= 0) {
        const [p] = rest.splice(at, 1);
        put(p.x, p.z);
        continue;
      }
      for (let tries = 0; tries < 900; tries++) {
        const x = range(rng, -this.half, this.half);
        const z = range(rng, -this.half, this.half);
        if (this.walk.far(x, z) === Infinity || this.normal(x, z).y < 0.93 || !this.free(x, z, tries < 500 ? r + 5 : r + 1, 5)) continue;
        if (kind !== "nest" && !quest && this.onTrail(x, z)) continue;
        if (tries < 600 && !apart(x, z, lone)) continue;
        put(x, z);
        break;
      }
    }
  }

  /** The way into the ground and out of it: an arch between rocks, open toward `yaw`. */
  private mouth(x: number, z: number, yaw: number) {
    this.addPoi("cave", x, z, yaw);
    const s = 0.85;
    const right = { x: Math.cos(yaw), z: -Math.sin(yaw) };
    this.props.push({ model: "arch", x, y: this.height(x, z) - 0.1, z, yaw, s });
    for (const side of [-1, 1]) {
      const px = x + right.x * 2.57 * s * side;
      const pz = z + right.z * 2.57 * s * side;
      const y = this.height(px, pz);
      this.addCollider({ t: "c", x: px, z: pz, r: 1.05 * s, y0: y - 3, y1: y + 6.4 * s });
      const rx = x + right.x * 4.6 * side - Math.sin(yaw) * 1.2;
      const rz = z + right.z * 4.6 * side - Math.cos(yaw) * 1.2;
      this.props.push({ model: "rock_b", x: rx, y: this.height(rx, rz) - 0.3, z: rz, yaw: yaw + side, s: 1.1 });
      this.solid("rock_b", rx, rz, 1.1);
    }
  }

  /** Where people would walk for long and meet nothing, something stands: a ruin with a stash, a chest, a spring, a nest. */
  private fillGaps(rng: Rng) {
    const step = 8;
    const spots: { x: number; z: number; d: number }[] = [];
    for (let x = -this.half + 4; x < this.half; x += step) {
      for (let z = -this.half + 4; z < this.half; z += step) {
        if (this.walk.far(x, z) === Infinity) continue;
        const d = this.pois.reduce((a, p) => Math.min(a, Math.hypot(p.x - x, p.z - z)), Infinity);
        spots.push({ x, z, d });
      }
    }
    const good = spots.filter((s) => this.normal(s.x, s.z).y > 0.9 && !this.onTrail(s.x, s.z) && this.free(s.x, s.z, 7, 5));
    const bag: PoiKind[] = [];
    // Gifts stay as rare as they were: the rest are stashes with a handful of sparks.
    const left: Partial<Record<PoiKind, number>> = { nest: this.many(1), altar: 1, chest: this.many(3, 0.8), well: this.many(2) };
    for (let n = 0; n < 80; n++) {
      // The loneliest place that can hold something.
      let best: (typeof good)[number] | null = null;
      for (const s of good) if (s.d > (best?.d ?? 36)) best = s;
      if (!best) break;
      const at = best;
      if (!bag.length) bag.push("stash", "chest", "stash", "well", "stash", "nest", "stash", "chest", "altar", "stash");
      let kind = bag.splice(Math.floor(rng() * bag.length), 1)[0];
      const more = left[kind];
      if (more === 0) kind = "stash";
      else if (more) left[kind] = more - 1;
      this.site(rng, kind, at.x, at.z);
      for (const s of good) s.d = Math.min(s.d, Math.hypot(s.x - at.x, s.z - at.z));
    }
  }

  private site(rng: Rng, kind: PoiKind, x: number, z: number) {
    this.addPoi(kind, x, z, rng() * TAU);
    this.clearings.push({ x, z, r: kind === "nest" ? 9 : 5.5 });
    this.solid(kind === "nest" ? "chest" : kind, x, z, 1);
    // What is left of a house, a ring of stones, or a pair of big things with rubble around.
    const { props, landmarks } = this.biome;
    const pick = (list: readonly string[]) => list[Math.floor(rng() * list.length)];
    const turn = rng() * TAU;
    const ring = kind === "nest" ? 11 : range(rng, 6.5, 8.5);
    const plan = Math.floor(rng() * 3);
    const put = (model: string, a: number, r: number, s: number) => {
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      const top = (SOLID[model]?.h ?? 7) * s;
      if (model === "arch" || this.onTrail(px, pz) || !this.firm(px, pz, 2) || Math.abs(this.height(px, pz) - this.height(x, z)) > 3 || this.room(px, pz) < top + 1) return;
      this.props.push({ model, x: px, y: this.height(px, pz) - 0.12 * s, z: pz, yaw: Math.PI / 2 - a, s });
      this.solid(model, px, pz, s);
    };
    const n = plan === 1 ? 7 : 5;
    const stone = pick(["pillar", "rock_b", "statue", pick(props)]);
    for (let i = 0; i < n; i++) {
      const a = turn + (i / n) * TAU;
      if (plan === 0) put(i ? pick(["pillar", "pillar", "rock_a"]) : "statue", a, ring, range(rng, 0.8, 1.25));
      else if (plan === 1) put(stone, a, ring, range(rng, 0.65, 0.95));
      else put(i ? pick(props) : pick(landmarks), a, ring + (i ? 0 : 1.5), i ? range(rng, 0.6, 1.1) : range(rng, 1, 1.4));
    }
    put("lamp", turn + 0.35, ring - 2, 0.9);
  }

  private scatterVents(rng: Rng) {
    for (let n = 0, tries = 0; n < this.many(16, 1.5) && tries < 4000; tries++) {
      const x = range(rng, -this.half, this.half);
      const z = range(rng, -this.half, this.half);
      const near = this.pois.some((p) => p.kind === "beacon" && Math.hypot(p.x - x, p.z - z) < 13);
      if (this.walk.far(x, z) === Infinity || !this.firm(x, z, 5) || this.normal(x, z).y < 0.96) continue;
      if (!near && !this.free(x, z, 2.5, 5)) continue;
      if (this.pois.some((p) => Math.hypot(p.x - x, p.z - z) < 5) || this.vents.some((v) => Math.hypot(v.x - x, v.z - z) < 16)) continue;
      this.vents.push({ x, y: this.height(x, z), z, shift: rng() * VENT_PERIOD });
      this.clearings.push({ x, z, r: 2 });
      n++;
    }
  }

  private scatterIslets(rng: Rng) {
    const keep = this.places.filter((p) => p.k !== "spot");
    const most = this.roof ? 12000 : 2000;
    for (let n = 0, tries = 0; n < this.many(15, 1.5) && tries < most; tries++) {
      const a = rng() * TAU;
      const d = Math.sqrt(rng()) * 112 * this.scale;
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      const r = range(rng, 3.2, 6.4);
      // Between the pieces of a broken island the rocks hang level with its ground.
      const ground = this.height(x, z) < -4 ? this.arena.y - 9 : this.height(x, z);
      const y = ground + range(rng, 9, 19);
      if (this.vault(x, z) < y + 4.5 || this.room(x, z) < 9) continue;
      if (this.islets.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + r + 7)) continue;
      if (keep.some((p) => Math.hypot(p.x - x, p.z - z) < r + (p.k === "gate" ? 20 : 8))) continue;
      // No cliff may grow through a rock.
      let clear = true;
      for (let i = 0; i < 8 && clear; i++) clear = this.height(x + Math.cos((i / 8) * TAU) * r, z + Math.sin((i / 8) * TAU) * r) < y - r * 0.6 - 3;
      if (!clear) continue;
      this.islets.push({ x, y, z, r, seed: Math.floor(rng() * 1e6) });
      this.addCollider({ t: "c", x, z, r: r * 0.97, y0: y - r * 0.55, y1: y });
      n++;
    }
  }

  private scatterProps(rng: Rng) {
    const wood = this.level.land === "forest";
    // The robot must have a clean road, and nothing may stand where it would walk through it.
    const rail = this.level.depth ? railOf(this) : null;
    const place = (list: readonly string[], count: number, minGap: number, s0: number, s1: number, tree = false) => {
      const own = new Spread(minGap);
      for (let n = 0, tries = 0; n < count && tries < count * 30; tries++) {
        const x = range(rng, -this.half, this.half);
        const z = range(rng, -this.half, this.half);
        if (this.onTrail(x, z) || !this.free(x, z, tree ? 1.5 : 2.5, tree ? 3 : 6) || this.normal(x, z).y < 0.8) continue;
        // Trees gather in groves instead of an even sprinkle.
        if (tree && !wood && this.noise.fbm(x * 0.03 + 50, z * 0.03, 2) < -0.06) continue;
        if (rail && offRail(rail, x, z) < 3.6) continue;
        if (!own.add(x, z)) continue;
        const model = list[Math.floor(rng() * list.length)];
        const s = range(rng, s0, s1);
        if (this.roof && this.room(x, z) < (SOLID[model]?.h ?? 8) * s + 1) continue;
        this.props.push({ model, x, y: this.height(x, z) - 0.15 * s, z, yaw: rng() * TAU, s });
        if (model === "arch") {
          const p = this.props[this.props.length - 1];
          for (const side of [-1, 1]) {
            const ax = x + Math.cos(p.yaw) * 2.57 * s * side;
            const az = z - Math.sin(p.yaw) * 2.57 * s * side;
            const y = this.height(ax, az);
            this.addCollider({ t: "c", x: ax, z: az, r: 1.05 * s, y0: y - 3, y1: y + 6.4 * s });
          }
        } else {
          this.solid(model, x, z, s);
        }
        n++;
      }
    };
    place(this.biome.landmarks, this.many(11, 1.6), 26, 0.95, 1.6);
    const many = { few: 0.55, normal: 1, many: 1.25 }[this.level.trees ?? "normal"];
    place(this.biome.trees, Math.round((this.level.land === "abyss" ? 60 : LAND[this.level.land].trees) * many * this.scale ** 1.9), wood ? 4.6 : 5, wood ? 0.95 : 0.75, wood ? 1.7 : 1.45, true);
    place(this.biome.props, this.many(62, 1.7), 11, 0.8, 1.7);
    if (this.level.depth) return;
    this.lightRoads();
    for (const p of this.pois) {
      if (p.kind !== "beacon" && p.kind !== "gate") continue;
      const n = p.kind === "gate" ? 8 : 4;
      const r = p.kind === "gate" ? ARENA_R - 1 : 12.5;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + 0.3;
        const x = p.x + Math.cos(a) * r;
        const z = p.z + Math.sin(a) * r;
        const model = i % 2 ? "lamp" : p.kind === "gate" ? "pillar" : "lamp";
        const s = p.kind === "gate" && model === "pillar" ? 1.3 : 1;
        this.props.push({ model, x, y: this.height(x, z) - 0.05, z, yaw: Math.PI / 2 - a, s });
        this.solid(model, x, z, s);
      }
    }
  }

  /** Lamps lead from place to place along the roads. */
  private lightRoads() {
    const lamps: { x: number; z: number }[] = [];
    for (const [i, j] of this.links) {
      const a = this.places[i];
      const b = this.places[j];
      const flow = new Flow(this.footing, b.x, b.z, Math.hypot(a.x - b.x, a.z - b.z) * 1.7 + 30);
      let p: { x: number; z: number } | null = { x: a.x, z: a.z };
      for (let k = 0; k < 60 && p && lamps.length < this.many(44, 1.2); k++) {
        const q: { x: number; z: number } | null = flow.next(this, p.x, p.z);
        if (!q) break;
        const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
        const side = k % 2 ? 1 : -1;
        const x = p.x - ((q.z - p.z) / l) * 2.6 * side;
        const z = p.z + ((q.x - p.x) / l) * 2.6 * side;
        p = q;
        if (!this.firm(x, z, 1.2) || !this.free(x, z, 0.5, 1) || lamps.some((o) => Math.hypot(o.x - x, o.z - z) < 20)) continue;
        lamps.push({ x, z });
        this.props.push({ model: "lamp", x, y: this.height(x, z) - 0.1, z, yaw: Math.atan2(q.x - x, q.z - z), s: 0.9 });
        this.solid("lamp", x, z, 0.9);
      }
    }
  }

  private scatterPads(rng: Rng) {
    for (let n = 0, tries = 0; n < this.many(9, 1.5) && tries < 4000; tries++) {
      const x = range(rng, -this.half, this.half);
      const z = range(rng, -this.half, this.half);
      if (this.walk.far(x, z) === Infinity || !this.free(x, z, 3, 4) || this.normal(x, z).y < 0.95) continue;
      if (this.pads.some((p) => Math.hypot(p.x - x, p.z - z) < 24)) continue;
      const pad = this.aimPad(rng, x, z, tries < 2600 ? 12 : 0);
      if (!pad) continue;
      this.pads.push(pad);
      this.clearings.push({ x, z, r: 2 });
      n++;
    }
  }

  /** A pad throws to solid ground: over a gap, up a ledge, or just far ahead. `gain` asks for a way much shorter than on foot. */
  private aimPad(rng: Rng, x: number, z: number, gain: number): Pad | null {
    const y = this.height(x, z);
    for (let i = 0; i < 10; i++) {
      const a = rng() * TAU;
      const d = range(rng, 22, Math.min(70, 30 + 14 * this.scale));
      const tx = x + Math.cos(a) * d;
      const tz = z + Math.sin(a) * d;
      const up = this.height(tx, tz) - y;
      if (up < -20 || up > 32 || !this.firm(tx, tz, 4) || this.normal(tx, tz).y < 0.85) continue;
      if (this.clearings.some((c) => Math.hypot(c.x - tx, c.z - tz) < 3)) continue;
      if (gain && this.open(x, z, tx, tz)) continue;
      const vy = Math.max(25, d * 0.58, Math.sqrt(2 * RISE * (up + 5)));
      const top = (vy * vy) / (2 * RISE);
      const time = vy / RISE + Math.sqrt((2 * (top - up)) / FALL);
      const v = d / time;
      if (v > 22) continue;
      let clear = true;
      for (let k = 1; k < 24 && clear; k++) {
        const t = (time * k) / 24;
        const rise = vy / RISE;
        const h = y + (t < rise ? vy * t - (RISE * t * t) / 2 : top - (FALL * (t - rise) ** 2) / 2);
        const px = x + Math.cos(a) * v * t;
        const pz = z + Math.sin(a) * v * t;
        clear = this.vault(px, pz) > h + 2.2 && this.height(px, pz) < h + (k > 19 ? 1 : -1.5) && !this.islets.some((o) => Math.hypot(o.x - px, o.z - pz) < o.r + 0.5 && Math.abs(o.y - o.r * 0.3 - h) < o.r * 0.5 + 2);
      }
      if (clear) return { x, y, z, vx: Math.cos(a) * v, vy, vz: Math.sin(a) * v };
    }
    return null;
  }

  /** A pad on the ground that throws onto a floating rock, from the first side where the way up is free. */
  private lift(o: Islet): Pad | null {
    for (const d of [13, 16, 19, 22, 25]) {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * TAU + d;
        const x = o.x - Math.cos(a) * d;
        const z = o.z - Math.sin(a) * d;
        if (this.walk.far(x, z) === Infinity || !this.free(x, z, 2.5, 3) || this.normal(x, z).y < 0.93) continue;
        const y = this.height(x, z);
        const up = o.y - y;
        if (up < 4 || up > 24) continue;
        const vy = Math.sqrt(2 * RISE * (up + 5));
        const rise = vy / RISE;
        const top = up + 5;
        // It comes down beside the chest, not on its lid.
        const time = rise + Math.sqrt((2 * 5) / FALL);
        const v = (d - 1.8) / time;
        let clear = true;
        for (let k = 1; k <= 30 && clear; k++) {
          const t = (time * k) / 30;
          const h = y + (t < rise ? vy * t - (RISE * t * t) / 2 : top - (FALL * (t - rise) ** 2) / 2);
          const px = x + Math.cos(a) * v * t;
          const pz = z + Math.sin(a) * v * t;
          clear = this.vault(px, pz) > h + 2.2 && this.height(px, pz) < h + 0.3
            && !this.resolve({ x: px, y: h + 0.3, z: pz }, 0.6, 1.8, 0)
            && !this.islets.some((q) => Math.hypot(q.x - px, q.z - pz) < q.r + 0.7 && h + 2 > q.y - q.r * 0.6 && h < q.y - (q === o ? 0.05 : 0));
        }
        if (clear) return { x, y, z, vx: Math.cos(a) * v, vy, vz: Math.sin(a) * v };
      }
    }
    return null;
  }

  isClear(x: number, z: number) {
    return this.clearings.some((c) => Math.hypot(c.x - x, c.z - z) < c.r);
  }

  /** Highest surface under a body whose feet are at `y`, reachable with `step`. */
  ground(x: number, z: number, y: number, step: number) {
    let g = this.height(x, z);
    for (const c of this.near(x, z)) {
      if (c.y1 > y + step || c.y1 <= g) continue;
      if (inside(c, x, z, 0.12)) g = c.y1;
    }
    return g;
  }

  /** Pushes a vertical body out of colliders. Returns true when something blocked it. */
  resolve(p: V3, r: number, h: number, step: number) {
    let hit = false;
    for (const c of this.near(p.x, p.z)) {
      if (p.y + h <= c.y0 || p.y + step >= c.y1) continue;
      if (c.t === "c") {
        const dx = p.x - c.x;
        const dz = p.z - c.z;
        const d = Math.hypot(dx, dz);
        const min = c.r + r;
        if (d >= min) continue;
        const k = d > 1e-4 ? min / d : 0;
        p.x = c.x + (k ? dx * k : min);
        p.z = c.z + (k ? dz * k : 0);
        hit = true;
      } else {
        const dx = p.x - c.x;
        const dz = p.z - c.z;
        const lx = dx * c.c - dz * c.s;
        const lz = dx * c.s + dz * c.c;
        const px = c.hx + r - Math.abs(lx);
        const pz = c.hz + r - Math.abs(lz);
        if (px <= 0 || pz <= 0) continue;
        const ox = px < pz ? lx + Math.sign(lx || 1) * px : lx;
        const oz = px < pz ? lz : lz + Math.sign(lz || 1) * pz;
        p.x = c.x + ox * c.c + oz * c.s;
        p.z = c.z - ox * c.s + oz * c.c;
        hit = true;
      }
    }
    return hit;
  }

  /** Lowest collider underside above the feet, for ceilings. */
  ceiling(x: number, z: number, y: number) {
    let top = this.vault(x, z);
    for (const c of this.near(x, z)) if (c.y0 > y + 0.5 && c.y0 < top && inside(c, x, z, 0)) top = c.y0;
    return top;
  }

  /** Inside the ground or above the vault. */
  private buried(x: number, y: number, z: number) {
    return y < this.height(x, z) || (this.roof !== null && y > this.vault(x, z));
  }

  raycast(o: V3, d: V3, max: number): RayHit | null {
    const { half } = this;
    let best: RayHit | null = null;
    let t = 0;
    let prev = 0;
    const step = 0.9;
    while (t < max) {
      t = Math.min(max, t + step + t * 0.012);
      const x = o.x + d.x * t;
      const z = o.z + d.z * t;
      if (Math.abs(x) > half || Math.abs(z) > half) {
        if (x * d.x > 0 && Math.abs(x) > half) break;
        if (z * d.z > 0 && Math.abs(z) > half) break;
        prev = t;
        continue;
      }
      if (this.buried(x, o.y + d.y * t, z)) {
        let a = prev;
        let b = t;
        for (let i = 0; i < 7; i++) {
          const m = (a + b) / 2;
          if (this.buried(o.x + d.x * m, o.y + d.y * m, o.z + d.z * m)) b = m;
          else a = m;
        }
        const n = this.normal(o.x + d.x * b, o.z + d.z * b);
        const under = o.y + d.y * b > this.vault(o.x + d.x * b, o.z + d.z * b) - 0.1;
        best = under ? { t: b, nx: 0, ny: -1, nz: 0 } : { t: b, nx: n.x, ny: n.y, nz: n.z };
        max = b;
        break;
      }
      prev = t;
    }
    // From square to square along the ray: whatever is far from it is never looked at.
    let i = Math.floor(o.x / BUCKET);
    let j = Math.floor(o.z / BUCKET);
    const si = d.x > 0 ? 1 : -1;
    const sj = d.z > 0 ? 1 : -1;
    const di = Math.abs(d.x) > 1e-9 ? BUCKET / Math.abs(d.x) : Infinity;
    const dj = Math.abs(d.z) > 1e-9 ? BUCKET / Math.abs(d.z) : Infinity;
    let ti = di === Infinity ? Infinity : ((si > 0 ? i + 1 : i) * BUCKET - o.x) / d.x;
    let tj = dj === Infinity ? Infinity : ((sj > 0 ? j + 1 : j) * BUCKET - o.z) / d.z;
    for (let enter = 0; enter <= max && Math.abs(i) < 64 && Math.abs(j) < 64; ) {
      for (const c of this.buckets.get((i + 64) * 256 + j + 64) ?? []) {
        const h = c.t === "c" ? rayCylinder(o, d, c) : rayBox(o, d, c);
        if (h && h.t < max && h.t > 0) {
          best = h;
          max = h.t;
        }
      }
      if (ti < tj) {
        enter = ti;
        ti += di;
        i += si;
      } else {
        enter = tj;
        tj += dj;
        j += sj;
      }
    }
    return best;
  }

  /** True when nothing solid stands between two points. */
  clear(a: V3, b: V3) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const l = Math.hypot(dx, dy, dz);
    if (l < 0.5) return true;
    return !this.raycast(a, { x: dx / l, y: dy / l, z: dz / l }, l - 0.3);
  }
}

function inside(c: Collider, x: number, z: number, pad: number) {
  const dx = x - c.x;
  const dz = z - c.z;
  if (c.t === "c") return dx * dx + dz * dz < (c.r + pad) ** 2;
  return Math.abs(dx * c.c - dz * c.s) < c.hx + pad && Math.abs(dx * c.s + dz * c.c) < c.hz + pad;
}

function rayCylinder(o: V3, d: V3, c: Cylinder): RayHit | null {
  const ox = o.x - c.x;
  const oz = o.z - c.z;
  const a = d.x * d.x + d.z * d.z;
  const b = ox * d.x + oz * d.z;
  const q = ox * ox + oz * oz - c.r * c.r;
  if (a > 1e-7) {
    const disc = b * b - a * q;
    if (disc < 0) return null;
    const t = (-b - Math.sqrt(disc)) / a;
    const y = o.y + d.y * t;
    if (t > 0 && y >= c.y0 && y <= c.y1) return { t, nx: (ox + d.x * t) / c.r, ny: 0, nz: (oz + d.z * t) / c.r };
  }
  if (Math.abs(d.y) > 1e-6) {
    const cap = d.y < 0 ? c.y1 : c.y0;
    const t = (cap - o.y) / d.y;
    if (t > 0 && (ox + d.x * t) ** 2 + (oz + d.z * t) ** 2 <= c.r * c.r) return { t, nx: 0, ny: d.y < 0 ? 1 : -1, nz: 0 };
  }
  return null;
}

function rayBox(o: V3, d: V3, b: Box): RayHit | null {
  const dx = o.x - b.x;
  const dz = o.z - b.z;
  const lo = [dx * b.c - dz * b.s, o.y - (b.y0 + b.y1) / 2, dx * b.s + dz * b.c];
  const ld = [d.x * b.c - d.z * b.s, d.y, d.x * b.s + d.z * b.c];
  const he = [b.hx, (b.y1 - b.y0) / 2, b.hz];
  let t0 = 0;
  let t1 = Infinity;
  let axis = -1;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(ld[i]) < 1e-7) {
      if (Math.abs(lo[i]) > he[i]) return null;
      continue;
    }
    let a = (-he[i] - lo[i]) / ld[i];
    let c = (he[i] - lo[i]) / ld[i];
    if (a > c) [a, c] = [c, a];
    if (a > t0) {
      t0 = a;
      axis = i;
    }
    t1 = Math.min(t1, c);
    if (t0 > t1) return null;
  }
  if (axis < 0) return null;
  const n = [0, 0, 0];
  n[axis] = -Math.sign(ld[axis]);
  return { t: t0, nx: n[0] * b.c + n[2] * b.s, ny: n[1], nz: -n[0] * b.s + n[2] * b.c };
}
