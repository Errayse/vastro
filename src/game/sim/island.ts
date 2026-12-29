import { assertNever, clamp, range, TAU, type V3 } from "../core/util";
import type { Quest } from "../data/story";
import { CYCLE, tideLevel, type Power } from "../world/power";
import { Flow } from "../world/flow";
import { VENT_R, type Poi, type World } from "../world/world";
import type { Enemy, HostSim } from "./host";
import { ES, STAR_ID, type HudState, type QuestState } from "./protocol";

/** Seconds given for each errand. Those that send people far away count the way on top. */
const TIME: Record<Quest, number> = { fireflies: 75, pearls: 45, valves: 55, forge: 75, anchors: 70, duel: 100, race: 9, bells: 95, hunt: 60, star: 24 };
/** Metres a second that everybody manages, with a fight or a wrong turn on the way. */
const PACE = 6.2;
/** How many lamps the last round has, and lairs the hunt. */
const LAMPS = 7;
const LAIRS = 3;
const BELLS = 5;
/** Notes in the two rounds of the bells, and seconds between two of them. */
const TUNES = [3, 5];
const NOTE = 0.75;
/** Seconds the fallen spark must be warmed. */
const WARM = 9;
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

  /** The hunted, by number, and whether the present lair has woken. */
  private pack = new Set<number>();
  private awake = false;
  /** The bells: the tune, the note expected now, the clock of the lesson, and who rings since when. */
  private tune: number[] = [];
  private heard = 0;
  private lesson = 0;
  private round = 0;
  private touch = -1;
  private starT: number;

  constructor(private readonly sim: HostSim, private readonly stage: number, world: World) {
    // The first tide and the first gaze come once people have looked around.
    this.power = { on: 0, t: world.rule === "tide" ? 48 : 40 };
    this.starT = range(sim.rng, 55, 95);
  }

  /** Nothing is going on that would be lost by leaving. */
  get idle() {
    return !this.quest || (this.quest.q === "star" && this.quest.n <= 0);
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
    else this.fall(dt);
  }

  /** Now and then a spark falls near the crew, wherever they are. */
  private fall(dt: number) {
    const { sim } = this;
    if ((sim.phase !== "beacons" && sim.phase !== "gate") || sim.active >= 0 || sim.world.roof) return;
    this.starT -= dt;
    if (this.starT > 0) return;
    this.starT = range(sim.rng, 95, 150);
    const alive = sim.alive();
    const s = alive[Math.floor(sim.rng() * alive.length)]?.s;
    if (!s) return;
    this.around = new Flow(sim.world.footing, s.x, s.z, 200);
    const p = this.spot(s, 38, 75, [], 0);
    if (!p) return;
    this.quest = { q: "star", id: STAR_ID, n: 0, max: WARM, t: TIME.star + this.around.far(p.x, p.z) / PACE, pts: [[p.x, p.y, p.z, 0]] };
    this.waveT = 3;
    sim.emit({ k: "quest", q: "star", state: "start", id: STAR_ID });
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
    // A spark nobody has reached yet gives way to an errand.
    if (this.quest?.q === "star" && this.quest.n <= 0) this.close(false);
    if (!poi.quest || this.quest || (sim.phase !== "beacons" && sim.phase !== "gate")) return false;
    const pts = this.lay(poi, poi.quest);
    if (!pts) return false;
    const n = pts.length;
    const max = { fireflies: 100, pearls: n, valves: n, forge: 10 + sim.players.size * 3, anchors: n, duel: 1, race: n, bells: TUNES.reduce((a, b) => a + b, 0), hunt: n, star: WARM }[poi.quest];
    this.quest = { q: poi.quest, id: poi.id, n: poi.quest === "fireflies" ? 100 : 0, max, t: TIME[poi.quest] + this.road / PACE, pts };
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

  /** Metres on foot between the points of a chain laid by `chain`. */
  private road = 0;

  /** Points that lead away from a place one after another, along roads where there are any. */
  private chain(from: V3, n: number, near: number, far: number): QuestState["pts"] | null {
    const { sim } = this;
    const pts: QuestState["pts"] = [];
    let at = from;
    this.road = 0;
    for (let i = 0; i < n; i++) {
      const flow = (this.around = new Flow(sim.world.footing, at.x, at.z, far * 2.6));
      let best: V3 | null = null;
      let high = -Infinity;
      for (let k = 0; k < 7; k++) {
        const p = this.spot(at, near * (1 - k * 0.07), far, [[from.x, 0, from.z], ...pts], near * (0.8 - k * 0.08));
        if (!p) continue;
        const score = (sim.world.onTrail(p.x, p.z) ? 30 : 0) - flow.far(p.x, p.z) * 0.3 + Math.hypot(p.x - from.x, p.z - from.z) * 0.15;
        if (score > high) {
          high = score;
          best = p;
        }
      }
      if (!best) return null;
      this.road += flow.far(best.x, best.z);
      pts.push([best.x, best.y, best.z, 0]);
      at = best;
    }
    return pts;
  }

  private lay(poi: Poi, q: Quest): QuestState["pts"] | null {
    const { sim } = this;
    this.road = 0;
    this.around = new Flow(sim.world.footing, poi.x, poi.z, 260);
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
        this.way = end && new Flow(sim.world.footing, end.x, end.z);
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
      case "race":
        return this.chain(poi, LAMPS, 26, 46) ?? this.chain(poi, LAMPS, 16, 40);
      case "hunt":
        this.pack.clear();
        this.awake = false;
        return this.chain(poi, LAIRS, 48, 80) ?? this.chain(poi, LAIRS, 28, 64);
      case "bells": {
        this.round = 0;
        this.teach();
        const turn = sim.rng() * TAU;
        return Array.from({ length: BELLS }, (_, i) => {
          const x = poi.x + Math.cos(turn + (i / BELLS) * TAU) * 7;
          const z = poi.z + Math.sin(turn + (i / BELLS) * TAU) * 7;
          return [x, sim.world.height(x, z), z, 0];
        });
      }
      case "star":
        return null;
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
      case "race": {
        const next = q.pts.find((p) => p[3] < 1);
        if (next && near(next, 3.4)) {
          next[3] = 1;
          q.n++;
          sim.emit({ k: "cue", c: "lantern", p: { x: next[0], y: next[1] + 2, z: next[2] } });
        }
        if (q.n >= q.max) this.close(true);
        break;
      }
      case "hunt":
        this.hunt(q, near);
        break;
      case "bells":
        this.bells(q, dt);
        break;
      case "star": {
        const p = q.pts[0];
        q.n = clamp(q.n + (near(p, 6) ? dt : -dt * 0.4), 0, q.max);
        p[3] = q.n / q.max;
        if (q.n >= q.max) this.close(true);
        break;
      }
      default:
        assertNever(q.q);
    }
  }

  /** Lair after lair: the pack wakes when somebody comes, and the last one has a leader. */
  private hunt(q: QuestState, near: (p: readonly number[], r: number) => boolean) {
    const { sim } = this;
    const lair = q.pts.find((p) => p[3] < 1);
    if (!lair) return this.close(true);
    const last = q.n === q.max - 1;
    if (!this.awake) {
      if (!near(lair, 34)) return;
      this.awake = true;
      const n = 3 + Math.floor(q.n) + sim.players.size;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        const e = sim.spawn(sim.pick(last ? 7 : 4), lair[0] + Math.cos(a) * 4, lair[2] + Math.sin(a) * 4, last && i < 2);
        this.pack.add(e.id);
      }
      return;
    }
    for (const id of this.pack) if (!sim.enemies.has(id)) this.pack.delete(id);
    if (this.pack.size) return;
    this.awake = false;
    lair[3] = 1;
    q.n++;
    sim.emit({ k: "cue", c: "track", p: { x: lair[0], y: lair[1] + 1, z: lair[2] } });
  }

  private teach() {
    const { sim } = this;
    this.tune = [];
    while (this.tune.length < TUNES[this.round]) {
      const n = Math.floor(sim.rng() * BELLS);
      if (n !== this.tune[this.tune.length - 1]) this.tune.push(n);
    }
    this.replay();
  }
  private replay() {
    this.heard = 0;
    this.touch = -1;
    this.lesson = -1.2;
  }
  private ring(q: QuestState, i: number) {
    const p = q.pts[i];
    p[3] = 1;
    this.sim.emit({ k: "cue", c: "bell", p: { x: p[0], y: p[1] + 2, z: p[2] } });
  }

  /** First the bells ring by themselves, then the crew walks up to them in the same order. */
  private bells(q: QuestState, dt: number) {
    const { sim } = this;
    for (const p of q.pts) p[3] = Math.max(0, p[3] - dt / 0.6);
    const end = this.tune.length * NOTE;
    if (this.lesson < end) {
      const was = Math.floor(this.lesson / NOTE);
      this.lesson += dt;
      const now = Math.floor(this.lesson / NOTE);
      if (now !== was && now >= 0 && now < this.tune.length) this.ring(q, this.tune[now]);
      return;
    }
    const at = q.pts.findIndex((p) => sim.alive().some(({ s }) => Math.hypot(s.x - p[0], s.z - p[2]) < 2.1 && Math.abs(s.y - p[1]) < 4));
    if (at === this.touch) return;
    this.touch = at;
    if (at < 0) return;
    this.ring(q, at);
    if (at !== this.tune[this.heard]) {
      const p = q.pts[at];
      sim.emit({ k: "cue", c: "wrong", p: { x: p[0], y: p[1] + 2, z: p[2] } });
      q.n -= this.heard;
      q.t = Math.max(6, q.t - 6);
      this.replay();
      return;
    }
    this.heard++;
    q.n++;
    if (this.heard < this.tune.length) return;
    if (++this.round >= TUNES.length) return this.close(true);
    this.teach();
  }

  /** Whoever belongs to the errand waits for the crew, however far they are. */
  keeps(e: Enemy) {
    return e === this.duelist || e.type === "anchor" || this.pack.has(e.id);
  }

  /** The dark sends its own to stop the errand. Bells are a rest from it, and a lair has its own guards. */
  private wave(q: QuestState, dt: number) {
    if (q.q === "duel" || q.q === "bells" || q.q === "hunt" || (q.q === "star" && q.n <= 0)) return;
    this.waveT -= dt;
    if (this.waveT > 0) return;
    this.waveT = q.q === "forge" ? 3.6 : 7;
    const { sim } = this;
    if (sim.enemies.size > 26 + sim.players.size * 5) return;
    const poi = sim.world.pois[q.id];
    const front = q.q === "race" ? q.pts.find((p) => p[3] < 1) : undefined;
    const c = front ?? (q.q === "fireflies" || !poi ? q.pts[0] : [poi.x, 0, poi.z]);
    const n = (q.q === "forge" ? 3 : 2) + sim.players.size;
    this.around = null;
    const at = this.spot({ x: c[0], y: 0, z: c[2] }, 13, 21, [], 0);
    if (at) for (let i = 0; i < n; i++) sim.spawn(sim.pick(4), at.x + range(sim.rng, -3, 3), at.z + range(sim.rng, -3, 3), false);
  }

  private close(win: boolean) {
    const { sim, quest: q } = this;
    if (!q) return;
    this.quest = null;
    for (const e of [...sim.enemies.values()]) if (e.type === "anchor" || e.type === "duelist") sim.kill(e, -1, false);
    this.duelist = null;
    for (const id of this.pack) {
      const e = sim.enemies.get(id);
      if (e) sim.kill(e, -1, false);
    }
    this.pack.clear();
    if (win) {
      this.done++;
      if (q.id !== STAR_ID) sim.markUsed(q.id);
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
