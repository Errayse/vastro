import { describe, expect, it } from "vitest";
import { CLASS_IDS, CLASSES, type ClassId } from "../src/game/data/classes";
import { LEVELS } from "../src/game/data/levels";
import { moveAt, MOVES, movesOf } from "../src/game/data/moves";
import { baseStats, settle } from "../src/game/data/perks";
import { WEAPON_IDS, WEAPONS } from "../src/game/data/weapons";
import type { Game } from "../src/game/game";
import { Body } from "../src/game/player/body";
import { DOOR, Tricks } from "../src/game/player/tricks";
import { World } from "../src/game/world/world";

const seeds = [1, 2, 3].map((i) => Math.imul(i, 0x51ed270b) >>> 0);
const statsOf = (cls: ClassId) => {
  const s = baseStats();
  CLASSES[cls].apply(s);
  return settle(s);
};

describe("chests on floating rocks", () => {
  it("are within reach of every hero: a pad throws right onto the rock", () => {
    let found = 0;
    for (const level of LEVELS.filter((l) => !l.depth)) for (const seed of seeds) {
      const w = new World(seed, 1, level);
      for (const chest of w.pois.filter((p) => p.high)) {
        found++;
        for (const cls of CLASS_IDS) {
          const lands = w.pads.some((pad) => {
            if (Math.hypot(pad.x - chest.x, pad.z - chest.z) > 26) return false;
            const b = new Body();
            b.gravity = w.biome.gravity;
            b.place({ x: pad.x, y: pad.y + 0.2, z: pad.z }, 0);
            for (let t = 0; t < 5; t += 1 / 60) {
              b.update(1 / 60, null, statsOf(cls), w);
              if (t > 0.5 && b.grounded) break;
            }
            return Math.abs(b.p.y - chest.y) < 1.2 && Math.hypot(b.p.x - chest.x, b.p.z - chest.z) < 6.5;
          });
          expect(lands, `${level.id} ${seed} ${cls}`).toBe(true);
        }
      }
    }
    expect(found).toBeGreaterThan(20);
  }, 60_000);
});

describe("movesets", () => {
  it("give every blade, and only blades, a way after a dash and off the ground", () => {
    for (const id of WEAPON_IDS) {
      expect(Boolean(MOVES[id]), id).toBe(WEAPONS[id].kind === "melee");
      for (const line of movesOf(id)) expect(line).not.toContain("undefined");
    }
    const texts = WEAPON_IDS.flatMap(movesOf);
    expect(new Set(texts).size).toBe(12);
  });
  it("choose the blow by what the legs are doing", () => {
    const set = MOVES.match;
    if (!set) throw new Error("no saber");
    expect(moveAt(set, 0, 0.2, true).move).toBe(set.dash);
    expect(moveAt(set, 0, 2, true).move).toBe(set.air);
    expect([0, 1, 2, 3].map((i) => moveAt(set, i, 2, false).move)).toEqual([...set.chain, set.chain[0]]);
  });
});

/** Just enough of a game for a trick: everything that is only seen or heard does nothing. */
function stage(cls: ClassId, flags: string[] = []) {
  const quiet: unknown = new Proxy(() => {}, { get: () => quiet, apply: () => undefined });
  const body = new Body();
  const hits: { id: number; dmg: number }[] = [];
  const foe = { id: 7, type: "crab", x: 0, y: 0, z: 10, yaw: 0, state: 0, status: 0, rank: 0, hp: 1 };
  const keys = new Set<string>();
  const g = {
    profile: { cls }, body, stats: statsOf(cls), build: {}, rules: new Set(flags), stage: 0, sent: [] as unknown[], shield: 0,
    enemies: { views: new Map([[7, foe]]) },
    world: { camp: false, roof: false, raycast: () => null, clear: () => true, ground: () => 0, height: () => 0 },
    combat: { hit: (v: { id: number }, dmg: number) => hits.push({ id: v.id, dmg }), targets: (o: { z: number }, _d: unknown, max: number) => (foe.z - o.z < max ? [{ v: foe, t: Math.max(0, foe.z - o.z), weak: false }] : []), nearest: () => foe, muzzle: () => ({ x: 0, y: 1, z: 0 }), refill: () => { g.loaded = true; }, topUp: () => {}, trickT: 0 },
    loaded: false, skills: { might: 1, heat: 0 }, shots: { own: (s: { dmg: number }) => hits.push({ id: -1, dmg: s.dmg }) },
    input: { hit: (a: string) => keys.has(a), down: (a: string) => keys.has(a) },
    boom: (_p: unknown, _r: number, dmg: number) => { if (dmg > 0) hits.push({ id: -2, dmg }); },
    addShield: (n: number) => { g.shield += n; }, send: () => {}, toast: () => {}, shake: () => {}, shakeAt: () => {}, kick: () => {}, fx: quiet, audio: quiet, vm: quiet, lessons: null,
  };
  const t = new Tricks(g as unknown as Game);
  const step = (sec: number, held = false) => { for (let i = 0; i < Math.round(sec * 60); i++) t.update(1 / 60, held || true); };
  const press = () => { keys.add("trick"); t.update(1 / 60, true); keys.delete("trick"); };
  return { g, t, body, hits, foe, step, press, keys };
}

describe("the right button", () => {
  it("lets out all the heat of the gunner, and a full one loads the weapon", () => {
    const s = stage("gunner");
    s.press();
    s.g.skills.heat = 12;
    s.press();
    expect(s.hits).toHaveLength(1);
    s.step(6);
    s.press();
    expect(s.hits[1].dmg).toBeGreaterThan(s.hits[0].dmg * 3);
    expect(s.g.skills.heat).toBe(0);
    expect(s.g.loaded).toBe(true);
  });

  it("takes the runner to his feather", () => {
    const s = stage("runner", ["runner_c"]);
    s.press();
    s.step(0.4);
    expect(s.t.mark).toBe(true);
    s.body.dashes = 0;
    s.press();
    expect(s.body.p.z).toBeGreaterThan(6);
    expect(s.body.p.z).toBeLessThan(s.foe.z);
    expect(s.body.dashes).toBe(1);
    expect(s.hits.map((h) => h.id)).toEqual([7, 7]);
    expect(s.t.ui.k).toBeLessThan(0.1);
    s.t.killed(7);
    expect(s.t.ui.k).toBe(1);
  });

  it("stops blows from the front, not from behind, and gives them back", () => {
    const s = stage("stoker");
    s.foe.z = 3;
    s.keys.add("trick");
    s.step(0.5);
    expect(s.t.block(30, { x: 0, y: 0, z: 5 })).toBe(0);
    expect(s.t.block(30, { x: 0, y: 0, z: -5 })).toBe(30);
    expect(s.t.slow).toBe(DOOR.slow);
    s.keys.clear();
    s.step(0.1);
    expect(s.t.guarding).toBe(false);
    expect(s.hits[0].dmg).toBeGreaterThan(60);
    // Too much at once tears it off, and the rest comes through.
    s.step(8);
    s.keys.add("trick");
    s.step(0.5);
    const max = DOOR.base + DOOR.health * s.g.stats.maxHp;
    expect(s.t.block(max + 40, { x: 0, y: 0, z: 5 })).toBeCloseTo(40, 3);
    expect(s.t.guarding).toBe(false);
    s.step(2);
    expect(s.t.guarding).toBe(false);
  });

  it("wins twice the steam from a perfect catch", () => {
    const gain = (wait: number) => {
      const s = stage("stoker");
      s.keys.add("trick");
      s.step(wait);
      s.t.block(20, { x: 0, y: 0, z: 5 });
      return s.t.steam;
    };
    expect(gain(0.1)).toBe(gain(0.6) * 2);
  });

  it("keeps the blow of the star until there is somebody to give it to", () => {
    const s = stage("stargazer");
    s.press();
    const { nearest } = s.g.combat;
    s.g.combat.nearest = (() => null) as unknown as typeof nearest;
    s.t.echo(100);
    s.step(0.5);
    expect(s.hits).toEqual([]);
    s.g.combat.nearest = nearest;
    s.step(0.2);
    expect(s.hits).toEqual([{ id: 7, dmg: 45 }]);
  });

  it("hangs a star that repeats the stargazer and falls when called", () => {
    const s = stage("stargazer");
    s.press();
    expect(s.t.star).not.toBeNull();
    s.t.echo(100);
    s.step(0.2);
    expect(s.hits).toEqual([{ id: 7, dmg: 45 }]);
    s.press();
    expect(s.t.star).toBeNull();
    expect(s.hits[1].dmg).toBeGreaterThan(80);
    s.press();
    expect(s.t.star).toBeNull();
  });
});
