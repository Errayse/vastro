import { describe, expect, it } from "vitest";
import { ENEMIES, type EnemyId } from "../src/game/data/enemies";
import { HOME } from "../src/game/data/levels";
import { DAWNS, LETTERS, RIVETS, RIVETS_PER_DAWN, SCENES, type Moment, type Quest } from "../src/game/data/story";
import { chapter, fitting } from "../src/game/story";
import { CLASS_IDS } from "../src/game/data/classes";
import { HostSim } from "../src/game/sim/host";
import { parseHostMsg } from "../src/game/sim/parse";
import { ES, PF, type HostMsg, type PlayerState } from "../src/game/sim/protocol";
import { tideLevel } from "../src/game/world/power";
import { World, type Poi } from "../src/game/world/world";

const state = (p: { x: number; y: number; z: number }): PlayerState => ({ x: p.x, y: p.y, z: p.z, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: "revolver", flags: PF.ground });
const run = (sim: HostSim, sec: number, each?: () => void) => {
  for (let i = 0; i < sec * 30; i++) {
    each?.();
    sim.update(1 / 30);
  }
};
function island(stage: number, seed = 991) {
  const msgs: HostMsg[] = [];
  const sim = new HostSim((m) => {
    expect(parseHostMsg(JSON.stringify(m)), JSON.stringify(m).slice(0, 160)).not.toBeNull();
    msgs.push(m);
  }, 0);
  sim.addPlayer({ slot: 0, name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] });
  sim.start(seed);
  sim.loadStage(stage, HOME[stage]);
  return { sim, msgs, world: sim.world };
}
const place = (w: World, q: Quest) => w.pois.find((p) => p.quest === q) as Poi;

describe("enemies", () => {
  it.each(Object.keys(ENEMIES) as EnemyId[])("%s fights without breaking the simulation", (id) => {
    const stage = 1;
    const { sim, msgs, world } = island(stage);
    const at = world.arena;
    const attacks = new Set<string>();
    const states = new Set<number>();
    for (const elite of [false, true]) {
      const e = sim.spawn(id, at.x + 9, at.z + 6, elite);
      let a = 0;
      run(sim, 25, () => {
        a += 0.02;
        sim.setState(0, { ...state({ x: at.x + Math.cos(a) * 7, y: world.height(at.x + Math.cos(a) * 7, at.z + Math.sin(a) * 7), z: at.z + Math.sin(a) * 7 }), yaw: a });
        states.add(e.state);
        expect(Number.isFinite(e.x + e.y + e.z + e.yaw)).toBe(true);
      });
      sim.kill(e, 0, false);
    }
    for (const m of msgs) if (["proj", "tele", "ring", "line", "snipe", "zone", "beams", "pull"].includes(m.k)) attacks.add(m.k);
    // Either something was sent, or the body itself was thrown at the player.
    if (id !== "anchor" && id !== "weaver" && id !== "jelly") expect(attacks.size > 0 || states.has(ES.leap) || states.has(ES.roll) || states.has(ES.wind), [...states].join()).toBe(true);
  });
});

describe("errands", () => {
  const start = (stage: number, q: Quest, seed?: number) => {
    const all = island(stage, seed);
    const poi = place(all.world, q);
    all.sim.setState(0, state(poi));
    all.sim.handle(0, { k: "use", id: poi.id });
    return { ...all, poi };
  };
  const ended = (msgs: HostMsg[]) => msgs.flatMap((m) => (m.k === "quest" && m.state !== "start" ? [m.state] : []));

  it("puts both errands and all geysers of an island on it, for many seeds", () => {
    for (let seed = 1; seed <= 12; seed++) {
      for (const stage of [0, 1, 2]) {
        const w = new World(seed * 6151, stage, HOME[stage]);
        for (const q of HOME[stage].events) expect(place(w, q), `${seed}/${stage}/${q}`).toBeDefined();
        if (stage === 1) expect(w.vents.length).toBeGreaterThan(5);
      }
    }
  }, 90_000);
  it("can lay out every errand for many seeds", () => {
    for (let seed = 1; seed <= 8; seed++) {
      HOME.forEach(({ events }, stage) => {
        for (const q of events) {
          const { sim } = start(stage, q, seed * 331);
          expect(sim.island.quest?.q, `${seed}/${q}`).toBe(q);
        }
      });
    }
  }, 90_000);
  it.each<[number, Quest]>([[0, "pearls"], [1, "valves"], [0, "fireflies"]])("island %i: %s is won by going there", (stage, q) => {
    const { sim, msgs, world } = start(stage, q);
    run(sim, 74, () => {
      for (const e of [...sim.enemies.values()]) sim.kill(e, 0, false);
      const quest = sim.island.quest;
      const goal = q === "fireflies" ? quest?.pts[0] : quest?.pts.find((p) => p[3] < 1);
      if (goal) sim.setState(0, state({ x: goal[0], y: world.height(goal[0], goal[2]), z: goal[2] }));
    });
    expect(ended(msgs)).toEqual(["done"]);
  });
  it("the forge eats shadows killed beside it", () => {
    const { sim, msgs, poi } = start(1, "forge");
    run(sim, 40, () => { for (const e of [...sim.enemies.values()]) if (Math.hypot(e.x - poi.x, e.z - poi.z) < 23) sim.kill(e, 0, false); });
    expect(ended(msgs)).toEqual(["done"]);
  });
  it.each<[Quest, EnemyId]>([["anchors", "anchor"], ["duel", "duelist"]])("%s ends when its enemies fall", (q, id) => {
    const { sim, msgs } = start(2, q);
    run(sim, 3);
    for (const e of [...sim.enemies.values()]) if (e.type === id) sim.kill(e, 0, false);
    run(sim, 1);
    expect(ended(msgs)).toEqual(["done"]);
  });
  it("anchors finish appearing and keep burning", () => {
    const { sim } = start(2, "anchors");
    run(sim, 3);
    const anchor = [...sim.enemies.values()].find((e) => e.type === "anchor");
    if (!anchor) throw new Error("no anchor");
    expect(anchor.state).not.toBe(ES.spawn);
    sim.damage(anchor, 10, 0, false, "fire", 1, false);
    const lit = anchor.hp;
    run(sim, 2);
    expect(anchor.hp).toBeLessThan(lit);
  });
  it("runs out of time, leaves nothing behind and can be taken again", () => {
    const { sim, msgs, poi } = start(2, "anchors");
    run(sim, 71);
    expect(ended(msgs)).toEqual(["fail"]);
    expect([...sim.enemies.values()].some((e) => e.type === "anchor")).toBe(false);
    sim.setState(0, state(poi));
    sim.handle(0, { k: "use", id: poi.id });
    expect(sim.island.quest?.q).toBe("anchors");
  });
});

describe("island powers", () => {
  it("the tide comes, stays and leaves", () => {
    const { sim, world } = island(0);
    const seen = new Set<number>();
    let high = -99;
    run(sim, 110, () => {
      seen.add(sim.island.power.on);
      high = Math.max(high, tideLevel(world, sim.island.power));
    });
    expect(seen).toEqual(new Set([0, 1, 2]));
    expect(high).toBeCloseTo(world.tideY, 5);
    // It must leave the higher half of the island dry.
    let wet = 0;
    let land = 0;
    for (const h of world.heights) if (h > -4) { land++; if (h < world.tideY) wet++; }
    expect(wet / land).toBeGreaterThan(0.1);
    expect(wet / land).toBeLessThan(0.55);
  });
});

describe("story", () => {
  it("has three letters for every island and unique names for all recordings", () => {
    for (const i of [0, 1, 2]) expect(LETTERS.filter((l) => l.island === i)).toHaveLength(3);
    const ids = [...SCENES.flatMap((s) => s.lines.map((_, i) => `${s.id}_${i}`)), ...LETTERS.map((l) => l.id)];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("has something to say at every moment for every class on every island", () => {
    const moments: Moment[] = ["run", "arrive", "power", "beacon", "beacons", "boss", "mateDown", "lowHp", "ack", "questDone", "questFail", "letter", "calm", "pick", "win", "lose"];
    for (const cls of CLASS_IDS) {
      for (const island of [0, 1, 2]) {
        for (const on of moments) expect(fitting(on, { island, crew: [cls] }).length, `${on} ${cls} ${island}`).toBeGreaterThan(0);
        for (const quest of HOME.flatMap((l) => l.events)) expect(fitting("quest", { island, quest, crew: [cls] })).toHaveLength(1);
      }
    }
  });

  it("lets a hero speak only when he is in the crew", () => {
    const heroes: readonly string[] = CLASS_IDS;
    for (const s of SCENES) {
      const present: readonly string[] = s.duo ?? (s.cls ? [s.cls] : []);
      for (const [who] of s.lines) if (heroes.includes(who)) expect(present, s.id).toContain(who);
    }
  });
});

describe("the plot", () => {
  it("has a chapter for every twenty rivets and an own victory for each but the first", () => {
    expect(DAWNS.length * RIVETS_PER_DAWN).toBe(RIVETS);
    for (const cls of CLASS_IDS) {
      const wins = [2, 3, 4, 5, 6, 7].map((dawn) => fitting("win", { island: 2, crew: [cls], dawn }));
      for (const w of wins) expect(w).toHaveLength(1);
      expect(new Set(wins.map((w) => w[0].id)).size).toBe(6);
      for (const dawn of [1, 8]) expect(fitting("win", { island: 2, crew: [cls], dawn })[0].cls).toBe(cls);
      expect(fitting("coda", { island: 2, crew: [cls], dawn: 7 })).toHaveLength(1);
      expect(chapter(7, cls).length).toBeGreaterThan(9);
    }
  });
  it("lets the runner speak of nine letters only when they were found", () => {
    const ids = (letters: number) => fitting("win", { island: 2, crew: ["runner"], dawn: 1, letters }).map((s) => s.id);
    expect(ids(8)).toEqual(["win_r0"]);
    expect(ids(9)).toContain("win_r");
  });
  it("brings Horn to the last fight and nowhere before", () => {
    const boss = (dawn: number) => fitting("boss", { island: 2, crew: ["stoker"], dawn }).flatMap((s) => s.lines.map(([who]) => who));
    expect(boss(6)).toContain("horn");
    expect(boss(5)).not.toContain("horn");
  });
});

describe("landing", () => {
  // The first four are islands whose shore used to swallow the platform.
  it.each([[158385, 1], [261332, 2], [332603, 0], [1884727, 0], [538497, 1], [991, 0]])("the tram of island %i/%i stands on level ground", (seed, stage) => {
    const w = new World(seed, stage, HOME[stage]);
    const { x, y, z } = w.spawn;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      expect(Math.abs(w.height(x + Math.cos(a) * 5, z + Math.sin(a) * 5) - y)).toBeLessThan(0.8);
    }
  });
});
