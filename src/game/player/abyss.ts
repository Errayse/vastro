import * as THREE from "three";
import { assertNever, clamp01, damp, type V3 } from "../core/util";
import { BOT_NAME, darkBurn, DARK_MAX, FLARE, lightOf, plainBot, tankOf, WAYS, type Way } from "../data/abyss";
import type { Game } from "../game";
import { Bot } from "../render/bot";
import { SHAPE } from "../render/fx";
import { leave, wait } from "../render/wings";
import { shared } from "../render/materials";
import type { Marker } from "../render/overlay";
import { furniture, type Furniture } from "../render/props";
import { botAt } from "../sim/abyss";
import type { AbyssState, Cue, HudState } from "../sim/protocol";
import type { Poi } from "../world/world";
import { railOf } from "../world/world";
import type { Use } from "./camp";

const WAY_COLOR: Record<Way, number> = { calm: 0xffd9a0, hungry: 0x7fd8c8, crowd: 0xff9a5a, cruel: 0xff4d5e, blind: 0x8fb8ff, proud: 0xc04dff, fall: 0xf0f4ff };
const RIFT_COLOR = 0x8a5cff;
/** Most flares that shed real light at once; the number of lamps must not change on the way. */
const FLARES = 3;
/** Dark gathered and driven off, a second. */
const GATHER = 1;
const RELIEF = 4;
/** How close one must stand to feed the robot. */
export const REACH = 5;

export interface AbyssUi {
  depth: number;
  way: string;
  st: AbyssState["st"];
  t: number;
  fuel: number;
  left: number;
  coal: number;
  flares: number;
  brass: number;
  /** How much of the dark has got into the hero, from 0 to 1. */
  dark: number;
  lit: boolean;
}

/** The abyss on this screen: the robot and its light, flares, holes in the floor, and what the dark does to the player. */
export class AbyssView {
  private readonly root = new THREE.Group();
  private readonly own: { dispose(): void }[] = [];
  private bot: Bot | null = null;
  private rail: { x: number; z: number; s: number }[] = [];
  private s = 0;
  private speed = 0;
  private state: AbyssState | null = null;
  private seen = 0;
  private holes: { poi: Poi; mesh: THREE.Mesh; mat: THREE.ShaderMaterial }[] = [];
  private lamps: THREE.PointLight[] = [];
  private fire: THREE.PointLight | null = null;
  private readonly camp = new THREE.Group();
  private readonly coals = new Map<number, THREE.Mesh>();
  private readonly coalGeo = new THREE.DodecahedronGeometry(0.2, 0);
  private readonly coalMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff7a2a).multiplyScalar(1.7) });
  private readonly holeGeo = new THREE.CircleGeometry(2.7, 48).rotateX(-Math.PI / 2);
  private readonly sample = wait(new THREE.Mesh(this.coalGeo, this.coalMat));
  private stacks = 0;
  private lit = true;
  private burnT = 0;
  private puffT = 0;
  private warned = false;

  constructor(private readonly g: Game) {
    g.view.scene.add(this.root, this.sample);
  }

  get here() {
    return this.g.world.level.depth !== undefined;
  }
  get dark() {
    return this.stacks / DARK_MAX;
  }
  /** The latest word of the host about this floor. */
  get now() {
    return this.here ? this.state : null;
  }

  /** The quiet after a floor. */
  get calm() {
    return this.now?.st === "rest" && this.now.t > 0;
  }

  load() {
    this.clear();
    const { world } = this.g;
    for (const poi of world.pois) if (poi.kind === "rift" || poi.kind === "door") this.hole(poi);
    if (!this.here) return;
    this.rail = railOf(world);
    this.bot = new Bot();
    this.root.add(this.bot.root);
    const p = this.at;
    this.bot.root.position.set(p.x, p.y, p.z);
    this.bot.root.rotation.y = p.yaw;
    for (let i = 0; i < FLARES; i++) {
      const l = new THREE.PointLight(0xff6a4a, 0, FLARE.r * 1.8, 1.2);
      this.lamps.push(l);
      this.root.add(l);
    }
    const hearth = world.pois.find((q) => q.kind === "hearth");
    if (hearth) this.pitch(hearth);
  }

  /** A small camp that somebody has left at the end of the floor. */
  private pitch(at: Poi) {
    const { world, profile } = this.g;
    const put = (kind: Furniture, a: number, d: number, scale: number, turn = Math.PI) => {
      const m = furniture(kind, profile.settings.quality !== "low");
      const x = at.x + Math.sin(at.yaw + a) * d;
      const z = at.z + Math.cos(at.yaw + a) * d;
      m.position.set(x, world.height(x, z), z);
      m.rotation.y = at.yaw + a + turn;
      m.scale.setScalar(scale);
      this.camp.add(m);
      this.own.push(m.geometry, m.material as THREE.Material);
    };
    put("campfire", 0, 0, 1);
    put("tent", Math.PI - 0.5, 4.4, 1);
    put("tent", Math.PI + 0.6, 4.6, 0.9);
    put("seat", 1.5, 2.2, 0.8);
    put("seat", -1.4, 2.3, 0.8);
    put("crates", Math.PI, 3, 0.7);
    this.root.add(this.camp);
    this.fire = new THREE.PointLight(0xff9a48, 0, 20, 1.5);
    this.fire.position.set(at.x, at.y + 1.3, at.z);
    this.root.add(this.fire);
  }

  /** A hole in the floor with a slow whirl inside. */
  private hole(poi: Poi) {
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
      uniforms: { uTime: shared.uTime, uOn: { value: poi.kind === "rift" ? 1 : 0 }, uC: { value: new THREE.Color(RIFT_COLOR) } },
      vertexShader: "varying vec2 vU; void main(){ vU = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `varying vec2 vU; uniform float uTime, uOn; uniform vec3 uC;
        void main(){
          float r = length(vU), a = atan(vU.y, vU.x);
          float edge = 0.86 + 0.05 * sin(a * 7.0 + uTime) + 0.035 * sin(a * 13.0 - uTime * 1.7);
          float pit = smoothstep(edge, edge - 0.12, r);
          float rim = smoothstep(0.16, 0.0, abs(r - edge + 0.04));
          float arms = pow(0.5 + 0.5 * sin(a * 3.0 + 9.0 / (r + 0.25) - uTime * 2.2), 3.0) * smoothstep(0.08, 0.6, r) * pit;
          gl_FragColor = vec4(uC * (rim * 1.05 + arms * 0.36), max(pit * 0.97, rim) * uOn);
          #include <colorspace_fragment>
        }`,
    });
    const mesh = new THREE.Mesh(this.holeGeo, mat);
    mesh.position.set(poi.x, poi.y + 0.2, poi.z);
    mesh.renderOrder = 2;
    this.root.add(mesh);
    this.own.push(mat);
    this.holes.push({ poi, mesh, mat });
  }

  clear() {
    this.bot?.dispose();
    this.bot = null;
    for (const o of this.own.splice(0)) o.dispose();
    for (const l of this.lamps) l.dispose();
    this.fire?.dispose();
    this.fire = null;
    this.lamps = [];
    this.holes = [];
    this.coals.clear();
    this.camp.clear();
    this.root.clear();
    this.state = null;
    this.s = this.speed = this.stacks = 0;
    this.lit = true;
    this.warned = false;
  }

  private get at() {
    return botAt(this.g.world, this.rail, this.s);
  }
  get botAt(): V3 | null {
    return this.bot && this.rail.length ? this.at : null;
  }
  nearBot(p: V3) {
    const b = this.botAt;
    return b !== null && Math.hypot(b.x - p.x, b.z - p.z) < REACH;
  }

  hud(h: HudState) {
    const a = h.abyss;
    if (!a || !this.here || a.depth !== this.g.world.level.depth) return;
    const now = performance.now() / 1000;
    if (this.state && now > this.seen) this.speed = damp(this.speed, Math.max(0, (a.s - this.state.s) / Math.max(0.1, now - this.seen)), 6, 0.25);
    this.seen = now;
    this.state = a;
    for (const [id, x, y, z] of a.items) {
      if (this.coals.has(id)) continue;
      const m = new THREE.Mesh(this.coalGeo, this.coalMat);
      m.position.set(x, y, z);
      this.root.add(m);
      this.coals.set(id, m);
    }
    for (const [id, m] of this.coals) {
      if (a.items.some((i) => i[0] === id)) continue;
      this.root.remove(m);
      this.coals.delete(id);
    }
    a.ways.forEach((w, i) => this.holes.filter((o) => o.poi.kind === "door")[i]?.mat.uniforms.uC.value.set(WAY_COLOR[w]));
  }

  update(dt: number) {
    const t = shared.uTime.value;
    for (const h of this.holes) {
      const on = h.poi.kind === "rift" || this.state?.st === "rest" ? 1 : 0;
      const u = h.mat.uniforms.uOn;
      u.value = damp(u.value, on, 3, dt);
      h.mesh.visible = u.value > 0.02;
    }
    this.puffT -= dt;
    if (this.puffT <= 0) {
      this.puffT = 0.09;
      this.puffs();
    }
    if (!this.bot) return;
    const a = this.state;
    // Too far behind to walk: a tab that slept, or a player who has just come in.
    if (a && Math.abs(a.s - this.s) > 8) this.s = a.s;
    if (a) this.s = Math.max(0, damp(this.s, a.s + this.speed * 0.15, 5, dt));
    const p = this.at;
    const light = a?.light ?? lightOf(plainBot(), 100, "calm");
    this.bot.update(dt, { ...p, speed: a?.st === "walk" ? this.speed : 0, light, fuel: a ? a.fuel / this.tank : 1, drill: a?.st === "drill" && a.fuel > 0, t });
    if (a?.st === "drill" && a.fuel > 0 && Math.random() < dt * 26) {
      this.g.fx.burst({ x: p.x, y: p.y + 0.15, z: p.z }, { n: 2, color: 0xffe0a0, color2: 0xff8a3c, speed: 6, up: 3, size: 0.12, life: 0.5, gravity: 9, streak: 1 });
    }
    const flares = a ? [...a.lights].sort((q, w) => this.far(q) - this.far(w)) : [];
    this.lamps.forEach((l, i) => {
      const f = flares[i];
      if (f) l.position.set(f[0], f[1] + 1.1, f[2]);
      l.intensity = damp(l.intensity, f ? 42 * (0.85 + 0.15 * Math.sin(t * 21 + i)) * clamp01(f[3] / 2) : 0, 9, dt);
    });
    this.camp.visible = a?.st === "rest";
    if (this.fire) this.fire.intensity = damp(this.fire.intensity, a?.st === "rest" ? 32 + Math.sin(t * 11) * 4 : 0, 3, dt);
    for (const m of this.coals.values()) m.rotation.y += dt * 1.6;
    this.burn(dt, light, p);
  }
  private far(f: readonly number[]) {
    const b = this.g.body.p;
    return Math.hypot(f[0] - b.x, f[2] - b.z);
  }
  get tank() {
    return tankOf({ ...plainBot(), tank: this.state?.bot[1] ?? 0 });
  }

  /** The dark burns whoever stands in it, more with every second. Neither armor nor a shield helps. */
  private burn(dt: number, light: number, p: V3) {
    const { g } = this;
    if (dt <= 0) return;
    const b = g.body.p;
    this.lit = Math.hypot(b.x - p.x, b.z - p.z) < light || (this.state?.lights.some((f) => this.far(f) < FLARE.r) ?? false);
    if (!g.standing) {
      this.stacks = 0;
      return;
    }
    this.stacks = this.lit ? Math.max(0, this.stacks - RELIEF * dt) : Math.min(DARK_MAX, this.stacks + GATHER * dt);
    const heart = this.state?.bot[6] ?? 0;
    if (this.lit && heart && (this.state?.fuel ?? 0) > 0) g.heal(g.stats.maxHp * 0.008 * heart * dt, true);
    if (this.lit) {
      this.warned = false;
      return;
    }
    const share = darkBurn(this.stacks, this.state?.depth ?? 1);
    if (share > 0) g.scorch(share * dt);
    if (!this.warned && this.stacks > 1.2) {
      this.warned = true;
      g.audio.play("gaze_warn", { vol: 0.6 });
    }
    this.burnT -= dt;
    if (this.burnT <= 0 && share > 0) {
      this.burnT = 0.8;
      g.audio.play("hurt", { vol: 0.3, vary: 0.2 });
      g.fx.burst({ ...b, y: b.y + 1 }, { n: 8, color: 0x3a2a6a, color2: 0x0a0618, speed: 2, up: 1.4, size: 0.5, grow: 1, life: 0.8, drag: 2, add: 0, shape: SHAPE.puff });
    }
  }

  private puffs() {
    const { fx, body } = this.g;
    const close = (p: V3, d: number) => Math.hypot(p.x - body.p.x, p.z - body.p.z) < d;
    for (const h of this.holes) {
      if (!h.mesh.visible || !close(h.poi, 45)) continue;
      const a = Math.random() * Math.PI * 2;
      const c = (h.mat.uniforms.uC.value as THREE.Color).getHex();
      fx.burst({ x: h.poi.x + Math.cos(a) * 2.6, y: h.poi.y + 0.3, z: h.poi.z + Math.sin(a) * 2.6 }, {
        n: 1, color: 0xffffff, color2: c, speed: 0.1, size: 0.16, life: 1.3, drag: 0, dir: { x: -Math.cos(a) * 0.9 - Math.sin(a), y: 0.9, z: -Math.sin(a) * 0.9 + Math.cos(a) },
      });
    }
    for (const f of this.state?.lights ?? []) {
      if (!close({ x: f[0], y: f[1], z: f[2] }, 50)) continue;
      fx.burst({ x: f[0], y: f[1] + 0.25, z: f[2] }, { n: 2, color: 0xfff0d0, color2: 0xff4a2e, speed: 1.6, up: 3, size: 0.22, life: 0.7, gravity: 3, streak: 1 });
    }
    if (this.fire && this.camp.visible && close(this.fire.position, 45)) {
      const { x, y, z } = this.fire.position;
      fx.burst({ x: x + (Math.random() - 0.5) * 0.4, y: y - 0.9, z: z + (Math.random() - 0.5) * 0.4 }, { n: 1, color: 0xffd070, color2: 0xff5a1e, speed: 0.25, up: 1.5, size: 0.5, grow: -0.3, life: 0.6, drag: 1, shape: SHAPE.puff });
    }
    // An empty robot coughs smoke.
    if (this.state && this.state.fuel <= 0) {
      const p = this.at;
      fx.burst({ x: p.x, y: p.y + 1.6, z: p.z }, { n: 1, color: 0x8a90ac, speed: 0.4, up: 1, size: 0.5, grow: 1.4, life: 1.1, drag: 1, add: 0, shape: SHAPE.puff });
    }
  }

  cue(c: Extract<Cue, "ambush" | "clear" | "drill" | "hush" | "coal" | "feed" | "tune" | "flare" | "zap">, p: V3) {
    const { fx, audio } = this.g;
    const up = { ...p, y: p.y + 1.3 };
    switch (c) {
      case "ambush":
        audio.play("wave_warning");
        audio.play("elite_spawn", { at: up, reach: 90 });
        fx.shell(up, 1, 24, 0.9, 0xa02060);
        this.g.shake(0.6);
        this.g.toast("Засада", "bad", `${BOT_NAME} дрожит и не пойдёт дальше, пока вокруг враги`);
        break;
      case "clear":
        audio.play("event_done", { vol: 0.7 });
        this.g.toast("Отбились", "good", `${BOT_NAME} снова идёт`);
        break;
      case "drill":
        audio.play("cog_rev", { at: up, reach: 90 });
        audio.play("wave_warning", { vol: 0.7 });
        this.g.toast(`${BOT_NAME} сверлит пол`, "gold", "Держите круг и не давайте огню погаснуть");
        break;
      case "hush":
        audio.play("gaze_warn");
        this.g.toast("Тишина кончилась", "bad", "Огонь горит вдвое быстрее. Пора вниз");
        break;
      case "coal":
        audio.play("pickup_spark", { at: p, rate: 0.7 });
        fx.burst(p, { n: 8, color: 0xffd070, color2: 0xff5a1e, speed: 4, up: 2, size: 0.18, life: 0.4, streak: 1 });
        break;
      case "feed":
        audio.play("ignite", { at: up });
        fx.burst(up, { n: 34, color: 0xfff0c0, color2: 0xff7a2a, speed: 6, up: 5, size: 0.3, life: 0.8, gravity: 4, streak: 1 });
        fx.shell(up, 0.4, 7, 0.6, 0xffb45c);
        break;
      case "tune":
        audio.play("forge_hit", { at: up });
        fx.burst(up, { n: 24, color: 0xfff4d0, color2: 0xd8a050, speed: 7, up: 3, size: 0.16, life: 0.6, gravity: 9, streak: 1 });
        break;
      case "flare":
        audio.play("ignite", { at: p, rate: 1.2 });
        fx.burst(p, { n: 26, color: 0xffffff, color2: 0xff4a2e, speed: 7, up: 4, size: 0.26, life: 0.6, gravity: 6, streak: 1 });
        break;
      case "zap": {
        const b = this.botAt;
        if (b) fx.lightning({ x: b.x, y: b.y + 1.3, z: b.z }, p, 0xffd98a, 0.14, 0.24);
        audio.play("zap", { at: p, vol: 0.6 });
        fx.light(p, 0xffd98a, 30, 0.2);
        break;
      }
      default:
        assertNever(c);
    }
  }

  /** What F does beside the robot: coal first, then the workbench. */
  use(b: V3): Use | null {
    const a = this.state;
    if (!a || !this.nearBot(b)) return null;
    const coal = a.coal[this.g.seat] ?? 0;
    if (coal > 0 && a.fuel < this.tank - 6) return { key: "feed", text: `Накормить Кроху. Уголь: ${coal}`, hold: 0.25, run: () => this.g.send({ k: "feed" }) };
    return { key: "bot", text: `${BOT_NAME}: подлатать и улучшить`, hold: 0.25, run: () => this.g.openBot() };
  }

  markers(): Marker[] {
    const b = this.botAt;
    if (!b || !this.state) return [];
    const k = this.state.fuel / this.tank;
    return [{ p: { x: b.x, y: b.y + 2.3, z: b.z }, label: k < 0.25 ? "Гасну!" : BOT_NAME, color: k < 0.25 ? "#ff5c6a" : "#ffc46a", icon: "bot", clampEdge: true, progress: k }];
  }

  objective(): string {
    const a = this.state;
    if (!a) return "Идите за светом";
    if (a.fuel <= 0) return `${BOT_NAME} погас. Найдите уголь и накормите его`;
    switch (a.st) {
      case "walk": return `Идите за Крохой: ещё ${Math.max(0, Math.round((this.rail.at(-1)?.s ?? 0) - this.s))} м`;
      case "trap": return "Засада: перебейте всех у света";
      case "drill": return `${BOT_NAME} сверлит пол: ${Math.ceil(a.t)}`;
      case "lair": return "Хозяин яруса проснулся. Погасите его";
      case "rest": return a.t > 0 ? `Привал: ${Math.ceil(a.t)} с тишины. Выберите ход вниз` : "Враги вернулись. Уходите вниз";
      default: return assertNever(a.st);
    }
  }

  ui(): AbyssUi | null {
    const a = this.state;
    if (!a) return null;
    const me = this.g.seat;
    return {
      depth: a.depth, way: WAYS[a.way].name, st: a.st, t: a.t, fuel: clamp01(a.fuel / this.tank), left: Math.ceil(a.fuel), coal: a.coal[me] ?? 0, flares: a.flares[me] ?? 0,
      brass: a.brass, dark: this.dark, lit: this.lit,
    };
  }

  dispose() {
    this.clear();
    this.coalGeo.dispose();
    this.coalMat.dispose();
    this.holeGeo.dispose();
    leave(this.sample);
    this.g.view.scene.remove(this.root, this.sample);
  }
}
