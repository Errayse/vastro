import { makeNoise, makeRng, lerp, range, smoothstep, TAU, type V3 } from "../core/util";
import { HOME, type Level } from "../data/levels";
import { CELL, halfOf, VOID } from "./lands";
import { SOLID, World, type Collider, type Prop } from "./world";

export type SpotKind = "fire" | "bench" | "rack" | "mirror" | "vera" | "guest" | "shop";
export interface Spot extends V3 {
  kind: SpotKind;
  yaw: number;
}
export interface Target {
  x: number;
  z: number;
  yaw: number;
  /** How far it rides to each side; 0 stands still. */
  swing: number;
}
export interface Camp {
  spots: Spot[];
  targets: Target[];
  /** Where the shooter stands, and the boards that tell the distance from there. */
  line: V3 & { yaw: number };
  marks: (V3 & { yaw: number; metres: number })[];
  /** Tops of the poles that carry the string lights, in order around the fire. */
  poles: V3[];
  tents: (V3 & { yaw: number })[];
  seats: (V3 & { yaw: number })[];
}

/** Points along one side of a camp. */
const GRID = 161;
const HALF = halfOf(GRID);

interface Plan {
  name: string;
  lore: string;
  /** Which way the range looks. */
  turn: number;
  /** Height of the land around the clearing, its steps, and how wild it is. */
  rim: number;
  step: number;
  trees: number;
  /** Things of this chapter: model, side, forward, turn, scale. */
  props: readonly (readonly [string, number, number, number, number])[];
}

/** Side and forward metres are counted from the fire; forward is where the range looks, the tram stands behind. */
const PLANS: readonly Plan[] = [
  {
    name: "Лагерь под лодкой", lore: "Море ушло и забыло лодку. Под ней сухо, тепло и можно пристрелять оружие.",
    turn: 0.5, rim: 2.2, step: 0, trees: 46,
    props: [
      ["boat", -18, 9, 1.1, 1.25], ["shellbig", -5, 15, 2.4, 0.8], ["shellbig", 13, -9, 0.6, 1], ["mushroom", -20, -8, 0, 1.3], ["mushroom", -10, 19, 1, 1.1],
      ["statue", -10, -15, 0.7, 0.9], ["rock_a", 19, -4, 0, 1], ["rock_a", -1, 22, 2, 0.9], ["pillar", 13, -15, 0, 0.9],
    ],
  },
  {
    name: "Лагерь у тёплого котла", lore: "Один котёл здесь ещё дышит. Возле него сушат сапоги и чинят стволы.",
    turn: 2.6, rim: 7.4, step: 3.7, trees: 34,
    props: [
      ["boiler", -17, 11, 0.9, 1.1], ["clock", -17, -10, 0.7, 0.85], ["gear", 14, -10, 0.4, 0.9], ["gear", -6, 19, 2, 0.8], ["valve", -12.5, 10.5, 0.8, 1.2],
      ["rock_b", 20, -2, 0, 0.8], ["pillar", 9, -17, 0, 0.9], ["rock_a", -22, 1, 1, 0.9],
    ],
  },
  {
    name: "Лагерь в ладони", lore: "Кто-то огромный прикрыл это место рукой. Здесь почти не слышно Затмения.",
    turn: 4.4, rim: 4.6, step: 0, trees: 38,
    props: [
      ["hand", -18, 10, 0.9, 1.2], ["face", -4, 22, 2.9, 0.9], ["statue", 14, -10, 5.4, 1], ["statue", -10, -16, 0.6, 0.85], ["crystal", -21, -4, 0, 1.1],
      ["crystal", 19, -5, 1, 0.8], ["crystal", -11, 18, 2, 0.7], ["pillar", 9, -18, 0, 0.9],
    ],
  },
];

const GROUND = 5;
const LINE = { s: 10, f: 14 };
const TARGETS: readonly (readonly [number, number, number])[] = [[6, 22, 0], [15, 28, 0], [16.4, 29.4, 0], [14.6, 30.2, 0], [9, 34, 0], [10, 44, 5], [12, 59, 0]];
const MARKS = [10, 20, 30, 45] as const;
/** Half the width of the lane kept free of trees. */
const LANE = 11;

/** The chapter's look under the camp's own name. */
export const campLevel = (stage: number): Level => ({ ...HOME[stage], size: "small", name: PLANS[stage].name, lore: PLANS[stage].lore });

/** The camp before island `stage`. It is the same in every run, so nobody has to send it. */
export function campWorld(stage: number): World {
  const plan = PLANS[stage];
  const rng = makeRng(9001 + stage * 77);
  const noise = makeNoise(4242 + stage);
  const cos = Math.cos(plan.turn);
  const sin = Math.sin(plan.turn);
  const at = (s: number, f: number) => ({ x: s * cos + f * sin, z: -s * sin + f * cos });

  /** 0 in the clearing or on the lane, 1 at the shore. */
  const edge = (s: number, f: number) => {
    const a = Math.atan2(s, f);
    const wild = noise.fbm(Math.cos(a) * 1.7 + 4, Math.sin(a) * 1.7, 3) * 4;
    const ring = Math.hypot(s, f) / (29 + wild * smoothstep(-20, -8, f));
    const along = Math.min(Math.max(f, 8), 62);
    return Math.min(ring, Math.hypot(s - LINE.s, f - along) / (18 + wild));
  };
  const land = (s: number, f: number) => {
    const e = edge(s, f);
    const lane = 1 - smoothstep(LANE - 1, LANE + 5, Math.hypot(s - LINE.s, Math.max(0, 6 - f)));
    let rise = smoothstep(0.7, 0.98, e) * (1 - lane) * smoothstep(-20, -10, f) * plan.rim * (0.75 + noise.fbm(s * 0.05, f * 0.05, 2) * 0.8);
    if (plan.step) rise = (Math.floor(rise / plan.step) + smoothstep(0.6, 0.95, (rise / plan.step) % 1)) * plan.step;
    // The bank behind the last target stops stray shots.
    rise += smoothstep(63, 70, f) * 5;
    return lerp(GROUND + rise + noise.fbm(s * 0.09, f * 0.09, 2) * 0.35 * smoothstep(0.35, 0.7, e), VOID, smoothstep(0.97, 1.13, e) ** 0.8);
  };

  const heights = new Float32Array(GRID * GRID);
  const trail = new Float32Array(GRID * GRID);
  const near = (s: number, f: number, a: readonly [number, number], b: readonly [number, number]) => {
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.min(1, Math.max(0, ((s - a[0]) * dx + (f - a[1]) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(s - a[0] - dx * t, f - a[1] - dz * t);
  };
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      const x = i * CELL - HALF;
      const z = j * CELL - HALF;
      const s = x * cos - z * sin;
      const f = x * sin + z * cos;
      heights[j * GRID + i] = land(s, f);
      // The lane is trodden as wide as the shots fly, so no grass hides the targets.
      trail[j * GRID + i] = 1 - smoothstep(1.2, 3, Math.min(near(s, f, [LINE.s, LINE.f + 2], [LINE.s, 60]) - 6.4, near(s, f, [0, -22], [0, 0]), near(s, f, [0, 0], [LINE.s, LINE.f]), near(s, f, [0, 0], [-8, 6]), near(s, f, [0, 0], [-11, -4])));
    }
  }

  const y = (s: number, f: number) => land(s, f);
  const put = (s: number, f: number) => ({ ...at(s, f), y: y(s, f) });
  const colliders: Collider[] = [];
  const props: Prop[] = [];
  const clearings: { x: number; z: number; r: number }[] = [];
  const clear = (s: number, f: number, r: number) => clearings.push({ ...at(s, f), r });
  const block = (s: number, f: number, r: number, h: number) => colliders.push({ t: "c", ...at(s, f), r, y0: y(s, f) - 2, y1: y(s, f) + h });
  const prop = (model: string, s: number, f: number, yaw: number, scale: number) => {
    props.push({ model, ...put(s, f), yaw: yaw + plan.turn, s: scale });
    const d = SOLID[model];
    if (d) block(s, f, d.r * scale, d.h * scale);
  };

  // The first five are drawn on the ground as paved circles.
  clear(0, 0, 9);
  clear(LINE.s, LINE.f - 1, 6);
  clear(0, -21, 6);
  clear(-8, 6, 3.4);
  clear(-11, -4, 3.4);

  const spots: Spot[] = [
    { kind: "fire", ...put(0, 0), yaw: 0 },
    { kind: "bench", ...put(-8.4, 6.6), yaw: plan.turn + 2.2 },
    { kind: "rack", ...put(14.8, 11.2), yaw: plan.turn - 1.9 },
    { kind: "mirror", ...put(-12, -4.2), yaw: plan.turn + 1.25 },
    { kind: "vera", ...put(-2.5, -3.6), yaw: plan.turn + 2.7 },
    { kind: "guest", ...put(3.6, 2.2), yaw: plan.turn - 2.5 },
  ];
  block(0, 0, 0.85, 0.45);
  block(-8.4, 6.6, 1.15, 1);
  block(14.8, 11.2, 0.9, 1.7);
  block(-12, -4.2, 0.9, 0.35);
  block(-2.5, -3.6, 0.4, 1.8);
  block(3.6, 2.2, 0.45, 1.8);

  const tents = ([[-16, 2.5, 1.6], [-14.5, -10.5, 0.8], [12.5, -5.5, -1.1]] as const).map(([s, f, yaw]) => {
    clear(s, f, 3);
    block(s, f, 1.7, 2);
    return { ...put(s, f), yaw: yaw + plan.turn };
  });
  const seats = [0.55, 2.5, 4.5].map((a) => ({ ...put(Math.sin(a) * 3.9, Math.cos(a) * 3.9), yaw: a + plan.turn }));
  const poles = Array.from({ length: 7 }, (_, i) => {
    const a = ((i + 0.5) / 7) * TAU;
    const p = put(Math.sin(a) * 10.5, Math.cos(a) * 10.5);
    colliders.push({ t: "c", x: p.x, z: p.z, r: 0.14, y0: p.y - 1, y1: p.y + 3.8 });
    return { ...p, y: p.y + 3.8 };
  });

  const targets = TARGETS.map(([s, f, swing]): Target => {
    clear(s, f, 1.4 + swing);
    return { ...at(s, f), yaw: plan.turn + Math.PI, swing };
  });
  const marks = MARKS.map((m) => ({ ...put(LINE.s - 8.6, LINE.f + m), yaw: plan.turn + Math.PI, metres: m }));
  for (const f of [LINE.f - 5, LINE.f + 12, LINE.f + 26, LINE.f + 40]) for (const s of [LINE.s - 9.6, LINE.s + 9.8]) prop("lamp", s, f, s < LINE.s ? 1.57 : -1.57, 0.8);
  for (const p of plan.props) prop(...p);
  prop("mailbox", 3.2, -16, 3.1, 1);
  for (const [s, f] of [[-3.4, -14], [3.6, -10.5]]) prop("lamp", s, f, s < 0 ? 1.57 : -1.57, 0.85);
  prop("rock_a", 5, 66, 0, 1.6);
  prop("rock_b", 13, 67, 1, 1.3);
  prop("rock_a", 19, 65, 2, 1.4);

  const wood = ["tree_a", "tree_b", "tree_c"][stage];
  for (let n = 0, tries = 0; n < plan.trees && tries < 4000; tries++) {
    const s = range(rng, -30, 32);
    const f = range(rng, -28, 76);
    const e = edge(s, f);
    if (e > 0.93 || (f < 14 && e < 0.66) || (f > 6 && Math.abs(s - LINE.s) < LANE + 1) || (Math.abs(s) < 7 && f < -12)) continue;
    const p = at(s, f);
    if (clearings.some((c) => Math.hypot(c.x - p.x, c.z - p.z) < c.r + 1) || props.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 3.1 + (SOLID[o.model]?.r ?? 0) * o.s)) continue;
    prop(wood, s, f, rng() * TAU, range(rng, 0.6, 1.05));
    n++;
  }

  // The tram waits at the shore, its door to the fire.
  const tram = put(0, -22);
  const tramYaw = Math.atan2(-cos, -sin);
  const body = at(0, -28);
  colliders.push({ t: "b", ...body, hx: 1.8, hz: 5.8, c: Math.cos(-tramYaw), s: Math.sin(-tramYaw), y0: tram.y - 1, y1: tram.y + 4 });
  props.push({ model: "tram", ...body, y: tram.y + 0.3, yaw: -tramYaw, s: 1 });

  const world = new World(stage, stage, campLevel(stage), {
    heights, roof: null, edge: null, trail, colliders, props, islets: [], pads: [], vents: [], clearings, tideY: -99, tramYaw,
    pois: [{ id: 0, kind: "tram", ...tram, yaw: tramYaw }],
    spawn: put(0, -19), arena: put(0, 0),
  });
  world.camp = { spots, targets, line: { ...put(LINE.s, LINE.f), yaw: plan.turn }, marks, poles, tents, seats };
  return world;
}
