import { BUILD_REACH, BUILDINGS, FORGE_CAP, SECTOR_CAP, type BuildingId, type Team } from "./data";
import { cellX, cellZ, COLS, ROWS, type ArenaMap } from "./map";

/** The rules of building that the host applies and every screen shows beforehand. */
export interface Built {
  kind: BuildingId;
  team: Team;
  sector: number;
}
type Owners = readonly (Team | null)[];

/** Why a building cannot stand on the cell `at`; null when it can. Money is not looked at. */
export function placeProblem(map: ArenaMap, owners: Owners, works: readonly Built[], team: Team, kind: BuildingId, at: number, from: { x: number; z: number }): string | null {
  const cells = map.footprint(kind, at);
  if (!cells) return "Здесь край острова";
  const m = map.middle(kind, at);
  if (Math.hypot(m.x - from.x, m.z - from.z) > BUILD_REACH) return "Слишком далеко";
  const sector = map.sector[at];
  if (owners[sector] !== team || cells.some((c) => owners[map.sector[c]] !== team)) return "Строить можно только на своей земле";
  if (cells.some((c) => map.blocked(c))) return "Место занято";
  const mine = works.filter((w) => w.team === team);
  if (mine.filter((w) => w.sector === sector && w.kind !== "beacon").length >= SECTOR_CAP) return `Не больше ${SECTOR_CAP} построек у одного маяка`;
  if (kind === "forge" && mine.filter((w) => w.kind === "forge").length >= FORGE_CAP) return `Не больше ${FORGE_CAP} горнов`;
  if (cells.some((c) => near(map.lamps, c, 3.4))) return "Не загораживай маяк";
  if (cells.some((c) => near(map.camps, c, 5))) return "Здесь живут нейтралы";
  // A free cell all around leaves soldiers a way between buildings.
  for (const c of cells) {
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        const i = (c % COLS) + a;
        const j = Math.floor(c / COLS) + b;
        if (i >= 0 && j >= 0 && i < COLS && j < ROWS && map.built[j * COLS + i]) return "Слишком близко к другой постройке";
      }
    }
  }
  if (!map.connected(new Set(cells))) return "Постройка перекроет дорогу";
  return null;
}
const near = (list: readonly { x: number; z: number }[], c: number, r: number) => list.some((l) => Math.hypot(l.x - cellX(c), l.z - cellZ(c)) < r);

export function upProblem(kind: BuildingId, own: boolean, level: number, done: number, dist: number): string | null {
  if (!own) return "Это чужая постройка";
  if (dist > 7) return "Подойди ближе";
  if (done < 1) return "Ещё строится";
  if (level >= BUILDINGS[kind].cost.length) return "Уже улучшено до предела";
  return null;
}

/** The main lighthouse can be hurt only while the enemy holds a lamp next to it. */
export const besieged = (map: ArenaMap, owners: Owners, home: Team) => map.lamps[home].near.some((n) => owners[n] !== null && owners[n] !== home);
