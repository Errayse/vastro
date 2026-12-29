import * as THREE from "three";
import type { AudioSys } from "../game/audio/audio";
import { SnapClock } from "../game/core/clock";
import { clamp, clamp01, damp, lerp, wrapAngle, type V3 } from "../game/core/util";
import type { ClassId } from "../game/data/classes";
import { ENEMIES } from "../game/data/enemies";
import type { Settings } from "../game/data/meta";
import { baseStats } from "../game/data/perks";
import { ELEMENT_COLOR, WEAPONS } from "../game/data/weapons";
import { Body } from "../game/player/body";
import type { Input } from "../game/player/input";
import { weakPoint, type Enemies } from "../game/render/actors";
import { QUALITY } from "../game/render/env";
import { SHAPE as DOT, type Fx as Sparks } from "../game/render/fx";
import type { Marker, Overlay } from "../game/render/overlay";
import type { View } from "../game/render/view";
import type { ViewModel } from "../game/render/viewmodel";
import type { EnemySnap } from "../game/sim/protocol";
import {
  ARMS, BUILDABLE, BUILDINGS, CAMPS, CORE_INFO, CORES, DASH_CD, HERO_H, HERO_R, HEROES, LAMP_R, RANK_KEYS, SIGHT, SKILL_DEFS, SPELL_DEFS, STATS, TEAMS,
  type AbilityDef, type AbilityKey, type ArmDef, type ArmId, type Core, type SkillKind, type SpellKind, type Team,
} from "./data";
import { enemyOf, SHAPE, type ArenaMap } from "./map";
import { HF, type ArenaHud, type ArenaSnap, type Fx, type HeroSnap, type HostMsg, type LampSnap, type Note, type Seat, type UnitSnap, type WorkSnap } from "./protocol";
import { besieged, placeProblem, upProblem } from "./rules";
import type { ArenaSession } from "./session";
import type { ArenaStore, Buildable, MatchUi } from "./store";
import { Heroes } from "./view/heroes";
import { ArenaLand } from "./view/land";
import { Sheet, type Bar } from "./view/sheet";

/** What the match borrows from the game: one renderer, one mouse, one pair of ears. */
export interface Stage {
  view: View;
  audio: AudioSys;
  input: Input;
  fx: Sparks;
  vm: ViewModel;
  overlay: Overlay;
  canvas: HTMLCanvasElement;
  enemies: Enemies;
  settings(): Settings;
}

/** A target as it stands on this screen. */
interface Mark {
  id: number;
  x: number;
  z: number;
  r: number;
  y0: number;
  y1: number;
  head: V3 & { r: number };
}
interface Bolt {
  p: V3;
  d: V3;
  left: number;
  arm: 0 | 1;
  def: ArmDef;
  color: number;
  draw: number;
  hit: Set<number>;
  /** Shot by this player: it may hit something. */
  own: boolean;
}
interface Orb {
  a: V3;
  b: V3;
  t: number;
  dur: number;
  color: number;
  arc: number;
  boom: number;
}

/** Beyond this a friend is shown with a mark instead of a health bar. */
const NAMED = 34;
const ENEMY = "#ff5470";
const FRIEND = "#6fe6b4";
const WILD = "#e8d9a8";
const ORB = [0, 0xff8a3c, 0x8fe8ff, 0xc69bff, 0xb7ffe0] as const;
const SPELL_COLOR: Record<SpellKind | SkillKind, number> = {
  fire: 0xff8a3c, frost: 0x8fe8ff, chain: 0xc69bff, swarm: 0xffe9a0, well: 0xff5fd2, dome: 0xffd98a, gunner: 0xffb45c, runner: 0x8ff0ff, stoker: 0xffc860, stargazer: 0xffe9a0,
};
const HOLDERS = { beacon: "Главный маяк", tower: "Башня", barracks: "Барак", forge: "Горн" } as const;
const add = (a: V3, d: V3, k: number): V3 => ({ x: a.x + d.x * k, y: a.y + d.y * k, z: a.z + d.z * k });
const gap = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

/** One match on this screen: the hero in first person, everything around him, and the talk with the host. */
export class ArenaMatch {
  readonly body = new Body();
  readonly team: Team;
  /** Times the host has moved this player back. */
  fixes = 0;
  private readonly cls: ClassId;
  private land: ArenaLand;
  private readonly heroes: Heroes;
  private readonly sheet: Sheet;
  private readonly clock = new SnapClock();
  private readonly stats = baseStats();
  private snaps: ArenaSnap[] = [];
  private last: ArenaSnap | null = null;
  private hud: ArenaHud | null = null;
  private epoch = 0;
  private people: HeroSnap[] = [];
  private crowd: UnitSnap[] = [];
  private bolts: Bolt[] = [];
  private orbs: Orb[] = [];
  private zones: { x: number; z: number; r: number; t: number; pull: boolean }[] = [];
  private timers: { t: number; f: () => void }[] = [];
  private pings: { x: number; z: number; t: number; name: string }[] = [];
  private arm: 0 | 1 = 0;
  private readonly ammo: [number, number];
  private fireT = 0;
  private reloadT = 0;
  private charge = 0;
  private bloom = 0;
  private burning = 0;
  private readonly cd: Record<AbilityKey, number> = { q: 0, e: 0, v: 0 };
  private build: Buildable | null = null;
  private site: { at: number; why: string | null } = { at: 0, why: null };
  private coreAt = 0;
  private stateT = 0;
  private uiT = 0;
  private seenT = 0;
  private seen = new Set<number>();
  private dead = false;
  private trauma = 0;
  private punch = { x: 0, y: 0, vx: 0, vy: 0 };
  private dip = 0;
  private tilt = 0;
  private fov = 95;
  private hurtFx = 0;
  private rush = 0;
  private barrage = 0;
  private lines = 0;
  private feedT = 0;
  private bannerT = 0;
  private noteT = 0;
  private hour = false;
  private prompts: MatchUi["prompt"] = [];
  private over = false;
  private readonly tmp = new THREE.Vector3();

  constructor(private readonly s: Stage, private readonly map: ArenaMap, private readonly net: ArenaSession, private seats: Seat[], private readonly store: ArenaStore) {
    const me = seats.find((q) => q.slot === net.slot) ?? seats[0];
    this.team = me.team;
    this.cls = me.cls;
    const arms = HEROES[me.cls].arms;
    this.ammo = [ARMS[arms[0]].mag, ARMS[arms[1]].mag];
    const q = s.settings().quality;
    this.land = new ArenaLand(map, s.view.scene, QUALITY[q]);
    this.heroes = new Heroes(s.view.scene, q !== "low");
    this.sheet = new Sheet(s.canvas, map);
    s.fx.clear();
    s.fx.world = map;
    s.enemies.clear();
    s.overlay.clear();
    s.audio.blocked = (p) => !map.clear(s.view.camera.position, p);
    s.vm.setWeapon(arms[0]);
    s.audio.setMusic("run", 1);
    const home = map.lamps[this.team];
    this.body.gravity = 1;
    this.body.place({ x: home.x * 0.93, y: map.height(home.x * 0.93, home.z), z: home.z }, this.team === 0 ? Math.PI / 2 : -Math.PI / 2);
    store.set({ feed: [], banner: null, note: null, map: false, end: null });
    this.banner(`За ${TEAMS[this.team].name}!`, "Захватывай маяки, строй и погаси главный маяк врага", "stage");
  }

  setQuality() {
    const q = this.s.settings().quality;
    this.land.dispose();
    this.land = new ArenaLand(this.map, this.s.view.scene, QUALITY[q]);
  }

  setSeats(seats: readonly Seat[]) {
    this.seats = seats.filter((q) => q.who !== "open");
  }
  private seat(slot: number) {
    return this.seats.find((q) => q.slot === slot);
  }
  private readonly clsOf = (slot: number): ClassId => this.seat(slot)?.cls ?? "gunner";
  private sideOf(slot: number): Team {
    return this.seat(slot)?.team ?? 0;
  }
  private get armId(): ArmId {
    return HEROES[this.cls].arms[this.arm];
  }
  private get me() {
    return this.last?.heroes.find((h) => h.slot === this.net.slot);
  }
  private get lamps(): readonly LampSnap[] {
    return this.last?.lamps ?? [];
  }
  private get works(): readonly WorkSnap[] {
    return this.last?.works ?? [];
  }
  private ability(a: AbilityKey): AbilityDef {
    return a === "v" ? SKILL_DEFS[this.cls] : SPELL_DEFS[HEROES[this.cls][a]];
  }

  // --- from the host --------------------------------------------------------

  onSnap(s: ArenaSnap) {
    this.clock.arrived(s.time, performance.now() / 1000);
    this.snaps.push(s);
    if (this.snaps.length > 24) this.snaps.shift();
    const old = this.last;
    this.last = s;
    for (const w of s.works) if (!old?.works.some((o) => o.id === w.id)) this.map.put(w.id, w.kind, w.at);
    for (const w of old?.works ?? []) if (!s.works.some((o) => o.id === w.id)) this.map.drop(w.id);
    const dead = ((this.me?.flags ?? 0) & HF.dead) > 0;
    if (dead && !this.dead) this.fall();
    this.dead = dead;
  }

  onMsg(m: HostMsg) {
    switch (m.k) {
      case "place": {
        this.epoch = m.epoch;
        const { yaw, pitch } = this.body;
        this.body.place({ x: m.x, y: this.map.ground(m.x, m.z, this.map.height(m.x, m.z) + 1, 1), z: m.z }, m.why === "fix" ? yaw : m.yaw);
        if (m.why === "fix") {
          this.body.pitch = pitch;
          this.fixes++;
        } else {
          this.dead = false;
          const arms = HEROES[this.cls].arms;
          this.ammo[0] = ARMS[arms[0]].mag;
          this.ammo[1] = ARMS[arms[1]].mag;
          this.reloadT = 0;
          this.s.audio.play(m.why === "recall" ? "tram_arrive" : "revived", { vol: 0.6 });
          this.s.fx.shell({ ...this.body.p, y: this.body.p.y + 1 }, 0.5, 5, 0.6, TEAMS[this.team].color);
        }
        break;
      }
      case "hud":
        if (this.hud && m.level > this.hud.level) {
          this.s.audio.play("level_up");
          this.note(m.level === 4 ? `Уровень ${m.level}: открыто особое умение, жми 3` : `Уровень ${m.level}: усиль умение клавишами 1–4`);
        }
        this.hud = m;
        for (const a of ["q", "e", "v"] as const) if (Math.abs(this.cd[a] - m.cd[a]) > 0.7) this.cd[a] = m.cd[a];
        break;
      case "fx":
        for (const f of m.list) this.show(f);
        break;
      case "hit":
        for (const [id, dmg, head] of m.list) this.wound(id, dmg, head > 0);
        break;
      case "hurt": {
        const { overlay, audio } = this.s;
        overlay.hurtFrom(Math.atan2(m.x - this.body.p.x, m.z - this.body.p.z));
        const share = m.dmg / Math.max(1, this.me?.max ?? 600);
        this.hurtFx = Math.min(1, this.hurtFx + 0.12 + share * 2.2);
        this.shake(clamp(share * 3, 0.08, 0.6));
        audio.play("hurt", { vary: 0.1, vol: clamp(0.35 + share * 4, 0.35, 1), gap: 0.22 });
        break;
      }
      case "no":
        this.note(m.why);
        this.s.audio.play("denied");
        break;
      case "note":
        this.news(m.note);
        break;
      default:
    }
  }

  /** The match has been decided. */
  finish(won: boolean) {
    this.over = true;
    this.build = null;
    this.s.audio.setMusic(won ? "victory" : "defeat");
    this.s.audio.play("explosion_big");
    this.shake(0.8);
  }

  private spot(id: number): V3 | null {
    const h = this.people.find((q) => q.slot === id);
    if (h) return { x: h.x, y: h.y + 1.2, z: h.z };
    const u = this.crowd.find((q) => q.id === id);
    if (u) return { x: u.x, y: u.y + (ENEMIES[u.type].flying ? 0 : ENEMIES[u.type].h * 0.6), z: u.z };
    const w = this.works.find((q) => q.id === id);
    if (!w) return null;
    const m = this.map.middle(w.kind, w.at);
    return { x: m.x, y: this.map.height(m.x, m.z) + SHAPE[w.kind].h * 0.55, z: m.z };
  }

  private wound(id: number, dmg: number, head: boolean) {
    const p = this.spot(id);
    if (p) this.s.overlay.number(p, dmg, head, head ? "#ffd35c" : "#fff6e2", id);
    this.flash(id);
  }
  private flash(id: number) {
    if (id < 16) this.heroes.hurt(id);
    const v = this.s.enemies.views.get(id);
    if (v) v.flash = 0.7;
  }

  private show(f: Fx) {
    const { fx, audio } = this.s;
    switch (f.f) {
      case "shot": {
        if (f.s === this.net.slot) break;
        const h = this.people.find((q) => q.slot === f.s);
        if (!h || !f.e.length) break;
        this.heroes.fired(f.s);
        const cls = this.clsOf(f.s);
        const id = HEROES[cls].arms[f.arm === 1 ? 1 : 0];
        const def = ARMS[id];
        const from = this.heroes.muzzle(h, cls);
        const far = gap(from, this.body.p);
        if (id === "flame") audio.play("shot_flame", { at: from, vol: 0.5, gap: 0.12 });
        else audio.shot(id, { at: from, vol: 0.75, weight: Math.min(1, WEAPONS[id].kick * 0.6) });
        if (far > 75) break;
        fx.burst(from, { n: 1, color: 0xffffff, color2: WEAPONS[id].color, speed: 0, size: 0.8, life: 0.07, drag: 0, shape: DOT.glint });
        for (const e of f.e) {
          const to = { x: e[0], y: e[1], z: e[2] };
          if (def.kind === "ray") fx.beam(from, to, WEAPONS[id].color, id === "rail" ? 0.16 : 0.045, id === "rail" ? 0.25 : 0.09);
          else {
            const l = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) || 1;
            const d = { x: (to.x - from.x) / l, y: (to.y - from.y) / l, z: (to.z - from.z) / l };
            if (def.kind === "cone") fx.flame(from, d, def.range * 0.9, { x: h.vx, y: 0, z: h.vz });
            else this.bolts.push({ p: from, d, left: l, arm: 0, def, color: WEAPONS[id].color, draw: 1, hit: new Set(), own: false });
          }
        }
        break;
      }
      case "orb": {
        const w = this.works.find((q) => q.id === f.a);
        const a = w ? this.land.top(w) : this.spot(f.a);
        if (!a) break;
        const color = ORB[f.c] || (w ? TEAMS[w.team].color : TEAMS[(this.crowd.find((u) => u.id === f.a)?.side ?? 0) as Team]?.color ?? 0xffffff);
        this.orbs.push({ a, b: { x: f.p[0], y: f.p[1], z: f.p[2] }, t: 0, dur: Math.max(0.05, f.t), color, arc: w ? 0 : 0.6, boom: 0 });
        audio.play(w ? "shot_disc" : "enemy_shoot", { at: a, vol: w ? 0.5 : 0.4, reach: 45, gap: 0.05 });
        break;
      }
      case "cast":
        this.spell(f);
        break;
      case "boom": {
        const p = { x: f.p[0], y: f.p[1], z: f.p[2] };
        fx.explosion(p, f.r, f.c, 0xfff2c8, "fire");
        audio.play(f.r > 5.5 ? "explosion_big" : "explosion", { at: p, vol: 0.8 });
        this.shakeAt(p, 0.5);
        break;
      }
      case "die": {
        const p = { x: f.p[0], y: f.p[1], z: f.p[2] };
        fx.death(p, f.c, clamp(f.s, 0.7, 4));
        audio.play(f.s > 2 ? "enemy_death_big" : "enemy_death_small", { at: p, vol: 0.6 });
        if (f.id > 15) this.s.enemies.remove(f.id);
        break;
      }
      case "arc":
        for (let i = 1; i < f.ids.length; i++) {
          const a = this.spot(f.ids[i - 1]);
          const b = this.spot(f.ids[i]);
          if (a && b) fx.lightning(a, b, 0xc69bff);
          if (a && i === 1) audio.play("zap", { at: a, vol: 0.5 });
        }
        break;
      case "heal": {
        const p = this.spot(f.id);
        if (p) fx.burst(p, { n: 5, color: 0x9dffcf, speed: 1.2, up: 2, size: 0.16, life: 0.9, gravity: -1 });
        break;
      }
    }
  }

  private spell(f: Extract<Fx, { f: "cast" }>) {
    const { fx, audio } = this.s;
    const h = this.people.find((q) => q.slot === f.s);
    const cls = this.clsOf(f.s);
    const kind: SpellKind | SkillKind = f.a === "v" ? cls : HEROES[cls][f.a];
    const color = SPELL_COLOR[kind];
    const p = { x: f.p[0], y: f.p[1], z: f.p[2] };
    const mine = f.s === this.net.slot;
    const at = mine ? undefined : p;
    const from = mine ? this.muzzle() : h ? this.heroes.muzzle(h, cls) : { ...p, y: p.y + 1.4 };
    const enemy = this.sideOf(f.s) !== this.team;
    const targets = (f.to ?? []).map((id) => this.spot(id)).filter((q): q is V3 => q !== null);
    switch (kind) {
      case "fire":
        if (!mine) audio.play("spell_fire", { at: from });
        this.orbs.push({ a: from, b: p, t: 0, dur: Math.max(0.05, f.d), color, arc: 1.2, boom: f.r });
        if (enemy) fx.telegraph({ ...p, y: this.map.height(p.x, p.z) }, f.r, f.d, 0xff5a40);
        break;
      case "frost":
        if (!mine) audio.play("spell_frost", { at });
        fx.element({ ...p, y: p.y + 0.8 }, "frost", f.r);
        fx.ring(p, f.r * 3.4, f.r, color);
        break;
      case "chain": {
        if (!mine) audio.play("spell_chain", { at: from });
        let a = from;
        for (const b of targets) {
          fx.lightning(a, b, color, 0.16, 0.26);
          a = b;
        }
        break;
      }
      case "swarm":
        if (!mine) audio.play("spell_swarm", { at: from });
        targets.forEach((b, i) => this.orbs.push({ a: from, b, t: -i * 0.02, dur: Math.max(0.1, f.d - i * 0.02), color, arc: 2 + (i % 3), boom: 0 }));
        break;
      case "well":
      case "dome": {
        if (!mine) audio.play(kind === "well" ? "spell_well" : "spell_dome", { at: p });
        const y = this.map.height(p.x, p.z);
        fx.pool({ ...p, y }, f.r, f.d, color);
        fx.shell({ ...p, y: y + 0.4 }, f.r * 0.2, f.r, f.d, color, true);
        this.zones.push({ x: p.x, z: p.z, r: f.r, t: f.d, pull: kind === "well" && enemy });
        break;
      }
      case "gunner":
        if (mine) this.barrage = f.d;
        audio.play("skill_gunner", { at });
        fx.shell({ ...p, y: p.y + 1 }, 0.4, 3, 0.5, color);
        break;
      case "runner":
        audio.play("skill_runner", { at });
        if (h) {
          const a = { x: h.x, y: h.y + 1, z: h.z };
          fx.lightning(a, { x: a.x + Math.sin(h.yaw) * f.r, y: a.y, z: a.z + Math.cos(h.yaw) * f.r }, color, 0.3, 0.4);
        }
        break;
      case "stoker":
        audio.play("skill_tank", { at });
        break;
      case "stargazer":
        audio.play("skill_star", { at });
        targets.forEach((b, i) => this.later(Math.max(0, f.d - 0.1) + i * 0.04, () => {
          fx.star(b, color);
          audio.play("star_hit", { at: b, vol: 0.7 });
        }));
        for (const b of targets) fx.telegraph({ ...b, y: this.map.height(b.x, b.z) }, 2, f.d, color);
        break;
    }
  }

  private later(t: number, f: () => void) {
    this.timers.push({ t, f });
  }

  private news(n: Note) {
    const { audio } = this.s;
    const who = (t: Team) => (t === this.team ? "Мы" : "Враги");
    switch (n.n) {
      case "lamp": {
        if (n.team === this.team) {
          this.banner("Маяк наш", "Здесь можно строить: B", "good");
          audio.play("beacon_done");
        } else if (n.team !== null) {
          this.feed("Враги захватили маяк", n.team);
          audio.play("wave_warning", { vol: 0.7 });
        } else this.feed("Маяк погас", null);
        break;
      }
      case "kill": {
        const victim = this.seat(n.slot);
        const by = this.seat(n.by);
        if (!victim) break;
        const won = victim.team !== this.team;
        this.feed(by ? `${victim.name}: гасит ${by.name}` : `${victim.name} гаснет`, enemyOf(victim.team));
        if (n.by === this.net.slot) {
          audio.play("kill");
          this.s.overlay.kill();
          this.note(`Ты погасил врага: ${victim.name}`);
        } else audio.play(won ? "event_tick" : "downed", { vol: 0.45 });
        break;
      }
      case "wreck": {
        this.feed(`${who(n.by)}: разрушено здание «${HOLDERS[n.kind].toLowerCase()}»`, n.by);
        const p = { x: n.x, y: this.map.height(n.x, n.z) + 2, z: n.z };
        this.s.fx.explosion(p, 6, 0xffa050, 0xfff2c8, "fire");
        this.s.fx.shards.spray(p, 20, 0x8a90a8, 12, 0.3);
        audio.play("explosion_big", { at: p, reach: 110 });
        this.shakeAt(p, 0.7);
        break;
      }
      case "camp":
        if (n.team === this.team) {
          this.feed(`${CAMPS[n.kind].name}: +${n.brass} латуни`, n.team);
          audio.play("pickup_spark");
        }
        break;
      case "bell":
        if (n.team === null) {
          this.banner("Проснулся Звонарь", "Победи его, и он пойдёт за твою команду", "boss");
          audio.play("ringer_bell");
        } else {
          this.banner(n.team === this.team ? "Звонарь идёт с нами" : "Звонарь идёт на нас", n.team === this.team ? "Наступай вместе с ним" : "Встречайте его у башен", n.team === this.team ? "good" : "boss");
          audio.play("boss_roar");
        }
        break;
      case "beacon":
        if (n.team === this.team) {
          this.banner("Главный маяк под ударом", "Возвращайся на базу: T", "boss");
          audio.play("wave_warning");
        }
        break;
      case "built":
        if (n.team === this.team) {
          this.feed(`${this.seat(n.slot)?.name ?? "Мы"}: ${HOLDERS[n.kind].toLowerCase()}`, n.team);
          audio.play("forge_hit", { vol: n.slot === this.net.slot ? 0.9 : 0.35 });
        }
        break;
      case "hour":
        this.hour = true;
        this.banner("Последний час", "Главные маяки догорают. У кого меньше земли, у того быстрее", "boss");
        audio.play("event_start");
        break;
      case "ping":
        this.pings.push({ x: n.x, z: n.z, t: 0, name: this.seat(n.slot)?.name ?? "" });
        audio.play("map_open", { vol: 0.7 });
        break;
    }
  }

  private feed(text: string, team: Team | null) {
    this.feedT = 7;
    this.store.set({ feed: [...this.store.state.feed.slice(-4), { id: ++this.lines, text, team }] });
  }
  private banner(title: string, sub: string, tone: "stage" | "boss" | "good") {
    this.bannerT = 3.4;
    this.store.set({ banner: { id: ++this.lines, title, sub, tone } });
  }
  note(text: string) {
    this.noteT = 2.6;
    this.store.set({ note: { id: ++this.lines, text } });
  }

  private fall() {
    this.build = null;
    this.charge = 0;
    this.barrage = 0;
    this.s.audio.play("downed");
    this.shake(0.8);
  }

  private shake(v: number) {
    this.trauma = Math.min(1, this.trauma + v * this.s.settings().shake);
  }
  private shakeAt(p: V3, v: number) {
    const d = gap(p, this.body.p);
    if (d < 34) this.shake(v * (1 - d / 34));
  }

  // --- the frame ------------------------------------------------------------

  /** `dt` is zero while the match is paused. */
  update(dt: number, real: number) {
    const { input, view, fx, audio, vm, overlay, enemies } = this.s;
    const ui = this.store.state;
    const set = this.s.settings();
    const free = input.locked && ui.modal === "none";
    const stunned = ((this.me?.flags ?? 0) & HF.stun) > 0;
    const control = free && !this.dead && !stunned && !this.over;
    this.keys(free);
    if (free) this.body.turn(input.dx, input.dy, set.sensitivity, set.invertY);
    this.interpolate(dt);
    if (dt > 0) {
      for (let i = this.timers.length - 1; i >= 0; i--) if ((this.timers[i].t -= dt) <= 0) this.timers.splice(i, 1)[0].f();
      for (const a of ["q", "e", "v"] as const) this.cd[a] = Math.max(0, this.cd[a] - dt);
      this.barrage = Math.max(0, this.barrage - dt);
      if (!this.dead) {
        this.stats.speed = this.hud?.haste ?? HEROES[this.cls].speed;
        this.stats.jumps = HEROES[this.cls].jumps;
        this.stats.dashes = 1;
        this.stats.dashCd = DASH_CD / 2.1;
        this.drag(dt);
        this.body.update(dt, control ? input : null, this.stats, this.map);
        this.steps();
        this.arms(dt, control && !this.build);
        if (control) this.actions();
      }
      this.flight(dt);
      this.stateT += dt;
      if (this.stateT >= 0.05) {
        this.stateT = 0;
        this.tell();
      }
    }
    this.site.why = null;
    if (this.build && !this.dead) this.aimSite();
    this.land.setGhost(this.build && !this.dead ? this.build : null, this.site.at, !this.site.why);

    enemies.apply(this.crowd as unknown as EnemySnap[]);
    enemies.update(dt);
    this.heroes.update(dt, this.people, this.clsOf, this.net.slot);
    fx.update(dt);
    this.camera(real);
    const cam = view.camera;
    const drops = (this.hud?.drops ?? []).map(([, core, x, z]) => ({ core: CORES[core] ?? "fire", x, z }));
    this.land.update(cam.position, this.body.p, real, this.works, this.lamps, drops, this.stands());
    audio.listener(cam.position, this.body.yaw);
    this.sound(real);
    const def = ARMS[this.armId];
    vm.update(dt || real * 0.0001, {
      speed: this.body.speed, grounded: this.body.grounded, sliding: this.body.sliding, dx: free ? input.dx : 0, dy: free ? input.dy : 0,
      reload: this.reloadT > 0 ? 1 - this.reloadT / def.reload : 0, vy: this.body.v.y, charge: this.charge, visible: !this.dead && !this.over && !this.build,
    });
    this.post(real);
    this.look(real);
    overlay.draw(dt, cam, {
      crosshair: !this.dead && ui.modal === "none" && !ui.map && !this.over, markers: ui.map || ui.modal !== "none" ? [] : this.markers(), chart: null, yaw: this.body.yaw, charge: this.charge,
      spread: (def.kind === "cone" ? def.spread * 0.25 : def.spread) + this.bloom, hookReady: false, hookAim: false,
    });
    if (ui.modal === "none" || ui.modal === "pause") {
      if (!ui.map && ui.modal === "none") this.sheet.bars(cam, this.bars());
      this.sheet.draw(real, {
        me: { x: this.body.p.x, z: this.body.p.z, yaw: this.body.yaw }, team: this.team, lamps: this.lamps, works: this.works, camps: this.hud?.camps ?? [], drops, open: ui.map, pings: this.pings,
        heroes: this.people.filter((h) => h.slot !== this.net.slot && !(h.flags & HF.dead) && (this.sideOf(h.slot) === this.team || this.seen.has(h.slot))).map((h) => ({ x: h.x, z: h.z, r: 3.4, color: this.sideOf(h.slot) === this.team ? "#8dffc4" : ENEMY })),
        units: this.crowd.filter((u) => u.side === this.team || this.seen.has(u.id)),
      });
    }
    for (const p of this.pings) p.t += real;
    this.pings = this.pings.filter((p) => p.t < 5);
    this.papers(real);
  }

  private interpolate(dt: number) {
    if (!this.last) return;
    this.clock.step(performance.now() / 1000, dt);
    const t = this.clock.time;
    let i = this.snaps.length - 1;
    while (i > 0 && this.snaps[i - 1].time > t) i--;
    const b = this.snaps[i];
    const a = this.snaps[i - 1] ?? b;
    const k = b.time > a.time ? clamp01((t - a.time) / (b.time - a.time)) : 1;
    this.people = b.heroes.map((h) => {
      const o = a.heroes.find((q) => q.slot === h.slot);
      if (!o || gap(o, h) > 9) return h;
      return { ...h, x: lerp(o.x, h.x, k), y: lerp(o.y, h.y, k), z: lerp(o.z, h.z, k), yaw: o.yaw + wrapAngle(h.yaw - o.yaw) * k, pitch: lerp(o.pitch, h.pitch, k) };
    });
    const was = new Map(a.units.map((u) => [u.id, u]));
    this.crowd = b.units.map((u) => {
      const o = was.get(u.id);
      if (!o || o.type !== u.type) return u;
      return { ...u, x: lerp(o.x, u.x, k), y: lerp(o.y, u.y, k), z: lerp(o.z, u.z, k), yaw: o.yaw + wrapAngle(u.yaw - o.yaw) * k };
    });
  }

  private tell() {
    const { p, v, yaw, pitch, grounded, sliding } = this.body;
    if (this.dead || this.over) return;
    const turn = Math.PI * 2;
    this.net.sendState({ x: p.x, y: p.y, z: p.z, vx: v.x, vz: v.z, yaw: ((yaw % turn) + turn) % turn, pitch, flags: (grounded ? HF.ground : 0) | (sliding ? HF.slide : 0) | (this.arm ? HF.arm2 : 0), epoch: this.epoch });
  }

  /** An enemy well pulls the hero who stands in it. */
  private drag(dt: number) {
    for (const z of this.zones) {
      z.t -= dt;
      const d = gap(z, this.body.p);
      if (!z.pull || d > z.r || d < 0.6 || this.body.dashT > 0 || this.body.lungeT > 0) continue;
      this.body.v.x += ((z.x - this.body.p.x) / d) * 34 * dt;
      this.body.v.z += ((z.z - this.body.p.z) / d) * 34 * dt;
    }
    this.zones = this.zones.filter((z) => z.t > 0);
  }

  private steps() {
    const { audio, fx } = this.s;
    const b = this.body;
    for (const e of b.events.splice(0)) {
      if (e.e === "jump") {
        audio.play(e.air ? "jump_double" : "jump", { vol: 0.6 });
        if (e.air) fx.burst(b.p, { n: 10, color: 0xfff0c0, color2: 0x8ff0e0, speed: 4, size: 0.3, life: 0.4, drag: 4 });
      } else if (e.e === "land") {
        this.dip = Math.min(0.32, e.speed * 0.012);
        audio.play("land", { vol: clamp(e.speed / 22, 0.15, 0.9) });
        if (e.pound?.skill) {
          fx.slam(b.p, SKILL_DEFS.stoker.radius, 0xffc860);
          audio.play("slam");
          this.shake(0.7);
        }
      } else if (e.e === "dash") {
        audio.play("dash");
        this.punch.vy -= 0.4;
        this.net.send({ k: "dash" });
      } else if (e.e === "step") audio.play(`footstep_${1 + Math.floor(Math.random() * 3)}`, { vol: 0.4, vary: 0.12 });
      else if (e.e === "fall") {
        this.hurtFx = 0.8;
        this.note("Бездна вернула тебя на берег");
      }
    }
  }

  // --- aiming and shooting --------------------------------------------------

  private marks(): Mark[] {
    const out: Mark[] = [];
    for (const h of this.people) {
      if (this.sideOf(h.slot) === this.team || h.flags & HF.dead) continue;
      out.push({ id: h.slot, x: h.x, z: h.z, r: HERO_R + 0.1, y0: h.y, y1: h.y + HERO_H, head: { x: h.x, y: h.y + 1.62, z: h.z, r: 0.27 } });
    }
    for (const u of this.crowd) {
      if (u.side === this.team) continue;
      const d = ENEMIES[u.type];
      const v = this.s.enemies.views.get(u.id);
      const y0 = d.flying ? u.y - d.h / 2 : u.y;
      out.push({ id: u.id, x: u.x, z: u.z, r: d.r * (u.elite ? 1.3 : 1) + 0.08, y0, y1: y0 + d.h * (u.elite ? 1.3 : 1), head: v ? weakPoint(v) : { x: 0, y: -99, z: 0, r: 0 } });
    }
    return out;
  }

  /** The nearest thing on a ray: an enemy, a building or the land. */
  private trace(o: V3, d: V3, max: number, marks: readonly Mark[], skip?: ReadonlySet<number>): { t: number; id: number; head: boolean; n: V3 } {
    const wall = this.map.raycast(o, d, max);
    let best = { t: wall?.t ?? max, id: -1, head: false, n: wall?.n ?? { x: -d.x, y: -d.y, z: -d.z } };
    if (wall && wall.id && this.works.find((w) => w.id === wall.id)?.team === enemyOf(this.team)) best.id = wall.id;
    const flat = d.x * d.x + d.z * d.z;
    for (const m of marks) {
      if (skip?.has(m.id)) continue;
      const ox = o.x - m.x;
      const oz = o.z - m.z;
      const b = ox * d.x + oz * d.z;
      const disc = b * b - flat * (ox * ox + oz * oz - m.r * m.r);
      if (disc < 0 || flat < 1e-6) continue;
      const root = Math.sqrt(disc);
      const from = Math.max(0, (-b - root) / flat);
      const till = (-b + root) / flat;
      if (till < 0 || from > best.t) continue;
      const ya = o.y + d.y * from;
      const yb = o.y + d.y * till;
      if (Math.max(ya, yb) < m.y0 || Math.min(ya, yb) > m.y1) continue;
      const hx = m.head.x - o.x;
      const hy = m.head.y - o.y;
      const hz = m.head.z - o.z;
      const along = hx * d.x + hy * d.y + hz * d.z;
      const head = hx * hx + hy * hy + hz * hz - along * along < m.head.r ** 2;
      best = { t: from, id: m.id, head, n: { x: -d.x, y: 0, z: -d.z } };
    }
    return best;
  }

  private muzzle(): V3 {
    const { view, vm } = this.s;
    const k = Math.tan((view.camera.fov * Math.PI) / 360) / Math.tan((view.gunCamera.fov * Math.PI) / 360);
    vm.muzzleLocal(this.tmp);
    this.tmp.x *= k;
    this.tmp.y *= k;
    this.tmp.applyMatrix4(view.camera.matrixWorld);
    return { x: this.tmp.x, y: this.tmp.y, z: this.tmp.z };
  }

  private arms(dt: number, control: boolean) {
    const { input, audio } = this.s;
    const id = this.armId;
    const def = ARMS[id];
    this.fireT -= dt;
    this.burning -= dt;
    this.bloom = damp(this.bloom, 0, 7, dt);
    audio.loop("flame_loop", this.burning > 0 ? 0.7 : 0);
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        this.ammo[this.arm] = def.mag;
        audio.play("reload_end");
      }
      return;
    }
    if (!control) {
      this.charge = 0;
      return;
    }
    if ((input.hit("reload") && this.ammo[this.arm] < def.mag) || this.ammo[this.arm] <= 0) {
      this.reloadT = def.reload;
      this.charge = 0;
      audio.play("reload_start");
      return;
    }
    if (def.charge > 0) {
      if (input.down("fire") && this.fireT <= 0) {
        if (this.charge === 0) audio.play(id === "bow" ? "bow_draw" : "rail_charge", { vol: 0.7 });
        this.charge = Math.min(1, this.charge + dt / def.charge);
        if (id === "rail" && this.charge >= 1) this.shoot(id, def, 1);
      } else if (this.charge > 0) {
        if (id === "bow" && this.charge > 0.15) this.shoot(id, def, this.charge);
        this.charge = 0;
      }
      return;
    }
    if (this.fireT <= 0 && (def.auto ? input.down("fire") : input.hit("fire"))) this.shoot(id, def, 1);
  }

  private shoot(id: ArmId, def: ArmDef, draw: number) {
    const { audio, fx, vm } = this.s;
    this.fireT = def.gap / (this.hud?.rate ?? 1);
    this.charge = 0;
    this.ammo[this.arm]--;
    const eye = this.body.eyePos();
    const look = this.body.look();
    const from = this.muzzle();
    const w = WEAPONS[id];
    const marks = this.marks();
    const ends: [number, number, number][] = [];
    const hits = new Map<number, { n: number; head: boolean }>();
    const claim = (h: { id: number; head: boolean }) => {
      const old = hits.get(h.id);
      hits.set(h.id, { n: (old?.n ?? 0) + 1, head: h.head || (old?.head ?? false) });
    };
    if (def.kind === "cone") {
      for (const m of marks) {
        const c = { x: m.x, y: (m.y0 + m.y1) / 2, z: m.z };
        const v = { x: c.x - eye.x, y: c.y - eye.y, z: c.z - eye.z };
        const l = Math.hypot(v.x, v.y, v.z) || 1;
        if (l - m.r > def.range || (v.x * look.x + v.y * look.y + v.z * look.z) / l < Math.cos(def.spread + m.r / Math.max(l, 1))) continue;
        if (this.map.clear(eye, c)) claim({ id: m.id, head: false });
      }
      const wall = this.trace(eye, look, def.range, []);
      if (wall.id >= 0) claim(wall);
      const e = add(eye, look, wall.t);
      ends.push([e.x, e.y, e.z]);
      fx.flame(from, look, def.range * 0.9, this.body.v);
    } else {
      for (let i = 0; i < def.pellets; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * (def.spread + this.bloom);
        const d = this.spread(look, Math.cos(a) * r, Math.sin(a) * r);
        if (def.kind === "bolt") {
          const aim = add(eye, d, this.trace(eye, d, def.range, marks).t);
          const l = Math.hypot(aim.x - from.x, aim.y - from.y, aim.z - from.z);
          const at = l > 1.5 ? { x: (aim.x - from.x) / l, y: (aim.y - from.y) / l, z: (aim.z - from.z) / l } : d;
          ends.push([aim.x, aim.y, aim.z]);
          this.bolts.push({ p: from, d: at, left: def.range, arm: this.arm, def, color: w.color, draw, hit: new Set(), own: true });
          continue;
        }
        const skip = new Set<number>();
        let end = add(eye, d, def.range);
        for (let k = 0; k <= def.pierce; k++) {
          const h = this.trace(eye, d, def.range, marks, skip);
          end = add(eye, d, h.t);
          if (h.id < 0) {
            if (h.t < def.range) fx.impact(end, h.n, w.color, false);
            break;
          }
          claim(h);
          fx.impact(end, h.n, w.color, true);
          skip.add(h.id);
          if (h.id > 15 && this.works.some((q) => q.id === h.id)) break;
        }
        ends.push([end.x, end.y, end.z]);
        fx.beam(from, end, w.color, id === "rail" ? 0.16 : 0.035, id === "rail" ? 0.25 : 0.07);
      }
    }
    const list = [...hits].slice(0, 16).map(([hid, h]): [number, number, 0 | 1] => [hid, Math.min(12, h.n), h.head ? 1 : 0]);
    this.net.send({ k: "shot", arm: this.arm, e: ends.map((e) => e.map((v) => Math.round(clamp(v, -400, 400) * 100) / 100) as [number, number, number]), hits: list, draw });
    if (list.length) this.struck(list.some((h) => h[2]));
    vm.shot(w.kick, w.color);
    if (def.kind === "cone") {
      if (this.burning <= 0) audio.play("shot_flame", { vol: 0.8 });
      this.burning = 0.16;
    } else audio.shot(id, { vol: id === "smg" || id === "needle" ? 0.7 : 0.95, weight: Math.min(1, w.kick * 0.8) });
    this.punch.vy += w.kick * 0.85;
    this.punch.vx += (Math.random() - 0.5) * w.kick * 0.5;
    this.bloom = Math.min(0.04, this.bloom + w.kick * 0.003);
  }
  private struck(head: boolean) {
    this.s.overlay.hitmark(head);
    this.s.audio.play(head ? "hit_crit" : "hit", { vol: 0.6, gap: 0.05 });
  }
  private spread(look: V3, a: number, b: number): V3 {
    const cy = Math.cos(this.body.yaw);
    const sy = Math.sin(this.body.yaw);
    const right = { x: -cy, y: 0, z: sy };
    const up = { x: -look.y * sy, y: Math.cos(this.body.pitch), z: -look.y * cy };
    const d = { x: look.x + right.x * a + up.x * b, y: look.y + up.y * b, z: look.z + right.z * a + up.z * b };
    const l = Math.hypot(d.x, d.y, d.z);
    return { x: d.x / l, y: d.y / l, z: d.z / l };
  }

  /** Everything that takes time to fly. */
  private flight(dt: number) {
    const { fx, audio } = this.s;
    const marks = this.bolts.some((b) => b.own) ? this.marks() : [];
    for (const b of this.bolts) {
      let go = Math.min(b.left, b.def.speed * dt);
      const start = b.p;
      while (go > 0) {
        const h = this.trace(b.p, b.d, go, b.own ? marks : [], b.hit);
        b.p = add(b.p, b.d, h.t);
        b.left -= h.t;
        if (h.t >= go - 1e-4 && h.id < 0) break;
        go -= h.t;
        fx.impact(b.p, h.n, b.color, h.id >= 0);
        if (h.id >= 0 && b.own) {
          this.net.send({ k: "shot", arm: b.arm, e: [], hits: [[h.id, 1, h.head ? 1 : 0]], draw: b.draw });
          this.struck(h.head);
        }
        b.hit.add(h.id);
        if (h.id < 0 || b.hit.size > b.def.pierce || this.works.some((w) => w.id === h.id)) {
          b.left = 0;
          break;
        }
      }
      fx.beam(start, b.p, b.color, b.def.dmg > 40 ? 0.12 : 0.06, 0.1);
      fx.burst(b.p, { n: 1, color: 0xffffff, color2: b.color, speed: 0.4, size: b.def.dmg > 40 ? 0.5 : 0.3, life: 0.16, drag: 0 });
    }
    this.bolts = this.bolts.filter((b) => b.left > 0.01);
    for (const o of this.orbs) {
      o.t += dt;
      const k = clamp01(o.t / o.dur);
      const p = { x: lerp(o.a.x, o.b.x, k), y: lerp(o.a.y, o.b.y, k) + Math.sin(k * Math.PI) * o.arc, z: lerp(o.a.z, o.b.z, k) };
      fx.burst(p, { n: 2, color: 0xffffff, color2: o.color, speed: 0.6, size: o.boom ? 0.8 : 0.42, life: 0.2, drag: 1 });
      if (k < 1) continue;
      if (o.boom) {
        fx.element(o.b, "fire", o.boom);
        audio.play("explosion", { at: o.b });
        this.shakeAt(o.b, 0.4);
      } else fx.impact(o.b, { x: 0, y: 1, z: 0 }, o.color, true);
    }
    this.orbs = this.orbs.filter((o) => o.t < o.dur);
  }

  // --- keys -----------------------------------------------------------------

  /** Keys that work even when the hero is down. */
  private keys(free: boolean) {
    const { input, audio } = this.s;
    const ui = this.store.state;
    if (this.over) return;
    if (input.hit("perks")) {
      if (ui.modal === "shop") this.closeModal();
      else if (ui.modal === "none" && input.locked) this.openShop();
    }
    if (!free) return;
    if (input.hit("map")) {
      this.store.set({ map: !ui.map });
      audio.play(ui.map ? "map_close" : "map_open");
    }
    if (this.build) return;
    RANK_KEYS.forEach((key, i) => {
      if (input.hit(`pick${i + 1}` as "pick1") && (this.hud?.points ?? 0) > 0) this.rank(key);
    });
  }
  rank(key: (typeof RANK_KEYS)[number]) {
    this.net.send({ k: "rank", key });
    this.s.audio.play("card_pick", { vol: 0.6 });
  }
  openShop() {
    this.build = null;
    this.store.set({ modal: "shop", map: false });
    this.s.input.unlock();
  }
  closeModal() {
    this.store.set({ modal: "none" });
    this.s.input.lock();
  }
  buy(stat: keyof typeof STATS) {
    this.net.send({ k: "buy", stat });
    if (this.hud?.shop) this.s.audio.play("buy");
  }
  /** Puts a carried core into the weapon. */
  infuse(core: Core) {
    this.net.send({ k: "core", id: this.net.slot, core });
    this.s.audio.play("trophy", { vol: 0.7 });
  }

  private actions() {
    const { input, audio } = this.s;
    if (input.hit("swap") || (!this.build && !this.hud?.points && (input.hit("w1") || input.hit("w2")))) {
      const next = input.hit("w1") ? 0 : input.hit("w2") ? 1 : this.arm ? 0 : 1;
      if (next !== this.arm) {
        this.arm = next;
        this.reloadT = this.charge = 0;
        this.fireT = Math.max(this.fireT, 0.22);
        this.s.vm.setWeapon(this.armId);
        audio.play("weapon_swap");
      }
    }
    if (input.hit("build")) {
      this.build = this.build ? null : "tower";
      audio.play(this.build ? "map_open" : "map_close");
    }
    if (this.build) {
      BUILDABLE.forEach((k, i) => {
        if (input.hit(`pick${i + 1}` as "pick1")) this.build = k;
      });
      if (input.hit("hook")) this.build = null;
      else if (input.hit("fire")) this.place();
    } else if (input.hit("hook")) {
      const h = this.trace(this.body.eyePos(), this.body.look(), 140, []);
      const p = add(this.body.eyePos(), this.body.look(), h.t);
      this.net.send({ k: "ping", x: clamp(p.x, -200, 200), z: clamp(p.z, -200, 200) });
    }
    if (input.hit("spell1")) this.cast("q");
    if (input.hit("spell2")) this.cast("e");
    if (input.hit("skill")) this.cast("v");
    if (input.hit("recall")) this.net.send({ k: "recall" });
    const cores = this.hud?.cores ?? [];
    if (input.hit("other")) this.coreAt++;
    const core = cores[this.coreAt % Math.max(1, cores.length)];
    if (input.hit("infuse")) {
      if (core) this.infuse(core);
      else this.note("Сердечники выпадают из фитилеедов, гроздьев и катунов");
    }
    const w = this.faced();
    if (w && input.hit("use")) this.net.send({ k: "up", id: w.id });
    if (w && core && input.hit("core")) this.net.send({ k: "core", id: w.id, core });
  }

  private cast(a: AbilityKey) {
    const { audio, vm } = this.s;
    const rank = this.hud?.ranks[a] ?? 0;
    if (rank < 1) {
      this.note(a === "v" ? "Откроется на 4 уровне" : "Сначала вложи очко: 1 или 2");
      audio.play("denied");
      return;
    }
    if (this.cd[a] > 0) {
      audio.play("denied", { vol: 0.5 });
      return;
    }
    const kind: SpellKind | SkillKind = a === "v" ? this.cls : HEROES[this.cls][a];
    const def = this.ability(a);
    const eye = this.body.eyePos();
    const look = this.body.look();
    const h = this.trace(eye, look, Math.max(6, def.reach + 4), this.marks());
    const p = def.reach ? add(eye, look, h.t) : { ...this.body.p };
    if (kind === "chain" || kind === "swarm" || kind === "stargazer") {
      const d = gap(p, this.body.p);
      const k = d > def.reach ? def.reach / d : 1;
      const at = { x: this.body.p.x + (p.x - this.body.p.x) * k, z: this.body.p.z + (p.z - this.body.p.z) * k };
      const any = this.marks().some((m) => gap(m, at) - m.r < def.radius) || this.works.some((w) => w.team !== this.team && gap(this.map.middle(w.kind, w.at), at) - SHAPE[w.kind].r < def.radius);
      if (!any) {
        this.note("Рядом с прицелом нет врагов");
        audio.play("denied", { vol: 0.5 });
        return;
      }
    }
    this.tell();
    this.net.send({ k: "cast", a, p: [p.x, p.y, p.z].map((v) => Math.round(clamp(v, -400, 400) * 100) / 100) as [number, number, number] });
    this.cd[a] = def.cd[rank - 1] * (1 - STATS.haste.step * (this.hud?.stats.haste ?? 0));
    vm.cast(SPELL_COLOR[kind]);
    this.shake(0.18);
    if (a !== "v") audio.play(`spell_${kind}`);
    if (kind === "runner") this.body.lunge({ x: Math.sin(this.body.yaw), y: 0, z: Math.cos(this.body.yaw) }, 0.17);
    if (kind === "stoker") this.body.leap(look);
  }

  // --- building -------------------------------------------------------------

  private aimSite() {
    if (!this.build) return;
    const eye = this.body.eyePos();
    const look = this.body.look();
    const h = this.map.raycast(eye, look, 13);
    const p = add(eye, look, Math.min(h?.t ?? 9, 11.5));
    this.site.at = this.map.corner(this.build, p.x, p.z);
    const works = this.works.map((w) => ({ kind: w.kind, team: w.team, sector: this.map.sector[w.at] }));
    this.site.why = placeProblem(this.map, this.lamps.map((l) => l.owner), works, this.team, this.build, this.site.at, this.body.p)
      ?? ((this.hud?.brass ?? 0) < BUILDINGS[this.build].cost[0] ? "Не хватает латуни" : null);
  }
  private place() {
    if (!this.build) return;
    this.aimSite();
    if (this.site.why) {
      this.note(this.site.why);
      this.s.audio.play("denied");
      return;
    }
    this.net.send({ k: "build", kind: this.build, at: this.site.at });
    this.build = null;
  }

  /** The building of the team in front of the hero. */
  private faced(): WorkSnap | null {
    const eye = this.body.eyePos();
    const look = this.body.look();
    let best: WorkSnap | null = null;
    let k = 0.55;
    for (const w of this.works) {
      if (w.team !== this.team || w.kind === "beacon") continue;
      const m = this.map.middle(w.kind, w.at);
      const d = gap(m, eye);
      if (d - SHAPE[w.kind].r > 7) continue;
      const f = ((m.x - eye.x) * look.x + (m.z - eye.z) * look.z) / Math.max(0.5, d * Math.hypot(look.x, look.z));
      if (f > k) {
        k = f;
        best = w;
      }
    }
    return best;
  }

  // --- what is drawn over the world -----------------------------------------

  private stands() {
    const out: { x: number; y: number; z: number; r: number; color: number }[] = [];
    for (const u of this.crowd) if (u.side !== 2) out.push({ x: u.x, y: this.map.height(u.x, u.z), z: u.z, r: (ENEMIES[u.type].r + 0.35) * (u.elite ? 1.3 : 1), color: TEAMS[u.side].color });
    for (const h of this.people) if (!(h.flags & HF.dead) && h.slot !== this.net.slot) out.push({ x: h.x, y: this.map.height(h.x, h.z), z: h.z, r: 1.05, color: TEAMS[this.sideOf(h.slot)].color });
    return out;
  }

  private bars(): Bar[] {
    const out: Bar[] = [];
    const from = this.s.view.camera.position;
    for (const h of this.people) {
      if (h.slot === this.net.slot || h.flags & HF.dead) continue;
      const mate = this.sideOf(h.slot) === this.team;
      const p = { x: h.x, y: h.y + 2.35, z: h.z };
      if (mate && gap(h, this.body.p) >= NAMED) continue;
      if (!mate && !this.map.clear(from, { ...p, y: p.y - 0.8 })) continue;
      out.push({ p, hp: h.hp / h.max, shield: h.shield / h.max, color: mate ? FRIEND : ENEMY, name: this.seat(h.slot)?.name ?? "", level: h.level, width: 74 });
    }
    for (const u of this.crowd) {
      const d = gap(u, from);
      if (d > 38 || (u.hp > 0.99 && d > 12 && u.type !== "ringer")) continue;
      const def = ENEMIES[u.type];
      const p = { x: u.x, y: u.y + (def.flying ? def.h * 0.7 : def.h * (u.elite ? 1.3 : 1) + 0.35), z: u.z };
      if (!this.map.clear(from, p)) continue;
      out.push({ p, hp: u.hp, shield: 0, color: u.side === 2 ? WILD : u.side === this.team ? FRIEND : ENEMY, name: u.type === "ringer" ? "Звонарь" : "", level: 0, width: u.type === "ringer" ? 130 : 38 });
    }
    for (const w of this.works) {
      const m = this.map.middle(w.kind, w.at);
      const d = gap(m, from);
      if (d > 45 || (w.hp > 0.995 && d > 16 && w.done >= 1)) continue;
      const p = { x: m.x, y: this.map.height(m.x, m.z) + SHAPE[w.kind].h * (w.kind === "beacon" ? 0.5 : 1) + 1.6, z: m.z };
      const name = w.done < 1 ? `${HOLDERS[w.kind]}: строится` : w.kind === "beacon" ? HOLDERS.beacon : `${HOLDERS[w.kind]} ${w.level}`;
      out.push({ p, hp: w.hp, shield: w.done < 1 ? w.done : 0, color: w.team === this.team ? FRIEND : ENEMY, name, level: 0, width: 92 });
    }
    return out;
  }

  /** The nearest lamp worth taking and lamps that are being taken from us. */
  private targets() {
    const owners = this.lamps.map((l) => l.owner);
    const out: { id: number; ours: boolean }[] = [];
    let best = -1;
    let far = Infinity;
    this.map.lamps.forEach((l, i) => {
      if (l.home !== null) return;
      const s = this.lamps[i];
      if (!s) return;
      if (s.owner === this.team) {
        if (s.by === enemyOf(this.team)) out.push({ id: i, ours: true });
        return;
      }
      if (!l.near.some((n) => owners[n] === this.team)) return;
      const d = gap(l, this.body.p);
      if (d < far) {
        far = d;
        best = i;
      }
    });
    if (best >= 0) out.push({ id: best, ours: false });
    return out;
  }

  private markers(): Marker[] {
    const out: Marker[] = [];
    const owners = this.lamps.map((l) => l.owner);
    for (const t of this.targets()) {
      const l = this.map.lamps[t.id];
      const s = this.lamps[t.id];
      out.push({ p: { x: l.x, y: this.map.height(l.x, l.z) + 8, z: l.z }, label: t.ours ? "Отбей" : "Захвати", color: t.ours ? ENEMY : "#ffe08a", icon: "beacon", clampEdge: true, progress: s ? Math.abs(s.k) : 0 });
    }
    const foe = enemyOf(this.team);
    const home = this.map.lamps[foe];
    if (besieged(this.map, owners, foe)) out.push({ p: { x: home.x, y: 15, z: home.z }, label: "Погаси", color: ENEMY, icon: "goal", clampEdge: true });
    for (const p of this.pings) out.push({ p: { x: p.x, y: this.map.height(p.x, p.z) + 2, z: p.z }, label: p.name, color: "#7cf0dc", icon: "quest", clampEdge: true });
    for (const h of this.people) {
      if (h.slot === this.net.slot || h.flags & HF.dead || this.sideOf(h.slot) !== this.team || gap(h, this.body.p) < NAMED) continue;
      out.push({ p: { x: h.x, y: h.y + 2.4, z: h.z }, label: this.seat(h.slot)?.name ?? "", color: "#8dffc4", icon: "mate", clampEdge: false });
    }
    return out;
  }

  /** Enemies near anybody of the team are known to all of it. */
  private look(dt: number) {
    this.seenT -= dt;
    if (this.seenT > 0) return;
    this.seenT = 0.25;
    const eyes = [
      ...this.people.filter((h) => this.sideOf(h.slot) === this.team && !(h.flags & HF.dead)), ...this.crowd.filter((u) => u.side === this.team),
      ...this.works.filter((w) => w.team === this.team).map((w) => this.map.middle(w.kind, w.at)),
    ];
    const near = (p: { x: number; z: number }) => eyes.some((e) => gap(e, p) < SIGHT);
    this.seen = new Set([...this.people.filter((h) => this.sideOf(h.slot) !== this.team && near(h)).map((h) => h.slot), ...this.crowd.filter((u) => u.side !== this.team && near(u)).map((u) => u.id)]);
  }

  private camera(real: number) {
    const { body } = this;
    const { view } = this.s;
    const cam = view.camera;
    const p = this.punch;
    const sdt = Math.min(real, 0.033);
    p.vx += (-190 * p.x - 20 * p.vx) * sdt;
    p.vy += (-190 * p.y - 20 * p.vy) * sdt;
    p.x += p.vx * sdt;
    p.y += p.vy * sdt;
    this.dip = damp(this.dip, 0, 9, real);
    this.trauma = Math.max(0, this.trauma - real * 1.7);
    const sh = this.trauma ** 2;
    const time = performance.now() / 1000;
    const n = (f: number) => (Math.sin(time * f) + Math.sin(time * f * 1.7 + 2)) * 0.5;
    const right = -body.v.x * Math.cos(body.yaw) + body.v.z * Math.sin(body.yaw);
    this.tilt = damp(this.tilt, clamp(-right * 0.0028, -0.04, 0.04) + (body.sliding ? 0.055 : 0), 9, real);
    if (this.over || this.dead) {
      // Down: look at the place from above. At the end: at the lighthouse that went out.
      const end = this.over && this.store.state.end;
      const home = end ? this.map.lamps[enemyOf(end.team)] : null;
      const at = home ? { x: home.x, y: 5, z: home.z } : { ...body.p, y: body.p.y + 1 };
      const l = home ? { x: Math.sin(time * 0.12), z: Math.cos(time * 0.12) } : { x: Math.sin(body.yaw), z: Math.cos(body.yaw) };
      const back = home ? 24 : 7;
      this.tmp.set(at.x - l.x * back, at.y + (home ? 9 : 4.5), at.z - l.z * back);
      this.tmp.y = Math.max(this.tmp.y, this.map.height(this.tmp.x, this.tmp.z) + 1.2);
      cam.position.lerp(this.tmp, 1 - Math.exp(-(home ? 1.6 : 5) * real));
      cam.lookAt(at.x, at.y, at.z);
    } else {
      cam.position.set(body.p.x, body.p.y + body.eye - this.dip, body.p.z);
      cam.rotation.set(body.pitch + p.y * 0.35 + n(31) * sh * 0.05, body.yaw + Math.PI + p.x * 0.35 + n(27) * sh * 0.05, this.tilt + n(23) * sh * 0.05, "YXZ");
    }
    const boost = clamp((body.speed - 9) * 0.55, 0, 13) + (body.dashT > 0 ? 6 : 0) + (body.lungeT > 0 ? 16 : 0) + (this.barrage > 0 ? 3 : 0);
    this.fov = damp(this.fov, this.s.settings().fov + boost, 9, real);
    view.setFov(this.fov);
    cam.updateMatrixWorld();
  }

  private post(real: number) {
    const g = this.s.view.grade;
    const me = this.me;
    this.hurtFx = Math.max(0, this.hurtFx - real * 1.6);
    const share = me ? me.hp / me.max : 1;
    g.put("uHurt", this.dead ? 0 : Math.max(this.hurtFx, clamp01(0.3 - share) * 1.8));
    g.put("uDead", this.dead ? 0.85 : 0);
    g.put("uFlash", 0);
    g.put("uFocus", me && me.shield > 0 ? 0.2 : 0);
    this.rush = damp(this.rush, clamp01((this.body.speed - 12) / 17), 7, real);
    g.put("uSpeed", this.rush);
    g.put("uWarm", this.barrage > 0 ? 1 : 0);
    g.put("uSlow", 0);
    this.s.view.setRipples(this.s.fx.ripples);
  }

  private sound(real: number) {
    const { audio } = this.s;
    const me = this.me;
    let near = 0;
    for (const u of this.crowd) if (u.side !== this.team && gap(u, this.body.p) < 30) near += 1;
    for (const h of this.people) if (this.sideOf(h.slot) !== this.team && !(h.flags & HF.dead) && gap(h, this.body.p) < 34) near += 4;
    if (!this.over) audio.setHeat(clamp01(near / 7), clamp01((near - 8) / 10), real);
    const share = me ? me.hp / me.max : 1;
    audio.mood(this.dead ? 0.7 : clamp01((0.25 - share) * 2.4), 0);
    audio.loop("low_health_loop", !this.dead && share < 0.25 ? 0.7 : 0);
    audio.loop("slide_loop", this.body.sliding ? 0.6 : 0, clamp(this.body.speed / 14, 0.7, 1.4));
  }

  /** Text and numbers for the interface, a dozen times a second. */
  private papers(real: number) {
    if ((this.feedT -= real) <= 0 && this.store.state.feed.length) {
      this.feedT = 2.5;
      this.store.set({ feed: this.store.state.feed.slice(1) });
    }
    if ((this.bannerT -= real) <= 0 && this.store.state.banner) this.store.set({ banner: null });
    if ((this.noteT -= real) <= 0 && this.store.state.note) this.store.set({ note: null });
    this.uiT -= real;
    if (this.uiT > 0) return;
    this.uiT = 0.08;
    const h = this.hud;
    const me = this.me;
    if (!h || !me || !this.last) return;
    const cores = h.cores;
    this.prompts = [];
    const w = this.dead || this.build ? null : this.faced();
    if (w) {
      const why = upProblem(w.kind, true, w.level, w.done, 0);
      const cost = BUILDINGS[w.kind].cost[w.level];
      if (!why) this.prompts.push({ key: "F", text: `${HOLDERS[w.kind]} до уровня ${w.level + 1} за ${cost}`, bad: h.brass < cost });
      const core = cores[this.coreAt % Math.max(1, cores.length)];
      if (core && w.core !== core && (w.kind === "tower" || w.kind === "barracks")) this.prompts.push({ key: "G", text: `Вставить «${CORE_INFO[core].name}»: ${CORE_INFO[core][w.kind].toLowerCase()}`, bad: false });
    }
    const beacons = [0, 1].map((t) => this.works.find((q) => q.kind === "beacon" && q.team === t)?.hp ?? 0) as [number, number];
    const owners = this.lamps.map((l) => l.owner);
    const cdMax = (a: AbilityKey) => (this.ability(a).cd[Math.max(0, h.ranks[a] - 1)] ?? 1) * (1 - STATS.haste.step * h.stats.haste);
    const def = ARMS[this.armId];
    this.store.set({
      match: {
        time: this.last.time, slot: this.net.slot, team: this.team, seats: this.seats, scores: h.scores, down: this.last.heroes.filter((q) => q.flags & HF.dead).map((q) => q.slot),
        hp: me.hp, max: me.max, shield: me.shield, dash: this.body.dashes > 0 ? 1 : this.body.dashFill, level: h.level, xp: h.xp, next: h.next, points: h.points, sparks: h.sparks, brass: h.brass, income: h.income,
        ranks: h.ranks, stats: h.stats, cores, coreAt: this.coreAt % Math.max(1, cores.length), infuse: h.infuse, cd: { ...this.cd }, cdMax: { q: cdMax("q"), e: cdMax("e"), v: cdMax("v") },
        arm: this.armId, other: HEROES[this.cls].arms[this.arm ? 0 : 1], ammo: this.ammo[this.arm], mag: def.mag, reloading: this.reloadT > 0 ? 1 - this.reloadT / def.reload : 0,
        respawn: h.respawn, recall: h.recall, stunned: (me.flags & HF.stun) > 0, shop: h.shop, homes: beacons, besieged: [besieged(this.map, owners, 0), besieged(this.map, owners, 1)],
        land: [owners.filter((o) => o === 0).length, owners.filter((o) => o === 1).length], capture: this.capture(owners), prompt: this.prompts, build: this.build && { kind: this.build, why: this.site.why }, goal: this.goal(owners), hour: this.hour,
      },
    });
  }

  /** Why the lamp under the hero's feet is or is not being taken. */
  private capture(owners: readonly (Team | null)[]): MatchUi["capture"] {
    if (this.dead) return null;
    const i = this.map.lamps.findIndex((l) => l.home === null && gap(l, this.body.p) < LAMP_R);
    if (i < 0) return null;
    const s = this.lamps[i];
    const l = this.map.lamps[i];
    if (!s || (s.owner === this.team && s.by === null)) return null;
    const mine = this.team === 0 ? s.k < 0 : s.k > 0;
    const text = s.by === enemyOf(this.team) ? "Враг у маяка" : s.owner === enemyOf(this.team) && this.works.some((w) => w.team !== this.team && this.map.sector[w.at] === i) ? "Сначала разрушь постройки врага у этого маяка"
      : !l.near.some((n) => owners[n] === this.team) ? "Сначала возьми соседний маяк" : s.by === this.team ? (s.owner === null || mine ? "Зажигаем маяк" : "Гасим чужой маяк") : "Маяк спорный: прогони врагов";
    return { k: Math.abs(s.k), mine, text };
  }

  private goal(owners: readonly (Team | null)[]) {
    if (this.hour) return "Главные маяки догорают: держи больше земли";
    if (besieged(this.map, owners, enemyOf(this.team))) return "Путь открыт: погаси главный маяк врага";
    if (this.targets().some((t) => t.ours)) return "Враг забирает наш маяк";
    if (this.works.filter((w) => w.team === this.team).length < 3 && (this.hud?.brass ?? 0) >= 60) return "Есть латунь: построй башню или барак, B";
    return "Захвати маяк рядом со своей землёй";
  }

  dispose() {
    const { audio, enemies, fx, overlay, vm } = this.s;
    this.land.dispose();
    this.heroes.dispose();
    enemies.clear();
    fx.clear();
    overlay.clear();
    audio.stopLoops();
    audio.mood(0, 0);
    vm.root.visible = false;
  }
}
