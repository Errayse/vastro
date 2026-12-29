import { assertNever, clamp, range, TAU, type V3 } from "../core/util";
import type { Quest } from "../data/story";
import { CYCLE, tideLevel, type Power } from "../world/power";
import { Flow } from "../world/flow";
import { VENT_R, type Poi } from "../world/world";
import type { Enemy, HostSim } from "./host";
import { ES, type HudState, type QuestState } from "./protocol";

/** Seconds given for each errand. */
const TIME: Record<Quest, number> = { fireflies: 75, pearls: 45, valves: 55, forge: 75, anchors: 70, duel: 100 };
const DUEL_R = 11;
const FORGE_R = 24;

/** What makes each island its own: the tide, the geysers, the gaze, and the errands people left there. */
export class Island {
  power: Power;
  quest: QuestState | null = null;
  done = 0;
  private readonly blown: number[] = [];
  private lonely = 0;
  private waveT = 0;
  private duelist: Enemy | null = null;
  /** Walking distances from the errand's place, and for the fireflies the way to their goal. */
  private around: Flow | null = null;
  private way: Flow | null = null;
  /** The bend the swarm flies to now. It is kept until reached: choosing anew on every step could turn it back and forth for ever. */
  private leg: { x: number; z: number } | null = null;

  constructor(private readonly sim: HostSim, private readonly stage: number) {
    // The first tide and the first gaze come once people have looked around.
    this.power = { on: 0, t: sim.world.rule === "tide" ? 48 : 40 };
  }

  get tide() {
    return this.sim.world.rule === "tide" ? tideLevel(this.sim.world, this.power) : -99;
  }

  tick(dt: number) {
    const kind = this.sim.world.rule;
    switch (kind) {
      case "tide":
      case "gaze": {
        // The gaze would be unfair on top of a boss that already fills the arena.
        if (kind === "gaze" && this.sim.phase !== "beacons" && this.sim.phase !== "gate" && this.power.on === 0) break;
        this.power.t -= dt;
        if (this.power.t <= 0) {
          const on = ((this.power.on + 1) % 3) as Power["on"];
          this.power = { on, t: CYCLE[kind][on] };
        }
        break;
      }
      case "geysers":
        this.geysers();
        break;
      case null:
        break;
      default:
        assertNever(kind);
    }
    if (this.quest) this.errand(this.quest, dt);
  }

  private geysers() {
    const { world, time, enemies } = this.sim;
    world.vents.forEach((v, i) => {
      const { on, n } = world.vent(v, time);
      if (on !== 2 || this.blown[i] === n) return;
      this.blown[i] = n;
      for (const e of [...enemies.values()]) {
        if (Math.hypot(e.x - v.x, e.z - v.z) > VENT_R + e.def.r || e.y > v.y + 4) continue;
        this.sim.damage(e, 70 * (1 + this.stage * 0.5), -1, false, "fire", 1, false);
        if (e.dead || e.def.flying || e.def.boss || e.type === "brute" || e.type === "anchor") continue;
        e.y += 0.3;
        e.vy = 16;
        this.sim.push(e, e.x - v.x, e.z - v.z, 5);
      }
    });
  }

  // ---------------------------------------------------------------- errands

  /** Starts the errand of a place; false when it cannot be taken now. */
  start(poi: Poi): boolean {
    const { sim } = this;
    if (!poi.quest || this.quest || (sim.phase !== "beacons" && sim.phase !== "gate")) return false;
    const pts = this.lay(poi, poi.quest);
    if (!pts) return false;
    const max = { fireflies: 100, pearls: pts.length, valves: pts.length, forge: 10 + sim.players.size * 3, anchors: pts.length, duel: 1 }[poi.quest];
    this.quest = { q: poi.quest, id: poi.id, n: poi.quest === "fireflies" ? 100 : 0, max, t: TIME[poi.quest], pts };
    this.waveT = 2;
    this.lonely = 0;
    sim.emit({ k: "quest", q: poi.quest, state: "start", id: poi.id });
    return true;
  }

  private spot(c: V3, near: number, far: number, taken: readonly (readonly number[])[], gap: number): V3 | null {
    const { sim } = this;
    for (let i = 0; i < 160; i++) {
      const a = sim.rng() * TAU;
      const d = range(sim.rng, near, far);
      const x = c.x + Math.cos(a) * d;
      const z = c.z + Math.sin(a) * d;
      const p = { x, y: 0, z };
      if (!sim.world.firm(x, z, 5) || sim.world.normal(x, z).y < 0.8) continue;
      // Behind a wall or over a gap does not count as near.
      if (this.around && this.around.far(x, z) > far * 2.2) continue;
      if (taken.some((t) => Math.hypot(t[0] - x, t[2] - z) < gap)) continue;
      sim.world.resolve(p, 1, 2, 0.5);
      p.y = sim.world.height(p.x, p.z);
      return p;
    }
    return null;
  }

  private lay(poi: Poi, q: Quest): QuestState["pts"] | null {
    const { sim } = this;
    this.around = new Flow(sim.world.heights, poi.x, poi.z);
    const pts: QuestState["pts"] = [];
    const many = (n: number, near: number, far: number, gap: number) => {
      // In a gorge or on a small rock there is less room: look farther and closer together.
      for (let k = 0; k < 5; k++) {
        pts.length = 0;
        for (let i = 0; i < n; i++) {
          const p = this.spot(poi, near * (1 - k * 0.15), far * (1 + k * 0.35), pts, gap * (1 - k * 0.15));
          if (!p) break;
          pts.push([p.x, p.y, p.z, 0]);
        }
        if (pts.length === n) return pts;
      }
      return null;
    };
    switch (q) {
      case "fireflies": {
        const end = this.spot(poi, 44, 60, [], 0) ?? this.spot(poi, 28, 44, [], 0) ?? this.spot(poi, 14, 28, [], 0);
        this.leg = null;
        this.way = end && new Flow(sim.world.heights, end.x, end.z);
        return end && [[poi.x, poi.y + 2, poi.z, 0], [end.x, end.y, end.z, 0]];
      }
      case "pearls":
        return many(7, 8, 30, 7);
      case "valves":
        return many(3, 15, 30, 16);
      case "forge":
        return [[poi.x, poi.y, poi.z, 0]];
      case "anchors": {
        const spots = many(4, 14, 30, 12);
        for (const [x, , z] of spots ?? []) {
          const e = sim.spawn("anchor", x, z, false);
          e.yaw = sim.rng() * TAU;
        }
        return spots;
      }
      case "duel": {
        const e = sim.spawn("duelist", poi.x, poi.z, false);
        const p = sim.alive()[0]?.s;
        if (p) e.yaw = Math.atan2(p.x - e.x, p.z - e.z);
        sim.set(e, ES.roar, 1.9);
        sim.emit({ k: "cue", c: "bow", p: { x: e.x, y: e.y + 1, z: e.z } });
        this.duelist = e;
        return [[poi.x, poi.y, poi.z, 0]];
      }
      default:
        return assertNever(q);
    }
  }

  private errand(q: QuestState, dt: number) {
    const { sim } = this;
    q.t -= dt;
    if (q.t <= 0 || sim.phase === "boss" || sim.phase === "depart") return this.close(false);
    const near = (p: readonly number[], r: number) => sim.alive().some((s) => Math.hypot(s.s.x - p[0], s.s.z - p[2]) < r && Math.abs(s.s.y - p[1]) < 7);
    this.wave(q, dt);
    switch (q.q) {
      case "fireflies": {
        const [s, end] = q.pts;
        const dx = end[0] - s[0];
        const dz = end[2] - s[2];
        const d = Math.hypot(dx, dz);
        const escort = near(s, 13);
        if (escort) {
          // The swarm keeps to ground its guards can walk.
          const goal = { x: end[0], z: end[2] };
          if (!this.leg || Math.hypot(this.leg.x - s[0], this.leg.z - s[2]) < 0.05) this.leg = sim.world.open(s[0], s[2], goal.x, goal.z) ? goal : (this.way?.next(sim.world, s[0], s[2]) ?? goal);
          const gx = this.leg.x - s[0];
          const gz = this.leg.z - s[2];
          const g = Math.hypot(gx, gz) || 1;
          const step = Math.min(g, 3.7 * dt);
          s[0] += (gx / g) * step;
          s[2] += (gz / g) * step;
        }
        s[1] += (Math.max(sim.world.height(s[0], s[2]), 0) + 2 - s[1]) * Math.min(1, 3 * dt);
        this.lonely = escort ? 0 : this.lonely + dt;
        const biting = [...sim.enemies.values()].filter((e) => Math.hypot(e.x - s[0], e.z - s[2]) < 4.5 && Math.abs(e.y - s[1]) < 6).length;
        q.n = clamp(q.n - ((this.lonely > 3 ? 6 : 0) + Math.min(4, biting) * 3.5 - (biting || !escort ? 0 : 2)) * dt, 0, 100);
        s[3] = q.n / 100;
        if (q.n <= 0) this.close(false);
        else if (d < 1.5) this.close(true);
        break;
      }
      case "pearls":
        for (const p of q.pts) {
          if (p[3] || !near(p, 2.6)) continue;
          p[3] = 1;
          q.n++;
          sim.emit({ k: "cue", c: "pearl", p: { x: p[0], y: p[1] + 1, z: p[2] } });
        }
        if (q.n >= q.max) this.close(true);
        break;
      case "valves":
        for (const p of q.pts) {
          if (p[3] >= 1) continue;
          p[3] = clamp(p[3] + (near(p, 2.8) ? dt / 1.8 : -dt / 5), 0, 1);
          if (p[3] < 1) continue;
          q.n++;
          sim.emit({ k: "cue", c: "valve", p: { x: p[0], y: p[1] + 1, z: p[2] } });
        }
        if (q.n >= q.max) this.close(true);
        break;
      case "forge":
        if (q.n >= q.max) this.close(true);
        break;
      case "anchors": {
        const left = [...sim.enemies.values()].filter((e) => e.type === "anchor");
        for (const p of q.pts) p[3] = left.some((e) => Math.hypot(e.x - p[0], e.z - p[2]) < 3) ? 0 : 1;
        q.n = q.pts.filter((p) => p[3]).length;
        if (!left.length) this.close(true);
        break;
      }
      case "duel":
        if (!this.duelist || this.duelist.dead) this.close(true);
        // Leaving the circle is giving up, but falling in it is not.
        else {
          this.lonely = near(q.pts[0], 40) || !sim.alive().length ? 0 : this.lonely + dt;
          if (this.lonely > 6) this.close(false);
        }
        break;
      default:
        assertNever(q.q);
    }
  }

  /** The dark sends its own to stop the errand. */
  private wave(q: QuestState, dt: number) {
    if (q.q === "duel") return;
    this.waveT -= dt;
    if (this.waveT > 0) return;
    this.waveT = q.q === "forge" ? 3.6 : 7;
    const { sim } = this;
    if (sim.enemies.size > 26 + sim.players.size * 5) return;
    const c = q.q === "fireflies" ? q.pts[0] : [sim.world.pois[q.id].x, 0, sim.world.pois[q.id].z];
    const n = (q.q === "forge" ? 3 : 2) + sim.players.size;
    const at = this.spot({ x: c[0], y: 0, z: c[2] }, 13, 21, [], 0);
    if (at) for (let i = 0; i < n; i++) sim.spawn(sim.pick(4), at.x + range(sim.rng, -3, 3), at.z + range(sim.rng, -3, 3), false);
  }

  private close(win: boolean) {
    const { sim, quest: q } = this;
    if (!q) return;
    this.quest = null;
    for (const e of [...sim.enemies.values()]) if (e.type === "anchor" || e.type === "duelist") sim.kill(e, -1, false);
    this.duelist = null;
    if (win) {
      this.done++;
      sim.markUsed(q.id);
      sim.addXp(34 + 18 * this.stage);
    }
    sim.emit({ k: "quest", q: q.q, state: win ? "done" : "fail", id: q.id });
  }

  onKill(e: Enemy, by: number) {
    const q = this.quest;
    if (q?.q !== "forge" || by < 0) return;
    const [x, , z] = q.pts[0];
    if (Math.hypot(e.x - x, e.z - z) > FORGE_R) return;
    q.n = Math.min(q.max, q.n + (e.elite ? 3 : 1));
    this.sim.emit({ k: "cue", c: "forge", p: { x, y: q.pts[0][1] + 1.4, z } });
  }

  /** The guest does not step out of the circle. */
  hold(e: Enemy) {
    const q = this.quest;
    if (e !== this.duelist || q?.q !== "duel") return;
    const [x, , z] = q.pts[0];
    const d = Math.hypot(e.x - x, e.z - z);
    if (d <= DUEL_R) return;
    e.x = x + ((e.x - x) / d) * DUEL_R;
    e.z = z + ((e.z - z) / d) * DUEL_R;
  }

  hud(): Pick<HudState, "power" | "quest"> {
    const r = (v: number) => Math.round(v * 100) / 100;
    const q = this.quest;
    return {
      power: { on: this.power.on, t: r(this.power.t) },
      quest: q && { ...q, n: r(q.n), t: r(q.t), pts: q.pts.map((p) => [r(p[0]), r(p[1]), r(p[2]), r(p[3])]) },
    };
  }
}
