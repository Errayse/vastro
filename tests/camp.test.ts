import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { CLASS_IDS } from "../src/game/data/classes";
import { CHARMS, FIT_SLOTS, slotsOf, FITS, gunDef, ownsSkin, skinFor, SKINS, TEMPER_MAX } from "../src/game/data/gear";
import { defaultProfile } from "../src/game/data/meta";
import { baseStats } from "../src/game/data/perks";
import { guestOf, TALKS, talkOf, type Memory } from "../src/game/data/talks";
import { WEAPON_IDS, WEAPONS } from "../src/game/data/weapons";
import { Meter } from "../src/game/player/meter";
import { HostSim } from "../src/game/sim/host";
import { parseHostMsg } from "../src/game/sim/parse";
import { PF, type HostMsg, type LobbyPlayer, type PlayerState } from "../src/game/sim/protocol";
import { campWorld } from "../src/game/world/camp";
import { Flow } from "../src/game/world/flow";

const lobby = (slot: number): LobbyPlayer => ({ slot, name: `P${slot}`, color: slot, level: 1, weapons: ["revolver", "smg"] });
const state = (p: { x: number; y: number; z: number }): PlayerState => ({ x: p.x, y: p.y, z: p.z, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: "revolver", flags: PF.ground });
const run = (sim: HostSim, sec: number) => { for (let i = 0; i < sec * 30; i++) sim.update(1 / 30); };

describe.each([0, 1, 2])("camp %i", (stage) => {
  const w = campWorld(stage);
  const camp = w.camp!;

  it("is the same on every machine", () => {
    expect(campWorld(stage).sum).toBe(w.sum);
  });
  it("has a range, and every service can be reached from the tram on foot", () => {
    expect(camp.targets.length).toBeGreaterThanOrEqual(5);
    expect(camp.targets.some((t) => t.swing > 0)).toBe(true);
    for (const kind of ["fire", "bench", "rack", "mirror", "vera", "guest"]) expect(camp.spots.some((s) => s.kind === kind), kind).toBe(true);
    for (const s of [...camp.spots, camp.line]) {
      const flow = new Flow(w.heights, s.x, s.z);
      let p = { x: w.spawn.x, z: w.spawn.z };
      let d = Infinity;
      for (let i = 0; i < 80 && d > 4; i++) {
        p = flow.next(w, p.x, p.z) ?? s;
        d = Math.hypot(p.x - s.x, p.z - s.z);
      }
      expect(d).toBeLessThan(5);
    }
  });
  it("leaves every target in sight from the line", () => {
    const eye = { x: camp.line.x, y: w.height(camp.line.x, camp.line.z) + 1.65, z: camp.line.z };
    for (const t of camp.targets) {
      // Those of a group may stand behind one another, but no tree, rock or hill may.
      expect(w.clear(eye, { x: t.x, y: w.height(t.x, t.z) + 1.9, z: t.z }), `${t.x.toFixed(0)} ${t.z.toFixed(0)}`).toBe(true);
    }
  });
});

describe("the run with camps", () => {
  it("starts in a camp, leaves for the island when all are ready, and the range costs nothing", () => {
    const msgs: HostMsg[] = [];
    const sim = new HostSim((m) => { msgs.push(m); expect(parseHostMsg(JSON.stringify(m)), m.k).not.toBeNull(); }, 0);
    sim.addPlayer(lobby(0));
    sim.addPlayer(lobby(1));
    sim.start(99, true);
    expect(sim.phase).toBe("camp");
    expect(msgs.some((m) => m.k === "stage" && m.camp)).toBe(true);
    const { spawn, camp } = campWorld(0);
    for (const s of [0, 1]) sim.setState(s, state(spawn));
    run(sim, 20);
    const count = camp!.targets.length;
    expect(sim.enemies.size).toBe(count);
    for (const e of sim.enemies.values()) sim.handle(0, { k: "hit", list: [[e.id, 9e4, 1, 0]] });
    run(sim, 1);
    expect(sim.enemies.size).toBe(count);
    const hud = msgs.filter((m) => m.k === "hud").at(-1);
    expect(hud?.k === "hud" && hud.time).toBe(0);
    sim.handle(0, { k: "ready" });
    run(sim, 1);
    expect(sim.phase).toBe("camp");
    sim.handle(1, { k: "ready" });
    run(sim, 1);
    expect(sim.phase).toBe("beacons");
    expect(sim.stage).toBe(0);
  });
});

describe("gear", () => {
  it("changes every weapon by every attachment and keeps the numbers sane", () => {
    for (const id of WEAPON_IDS) {
      expect(gunDef(id)).toMatchObject(WEAPONS[id]);
      for (const f of FITS.filter((q) => slotsOf(id).includes(q.slot))) {
        const d = gunDef(id, { lvl: 0, fit: { [f.slot]: f.id } });
        expect(d, `${id} ${f.id}`).not.toEqual(gunDef(id));
        for (const v of [d.dmg, d.rpm, d.mag, ...(d.kind === "melee" ? [] : [d.reload]), d.range]) expect(v).toBeGreaterThan(0);
      }
      const best = gunDef(id, { lvl: TEMPER_MAX, fit: { barrel: "heavy", sight: "spyglass", mag: "spring", core: "ember_core" } });
      expect(best.dmg * best.rpm).toBeLessThan(WEAPONS[id].dmg * WEAPONS[id].rpm * 1.8);
    }
    for (const s of FIT_SLOTS) expect(FITS.filter((f) => f.slot === s)).toHaveLength(3);
  });
  it("ignores an attachment in a slot that is not its own", () => {
    expect(gunDef("smg", { lvl: 0, fit: { barrel: "lens" } })).toEqual(gunDef("smg"));
  });
  it("has charms that do something and pictures for everything", () => {
    for (const c of CHARMS) {
      const s = baseStats();
      c.apply(s);
      expect(s, c.id).not.toEqual(baseStats());
    }
    for (const a of [...FITS, ...CHARMS]) expect(existsSync(`public/ui/art/${a.art}.webp`), a.art).toBe(true);
  });
  it("shows only skins the player owns", () => {
    const p = defaultProfile();
    expect(SKINS.filter((s) => ownsSkin(p, s.id)).map((s) => s.id)).toEqual(["own"]);
    p.skin[p.cls] = "dawn";
    expect(skinFor(p)).toBe("own");
    p.stats.wins = 1;
    expect(skinFor(p)).toBe("dawn");
  });
});

describe("the meter", () => {
  it("counts a burst and starts anew after a pause", () => {
    const m = new Meter();
    for (let t = 0; t <= 2; t += 0.5) m.add(t, 100, t === 0);
    expect(m.read(2)).toMatchObject({ dps: 250, total: 500, crit: 0.2, live: true });
    expect(m.read(9).live).toBe(false);
    m.add(9, 40, false);
    expect(m.read(9)).toMatchObject({ total: 40, dps: 40 });
  });
});

describe("talks", () => {
  const fresh: Memory = { runs: 0, dawn: 0, letters: 0, last: null };
  it("are short, unique and told by the right people", () => {
    expect(new Set(TALKS.map((t) => t.id)).size).toBe(TALKS.length);
    for (const t of TALKS) {
      expect(t.lines.length, t.id).toBeGreaterThanOrEqual(3);
      expect(t.lines.length, t.id).toBeLessThanOrEqual(6);
      for (const [who, text] of t.lines) {
        expect(["me", t.who], t.id).toContain(who);
        expect(text.length, text).toBeLessThan(130);
      }
    }
    for (const c of CLASS_IDS) expect(TALKS.filter((t) => t.who === c)).toHaveLength(5);
  });
  it("tell the plot in order, also to somebody who lost in between", () => {
    const late = { ...fresh, runs: 9, dawn: 6, last: { win: false, stage: 0 } };
    const known: string[] = [];
    for (let n = talkOf("vera", 0, known, late); n?.talk.id.startsWith("m_win"); n = talkOf("vera", 0, known, late)) known.push(n.talk.id);
    expect(known).toEqual(["m_win1", "m_win2", "m_win2b", "m_win3", "m_win4", "m_win4b", "m_win5", "m_win5b", "m_win6", "m_win6b", "m_win6c"]);
    expect(talkOf("vera", 0, known, late)?.talk.id).toBe("m_lose0");
  });
  it("give something new until all is told, and something old afterwards", () => {
    const known: string[] = [];
    for (let n = talkOf("vera", 0, known, fresh); n?.fresh; n = talkOf("vera", 0, known, fresh)) known.push(n.talk.id);
    expect(known).toEqual(["v0_1", "v0_2", "v0_3", "v0_4", "v0_5"]);
    expect(talkOf("vera", 0, known, fresh)?.fresh).toBe(false);
  });
  it("answer the last run first", () => {
    const lost = { ...fresh, runs: 1, last: { win: false, stage: 1 } };
    expect(talkOf("vera", 0, [], lost)?.talk.id).toBe("m_lose1");
    expect(talkOf("vera", 0, ["m_lose1"], lost)?.talk.id).toBe("v0_1");
    expect(talkOf("vera", 0, [], { ...fresh, runs: 1, dawn: 1, last: { win: true, stage: 2 } })?.talk.id).toBe("m_win1");
  });
  it("seat somebody who is not in the crew by the fire", () => {
    for (let camp = 0; camp < 3; camp++) expect(["gunner", "runner"]).not.toContain(guestOf(camp, ["gunner", "runner"]));
    expect(guestOf(0, CLASS_IDS)).toBeNull();
  });
});
