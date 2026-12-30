import * as THREE from "three";
import { assertNever, clamp01, damp, type V3 } from "../core/util";
import { RULES } from "../data/levels";
import { QUEST_INFO, type Quest } from "../data/story";
import type { Game } from "../game";
import { staticMesh } from "../render/assets";
import { SHAPE } from "../render/fx";
import { shared, stylize } from "../render/materials";
import { surfaces } from "../render/surface";
import { leave, wait } from "../render/wings";
import { Eye, Water } from "../render/water";
import type { Cue, HudState, QuestState } from "../sim/protocol";
import { GAZE, tideLevel, type Power } from "../world/power";
import { VENT_R } from "../world/world";

/** Share of health the gaze burns twice a second. */
const BURN = 0.05;
const DUEL_R = 11;
/** How much faster people run on a road. */
const ROAD = 0.3;
const FORGE_R = 24;

export interface PowerUi {
  name: string;
  text: string;
  /** How far the present stage has run, 0 to 1. */
  k: number;
  tone: "warn" | "act" | "danger";
}

/** What an island does to its guests on this screen: water, steam, the gaze, and the errands taken here. */
export class IslandView {
  private readonly root = new THREE.Group();
  private water: Water | null = null;
  private eye: Eye | null = null;
  private power: Power = { on: 0, t: 99 };
  private quest: QuestState | null = null;
  private meshes: THREE.Mesh[] = [];
  private circle: THREE.Mesh | null = null;
  private readonly spots: V3[] = [];
  private readonly blown: number[] = [];
  private readonly warned: number[] = [];
  private level = -99;
  private wet = false;
  private seen = false;
  private lookT = 0;
  private burnT = 0;
  private samples: THREE.Mesh[] = [];
  private beat = 0;
  private ticks = 0;
  private tossed = 0;
  private known = false;
  private road = 0;

  constructor(private readonly g: Game) {
    g.view.scene.add(this.root);
  }

  /** Things of errands are made and thrown away many times, so one of each stays behind for its shader. Needs the models. */
  prepare() {
    this.samples = [wait(this.thing("valve", 1)), wait(new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 8, 1, true), this.ringLook(1, 0)))];
    this.meshes = [];
    this.g.view.scene.add(...this.samples);
  }

  load() {
    this.clear();
    const kind = this.g.world.rule;
    if (kind === "tide") {
      this.water = new Water(this.g.world);
      this.root.add(this.water.mesh);
    } else if (kind === "gaze") {
      this.eye = new Eye();
      this.root.add(this.eye.mesh);
    }
    this.power = { on: 0, t: 99 };
    this.level = -99;
    this.known = this.wet = this.seen = false;
    this.blown.length = this.warned.length = 0;
  }

  clear() {
    this.drop();
    this.water?.dispose();
    this.eye?.dispose();
    this.root.clear();
    this.water = this.eye = null;
    this.g.audio.loop("gaze_loop", 0);
  }

  get inWater() {
    return this.wet;
  }

  // ---------------------------------------------------------------- news from the host

  hud(m: HudState) {
    this.turn(m.power);
    this.quest = m.quest;
  }

  private turn(p: Power) {
    const was = this.power.on;
    this.power = { ...p };
    if (was === p.on) return;
    const { g } = this;
    const kind = g.world.rule;
    const info = g.world.biome.power;
    if (kind === "geysers") return;
    if (p.on === 1) {
      g.audio.play(kind === "tide" ? "tide_rise" : "gaze_warn");
      g.toast(info.warn, kind === "gaze" ? "bad" : "info", info.act);
      this.meet();
    } else if (p.on === 0) g.audio.play(kind === "tide" ? "tide_fall" : "gaze_end");
    else if (kind === "gaze") {
      g.audio.play("gaze_end", { rate: 0.7, vol: 0.8 });
      g.shake(0.35);
    }
  }

  private meet() {
    if (this.known) return;
    this.known = true;
    this.g.voice.say("power", undefined, RULES.indexOf(this.g.world.level.rule));
  }

  start(q: Quest, id: number) {
    const { g } = this;
    this.drop();
    g.audio.play("event_start");
    const info = QUEST_INFO[q];
    g.toast(info.name, "gold", info.todo);
    g.voice.say("quest", q);
    const poi = g.world.pois[id];
    if (poi) g.fx.shell({ x: poi.x, y: poi.y + 1.4, z: poi.z }, 0.5, 12, 0.9, 0xffd98a);
  }

  end(q: Quest, id: number, win: boolean) {
    const { g } = this;
    this.drop();
    this.quest = null;
    g.audio.play(win ? "event_done" : "event_fail");
    g.voice.say(win ? "questDone" : "questFail");
    const poi = g.world.pois[id];
    const p = poi ? { x: poi.x, y: poi.y + 1.5, z: poi.z } : g.body.p;
    if (win) {
      g.fx.shell(p, 1, 26, 1.1, 0xffd98a);
      g.fx.burst(p, { n: 60, color: 0xfff4d0, color2: 0xffa040, speed: 15, up: 6, size: 0.4, life: 1.2, streak: 1, gravity: 8 });
    }
  }

  cue(c: Cue, p: V3) {
    const { fx, audio } = this.g;
    const spark = (color: number, n = 14) => fx.burst(p, { n, color: 0xffffff, color2: color, speed: 7, up: 2, size: 0.24, life: 0.5, streak: 1 });
    switch (c) {
      case "charge": audio.play("crab_charge", { at: p }); break;
      case "rev": audio.play("cog_rev", { at: p }); break;
      case "bounce":
        audio.play("cog_bounce", { at: p });
        spark(0xffc060);
        this.g.shakeAt(p, 0.25);
        break;
      case "crash":
        audio.play("cog_bounce", { at: p, rate: 0.75 });
        spark(0xffe0a0, 22);
        fx.burst(p, { n: 9, color: 0xb8aea4, speed: 5, size: 0.8, grow: 2, life: 0.7, drag: 3, add: 0, shape: SHAPE.puff });
        this.g.shakeAt(p, 0.5);
        break;
      case "scream": audio.play("doll_scream", { at: p, vary: 0.12 }); break;
      case "crack": audio.play("doll_crack", { at: p, vary: 0.15 }); break;
      case "thread": audio.play("weaver_thread", { at: p }); break;
      case "throw": audio.play("brute_throw", { at: p }); break;
      case "unward":
        audio.play("shield_break", { at: p, vol: 0.8 });
        fx.shell(p, 1.2, 3.4, 0.35, 0xb98cff);
        break;
      case "elite": audio.play("elite_spawn", { at: p, reach: 80, vol: 0.8, gap: 0.5 }); break;
      case "pearl":
        audio.play("pearl", { at: p, rate: 1 + 0.06 * (this.quest?.n ?? 0), vary: 0 });
        spark(0x9affe0, 24);
        fx.shell(p, 0.3, 3, 0.4, 0x9affe0);
        break;
      case "valve":
        audio.play("valve", { at: p });
        fx.burst(p, { n: 16, color: 0xffffff, color2: 0xffd0a0, speed: 6, up: 5, size: 0.6, grow: 2, life: 0.8, drag: 2, add: 0.2, shape: SHAPE.puff });
        break;
      case "forge":
        audio.play("forge_hit", { at: p, rate: 0.9 + 0.35 * clamp01((this.quest?.n ?? 0) / Math.max(1, this.quest?.max ?? 1)), vary: 0.02 });
        spark(0xff8a3c, 26);
        fx.light(p, 0xff9a40, 60, 0.35);
        break;
      case "bow":
        audio.play("duel_hit", { at: p, rate: 0.7 });
        fx.shell(p, 0.5, DUEL_R, 0.8, 0xa884ff);
        break;
      case "bell": {
        // Every clock has a voice of its own, low to high around the circle.
        const i = this.quest?.pts.findIndex((q) => Math.hypot(q[0] - p.x, q[2] - p.z) < 1) ?? 0;
        audio.play("ringer_bell", { at: p, rate: [0.8, 0.9, 1.01, 1.2, 1.35][Math.max(0, i)], vary: 0, reach: 60 });
        spark(0xffe08a, 18);
        fx.shell(p, 0.4, 4, 0.5, 0xffe08a);
        fx.light(p, 0xffe08a, 60, 0.45);
        break;
      }
      case "wrong":
        audio.play("denied", { at: p, reach: 60 });
        spark(0xff5a6a, 18);
        break;
      case "lantern":
        audio.play("ignite", { at: p, rate: 1 + 0.05 * (this.quest?.n ?? 0), vary: 0 });
        spark(0xffc060, 30);
        fx.shell(p, 0.4, 6, 0.5, 0xffc060);
        break;
      case "track":
        audio.play("shard_break", { at: p, vol: 0.9 });
        fx.shell(p, 0.5, 14, 0.8, 0xff5a7a);
        break;
      case "ambush":
      case "clear":
      case "drill":
      case "hush":
      case "coal":
      case "feed":
      case "tune":
      case "flare":
      case "zap":
      case "sniff":
      case "slap":
      case "slip":
      case "lunge":
      case "snuff":
      case "sigh":
      case "heart":
      case "hold":
      case "rise":
      case "finish":
      case "wall":
      case "hunter":
      case "prize":
        this.g.abyss.cue(c, p);
        break;
      default:
        assertNever(c);
    }
  }

  // ---------------------------------------------------------------- frame

  update(dt: number) {
    this.power.t = Math.max(0, this.power.t - dt);
    this.beat -= dt;
    const beat = this.beat <= 0;
    if (beat) this.beat = 0.08;
    // Counted anew every frame, for the dead as well.
    this.g.body.footing = 1;
    const kind = this.g.world.rule;
    switch (kind) {
      case "tide": this.tide(dt); break;
      case "geysers": this.geysers(beat, dt); break;
      case "gaze": this.gaze(dt); break;
      case null: break;
      default: assertNever(kind);
    }
    this.errand(dt, beat);
    this.stride(dt);
  }

  /** Running along a trodden road is faster: a wide island must not turn into a long walk. */
  private stride(dt: number) {
    const { body, world } = this.g;
    const on = body.grounded && !this.wet && world.onTrail(body.p.x, body.p.z);
    this.road = damp(this.road, on ? 1 : 0, on ? 1.6 : 0.8, dt);
    body.footing *= 1 + ROAD * this.road;
  }

  private tide(dt: number) {
    const { g } = this;
    if (!this.water) return;
    const { body, fx, audio } = g;
    const goal = tideLevel(g.world, this.power);
    this.level = Math.abs(goal - this.level) > 20 ? goal : damp(this.level, goal, 5, dt);
    this.water.mesh.position.y = this.level;
    this.water.mesh.visible = this.level > g.world.tideY - 14.5;
    const deep = this.level - body.p.y;
    const wet = deep > 0.3 && g.world.height(body.p.x, body.p.z) > -10;
    if (wet !== this.wet && (Math.abs(body.v.y) > 2 || body.speed > 3)) {
      audio.play(Math.random() < 0.5 ? "splash_1" : "splash_2", { vol: wet ? 0.8 : 0.4 });
      fx.burst({ x: body.p.x, y: this.level, z: body.p.z }, { n: wet ? 26 : 12, color: 0xffffff, color2: 0xa8ffe8, speed: 4, up: 5, size: 0.16, life: 0.7, gravity: 14 });
    }
    this.wet = wet;
    if (!wet) return;
    if (body.dashT <= 0 && body.lungeT <= 0) body.footing *= 0.76;
    // Water carries spells: they come back twice as fast.
    for (const s of g.combat?.spells ?? []) s.cd = Math.max(0, s.cd - dt);
    if (body.speed > 4 && Math.random() < dt * 22) {
      fx.burst({ x: body.p.x, y: this.level + 0.05, z: body.p.z }, { n: 2, color: 0xffffff, color2: 0x9fffe6, speed: 1.6, up: 1.6, size: 0.12, life: 0.5, gravity: 9 });
    }
  }

  private geysers(beat: boolean, dt: number) {
    const { g } = this;
    const { fx, audio, body, world } = g;
    this.tossed -= dt;
    world.vents.forEach((v, i) => {
      const d = Math.hypot(v.x - body.p.x, v.z - body.p.z);
      if (d > 75) return;
      const { on, k, n } = world.vent(v, g.simTime);
      const p = { x: v.x, y: v.y + 0.3, z: v.z };
      if (on === 1) {
        if (this.warned[i] !== n) {
          this.warned[i] = n;
          audio.play("geyser_warn", { at: p, reach: 40, gap: 0.2 });
        }
        if (beat) fx.burst(p, { n: 2, color: 0xffe8c0, color2: 0xff9a5a, speed: 0.6, up: 1 + 4 * k, size: 0.6, grow: 2, life: 0.7, spread: 1.4, add: 0.2, shape: SHAPE.puff });
      } else if (on === 2) {
        if (this.blown[i] !== n) {
          this.blown[i] = n;
          audio.play("geyser", { at: p, reach: 55, gap: 0.12, vary: 0.1 });
          fx.shell(p, 0.5, 4, 0.4, 0xffd0a0);
          g.shakeAt(p, 0.3);
          if (d < 22) this.meet();
        }
        if (beat) {
          fx.burst(p, { n: 6, color: 0xffffff, color2: 0xffb488, speed: 1.6, up: 26, size: 1, grow: 2.6, life: 0.65, drag: 1.4, spread: 1.2, add: 0.12, shape: SHAPE.puff });
          fx.burst(p, { n: 3, color: 0xffffff, color2: 0xffc890, speed: 3, up: 22, size: 0.12, life: 0.9, gravity: 18 });
        }
        if (d < VENT_R && this.tossed <= 0 && body.p.y - v.y < 3 && body.p.y - v.y > -1 && !body.hook) {
          this.tossed = 0.9;
          body.p.y += 0.25;
          body.v.y = 23.5;
          body.grounded = body.sliding = false;
          body.pound = null;
          body.jumpsLeft = Math.max(body.jumpsLeft, 1);
          audio.play("jumppad", { vol: 0.8, rate: 0.85 });
          g.shake(0.25);
        }
      } else if (beat && d < 40 && Math.random() < 0.12) fx.burst(p, { n: 1, color: 0xffe0c0, speed: 0.2, up: 1.1, size: 0.5, grow: 1.4, life: 1.2, add: 0.1, shape: SHAPE.puff });
    });
  }

  private gaze(dt: number) {
    const { g } = this;
    const { body, world, audio, fx } = g;
    if (!this.eye) return;
    const on = this.power.on;
    this.eye.open = damp(this.eye.open, on === 2 ? 1 : on === 1 ? 0.16 : 0, on === 2 ? 7 : 2.5, dt);
    this.eye.update(g.view.camera.position, GAZE);
    audio.loop("gaze_loop", on === 2 ? (this.seen ? 0.9 : 0.45) : 0);
    if (on === 0) {
      this.seen = false;
      return;
    }
    this.lookT -= dt;
    if (this.lookT <= 0) {
      this.lookT = 0.1;
      const eye = body.eyePos();
      this.seen = !g.inDome && world.clear(eye, { x: eye.x + GAZE.x * 60, y: eye.y + GAZE.y * 60, z: eye.z + GAZE.z * 60 });
    }
    if (on !== 2 || !this.seen) return;
    this.burnT -= dt;
    if (Math.random() < dt * 40) {
      const eye = body.eyePos();
      const s = { x: eye.x + (Math.random() - 0.5) * 9, y: eye.y + Math.random() * 3, z: eye.z + (Math.random() - 0.5) * 9 };
      fx.beam({ x: s.x + GAZE.x * 26, y: s.y + GAZE.y * 26, z: s.z + GAZE.z * 26 }, s, 0xff9af0, 0.035, 0.18);
    }
    if (this.burnT > 0) return;
    this.burnT = 0.5;
    g.chip(g.stats.maxHp * BURN);
  }

  // ---------------------------------------------------------------- errands

  private drop() {
    for (const m of [...this.meshes, ...(this.circle ? [this.circle] : [])]) {
      this.root.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.meshes = [];
    this.circle = null;
    this.spots.length = 0;
    this.ticks = 0;
  }

  private thing(model: string, s: number) {
    const { geometry, map } = staticMesh(model);
    const m = new THREE.Mesh(geometry, stylize(new THREE.MeshStandardMaterial({ map, roughness: 0.7 }), { glow: 1.6, rim: 0.7 }));
    m.scale.setScalar(s);
    this.root.add(m);
    this.meshes.push(m);
    return m;
  }

  private ringLook(r: number, color: number) {
    return new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uC: { value: new THREE.Color(color) }, uTime: shared.uTime, uMist: surfaces.uMist, uLong: { value: Math.round(r * 0.7) } },
      vertexShader: "varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      // A thin bright line on the ground and a curtain of light over it that frays upwards.
      fragmentShader: `varying vec2 vU; uniform vec3 uC; uniform float uTime, uLong; uniform sampler2D uMist;
        void main(){
          float h = max(vU.y * 2.0 - 1.0, 0.0);
          float n = texture2D(uMist, vec2(vU.x * uLong, vU.y * 0.16 - uTime * 0.05)).x;
          float line = 1.0 - smoothstep(0.012, 0.05, abs(vU.y - 0.53));
          float veil = smoothstep(h * 0.9, h * 0.9 + 0.35, n) * (1.0 - h) * (1.0 - h) * step(0.5, vU.y);
          float a = line * 0.9 + veil * 0.5;
          gl_FragColor = vec4(uC * a, a);
        }`,
    });
  }
  private ringAt(p: readonly number[], r: number, color: number) {
    const g = new THREE.CylinderGeometry(r, r, 2.4, 96, 1, true);
    // The band follows the ground, so it reads on a slope too.
    const at = g.getAttribute("position");
    for (let i = 0; i < at.count; i++) at.setY(i, at.getY(i) + this.g.world.height(p[0] + at.getX(i), p[2] + at.getZ(i)));
    this.circle = new THREE.Mesh(g, this.ringLook(r, color));
    this.circle.position.set(p[0], 0, p[2]);
    this.circle.frustumCulled = false;
    this.root.add(this.circle);
  }

  private errand(dt: number, beat: boolean) {
    const q = this.quest;
    if (!q) {
      if (this.meshes.length || this.circle) this.drop();
      return;
    }
    const { g } = this;
    const { fx, audio } = g;
    q.t = Math.max(0, q.t - dt);
    const left = Math.ceil(q.t);
    if (left <= 10 && left > 0 && left !== this.ticks) audio.play("event_tick", { vol: 0.6, rate: 1 + (10 - left) * 0.03, vary: 0 });
    this.ticks = left;
    switch (q.q) {
      case "fireflies": {
        const [s, end] = q.pts;
        const at = (this.spots[0] ??= { x: s[0], y: s[1], z: s[2] });
        at.x = damp(at.x, s[0], 5, dt);
        at.y = damp(at.y, s[1], 5, dt);
        at.z = damp(at.z, s[2], 5, dt);
        if (!beat) break;
        const n = 1 + Math.round(4 * s[3]);
        for (let i = 0; i < n; i++) {
          const a = Math.random() * 6.28;
          const r = 0.4 + Math.random() * 1.6;
          fx.burst({ x: at.x + Math.cos(a) * r, y: at.y + (Math.random() - 0.5) * 1.8, z: at.z + Math.sin(a) * r }, { n: 1, color: 0xffffff, color2: s[3] > 0.35 ? 0xc8ff7a : 0xff8a5a, speed: 0.9, size: 0.3, life: 0.7, shape: SHAPE.glint });
        }
        fx.light(at, 0xc8ff7a, 26 * s[3] + 6, 0.12);
        fx.beam({ x: end[0], y: end[1], z: end[2] }, { x: end[0], y: end[1] + 34, z: end[2] }, 0xc8ff7a, 0.5, 0.12);
        break;
      }
      case "pearls":
        if (!this.meshes.length) for (let i = 0; i < q.pts.length; i++) this.thing("shellbig", 0.3);
        q.pts.forEach((p, i) => {
          const m = this.meshes[i];
          if (!m) return;
          m.visible = p[3] < 1;
          m.position.set(p[0], p[1] + 0.35 + Math.sin(g.simTime * 2.4 + i) * 0.12, p[2]);
          m.rotation.y += dt * 1.2;
          if (beat && p[3] < 1) {
            fx.beam({ x: p[0], y: p[1], z: p[2] }, { x: p[0], y: p[1] + 14, z: p[2] }, 0x9affe0, 0.22, 0.12);
            if (Math.random() < 0.35) fx.burst({ x: p[0], y: p[1] + 1, z: p[2] }, { n: 1, color: 0xffffff, color2: 0x9affe0, speed: 0.8, up: 1.4, size: 0.24, life: 0.8, shape: SHAPE.glint });
          }
        });
        break;
      case "valves":
        if (!this.meshes.length) for (let i = 0; i < q.pts.length; i++) this.thing("valve", 1.25);
        q.pts.forEach((p, i) => {
          const m = this.meshes[i];
          if (!m) return;
          m.position.set(p[0], p[1], p[2]);
          if (!beat || p[3] >= 1) return;
          fx.beam({ x: p[0], y: p[1] + 1, z: p[2] }, { x: p[0], y: p[1] + 16, z: p[2] }, p[3] > 0 ? 0xffe08a : 0xff8a5a, 0.24, 0.12);
          fx.burst({ x: p[0], y: p[1] + 1.4, z: p[2] }, { n: 1, color: 0xffffff, color2: 0xffb488, speed: 2, up: 4.5 * (1 - p[3]), size: 0.5, grow: 2, life: 0.6, add: 0.15, shape: SHAPE.puff });
        });
        break;
      case "forge":
        if (!this.circle) this.ringAt(q.pts[0], FORGE_R, 0xff8a3c);
        if (beat) {
          const [x, y, z] = q.pts[0];
          fx.burst({ x, y: y + 1.3, z }, { n: 1 + Math.round((3 * q.n) / q.max), color: 0xffe0a0, color2: 0xff6a1e, speed: 1.2, up: 3.4, size: 0.2, life: 0.9, gravity: -1.5 });
          fx.light({ x, y: y + 1.8, z }, 0xff8a3c, 14 + (40 * q.n) / q.max, 0.12);
        }
        break;
      case "anchors":
        if (beat) {
          for (const p of q.pts) if (p[3] < 1) fx.beam({ x: p[0], y: p[1] + 2.6, z: p[2] }, { x: p[0] + GAZE.x * 90, y: p[1] + GAZE.y * 90, z: p[2] + GAZE.z * 90 }, 0xb98cff, 0.16, 0.12);
        }
        break;
      case "duel":
        if (!this.circle) this.ringAt(q.pts[0], DUEL_R, 0xa884ff);
        break;
      case "race": {
        if (!this.meshes.length) for (let i = 0; i < q.pts.length; i++) this.thing("lamp", 0.9);
        const next = q.pts.findIndex((p) => p[3] < 1);
        q.pts.forEach((p, i) => {
          this.meshes[i]?.position.set(p[0], p[1], p[2]);
          if (!beat || i > next + 1) return;
          if (p[3] >= 1) fx.burst({ x: p[0], y: p[1] + 3.3, z: p[2] }, { n: 1, color: 0xfff0c0, color2: 0xffa040, speed: 0.6, up: 1.6, size: 0.3, life: 0.7, shape: SHAPE.glint });
          else fx.beam({ x: p[0], y: p[1] + 3, z: p[2] }, { x: p[0], y: p[1] + 46, z: p[2] }, 0xffc060, i === next ? 0.6 : 0.14, 0.12);
        });
        if (beat && next >= 0) fx.light({ x: q.pts[next][0], y: q.pts[next][1] + 3.2, z: q.pts[next][2] }, 0xffb050, 30, 0.12);
        break;
      }
      case "bells":
        if (!this.meshes.length) for (let i = 0; i < q.pts.length; i++) this.thing("clock", 0.36);
        q.pts.forEach((p, i) => {
          const m = this.meshes[i];
          if (!m) return;
          m.position.set(p[0], p[1] + p[3] * 0.25, p[2]);
          m.rotation.z = Math.sin(g.simTime * 26) * 0.07 * p[3];
          const poi = g.world.pois[q.id];
          if (poi) m.rotation.y = Math.atan2(poi.x - p[0], poi.z - p[2]);
          if (beat && p[3] > 0.2) fx.beam({ x: p[0], y: p[1] + 2, z: p[2] }, { x: p[0], y: p[1] + 12, z: p[2] }, 0xffe08a, 0.5 * p[3], 0.12);
        });
        break;
      case "hunt": {
        const lair = q.pts.find((p) => p[3] < 1);
        if (!beat || !lair) break;
        fx.beam({ x: lair[0], y: lair[1], z: lair[2] }, { x: lair[0], y: lair[1] + 52, z: lair[2] }, 0xff5a7a, 0.5, 0.12);
        fx.burst({ x: lair[0], y: lair[1] + 0.6, z: lair[2] }, { n: 2, color: 0x6a2a5a, color2: 0xff5a7a, speed: 1.6, up: 2.4, size: 0.8, grow: 2, life: 1, spread: 2, add: 0.2, shape: SHAPE.puff });
        break;
      }
      case "star": {
        const p = q.pts[0];
        if (!this.meshes.length) this.thing("crystal", 0.75);
        if (!this.circle) this.ringAt(p, 6, 0xffe9a0);
        const m = this.meshes[0];
        m?.position.set(p[0], p[1] + 0.3 + Math.sin(g.simTime * 3) * 0.12, p[2]);
        if (m) m.rotation.y += dt * (0.6 + 3 * p[3]);
        if (!beat) break;
        fx.beam({ x: p[0], y: p[1] + 1, z: p[2] }, { x: p[0] + 9, y: p[1] + 80, z: p[2] - 6 }, 0xffe9a0, 0.35 + 0.4 * p[3], 0.12);
        fx.light({ x: p[0], y: p[1] + 1.6, z: p[2] }, 0xffe9a0, 24 + 50 * p[3], 0.12);
        fx.burst({ x: p[0], y: p[1] + 1.2, z: p[2] }, { n: 1 + Math.round(3 * p[3]), color: 0xffffff, color2: 0xffd98a, speed: 1.4, up: 2.2, size: 0.26, life: 0.9, shape: SHAPE.glint });
        break;
      }
      default:
        assertNever(q.q);
    }
  }

  // ---------------------------------------------------------------- for the interface

  /** Points of the present errand still worth going to. */
  goals(): { p: V3; k: number }[] {
    const q = this.quest;
    if (!q) return [];
    switch (q.q) {
      case "fireflies": {
        const s = this.spots[0];
        const end = q.pts[1];
        return [...(s ? [{ p: { ...s }, k: q.pts[0][3] }] : []), { p: { x: end[0], y: end[1], z: end[2] }, k: 0 }];
      }
      case "pearls":
      case "valves":
      case "anchors":
        return q.pts.filter((p) => p[3] < 1).map((p) => ({ p: { x: p[0], y: p[1], z: p[2] }, k: p[3] }));
      case "race":
      case "hunt": {
        const next = q.pts.find((p) => p[3] < 1);
        return next ? [{ p: { x: next[0], y: next[1] + 1, z: next[2] }, k: 0 }] : [];
      }
      case "bells":
        return [];
      case "star":
        return q.pts.map((p) => ({ p: { x: p[0], y: p[1], z: p[2] }, k: p[3] }));
      case "forge":
      case "duel":
        return q.pts.map((p) => ({ p: { x: p[0], y: p[1], z: p[2] }, k: 0 }));
      default:
        return assertNever(q.q);
    }
  }

  questUi() {
    const q = this.quest;
    if (!q) return null;
    const info = QUEST_INFO[q.q];
    const count = q.q === "fireflies" ? `Рой ${Math.round(q.n)}%` : q.q === "duel" ? "" : q.q === "star" ? `Тепло ${Math.round((100 * q.n) / q.max)}%` : `${Math.floor(q.n)} из ${q.max}`;
    return { name: info.name, todo: info.todo, count, k: clamp01(q.n / Math.max(1, q.max)), t: Math.ceil(q.t) };
  }

  powerUi(): PowerUi | null {
    const { on, t } = this.power;
    const kind = this.g.world.rule;
    if (kind === "geysers" || kind === null || on === 0) return null;
    const info = this.g.world.biome.power;
    const k = clamp01(t / (on === 1 ? 5 : kind === "tide" ? 20 : 6.5));
    if (kind === "tide") return { name: info.name, text: on === 1 ? info.warn : this.wet ? "Ты в воде: заклинания готовятся вдвое быстрее" : info.act, k, tone: on === 1 ? "warn" : "act" };
    return { name: info.name, text: this.seen ? (on === 1 ? "Небо видит тебя. Уйди за камень" : "Оно смотрит на тебя! Уйди за камень") : "Ты в укрытии", k, tone: this.seen ? "danger" : "act" };
  }

  /** Where the present errand was taken, so its marker does not double. */
  get questId() {
    return this.quest?.id ?? -1;
  }

  dispose() {
    this.clear();
    for (const m of this.samples) {
      leave(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.g.view.scene.remove(this.root, ...this.samples);
  }
}
