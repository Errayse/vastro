import { wrapAngle } from "../game/core/util";
import type { ClassId } from "../game/data/classes";
import { ARMS, BUILDINGS, CAMPS, GUARD, HEROES, isBoss, MAX_INFUSE, RECALL_TIME, type BuildingId, type RankKey, type Team } from "./data";
import { buyProblem, deal, ITEMS, TALENT_LEVELS, type ItemId } from "./gear";
import { cellX, cellZ, COLS, enemyOf, isTeam } from "./map";
import { HF } from "./protocol";
import { besieged, placeProblem } from "./rules";
import { middle, radius, type ArenaSim, type Ent, type Hero } from "./sim";
import { RUNES, TRAM_STOPS } from "./terrain";

type Goal =
  | { g: "home" }
  | { g: "lamp"; id: number }
  | { g: "camp"; id: number }
  | { g: "siege"; id: number }
  | { g: "drop" | "gift" | "trade"; x: number; z: number };

interface Mind {
  goal: Goal;
  thinkT: number;
  fireT: number;
  /** Seconds left behind the raised blade and until the next thought of raising it. */
  guardT: number;
  wardT: number;
  target: Ent | null;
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
/** What each hero of the computer saves for, in order. */
const ITEM_PLAN: Record<ClassId, readonly ItemId[]> = {
  gunner: ["ember", "fang", "storm", "boots", "shell", "crown"], runner: ["boots", "fang", "storm", "ember", "maul", "shell"],
  stoker: ["shell", "mirror", "maul", "fang", "boots", "ember"], stargazer: ["crown", "ember", "shell", "storm", "fang", "boots"],
};
/** Rare things worth a walk to the woods and to the tram. */
const RARE: Record<ClassId, readonly ItemId[]> = { gunner: ["eye", "flask"], runner: ["eye", "feather"], stoker: ["candle", "horn"], stargazer: ["eye", "thorn"] };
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
        m = { goal: { g: "home" }, thinkT: h.id * 0.05, fireT: 0, guardT: 0, wardT: 0, target: null, strafe: 1, strafeT: 0, dashT: 0, stuck: 0, buildT: 3 + h.id };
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
    const need = TALENT_LEVELS[h.talents.length];
    if (need !== undefined && h.level >= need) this.sim.learn(h, (h.id + h.talents.length) % 2 ? 1 : 0);
    const at = this.sim.shopAt(h);
    if (!at) return;
    const next = this.wish(h);
    if (!next) return;
    if (this.sim.buy(h, next) === null) return;
    // Parts first, while the whole is too dear.
    for (const part of ITEMS[next].from ?? []) if (!h.items.includes(part) && this.sim.buy(h, part) === null) return;
  }
  /** The next thing to buy: rare ones only beside those who sell them. */
  private wish(h: Hero): ItemId | null {
    const at = this.sim.shopAt(h);
    const rare = RARE[h.seat.cls].find((id) => !buyProblem(id, h.items, h.sparks, at, this.sim.time));
    if (rare) return rare;
    if (h.items.length > 5 && ITEM_PLAN[h.seat.cls].every((id) => h.items.includes(id))) return null;
    return ITEM_PLAN[h.seat.cls].find((id) => !h.items.includes(id) && deal(id, h.items).bag.length <= 6) ?? null;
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
    const next = this.wish(h);
    const rich = next !== null && h.sparks > Math.max(300, deal(next, h.items).cost);
    if (rich && !threat.length && this.sim.shopAt(h) === 0 && m.goal.g !== "trade" && h.calm > 4) {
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
      const same = (g: Goal) => g.g === goal.g && (("id" in g && "id" in goal && g.id === goal.id) || (g.g !== "home" && !("id" in g)));
      const crowd = [...this.minds].filter(([id, o]) => id !== h.id && sim.hero(id)?.side === team && same(o.goal)).length;
      const score = v - flat(h, at) * 0.0085 - crowd * (goal.g === "camp" ? (isBoss(sim.lairs[goal.id].kind) ? -0.2 : 1) : goal.g === "gift" ? 2 : 0.28) + (same(m.goal) ? 0.25 : 0);
      if (score > best.v) best = { v: score, goal };
    };
    for (const d of sim.drops) if (h.cores.length < 2 && flat(h, d) < 30) offer(2.6, { g: "drop", x: d.x, z: d.z }, d);
    sim.runes.forEach((id, i) => {
      const at = { x: RUNES[i][0], z: RUNES[i][1] };
      if (id && flat(h, at) < 55) offer(2.3, { g: "gift", ...at }, at);
    });
    if (sim.tram.at >= 0 && sim.tram.t > 12) {
      const [x, z] = TRAM_STOPS[sim.tram.at];
      const id = RARE[h.seat.cls][0];
      if (!h.items.includes(id) && h.items.length < 6 && h.sparks >= ITEMS[id].cost) offer(2.8, { g: "trade", x, z }, { x, z });
    }
    const rare = RARE[h.seat.cls][1];
    if (!h.items.includes(rare) && h.items.length < 6 && h.sparks >= ITEMS[rare].cost) {
      for (const t of sim.map.traders) if (t.team === null && flat(h, t) < 45) offer(2, { g: "trade", x: t.x, z: t.z }, t);
    }
    const own = sim.map.lamps[team];
    const homeHit = sim.works.find((w) => w.kind === "beacon" && w.side === team && w.calm < 5);
    if (homeHit) offer(4.5, { g: "lamp", id: team }, own);
    sim.map.lamps.forEach((l) => {
      const o = sim.lamps[l.id];
      if (l.home === foe) {
        if (besieged(sim.map, owners, foe)) offer(1.75 + Math.min(0.9, sim.time / 800), { g: "siege", id: l.id }, l);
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
      const boss = isBoss(c.kind);
      const near = mates.filter((o) => !o.dead && flat(o, c.camp) < 60).length;
      if (boss ? h.level < (c.kind === "eclipse" ? 13 : 9) || near < Math.min(3, mates.length) : CAMPS[c.camp.kind].core && h.level < 3) continue;
      const theirs = Math.sign(c.camp.x) === (foe === 0 ? -1 : 1) && Math.abs(c.camp.x) > 40;
      offer((boss ? 2.4 : CAMPS[c.camp.kind].core ? 1.55 : 1.35) - (theirs ? 1 : 0), { g: "camp", id: c.camp.id }, c.camp);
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
    m.wardT -= dt;
    h.vx = h.vz = 0;
    h.flags = HF.ground;
    if (h.guard && (m.guardT -= dt) <= 0) sim.raise(h, false);
    if (h.stunT > 0 || h.recall > 0) return;
    const to = this.place(h, m);
    m.target = this.pickTarget(h, m);
    const v = m.target;
    let goal: { x: number; z: number } | null = to;
    const fleeing = m.goal.g === "home";
    if (v) {
      const d = flat(v, h) - radius(v);
      const reach = ARMS[HEROES[h.seat.cls].arm].range * (1 + h.mods.reach);
      if (!fleeing) {
        if (d > reach * 0.75) goal = v;
        else {
          // Circles around the enemy between the blows.
          if ((m.strafeT -= dt) <= 0) {
            m.strafe = Math.random() < 0.5 ? -1 : 1;
            m.strafeT = 0.5 + Math.random() * 0.9;
          }
          const l = flat(v, h) || 1;
          const dx = (v.x - h.x) / l;
          const dz = (v.z - h.z) / l;
          goal = { x: h.x - dz * m.strafe * 2, z: h.z + dx * m.strafe * 2 };
        }
      }
      this.fight(h, m, v, d, reach, dt);
    } else if (h.hp < h.max * 0.45 && h.items.includes("flask") && (h.itemCd.flask ?? 0) <= 0) sim.use(h);
    // Most of the warned blows are left in time.
    const danger = sim.dangers.find((o) => o.until > sim.time && o.side !== h.side && flat(o, h) < o.r + 0.4 && (o.id + h.id * 7) % 10 < 7);
    if (danger) {
      const l = flat(danger, h) || 1;
      goal = { x: danger.x + ((h.x - danger.x) / l) * (danger.r + 2), z: danger.z + ((h.z - danger.z) / l) * (danger.r + 2) };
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
      default:
        return m.goal;
    }
  }

  private pickTarget(h: Hero, m: Mind): Ent | null {
    const { sim } = this;
    if (m.target && m.target.dead) m.target = null;
    if (m.target && m.fireT > 0) return m.target;
    const camp = m.goal.g === "camp" ? m.goal.id : -1;
    const owners = sim.lamps.map((l) => l.owner);
    let best: Ent | null = null;
    let top = -Infinity;
    for (const v of sim.foes(h.side, h, m.goal.g === "home" ? 7 : 15)) {
      if (v.t === "unit" && !isTeam(v.side) && v.camp?.camp.id !== camp && v.target !== h) continue;
      if (v.t === "work" && v.kind === "beacon" && !besieged(sim.map, owners, v.side)) continue;
      const d = flat(v, h) - radius(v);
      let s = v.t === "hero" ? 12 + (1 - v.hp / v.max) * 10 : v.t === "unit" ? 8 + (1 - v.hp / v.max) * 5 : m.goal.g === "siege" ? 9 : 4;
      s -= d * 0.7;
      if (v === m.target) s += 2.5;
      if (s <= top) continue;
      if (!sim.map.clear({ x: h.x, y: h.y + 1.6, z: h.z }, middle(v), v.t === "work" ? v.id : -1)) continue;
      top = s;
      best = v;
    }
    return best;
  }

  private fight(h: Hero, m: Mind, v: Ent, d: number, reach: number, dt: number) {
    const { sim } = this;
    const def = ARMS[HEROES[h.seat.cls].arm];
    const c = middle(v);
    h.yaw += wrapAngle(Math.atan2(v.x - h.x, v.z - h.z) - h.yaw) * Math.min(1, dt * 10);
    h.pitch = Math.atan2(c.y - h.y - 1.6, Math.max(1, flat(v, h)));
    if (Math.abs(wrapAngle(Math.atan2(v.x - h.x, v.z - h.z) - h.yaw)) > 0.5) return;
    if (!h.guard) this.spells(h, m, v, d);
    const hero = v.t === "hero";
    // A raised blade against somebody who is striking right now; only now and then it is raised just in time.
    if (hero && d < 4.5 && m.wardT <= 0 && (sim.time - v.swungAt < 0.5 || v.flags & HF.wind)) {
      m.wardT = 0.6;
      if (Math.random() < 0.3) {
        sim.raise(h, true);
        m.guardT = 0.45 + Math.random() * 0.4;
        if (Math.random() < 0.7) h.guardAt = sim.time - 1;
      }
    }
    if (h.guard || m.fireT > 0) return;
    if (d > reach) {
      if (d < 11 && d > 4 && m.dashT <= 0 && (hero || h.seat.cls === "runner") && m.goal.g !== "home") {
        m.dashT = sim.dashCd(h) * 1.4;
        const l = flat(v, h) || 1;
        sim.dash(h);
        sim.shove(h, ((v.x - h.x) / l) * 5, ((v.z - h.z) / l) * 5);
      }
      return;
    }
    const ids = sim.foes(h.side, h, reach).filter((o) => Math.abs(wrapAngle(Math.atan2(o.x - h.x, o.z - h.z) - h.yaw)) < def.arc && !(o.t === "unit" && !isTeam(o.side) && o !== v && !o.target))
      .sort((a, b) => Number(b === v) - Number(a === v)).slice(0, def.most).map((o) => o.id);
    const heavy = hero && (v.stunT > 0.4 || v.guard) && Math.random() < 0.5;
    const pace = heavy ? def.heavy.time : def.gap;
    m.fireT = (pace / sim.rate(h)) * (1.12 + Math.random() * 0.2);
    // A running hero is hard to hit even with a blade.
    const miss = hero && Math.random() < 0.12 + Math.min(0.25, Math.hypot(v.vx, v.vz) * 0.02);
    if (heavy) h.swungAt = Math.min(h.swungAt, sim.time - def.heavy.time);
    sim.swing(h, heavy, miss ? [] : ids);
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
    const thing = h.items.includes("horn") ? "horn" : h.items.includes("flask") ? "flask" : null;
    if (thing && (h.itemCd[thing] ?? 0) <= 0 && (thing === "horn" ? hero : h.hp < h.max * 0.5)) sim.use(h);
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
    const sp = 8.3 * this.sim.haste(h) * (h.guard ? GUARD.slow : 1);
    h.vx = ((next.x - h.x) / d) * sp;
    h.vz = ((next.z - h.z) / d) * sp;
    h.x += ((next.x - h.x) / d) * Math.min(sp * dt, d);
    h.z += ((next.z - h.z) / d) * Math.min(sp * dt, d);
    map.push(h, 0.55);
    h.y = map.height(h.x, h.z);
  }

}
