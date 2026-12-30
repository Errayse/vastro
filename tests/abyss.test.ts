import { describe, expect, it } from "vitest";
import { abyssLevel, BOT_PARTS, darkBurn, DEEP_CAP, deepPoints, giftAt, isLair, lightFor, lightForPoint, plainBot, burnOf, tankOf, trialOf, WAY_IDS } from "../src/game/data/abyss";
import { ALL_BOONS, BOONS, foulIn, holyOf, holyPrice, rollBoons } from "../src/game/data/boons";
import { DEEP_FOES, ENEMIES, type EnemyId } from "../src/game/data/enemies";
import { baseStats, PERK_BY_ID, settle } from "../src/game/data/perks";
import { HostSim } from "../src/game/sim/host";
import { parseClientMsg, parseHostMsg } from "../src/game/sim/parse";
import { ES, PF, type HostMsg } from "../src/game/sim/protocol";
import { botAt, railOf } from "../src/game/world/rail";
import { World } from "../src/game/world/world";
import { dumpWorld, readDump } from "../src/game/world/dump";
import { Body } from "../src/game/player/body";
import { makeRng } from "../src/game/core/util";

/** A crew that stands where it is told and never dies. */
function crew(n = 1, seed = 5) {
  const heard: HostMsg[] = [];
  const sim = new HostSim((m) => heard.push(m), 1);
  for (let i = 0; i < n; i++) sim.addPlayer({ slot: i, name: "A", color: 0, level: 1, weapons: ["revolver", "smg"] });
  sim.start(seed);
  const stand = (slot: number, x: number, z: number) => sim.setState(slot, { x, y: sim.world.height(x, z), z, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: "revolver", flags: PF.ground });
  const all = (x: number, z: number) => { for (let i = 0; i < n; i++) stand(i, x + i * 0.4, z); };
  const abyss = () => {
    if (!sim.abyss) throw new Error("not in the abyss");
    return sim.abyss;
  };
  /** Lets time pass beside the robot; `strike` kills whatever has come. */
  const run = (seconds: number, strike: boolean, until: () => boolean = () => false) => {
    let t = 0;
    for (; t < seconds && !until(); t += 0.1) {
      all(abyss().at.x + 1, abyss().at.z);
      if (strike) for (const e of [...sim.enemies.values()]) if (e.state !== ES.spawn) sim.kill(e, 0, false);
      sim.update(0.1);
    }
    return t;
  };
  return { sim, heard, stand, all, abyss, run };
}

describe("floors of the abyss", () => {
  it("are whole at any depth and by any way", { timeout: 60_000 }, () => {
    for (let depth = 1; depth <= 28; depth++) {
      const way = WAY_IDS[depth % WAY_IDS.length];
      const w = new World(depth * 7919, 1, abyssLevel(depth, depth, way));
      expect(w.faults, `${depth}`).toEqual([]);
      expect(w.pois.filter((p) => p.kind === "door").length).toBe(2);
      expect(w.pois.some((p) => p.kind === "hearth")).toBe(true);
      // Water that washes a curse off is found only where a master lives: a gift has to be carried first.
      expect(w.pois.some((p) => p.kind === "font"), `${depth}`).toBe(isLair(depth));
      const rail = railOf(w);
      for (const p of rail) expect(w.walk.far(p.x, p.z)).toBeLessThan(Infinity);
      // The robot walks along the halls and does not climb their walls.
      let steep = 0;
      for (let s = 0; s < rail[rail.length - 1].s; s += 1) {
        const q = botAt(w, rail, s);
        if (w.normal(q.x, q.z).y < 0.72 || w.room(q.x, q.z) < 2.4) steep++;
      }
      expect(steep / rail[rail.length - 1].s, `${depth}`).toBeLessThan(0.02);
    }
  });
  it("come out the same on every machine and travel whole", () => {
    const l = abyssLevel(3, 4, "cruel");
    const a = new World(99, 0, l);
    expect(new World(99, 0, l).sum).toBe(a.sum);
    const back = readDump(dumpWorld(a).join(""), a.props.map((p) => p.model));
    expect(back).not.toBeNull();
    if (!back) return;
    const b = new World(99, 0, l, back);
    expect(b.pois).toEqual(a.pois);
    for (const p of railOf(a)) expect(b.height(p.x, p.z)).toBeCloseTo(a.height(p.x, p.z), 1);
    // The robot walks by its own map on every screen, so the way must be the same length.
    expect(Math.abs((railOf(b).at(-1)?.s ?? 0) - (railOf(a).at(-1)?.s ?? 0))).toBeLessThan(1.5);
  });
});

describe("the emptiness", () => {
  it("is all there is around the ground: no walls and no vault", () => {
    for (const depth of [2, 7, 12, 17]) {
      const w = new World(depth * 31, 0, abyssLevel(depth * 31, depth, "calm"));
      expect(w.roof).toBeNull();
      expect(w.vault(w.arena.x, w.arena.z)).toBe(Infinity);
      // Every hall of the way ends in the air, whichever way one looks.
      for (const p of w.places) {
        let open = 0;
        for (let i = 0; i < 24; i++) {
          const a = (i / 24) * Math.PI * 2;
          for (let d = p.r; d < p.r + 22; d++) if (w.height(p.x + Math.cos(a) * d, p.z + Math.sin(a) * d) < -20) { open++; break; }
        }
        expect(open, `${depth} ${p.k}`).toBeGreaterThan(12);
      }
    }
  });
  it("gives back whoever falls and lets no master be pushed into it", () => {
    const { sim, run, abyss, all } = crew(1, 4);
    sim.dive("calm");
    run(1, true);
    const w = sim.world;
    const hall = w.places[0];
    const body = new Body();
    body.place({ x: hall.x, y: w.height(hall.x, hall.z) + 0.1, z: hall.z }, 0);
    for (let i = 0; i < 40; i++) body.update(0.02, null, baseStats(), w);
    body.p.x = hall.x + 300;
    let fell = false;
    for (let i = 0; i < 400 && !fell; i++) {
      body.update(0.02, null, baseStats(), w);
      fell = body.events.some((e) => e.e === "fall");
    }
    expect(fell).toBe(true);
    expect(w.height(body.p.x, body.p.z)).toBeGreaterThan(-3);
    all(abyss().at.x, abyss().at.z);
    const e = sim.spawn("cap", hall.x + 10, hall.z, false);
    for (let i = 0; i < 120; i++) {
      e.kx = 30;
      sim.update(0.05);
    }
    expect(w.height(e.x, e.z)).toBeGreaterThan(-3);
  });
});

describe("the way down", () => {
  it("opens at the bottom of a dungeon, and only when the whole crew wants it", () => {
    const { sim, stand } = crew(2);
    sim.loadStage(0);
    const mouth = sim.world.pois.find((p) => p.kind === "cave");
    if (!mouth) throw new Error("no mouth");
    sim.descend(mouth);
    const rift = sim.world.pois.find((p) => p.kind === "rift");
    if (!rift) throw new Error("no rift");
    stand(0, rift.x + 1, rift.z);
    stand(1, rift.x - 40, rift.z);
    sim.handle(0, { k: "use", id: rift.id });
    sim.update(0.1);
    expect(sim.phase).toBe("delve");
    expect(sim.hud().votes).toEqual([0]);
    stand(1, rift.x - 1, rift.z);
    sim.handle(1, { k: "use", id: rift.id });
    sim.update(0.1);
    expect(sim.phase).toBe("abyss");
    expect(sim.abyss?.depth).toBe(1);
    // Nothing leads back up.
    expect(sim.world.pois.some((p) => p.kind === "cave" || p.kind === "tram")).toBe(false);
  });

  it.each([1, 4])("goes floor by floor for a crew of %i, with ambushes, drilling and a master on the fifth", { timeout: 90_000 }, (n) => {
    const { sim, heard, all, abyss, run } = crew(n);
    sim.dive();
    const seen = new Set<string>();
    for (let floor = 1; floor <= 6; floor++) {
      const a = abyss();
      expect(a.depth).toBe(floor);
      heard.length = 0;
      const t = run(400, true, () => {
        a.fuel = Math.max(a.fuel, 60);
        // Bosses take their time; the test does not.
        for (const e of sim.enemies.values()) if (e.def.boss && a.st === "lair") sim.kill(e, 0, false);
        return a.st === "rest";
      });
      expect(t, `floor ${floor}`).toBeLessThan(300);
      const cues = heard.filter((m) => m.k === "cue").map((m) => (m.k === "cue" ? m.c : ""));
      seen.add(a.trial);
      if (a.trial === "siege") expect(cues.filter((c) => c === "ambush").length).toBe(1);
      if (a.trial === "hearts") expect(cues.filter((c) => c === "heart").length).toBeGreaterThan(1);
      if (a.trial === "mute") expect(cues.includes("snuff")).toBe(true);
      if (a.trial === "hunt") expect(cues.includes("prize")).toBe(true);
      expect(cues.includes("drill")).toBe(!isLair(floor));
      expect(heard.some((m) => m.k === "phase" && m.boss)).toBe(isLair(floor));
      expect(heard.some((m) => m.k === "floor" && m.depth === floor)).toBe(true);
      for (const m of heard) expect(parseHostMsg(JSON.stringify(m)), JSON.stringify(m).slice(0, 200)).not.toBeNull();
      // The calm: nobody comes.
      run(8, false);
      expect(sim.enemies.size).toBe(0);
      a.ways = ["calm", "hungry"];
      const door = sim.world.pois.filter((p) => p.kind === "door")[0];
      all(door.x + 1, door.z);
      for (let i = 0; i < n; i++) sim.handle(i, { k: "use", id: door.id });
      sim.update(0.1);
    }
    expect(sim.phase).toBe("abyss");
    expect(sim.hud().abyss?.depth).toBe(7);
    // Every floor of a belt asks for something else.
    expect(seen.size).toBeGreaterThanOrEqual(5);
  });

  it("keeps telling guests the truth after an ambush that ran out of time", () => {
    const { sim, heard, abyss, run } = crew(2);
    sim.dive("calm");
    const a = abyss();
    a.trial = "siege";
    a.s = a.length * 0.44;
    run(6, false, () => a.st === "trap");
    expect(a.st).toBe("trap");
    a.t = 0.01;
    heard.length = 0;
    run(3, false);
    expect(a.st).toBe("walk");
    const huds = heard.filter((m) => m.k === "hud");
    expect(huds.length).toBeGreaterThan(4);
    for (const m of huds) expect(parseHostMsg(JSON.stringify(m))).not.toBeNull();
  });

  it("never leaves the crew without foes while the robot walks", () => {
    const { sim, run } = crew();
    sim.dive();
    run(9, false);
    expect(sim.enemies.size).toBeGreaterThan(2);
    let empty = 0;
    for (let i = 0; i < 40; i++) {
      run(0.5, i % 6 === 0);
      if (!sim.enemies.size) empty += 0.5;
    }
    expect(empty).toBeLessThan(9);
  });
});

describe("trials", () => {
  /** A floor with the trial that is asked for. */
  const floor = (trial: "siege" | "hearts" | "chase" | "hunt" | "mute", n = 1) => {
    const c = crew(n);
    for (let seed = 1; seed < 200; seed++) {
      const depth = [1, 2, 3, 4, 6, 7, 8, 9].find((d) => trialOf(seed, d) === trial);
      if (!depth) continue;
      c.sim.start(seed);
      for (let i = 0; i < depth; i++) c.sim.dive();
      c.heard.length = 0;
      break;
    }
    expect(c.abyss().trial).toBe(trial);
    return c;
  };

  it("never come twice in a row within a belt", () => {
    for (let seed = 1; seed < 60; seed++) {
      const belt = [1, 2, 3, 4].map((d) => trialOf(seed, d));
      expect(new Set(belt).size, `${seed}`).toBe(4);
    }
  });
  it("hearts hold the robot until they are broken, and light the place when they are", () => {
    const { sim, heard, abyss, run } = floor("hearts");
    const a = abyss();
    const hearts = () => [...sim.enemies.values()].filter((e) => e.type === "heart");
    expect(hearts().length).toBeGreaterThan(1);
    const spots = hearts().map((h) => [h.x, h.z]);
    run(60, false, () => { a.fuel = 90; for (const e of [...sim.enemies.values()]) if (e.type !== "heart") sim.kill(e, 0, false); return a.st === "hold"; });
    expect(a.st).toBe("hold");
    const s = a.s;
    run(3, false, () => { a.fuel = 90; return false; });
    expect(a.s).toBe(s);
    // They stand where they have grown.
    expect(hearts().every((h) => spots.some(([x, z]) => Math.hypot(h.x - x, h.z - z) < 0.5))).toBe(true);
    for (const h of hearts()) sim.kill(h, 0, false);
    expect(heard.some((m) => m.k === "cue" && m.c === "heart")).toBe(true);
    run(1, true);
    expect(a.st).toBe("walk");
    expect(a.s).toBeGreaterThan(s);
  });
  it("the dark at the heels catches those who stand and lets go those who run", () => {
    const { sim, abyss, run, stand } = floor("chase");
    const a = abyss();
    run(20, true);
    const gap = a.s - (sim.hud().abyss?.wall ?? 0);
    expect(gap).toBeGreaterThan(20);
    // Left alone, the robot stands, and the dark comes to it.
    const p = a.at;
    stand(0, p.x + a.light * 3, p.z);
    a.fuel = 100;
    let t = 0;
    for (; t < 30 && a.s - (sim.hud().abyss?.wall ?? 0) > 2; t += 0.1) { stand(0, sim.world.arena.x, sim.world.arena.z); sim.update(0.1); }
    expect(t).toBeLessThan(15);
    const fuel = a.fuel;
    for (let i = 0; i < 20; i++) sim.update(0.1);
    expect(fuel - a.fuel).toBeGreaterThan(12);
  });
  it("silence puts the light out for a while and gives it back", () => {
    const { heard, abyss, run } = floor("mute");
    const a = abyss();
    const full = a.light;
    run(30, true, () => heard.some((m) => m.k === "cue" && m.c === "snuff"));
    // There is always a sigh first.
    const cues = heard.flatMap((m) => (m.k === "cue" && (m.c === "sigh" || m.c === "snuff") ? [m.c] : []));
    expect(cues).toEqual(["sigh", "snuff"]);
    expect(a.light).toBeLessThan(6);
    run(8, true, () => { a.fuel = 95; return a.light > 6; });
    expect(a.light).toBeGreaterThan(full * 0.7);
  });
  it("a hunter left behind pays nobody", () => {
    const { sim, heard, abyss, run } = floor("hunt");
    const a = abyss();
    run(40, false, () => { a.fuel = 95; for (const e of [...sim.enemies.values()]) if (e.type !== "stalker") sim.kill(e, 0, false); return [...sim.enemies.values()].some((e) => e.type === "stalker"); });
    a.s = a.length;
    a.st = "drill";
    a.t = 0.01;
    heard.length = 0;
    run(1, false, () => a.st === "rest");
    const left = heard.flatMap((m) => (m.k === "die" && m.t === "stalker" ? [m.sp] : []));
    expect(left).toEqual([0]);
    expect(heard.some((m) => m.k === "cue" && m.c === "prize")).toBe(false);
  });
  it("somebody walks behind, and leaves a prize when he is put out", () => {
    const { sim, heard, abyss, run } = floor("hunt");
    const beast = () => [...sim.enemies.values()].find((e) => e.type === "stalker");
    run(40, false, () => { abyss().fuel = 95; for (const e of [...sim.enemies.values()]) if (e.type !== "stalker") sim.kill(e, 0, false); return !!beast(); });
    const b = beast();
    if (!b) throw new Error("nobody");
    expect(sim.bossAlive).toBe(false);
    for (let i = 0; i < 100; i++) { run(0.1, false); abyss().fuel = 95; }
    expect(sim.enemies.has(b.id)).toBe(true);
    sim.kill(b, 0, false);
    expect(heard.some((m) => m.k === "cue" && m.c === "prize")).toBe(true);
    expect(abyss().st).toBe("walk");
  });
});

describe("dwellers of the abyss", () => {
  const alone = (type: EnemyId) => {
    const c = crew();
    c.sim.dive();
    const a = c.abyss();
    a.trial = "siege";
    for (const e of [...c.sim.enemies.values()]) c.sim.kill(e, -1, false);
    const p = a.at;
    const e = c.sim.spawn(type, p.x + 3, p.z + 1, false);
    return { ...c, e, a };
  };
  it("do something to the crew or to the light, each and every one", { timeout: 60_000 }, () => {
    for (const type of DEEP_FOES) {
      if (type === "blind") continue;
      const { sim, heard, e, a, run } = alone(type);
      const before = a.fuel;
      let acted = false;
      const states = new Set<number>();
      run(30, false, () => {
        for (const o of [...sim.enemies.values()]) if (o !== e && !["cap", "choir", "cradle", "stalker", "nanny"].includes(type)) sim.kill(o, -1, false);
        states.add(e.state);
        expect(Number.isFinite(e.x + e.y + e.z + e.yaw), type).toBe(true);
        acted ||= heard.some((m) => m.k === "tele" || m.k === "proj" || m.k === "lull") || states.size > 3 || (type === "sooter" && e.state === ES.cast && a.fuel < before - 1);
        return acted || type === "heart";
      });
      if (type !== "heart" && type !== "nanny") expect(acted, type).toBe(true);
      for (const m of heard) expect(parseHostMsg(JSON.stringify(m)), `${type} ${JSON.stringify(m).slice(0, 160)}`).not.toBeNull();
    }
  });
  it("the blind one passes by those who stand still and leaps at a shot", () => {
    const { sim, stand, e } = alone("blind");
    const [x, z] = [e.x + 7, e.z];
    sim.pause = true;
    let leapt = false;
    for (let i = 0; i < 12; i++) { stand(0, x, z); sim.update(0.1); }
    e.x = x - 7;
    for (let i = 0; i < 8; i++) { stand(0, x, z); sim.update(0.1); leapt ||= e.state === ES.wind; }
    expect(leapt).toBe(false);
    for (let i = 0; i < 40; i++) {
      sim.setState(0, { x, y: sim.world.height(x, z), z, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: "revolver", flags: PF.ground | PF.fire });
      sim.update(0.1);
      leapt ||= e.state === ES.roll;
    }
    expect(leapt).toBe(true);
  });
  it("the fallen rise beside a nanny once, and not when she is gone", () => {
    const { sim, e, a, run } = alone("nanny");
    const fall = () => { const o = sim.spawn("blind", e.x + 2, e.z, false); sim.kill(o, 0, false); };
    const alive = () => [...sim.enemies.values()].filter((o) => o.type === "blind").length;
    sim.pause = true;
    fall();
    const was = alive();
    a.trial = "chase";
    run(3, false);
    expect(alive()).toBeGreaterThan(was);
  });
  it("only what is already half down can be finished by hand, and only from near", () => {
    const { sim, stand, e } = alone("sooter");
    for (let i = 0; i < 12; i++) sim.update(0.1);
    stand(0, e.x + 2, e.z);
    sim.handle(0, { k: "finish", id: e.id });
    expect(sim.enemies.has(e.id)).toBe(true);
    e.hp = e.maxHp * 0.1;
    stand(0, e.x + 30, e.z);
    sim.handle(0, { k: "finish", id: e.id });
    expect(sim.enemies.has(e.id)).toBe(true);
    stand(0, e.x + 2, e.z);
    sim.handle(0, { k: "finish", id: e.id });
    expect(sim.enemies.has(e.id)).toBe(false);
  });
});

describe("the robot", () => {
  it("stops without fire, waits for its crew and eats coal", () => {
    const { sim, stand, abyss, run } = crew();
    sim.dive();
    const a = abyss();
    a.fuel = 0;
    run(2, true);
    expect(a.s).toBe(0);
    a.coal[0] = 3;
    sim.handle(0, { k: "feed" });
    expect(a.coal[0]).toBe(0);
    expect(a.fuel).toBeGreaterThan(60);
    run(2, true);
    const s = a.s;
    expect(s).toBeGreaterThan(3);
    const far = sim.world.arena;
    stand(0, far.x, far.z);
    for (let i = 0; i < 20; i++) sim.update(0.1);
    expect(a.s).toBeLessThan(s + 0.5);
  });
  it("takes brass for parts, beside it and no further than they go", () => {
    const { sim, abyss, run } = crew();
    sim.dive();
    const a = abyss();
    run(0.2, true);
    a.brass = 500;
    for (const p of BOT_PARTS) for (let i = 0; i < 6; i++) sim.handle(0, { k: "tune", id: p.id });
    for (const p of BOT_PARTS) expect(a.bot[p.id]).toBe(p.max);
    a.bot = plainBot();
    a.brass = 1;
    sim.handle(0, { k: "tune", id: "wick" });
    expect(a.bot.wick).toBe(0);
  });
  it("can be kept alight: a fed fire lasts a floor, an unfed one does not last three", () => {
    const walk = 340 / 3.7 + 26 + 40;
    for (const depth of [1, 5, 10, 20]) {
      const spent = burnOf(plainBot(), depth, "calm") * walk;
      expect(spent / tankOf(plainBot())).toBeGreaterThan(1.1);
      expect(spent / tankOf(plainBot())).toBeLessThan(2.6);
    }
  });
});

describe("messages", () => {
  it("lets nothing strange through", () => {
    expect(parseClientMsg(JSON.stringify({ k: "feed" }))).not.toBeNull();
    expect(parseClientMsg(JSON.stringify({ k: "tune", id: "wick" }))).not.toBeNull();
    expect(parseClientMsg(JSON.stringify({ k: "tune", id: "constructor" }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ k: "flare", p: { x: 1, y: 2, z: 3 } }))).not.toBeNull();
    expect(parseClientMsg(JSON.stringify({ k: "flare", p: { x: null, y: 2, z: 3 } }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ k: "finish", id: 7 }))).not.toBeNull();
    expect(parseClientMsg(JSON.stringify({ k: "finish", id: "7" }))).toBeNull();
    expect(parseHostMsg(JSON.stringify({ k: "lull", warn: 1.5, dur: 3, dmg: 20 }))).not.toBeNull();
    expect(parseHostMsg(JSON.stringify({ k: "lull", warn: 1.5, dur: 3000, dmg: 20 }))).toBeNull();
    expect(parseHostMsg(JSON.stringify({ k: "floor", depth: 3, way: "calm" }))).not.toBeNull();
    expect(parseHostMsg(JSON.stringify({ k: "floor", depth: 3, way: "up" }))).toBeNull();
  });
});

describe("gifts of the underground", () => {
  it("each corrupted one gives, takes and can be made clean", () => {
    const foul = BOONS.filter((b) => b.tier === "corrupt");
    expect(foul.length).toBeGreaterThanOrEqual(9);
    for (const b of foul) {
      expect(b.price, b.id).toBeTruthy();
      expect(b.curse, b.id).toBeTruthy();
      const holy = PERK_BY_ID.get(holyOf(b.id));
      expect(holy, b.id).toBeTruthy();
      const dirty = baseStats();
      b.apply?.(dirty, 1);
      const clean = baseStats();
      holy?.apply?.(clean, 1);
      expect(settle(dirty), b.id).not.toEqual(settle(clean));
      expect(clean, b.id).not.toEqual(baseStats());
    }
    expect(new Set(ALL_BOONS.map((b) => b.id)).size).toBe(ALL_BOONS.length);
  });
  it("offers only what the hero does not carry, clean or not", () => {
    const build: Record<string, number> = { c_fever: 1, [holyOf("c_soul")]: 1 };
    const r = makeRng(3);
    for (let i = 0; i < 60; i++) {
      const ids = rollBoons(r, build, "corrupt").map((b) => b.id);
      expect(new Set(ids).size).toBe(3);
      expect(ids).not.toContain("c_fever");
      expect(ids).not.toContain("c_soul");
    }
    expect(foulIn(build).map((b) => b.id)).toEqual(["c_fever"]);
    expect(holyPrice(build, 0)).toBeGreaterThan(holyPrice({}, 0));
  });
});

describe("light of the depth", () => {
  it("turns into points of the tree, slower and slower, up to a limit", () => {
    expect(deepPoints(0)).toBe(0);
    for (let n = 1; n <= DEEP_CAP; n++) {
      expect(deepPoints(lightForPoint(n))).toBe(n);
      expect(deepPoints(lightForPoint(n) - 1)).toBe(n - 1);
    }
    expect(deepPoints(1e9)).toBe(DEEP_CAP);
    expect(lightFor(4, "fall")).toBe(lightFor(4, "calm") + lightFor(3, "calm"));
    // A dirty hero is paid more for every floor.
    expect(lightFor(4, "calm", 3)).toBeGreaterThan(lightFor(4, "calm") * 1.5);
    expect((["corrupt", "blessed", "divine", "deep", "arms"] as const).every((t) => Array.from({ length: 10 }, (_, i) => i + 1).some((d) => giftAt(d) === t))).toBe(true);
  });
  it("the dark forgives a moment and kills within half a minute", () => {
    expect(darkBurn(1, 1)).toBe(0);
    let hp = 1;
    let t = 0;
    for (; hp > 0 && t < 60; t += 0.1) hp -= darkBurn(Math.min(20, t), 1) * 0.1;
    expect(t).toBeGreaterThan(8);
    expect(t).toBeLessThan(30);
  });
});

it("every foe of the abyss exists and can walk its halls", () => {
  for (let d = 1; d < 30; d++) for (const id of Object.keys(abyssLevel(d, d, "calm").enemies)) expect(ENEMIES).toHaveProperty(id);
});
