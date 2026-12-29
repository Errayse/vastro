import { TAU } from "../core/util";
import type { Camp, Spot, SpotKind } from "./camp";
import type { Collider, World } from "./world";

/** Metres around the fire of an underground camp where the dark does not come. */
export const HAVEN_R = 15;

/** Side and forward metres from the fire, radius and height of what stands there. */
const SPOTS: readonly [SpotKind, number, number, number, number, number][] = [
  ["fire", 0, 0, 0, 0.85, 0.45], ["bench", -7.2, 2.6, 1.9, 1.15, 1], ["shop", 7, 2.4, -1.9, 1.15, 1.2], ["guest", 3, -2.6, -0.9, 0.45, 1.8],
];
const TENTS = [[-6.6, -6.4, 0.8], [6.8, -6.6, -0.8]] as const;

/** The camp under the ground: a fire, a bench, a trader's table and somebody to talk to. It is told by its place alone, so nobody has to send it. */
export function restAt(w: World): Camp | null {
  const heart = w.pois.find((p) => p.kind === "haven");
  if (!heart) return null;
  const { x, z, yaw } = heart;
  const put = (s: number, f: number) => {
    const px = x + s * Math.cos(yaw) + f * Math.sin(yaw);
    const pz = z - s * Math.sin(yaw) + f * Math.cos(yaw);
    return { x: px, y: w.height(px, pz), z: pz };
  };
  const spots = SPOTS.map(([kind, s, f, turn]): Spot => ({ kind, ...put(s, f), yaw: yaw + turn }));
  const seats = [0.55, 2.4, 4.3].map((a) => ({ ...put(Math.sin(a) * 3.7, Math.cos(a) * 3.7), yaw: a + yaw }));
  const poles = Array.from({ length: 7 }, (_, i) => {
    const p = put(Math.sin(((i + 0.5) / 7) * TAU) * 10, Math.cos(((i + 0.5) / 7) * TAU) * 10);
    return { ...p, y: p.y + 3.8 };
  });
  return { spots, seats, poles, tents: TENTS.map(([s, f, turn]) => ({ ...put(s, f), yaw: yaw + turn })), targets: [], marks: [], line: { ...put(0, 0), yaw } };
}

export function restSolids(camp: Camp): Collider[] {
  const post = (p: { x: number; z: number }, y: number, r: number, h: number): Collider => ({ t: "c", x: p.x, z: p.z, r, y0: y - 2, y1: y + h });
  return [
    ...camp.spots.map((p, i) => post(p, p.y, SPOTS[i][4], SPOTS[i][5])),
    ...camp.tents.map((p) => post(p, p.y, 1.7, 2)),
    ...camp.poles.map((p) => post(p, p.y - 3.8, 0.14, 3.8)),
  ];
}
