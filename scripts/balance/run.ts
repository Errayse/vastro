import { ENEMIES } from "../../src/game/data/enemies";
import { HostSim } from "../../src/game/sim/host";
import { PF, type HostMsg, type PlayerState } from "../../src/game/sim/protocol";

type P3 = { x: number; y: number; z: number };
const state = (p: P3): PlayerState => ({ x: p.x, y: p.y, z: p.z, vx: 0, vz: 0, yaw: 0, pitch: 0, hp: 1, weapon: "revolver", flags: PF.ground });

/** A steady player who walks to every point of an island and shoots what comes close. */
export function play(seed: number, difficulty: number, islands = 3) {
  const rows: { stage: number; level: number; sparks: number; kills: number; ranks: number[]; min: number  }[] = [];
  let sparks = 0;
  let kills = 0;
  const ranks = [0, 0, 0, 0];
  const sim = new HostSim((m: HostMsg) => {
    if (m.k !== "die" || (m.by < 0 && !ENEMIES[m.t].boss)) return;
    sparks += m.sp;
    kills++;
    ranks[m.rank]++;
  }, difficulty);
  sim.addPlayer({ slot: 0, name: "P", color: 0, level: 1, weapons: ["revolver", "smg"] });
  sim.start(seed);
  let at: P3 = { ...sim.world.spawn };
  let acc = 0;
  const step = (sec: number, to?: P3) => {
    for (let i = 0; i < sec * 10; i++) {
      if (to) {
        const d = Math.hypot(to.x - at.x, to.z - at.z);
        const k = Math.min(1, 0.65 / (d || 1));
        at = { x: at.x + (to.x - at.x) * k, y: 0, z: at.z + (to.z - at.z) * k };
        at.y = sim.world.height(at.x, at.z);
      }
      sim.setState(0, state(at));
      // Damage of an average build: it grows with levels and cards.
      acc += 0.1 * 150 * (1 + 0.16 * sim.level) * (1 + 0.35 * sim.stage);
      for (const e of [...sim.enemies.values()].sort((a, b) => Math.hypot(a.x - at.x, a.z - at.z) - Math.hypot(b.x - at.x, b.z - at.z))) {
        if (acc <= 0 || Math.hypot(e.x - at.x, e.z - at.z) > 34) break;
        const hit = Math.min(acc, e.hp + 1);
        acc -= hit;
        sim.damage(e, hit, 0, false, "none", 1, true);
      }
      acc = Math.min(acc, 200);
      for (let n = 0; n < 3; n++) sim.update(1 / 30);
      if (sim.ended) return;
    }
  };
  const walk = (p: P3) => { for (let i = 0; i < 90 && Math.hypot(p.x - at.x, p.z - at.z) > 2; i++) step(1, p); };
  for (let s = 0; s < islands; s++) {
    at = { ...sim.world.spawn };
    const w = sim.world;
    for (const p of w.pois.filter((q) => q.kind === "chest" || q.kind === "altar" || q.kind === "nest")) { walk(p); step(p.kind === "nest" ? 20 : 2); sim.handle(0, { k: "use", id: p.id }); }
    for (const b of w.pois.filter((q) => q.kind === "beacon")) { walk(b); sim.handle(0, { k: "use", id: b.id }); for (let i = 0; i < 90 && sim.active >= 0; i++) step(1); }
    const gate = w.pois.find((q) => q.kind === "gate");
    if (gate) { walk(gate); sim.handle(0, { k: "use", id: gate.id }); }
    for (let i = 0; i < 300 && sim.phase === "boss"; i++) step(1);
    rows.push({ stage: s, level: sim.level, sparks, kills, ranks: [...ranks], min: Math.round(sim.age / 6) / 10 });
    if (sim.phase !== "depart") break;
    sim.handle(0, { k: "ready" });
    step(1);
  }
  return rows;
}
