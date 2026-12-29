import { wrapAngle } from "../game/core/util";
import { ARMS, BUILDINGS, CAMPS, DASH_CD, HEROES, MAX_INFUSE, RECALL_TIME, STAT_COST, UNITS, type BuildingId, type RankKey, type StatKey, type Team } from "./data";
import { cellX, cellZ, COLS, enemyOf, isTeam } from "./map";
import { HF } from "./protocol";
import { besieged, placeProblem } from "./rules";
import { middle, radius, type ArenaSim, type Ent, type Hero } from "./sim";

type Goal =
  | { g: "home" }
  | { g: "lamp"; id: number }
  | { g: "camp"; id: number }
  | { g: "siege"; id: number }
  | { g: "drop"; x: number; z: number };

interface Mind {
  goal: Goal;
  thinkT: number;
  fireT: number;
  mag: number;
  target: Ent | null;
  /** How far the aim still is from the target; it settles while the target stays the same. */
  aimed: number;
  strafe: number;
  strafeT: number;
  dashT: number;
  /** Seconds without getting anywhere. */
  stuck: number;
  buildT: number;
}

const RANK_PLAN: Record<string, readonly RankKey[]> = {
  gunner: ["q", "w", "e", "v"], runner: ["w", "e", "q", "v"], stoker: ["q", "e", "w", "v"], stargazer: ["q", "e", "w", "v"],
};
const STAT_PLAN: readonly StatKey[] = ["power", "body", "power", "haste", "body", "boots"];
const flat = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

/** Heroes without a player. They follow the same rules and reach the match through the same doors as people. */
export class Bots {
  private readonly minds = new Map<number, Mind>();
  constructor(private readonly sim: ArenaSim) {}

  update(dt: number) {
    for (const h of this.sim.heroes) {
      if (h.seat.who !== "bot") continue;
      let m = this.minds.get(h.id);
      if (!m) {
        m = { goal: { g: "home" }, thinkT: h.id * 0.05, fireT: 0, mag: 0, target: null, aimed: 1, strafe: 1, strafeT: 0, dashT: 0, stuck: 0, buildT: 3 + h.id };
        this.minds.set(h.id, m);
      }
      this.grow(h);
      if (h.dead) continue;
      if ((m.thinkT -= dt) <= 0) {
        m.thinkT = 0.4;
        this.think(h, m);
      }
      this.act(h, m, dt);
    }
  }

  private grow(h: Hero) {
    if (h.points > 0) {
      if (!this.sim.rank(h, "v")) {
        const plan = RANK_PLAN[h.seat.cls];
        const next = [...plan].filter((k) => k !== "v").sort((a, b) => h.ranks[a] - h.ranks[b] || plan.indexOf(a) - plan.indexOf(b));
        if (!next.some((k) => this.sim.rank(h, k))) this.sim.rank(h, "w");
      }
    }
    if (this.sim.inShop(h)) {
      const n = Object.values(h.stats).reduce((a, b) => a + b, 0);
      const s = STAT_PLAN[n % STAT_PLAN.length];
      const pick = h.stats[s] < STAT_COST.length ? s : (Object.keys(h.stats) as StatKey[]).find((k) => h.stats[k] < STAT_COST.length);
      if (pick && h.sparks >= STAT_COST[h.stats[pick]]) this.sim.buy(h, pick);
    }
  }

  // --- where to go ------------------------------------------------------------

  private think(h: Hero, m: Mind) {
    const { sim } = this;
    this.useCores(h);
    if (h.recall > 0) return;
    const hp = h.hp / h.max;
    const threat = sim.heroes.filter((o) => o.side !== h.side && !o.dead && flat(o, h) < 24);
    const mates = sim.heroes.filter((o) => o.side === h.side && !o.dead && flat(o, h) < 20);
    if (hp < 0.3 || (m.goal.g === "home" && hp < 0.85)) {
      m.goal = { g: "home" };
      if (!threat.length && h.calm > 2 && flat(h, sim.map.lamps[h.side]) > 40) h.recall = RECALL_TIME;
      return;
    }
    const weight = (list: Hero[]) => list.reduce((n, o) => n + (o.hp / o.max) * o.max * sim.power(o), 0);
    if (threat.length && weight(threat) > weight(mates) * 1.7 && hp < 0.75) {
      m.goal = { g: "home" };
      return;
    }
    const rich = (Object.keys(h.stats) as StatKey[]).some((k) => h.stats[k] < STAT_COST.length && h.sparks > STAT_COST[h.stats[k]] * 2.6);
    if (rich && !threat.length && flat(h, sim.map.lamps[h.side]) > 30 && h.calm > 4) {
      h.recall = RECALL_TIME;
      return;
    }
    m.goal = this.choose(h, m);
  }

  private choose(h: Hero, m: Mind): Goal {
    const { sim } = this;
    const team = h.side;
    const foe = enemyOf(team);
    const owners = sim.lamps.map((l) => l.owner);
    const mates = sim.heroes.filter((o) => o.side === team);
    const order = mates.indexOf(h);
    const lane = [1, 0, 2, 1, 0][order % 5];
    let best: { v: number; goal: Goal } = { v: -1, goal: { g: "home" } };
    const offer = (v: number, goal: Goal, at: { x: number; z: number }) => {
      // Others already on it and a long way make a place less tempting; the current goal is kept a little.
      const same = (g: Goal) => g.g === goal.g && (("id" in g && "id" in goal && g.id === goal.id) || g.g === "drop");
      const crowd = [...this.minds].filter(([id, o]) => id !== h.id && sim.hero(id)?.side === team && same(o.goal)).length;
      const score = v - flat(h, at) * 0.012 - crowd * (goal.g === "camp" ? 1 : 0.28) + (same(m.goal) ? 0.25 : 0);
      if (score > best.v) best = { v: score, goal };
    };
    for (const d of sim.drops) if (h.cores.length < 2 && flat(h, d) < 30) offer(2.6, { g: "drop", x: d.x, z: d.z }, d);
    const own = sim.map.lamps[team];
    const homeHit = sim.works.find((w) => w.kind === "beacon" && w.side === team && w.calm < 5);
    if (homeHit) offer(4.5, { g: "lamp", id: team }, own);
    sim.map.lamps.forEach((l) => {
      const o = sim.lamps[l.id];
      if (l.home === foe) {
        if (besieged(sim.map, owners, foe)) offer(1.55 + Math.min(0.8, sim.time / 900), { g: "siege", id: l.id }, l);
        return;
      }
      if (l.home !== null) return;
      const mine = l.lane === lane ? 0.45 : 0;
      const enemies = sim.heroes.filter((e) => e.side === foe && !e.dead && flat(e, l) < 18).length;
      if (o.owner === team) {
        const works = sim.works.filter((w) => w.sector === l.id && w.side === team);
        if (o.by === foe || works.some((w) => w.calm < 4)) offer(2.2 + mine - enemies * 0.12, { g: "lamp", id: l.id }, l);
        return;
      }
      if (!l.near.some((n) => owners[n] === team)) return;
      const walls = sim.works.filter((w) => w.sector === l.id && w.side === foe);
      const wave = sim.units.filter((u) => u.side === team && flat(u, l) < 26).length;
      if (walls.length) offer(1.25 + mine + Math.min(0.7, wave * 0.12) - walls.filter((w) => w.kind === "tower").length * 0.12, { g: "siege", id: l.id }, l);
      else offer(1.9 + mine - enemies * 0.15, { g: "lamp", id: l.id }, l);
    });
    for (const c of sim.lairs) {
      if (!c.units.length) continue;
      const bell = c.camp.kind === "bell";
      const near = mates.filter((o) => !o.dead && flat(o, c.camp) < 40).length;
      if (bell ? h.level < 8 || near < Math.min(3, mates.length) : CAMPS[c.camp.kind].core && h.level < 3) continue;
      const theirs = Math.sign(c.camp.x) === (foe === 0 ? -1 : 1) && Math.abs(c.camp.x) > 40;
      offer((bell ? 2.1 : CAMPS[c.camp.kind].core ? 1.55 : 1.35) - (theirs ? 1 : 0), { g: "camp", id: c.camp.id }, c.camp);
    }
    return best.goal;
  }

  // --- building -----------------------------------------------------------------

  private build(h: Hero, m: Mind) {
    const { sim } = this;
    const people = sim.heroes.some((o) => o.side === h.side && o.seat.who === "human");
    // With people in the team the computer leaves them something to build with.
    const spare = sim.brass[h.side] - (people ? 90 : 0);
    m.buildT = 1.2;
    if (spare < 60 || h.calm < 2) return;
    const owners = sim.lamps.map((l) => l.owner);
    const works = sim.works.map((w) => ({ kind: w.kind, team: w.side, sector: w.sector }));
    const sector = sim.map.sector[(sim.map.corner("tower", h.x, h.z))];
    if (owners[sector] !== h.side) return;
    const here = works.filter((w) => w.team === h.side && w.sector === sector);
    const count = (k: BuildingId) => here.filter((w) => w.kind === k).length;
    const forges = works.filter((w) => w.team === h.side && w.kind === "forge").length;
    const front = sim.map.lamps[sector].near.some((n) => owners[n] !== h.side);
    const want: ("tower" | "barracks" | "forge")[] = [];
    if (sim.map.lamps[sector].home !== null) {
      if (forges < 1) want.push("forge");
    } else {
      if (count("barracks") < 1) want.push("barracks");
      if (count("tower") < (front ? 2 : 1)) want.push("tower");
      if (forges < 2 && count("tower") > 0 && sim.time > 150) want.push("forge");
    }
    for (const kind of want) {
      if (spare < BUILDINGS[kind].cost[0]) continue;
      const at = this.spot(h, kind, owners, works);
      if (at !== null && sim.build(h, kind, at) === null) return;
    }
    if (want.length && spare < 160) return;
    const old = sim.works.filter((w) => w.side === h.side && w.kind !== "beacon" && w.done >= 1 && w.level < 3 && flat(w, h) - radius(w) < 7).sort((a, b) => a.level - b.level)[0];
    if (old && spare >= BUILDINGS[old.kind].cost[old.level] + 40) sim.upgrade(h, old.id);
  }

  /** A free place near the hero: towers toward the enemy, the rest behind the lamp. */
  private spot(h: Hero, kind: BuildingId, owners: readonly (Team | null)[], works: Parameters<typeof placeProblem>[2]): number | null {
    const { map } = this.sim;
    const s = h.side === 0 ? 1 : -1;
    const l = map.lamps[map.sector[map.corner(kind, h.x, h.z)]];
    const wantX = l.x + s * (kind === "tower" ? 6 : -7);
    const list: { c: number; v: number }[] = [];
    const c0 = map.corner(kind, l.x, l.z);
    for (let a = -7; a <= 7; a++) {
      for (let b = -7; b <= 7; b++) {
        const c = c0 + a + b * COLS;
        if (c < 0) continue;
        list.push({ c, v: Math.abs(cellX(c) - wantX) + Math.abs(cellZ(c) - l.z) * 0.8 + ((h.id * 7 + c * 13) % 5) });
      }
    }
    list.sort((p, q) => p.v - q.v);
    let tries = 0;
    for (const { c } of list) {
      const m = map.middle(kind, c);
      // Cheap refusals first: the full check walks the whole island.
      if (map.blocked(c) || Math.hypot(m.x - h.x, m.z - h.z) > 12.5 || Math.hypot(m.x - h.x, m.z - h.z) < 2.5) continue;
      if (++tries > 10) return null;
      if (placeProblem(map, owners, works, h.side, kind, c, h) === null) return c;
    }
    return null;
  }

  private useCores(h: Hero) {
    for (const core of [...h.cores]) {
      const near = this.sim.works.filter((w) => w.side === h.side && !w.core && w.done >= 1 && (w.kind === "tower" || w.kind === "barracks"));
      const at = near.find((w) => flat(w, h) - radius(w) < 7);
      const mine = !h.infuse || (h.infuse.core === core && h.infuse.n < MAX_INFUSE);
      if (mine) this.sim.useCore(h, core, h.id);
      else if (at) this.sim.useCore(h, core, at.id);
    }
  }

  // --- moving and fighting --------------------------------------------------------

  private act(h: Hero, m: Mind, dt: number) {
    const { sim } = this;
    m.fireT -= dt;
    m.dashT -= dt;
    h.vx = h.vz = 0;
    h.flags = HF.ground;
    if (h.stunT > 0 || h.recall > 0) return;
    const to = this.place(h, m);
    m.target = this.pickTarget(h, m);
    const v = m.target;
    const def = ARMS[HEROES[h.seat.cls].arms[0]];
    let goal: { x: number; z: number } | null = to;
    const fleeing = m.goal.g === "home";
    if (v) {
      const d = flat(v, h) - radius(v);
      const best = Math.min(def.near * 0.75, v.t === "work" ? 15 : v.t === "unit" && (UNITS[v.type]?.shot ?? 0) === 0 ? 10 : 14);
      if (!fleeing) {
        if (d > best) goal = v;
        else {
          // Steps aside while shooting and keeps its distance.
          if ((m.strafeT -= dt) <= 0) {
            m.strafe = Math.random() < 0.5 ? -1 : 1;
            m.strafeT = 0.5 + Math.random() * 0.9;
          }
          const dx = (v.x - h.x) / (d + radius(v) || 1);
          const dz = (v.z - h.z) / (d + radius(v) || 1);
          const back = d < best * 0.55 ? -1.2 : 0;
          goal = { x: h.x + (dx * back - dz * m.strafe) * 3, z: h.z + (dz * back + dx * m.strafe) * 3 };
          // Standing on a lamp matters more than a pretty dance.
          if (m.goal.g === "lamp" && to && flat(h, to) > 4) goal = to;
        }
      }
      this.shoot(h, m, v, dt);
    }
    if (goal) this.walk(h, m, goal, dt);
    if (!v && (h.vx || h.vz)) h.yaw += wrapAngle(Math.atan2(h.vx, h.vz) - h.yaw) * Math.min(1, dt * 7);
    if ((m.buildT -= dt) <= 0) this.build(h, m);
  }

  private place(h: Hero, m: Mind): { x: number; z: number } | null {
    const { map } = this.sim;
    const near = (p: { x: number; z: number }, r: number) => {
      const a = h.id * 1.9;
      return { x: p.x + Math.cos(a) * r, z: p.z + Math.sin(a) * r };
    };
    switch (m.goal.g) {
      case "home": {
        const s = h.side === 0 ? 1 : -1;
        const l = map.lamps[h.side];
        return { x: l.x + 6 * s, z: l.z + ((h.id % 5) - 2) * 2 };
      }
      case "lamp":
        return near(map.lamps[m.goal.id], map.lamps[m.goal.id].home === null ? 3.2 : 8);
      case "siege": {
        const id = m.goal.id;
        const w = this.sim.works.filter((o) => o.side !== h.side && o.sector === id).sort((a, b) => flat(a, h) - flat(b, h))[0];
        return w ?? map.lamps[id];
      }
      case "camp":
        return map.camps[m.goal.id];
      case "drop":
        return m.goal;
    }
  }

  private pickTarget(h: Hero, m: Mind): Ent | null {
    const { sim } = this;
    if (m.target && m.target.dead) m.target = null;
    if (m.target && m.fireT > 0) return m.target;
    const def = ARMS[HEROES[h.seat.cls].arms[0]];
    const camp = m.goal.g === "camp" ? m.goal.id : -1;
    const owners = sim.lamps.map((l) => l.owner);
    let best: Ent | null = null;
    let top = -Infinity;
    for (const v of sim.foes(h.side, h, Math.min(def.range, 24))) {
      if (v.t === "unit" && !isTeam(v.side) && v.camp?.camp.id !== camp && v.target !== h) continue;
      if (v.t === "work" && v.kind === "beacon" && !besieged(sim.map, owners, v.side)) continue;
      const d = flat(v, h) - radius(v);
      let s = v.t === "hero" ? 12 + (1 - v.hp / v.max) * 10 : v.t === "unit" ? 8 + (1 - v.hp / v.max) * 5 : m.goal.g === "siege" ? 9 : 4;
      s -= d * 0.45;
      if (v === m.target) s += 2.5;
      if (s <= top) continue;
      if (!sim.map.clear({ x: h.x, y: h.y + 1.6, z: h.z }, middle(v), v.t === "work" ? v.id : -1)) continue;
      top = s;
      best = v;
    }
    if (best !== m.target) m.aimed = 1;
    return best;
  }

  private shoot(h: Hero, m: Mind, v: Ent, dt: number) {
    const { sim } = this;
    const arm = HEROES[h.seat.cls].arms[0];
    const def = ARMS[arm];
    const c = middle(v);
    const d = Math.max(1, flat(v, h));
    h.yaw += wrapAngle(Math.atan2(v.x - h.x, v.z - h.z) - h.yaw) * Math.min(1, dt * 10);
    h.pitch = Math.atan2(c.y - h.y - 1.6, d);
    m.aimed = Math.max(0.12, m.aimed - dt * 1.1);
    if (Math.abs(wrapAngle(Math.atan2(v.x - h.x, v.z - h.z) - h.yaw)) > 0.3) return;
    this.spells(h, m, v, d);
    if (m.fireT > 0) return;
    if (m.mag <= 0) m.mag = def.mag;
    m.fireT = (def.gap + def.charge) / sim.rate(h);
    if (--m.mag <= 0) m.fireT += def.reload;
    // The chance to hit falls with distance and with the speed of the target.
    const speed = v.t === "hero" ? Math.hypot(v.vx, v.vz) : v.t === "unit" ? 3 : 0;
    const size = v.t === "work" ? 3 : v.t === "unit" ? v.def.r * 1.5 : 0.85;
    const chance = Math.min(0.92, ((size * 13) / d) * (1 - m.aimed * 0.6) * (1 / (1 + speed * 0.09)));
    let n = 0;
    for (let i = 0; i < def.pellets; i++) if (Math.random() < (def.pellets > 1 ? Math.min(1, chance * 0.9) : chance)) n++;
    const miss = n ? 0 : 1.1;
    const end = (): [number, number, number] => [c.x + (Math.random() - 0.5) * miss * 2, c.y + (Math.random() - 0.5) * miss, c.z + (Math.random() - 0.5) * miss * 2];
    sim.shot(h, 0, Array.from({ length: Math.min(4, def.pellets) }, end), n ? [[v.id, n, v.t === "hero" && Math.random() < 0.12 ? 1 : 0]] : [], 1);
  }

  private spells(h: Hero, m: Mind, v: Ent, d: number) {
    const { sim } = this;
    if (v.t === "work") {
      if (h.seat.cls === "gunner" && h.ranks.v > 0) sim.cast(h, "v", v);
      return;
    }
    if (Math.random() > 0.06) return;
    const hero = v.t === "hero";
    const crowd = sim.foes(h.side, v, 6).filter((o) => o.t !== "work").length;
    const aim = middle(v);
    if (hero ? v.hp < v.max * 0.75 : crowd > 4 && h.level > 6) {
      const close = h.seat.cls === "runner" || h.seat.cls === "stoker";
      if (!close || (d < 10 && h.hp > h.max * 0.45)) sim.cast(h, "v", aim);
    }
    if (!hero && crowd < 3 && !(v.t === "unit" && v.side === 2)) return;
    for (const a of ["q", "e"] as const) {
      const def = sim.ability(h, a);
      const kind = HEROES[h.seat.cls][a];
      if (kind === "dome" ? h.hp < h.max * 0.65 : d < (def.reach || def.radius)) if (sim.cast(h, a, aim)) return;
    }
    if (m.dashT <= 0 && hero && d < 7 && h.seat.cls === "stoker") {
      m.dashT = DASH_CD * 2;
      sim.dash(h);
    }
  }

  private walk(h: Hero, m: Mind, to: { x: number; z: number }, dt: number) {
    const { map } = this.sim;
    if (flat(h, to) < 0.7) return;
    const next = map.step(h.x, h.z, to.x, to.z);
    if (!next) {
      m.stuck += dt;
      if (m.stuck > 2) {
        map.push(h, 0.6);
        m.stuck = 0;
      }
      return;
    }
    m.stuck = 0;
    const d = flat(h, next) || 1;
    const sp = 8.3 * this.sim.haste(h);
    h.vx = ((next.x - h.x) / d) * sp;
    h.vz = ((next.z - h.z) / d) * sp;
    h.x += ((next.x - h.x) / d) * Math.min(sp * dt, d);
    h.z += ((next.z - h.z) / d) * Math.min(sp * dt, d);
    map.push(h, 0.55);
    h.y = map.height(h.x, h.z);
  }

}
