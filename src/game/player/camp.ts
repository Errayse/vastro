import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { V3 } from "../core/util";
import { CLASSES } from "../data/classes";
import { finishFor, skinFor } from "../data/gear";
import { isNative, PLAYER_COLORS } from "../data/meta";
import { guestOf, talkOf, type Memory, type Talk } from "../data/talks";
import { SHELF, WEAPONS, type WeaponId } from "../data/weapons";
import type { Game } from "../game";
import { lanterns, makeKeeper, makeRig, play, weaponMesh, type Keeper, type Lamps, type Rig } from "../render/actors";
import { Bot } from "../render/bot";
import { disposeGun } from "../render/dress";
import { SHAPE } from "../render/fx";
import type { Marker } from "../render/overlay";
import { bulbCap, bulbGlass, dais, furniture, lettering, plain, pole, signpost, type Furniture } from "../render/props";
import type { Camp, Spot, SpotKind } from "../world/camp";

const REACH = 3.2;
const BULBS = 6;
/** Bulbs that burn before the first conversation. */
const LIT = 9;
/** Кроха follows the tram from this chapter on. */
const BOT_DAWN = 4;
const RAILS = [0.42, 0.82, 1.24];

export interface Use {
  key: string;
  text: string;
  hold: number;
  bad?: boolean;
  run: () => void;
}

/** Everything a camp shows and offers. The ground and the targets come from the world and the simulation. */
export class CampView {
  private camp: Camp | null = null;
  private readonly root = new THREE.Group();
  private readonly own: { dispose(): void }[] = [];
  private bulbs: THREE.InstancedMesh | null = null;
  private fire: THREE.PointLight | null = null;
  private vera: Rig | null = null;
  private guest: Keeper | null = null;
  private figure: Keeper | null = null;
  private bot: { body: Bot; at: V3; yaw: number } | null = null;
  /** The new story of each resident, offered once per visit. */
  private readonly told = new Set<string>();
  /** Lights of the mirror. They hang there dark from the start: a light more would mean new shaders for everything. */
  private mirror: Lamps | null = null;
  private t = 0;
  private fireT = 0;

  constructor(private readonly g: Game) {
    g.view.scene.add(this.root);
  }

  private has(kind: SpotKind) {
    return this.camp?.spots.some((s) => s.kind === kind) ?? false;
  }
  private spot(kind: SpotKind): Spot {
    const s = this.camp?.spots.find((v) => v.kind === kind);
    if (!s) throw new Error(`The camp has no ${kind}`);
    return s;
  }
  private who(kind: "vera" | "guest"): Talk["who"] | null {
    return kind === "vera" ? "vera" : guestOf(this.g.stage, this.g.crewClasses());
  }
  private get memory(): Memory {
    const p = this.g.profile;
    return { runs: p.stats.runs, dawn: p.dawn, letters: p.letters.length, last: p.last };
  }

  load() {
    this.clear();
    const camp = this.g.world.camp ?? this.g.world.haven;
    if (!camp) return;
    this.camp = camp;
    const { profile } = this.g;
    const shadow = profile.settings.quality !== "low";
    const put = (kind: Furniture, at: V3 & { yaw: number }, side = 0, ahead = 0, scale = 1, turn = 0) => {
      const m = furniture(kind, shadow);
      const x = at.x + Math.cos(at.yaw) * side + Math.sin(at.yaw) * ahead;
      const z = at.z - Math.sin(at.yaw) * side + Math.cos(at.yaw) * ahead;
      m.position.set(x, this.g.world.height(x, z), z);
      m.rotation.y = at.yaw + turn;
      m.scale.setScalar(scale);
      this.add(m);
      return m;
    };
    const fire = this.spot("fire");
    put("campfire", fire);
    for (const t of camp.tents) put("tent", t);
    for (const s of camp.seats) put("seat", s, 0, 0, 0.8);
    const bench = this.spot("bench");
    put("bench", bench);
    if (this.has("shop")) {
      put("table", this.spot("shop"), 0, 0, 0.9);
      put("crates", this.spot("shop"), 1.9, -0.7, 0.85, 0.4);
    }

    // The camp fills up with what the crew has lived through.
    const talks = profile.talks.length;
    if (profile.stats.runs > 0) put("crates", bench, -2.3, 0.1, 0.85, 0.3);
    if (profile.letters.length > 0 && this.has("mirror")) put("map", this.spot("mirror"), 2.6, 0.2, 1, -0.2);
    if (talks >= 4) put("gramophone", this.spot("guest"), 1.7, -0.3, 0.75, 0.2);

    if (this.has("rack")) {
      const rack = this.spot("rack");
      put("rack", rack, 0, 0, 1.35);
      this.guns(rack);
    }
    if (this.has("mirror")) {
      const mirror = this.spot("mirror");
      put("mirror", mirror, 0, -0.85, 1.05);
      const step = dais(0.96);
      step.position.set(mirror.x, mirror.y + 0.05, mirror.z);
      step.rotation.y = mirror.yaw;
      step.receiveShadow = shadow;
      this.add(step);
      this.mirror = lanterns();
      this.root.add(...this.mirror);
    }

    for (const m of camp.marks) {
      const post = signpost();
      post.position.set(m.x, m.y, m.z);
      post.rotation.y = m.yaw;
      post.castShadow = post.receiveShadow = shadow;
      const text = lettering(`${m.metres} м`, 1.2, 0.56);
      text.position.set(m.x + Math.sin(m.yaw) * 0.045, m.y + 1.4, m.z + Math.cos(m.yaw) * 0.045);
      text.rotation.y = m.yaw;
      this.add(post, text);
    }
    this.lights(camp);

    this.fire = new THREE.PointLight(0xff9a48, 30, this.g.world.camp ? 17 : 30, 1.7);
    this.fire.position.set(fire.x, fire.y + 1.2, fire.z);
    this.root.add(this.fire);

    // Down in the abyss he already walks beside the crew.
    if (this.g.world.camp && profile.dawn >= BOT_DAWN) this.warm(fire);

    if (this.has("vera")) {
      const vera = this.spot("vera");
      put("table", vera, -1.55, 0.2, 0.62);
      this.vera = makeRig("vera", 1.3, 1, shadow);
      this.vera.root.position.set(vera.x, vera.y, vera.z);
      this.vera.root.rotation.y = vera.yaw;
      play(this.vera, "idle");
      this.root.add(this.vera.root);
    }
    const cls = this.who("guest");
    if (cls && cls !== "vera") {
      const s = this.spot("guest");
      this.guest = makeKeeper(CLASSES[cls].color, shadow, cls, CLASSES[cls].kit.w[0]);
      this.guest.root.position.set(s.x, s.y, s.z);
      this.guest.root.rotation.y = s.yaw;
      this.guest.play("idle");
      this.root.add(this.guest.root, this.guest.gun, ...this.guest.lamps);
    }
  }

  /** Кроха by the fire, on the side where there is most room between the people. */
  private warm(fire: Spot) {
    const taken = [...(this.camp?.spots.filter((s) => s.kind !== "fire") ?? []), ...(this.camp?.seats ?? [])];
    const room = (a: number) => Math.min(...taken.map((s) => Math.hypot(fire.x + Math.sin(a) * 1.9 - s.x, fire.z + Math.cos(a) * 1.9 - s.z)));
    const a = Array.from({ length: 16 }, (_, i) => (i / 16) * Math.PI * 2).reduce((x, y) => (room(y) > room(x) ? y : x));
    const [x, z] = [fire.x + Math.sin(a) * 1.9, fire.z + Math.cos(a) * 1.9];
    const body = new Bot(0);
    this.bot = { body, at: { x, y: this.g.world.height(x, z), z }, yaw: a + Math.PI };
    this.nod(0);
    this.root.add(body.root);
  }
  /** He watches the fire, and whoever comes close. */
  private nod(dt: number) {
    if (!this.bot) return;
    const { body, at, yaw } = this.bot;
    const { p } = this.g.body;
    const near = Math.hypot(p.x - at.x, p.z - at.z) < 5;
    body.update(dt, { ...at, yaw: near ? Math.atan2(p.x - at.x, p.z - at.z) : yaw, speed: 0, light: 2.2, fuel: 0.5, melting: false, fear: 0, hushed: false });
  }

  private add(...list: THREE.Mesh[]) {
    for (const m of list) {
      this.root.add(m);
      this.own.push({ dispose: () => {
        m.geometry.dispose();
        const mat = m.material as THREE.MeshBasicMaterial;
        if (mat.map instanceof THREE.CanvasTexture) mat.map.dispose();
        mat.dispose();
      } });
    }
  }

  /** Six weapons of the arsenal lie on the rack, those of the hero first. */
  private guns(at: Spot) {
    const { cls } = this.g.profile;
    const list = [...SHELF].sort((a, b) => Number(isNative(cls, b)) - Number(isNative(cls, a))).slice(0, RAILS.length * 2);
    list.forEach((id: WeaponId, i) => {
      const gun = weaponMesh(id, false, finishFor(this.g.profile, id), this.g.profile.gear[id]);
      const side = i % 2 ? 0.66 : -0.66;
      gun.position.set(at.x + Math.cos(at.yaw) * side + Math.sin(at.yaw) * 0.17, at.y + RAILS[Math.floor(i / 2)], at.z - Math.sin(at.yaw) * side + Math.cos(at.yaw) * 0.17);
      gun.rotation.set(0, at.yaw + Math.PI / 2, 0);
      gun.scale.setScalar(Math.min(1.15, 1.05 / WEAPONS[id].length));
      this.root.add(gun);
      this.own.push({ dispose: () => disposeGun(gun) });
    });
  }

  /** A string of bulbs around the clearing: every conversation lights one more. */
  private lights(camp: Camp) {
    const n = camp.poles.length;
    const wire: THREE.BufferGeometry[] = [];
    const spots: THREE.Vector3[] = [];
    for (let i = 0; i < n; i++) {
      const [a, b] = [camp.poles[i], camp.poles[(i + 1) % n]];
      const post = pole(3.9, i);
      post.position.set(a.x, a.y, a.z);
      this.add(post);
      for (let k = 0; k <= 14; k++) {
        const f = k / 14;
        const at = (q: number) => new THREE.Vector3(a.x + (b.x - a.x) * q, a.y + (b.y - a.y) * q - Math.sin(q * Math.PI) * 0.85, a.z + (b.z - a.z) * q);
        if (k === 0) wire.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 9 }, (_, j) => at(j / 8))), 20, 0.013, 5));
        if (k < BULBS) spots.push(at((k + 0.5) / BULBS));
      }
    }
    const line = plain(mergeGeometries(wire), 0x241d26);
    for (const w of wire) w.dispose();
    this.add(line);
    this.bulbs = new THREE.InstancedMesh(bulbGlass(), new THREE.MeshBasicMaterial(), spots.length);
    const caps = new THREE.InstancedMesh(bulbCap(), new THREE.MeshStandardMaterial({ color: 0xb8894c, metalness: 0.8, roughness: 0.35 }), spots.length);
    const m = new THREE.Matrix4();
    spots.forEach((p, i) => {
      m.makeTranslation(p.x, p.y, p.z);
      this.bulbs?.setMatrixAt(i, m);
      caps.setMatrixAt(i, m);
    });
    this.root.add(this.bulbs, caps);
    const { bulbs } = this;
    this.own.push({ dispose: () => {
      caps.geometry.dispose();
      (caps.material as THREE.Material).dispose();
      caps.dispose();
      bulbs.geometry.dispose();
      (bulbs.material as THREE.Material).dispose();
      bulbs.dispose();
    } });
    this.shine();
  }
  private shine() {
    if (!this.bulbs) return;
    const on = LIT + this.g.profile.talks.length;
    const c = new THREE.Color();
    // Steps of 5 spread the lit ones evenly: the count is prime to the number of bulbs.
    const n = this.bulbs.count;
    for (let i = 0; i < n; i++) {
      const lit = i < on;
      this.bulbs.setColorAt((i * 5) % n, lit ? c.setHex(i % 3 ? 0xffc870 : 0xff9c5a).multiplyScalar(2.1) : c.setHex(0x3a3440));
    }
    if (this.bulbs.instanceColor) this.bulbs.instanceColor.needsUpdate = true;
  }

  clear() {
    this.camp = null;
    this.told.clear();
    for (const o of this.own.splice(0)) o.dispose();
    if (this.vera) {
      this.vera.mixer.stopAllAction();
      this.vera.root.traverse((o) => { if (o instanceof THREE.Mesh) (o.material as THREE.Material).dispose(); });
    }
    this.bot?.body.dispose();
    this.bot = null;
    this.guest?.dispose();
    this.figure?.dispose();
    this.vera = this.guest = this.figure = null;
    this.bulbs = null;
    for (const l of this.mirror ?? []) l.dispose();
    this.mirror = null;
    this.fire?.dispose();
    this.fire = null;
    this.root.clear();
  }

  /** The figure before the mirror, in what the player wears now. */
  dressUp() {
    const { profile: p, combat } = this.g;
    if (!this.camp || !combat) return;
    this.undress();
    const s = this.spot("mirror");
    const w = combat.weapon.id;
    const k = makeKeeper(PLAYER_COLORS[p.color] ?? PLAYER_COLORS[0], p.settings.quality !== "low", p.cls, w, { skin: skinFor(p), finish: finishFor(p, w), gear: p.gear[w], lamps: this.mirror ?? undefined });
    k.root.position.set(s.x, s.y + 0.12, s.z);
    k.root.rotation.y = s.yaw + 0.25;
    k.play("idle");
    k.update(0.01);
    this.root.add(k.root, k.gun);
    this.figure = k;
  }
  undress() {
    if (!this.figure) return;
    this.root.remove(this.figure.root, this.figure.gun);
    this.figure.dispose();
    this.figure = null;
  }
  /** Stands the camera before the mirror; the figure ends up right of the panel. */
  frame(cam: THREE.PerspectiveCamera) {
    const s = this.spot("mirror");
    const [fx, fz] = [Math.sin(s.yaw), Math.cos(s.yaw)];
    cam.position.set(s.x + fx * 2.7, s.y + 1.5, s.z + fz * 2.7);
    const off = 0.62 * Math.min(1, cam.aspect - 0.6);
    cam.lookAt(s.x - fz * off, s.y + 1.12, s.z + fx * off);
  }

  /** Real time: solo menus stop the world, but the fire goes on. */
  update(dt: number) {
    if (!this.camp) return;
    this.t += dt;
    const { fx, body } = this.g;
    const fire = this.spot("fire");
    if (this.fire) this.fire.intensity = (this.g.world.camp ? 30 : 75) + Math.sin(this.t * 11) * 3 + Math.sin(this.t * 17.3) * 3;
    this.fireT += dt;
    if (this.fireT > 0.06 && Math.hypot(fire.x - body.p.x, fire.z - body.p.z) < 60) {
      this.fireT = 0;
      const at = { x: fire.x + (Math.random() - 0.5) * 0.4, y: fire.y + 0.4, z: fire.z + (Math.random() - 0.5) * 0.4 };
      fx.burst(at, { n: 1, color: 0xffd070, color2: 0xff5a1e, speed: 0.25, up: 1.5, size: 0.5, grow: -0.3, life: 0.6, drag: 1, shape: SHAPE.fire });
      if (Math.random() < 0.35) fx.burst(at, { n: 1, color: 0xffe0a0, color2: 0xff7a2e, speed: 0.7, up: 2.2, size: 0.07, life: 1.8, gravity: -1 });
    }
    if (this.vera) {
      this.vera.mixer.update(dt);
      this.face(this.vera.root, this.spot("vera"), dt);
    }
    if (this.guest) {
      this.face(this.guest.root, this.spot("guest"), dt);
      this.guest.update(dt);
    }
    this.nod(dt);
    this.figure?.update(dt);
  }
  /** People turn to whoever comes close, and back to the fire afterwards. */
  private face(o: THREE.Object3D, s: Spot, dt: number) {
    const p = this.g.body.p;
    const near = Math.hypot(p.x - s.x, p.z - s.z) < 5;
    const want = near ? Math.atan2(p.x - s.x, p.z - s.z) : s.yaw;
    const d = Math.atan2(Math.sin(want - o.rotation.y), Math.cos(want - o.rotation.y));
    o.rotation.y += d * Math.min(1, dt * 4);
  }

  private news(kind: "vera" | "guest") {
    const who = this.who(kind);
    if (!who) return null;
    const t = talkOf(who, this.g.stage, this.g.profile.talks, this.memory);
    return t && { who, ...t, fresh: t.fresh && !this.told.has(who) };
  }

  use(b: V3): Use | null {
    if (!this.camp) return null;
    let best: Spot | null = null;
    let near = REACH;
    for (const s of this.camp.spots) {
      const d = Math.hypot(s.x - b.x, s.z - b.z);
      if (s.kind !== "fire" && d < near && Math.abs(s.y - b.y) < 3) {
        best = s;
        near = d;
      }
    }
    if (!best) return null;
    const { kind } = best;
    switch (kind) {
      case "bench":
      case "rack":
      case "mirror":
        return { key: kind, text: { bench: "Верстак Горна: обвесы, обереги, дерево", rack: "Стойка: взять любое оружие на пробу", mirror: "Зеркало: сменить облик" }[kind], hold: 0.12, run: () => this.g.openCamp(kind) };
      case "shop":
        return { key: kind, text: "Лавка под землёй: осколки и запасной огонь", hold: 0.12, run: () => this.g.openShop() };
      case "vera":
      case "guest": {
        const n = this.news(kind);
        if (!n || this.g.voice.telling) return null;
        const name = n.who === "vera" ? "Вера" : CLASSES[n.who].name;
        return { key: kind, text: n.fresh ? `${name}: ${n.talk.title}` : `${name}: посидеть рядом`, hold: 0.12, run: () => this.tell(n.who, n.talk, n.fresh) };
      }
      default:
        return null;
    }
  }
  private tell(who: Talk["who"], talk: Talk, fresh: boolean) {
    this.told.add(who);
    this.g.voice.tell(talk, () => {
      if (!fresh || this.g.profile.talks.includes(talk.id)) return;
      this.g.heardTalk(talk);
      this.shine();
    });
  }

  markers(): Marker[] {
    if (!this.camp) return [];
    const out: Marker[] = [];
    // Through the rock they would only be in the way.
    const maxDist = this.g.world.camp ? 70 : 22;
    for (const s of this.camp.spots) {
      const at = (h: number) => ({ x: s.x, y: s.y + h, z: s.z });
      if (s.kind === "vera" || s.kind === "guest") {
        const n = this.news(s.kind);
        if (n?.fresh) out.push({ p: at(2.35), label: n.who === "vera" ? "Вера" : CLASSES[n.who].name, color: "#ffd98a", icon: "quest", clampEdge: false, maxDist, quiet: true });
      } else if (s.kind !== "fire") {
        out.push({ p: at(s.kind === "mirror" ? 3 : 2.3), label: { bench: "Верстак", rack: "Стойка", mirror: "Зеркало", shop: "Лавка" }[s.kind], color: s.kind === "bench" ? "#ffb45c" : s.kind === "rack" ? "#ff9d8a" : "#8ff0ff", icon: "goal", clampEdge: false, maxDist, quiet: true });
      }
    }
    const { line } = this.camp;
    if (this.camp.targets.length) out.push({ p: { x: line.x, y: line.y + 2, z: line.z }, label: "Тир", color: "#7dffc8", icon: "goal", clampEdge: false, maxDist, quiet: true });
    return out;
  }

  dispose() {
    this.clear();
    this.g.view.scene.remove(this.root);
  }
}
