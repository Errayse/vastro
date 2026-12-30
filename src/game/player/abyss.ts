import * as THREE from "three";
import { assertNever, clamp01, damp, type V3 } from "../core/util";
import { BOT_NAME, darkBurn, DARK_MAX, deepHarm, isLair, EDGE, EDGE_DMG, FINISH_R, FLARE, lightOf, plainBot, REEL, tankOf, WAYS, type Way } from "../data/abyss";
import { beltOf, TRIAL, type Belt } from "../data/belts";
import { foulIn } from "../data/boons";
import { ENEMIES } from "../data/enemies";
import type { Game } from "../game";
import type { EnemyView } from "../render/actors";
import { Bot } from "../render/bot";
import { QUALITY } from "../render/env";
import { Eyes } from "../render/eyes";
import { SHAPE } from "../render/fx";
import { leave, wait } from "../render/wings";
import { shared } from "../render/materials";
import type { Marker } from "../render/overlay";
import { furniture, type Furniture } from "../render/props";
import { botAt, railOf, type Rail } from "../world/rail";
import { ES, type AbyssState, type DeepCue, type HudState } from "../sim/protocol";
import type { Poi } from "../world/world";
import type { Use } from "./camp";

const WAY_COLOR: Record<Way, number> = { calm: 0xffd9a0, hungry: 0x7fd8c8, crowd: 0xff9a5a, cruel: 0xff4d5e, blind: 0x8fb8ff, proud: 0xc04dff, fall: 0xf0f4ff };
const RIFT_COLOR = 0x8a5cff;
/** Most flares that shed real light at once; the number of lamps must not change on the way. */
const FLARES = 3;
/** Dark gathered and driven off, a second. */
const GATHER = 1;
const RELIEF = 4;
/** Seconds in which the blow must have been confirmed. */
const BLOW = 1.1;
/** What a finished foe gives back, and how much more a strong one. */
const BLOOD = 0.13;
const BLOOD_ELITE = 0.3;
/** Whoever moves faster than this during the lullaby has moved. */
const STIR = 1.4;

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
  belt: string;
  /** What the floor asks, and what is left of it. */
  trial: string;
  /** Metres between the dark behind and the robot, or null. */
  gap: number | null;
  /** The hero is on the edge: hurt and stronger for it. */
  edge: boolean;
  hushed: boolean;
  /** Stand still: 1 before it begins, 2 while it lasts. */
  lull: 0 | 1 | 2;
}

/** The abyss on this screen: the robot and its light, flares, holes in the floor, and what the dark does to the player. */
export class AbyssView {
  private readonly root = new THREE.Group();
  private readonly own: { dispose(): void }[] = [];
  private bot: Bot | null = null;
  private rail: Rail = [];
  private eyes: Eyes | null = null;
  private belt: Belt = beltOf(1);
  private s = 0;
  private speed = 0;
  private state: AbyssState | null = null;
  private seen = 0;
  private holes: { poi: Poi; mesh: THREE.Mesh; mat: THREE.ShaderMaterial }[] = [];
  private lamps: THREE.PointLight[] = [];
  private fire: THREE.PointLight | null = null;
  /** The master of a belt sheds a light of its own, so that one sees what is coming and by what it is lit. */
  private menace: THREE.PointLight | null = null;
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
  private wall = -1;
  /** Seconds since the hero left the light. */
  private gone = 0;
  private stepT = 0;
  private lull: { warn: number; t: number; dmg: number; hit: number } | null = null;
  private blow: { id: number; t: number } | null = null;
  /** The second life of this floor is still there. */
  private second = true;
  /** Hearts and masters put out in this run. */
  trophies = 0;
  private dread = 0;
  /** Two foes growing together, and the cord between them. */
  private bond: { a: number; b: number; t: number; all: number } | null = null;
  private readonly cord = wait(new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 10, 24, true), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uTime: shared.uTime, uK: { value: 0 } },
    vertexShader: `uniform float uTime, uK; varying vec2 vU; varying float vF; void main(){ vU = uv; vec3 p = position; float mid = sin(uv.y * 3.1416);
      float w = 0.05 + (1.0 - mid) * (0.16 + 0.3 * uK) + 0.05 * uK * sin(uv.y * 30.0 - uTime * 22.0); p.xz *= w;
      p.x += mid * 0.16 * sin(uTime * 9.0 + uv.y * 7.0); p.z += mid * 0.16 * cos(uTime * 7.0 + uv.y * 9.0);
      vec4 mv = modelViewMatrix * vec4(p, 1.0); vF = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz))); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uTime, uK; varying vec2 vU; varying float vF; void main(){ float run = 0.55 + 0.45 * sin(vU.y * 40.0 - uTime * (10.0 + 22.0 * uK));
      gl_FragColor = vec4(mix(vec3(0.62, 0.2, 1.0), vec3(1.0, 0.75, 1.0), uK * run) * (0.6 + 1.5 * uK) * run * (0.35 + 0.65 * vF), 1.0); }`,
  })));

  constructor(private readonly g: Game) {
    this.cord.frustumCulled = false;
    g.view.scene.add(this.root, this.sample, this.cord);
  }

  get here() {
    return this.g.world.level.depth !== undefined;
  }
  get dark() {
    return this.stacks / DARK_MAX;
  }
  /** How much the picture itself should be afraid. */
  get fright() {
    return this.here ? this.dread : 0;
  }
  /** How loud the drums are here: silence between the fights is a part of them. */
  get drums() {
    const a = this.now;
    if (!a) return 0;
    if (a.trial === "chase" && a.st === "walk") return a.wall >= 0 ? 1 : 0.2;
    return a.st === "trap" || a.st === "drill" || a.st === "lair" ? 0.9 : a.hush > 0 ? 0.6 : 0;
  }
  /** The latest word of the host about this floor. */
  get now() {
    return this.here ? this.state : null;
  }

  /** No time to read. */
  get busy() {
    const a = this.now;
    return !a || a.trial === "chase" || a.st === "trap" || a.st === "drill" || a.st === "lair";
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
    this.belt = beltOf(world.level.depth ?? 1);
    const q = QUALITY[this.g.profile.settings.quality];
    this.bot = new Bot(q.shadow ? q.shadow / 4 : 0);
    this.root.add(this.bot.root);
    this.eyes = new Eyes(world, this.belt.eye);
    this.root.add(...this.eyes.objects);
    this.second = true;
    this.wall = -1;
    const p = this.at;
    this.bot.root.position.set(p.x, p.y, p.z);
    this.bot.root.rotation.y = p.yaw;
    for (let i = 0; i < FLARES; i++) {
      const l = new THREE.PointLight(0xff6a4a, 0, FLARE.r * 1.8, 1.2);
      this.lamps.push(l);
      this.root.add(l);
    }
    if (isLair(world.level.depth ?? 1)) {
      this.menace = new THREE.PointLight(new THREE.Color(this.belt.eye).lerp(new THREE.Color(0xffffff), 0.15), 0, 26, 1.3);
      this.root.add(this.menace);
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
    this.eyes?.dispose();
    this.eyes = null;
    this.bond = null;
    this.cord.visible = false;
    this.lull = this.blow = null;
    this.gone = this.dread = 0;
    for (const l of ["bot_hum", "heart_loop", "deep_wall"]) this.g.audio.loop(l, 0);
    for (const o of this.own.splice(0)) o.dispose();
    for (const l of this.lamps) l.dispose();
    this.fire?.dispose();
    this.menace?.dispose();
    this.fire = this.menace = null;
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
    const hushed = (a?.hush ?? 0) > 0;
    const close = this.foes(p, 13);
    this.bot.update(dt, {
      ...p, speed: a?.st === "walk" ? this.speed : 0, light, fuel: a ? a.fuel / this.tank : 1, melting: a?.st === "drill" && a.fuel > 0,
      fear: a?.st === "trap" ? 1 : clamp01(close / 5), hushed,
    });
    if (a?.st === "drill" && a.fuel > 0 && Math.random() < dt * 22) {
      const q = Math.random() * Math.PI * 2;
      const d = 0.6 + Math.random() * 2;
      this.g.fx.burst({ x: p.x + Math.cos(q) * d, y: p.y + 0.15, z: p.z + Math.sin(q) * d }, { n: 1, color: 0xffd080, color2: 0xff4a18, speed: 0.8, up: 3.6, size: 0.16, life: 0.9, gravity: 3 });
    }
    this.haunt(dt, a, p, light);
    this.hearing(dt, a, p, close);
    this.holdStill(dt);
    this.growing(dt);
    if (this.blow && (this.blow.t -= dt) <= 0) this.blow = null;
    const flares = a ? [...a.lights].sort((q, w) => this.far(q) - this.far(w)) : [];
    this.lamps.forEach((l, i) => {
      const f = flares[i];
      if (f) l.position.set(f[0], f[1] + 1.1, f[2]);
      l.intensity = damp(l.intensity, f ? 42 * (0.85 + 0.15 * Math.sin(t * 21 + i)) * clamp01(f[3] / 2) : 0, 9, dt);
    });
    this.camp.visible = a?.st === "rest";
    if (this.menace) {
      const boss = a?.st === "lair" ? [...this.g.enemies.views.values()].find((v) => ENEMIES[v.type].boss) : undefined;
      // It hangs before the chest, so the face is lit from below.
      if (boss) this.menace.position.set(boss.x + Math.sin(boss.yaw) * 3, boss.y + (ENEMIES[boss.type].flying ? -2 : boss.type === "cradle" ? 3.2 : 1.6), boss.z + Math.cos(boss.yaw) * 3);
      this.menace.intensity = damp(this.menace.intensity, boss ? 46 + Math.sin(t * 2.3) * 12 + Math.sin(t * 13) * 3 : 0, 2.5, dt);
    }
    if (this.fire) this.fire.intensity = damp(this.fire.intensity, a?.st === "rest" ? 32 + Math.sin(t * 11) * 4 : 0, 3, dt);
    for (const m of this.coals.values()) m.rotation.y += dt * 1.6;
    this.gone = this.lit ? 0 : this.gone + dt;
    this.burn(dt, light, p);
  }
  private foes(p: V3, r: number) {
    let n = 0;
    for (const v of this.g.enemies.views.values()) if (Math.hypot(v.x - p.x, v.z - p.z) < r) n++;
    return n;
  }

  /** Eyes beyond the light, and the wall of dark that walks behind. */
  private haunt(dt: number, a: AbyssState | null, p: V3, light: number) {
    const { body, view } = this.g;
    this.g.scenery?.setBot(p, light * 0.12);
    const calm = a?.st === "rest" && a.t > 0;
    const hushed = (a?.hush ?? 0) > 0;
    const walks = a?.trial === "chase" && a.wall >= 0 && a.st === "walk";
    if (a && a.wall >= 0) this.wall = this.wall < 0 ? a.wall : damp(this.wall, a.wall + (walks ? 0.6 : 0), 4, dt);
    const at = walks ? botAt(this.g.world, this.rail, this.wall) : null;
    this.eyes?.update(dt, {
      bot: p, light: calm ? light * 0.6 : light, eye: view.camera.position, look: body.look(), wall: at,
      crowd: walks || hushed ? 1 : calm ? 0.12 : a?.st === "lair" ? 0.75 : 0.42 + 0.4 * this.dark,
    });
    if (at && Math.random() < dt * 30) {
      const side = (Math.random() - 0.5) * 22;
      this.g.fx.burst({ x: at.x + Math.cos(at.yaw) * side, y: at.y + Math.random() * 5, z: at.z - Math.sin(at.yaw) * side }, {
        n: 1, color: 0x0a0a10, color2: 0x000000, speed: 1, size: 2.6, grow: 2.4, life: 1.3, drag: 0.6, add: 0, shape: SHAPE.puff, dir: { x: Math.sin(at.yaw) * 6, y: 0.6, z: Math.cos(at.yaw) * 6 },
      });
    }
    const near = at ? clamp01(1 - Math.hypot(at.x - body.p.x, at.z - body.p.z) / 26) : 0;
    this.g.audio.loop("deep_wall", walks ? 0.18 + 0.82 * near : 0, 0.9 + near * 0.2);
    if (near > 0.35) this.g.shake(near * dt * 1.5);
    this.dread = damp(this.dread, Math.max(this.dark, hushed ? 0.55 : 0, near * 0.9, this.behind ? 0.8 : 0), 5, dt);
  }
  /** The hero stands where the walking dark has already been. */
  private get behind() {
    const a = this.state;
    if (a?.trial !== "chase" || a.wall < 0 || a.st !== "walk") return false;
    const b = this.g.body.p;
    let best = Infinity;
    let s = 0;
    for (const q of this.rail) {
      const d = (q.x - b.x) ** 2 + (q.z - b.z) ** 2;
      if (d >= best) continue;
      best = d;
      s = q.s;
    }
    return s < this.wall - 0.5;
  }

  /** What one hears here: his humming, hearts behind the wall, steps that are not one's own. */
  private hearing(dt: number, a: AbyssState | null, p: V3, close: number) {
    const { audio, body, enemies } = this.g;
    const d = Math.hypot(p.x - body.p.x, p.z - body.p.z);
    const sings = a && a.fuel > 0 && a.hush <= 0 && (a.st === "walk" || a.st === "rest") && close === 0 && a.trial !== "chase";
    audio.loop("bot_hum", sings ? 0.34 * clamp01(1 - d / 24) : 0);
    let heart = 0;
    let shadow: EnemyView | null = null;
    for (const v of enemies.views.values()) {
      if (v.type === "heart") heart = Math.max(heart, 1 - Math.hypot(v.x - body.p.x, v.z - body.p.z) / 55);
      if (v.type === "stalker" && a?.st !== "lair") shadow = v;
    }
    audio.loop("heart_loop", clamp01(heart) ** 1.4 * 0.95);
    this.stepT -= dt;
    if (!shadow || this.stepT > 0) return;
    this.stepT = 2.4 + Math.random() * 2.6;
    audio.play("deep_step", { at: shadow, vol: 1, vary: 0.08, reach: 70, echo: 0.6 });
  }

  // ---------------------------------------------------------------- on the edge

  get edge() {
    return this.here && this.g.standing && this.g.hp < this.g.stats.maxHp * EDGE;
  }
  /** Added to the damage of the hero by what the abyss does to them. */
  damage() {
    if (!this.here) return 0;
    const { build, seat } = this.g;
    let m = this.edge ? EDGE_DMG * (build.e_brink ? 2 : 1) : 0;
    if (build.e_dive && !this.lit && this.gone < 4) m += 0.6;
    if (build.e_eater) m += 0.04 * this.stacks;
    if (build.e_pocket) m += 0.09 * (this.state?.coal[seat] ?? 0);
    if (build.e_heart) m += 0.06 * this.trophies;
    return m;
  }
  rate() {
    return this.g.build.e_brink && this.edge ? 1.25 : 1;
  }
  /** How much harder the foes of this floor hit by themselves. */
  get harm() {
    const a = this.now;
    return a ? deepHarm(a.depth) * (WAYS[a.way].harm ?? 1) : 1;
  }
  taken() {
    const b = this.botAt;
    if (!this.g.build.e_back || !b) return 1;
    return Math.hypot(b.x - this.g.body.p.x, b.z - this.g.body.p.z) < 5 ? 0.7 : 1.1;
  }
  /** The dark inside, for whatever feeds on it. */
  get gloom() {
    return this.here ? this.stacks : 0;
  }
  soak(v: number) {
    if (this.here) this.stacks = Math.min(DARK_MAX, this.stacks + v);
  }
  dashed() {
    if (this.g.build.e_dance) this.stacks = Math.max(0, this.stacks - 3);
  }
  /** True when the blow that would have ended the hero did not. */
  survive() {
    if (!this.here || !this.second || !this.g.build.e_second) return false;
    this.second = false;
    return true;
  }
  /** A foe that reels nearby, and is worth a step. */
  reeling(): EnemyView | null {
    if (!this.here) return null;
    const { body, enemies, world } = this.g;
    const look = body.look();
    let best: EnemyView | null = null;
    let score = 0.35;
    for (const v of enemies.views.values()) {
      const def = ENEMIES[v.type];
      if (def.boss || v.type === "heart" || v.hp > REEL || v.state === ES.spawn) continue;
      const x = v.x - body.p.x;
      const z = v.z - body.p.z;
      const y = v.y + (def.flying ? 0 : def.h * 0.5) - body.p.y - 1.4;
      const d = Math.hypot(x, y, z) || 1;
      if (d > FINISH_R) continue;
      const dot = (x * look.x + y * look.y + z * look.z) / d - d * 0.02;
      if (dot < score || !world.clear(body.eyePos(), { x: v.x, y: v.y + (def.flying ? 0 : def.h * 0.5), z: v.z })) continue;
      score = dot;
      best = v;
    }
    return best;
  }
  /** One step and one blow. The health comes back only when the host says that it has landed. */
  private finish(v: EnemyView) {
    const { body, audio, vm } = this.g;
    if (this.blow) return;
    this.blow = { id: v.id, t: BLOW };
    const l = Math.hypot(v.x - body.p.x, v.z - body.p.z) || 1;
    const pull = Math.min(24, l * 4.5);
    body.v.x = ((v.x - body.p.x) / l) * pull;
    body.v.z = ((v.z - body.p.z) / l) * pull;
    body.invuln = Math.max(body.invuln, 0.5);
    vm.swing(0, true, 0.22);
    audio.play("dash", { vol: 0.5, rate: 1.2 });
    this.g.send({ k: "finish", id: v.id });
  }
  /** Something fell. */
  fell(id: number, mine: boolean, elite: boolean, p: V3, boss: boolean) {
    if (!this.here) return;
    const { g } = this;
    if (boss) {
      this.trophy();
      this.lull = null;
    }
    if (!mine) return;
    if (g.build.e_hound && !this.lit) {
      g.heal(g.stats.maxHp * 0.06, true);
      g.body.dashes = Math.min(g.stats.dashes, g.body.dashes + 1);
    }
    if (this.blow?.id !== id) return;
    this.blow = null;
    const gives = g.stats.maxHp * (elite ? BLOOD_ELITE : BLOOD) * g.stats.heal;
    const over = Math.max(0, g.hp + gives - g.stats.maxHp);
    g.heal(g.stats.maxHp * (elite ? BLOOD_ELITE : BLOOD));
    if (g.build.e_debt) g.addShield(over * 1.4, 0.7);
    if (g.build.e_butcher) g.boom(p, 5.5, 120 * g.stats.dmg * (1 + 0.28 * g.stage) * (1 + 0.1 * (this.state?.depth ?? 1)), "none", 9);
    this.stacks = Math.max(0, this.stacks - 2);
    g.slowmo = Math.max(g.slowmo, 0.13);
    g.shake(0.45);
  }
  private trophy() {
    this.trophies++;
    if (this.g.build.e_heart) this.g.recalc();
  }

  // ---------------------------------------------------------------- the lullaby

  sing(m: { warn: number; dur: number; dmg: number }) {
    this.lull = { warn: m.warn, t: m.dur, dmg: m.dmg, hit: 0 };
    this.g.audio.play("deep_lull", { vol: 1 });
    this.g.banner("Тсс", "Замри. Она почти вспомнила", "boss", m.warn + 0.6);
  }
  private holdStill(dt: number) {
    const l = this.lull;
    if (!l) return;
    if (l.warn > 0) {
      l.warn -= dt;
      return;
    }
    l.t -= dt;
    l.hit -= dt;
    const { body } = this.g;
    if (l.t <= 0) {
      this.lull = null;
      return;
    }
    if (l.hit > 0 || !this.g.standing || (Math.hypot(body.v.x, body.v.z) < STIR && (this.g.combat?.fired ?? 0) <= 0)) return;
    l.hit = 0.9;
    this.g.audio.play("deep_lunge", { vol: 0.8, rate: 1.4 });
    this.g.hurt(l.dmg, { x: body.p.x + Math.random() - 0.5, y: body.p.y, z: body.p.z + Math.random() - 0.5 }, 4);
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
    const { behind } = this;
    this.lit = !behind && (Math.hypot(b.x - p.x, b.z - p.z) < light || (this.state?.lights.some((f) => this.far(f) < FLARE.r) ?? false));
    if (!g.standing) {
      this.stacks = 0;
      return;
    }
    this.stacks = this.lit ? Math.max(0, this.stacks - RELIEF * (g.build.e_eater ? 0.5 : 1) * dt) : Math.min(DARK_MAX, this.stacks + GATHER * (behind ? 3 : 1) * dt);
    const heart = this.state?.bot[6] ?? 0;
    if (this.lit && heart && (this.state?.fuel ?? 0) > 0) g.heal(g.stats.maxHp * 0.008 * heart * dt, true);
    if (this.lit) {
      this.warned = false;
      return;
    }
    const still = g.build.e_still && g.body.speed < 0.6 && (g.combat?.fired ?? 0) <= 0;
    const share = still ? 0 : darkBurn(this.stacks, this.state?.depth ?? 1, foulIn(g.build).length) * (behind ? 1.6 : 1);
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

  /** A foreign part has grown into a body, or is about to strike. */
  graft(m: { id: number; i: number; on: boolean }) {
    const { audio, enemies, fx } = this.g;
    const v = enemies.views.get(m.id);
    if (!v) return;
    const def = ENEMIES[v.type];
    const p = { x: v.x, y: v.y + (def.flying ? 0 : def.h * 0.6), z: v.z };
    if (!m.on) {
      enemies.warn(m.id, m.i);
      audio.play("doll_crack", { at: p, reach: 34, vol: 0.55, rate: 0.7, vary: 0.15, gap: 0.15 });
      return;
    }
    audio.play("deep_rise", { at: p, reach: def.boss ? 200 : 80, rate: 0.7 });
    audio.play("deep_bell", { at: p, reach: def.boss ? 200 : 70, vol: 0.8 });
    fx.shell(p, 0.4, def.boss ? 9 : 3.6, 0.6, 0xd58bff);
    fx.burst(p, { n: def.boss ? 70 : 34, color: 0xffd8ff, color2: 0x7a1ac8, speed: def.boss ? 12 : 6, up: 3, size: 0.34, life: 0.8, streak: 1, gravity: 7 });
    if (!def.boss) return;
    this.g.shake(0.8);
    this.g.toast("В него вросло чужое", "bad", "Хозяин слабеет, и в него врастают те, кто пал раньше");
  }
  /** Two of them grow together before your eyes; `t` is zero when it is over. */
  tie(m: { a: number; b: number; t: number }) {
    const { audio, fx } = this.g;
    if (!m.t) {
      this.bond = null;
      this.cord.visible = false;
      return;
    }
    const a = this.g.enemies.views.get(m.a);
    this.bond = { a: m.a, b: m.b, t: m.t, all: m.t };
    if (!a) return;
    audio.play("weaver_thread", { at: a, reach: 90, rate: 0.6 });
    audio.play("deep_whisper", { at: a, reach: 90, vol: 1 });
    fx.shell({ x: a.x, y: a.y + 1, z: a.z }, 3, 0.4, 0.8, 0xd58bff);
    if (this.told < 3) {
      this.told++;
      this.g.toast("Двое срастаются", "bad", "Убейте одного, пока они не стали одним. Второй на миг оцепенеет");
    }
  }
  private told = 0;
  private growing(dt: number) {
    const { bond, cord } = this;
    if (!bond) return;
    bond.t -= dt;
    const a = this.g.enemies.views.get(bond.a);
    const b = this.g.enemies.views.get(bond.b);
    cord.visible = !!a && !!b && bond.t > -1;
    if (!a || !b) return;
    const mid = (v: typeof a) => new THREE.Vector3(v.x, v.y + (ENEMIES[v.type].flying ? 0 : ENEMIES[v.type].h * 0.55), v.z);
    const [p, q] = [mid(a), mid(b)];
    const d = q.clone().sub(p);
    cord.position.copy(p).addScaledVector(d, 0.5);
    // Close together the two bodies hide what is left of it.
    const far = d.length();
    const thick = clamp01((far - 0.8) / 2.5);
    cord.visible &&= thick > 0;
    cord.scale.set(thick, Math.max(0.1, far), thick);
    cord.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    const k = clamp01(1 - bond.t / bond.all);
    cord.material.uniforms.uK.value = k;
    if (Math.random() < dt * (12 + 40 * k)) this.g.fx.burst(p.lerp(q, Math.random()), { n: 1, color: 0xf0c0ff, color2: 0x7a1ac8, speed: 1.4, up: 1, size: 0.2, life: 0.6, spread: 0.4 });
  }

  cue(c: DeepCue, p: V3) {
    const { fx, audio } = this.g;
    const up = { ...p, y: p.y + 1.3 };
    switch (c) {
      case "ambush":
        audio.play("deep_breath", { vol: 1 });
        audio.play("elite_spawn", { at: up, reach: 90 });
        fx.shell(up, 1, 24, 0.9, this.belt.eye);
        this.g.shake(0.6);
        this.g.toast("Они ждали здесь", "bad", `${BOT_NAME} дрожит и не пойдёт дальше, пока вокруг враги`);
        break;
      case "clear":
        audio.play("event_done", { vol: 0.5 });
        this.g.toast("Стало тихо", "good", `${BOT_NAME} снова идёт`);
        break;
      case "drill":
        audio.play("ignite", { at: up, reach: 90, rate: 0.6 });
        audio.play("deep_beat", { vol: 0.9 });
        this.g.toast(`${BOT_NAME} плавит пол`, "gold", "На жар сойдутся все. Держите круг и не давайте огню погаснуть");
        break;
      case "hush":
        audio.play("deep_breath", { vol: 1 });
        this.g.toast("Тишина кончилась", "bad", "Огонь горит вдвое быстрее. Пора вниз");
        break;
      case "sigh":
        audio.play("deep_sigh", { at: up, vol: 1, reach: 90 });
        fx.shell(up, 3, 0.4, 1.4, 0xffd9a0);
        break;
      case "snuff":
        audio.play("deep_snuff", { vol: 1 });
        fx.burst(up, { n: 30, color: 0x2a2a34, color2: 0x000000, speed: 5, up: 1, size: 1.2, grow: 2, life: 1.2, drag: 2, add: 0, shape: SHAPE.puff });
        this.g.shake(0.5);
        break;
      case "sniff":
        audio.play("deep_sniff", { at: p, reach: 45, vary: 0.12, gap: 0.6 });
        break;
      case "slap":
        audio.play("deep_slap", { at: p, reach: 70, vary: 0.12, gap: 0.08 });
        this.g.shakeAt(p, 0.45);
        fx.burst({ ...p, y: p.y + 0.2 }, { n: 12, color: 0x8a7ab8, color2: 0x20183a, speed: 6, up: 1, size: 0.6, grow: 1.4, life: 0.6, drag: 4, add: 0, shape: SHAPE.puff });
        break;
      case "slip":
        audio.play("deep_slip", { at: p, reach: 90 });
        fx.burst(p, { n: 26, color: 0x16161c, color2: 0x000000, speed: 4, up: 1, size: 1.3, grow: 1.6, life: 0.9, drag: 3, add: 0, spread: 1.6, shape: SHAPE.puff });
        break;
      case "lunge":
        audio.play("deep_lunge", { at: p, reach: 110, vol: 1 });
        break;
      case "hunter":
        audio.play("deep_step", { vol: 1 });
        this.g.later(1.6, () => this.g.audio.play("deep_breath", { vol: 1 }));
        this.g.toast("Шагов больше, чем вас", "bad", "Он ждёт за краем света. Не отставайте от Крохи");
        break;
      case "prize":
        this.g.toast("Шаги стихли", "gold", "Он оставил то, что нёс за вами");
        this.g.prize();
        break;
      case "hold":
        audio.play("deep_beat", { vol: 1 });
        this.g.toast(`${BOT_NAME} слышит стук и не идёт`, "bad", "Сердце бьётся в стороне, в темноте. Разбейте его");
        break;
      case "heart":
        audio.play("deep_heart_die", { at: p, reach: 200, vol: 1 });
        fx.shell(p, 1, 20, 1.1, 0x9ff0ff);
        fx.burst(p, { n: 60, color: 0xffffff, color2: 0x35e6ff, speed: 12, up: 4, size: 0.4, life: 1, streak: 1, gravity: 6 });
        this.g.shakeAt(p, 1);
        this.g.addSparks(15);
        this.trophy();
        this.g.toast("Стук оборвался", "good", "Здесь ненадолго стало светло");
        break;
      case "rise":
        audio.play("deep_rise", { at: p, reach: 60, vary: 0.1, gap: 0.2 });
        fx.shell(p, 2.4, 0.3, 0.6, 0xffc27a);
        fx.burst(p, { n: 18, color: 0xffe0b0, color2: 0xc07a3a, speed: 1.2, up: 3, size: 0.24, life: 0.9, spread: 1.2 });
        break;
      case "finish":
        audio.play("deep_finish", { at: p, vary: 0.08 });
        fx.burst(p, { n: 34, color: 0xfff4d8, color2: 0xff6a2e, speed: 10, up: 3, size: 0.32, life: 0.6, streak: 1, gravity: 8 });
        fx.shell(p, 0.4, 4.5, 0.35, 0xffc070);
        break;
      case "wall":
        break;
      case "coal":
        audio.play("pickup_spark", { at: p, rate: 0.7 });
        fx.burst(p, { n: 8, color: 0xffd070, color2: 0xff5a1e, speed: 4, up: 2, size: 0.18, life: 0.4, streak: 1 });
        break;
      case "feed":
        audio.play("ignite", { at: up });
        fx.burst(up, { n: 34, color: 0xfff0c0, color2: 0xff7a2a, speed: 6, up: 5, size: 0.3, life: 0.8, gravity: 4, streak: 1 });
        fx.shell(up, 0.4, 7, 0.6, 0xffb45c);
        this.bot?.cheer();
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
    const weak = this.reeling();
    if (weak) return { key: `x${weak.id}`, text: "Добить", hold: 0.01, run: () => this.finish(weak) };
    if (!a || !this.nearBot(b)) return null;
    const coal = a.coal[this.g.seat] ?? 0;
    if (coal > 0 && a.fuel < this.tank - 6) return { key: "feed", text: `Накормить Кроху. Уголь: ${coal}`, hold: 0.25, run: () => this.g.send({ k: "feed" }) };
    return { key: "bot", text: `${BOT_NAME}: подлатать и улучшить`, hold: 0.25, run: () => this.g.openBot() };
  }

  /** Where the hearts are is heard, and seen on the edge of the view while the robot waits. */
  private hearts(): Marker[] {
    if (this.state?.st !== "hold") return [];
    const b = this.at;
    let best: EnemyView | null = null;
    for (const v of this.g.enemies.views.values()) if (v.type === "heart" && (!best || Math.hypot(v.x - b.x, v.z - b.z) < Math.hypot(best.x - b.x, best.z - b.z))) best = v;
    return best ? [{ p: { x: best.x, y: best.y + 3.4, z: best.z }, label: "Сердце тьмы", color: "#6fe9ff", icon: "goal", clampEdge: true }] : [];
  }

  markers(): Marker[] {
    const b = this.botAt;
    if (!b || !this.state) return [];
    const k = this.state.fuel / this.tank;
    return [{ p: { x: b.x, y: b.y + 2.3, z: b.z }, label: k < 0.25 ? "Гасну!" : BOT_NAME, color: k < 0.25 ? "#ff5c6a" : "#ffc46a", icon: "bot", clampEdge: true, progress: k }, ...this.hearts()];
  }

  objective(): string {
    const a = this.state;
    if (!a) return "Идите за светом";
    if (a.fuel <= 0) return `${BOT_NAME} погас. Найдите уголь и накормите его`;
    switch (a.st) {
      case "walk":
        if (a.trial === "chase") return `Тьма идёт следом. До конца хода ${Math.max(0, Math.round((this.rail.at(-1)?.s ?? 0) - this.s))} м`;
        return `Идите за Крохой: ещё ${Math.max(0, Math.round((this.rail.at(-1)?.s ?? 0) - this.s))} м`;
      case "trap": return "Засада: перебейте всех у света";
      case "hold": return `Сердце бьётся в темноте. Осталось: ${a.left}`;
      case "drill": return `${BOT_NAME} плавит пол: ${Math.ceil(a.t)}`;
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
      brass: a.brass, dark: this.dark, lit: this.lit, belt: this.belt.name, trial: a.trial ? TRIAL[a.trial].name : "Логово",
      gap: a.trial === "chase" && a.wall >= 0 && a.st === "walk" ? Math.max(0, Math.round(this.s - this.wall)) : null, edge: this.edge, hushed: a.hush > 0,
      lull: !this.lull ? 0 : this.lull.warn > 0 ? 1 : 2,
    };
  }

  dispose() {
    this.clear();
    this.coalGeo.dispose();
    this.coalMat.dispose();
    this.holeGeo.dispose();
    leave(this.sample);
    leave(this.cord);
    this.cord.geometry.dispose();
    this.cord.material.dispose();
    this.g.view.scene.remove(this.root, this.sample, this.cord);
  }
}
