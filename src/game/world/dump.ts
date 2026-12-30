import type { V3 } from "../core/util";
import { QUESTS } from "../data/story";
import { MAX_GRID } from "./lands";
import type { World } from "./world";

/** Everything the generator made, for a player whose machine built something else from the same seed. */
export type Dump = Pick<World, "heights" | "roof" | "edge" | "trail" | "colliders" | "props" | "islets" | "pads" | "pois" | "vents" | "clearings" | "tideY" | "spawn" | "arena" | "tramYaw">;

const KEYS = ["colliders", "props", "islets", "pads", "pois", "vents", "clearings", "tideY", "spawn", "arena", "tramYaw"] as const;
/** Characters per message: the relay takes no more than 64 KB at once. */
const PART = 24_000;
export const MAX_PARTS = 180;
const FINE = 256;
/** Heights: up to 256 m either way, the tallest peaks pass 160. */
const TALL = 128;

const pack = (list: ArrayLike<number>, k: number) => {
  let s = "";
  for (let i = 0; i < list.length; i++) {
    const v = Math.round(list[i] * k) + 32768;
    s += String.fromCharCode(v & 255, v >> 8);
  }
  return btoa(s);
};
function unpack(v: unknown, k: number): Float32Array | null {
  if (typeof v !== "string") return null;
  const s = atob(v);
  const n = s.length / 2;
  const side = Math.sqrt(n);
  if (!Number.isInteger(side) || side < 9 || side > MAX_GRID) return null;
  return Float32Array.from({ length: n }, (_, i) => (s.charCodeAt(i * 2) + s.charCodeAt(i * 2 + 1) * 256 - 32768) / k);
}

export function dumpWorld(w: World): string[] {
  const rest = Object.fromEntries(KEYS.map((k) => [k, w[k]]));
  const raw = JSON.stringify({ ...rest, h: pack(w.heights, TALL), t: pack(w.trail, FINE), ...(w.roof && { r: pack(w.roof, TALL) }), ...(w.edge && { e: pack(w.edge, TALL) }) });
  return Array.from({ length: Math.ceil(raw.length / PART) }, (_, i) => raw.slice(i * PART, (i + 1) * PART));
}

type Fields = Record<string, unknown>;
const POIS = ["beacon", "chest", "altar", "well", "gate", "tram", "nest", "quest", "mailbox", "stash", "cave", "haven", "shrine", "font", "rift", "cache", "door", "hearth"];

/** The host is another player: nothing it sends may break this side. `models` are those the game can draw. */
export function readDump(raw: string, models: readonly string[]): Dump | null {
  try {
    const v = JSON.parse(raw) as Fields;
    const num = (x: unknown) => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= 1e6;
    const has = (x: unknown, keys: readonly string[]) => typeof x === "object" && x !== null && keys.every((k) => num((x as Fields)[k]));
    const list = (x: unknown, max: number, ok: (o: Fields) => boolean) => Array.isArray(x) && x.length <= max && x.every((o) => typeof o === "object" && o !== null && ok(o as Fields));
    const spot = (x: unknown): x is V3 => has(x, ["x", "y", "z"]);
    const fine = list(v.colliders, 12_000, (c) => has(c, ["x", "z", "y0", "y1"]) && (c.t === "c" ? has(c, ["r"]) && (c.r as number) <= 60 : c.t === "b" && has(c, ["hx", "hz", "c", "s"]) && Math.hypot(c.hx as number, c.hz as number) <= 60))
      && list(v.props, 9000, (p) => spot(p) && has(p, ["yaw", "s"]) && models.includes(p.model as string))
      && list(v.islets, 200, (o) => spot(o) && has(o, ["r", "seed"]))
      && list(v.pads, 200, (o) => spot(o) && has(o, ["vx", "vy", "vz"]))
      && list(v.vents, 200, (o) => spot(o) && has(o, ["shift"]))
      && list(v.clearings, 900, (o) => has(o, ["x", "z", "r"])) && (v.clearings as unknown[]).length >= 5
      && list(v.pois, 200, (p) => spot(p) && has(p, ["id", "yaw"]) && POIS.includes(p.kind as string) && (p.quest === undefined || (QUESTS as readonly unknown[]).includes(p.quest)))
      && (v.pois as Fields[]).every((p, i) => p.id === i)
      && num(v.tideY) && num(v.tramYaw) && spot(v.spawn) && spot(v.arena);
    const heights = unpack(v.h, TALL);
    const trail = unpack(v.t, FINE);
    const roof = v.r === undefined ? null : unpack(v.r, TALL);
    if (v.r !== undefined && roof?.length !== heights?.length) return null;
    const edge = v.e === undefined ? null : unpack(v.e, TALL);
    if (v.e !== undefined && edge?.length !== heights?.length) return null;
    if (!fine || !heights || !trail || heights.length !== trail.length) return null;
    return { ...(Object.fromEntries(KEYS.map((k) => [k, v[k]])) as unknown as Omit<Dump, "heights" | "roof" | "edge" | "trail">), heights, roof, edge, trail };
  } catch {
    return null;
  }
}
