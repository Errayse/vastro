import { describe, expect, it, vi } from "vitest";
import { ARMS, BUILDINGS, CORES, DARK_TIME, GUARD, GUN_TIME, GUNS, HEROES, isFormat, MAX_LEVEL, PARRY, seatsOf, sizes, xpFor, type Format } from "../src/arena/data";
import { buyProblem, deal, ITEM_IDS, ITEMS, sumMods, TALENTS, TRAM, worth } from "../src/arena/gear";
import { ArenaMap, cellOf, enemyOf } from "../src/arena/map";
import {
  ARENA_VERSION, cleanName, decodeSnap, decodeState, encodeSnap, encodeState, HF, parseClient, parseHost, type ArenaSnap, type HostMsg, type Seat,
} from "../src/arena/protocol";
import { besieged, placeProblem } from "../src/arena/rules";
import { ArenaHost, sameLand, shouldMove } from "../src/arena/session";
import { ArenaSim, type Hero } from "../src/arena/sim";
import { PITS, RUNES, TRADERS, TRAM_STOPS } from "../src/arena/terrain";
import { CLASS_IDS } from "../src/game/data/classes";
import { baseStats } from "../src/game/data/perks";
import { Body } from "../src/game/player/body";

function seats(f: Format, who: Seat["who"] = "bot"): Seat[] {
  const [a] = sizes(f);
  return Array.from({ length: seatsOf(f) }, (_, i) => ({ slot: i, team: i < a ? 0 : 1, name: `Бот ${i}`, cls: CLASS_IDS[(i < a ? i : i - a) % 4], color: 0, who }));
}
/** A match of people who stand still, with everything the host says to them. */
function stage(f: Format = "1x1") {
  const said: { m: HostMsg; to?: number }[] = [];
  const sim = new ArenaSim(7, seats(f, "human"), true, (m, to) => said.push({ m, to }));
  const [a, b] = [sim.heroes[0], sim.heroes[sim.heroes.length - 1]];
  return { sim, said, a, b, map: sim.map };
}
const stand = (sim: ArenaSim, h: Hero, x: number, z: number) => Object.assign(h, { x, z, y: sim.map.height(x, z) });
const run = (sim: ArenaSim, t: number) => {
  for (let i = 0; i < t * 10; i++) sim.update(0.1);
};

describe("the battlefield", () => {
  it("is the same for one seed and fair to both teams", () => {
    const map = new ArenaMap(1);
    expect(new ArenaMap(99).sum()).toBe(map.sum());
    expect(map.connected()).toBe(true);
    for (const [x, z] of [[-40, 12], [-84, -89], [-61, 22], [-8, 5]]) expect(map.height(x, z)).toBeCloseTo(map.height(-x, -z), 4);
    expect(map.rocks.every((r) => map.rocks.some((o) => Math.hypot(o.x + r.x, o.z + r.z) < 1e-6))).toBe(true);
    expect(sameLand(5, new ArenaMap(5).sum())).not.toBeNull();
    expect(sameLand(5, 1)).toBeNull();
  });

  it("has real heights, and every trader, gift, stop and pit can be walked to", () => {
    const map = new ArenaMap(1);
    expect(map.height(-60, -91) - map.height(-60, 88)).toBeGreaterThan(15);
    const from = map.field(-128, 0);
    const spots = [...TRADERS, ...RUNES, ...TRAM_STOPS, ...PITS.map((p) => [p.x, p.z])];
    for (const [x, z] of spots) for (const k of [1, -1]) {
      // A trader's own tent is solid, so what counts is the ground right by the spot.
      const near = [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]].map(([dx, dz]) => from[cellOf(x * k + dx, z * k + dz)]);
      expect(Math.max(...near)).toBeGreaterThan(0);
    }
  });

  it("lets nobody stand on the cliff around the island", () => {
    const map = new ArenaMap(3);
    const body = new Body();
    for (let i = 0; i < 24; i++) {
      const yaw = (i / 24) * Math.PI * 2;
      body.place({ x: 0, y: map.height(0, 0), z: 0 }, yaw);
      let fell = false;
      for (let t = 0; t < 900 && !fell; t++) {
        body.v.x = Math.sin(yaw) * 12;
        body.v.z = Math.cos(yaw) * 12;
        body.update(1 / 30, null, baseStats(), map);
        fell = body.events.splice(0).some((e) => e.e === "fall");
        if (body.grounded) expect(body.p.y).toBeGreaterThan(-4);
      }
      if (fell) expect(map.height(body.p.x, body.p.z)).toBeGreaterThan(-4);
    }
  });

  it("stops rays at buildings and lets them pass when the building is the target", () => {
    const map = new ArenaMap(3);
    const at = map.corner("tower", -120, 0);
    map.put(500, "tower", at);
    const m = map.middle("tower", at);
    const o = { x: m.x - 8, y: map.height(m.x - 8, m.z) + 1.6, z: m.z };
    expect(map.raycast(o, { x: 1, y: 0, z: 0 }, 20)?.id).toBe(500);
    expect(map.raycast(o, { x: 1, y: 0, z: 0 }, 12, 500)).toBeNull();
    map.drop(500);
    expect(map.raycast(o, { x: 1, y: 0, z: 0 }, 12)).toBeNull();
  });
});

describe("rules of building", () => {
  const map = new ArenaMap(3);
  const owners = map.lamps.map((l) => l.home);
  const near = (x: number, z: number) => ({ x: x + 3, z });
  const why = (x: number, z: number, works: Parameters<typeof placeProblem>[2] = [], team: 0 | 1 = 0) => placeProblem(map, owners, works, team, "tower", map.corner("tower", x, z), near(x, z));

  it("allows only the team's own land within reach", () => {
    expect(why(-124, 8)).toBeNull();
    expect(why(-72, 12)).toMatch(/своей земле/);
    expect(why(-124, 8, [], 1)).toMatch(/своей земле/);
    expect(placeProblem(map, owners, [], 0, "tower", map.corner("tower", -124, 8), { x: 0, z: 0 })).toMatch(/далеко/);
  });
  it("limits buildings at one lamp", () => {
    expect(why(-124, 8, Array.from({ length: 5 }, () => ({ kind: "tower" as const, team: 0 as const, sector: 0 })))).toMatch(/Не больше/);
  });
  it("opens a main lighthouse only through a neighbouring lamp", () => {
    expect(besieged(map, owners, 1)).toBe(false);
    const taken = owners.map((o, i) => (i === map.lamps[1].near[0] ? 0 : o)) as (0 | 1 | null)[];
    expect(besieged(map, taken, 1)).toBe(true);
    expect(besieged(map, taken, 0)).toBe(false);
  });
});

describe("messages of the battle", () => {
  it("carries positions and the snapshot in binary", () => {
    const s = { x: 12.34, y: -1.5, z: -80.01, vx: 6, vz: -3.5, yaw: 3.1, pitch: -0.4, flags: HF.ground | HF.guard | HF.gun, epoch: 7 };
    const back = decodeState(encodeState(s));
    for (const k of ["x", "y", "z", "vx", "vz", "yaw", "pitch"] as const) expect(back?.[k]).toBeCloseTo(s[k], 2);
    expect([back?.flags, back?.epoch]).toEqual([s.flags, 7]);
    const { sim } = stage("2x2");
    run(sim, 14);
    const snap = decodeSnap(encodeSnap(sim.snapshot())) as ArenaSnap;
    expect(snap.heroes).toHaveLength(4);
    expect(snap.units.length).toBe(sim.units.length);
    expect(snap.works.map((w) => [w.kind, w.team, w.at])).toEqual(sim.works.map((w) => [w.kind, w.side, w.at]));
    expect(snap.lamps.map((l) => l.owner)).toEqual(sim.lamps.map((l) => l.owner));
    expect(decodeSnap(encodeSnap(snap).slice(0, 40))).toBeNull();
    expect(decodeSnap(new ArrayBuffer(3))).toBeNull();
  });

  it("refuses broken and hostile messages", () => {
    const ok = { k: "shot", e: [[1, 2, 3]], hits: [[5, 1, 0]], draw: 1 };
    expect(parseClient(JSON.stringify(ok))).toEqual(ok);
    for (const bad of [{ k: "swing", heavy: 2, hits: [] }, { k: "swing", heavy: 0, hits: Array(20).fill(1) }, { k: "sell", i: 9 }, { k: "talent", side: 2 }, { ...ok, e: [[1, 2]] }, { ...ok, e: [[1, 2, 1e9]] }, { ...ok, hits: Array(40).fill([1, 1, 0]) }, { k: "build", kind: "beacon", at: 4 }, { k: "buy", item: "gold" }, { k: "constructor" }, { k: "end" }, [], null]) {
      expect(parseClient(JSON.stringify(bad))).toBeNull();
    }
    expect(parseClient("{")).toBeNull();
    expect(parseHost(JSON.stringify({ k: "place", x: 1, z: 1, yaw: 0, epoch: 1, why: "spawn" }))).not.toBeNull();
    expect(parseHost(JSON.stringify({ k: "place", x: "1", z: 1, yaw: 0, epoch: 1, why: "spawn" }))).toBeNull();
    expect(cleanName("\u202eАня\u0000 ")).toBe("Аня");
    expect(cleanName(" ")).toBe("Фонарщик");
  });

  it("everything the host sends passes the guest's check", () => {
    const said: HostMsg[] = [];
    const sim = new ArenaSim(11, seats("2x2").map((s, i) => (i ? s : { ...s, who: "human" as const })), true, (m) => said.push(m));
    run(sim, 330);
    const kinds = new Set(said.map((m) => m.k));
    for (const k of ["place", "hud", "fx", "note"]) expect(kinds).toContain(k);
    const bad = said.find((m) => !parseHost(JSON.stringify(m)));
    expect(bad).toBeUndefined();
  }, 60_000);
});

describe("the match", () => {
  it("starts everybody from zero", () => {
    const { sim } = stage("5x5");
    for (const h of sim.heroes) expect([h.level, h.sparks, h.items.length, h.ranks.q, h.max]).toEqual([1, 120, 0, 0, HEROES[h.seat.cls].hp]);
  });

  /** Two enemies face to face on the terrace before the first home. */
  const duel = () => {
    const o = stage();
    stand(o.sim, o.a, -122, 0);
    stand(o.sim, o.b, -119.5, 0);
    o.a.yaw = Math.PI / 2;
    o.b.yaw = -Math.PI / 2;
    return { ...o, full: o.b.hp };
  };

  it("counts a swing only within reach, in front and at the pace of the blade", () => {
    const { sim, a, b, full } = duel();
    const hit = () => sim.swing(a, false, [b.id]);
    hit();
    expect(full - b.hp).toBeCloseTo(ARMS.match.dmg, 0);
    for (let i = 0; i < 20; i++) hit();
    expect(full - b.hp).toBeLessThan(ARMS.match.dmg * 2.2);
    const miss = (f: () => void) => {
      f();
      a.swings = 1;
      const was = b.hp;
      hit();
      expect(b.hp).toBe(was);
    };
    miss(() => stand(sim, b, -110, 0));
    miss(() => {
      stand(sim, b, -119.5, 0);
      a.yaw = -Math.PI / 2;
    });
    // A strong blow cannot follow a quick one at once.
    a.yaw = Math.PI / 2;
    const was = b.hp;
    sim.swing(a, true, [b.id]);
    expect(b.hp).toBe(was);
    a.swungAt = sim.time - 2;
    sim.swing(a, true, [b.id]);
    expect(was - b.hp).toBeCloseTo(ARMS.match.dmg * ARMS.match.heavy.mul, 0);
  });

  it("holds blows on a raised blade, turns back the timely one and breaks when tired", () => {
    const { sim, a, b, full } = duel();
    sim.raise(b, true);
    expect(b.guard).toBe(true);
    sim.swing(a, false, [b.id]);
    expect(b.hp).toBe(full);
    expect(a.stunT).toBeCloseTo(PARRY.stun, 5);
    // The answer is twice as hard, once, for a hero of any class.
    b.guard = false;
    const mine = a.hp;
    sim.swing(b, false, [a.id]);
    expect(mine - a.hp).toBeCloseTo(ARMS.match.dmg * 2, 0);
    a.stunT = 0;
    b.guard = true;
    b.guardAt = sim.time - 1;
    a.swings = 1;
    sim.swing(a, false, [b.id]);
    expect(full - b.hp).toBeCloseTo(ARMS.match.dmg * 1.05 * (1 - GUARD.cut), 0);
    // From behind and against magic it does not help.
    const was = b.hp;
    b.yaw = Math.PI / 2;
    sim.hurt(b, 50, a, "blade");
    b.yaw = -Math.PI / 2;
    sim.hurt(b, 50, a);
    expect(was - b.hp).toBeCloseTo(100, 5);
    b.stamina = 1;
    sim.hurt(b, 50, a, "blade");
    expect([b.guard, b.stunT > 0]).toEqual([false, true]);
  });

  it("sells guns late, one to a hero, and an arrow lands only once it has been fired", () => {
    const { sim, a, b, full } = duel();
    const [x, z] = TRADERS[1];
    a.sparks = 5000;
    expect(sim.shopAt(a)).toBe(0);
    sim.shot(a, [[0, 0, 0]], [[b.id, 1, 0]], 1);
    expect(b.hp).toBe(full);
    stand(sim, a, x, z);
    expect(sim.shopAt(a)).toBe(2);
    expect(sim.buy(a, "bow")).toMatch(/8-й минуте/);
    sim.time = GUN_TIME;
    expect(sim.buy(a, "bow")).toBeNull();
    expect(sim.buy(a, "rail")).toMatch(/Второй ствол/);
    stand(sim, a, -122, 0);
    stand(sim, b, -112, 0);
    sim.shot(a, [], [[b.id, 1, 0]], 1);
    expect(b.hp).toBe(full);
    sim.shot(a, [[0, 0, 0]], [], 1);
    for (let i = 0; i < 6; i++) sim.shot(a, [], [[b.id, 1, 0]], 1);
    expect(full - b.hp).toBeCloseTo(GUNS.bow.dmg * (GUNS.bow.pierce + 1), 0);
  });

  it("returns a hero who jumped too far, and lets a fallen one back", () => {
    const { sim, said, a } = stage();
    said.length = 0;
    const s = { x: a.x + 1, y: 0, z: a.z, vx: 0, vz: 0, yaw: 0, pitch: 0, flags: HF.ground, epoch: a.epoch };
    sim.setState(0, s);
    expect(a.x).toBe(s.x);
    sim.setState(0, { ...s, x: a.x + 60 });
    expect(a.x).toBe(s.x);
    expect(said.filter((q) => q.m.k === "place")).toHaveLength(1);
    // The old epoch no longer counts.
    sim.setState(0, { ...s, x: a.x + 0.5 });
    expect(a.x).toBe(s.x);
    a.x = -178;
    a.stride = 0;
    sim.setState(0, { ...s, epoch: a.epoch, x: a.firm.x, z: a.firm.z });
    expect(a.x).toBe(a.firm.x);
    a.x = -178;
    a.stride = 0;
    sim.setState(0, { ...s, epoch: a.epoch, x: -90 });
    expect(sim.map.height(a.x, a.z)).toBeGreaterThan(-2);
  });

  it("builds, upgrades and takes cores for the price", () => {
    const { sim, a } = stage();
    stand(sim, a, -124, 6);
    sim.brass[0] = 200;
    const at = sim.map.corner("tower", -124, 12);
    expect(sim.build(a, "tower", at)).toBeNull();
    expect(sim.brass[0]).toBe(200 - BUILDINGS.tower.cost[0]);
    expect(sim.build(a, "tower", at)).not.toBeNull();
    const w = sim.works[sim.works.length - 1];
    expect(sim.upgrade(a, w.id)).toMatch(/строится/);
    run(sim, 6);
    expect(sim.upgrade(a, w.id)).toBeNull();
    expect(w.level).toBe(2);
    expect(sim.useCore(a, "fire", w.id)).toMatch(/нет/);
    a.cores = ["fire", "frost"];
    expect(sim.useCore(a, "fire", w.id)).toBeNull();
    expect(sim.useCore(a, "frost", a.id)).toBeNull();
    expect([w.core, a.infuse?.core, a.cores.length]).toEqual(["fire", "frost", 0]);
    expect(CORES).toContain(w.core);
  });

  it("sells upgrades for sparks and ranks for levels", () => {
    const { sim, a } = stage();
    a.sparks = 270;
    expect(sim.buy(a, "whet")).toBeNull();
    expect(sim.buy(a, "wick")).toBeNull();
    expect(sim.buy(a, "plate")).toMatch(/искр/);
    expect(a.items).toEqual(["whet", "wick"]);
    expect(sim.rank(a, "v")).toBe(false);
    expect(sim.rank(a, "q")).toBe(true);
    expect(sim.rank(a, "q")).toBe(false);
    sim.gain(a, xpFor(1), 0);
    expect([a.level, a.points]).toEqual([2, 1]);
    stand(sim, a, 0, 0);
    a.sparks = 999;
    expect(sim.buy(a, "oil")).toMatch(/Лавка/);
  });

  it("folds two simple things into a strong one and pays back a share", () => {
    const { sim, a } = stage();
    a.items = ["plate", "whet", "wick"];
    expect(deal("ember", a.items)).toEqual({ cost: ITEMS.ember.cost, bag: ["plate", "ember"] });
    expect(deal("ember", []).cost).toBe(worth("ember"));
    a.sparks = ITEMS.ember.cost;
    expect(sim.buy(a, "ember")).toBeNull();
    expect([a.items, a.sparks]).toEqual([["plate", "ember"], 0]);
    expect(a.mods.dmg).toBeCloseTo(ITEMS.ember.mods.dmg ?? 0);
    a.items = ["plate", "plate", "plate", "plate", "plate", "plate"];
    expect(buyProblem("oil", a.items, 999, 1, 0)).toMatch(/нет места/);
    expect(sim.sell(a, 0)).toBeNull();
    expect(a.sparks).toBeGreaterThan(0);
    for (const id of ITEM_IDS) expect(ITEMS[id].from?.every((q) => ITEMS[q].seller === 1) ?? true).toBe(true);
  });

  it("shows a purchase at once, even while the match stands still", () => {
    const { sim, said, a } = stage();
    a.sparks = 500;
    said.length = 0;
    sim.handle(0, { k: "buy", item: "oil" });
    expect(said.map((o) => o.m)).toContainEqual(expect.objectContaining({ k: "hud", items: ["oil"] }));
  });

  it("opens a choice of two talents at four levels", () => {
    const { sim, a } = stage();
    expect(sim.learn(a, 0)).toBe(false);
    sim.gain(a, 1e6, 0);
    expect(a.level).toBe(MAX_LEVEL);
    for (let i = 0; i < 4; i++) expect(sim.learn(a, 1)).toBe(true);
    expect(sim.learn(a, 1)).toBe(false);
    for (const c of CLASS_IDS) expect(TALENTS[c].flat()).toHaveLength(8);
    expect(sumMods("gunner", [], [0, 0, 1, 0]).hp).toBe(400);
  });

  it("gives the team what its boss guarded", () => {
    const { sim, a } = stage();
    const beat = (kind: string) => {
      const c = sim.lairs.find((q) => q.kind === kind);
      if (!c) throw new Error(kind);
      c.wait = 0;
      run(sim, 0.1);
      a.hp = a.max;
      a.dead = false;
      sim.hurt(c.units[0], 1e9, a);
    };
    beat("eclipse");
    expect(sim.dark[1]).toBeCloseTo(DARK_TIME, 0);
    beat("queen");
    expect(sim.wings[0]).toBeGreaterThan(100);
    expect(sim.jumps(a)).toBe(HEROES.gunner.jumps + 1);
    beat("bell");
    expect(sim.units.some((u) => u.type === "ringer" && u.side === 0)).toBe(true);
  });

  it("brings the tram and the gifts of the river in time", () => {
    const { sim, a } = stage();
    run(sim, TRAM.first + 1);
    expect(sim.tram.at).toBe(0);
    const [x, z] = TRAM_STOPS[0];
    stand(sim, a, x, z);
    expect(sim.shopAt(a)).toBe(3);
    expect(sim.runes.every((q) => q !== null)).toBe(true);
    stand(sim, a, RUNES[0][0], RUNES[0][1]);
    a.dead = false;
    run(sim, 0.1);
    expect(sim.runes[0]).toBeNull();
  });

  it("lets the second candle burn once", () => {
    const { sim, a, b } = stage();
    a.items = ["candle"];
    sim.hurt(a, 1e6, b);
    expect([a.dead, a.hp]).toEqual([false, a.max / 2]);
    sim.hurt(a, 1e6, b);
    expect(a.dead).toBe(true);
  });

  it("captures only land next to its own", () => {
    const { sim, a } = stage();
    const [near] = sim.map.lamps[0].near;
    const far = sim.map.lamps[1].near[0];
    stand(sim, a, sim.map.lamps[far].x, sim.map.lamps[far].z);
    run(sim, 9);
    expect(sim.lamps[far].owner).not.toBe(0);
    a.dead = false;
    a.hp = a.max;
    stand(sim, a, sim.map.lamps[near].x, sim.map.lamps[near].z);
    run(sim, 8);
    expect(sim.lamps[near].owner).toBe(0);
  });

  it("guards the main lighthouse until a neighbour falls, then ends with its fall", () => {
    const { sim, said, a, map } = stage();
    const home = sim.works.find((w) => w.kind === "beacon" && w.side === 1);
    if (!home) throw new Error("no lighthouse");
    sim.hurt(home, 1e6, a);
    expect(home.dead).toBeFalsy();
    sim.lamps[map.lamps[1].near[1]].owner = 0;
    sim.hurt(home, 1e6, a);
    run(sim, 0.2);
    expect(sim.winner).toBe(0);
    expect(said.find((q) => q.m.k === "end")?.m).toMatchObject({ winner: 0 });
  });

  it("strengthens a team that is short of players", () => {
    const { a, b } = stage("1x4");
    expect(a.max).toBeGreaterThan(HEROES[a.seat.cls].hp * 1.3);
    expect(b.max).toBe(HEROES[b.seat.cls].hp);
    expect(enemyOf(0)).toBe(1);
  });

  it.each(["1x1", "2x2", "1x4"] as Format[])("computer players finish a %s match", { timeout: 60_000 }, (f) => {
    let built = 0;
    let lamps = 0;
    const sim = new ArenaSim(977, seats(f), true, (m) => {
      if (m.k !== "note") return;
      if (m.note.n === "built") built++;
      if (m.note.n === "lamp") lamps++;
    });
    while (sim.winner === null && sim.time < 1800) sim.update(0.1);
    expect(sim.winner).not.toBeNull();
    expect(built).toBeGreaterThan(3);
    expect(lamps).toBeGreaterThan(5);
  });
});

describe("the room", () => {
  const me = { name: "Аня", cls: "runner" as const, color: 2 };
  const quiet = { onMsg: vi.fn(), onSnap: vi.fn(), onClosed: vi.fn(), onLink: vi.fn() };

  it("plays alone against the computer without a network", async () => {
    const onMsg = vi.fn();
    const onSnap = vi.fn();
    const host = await ArenaHost.open(me, { format: "2x3", bots: true, even: true, quick: false, open: null }, { ...quiet, onMsg, onSnap });
    host.start();
    for (let i = 0; i < 30; i++) host.update(0.05);
    const start = onMsg.mock.calls.map(([m]) => m as HostMsg).find((m) => m.k === "start");
    expect(start?.k === "start" && start.seats.map((s) => s.who)).toEqual(["human", "bot", "bot", "bot", "bot"]);
    expect(onSnap).toHaveBeenCalled();
    host.close();
  });

  it("keeps the player's hero through a change of size and side", async () => {
    const host = await ArenaHost.open(me, { format: "1x1", bots: false, even: true, quick: false, open: null }, quiet);
    expect(host.ready).toBe(false);
    host.setRoom({ format: "3x5" });
    expect(host.room.seats).toHaveLength(8);
    host.send({ k: "side", team: 1 });
    expect(host.room.seats[host.slot]).toMatchObject({ team: 1, name: "Аня", cls: "runner", who: "human" });
    expect(host.room.seats.filter((s) => s.who === "human")).toHaveLength(1);
    host.close();
  });

  it("lets latecomers in only where the computer plays, and never after the end", async () => {
    const open = async (bots: boolean) => {
      const host = await ArenaHost.open(me, { format: "2x2", bots, even: true, quick: false, open: null }, quiet);
      const sent: [string, HostMsg][] = [];
      const setMeta = vi.fn();
      const net = { code: "AAAAA", setMeta, kick: vi.fn(), close: vi.fn(), broadcast: vi.fn(), send: (id: string, raw: string) => sent.push([id, JSON.parse(raw) as HostMsg]) };
      const inside = host as unknown as { net: typeof net; receive(peer: string, raw: string): void };
      inside.net = net;
      const hello = (id: string) => {
        inside.receive(id, JSON.stringify({ k: "arena", v: ARENA_VERSION, name: id, cls: "stoker", color: 1 }));
        return sent.filter(([to]) => to === id).map(([, m]) => m.k);
      };
      return { host, hello, meta: () => setMeta.mock.lastCall?.[0] as { players: number; inRun: boolean } };
    };
    const strict = await open(false);
    strict.hello("a");
    strict.host.start();
    expect(strict.hello("late")).toEqual(["refuse"]);
    expect(strict.meta()).toMatchObject({ players: 4, inRun: true });
    strict.host.close();

    const free = await open(true);
    free.host.start();
    expect(free.meta()).toMatchObject({ players: 1, inRun: true });
    expect(free.hello("late")).toEqual(expect.arrayContaining(["welcome", "start", "place"]));
    const { sim } = free.host;
    if (!sim) throw new Error("no match");
    sim.winner = 0;
    expect(free.hello("later")).toEqual(["refuse"]);
    free.host.kick(0);
    free.host.toRoom();
    expect(free.meta()).toMatchObject({ players: 2, inRun: false });
    expect(free.hello("again")).toContain("welcome");
    free.host.close();
  });

  it("brings two lonely searches together, never both ways", () => {
    const room = (code: string, players = 1, inRun = false) => ({ code, players, inRun, name: "", isPublic: true, stage: 0, arena: "5x5" });
    expect(shouldMove("BBBBB", room("AAAAA"))).toBe(true);
    expect(shouldMove("AAAAA", room("BBBBB"))).toBe(false);
    expect(shouldMove("AAAAA", room("BBBBB", 3))).toBe(true);
    expect(shouldMove("BBBBB", room("AAAAA", 1, true))).toBe(false);
    expect(isFormat("6x5")).toBe(false);
    expect(ARENA_VERSION).toBe(2);
  });
});
