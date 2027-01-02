import * as THREE from "three";
import { Arena } from "../arena/arena";
import { pc, type CrewState } from "../lib/platform";
import { codePlace, DEFAULT_PLACE, setHostPlace, type HostPlace } from "../net/crew";
import { listRooms } from "../net/room";
import type { LinkState } from "../net/types";
import { closePacks, openPacks, openPictures } from "../lib/files";
import { AudioSys } from "./audio/audio";
import { SnapClock } from "./core/clock";
import { Stalls } from "./core/stalls";
import { assertNever, clamp, clamp01, damp, dampAngle, lerp, makeRng, randomSeed, wrapAngle, type V3 } from "./core/util";
import { deepPoints, FLARES, giftAt, lightFor, WAYS, type BotPart, type Way } from "./data/abyss";
import { BIOMES } from "./data/biomes";
import { FRESH, foulIn, holyOf, holyPrice, rollBoons, TIER, type Tier } from "./data/boons";
import { CHARM_BY_ID, finishFor, PARTS, PARTS_CAP, skinFor, skinIndex, SKINS } from "./data/gear";
import { HOME, LEVELS } from "./data/levels";
import { BOSS_TITLES, ENEMIES } from "./data/enemies";
import { AIMS, DIFFICULTIES, kitOf, levelFromXp, loadProfile, masteryLevel, ownsWeapon, PLAYER_COLORS, saveProfile, takenBy, type Profile, type Settings } from "./data/meta";
import { beltOf, TRIAL } from "./data/belts";
import { DAWNS, LETTERS, QUEST_INFO, type Letter } from "./data/story";
import { AFFIX, affixesOf, nameOf, RANKS, sizeOf, UNIQUES } from "./data/ranks";
import { baseStats, fits, PERK_BY_ID, PERKS, RARITY, rollPerks, rollStyles, settle, type Build, type PerkDef, type Rarity, type Stats } from "./data/perks";
import { label } from "./data/binds";
import { CLASS_IDS, CLASSES, type ClassId } from "./data/classes";
import { REACTIONS, SPELLS } from "./data/spells";
import type { Talk } from "./data/talks";
import { applyTree, flagsOf, UPGRADES, type Flag } from "./data/tree";
import { DEEP_ARMS, ELEMENT_COLOR, ELEMENTS, isFlying, SHELF, WEAPON_IDS, WEAPONS, type Element, type WeaponId } from "./data/weapons";
import { AbyssView } from "./player/abyss";
import { Body } from "./player/body";
import { CampView, type Use } from "./player/camp";
import { center, Combat, hex, spellScale, type Slot } from "./player/combat";
import { Hazards } from "./player/hazards";
import { Input } from "./player/input";
import { IslandView } from "./player/island";
import { Lessons, type Lesson } from "./player/lessons";
import { Meter } from "./player/meter";
import { Tally } from "./player/tally";
import { Shots } from "./player/shots";
import { Skills } from "./player/skills";
import { Tricks } from "./player/tricks";
import { Avatars, Enemies, jolt, makeKeeper, type Keeper } from "./render/actors";
import { loadModels, PROP_MODELS } from "./render/assets";
import { drawChart, type ChartImage } from "./render/chart";
import { Environment, QUALITY } from "./render/env";
import { Fx, SHAPE } from "./render/fx";
import { patchFog, shared } from "./render/materials";
import { Phials } from "./render/props";
import { leave, wait } from "./render/wings";
import { Overlay, type Chart, type ChartMark, type Marker, type Plate } from "./render/overlay";
import { View } from "./render/view";
import { onScreen, slowed, steadied, zoomed } from "./render/aim";
import { ViewModel } from "./render/viewmodel";
import { ClientSession, HostSession, type Me, type Session } from "./session";
import {
  ES, PF, SF, type ClientMsg, type HostMsg, type HudState, type LobbyPlayer, type PlayerFx, type PlayerSnap, type RunResult, type Snapshot,
} from "./sim/protocol";
import { LETTER_PRIZE, Narrator, nextLetter } from "./story";
import { Store, type CampTab, type Modal, type ShopItem, type Trophy } from "./store";
import { campWorld } from "./world/camp";
import { HAVEN_R } from "./world/haven";
import { readDump } from "./world/dump";
import { Flow } from "./world/flow";
import { World, type Poi } from "./world/world";

const MAX_PAID_KILLS = 2000;
const MAX_PAID_TIME = 2 * 3600;

interface Pick {
  floor: Rarity;
  title: string;
  list: PerkDef[] | null;
  /** Offers style cards instead of ordinary ones. */
  style?: boolean;
  /** Offers sealed weapons. */
  arms?: Trophy[];
  /** Offers gifts of the underground instead of shards. */
  boons?: Tier;
}
/** Sparks that make the shop worth opening before the first island. */
const PURSE = 45;
const SPARE_PRICE = 140;
/** Price of the first chest of an island, and how much dearer every next one is. */
const CHEST = 30;
const CHEST_MORE = 1.5;
/** Metres within which a kill under the ground gives health back. */
const CLOSE = 7;
/** Sparks in a stash, and for a hall that was shut. */
const STASH = 8;
const HALL = 25;
/** Under the ground water drips and the rock breathes. */
/** The layers of music that belong to the abyss. */
const DEEP_MUSIC = 3;
const DEEP_CALLS = ["isle_drip", "isle_drip", "waste_sigh"] as const;
/** Share of the health the fire of an underground camp gives back in a second. */
const WARMTH = 0.09;
/** Upgrades that hand something out at the start of a run. */
const GIFTS = ["purse", "reroll", "spare", "kit"] as const;
const SEALS: readonly Element[] = ["fire", "frost", "shock", "void", "light"];
const QUEST_EMBERS = 25;
/** Embers for a floor of the abyss, times its depth. */
const FLOOR_EMBERS = 9;
/** Sparks for a gift that nobody dared to take. */
const NO_GIFT = 40;
/** Metres a flare flies at most. */
const THROW = 24;
/** Seconds of silence before the crew starts to chat. */
const CHAT_AFTER = 28;
/** How far the menu camera stands to the side of the tram door, radians. */
const MENU_TURN = 0.38;
/** How close an ordinary place must be to get onto the map. */
const FIND = 48;
interface Zone {
  p: V3;
  r: number;
  t: number;
}

const DOWN_TIME = 40;
const DENSITY = { low: 0.45, medium: 0.75, high: 1 } as const;
/** Milliseconds before asking the host for the same drop again. */
const TAKE_AGAIN = 500;
const EMPTY_HUD: HudState = { k: "hud", phase: "beacons", time: 0, threat: 1, level: 1, xp: 0, beacons: [0, 0, 0], active: -1, boss: null, power: { on: 0, t: 99 }, quest: null, lock: null, used: [], ready: [], kills: [], votes: [], abyss: null };
/** Seconds between two readings of the HUD. */
const HUD_STEP = 0.07;

/** Owns the frame loop and glues session, simulation views, player and UI together. */
export class Game {
  readonly store = new Store();
  readonly audio = new AudioSys();
  readonly view: View;
  readonly input: Input;
  readonly overlay: Overlay;
  readonly fx: Fx;
  readonly vm: ViewModel;
  readonly body = new Body();
  readonly shots: Shots;
  readonly hazards: Hazards;
  readonly avatars: Avatars;
  readonly voice: Narrator;
  readonly island: IslandView;
  /** The mode for two teams; while it is live, the voyage stands aside. */
  readonly arena: Arena;
  readonly camp: CampView;
  readonly abyss: AbyssView;
  readonly meter = new Meter();
  tally = new Tally();
  /** Levels of the weapons when the run began. */
  private startMastery: Profile["mastery"] = {};
  readonly stalls = new Stalls();
  enemies!: Enemies;
  combat: Combat | null = null;
  skills: Skills;
  tricks: Tricks;
  world!: World;
  profile: Profile;
  stats: Stats = baseStats();
  build: Build = {};
  /** Rules of the tree nodes the hero has taken. */
  rules: ReadonlySet<Flag> = new Set();
  difficulty = 0;
  stage = 0;
  /** The host's checksum of this island, and its parts if they had to be sent. */
  private isleSum = 0;
  private parts: string[] = [];
  inDome = false;
  domes: Zone[] = [];
  private wells: Zone[] = [];
  private chart: ChartImage | null = null;
  private mapOpen = false;
  private readonly found = new Set<number>();
  /** The island overhead, kept while the crew is in its dungeon. */
  private above: { world: World; found: number[] } | null = null;
  private readonly fallen = new Set<number>();
  private lowT = 0;
  private quests = 0;
  private env: Environment | null = null;
  get scenery() {
    return this.env;
  }
  private session: Session | null = null;
  /** Grows with every session begun or left, so that a slow connection cannot pull the player out of what came after it. */
  private turn = 0;
  private place: HostPlace = DEFAULT_PLACE;
  /** The code this guest came with. */
  private invite = "";
  private hud: HudState = EMPTY_HUD;
  private lobbyPlayers: LobbyPlayer[] = [];
  private snaps: Snapshot[] = [];
  private readonly snapClock = new SnapClock();
  private clock = 0;
  private playing = false;
  hp = 100;
  private shield = 0;
  /** Ceiling of a temporary shield above the ordinary one. */
  private overCap = 0;
  private lastHurt = 0;
  private readonly ailing = new Map<number, number>();
  private stepT = 0;
  private downT = 0;
  private downed = false;
  private dead = false;
  private spares = 1;
  private spareT = 0;
  private phoenix = true;
  private sparks = 0;
  private rerolls = 0;
  private picks: Pick[] = [];
  /** Opened on this island: every next chest costs more, and only the first nest and altar hold a shard. */
  private opened = { chest: 0, nest: 0, altar: 0 };
  /** Foes with a name already announced, and whether those with a plate can be seen. */
  private readonly met = new Set<number>();
  private readonly sight = new Map<number, { t: number; ok: boolean }>();
  private iceT = 0;
  private pickOpen = 0;
  private shop: ShopItem[] | null = null;
  /** What this run has already paid out, and how much of the gifts it has given. */
  private paid = { embers: 0, xp: 0, kills: 0, bosses: 0 };
  private runParts = 0;
  /** Embers and light the abyss has given in this run, and whether the font here has already sanctified something. */
  private delved = { embers: 0, light: 0, points: 0 };
  /** One font takes one gift, washed or made clean. */
  private fontDry = false;
  /** Foes fallen under the ground in this run, and what the count was when each foul gift was taken. */
  private slain = 0;
  private readonly fouled = new Map<string, number>();
  private flareT = 0;
  private startLevel = 1;
  private readonly gifts: Record<(typeof GIFTS)[number], number> = { purse: 0, reroll: 0, spare: 0, kit: 0 };
  /** The hands as they were on arrival: a weapon taken on trial goes back to the rack. */
  private hands: [Slot, Slot] | null = null;
  private use: { key: string; t: number } | null = null;
  private stateT = 0;
  private uiT = 0;
  private menuT = 0;
  private keepers: Keeper[] = [];
  private trauma = 0;
  private punch = { x: 0, y: 0, vx: 0, vy: 0 };
  private dip = 0;
  private tilt = 0;
  private fov = 95;
  hurtFx = 0;
  private flashFx = 0;
  slowmo = 0;
  private rush = 0;
  private warm = 0;
  private timers: { t: number; f: () => void }[] = [];
  private orbitT = 0;
  private orbs: V3[] = [];
  private drops = new Map<number, { p: V3; mesh: THREE.Mesh; asked: number }>();
  private hush = 6;
  private readonly phials = new Phials();
  private rope: V3 | null = null;
  private mateRopes = new Map<number, { p: V3; t: number }>();
  /** Doors raised and stars hung by the others, and how long they may last. */
  private mateTrick = new Map<number, { t: number; star: V3 | null }>();
  private toastId = 0;
  private bannerT = 0;
  /** Since the waiting shards were last heard. */
  private nagT = 0;
  /** Hints of the first run, until each of them is done. */
  lessons: Lessons | null = null;
  private walked = 0;
  private bossBar = 0;
  private raf = 0;
  private lastT = 0;
  private worker: Worker | null = null;
  private stopCrew = () => {};
  private rng = makeRng(randomSeed());
  private disposed = false;
  private frames = 0;
  private slowT = -4;
  /** Steps of quality given up in a fight and not applied yet. */
  private owed = 0;
  private fpsT = 0;
  fps = 0;

  constructor(gl: HTMLCanvasElement, hud: HTMLCanvasElement) {
    patchFog();
    this.profile = loadProfile();
    this.view = new View(gl, QUALITY[this.profile.settings.quality]);
    this.input = new Input(gl);
    this.overlay = new Overlay(hud);
    this.fx = new Fx(this.view.scene);
    this.vm = new ViewModel(this.view.gunScene, (id) => ({ finish: finishFor(this.profile, id), gear: this.profile.gear[id] }), (cls) => ({ cls: cls ?? this.profile.cls, skin: skinFor(this.profile, cls ?? undefined) }));
    this.fx.onSolid = (p, n) => this.knock(p, n, 0.6);
    this.fx.onBlast = (p, r) => this.env?.blast(p, r);
    this.fx.density = DENSITY[this.profile.settings.quality];
    this.fx.casings.onTouch = (p) => this.audio.play(Math.random() < 0.5 ? "casing_1" : "casing_2", { at: p, vol: 0.4, vary: 0.15, gap: 0.05 });
    this.fx.shards.onTouch = (p) => this.audio.play("shard_break", { at: p, vol: 0.3, vary: 0.25, gap: 0.09 });
    this.skills = new Skills(this);
    this.tricks = new Tricks(this);
    this.shots = new Shots(this);
    this.hazards = new Hazards(this);
    this.avatars = new Avatars(this.view.scene, this.profile.settings.quality !== "low");
    this.audio.setVolumes(this.profile.settings);
    this.applyTaste();
    this.voice = new Narrator(this.audio, () => this.profile, () => saveProfile(this.profile), () => this.stage, () => this.crewClasses(), (line) => this.store.set({ line }));
    this.island = new IslandView(this);
    this.arena = new Arena({
      stage: () => ({ view: this.view, audio: this.audio, input: this.input, fx: this.fx, vm: this.vm, overlay: this.overlay, canvas: hud, enemies: this.enemies, settings: () => this.profile.settings }),
      me: () => ({ name: this.profile.name, cls: this.profile.cls, color: this.profile.color }),
      hide: () => this.hideMenuScene(),
      back: () => {
        this.loadWorld(new World(20261, 0, HOME[0]));
        this.showMenuScene();
        this.audio.setMusic("menu");
      },
      invite: () => {
        const codes = this.store.state.crew?.codes;
        return codes?.internet ?? codes?.lan ?? "";
      },
    });
    this.camp = new CampView(this);
    this.abyss = new AbyssView(this);
    this.input.onLock = (locked) => {
      this.store.set({ locked });
      this.arena.onLock(locked);
      if (!locked && this.playing && this.store.state.modal === "none" && !document.hidden) this.setModal("pause");
    };
    this.input.onLockFailed = () => {
      // On its own page a refusal is only the short pause browsers impose after Esc.
      if (window.self !== window.top) this.toast("Это окно не отдаёт мышь игре", "info", "Открой игру в отдельной вкладке");
    };
    this.input.onEscape = () => {
      if (this.playing && this.store.state.modal !== "none") this.resume();
      this.arena.onEscape();
    };
    window.addEventListener("resize", this.onResize);
    window.addEventListener("beforeunload", this.onUnload);
    window.addEventListener("pointerup", this.onGesture, true);
    window.addEventListener("keydown", this.onGesture, true);
    this.stopCrew = pc?.crew.onChange((crew) => this.onCrew(crew)) ?? this.stopCrew;
    this.startTicker();
  }

  private readonly onResize = () => {
    this.view.resize();
    this.overlay.resize();
  };
  private readonly onGesture = () => {
    void this.audio.unlock();
  };
  private readonly onUnload = (e: BeforeUnloadEvent) => {
    if (this.playing || this.arena.live) e.preventDefault();
  };

  async boot() {
    let m = 0;
    let a = 0;
    let d = 0;
    let packs = false;
    // With packs the wait is the download, without them each model and sound downloads on its own.
    const report = () => this.store.set({ loading: packs ? d * 0.85 + m * 0.07 + a * 0.03 : m * 0.75 + a * 0.2 });
    packs = await openPacks((f) => { d = f; report(); });
    await Promise.all([
      this.view.prepare(),
      openPictures(),
      loadModels((f) => { m = f; report(); }),
      this.audio.preload((f) => { a = f; report(); }),
      document.fonts.load("700 20px 'Golos Text'").catch(() => []),
    ]);
    closePacks();
    if (this.disposed) return;
    this.enemies = new Enemies(this.view.scene, this.profile.settings.quality !== "low");
    this.island.prepare();
    this.phial = wait(this.phials.make());
    this.view.scene.add(this.phial);
    this.loadWorld(new World(20261, 0, HOME[0]));
    this.showMenuScene();
    // A friend's invitation is not kept waiting by the film.
    const query = new URLSearchParams(window.location.search);
    const invited = query.has("room") || query.has("battle");
    const intro = !invited && (!this.profile.introSeen || this.profile.settings.intro);
    this.store.set({ loading: 1, screen: "menu", intro });
    if (!intro) this.audio.setMusic("menu");
    this.lastT = performance.now();
    document.addEventListener("visibilitychange", this.onHide);
    this.raf = requestAnimationFrame(this.frame);
  }

  /** The opening film; the menu and its music wait until it ends. */
  playIntro() {
    this.voice.stop();
    this.audio.setMusic("none");
    this.store.set({ intro: true });
  }
  endIntro() {
    if (!this.store.state.intro) return;
    if (!this.profile.introSeen) {
      this.profile.introSeen = true;
      saveProfile(this.profile);
    }
    this.store.set({ intro: false });
    this.audio.setMusic("menu");
  }

  /** A worker clock keeps the host simulating while its tab is in the background. */
  private startTicker() {
    try {
      const url = URL.createObjectURL(new Blob(["setInterval(()=>postMessage(0),50)"], { type: "text/javascript" }));
      this.worker = new Worker(url);
      URL.revokeObjectURL(url);
      this.worker.onmessage = () => {
        if (document.hidden) this.step(performance.now(), false);
      };
    } catch {
      // Without a worker the host simply pauses in the background.
    }
  }

  private readonly frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const { stalls, view } = this;
    stalls.begin(now, () => this.whereabouts());
    const load = view.busy;
    const was = view.tally();
    const from = performance.now();
    this.step(now, true);
    const is = view.tally();
    const all = performance.now() - from;
    const { host, draw } = this.spent;
    stalls.end(now, {
      host, draw, rules: Math.max(0, all - host - draw),
      shaders: Math.max(0, is.shaders - was.shaders), textures: Math.max(0, is.textures - was.textures), shapes: Math.max(0, is.shapes - was.shapes),
    }, load || this.loaded);
    this.loaded = false;
  };
  /** Frames stop while the window is hidden, so the pause around it is not the game's. */
  private readonly onHide = () => this.stalls.skip();
  /** The sample that keeps the shaders of a phial ready. */
  private phial: THREE.Object3D | null = null;
  /** Milliseconds of the current frame that went to the simulation and to drawing. */
  private readonly spent = { host: 0, draw: 0 };
  /** A place was built in this frame. */
  private loaded = false;

  private whereabouts() {
    const { quality } = this.profile.settings;
    if (this.arena.match) return `битва маяков, графика ${quality}`;
    if (!this.playing) return `экран ${this.store.state.screen}, графика ${quality}`;
    const p = this.body.p;
    return `${this.world.level.id || this.world.biome.name} (зерно ${this.world.seed}), ${this.hud.phase}, врагов ${this.enemies.views.size}, игроков ${this.avatars.list.size + 1}, графика ${quality}, окно ${this.store.state.modal}, место ${p.x.toFixed(0)} ${p.z.toFixed(0)}`;
  }
  /** Everything needed to find the reason of the pauses, as text for a file. */
  stallReport() {
    return this.stalls.report({
      "Вастро": pc?.version ?? "сайт", "Видеокарта": this.view.card, "Система": navigator.userAgent, "Ядер процессора": navigator.hardwareConcurrency,
      "Экран": `${window.innerWidth}×${window.innerHeight}, масштаб ${window.devicePixelRatio}`, "Графика": this.profile.settings.quality, "FPS сейчас": this.fps, "Игра открыта, с": Math.round(performance.now() / 1000),
    });
  }

  private step(now: number, render: boolean) {
    const wall = (now - this.lastT) / 1000;
    const real = clamp(wall, 0.0001, render ? 0.1 : 0.5);
    this.lastT = now;
    this.frames++;
    this.fpsT += wall;
    if (this.fpsT > 0.5) {
      this.fps = Math.round(this.frames / this.fpsT);
      this.frames = this.fpsT = 0;
      if (render) this.tuneQuality();
    }
    const paused = this.isPaused() || this.arena.paused;
    if (this.session instanceof HostSession) this.session.paused = paused;
    this.slowmo = Math.max(0, this.slowmo - real);
    // Hit-stop only bends local time when nobody else shares the clock.
    const dt = paused ? 0 : real * (this.slowmo > 0 && this.session?.solo ? 0.35 : 1);
    shared.uTime.value += paused ? 0 : dt;
    let t = performance.now();
    this.session?.update(dt);
    this.arena.update(real);
    this.spent.host = performance.now() - t;
    if (this.arena.match) this.arena.match.update(dt, real);
    else if (this.playing) this.play(dt, real);
    else this.menu(real);
    // Nothing of the island shows under the opening film or the title painting, but a new place still prepares there.
    const { intro, title, screen } = this.store.state;
    const covered = intro || (title && screen === "menu" && this.arena.store.state.screen === "off");
    t = performance.now();
    if (render && (this.view.busy || !covered)) this.view.render(real);
    if (render) this.showWait();
    this.spent.draw = performance.now() - t;
    this.input.endFrame();
  }

  /** Tells the player how far the new place is while its shaders are being built. */
  private showWait() {
    const { busy, ready } = this.view;
    const wait = busy ? Math.floor(ready * 100) / 100 : null;
    if (wait !== this.store.state.wait) this.store.set({ wait });
  }

  /** Steps quality down after five slow seconds in a row, ignoring the first moments of an island. */
  private tuneQuality() {
    const { autoQuality, quality } = this.profile.settings;
    if (!autoQuality || !(this.playing || this.arena.live) || quality === "low" || this.isPaused() || document.hidden) {
      this.slowT = -4;
      return;
    }
    this.slowT = this.fps < 45 ? this.slowT + 0.5 : Math.min(this.slowT, 0);
    if (this.slowT < 5) return;
    this.slowT = -4;
    this.profile.settings = { ...this.profile.settings, quality: quality === "high" ? "medium" : "low" };
    saveProfile(this.profile);
    this.stalls.note("графика упрощена");
    // Building the island anew would stop the picture in the middle of a fight. Fewer pixels help at once, the rest waits for a pause or the next island.
    this.owed++;
    this.view.relieve(0.8 ** this.owed);
    this.store.set({ profileRev: this.store.state.profileRev + 1 });
    this.toast("Графика упрощена ради плавности", "info", "Вернуть можно в настройках");
  }

  /** Applies the quality that was put off in a fight. Answers whether there was any. */
  private settleQuality() {
    if (!this.owed) return false;
    this.owed = 0;
    const { quality } = this.profile.settings;
    this.view.setQuality(QUALITY[quality]);
    this.fx.density = DENSITY[quality];
    return true;
  }

  private isPaused() {
    return this.playing && !!this.session?.solo && (this.store.state.modal !== "none" || this.view.busy);
  }

  // ---------------------------------------------------------------- world

  private loadWorld(w: World) {
    this.env?.dispose(this.view.scene, this.view.afterWarm);
    this.view.cold = this.loaded = true;
    this.stalls.note("новое место");
    this.settleQuality();
    this.world = w;
    this.stage = w.stage;
    this.fx.clear();
    this.fx.world = w;
    this.ailing.clear();
    this.audio.blocked = (p) => !w.clear(this.view.camera.position, p);
    this.shots.clear();
    this.hazards.clear();
    this.enemies.clear();
    for (const d of this.drops.values()) this.view.scene.remove(d.mesh);
    this.drops.clear();
    this.domes = [];
    this.wells = [];
    this.env = new Environment(w, this.view.scene, QUALITY[this.profile.settings.quality]);
    this.view.setAir(w.biome, !w.roof && !w.edge);
    this.chart = null;
    this.showMap(false);
    this.found.clear();
    this.fallen.clear();
    this.body.gravity = w.biome.gravity;
    this.island.load();
    this.camp.load();
    this.abyss.load();
    this.meter.reset();
  }

  private hideMenuScene() {
    this.clearKeepers();
    this.voice.stop();
    this.env?.dispose(this.view.scene, this.view.afterWarm);
    this.view.cold = true;
    this.env = null;
    this.vm.root.visible = true;
  }
  private showMenuScene() {
    this.vm.root.visible = false;
    this.overlay.clear();
    this.avatars.clear();
    this.refreshKeepers();
  }

  private clearKeepers() {
    for (const k of this.keepers) {
      this.view.scene.remove(k.root, k.gun, ...k.lamps);
      k.dispose();
    }
    this.keepers = [];
  }

  private refreshKeepers() {
    this.clearKeepers();
    if (this.playing) return;
    const crew = this.store.state.screen !== "menu" && this.lobbyPlayers.length > 0;
    const won = this.store.state.end?.win === true;
    const list: { color: number; cls?: ClassId; skin?: number }[] = crew ? this.lobbyPlayers : [{ color: this.profile.color, cls: this.profile.cls, skin: skinIndex(skinFor(this.profile)) }];
    const t = this.world.spawn;
    const a = this.world.tramYaw;
    list.forEach((p, i) => {
      const cls = p.cls ?? CLASS_IDS[0];
      const w = crew ? CLASSES[cls].kit.w[0] : kitOf(this.profile).w[0];
      const k = makeKeeper(PLAYER_COLORS[p.color] ?? PLAYER_COLORS[0], true, cls, w, {
        skin: SKINS[p.skin ?? 0]?.id, ...(crew ? {} : { finish: finishFor(this.profile, w), gear: this.profile.gear[w] }),
      });
      // In a row across the view, so nobody hides behind a wide neighbour.
      const side = ((list.length - 1) / 2 - i) * 1.05;
      const x = t.x + Math.sin(a - MENU_TURN) * side - Math.cos(a) * 1.5;
      const z = t.z - Math.cos(a - MENU_TURN) * side - Math.sin(a) * 1.5;
      k.root.position.set(x, this.world.ground(x, z, t.y + 2, 1), z);
      k.root.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a)) + 0.25;
      k.play(won ? "cheer" : "idle");
      this.view.scene.add(k.root, k.gun, ...k.lamps);
      this.keepers.push(k);
    });
  }

  private menu(dt: number) {
    if (!this.env) return;
    this.menuT += dt;
    const t = this.world.spawn;
    const a = this.world.tramYaw;
    const cam = this.view.camera;
    const sway = Math.sin(this.menuT * 0.14) * 0.16;
    const wide = this.store.state.screen === "lobby" ? 7.2 : 5.2;
    const ang = a + Math.PI + sway - MENU_TURN;
    cam.position.set(t.x + Math.cos(ang) * wide, t.y + 1.75 + Math.sin(this.menuT * 0.2) * 0.12, t.z + Math.sin(ang) * wide);
    // Look past the figure so it stands on the right third, clear of the menu column.
    const right = { x: -Math.sin(ang), z: Math.cos(ang) };
    const off = (this.store.state.screen === "lobby" ? 2.75 : 1.45) * Math.min(1, this.view.camera.aspect - 0.6);
    cam.lookAt(t.x - Math.cos(a) * 1.5 + right.x * off, t.y + 1.75, t.z - Math.sin(a) * 1.5 + right.z * off);
    this.view.setFov(84);
    for (const k of this.keepers) k.update(dt);
    this.env.sky.ignite = damp(this.env.sky.ignite, this.store.state.end?.win ? 1 : 0.12, 0.8, dt);
    this.env.update(cam.position, new THREE.Vector3(t.x, t.y, t.z), dt);
    this.fx.update(dt);
    this.audio.listener(cam.position, 0);
    this.view.grade.put("uHurt", 0);
    this.view.grade.put("uDead", 0);
    this.view.grade.put("uFlash", 0);
    this.view.grade.put("uFocus", 0);
    this.view.grade.put("uSpeed", 0);
    this.view.grade.put("uWarm", 0);
    this.view.grade.put("uSlow", 0);
    this.view.setRipples(this.fx.ripples);
    this.audio.mood(0, 0);
  }

  // ---------------------------------------------------------------- lobby

  private me(): Me {
    const p = this.profile;
    return { name: p.name, color: p.color, level: levelFromXp(p.xp), weapons: kitOf(p).w, cls: p.cls, skin: skinIndex(skinFor(p)) };
  }
  /** The player's own class first. */
  crewClasses(): readonly ClassId[] {
    return [this.profile.cls, ...(this.playing ? this.lobbyPlayers.filter((p) => p.slot !== this.slot).map((p) => p.cls ?? CLASS_IDS[0]) : [])];
  }
  private readonly events = {
    onMsg: (m: HostMsg) => this.onMsg(m),
    onSnapshot: (s: Snapshot) => this.onSnapshot(s),
    onClosed: (reason: string) => this.onClosed(reason),
    onLink: (state: LinkState) => this.onLink(state),
  };

  startSolo(difficulty: number) {
    this.leave();
    const s = new HostSession(this.me(), this.events);
    this.session = s;
    s.setDifficulty(difficulty);
    s.start();
    this.input.lock();
  }

  /** `place` says who keeps the room: this PC, the default in the Windows app, or the site. */
  async createRoom(isPublic: boolean, place = DEFAULT_PLACE) {
    this.leave();
    const { turn } = this;
    this.store.set({ busy: "Готовим вагон", error: "" });
    try {
      this.place = place;
      setHostPlace(place);
      const s = await HostSession.open(this.me(), isPublic, this.events);
      if (turn !== this.turn) return s.close();
      this.session = s;
      this.store.set({ screen: "lobby", busy: "" });
      this.refreshLobby();
    } catch (e) {
      if (turn !== this.turn) return;
      this.store.set({ busy: "", error: e instanceof Error ? e.message : "Не удалось создать отряд" });
    }
  }

  async joinRoom(code: string) {
    this.leave();
    const { turn } = this;
    this.store.set({ busy: "Ищем вагон", error: "" });
    try {
      this.invite = code.trim().toUpperCase();
      this.place = codePlace(code);
      const s = await ClientSession.open(this.invite, this.me(), this.events);
      if (turn !== this.turn) return s.close();
      this.session = s;
      this.store.set({ screen: "lobby", busy: "" });
      this.refreshLobby();
    } catch (e) {
      if (turn !== this.turn) return;
      this.store.set({ busy: "", error: e instanceof Error ? e.message : "Не удалось войти" });
    }
  }

  async refreshRooms() {
    await Promise.all([
      listRooms().then((rooms) => this.store.set({ rooms: rooms.filter((r) => !r.arena) }), () => this.store.set({ rooms: [] })),
      pc?.crew.nearby().then((nearby) => this.store.set({ nearby }), () => this.store.set({ nearby: [] })),
    ]);
  }

  private onCrew(crew: CrewState | null) {
    this.store.set({ crew });
    this.arena.refreshInvite();
    const { lobby } = this.store.state;
    if (lobby) this.store.set({ lobby: { ...lobby, code: this.inviteCode() } });
  }
  /** A room on a player's PC has only a placeholder for a code, so its invite is shown instead. */
  private inviteCode(): string {
    const own = this.session?.code ?? "";
    if (this.place === "site") return own;
    if (!this.session?.isHost) return this.invite;
    const codes = this.store.state.crew?.codes;
    return codes?.internet ?? codes?.lan ?? own;
  }

  setDifficulty(d: number) {
    this.session?.setDifficulty(d);
  }
  /** The host sends a player away. */
  expel(slot: number) {
    this.session?.kick(slot);
  }
  startRun() {
    if (!this.session?.isHost) return;
    this.session.start();
    this.input.lock();
  }
  private refreshLobby() {
    if (!this.session) return;
    this.store.set({
      lobby: { players: this.lobbyPlayers, difficulty: this.difficulty, code: this.inviteCode(), place: this.place, isHost: this.session.isHost, mySlot: this.session.slot, inRun: this.playing },
    });
    if (!this.playing) this.refreshKeepers();
  }

  /** Also calls off a connection that is still being made. */
  leave() {
    this.turn++;
    this.session?.close();
    this.session = null;
    this.lobbyPlayers = [];
    this.store.set({ link: null, busy: "" });
  }
  toMenu() {
    if (this.playing) this.bank(false);
    this.leave();
    this.stopPlaying();
    this.loadWorld(new World(20261, 0, HOME[0]));
    this.store.set({ screen: "menu", modal: "none", lobby: null, hud: null, end: null, banner: null, toasts: [], grown: null, error: "" });
    this.showMenuScene();
    this.audio.setMusic("menu");
  }
  toLobby() {
    if (!this.session) {
      this.toMenu();
      return;
    }
    this.session.toLobby();
    this.stopPlaying();
    this.loadWorld(new World(20261, 0, HOME[0]));
    this.store.set({ screen: this.session.code ? "lobby" : "menu", modal: "none", hud: null, end: null, banner: null });
    if (!this.session.code) this.leave();
    this.showMenuScene();
    this.refreshLobby();
    this.audio.setMusic("menu");
  }

  private onLink(link: LinkState) {
    const was = this.store.state.link;
    if (was === link) return;
    this.store.set({ link });
    if (link === "stalled") this.audio.play("reconnect");
    else if (was === "stalled") this.audio.play("reconnected");
  }

  private onClosed(reason: string) {
    const was = this.playing;
    this.toMenu();
    this.store.set({ error: was ? `${reason.replace(/\.$/, "")}. Угли за рейс сохранены.` : reason });
  }

  updateProfile(f: (p: Profile) => void) {
    f(this.profile);
    saveProfile(this.profile);
    this.store.set({ profileRev: this.store.state.profileRev + 1 });
    // On an island the crew has other things to do than to watch somebody change.
    if (this.session && (!this.playing || this.world.camp)) this.session.setMe(this.me());
    this.arena.refreshMe();
    if (this.playing) this.refit();
    else if (!this.arena.live) this.refreshKeepers();
  }
  /** Something was bought or put on during a run: it counts from this moment. */
  private refit() {
    this.recalc();
    this.sendXp();
    this.giveGifts();
    this.combat?.refit();
    this.vm.refit();
    if (this.store.state.modal === "camp" && this.store.state.camp === "mirror") this.camp.dressUp();
  }
  /** Hands out what the upgrades promise at the start of a run, and the rest when they grow on the way. */
  private giveGifts() {
    const { upgrades } = this.profile;
    for (const id of GIFTS) {
      const n = (upgrades[id] ?? 0) - this.gifts[id];
      if (n <= 0) continue;
      this.gifts[id] += n;
      if (id === "purse") this.sparks += 25 * n;
      else if (id === "reroll") this.rerolls += n;
      else if (id === "spare") this.spares += n;
      else this.picks.push({ floor: "rare", title: "Дорожный сундучок", list: null });
    }
  }
  private applyTaste() {
    const { keys, aim, aimSize, numbers } = this.profile.settings;
    this.input.setLayout(keys);
    this.overlay.aim = { color: AIMS[aim], size: aimSize };
    this.overlay.showNumbers = numbers;
  }
  setSettings(p: Partial<Settings>) {
    const q = this.profile.settings.quality;
    this.profile.settings = { ...this.profile.settings, ...p };
    saveProfile(this.profile);
    this.audio.setVolumes(this.profile.settings);
    this.applyTaste();
    if (p.quality && (p.quality !== q || this.owed)) {
      this.owed = 1;
      this.rebuild();
    }
    this.store.set({ profileRev: this.store.state.profileRev + 1 });
  }
  /** Puts the quality from the settings to work right now; the picture stops for a moment. */
  private rebuild() {
    if (this.settleQuality()) {
      if (this.arena.match) this.arena.match.setQuality();
      else {
        const used = this.hud.used;
        this.env?.dispose(this.view.scene);
        this.env = new Environment(this.world, this.view.scene, QUALITY[this.profile.settings.quality]);
        for (const id of used) this.env.setPoiUsed(id);
        this.env.setGate(this.hud.phase === "gate");
      }
    }
  }

  // ---------------------------------------------------------------- run lifecycle

  private beginStage(m: Extract<HostMsg, { k: "stage" }>) {
    const first = !this.playing;
    this.difficulty = m.difficulty;
    this.returnTrial();
    if (first) {
      this.paid = { embers: 0, xp: 0, kills: 0, bosses: 0 };
      this.runParts = 0;
      this.delved = { embers: 0, light: 0, points: 0 };
      this.startLevel = levelFromXp(this.profile.xp);
      this.tally = new Tally();
      this.startMastery = { ...this.profile.mastery };
      for (const id of GIFTS) this.gifts[id] = 0;
      this.voice.reset();
      this.quests = 0;
      this.build = {};
      this.slain = this.abyss.trophies = 0;
      this.fouled.clear();
      this.picks = [];
      this.sparks = 0;
      this.rerolls = this.spares = 1;
      this.recalc();
      this.hp = this.stats.maxHp;
      this.shield = this.stats.shield;
      this.vm.root.visible = true;
      this.skills = new Skills(this);
      this.tricks = new Tricks(this);
      this.overCap = 0;
      const kit = kitOf(this.profile);
      this.combat = new Combat(this, kit.w, kit.s);
      // Joining late: catch up on the levels the crew already earned.
      for (let i = 1; i < m.level; i++) this.picks.push({ floor: "common", title: "Новый уровень", list: null });
      this.giveGifts();
      for (let i = 0; i < m.stage; i++) this.offerStyle();
      this.lessons = this.profile.stats.runs === 0 ? new Lessons() : null;
      this.walked = 0;
    }
    if (m.camp && !first) {
      const got = this.settle(m.stage * 3, m.stage, false);
      if (got > 0) this.later(3, () => this.toast(`+${got} углей в мастерскую`, "gold", "Они твои, чем бы ни кончился рейс"));
    }
    // Through the mouth of a dungeon, down or back up, or from floor to floor of the abyss: nothing starts anew.
    const deep = m.isle.depth !== undefined;
    const passage = !first && (m.delve || m.at !== null || deep);
    const fell = this.downed || this.dead;
    this.hud = { ...EMPTY_HUD, beacons: passage ? this.hud.beacons : EMPTY_HUD.beacons, phase: m.camp ? "camp" : m.delve ? "delve" : deep ? "abyss" : "beacons", kills: first ? [] : this.hud.kills, level: m.level, time: first ? 0 : this.hud.time };
    this.playing = true;
    this.clearKeepers();
    this.parts = [];
    const up = this.above;
    if (m.delve && !first) this.above = { world: this.world, found: [...this.found] };
    else this.above = null;
    if (passage && !m.delve && up?.world.sum === m.sum) {
      this.loadWorld(up.world);
      for (const id of up.found) this.found.add(id);
    } else this.loadWorld(m.camp ? campWorld(m.stage) : new World(m.seed, m.stage, m.isle));
    this.isleSum = m.sum;
    // Two machines may round differently; then the host's own island is taken instead.
    if (!m.camp && this.world.sum !== m.sum) this.send({ k: "chart" });
    this.snaps = [];
    this.snapClock.reset();
    this.avatars.muster(this.lobbyPlayers.filter((p) => p.slot !== this.slot).map((p) => ({ slot: p.slot, color: this.colorOf(p.slot), cls: this.clsOf(p.slot), skin: p.skin ?? 0, weapon: p.weapons[0] })));
    this.vm.ready((this.combat?.slots ?? []).map((slot) => slot.id));
    this.downed = this.dead = false;
    if (!passage) this.phoenix = true;
    if (!passage && !m.camp) this.opened = { chest: 0, nest: 0, altar: 0 };
    this.met.clear();
    this.sight.clear();
    this.shop = null;
    this.fontDry = false;
    if (!passage || fell) this.hp = Math.max(this.hp, this.stats.maxHp * (m.camp ? 1 : passage ? 0.3 : 0.7));
    this.hands = m.camp && this.combat ? [{ ...this.combat.slots[0] }, { ...this.combat.slots[1] }] : null;
    this.stepOff(m.at);
    const b = this.world.biome;
    this.store.set({ screen: "game", modal: "none", end: null, shop: null, cards: null, toasts: [] });
    if (!passage || m.delve || deep) this.banner(b.name, b.lore, "stage", passage ? 4 : 6.5);
    this.audio.stopLoops();
    this.audio.play(passage ? "altar" : "tram_arrive");
    if (deep) this.deepMusic(m.isle.depth ?? 1);
    else this.audio.setMusic("run", m.stage);
    this.sendXp();
    if (deep) {
      this.later(4.6, () => {
        const trial = this.abyss.now?.trial;
        if (trial && this.abyss.now?.depth === m.isle.depth) this.toast(TRIAL[trial].call, trial === "chase" ? "bad" : "info", TRIAL[trial].hint);
      });
      if ((m.isle.depth ?? 0) === 1) this.later(12, () => this.toast("Не выходите из света", "bad", `Тьма жжёт сильнее с каждой секундой. ${label(this.profile.settings.keys, "flare")}: бросить факел`));
      return;
    }
    if (m.camp) {
      if (m.stage === 0) this.later(2.4, () => this.voice.say("run"));
      return;
    }
    if (passage) return;
    this.offerStyle();
    this.later(1.6, () => {
      if (this.store.state.modal === "none" && !this.downed) this.openPicks();
    });
    this.later(2.4, () => this.voice.say("arrive"));
  }

  /** Leaving the camp: weapons that were only tried go back, own ones chosen before the first island become the kit. */
  private returnTrial() {
    const { hands, combat, profile: p } = this;
    this.hands = null;
    if (!hands || !combat) return;
    const mine = (id: WeaponId) => ownsWeapon(p, id) || hands.some((h) => h.id === id);
    const back = combat.slots.map((s, i) => mine(s.id) ? s : null) as [Slot | null, Slot | null];
    ([0, 1] as const).forEach((i) => {
      if (back[i]) return;
      const other = back[1 - i]?.id;
      const h = hands[i].id !== other ? hands[i] : hands[1 - i];
      back[i] = h;
      combat.hold(i, h.id, h.seal);
    });
    combat.loadAll();
    const [a, b] = combat.slots;
    if (this.stage === 0 && ownsWeapon(p, a.id) && ownsWeapon(p, b.id)) {
      p.kits[p.cls] = { ...kitOf(p), w: [a.id, b.id] };
      saveProfile(p);
    }
  }

  /** Puts the player beside the tram, facing the road to the heart of the island. */
  private stepOff(at: readonly [number, number] | null = null) {
    const slot = Math.max(0, this.session?.slot ?? 0);
    const s = this.world.spawn;
    if (at) {
      const x = at[0] + (slot % 2) * 1.6;
      const z = at[1] + Math.floor(slot / 2) * 1.6;
      this.tricks.drop();
      this.body.place({ x, y: this.world.ground(x, z, this.world.height(x, z) + 1, 1), z }, Math.atan2(this.world.arena.x - x, this.world.arena.z - z));
      return;
    }
    const { arena, footing, tramYaw: a } = this.world;
    const to = new Flow(footing, arena.x, arena.z).next(this.world, s.x, s.z) ?? arena;
    const x = s.x - Math.sin(a) * (slot - 1.5) * 1.6;
    const z = s.z + Math.cos(a) * (slot - 1.5) * 1.6;
    this.tricks.drop();
    this.body.place({ x, y: this.world.ground(x, z, s.y + 3, 1), z }, Math.atan2(to.x - s.x, to.z - s.z));
  }

  /** The host's island arrives in parts; the last one replaces the ground that was built here. */
  private takeChart(m: Extract<HostMsg, { k: "chart" }>) {
    if (m.sum !== this.isleSum || m.i !== this.parts.length) return;
    this.parts.push(m.part);
    if (this.parts.length < m.n) return;
    const dump = readDump(this.parts.join(""), PROP_MODELS);
    this.parts = [];
    if (!dump) return;
    const drops = [...this.drops];
    this.loadWorld(new World(this.world.seed, this.world.stage, this.world.level, dump));
    for (const [id, d] of drops) this.showDrop(id, d.p);
    for (const id of this.hud.used) this.env?.setPoiUsed(id);
    this.stepOff();
  }

  private showDrop(id: number, p: V3) {
    const mesh = this.phials.make();
    mesh.position.set(p.x, p.y, p.z);
    this.view.scene.add(mesh);
    this.drops.set(id, { p, mesh, asked: -Infinity });
  }

  /** Every island opens with a card that changes how the character fights. */
  private offerStyle() {
    this.picks.unshift({ floor: "common", title: "Стиль боя", list: null, style: true });
  }

  private stopPlaying() {
    this.playing = false;
    this.combat = null;
    this.enemies.clear();
    this.avatars.clear();
    this.shots.clear();
    this.hazards.clear();
    this.island.clear();
    this.abyss.clear();
    this.voice.stop();
    this.audio.stopLoops();
    this.input.unlock();
    this.rope = null;
    this.timers = [];
  }

  /** Pays for everything reached so far and not paid yet, so a camp on the way already has something to spend. */
  private settle(beacons: number, bosses: number, win: boolean, r?: RunResult) {
    // The host reports these, so one run can never pay more than a very good real one.
    const kills = Math.min(MAX_PAID_KILLS, (r?.kills ?? this.hud.kills)[this.session?.slot ?? 0] ?? 0);
    const time = Math.min(MAX_PAID_TIME, r?.time ?? this.hud.time);
    const k = DIFFICULTIES[this.difficulty]?.reward ?? 1;
    const embers = Math.round((kills * 0.35 + beacons * 14 + bosses * 60 + (r?.quests ?? this.quests) * QUEST_EMBERS + (win ? 180 : 0) + this.delved.embers) * k);
    const xp = Math.round(embers * 1.5 + time * 0.15);
    const { paid, profile: p } = this;
    const more = Math.max(0, embers - paid.embers);
    p.embers += more;
    p.xp += Math.max(0, xp - paid.xp);
    p.stats.kills += Math.max(0, kills - paid.kills);
    p.stats.bosses += Math.max(0, bosses - paid.bosses);
    this.paid = { embers: paid.embers + more, xp: Math.max(paid.xp, xp), kills: Math.max(paid.kills, kills), bosses: Math.max(paid.bosses, bosses) };
    saveProfile(p);
    this.store.set({ profileRev: this.store.state.profileRev + 1 });
    return more;
  }

  /** Turns run progress into permanent currency. Runs once, also when a run is abandoned. */
  private bank(win: boolean, r?: RunResult) {
    this.returnTrial();
    const p = this.profile;
    // Whoever looks into the first camp and goes home has not been on a run.
    if (r || this.stage > 0 || !this.world.camp) {
      p.stats.runs++;
      p.last = { win, stage: this.stage };
    }
    if (win) {
      p.stats.wins++;
      p.dawn = Math.min(DAWNS.length + 1, p.dawn + 1);
      p.stats.bestTime = p.stats.bestTime ? Math.min(p.stats.bestTime, r?.time ?? 0) : (r?.time ?? 0);
      p.maxDifficulty = Math.max(p.maxDifficulty, Math.min(DIFFICULTIES.length, this.difficulty + 2));
    }
    this.settle(r?.beacons ?? this.stage * 3 + this.lit, r?.bosses ?? this.stage, win, r);
    return { embers: this.paid.embers, xp: this.paid.xp, parts: this.runParts, levelUp: levelFromXp(p.xp) - this.startLevel, light: this.delved.light, points: this.delved.points };
  }

  /** Brass parts for the bench. They are saved at once. */
  private gainParts(n: number) {
    const k = DIFFICULTIES[this.difficulty]?.reward ?? 1;
    const more = Math.min(PARTS_CAP - this.runParts, Math.round(n * k));
    if (more <= 0) return;
    this.runParts += more;
    this.profile.parts += more;
    saveProfile(this.profile);
  }
  /** A conversation in a camp was heard to the end. */
  heardTalk(t: Talk) {
    const p = this.profile;
    p.talks.push(t.id);
    p.parts += PARTS.talk;
    saveProfile(p);
    this.store.set({ profileRev: this.store.state.profileRev + 1 });
    this.audio.play("pickup_spark", { vol: 0.7 });
    this.toast("В гирлянде загорелась лампа", "gold", `Деталей для верстака: +${PARTS.talk}`);
  }

  private finish(r: RunResult) {
    if (!this.playing) return;
    const top = this.profile.maxDifficulty;
    const gain = this.bank(r.win, r);
    const night = this.profile.maxDifficulty > top ? DIFFICULTIES[this.profile.maxDifficulty - 1]?.name ?? "" : "";
    const mastery = WEAPON_IDS.flatMap((id) => {
      const now = masteryLevel(this.profile.mastery[id] ?? 0);
      return now > masteryLevel(this.startMastery[id] ?? 0) ? [{ id, level: now }] : [];
    });
    const names = this.lobbyPlayers.map((p) => ({ slot: p.slot, name: p.name, color: p.color, kills: r.kills[p.slot] ?? 0 }));
    this.stopPlaying();
    this.overlay.clear();
    this.vm.root.visible = false;
    this.audio.setMusic(r.win ? "victory" : "defeat");
    this.voice.say(r.win ? "win" : "lose");
    if (r.win && this.profile.dawn === DAWNS.length) this.voice.say("coda");
    this.store.set({ screen: "end", modal: "none", hud: null, banner: null, build: this.buildList(), end: { ...r, ...gain, dawn: this.profile.dawn, names, dealt: this.tally.read(), night, mastery } });
    this.refreshKeepers();
  }

  // ---------------------------------------------------------------- messages

  send(m: ClientMsg) {
    this.session?.send(m);
  }

  private onSnapshot(s: Snapshot) {
    if (!this.playing) return;
    const last = this.snaps[this.snaps.length - 1];
    if (last && s.time < last.time - 1) this.snaps = [];
    this.snaps.push(s);
    this.snapClock.arrived(s.time, performance.now() / 1000);
    if (this.snaps.length > 16) this.snaps.shift();
  }

  private name(slot: number) {
    return this.lobbyPlayers.find((p) => p.slot === slot)?.name ?? "Фонарщик";
  }
  private colorOf(slot: number) {
    return PLAYER_COLORS[this.lobbyPlayers.find((p) => p.slot === slot)?.color ?? 0] ?? PLAYER_COLORS[0];
  }
  private clsOf(slot: number): ClassId {
    return this.lobbyPlayers.find((p) => p.slot === slot)?.cls ?? CLASS_IDS[0];
  }
  private get slot() {
    return this.session?.slot ?? 0;
  }
  get seat() {
    return this.slot;
  }

  private onMsg(m: HostMsg) {
    switch (m.k) {
      case "welcome":
        if (this.session) this.session.slot = m.slot;
        return;
      case "lobby": {
        const joined = m.players.filter((p) => !this.lobbyPlayers.some((q) => q.slot === p.slot));
        if (this.lobbyPlayers.length && joined.length) {
          this.audio.play("player_join");
          if (this.playing) for (const p of joined) this.toast(`${p.name} в вагоне`, "info");
        }
        this.lobbyPlayers = m.players;
        if (!this.playing) this.difficulty = m.difficulty;
        this.refreshLobby();
        return;
      }
      case "stage":
        this.beginStage(m);
        return;
      case "chart":
        if (this.playing) this.takeChart(m);
        return;
      case "leave":
        if (this.playing) this.toast(`${this.name(m.slot)} сошёл с рейса`, "info");
        this.avatars.remove(m.slot);
        this.mateTrick.delete(m.slot);
        return;
      default:
        if (this.playing) this.onRunMsg(m);
    }
  }

  private onRunMsg(m: Exclude<HostMsg, { k: "welcome" | "lobby" | "stage" | "chart" | "leave" }>) {
    const { fx, audio, overlay } = this;
    if (m.k !== "hud" && m.k !== "dn") this.stalls.note(m.k === "die" ? `погиб ${m.t}` : m.k === "cast" ? `заклинание ${m.s}` : m.k);
    switch (m.k) {
      case "hud": {
        this.onLock(m.lock);
        for (const id of m.used) if (!this.hud.used.includes(id)) this.env?.setPoiUsed(id);
        this.hud = m;
        // Whoever joined late has not seen the chests being opened; the price must be the same for the whole crew.
        this.opened.chest = Math.max(this.opened.chest, m.used.filter((id) => this.world.pois[id]?.kind === "chest").length);
        this.island.hud(m);
        this.abyss.hud(m);
        this.env?.setGate(m.phase === "gate");
        break;
      }
      case "die":
        this.onDeath(m);
        break;
      case "proj":
        this.shots.foe(m.kind, m.list, m.dmg, m.home);
        audio.play("enemy_shoot", { at: { x: m.list[0]?.[0] ?? 0, y: m.list[0]?.[1] ?? 0, z: m.list[0]?.[2] ?? 0 }, vol: m.kind === "queen" || m.kind === "eclipse" ? 0.4 : 0.8, gap: 0.09 });
        break;
      case "tele":
      case "ring":
      case "beams":
      case "pull":
      case "line":
      case "snipe":
      case "zone":
        this.hazards.on(m);
        break;
      case "cue":
        this.island.cue(m.c, m.p);
        break;
      case "quest":
        this.onQuest(m);
        break;
      case "boom":
        fx.element(m.p, m.el === "none" ? "fire" : m.el, m.r);
        audio.play(m.r > 5 ? "explosion_big" : "explosion", { at: m.p, vol: 0.7 });
        this.shakeAt(m.p, 0.35);
        break;
      case "cast":
        this.onCast(m);
        break;
      case "dn":
        for (const [id, dmg, crit, el] of m.list) {
          const v = this.enemies.views.get(id);
          if (!v) continue;
          v.flash = Math.max(v.flash, 0.7);
          // A mate's shot: nobody says where it came from, so it pushes the enemy back.
          jolt(v, { x: -Math.sin(v.yaw), z: -Math.cos(v.yaw) }, clamp(0.3 + dmg / 70, 0.3, 1.1));
          if (this.world.camp) this.meter.add(this.clock, dmg, crit === 1);
          else this.tally.told(ELEMENTS[el] ?? "none", v, dmg, this.clock);
          overlay.number(center(v), dmg, crit === 1, hex(ELEMENT_COLOR[ELEMENTS[el] ?? "none"]), id + 1e5);
        }
        if (m.list.length) overlay.hitmark(false);
        break;
      case "react": {
        const r = REACTIONS[m.r];
        overlay.word(m.p, r.name, hex(r.color));
        fx.explosion(m.p, r.radius + 1, r.color, 0xffffff);
        audio.play("reaction", { at: m.p, vary: 0.1 });
        break;
      }
      case "drop":
        this.showDrop(m.id, m.p);
        break;
      case "taken": {
        const d = this.drops.get(m.id);
        if (!d) break;
        this.view.scene.remove(d.mesh);
        this.drops.delete(m.id);
        fx.burst(d.p, { n: 10, color: 0xffffff, color2: 0x7dffc8, speed: 5, up: 2, size: 0.25, life: 0.4, streak: 1 });
        if (m.by === this.slot) {
          this.heal(22 + this.stats.maxHp * 0.12);
          audio.play("heal");
        }
        break;
      }
      case "level":
        this.picks.push({ floor: "common", title: `Уровень ${m.level}`, list: null });
        this.showLevel(m.level);
        this.heal(this.stats.maxHp * 0.12);
        break;
      case "used":
        this.onUsed(m.id, m.by);
        break;
      case "beacon":
        this.onBeacon(m.i, m.state);
        break;
      case "phase":
        this.onPhase(m);
        break;
      case "lull":
        this.abyss.sing(m);
        break;
      case "revive":
        if (m.slot === this.slot && this.downed && !this.dead) {
          this.stand(0.45);
          this.toast(`${this.name(m.by)} вернул тебе огонь`, "good");
        } else fx.shell(this.avatars.list.get(m.slot)?.snap ?? this.body.p, 0.4, 4, 0.6, 0xffd98a);
        break;
      case "respawn":
        if (this.downed || this.dead) {
          const mate = [...this.avatars.list.values()].find((a) => !(a.snap.flags & (PF.down | PF.dead)));
          if (this.dead && mate) this.body.place({ x: mate.snap.x, y: mate.snap.y + 1, z: mate.snap.z }, this.body.yaw);
          this.stand(0.6);
        }
        break;
      case "fx":
        if (m.by !== this.slot) this.onMateFx(m.by, m.fx);
        break;
      case "floor":
        this.onFloor(m.depth, m.way);
        break;
      case "end":
        this.finish(m.result);
        break;
      default:
        assertNever(m);
    }
  }

  /** A floor of the abyss is behind: its light is saved at once, so not even death takes it back. */
  private onFloor(depth: number, way: Way) {
    const p = this.profile;
    const light = lightFor(depth, way, foulIn(this.build).length);
    const before = deepPoints(p.deep);
    p.deep += light;
    p.deepest = Math.max(p.deepest, depth);
    const points = deepPoints(p.deep) - before;
    this.delved.light += light;
    this.delved.points += points;
    this.delved.embers += FLOOR_EMBERS * depth;
    this.settle(this.stage * 3 + this.lit, this.stage, false);
    this.sparks += 20 + depth * 4;
    const kind = giftAt(depth);
    // A weapon of the abyss has to be held to be understood, so the first ones come early.
    const arms = kind === "arms" ? this.rollDeepArms() : [];
    if (arms.length) this.picks.push({ floor: "epic", title: "Оружие бездны", list: null, arms });
    for (const tier of [kind === "arms" ? (arms.length ? undefined : "deep") : kind, WAYS[way].gift] as const) if (tier) this.picks.push({ floor: "epic", title: TIER[tier].name, list: null, boons: tier });
    this.deepMusic(depth);
    this.audio.play("beacon_done");
    this.flashFx = Math.max(this.flashFx, 0.5);
    this.hazards.clear();
    this.shots.clear();
    this.banner(`Ярус ${depth} пройден`, points > 0 ? `Свет глубины: +${light}. Очков большого дерева: +${points}` : `Свет глубины: +${light}. Он останется с тобой`, "good", 5);
    this.later(2.2, () => {
      if (this.store.state.modal === "none" && !this.downed) this.openPicks();
    });
  }
  private deepMusic(depth: number) {
    this.audio.setMusic("run", DEEP_MUSIC, beltOf(depth).hum);
  }
  /** What the abyss lends: all of its weapons the hero does not hold. */
  private rollDeepArms(): Trophy[] {
    const held = this.combat?.slots.map((q) => q.id) ?? [];
    const seals = [...SEALS];
    return DEEP_ARMS.filter((id) => !held.includes(id)).map((id) => ({ id, seal: seals.splice(Math.floor(this.rng() * seals.length), 1)[0] }));
  }
  /** Whoever walked behind them has dropped what he carried. */
  prize() {
    this.addSparks(60);
    const arms = this.rollDeepArms();
    this.picks.push({ floor: "epic", title: TIER.deep.name, list: null, boons: "deep" });
    if (arms.length === DEEP_ARMS.length) this.picks.push({ floor: "epic", title: "Оружие бездны", list: null, arms });
  }
  addSparks(n: number) {
    this.sparks += n;
  }
  /** The first store of a belt keeps a page left by somebody who went down before. */
  private onNote(mine: boolean) {
    const { note } = beltOf(this.world.level.depth ?? 1);
    if (this.profile.notes.includes(note.id)) return;
    this.profile.notes.push(note.id);
    saveProfile(this.profile);
    this.audio.play("letter");
    if (mine && this.store.state.modal === "none" && !this.downed && !this.abyss.busy) this.openLetter({ ...note, island: 2 });
    else this.toast(note.title, "gold", "Листок лежит в разделе «История»");
  }

  /** Beacons lit on this island. */
  private get lit() {
    return this.hud.beacons.filter((b) => b >= 1).length;
  }

  private onQuest(m: Extract<HostMsg, { k: "quest" }>) {
    // The guest of the circle is the statue that stood in it.
    if (m.q === "duel") this.env?.showPoi(m.id, m.state === "fail");
    if (m.state === "start") {
      this.island.start(m.q, m.id);
      return;
    }
    const win = m.state === "done";
    this.island.end(m.q, m.id, win);
    const info = QUEST_INFO[m.q];
    if (!win) {
      if (m.q === "star") this.toast("Искра погасла", "info", "Упадёт ещё одна");
      else this.toast("Поручение сорвалось", "bad", "Его можно взять снова");
      return;
    }
    this.quests++;
    this.gainParts(PARTS.quest);
    this.toast(info.name, "gold", `Награда: ${info.reward}`);
    switch (m.q) {
      case "fireflies":
      case "valves":
      case "bells":
        this.picks.push({ floor: "rare", title: info.name, list: null });
        break;
      case "anchors":
        this.picks.push({ floor: "epic", title: info.name, list: null });
        break;
      case "pearls":
      case "race":
        this.sparks += 60;
        this.heal(this.stats.maxHp * 0.6);
        break;
      case "star":
        this.sparks += 30;
        this.picks.push({ floor: "common", title: info.name, list: null });
        break;
      case "forge":
      case "duel":
      case "hunt":
        this.picks.push({ floor: "common", title: info.name, list: null, arms: this.rollArms() });
        break;
      default:
        assertNever(m.q);
    }
  }

  /** Three weapons the player does not hold, each with an element of its own. */
  private rollArms(): Trophy[] {
    const held = this.combat?.slots.map((s) => s.id) ?? [];
    const ids = SHELF.filter((id) => !held.includes(id));
    const seals = [...SEALS];
    const take = <T>(list: T[]) => list.splice(Math.floor(this.rng() * list.length), 1)[0];
    return Array.from({ length: Math.min(3, ids.length) }, () => ({ id: take(ids), seal: take(seals) }));
  }

  private onLetter(by: number) {
    const l = nextLetter(this.profile.letters, this.stage);
    if (!l) {
      this.sparks += 40;
      this.toast("Ящик пуст", "info", "На дне нашлось 40 искр");
      return;
    }
    const last = this.profile.letters.length === 8;
    this.profile.letters.push(l.id);
    if (last) this.profile.embers += LETTER_PRIZE;
    saveProfile(this.profile);
    this.audio.play("letter");
    if (by === this.slot && this.store.state.modal === "none" && !this.downed) this.openLetter(l);
    else this.toast(l.title, "gold", "Письмо лежит в разделе «История»");
    if (last) this.toast("Все письма собраны", "gold", `Мастерская получила ${LETTER_PRIZE} углей`);
  }
  private openLetter(letter: Letter) {
    this.store.set({ letter });
    this.setModal("letter");
    this.input.unlock();
    // Pages from the abyss have nobody left to read them aloud.
    if (LETTERS.includes(letter)) this.voice.read(letter, true);
  }

  private onDeath(m: Extract<HostMsg, { k: "die" }>) {
    const { fx, audio, build, stats } = this;
    const def = ENEMIES[m.t];
    const elite = m.rank > 1;
    const cold = ((this.enemies.views.get(m.id)?.status ?? 0) & SF.chill) !== 0;
    this.enemies.remove(m.id);
    // A boss that pays nothing was not beaten: the crew has only left it behind.
    const beaten = def.boss && m.sp > 0;
    fx.death(m.p, def.color, beaten ? 6 : elite ? 2.2 : m.t === "brute" ? 2.4 : 1);
    const mine = m.by === this.slot;
    if ((this.world.roof || this.abyss.here) && m.by >= 0) this.slain++;
    this.abyss.fell(m.id, mine, elite, m.p, beaten);
    audio.play(beaten ? "boss_death" : m.t === "brute" || elite ? "enemy_death_big" : "enemy_death_small", { at: m.p, reach: beaten ? 300 : 60, vary: 0.12 });
    if (m.by >= 0 || beaten) {
      this.sparks += m.sp;
      // Sparks stream to the player: a reward you can see.
      const b = this.body.p;
      for (let i = 0; i < Math.min(m.sp, 6); i++) {
        fx.burst(m.p, { n: 1, color: 0xfff0b0, color2: 0xffb347, speed: 3, size: 0.3, life: 0.55, streak: 1, drag: 0.2, dir: { x: (b.x - m.p.x) * 1.7, y: (b.y + 1 - m.p.y) * 1.7 + 2, z: (b.z - m.p.z) * 1.7 } });
      }
      audio.play("pickup_spark", { vol: 0.35, vary: 0.2, gap: 0.05 });
    }
    if (m.rank && m.by >= 0) {
      this.gainParts(RANKS[m.rank].parts);
      if (m.sp > 0) this.overlay.word(m.p, `+${m.sp} искр`, RANKS[m.rank].color);
    }
    if (m.rank === 3 && m.by >= 0) {
      this.picks.push({ floor: "rare", title: nameOf(m.t, 3), list: null });
      this.toast(`${nameOf(m.t, 3)}: побеждён`, "gold", `Осколок и ${m.sp} искр`);
    }
    if (beaten) {
      this.gainParts(PARTS.boss);
      this.slowmo = 1.4;
      this.flashFx = 1;
      this.shake(1);
      fx.explosion(m.p, 14, def.color);
    }
    if (!mine || !this.combat) return;
    this.skills.kill(m.id);
    this.tricks.killed(m.id);
    this.combat.killed(m.p);
    this.overlay.kill();
    audio.play("kill", { vol: 0.75, vary: 0.08 });
    // Under the ground courage feeds: who fights at arm's length goes on.
    // In the abyss a death gives nothing by itself: there one has to finish it by hand.
    if (this.world.roof && !this.abyss.here && Math.hypot(m.p.x - this.body.p.x, m.p.y - this.body.p.y, m.p.z - this.body.p.z) < CLOSE) {
      this.heal(this.stats.maxHp * (elite ? 0.12 : 0.045));
      fx.burst(m.p, { n: 6, color: 0xd8ffe8, color2: 0x54e8a0, speed: 5, up: 3, size: 0.28, life: 0.5, streak: 1 });
    }
    if (elite || m.t === "brute") this.slowmo = Math.max(this.slowmo, 0.09);
    const id = this.combat.weapon.id;
    this.profile.mastery[id] = (this.profile.mastery[id] ?? 0) + 1;
    if (build.harvest) for (const s of this.combat.spells) s.cd = Math.max(0, s.cd - 0.7 * build.harvest);
    if (build.perpetual) this.combat.perpetual++;
    if (build.popcorn && Math.random() < 0.25 * build.popcorn) this.boom(m.p, 4.4, 75 * stats.dmg * spellScale(this.stage), "fire", 8);
    if (build.whiteout && cold) this.boom(m.p, 5.5, 45 * stats.dmg * spellScale(this.stage), "frost", 3);
  }

  private onCast(m: Extract<HostMsg, { k: "cast" }>) {
    const { fx, audio } = this;
    const mine = m.by === this.slot;
    const c = ELEMENT_COLOR[SPELLS[m.s].element];
    if (!mine) audio.play(`spell_${m.s}`, { at: m.p, vol: 0.7 });
    switch (m.s) {
      case "frost":
        fx.shell(m.p, 1, m.r, 0.5, c);
        fx.light(m.p, c, 90, 0.5);
        fx.burst(m.p, { n: 60, color: 0xffffff, color2: c, speed: m.r * 2.2, size: 0.34, life: 0.55, streak: 1, drag: 2.4 });
        fx.burst(m.p, { n: 24, color: c, speed: m.r * 1.3, size: 1.8, grow: 3, life: 0.6, drag: 3, add: 0.6 });
        break;
      case "well":
        this.wells.push({ p: m.p, r: m.r, t: m.dur });
        fx.shell(m.p, 0.6, 0.9, m.dur, 0xff5fd2, true);
        break;
      case "dome":
        this.domes.push({ p: m.p, r: m.r, t: m.dur });
        fx.shell({ ...m.p, y: m.p.y + 0.2 }, m.r, m.r, m.dur, 0xffc860, true);
        fx.light({ ...m.p, y: m.p.y + 3 }, 0xffc860, 70, 1.2);
        break;
      case "chain":
        if (!mine) {
          let from: V3 = this.avatars.muzzle(m.by) ?? m.p;
          const seen = new Set<number>();
          for (let i = 0; i < 6; i++) {
            const n = this.combat?.nearest(from, i ? 14 : 26, seen);
            if (!n) break;
            seen.add(n.id);
            fx.lightning(from, center(n), c, 0.2, 0.3);
            from = center(n);
          }
        }
        break;
      case "fire":
      case "swarm":
        break;
      default:
        assertNever(m.s);
    }
  }

  private onMateFx(by: number, f: PlayerFx) {
    const { fx, audio } = this;
    const at = this.avatars.muzzle(by);
    switch (f.f) {
      case "throw": {
        const def = WEAPONS[f.w];
        audio.shot(f.w, { at: f.p, vol: 0.5, weight: 0.4 });
        if (isFlying(def.kind)) {
          this.shots.own({ kind: def.kind, p: f.p, v: f.v, from: f.p, grav: ({ arrow: 9, ball: 13, mine: 20 } as Record<string, number>)[def.kind] ?? 0, r: 0, dmg: 0, el: "none", life: 2.4, home: 0, pierce: def.pierce }, false);
        }
        break;
      }
      case "shot":
        if (f.w === "flame") {
          audio.play("shot_flame", { at: f.a, vol: 0.4, gap: 0.25 });
          const m = at ?? f.a;
          const b = f.b[0];
          const l = b ? Math.hypot(b.x - m.x, b.y - m.y, b.z - m.z) : 0;
          if (b && l > 0.5) fx.flame(m, { x: (b.x - m.x) / l, y: (b.y - m.y) / l, z: (b.z - m.z) / l }, Math.max(l, 6), { x: 0, y: 0, z: 0 });
          break;
        }
        if (WEAPONS[f.w].kind === "melee") {
          audio.play("shot_match", { at: f.a, vol: 0.5 });
          fx.slash(f.b, WEAPONS[f.w].color, 0.16, 0.24);
          break;
        }
        if (WEAPONS[f.w].kind === "beam") {
          audio.play("shot_thread", { at: f.a, vol: 0.35, gap: 0.12 });
          for (const b of f.b) fx.beam(at ?? f.a, b, WEAPONS[f.w].color, 0.1, 0.1);
          break;
        }
        audio.shot(f.w, { at: f.a, vol: 0.5, weight: 0.4 });
        for (const b of f.b) {
          if (f.w === "tesla") fx.lightning(at ?? f.a, b, 0xc08bff, 0.08, 0.1);
          else fx.beam(at ?? f.a, b, f.w === "rail" ? 0x7ef0ff : 0xffcf80, f.w === "rail" ? 0.2 : 0.05, f.w === "rail" ? 0.28 : 0.09);
        }
        fx.light(at ?? f.a, 0xffc070, 12, 0.07);
        break;
      case "nade":
        this.shots.own({ kind: "nade", p: f.p, v: f.v, grav: 17, r: 5.2, dmg: 0, el: "none", life: 4, home: 0 }, false);
        break;
      case "fireball":
        this.shots.own({ kind: "fireball", p: f.p, v: f.v, grav: 6, r: 6.2, dmg: 0, el: "fire", life: 4, home: 0 }, false);
        break;
      case "swarm":
        for (let i = 0; i < 12; i++) {
          this.shots.own({ kind: "fly", p: f.p, v: { x: (Math.random() - 0.5) * 20, y: 6 + Math.random() * 6, z: (Math.random() - 0.5) * 20 }, grav: 0, r: 0, dmg: 0, el: "light", life: 3.2, home: 1 }, false);
        }
        break;
      case "dash":
        fx.burst({ ...f.p, y: f.p.y + 1 }, { n: 14, color: 0xffe0a0, color2: this.colorOf(by), speed: 4, size: 0.4, life: 0.4, streak: 1 });
        audio.play("dash", { at: f.p, vol: 0.5 });
        break;
      case "trick":
        if (f.to) {
          fx.lightning(f.p, f.to, 0x5fe3d0, 0.16, 0.3);
          audio.play("ghost_cut", { at: f.to, vol: 0.6 });
        } else if (f.on) {
          this.mateTrick.set(by, { t: f.c === "stargazer" ? 7 : 60, star: f.c === "stargazer" ? f.p : null });
          audio.play(f.c === "stargazer" ? "star_hit" : "valve", { at: f.p, vol: 0.5 });
        } else {
          if (f.c === "stargazer") fx.star(f.p, 0xffe9a0);
          else audio.play("geyser", { at: f.p, vol: 0.4, rate: 1.3 });
          this.mateTrick.delete(by);
        }
        break;
      case "slam":
        fx.slam(f.p, f.r, CLASSES[this.clsOf(by)].color);
        audio.play("slam", { at: f.p, vol: 0.8 });
        this.shakeAt(f.p, 0.6);
        break;
      case "skill":
        this.onMateSkill(f);
        break;
      default:
        assertNever(f);
    }
  }

  private onMateSkill(f: Extract<PlayerFx, { f: "skill" }>) {
    const { fx, audio } = this;
    const color = CLASSES[f.c].color;
    switch (f.c) {
      case "gunner":
        fx.shell(f.p, 0.5, 5, 0.5, color);
        fx.burst(f.p, { n: 20, color: 0xfff0c0, color2: color, speed: 8, up: 3, size: 0.2, life: 1, gravity: -2, drag: 2.5 });
        audio.play("skill_gunner", { at: f.p, vol: 0.7 });
        break;
      case "runner":
        for (const b of f.b) {
          fx.lightning(f.p, b, 0xc69bff, 0.3, 0.45);
          fx.lightning(f.p, b, 0x5fe3d0, 0.16, 0.6);
        }
        fx.light(f.p, color, 80, 0.35);
        audio.play("skill_runner", { at: f.p, vol: 0.7 });
        break;
      case "stoker":
        fx.burst(f.p, { n: 14, color: 0xcfc6bb, color2: 0xa79f98, speed: 5, size: 0.9, grow: 3, life: 0.9, drag: 3, add: 0, shape: SHAPE.puff });
        audio.play("skill_tank", { at: f.p, vol: 0.7 });
        break;
      case "stargazer":
        audio.play("skill_star", { at: f.p, vol: 0.7 });
        f.b.forEach((b, i) => this.later(0.3 + i * 0.09, () => {
          fx.star(b, 0xffe9a0);
          audio.play("star_hit", { at: b, vol: 0.7, gap: 0.02 });
        }));
        break;
      default:
        assertNever(f.c);
    }
  }

  private onUsed(id: number, by: number) {
    const poi = this.world.pois[id];
    if (!poi) return;
    this.env?.setPoiUsed(id);
    const p = { x: poi.x, y: poi.y + 1.2, z: poi.z };
    const mine = by === this.slot;
    switch (poi.kind) {
      case "chest":
        this.audio.play("chest_open", { at: p });
        this.fx.explosion(p, 2, 0xffc860);
        // Paid only now: a friend may have opened it a moment earlier.
        if (mine) this.sparks = Math.max(0, this.sparks - this.cost(poi));
        this.opened.chest++;
        this.picks.push({ floor: "common", title: mine ? "Сундук звездочётов" : `Сундук открывает ${this.name(by)}`, list: null });
        break;
      case "stash":
        this.audio.play("pickup", { at: p });
        this.fx.burst(p, { n: 26, color: 0xffffff, color2: 0xffd070, speed: 6, up: 5, size: 0.3, life: 0.8, gravity: 8 });
        this.sparks += STASH;
        this.toast(`Тайник: +${STASH} искр`, "gold");
        break;
      case "nest":
        this.audio.play("chest_open", { at: p });
        this.fx.explosion(p, 3.4, 0xd68bff);
        if (this.hud.phase === "delve" && Math.hypot(poi.x - this.world.arena.x, poi.z - this.world.arena.z) < 20) {
          this.picks.push({ floor: "epic", title: "Сокровище глубины", list: null });
          this.sparks += 90;
          this.gainParts(PARTS.beacon);
          break;
        }
        if (this.opened.nest++) this.again("Сокровище гнезда");
        else {
          this.picks.push({ floor: "rare", title: "Сокровище гнезда", list: null });
          this.sparks += 40;
        }
        break;
      case "altar":
        this.audio.play("altar", { at: p });
        this.fx.explosion(p, 3, 0xff4d6d);
        if (mine) {
          this.hp = Math.max(1, this.hp - this.stats.maxHp * 0.4);
          this.hurtFx = 1;
          if (this.opened.altar++) this.again("Дар алтаря");
          else this.picks.push({ floor: "epic", title: "Дар алтаря", list: null });
        }
        break;
      case "well":
        this.audio.play("heal", { at: p });
        this.fx.shell(p, 0.5, 9, 0.9, 0x6fffe0);
        this.fx.burst(p, { n: 40, color: 0xffffff, color2: 0x6fffe0, speed: 7, up: 5, size: 0.4, life: 0.9, gravity: 6 });
        if (Math.hypot(this.body.p.x - poi.x, this.body.p.z - poi.z) < 14) this.heal(this.stats.maxHp * 0.75);
        break;
      case "mailbox":
        this.fx.burst(p, { n: 14, color: 0xffffff, color2: 0xffd98a, speed: 3, up: 3, size: 0.25, life: 0.8 });
        this.onLetter(by);
        break;
      case "shrine":
        this.audio.play("altar", { at: p });
        this.fx.explosion(p, 4, 0xa040ff);
        this.shakeAt(p, 0.5);
        this.picks.push({ floor: "epic", title: "Осквернённый алтарь", list: null, boons: "corrupt" });
        if (mine) this.later(0.6, () => {
          if (this.store.state.modal === "none" && !this.downed) this.openPicks();
        });
        break;
      case "cache":
        this.audio.play("chest_open", { at: p });
        this.fx.explosion(p, 2, 0xffb45c);
        if (mine) this.toast("Тайник старателя", "gold", "Уголь, факел и две латуни для Крохи");
        this.onNote(mine);
        this.sparks += 15;
        break;
      case "quest":
      case "beacon":
      case "gate":
      case "tram":
      case "font":
      case "rift":
      case "door":
      case "hearth":
      case "cave":
      case "haven":
        break;
      default:
        assertNever(poi.kind);
    }
  }

  /** The second nest or altar of an island pays in sparks. */
  private again(what: string) {
    const n = Math.round(70 * (1 + this.stage * 0.5));
    this.sparks += n;
    this.toast(`${what}: +${n} искр`, "gold", "Осколок на острове один, и он уже у тебя");
  }

  private onLock(now: HudState["lock"]) {
    const was = this.hud.lock;
    this.env?.setLock(now);
    if (now && !was) {
      this.locked = false;
      this.audio.play("wave_warning");
      this.toast("Зал заперт", "bad", "Выход откроется, когда здесь никого не останется");
      this.shake(0.5);
    } else if (was && !now && this.hud.phase === "delve") {
      const p = { x: was.x, y: this.world.height(was.x, was.z) + 1, z: was.z };
      this.audio.play("beacon_done", { vol: 0.7 });
      this.fx.shell(p, 1, was.r, 0.9, 0xb8a0ff);
      this.sparks += HALL;
      this.toast(`Зал открыт: +${HALL} искр`, "gold");
    }
  }
  /** Shut in with the rest. Anybody may still come in from outside. */
  private locked = false;
  private keepIn() {
    const { lock } = this.hud;
    if (!lock) return;
    const { p, v } = this.body;
    const dx = p.x - lock.x;
    const dz = p.z - lock.z;
    const d = Math.hypot(dx, dz) || 1;
    if (d < lock.r - 0.8) this.locked = true;
    if (!this.locked || d <= lock.r - 0.5) return;
    p.x = lock.x + (dx / d) * (lock.r - 0.5);
    p.z = lock.z + (dz / d) * (lock.r - 0.5);
    const out = (v.x * dx + v.z * dz) / d;
    if (out > 0) {
      v.x -= (out * dx) / d;
      v.z -= (out * dz) / d;
    }
  }

  private onBeacon(i: number, state: "start" | "done") {
    const poi = this.world.pois.filter((p) => p.kind === "beacon")[i];
    if (state === "start") {
      this.audio.play("beacon_start");
      this.audio.play("wave_warning", { vol: 0.7 });
      this.toast("Маяк разгорается", "gold", "Держитесь рядом, пока он не вспыхнет");
      this.voice.say("beacon");
      return;
    }
    const top = { x: poi.x, y: poi.y + 7.5, z: poi.z };
    this.audio.play("beacon_done");
    this.fx.shell(top, 1, 45, 1.3, 0xffc060);
    this.fx.light(top, 0xffb050, 260, 1.4);
    this.fx.burst(top, { n: 90, color: 0xfff4d0, color2: 0xffa040, speed: 24, size: 0.5, life: 1.4, streak: 1, drag: 1.4, gravity: 5 });
    this.flashFx = 0.9;
    this.shake(0.7);
    this.heal(this.stats.maxHp * 0.35);
    this.sparks += 20;
    this.gainParts(PARTS.beacon);
    const lit = this.hud.beacons.filter((b, n) => b >= 1 || n === i).length;
    this.toast(`Маяк горит. ${lit} из 3`, "gold", lit < 3 ? "Вастро отзывается на свет" : "Печать в центре острова открыта");
  }

  private onPhase(m: Extract<HostMsg, { k: "phase" }>) {
    this.hud = { ...this.hud, phase: m.phase };
    switch (m.phase) {
      case "beacons":
      case "camp":
      case "delve":
        break;
      case "abyss":
        if (!m.boss) break;
        this.banner(ENEMIES[m.boss].name, "Хозяин яруса. Света хватит только на одну схватку", "boss", 4.2);
        this.audio.play("boss_intro");
        this.later(1.1, () => this.audio.play("boss_roar"));
        this.audio.setMusic("boss");
        this.shake(0.8);
        break;
      case "gate":
        this.env?.setGate(true);
        this.voice.say("beacons");
        break;
      case "boss":
        if (m.boss) this.banner(ENEMIES[m.boss].name, BOSS_TITLES[m.boss] ?? "", "boss", 4.2);
        this.audio.play("boss_intro");
        this.later(1.1, () => this.audio.play("boss_roar"));
        this.audio.setMusic("boss");
        this.voice.say("boss");
        this.shake(0.8);
        break;
      case "depart":
        this.picks.push({ floor: "epic", title: "Наследство хозяина острова", list: null });
        this.audio.setMusic("run");
        this.voice.say("bossDown");
        this.hazards.clear();
        this.shots.clear();
        if (this.stage < BIOMES.length - 1) {
          this.later(2, () => this.audio.play("tram_arrive"));
          this.banner("Остров свободен", "Трамвай ждёт у края и отвезёт в лагерь", "good", 5);
        } else this.banner("Вастро просыпается", "Свет возвращается домой", "good", 6);
        break;
      default:
        assertNever(m.phase);
    }
  }

  // ---------------------------------------------------------------- player state

  recalc() {
    const s = baseStats();
    CLASSES[this.profile.cls].apply(s);
    applyTree(s, takenBy(this.profile));
    this.rules = flagsOf(takenBy(this.profile));
    for (const u of UPGRADES) {
      const l = this.profile.upgrades[u.id] ?? 0;
      if (l) u.apply?.(s, l);
    }
    for (const id of this.profile.worn) CHARM_BY_ID.get(id)?.apply(s);
    for (const [id, n] of Object.entries(this.build)) PERK_BY_ID.get(id)?.apply?.(s, n);
    settle(s);
    if (this.build.e_heart) s.maxHp += 8 * this.abyss.trophies;
    const grew = s.maxHp - this.stats.maxHp;
    this.stats = s;
    if (grew > 0 && this.playing) this.hp += grew;
    this.hp = Math.min(this.hp, s.maxHp);
  }
  private sendXp() {
    const { xp, ignite, cold, spread } = this.stats;
    this.send({ k: "xp", mul: xp, burn: ignite, cold, spread });
  }

  heal(v: number, quiet = false) {
    v *= this.stats.heal;
    if (this.downed || this.dead || v <= 0) return;
    const before = this.hp;
    this.hp = Math.min(this.stats.maxHp, this.hp + v);
    if (!quiet && this.hp - before > 4) {
      this.fx.burst({ ...this.body.p, y: this.body.p.y + 0.4 }, { n: 8, color: 0xffffff, color2: 0x7dffc8, speed: 1.5, up: 3, size: 0.2, life: 0.7, spread: 1.4 });
    }
  }

  get standing() {
    return !this.downed && !this.dead;
  }
  /** Share of health lost, for everything that grows with danger. */
  get wounds() {
    return clamp01(1 - this.hp / this.stats.maxHp);
  }
  /** A shield above the usual limit; the extra part melts away on its own. */
  addShield(v: number, share = 0.6) {
    if (this.downed || this.dead || v <= 0) return;
    this.overCap = Math.max(this.stats.shield, this.stats.maxHp * share);
    this.shield = Math.min(Math.max(this.shield, this.overCap), this.shield + v);
  }
  canBleed(share: number) {
    return this.hp > this.stats.maxHp * share + 1;
  }
  bleed(share: number) {
    this.hp = Math.max(1, this.hp - this.stats.maxHp * share);
    this.hurtFx = Math.max(this.hurtFx, 0.45);
    const p = this.body.p;
    this.fx.burst({ ...p, y: p.y + 1.1 }, { n: 14, color: 0xffb090, color2: 0xff3b5c, speed: 3.5, up: 1, size: 0.14, life: 0.7, gravity: 6 });
  }

  /** Choosing a card in co-op cannot pause the world, so it shields instead. */
  private get shielded() {
    const m = this.store.state.modal;
    return (m === "perks" || m === "trophy" || m === "letter") && this.pickOpen < 8;
  }

  /** The dark takes a share of health; armor and shields know nothing about it. */
  scorch(share: number) {
    if (!this.standing || this.shielded) return;
    this.hp -= share * this.stats.maxHp * this.stats.dark;
    this.lastHurt = 0;
    if (this.hp <= 0) this.fallDown();
    else this.weak();
  }
  /** Small repeated harm: it neither pushes nor gives a moment of safety. */
  chip(dmg: number) {
    if (this.downed || this.dead || dmg <= 0 || this.shielded) return;
    dmg *= (1 - this.stats.armor) * this.stats.taken * this.skills.taken() * this.abyss.taken();
    this.lastHurt = 0;
    const absorbed = Math.min(this.shield, dmg);
    this.shield -= absorbed;
    this.hp -= dmg - absorbed;
    this.hurtFx = Math.min(0.8, this.hurtFx + 0.22);
    this.audio.play("hurt", { vary: 0.15, vol: 0.45, gap: 0.3 });
    if (this.hp <= 0) this.fallDown();
    else this.weak();
  }
  /** Talk on the road, when nothing has happened and nobody has spoken for a while. */
  private chat() {
    if (this.voice.quiet < CHAT_AFTER || this.downed || this.hud.phase !== "beacons" || this.enemies.views.size > 3 || this.store.state.modal !== "none") return;
    this.voice.say("calm");
  }
  private weak() {
    if (this.lowT > 0 || this.hp > this.stats.maxHp * 0.25) return;
    this.lowT = 75;
    this.voice.say("lowHp");
  }

  hurt(dmg: number, from: V3, knock = 0) {
    const { body, stats, build } = this;
    if (body.invuln > 0 || this.downed || this.dead || dmg <= 0) return;
    if (this.shielded) return;
    const kept = this.tricks.block(dmg, from);
    if (kept <= 0) {
      // One blow is one blow, even on iron.
      body.invuln = 0.12;
      return;
    }
    dmg = kept * (1 - stats.armor) * stats.taken * this.skills.taken() * this.abyss.taken();
    if (this.inDome) dmg *= 0.7;
    this.lastHurt = 0;
    const absorbed = Math.min(this.shield, dmg);
    this.shield -= absorbed;
    if (absorbed > 0 && this.shield <= 0) this.audio.play("shield_break");
    this.hp -= dmg - absorbed;
    body.invuln = 0.45;
    this.hurtFx = Math.min(1, this.hurtFx + 0.35 + dmg / stats.maxHp);
    this.shake(clamp(dmg / 40, 0.25, 0.8));
    this.audio.play("hurt", { vary: 0.1 });
    this.vm.flinch(clamp(dmg / 30, 0.4, 1.3));
    const dx = from.x - body.p.x;
    const dz = from.z - body.p.z;
    this.overlay.hurtFrom(Math.atan2(dx, dz));
    if (knock) {
      const l = Math.hypot(dx, dz) || 1;
      body.v.x -= (dx / l) * knock;
      body.v.z -= (dz / l) * knock;
      body.v.y = Math.max(body.v.y, knock * 0.45);
    }
    if (build.thorns) this.boom({ ...body.p, y: body.p.y + 1 }, 5, 80 * build.thorns * stats.dmg * spellScale(this.stage), "none", 10);
    if (build.iceskin && this.simTime > this.iceT) {
      this.iceT = this.simTime + 5;
      this.boom({ ...body.p, y: body.p.y + 1 }, 7, 40 * stats.dmg * spellScale(this.stage), "frost", 6);
    }
    if (this.hp <= 0) this.fallDown();
    else {
      this.skills.hurt(this.hp / stats.maxHp);
      this.weak();
    }
  }

  private fallDown() {
    this.hp = 0;
    if (this.build.phoenix && this.phoenix) {
      this.phoenix = false;
      this.hp = this.stats.maxHp * 0.5;
      this.body.invuln = 2;
      this.boom({ ...this.body.p, y: this.body.p.y + 1 }, 9, 300 * spellScale(this.stage), "fire", 16);
      this.flashFx = 0.9;
      this.toast("Феникс вернул тебя", "gold");
      this.audio.play("revived");
      return;
    }
    if (this.abyss.survive()) {
      this.hp = this.stats.maxHp * 0.25;
      this.body.invuln = 1.6;
      this.boom({ ...this.body.p, y: this.body.p.y + 1 }, 9, 160 * this.stats.dmg * spellScale(this.stage), "void", 24);
      this.flashFx = 0.7;
      this.slowmo = 0.5;
      this.toast("Ещё не конец", "gold", "До следующего яруса второго раза не будет");
      this.audio.play("revived");
      return;
    }
    this.downed = true;
    this.downT = DOWN_TIME;
    this.spareT = this.spares > 0 ? 2.4 : 0;
    this.tricks.drop();
    this.rope = null;
    if (this.store.state.modal !== "pause") this.closeModal();
    this.audio.play("downed");
  }

  private stand(f: number) {
    this.downed = this.dead = false;
    this.spareT = 0;
    this.hp = Math.max(this.hp, this.stats.maxHp * f);
    this.shield = this.stats.shield;
    this.body.invuln = 2.2;
    this.fx.shell({ ...this.body.p, y: this.body.p.y + 1 }, 0.5, 7, 0.7, 0xffd98a);
    this.boom({ ...this.body.p, y: this.body.p.y + 1 }, 7, 40 * spellScale(this.stage), "light", 18);
    this.audio.play("revived");
  }

  /** Strength and element of an explosion of the hero's own. */
  volcano(dmg: number, el: Element): { dmg: number; el: Element } {
    return this.build.volcano ? { dmg: dmg * 1.6, el: el === "none" ? "fire" : el } : { dmg, el };
  }
  /** `by` is the weapon that set it off, if one did. */
  boom(p: V3, r: number, dmg: number, el: Element, kb: number, fx = true, by?: WeaponId) {
    ({ dmg, el } = this.volcano(dmg, el));
    if (by) this.tally.blast(by, el, p, r * this.stats.aoe, this.clock);
    this.send({ k: "boom", p, r: Math.min(40, r * this.stats.aoe), dmg: Math.round(dmg), el, kb, fx, rx: 1 + (this.build.alchemy ?? 0) });
  }

  orbiters(): readonly V3[] {
    return this.orbs;
  }
  later(t: number, f: () => void) {
    this.timers.push({ t, f });
  }
  shake(v: number) {
    this.trauma = Math.min(1, this.trauma + v * this.profile.settings.shake);
  }
  shakeAt(p: V3, v: number) {
    const d = Math.hypot(p.x - this.body.p.x, p.z - this.body.p.z);
    if (d < 34) this.shake(v * (1 - d / 34) * 0.8);
  }
  kick(k: number) {
    // The aim itself is moved by `Recoil`; this is only the shudder on top, the same for every hero.
    const m = 1 - 0.45 * this.vm.aiming.k;
    this.punch.vy += k * 0.42 * m;
    this.punch.vx += (Math.random() - 0.5) * k * 0.4 * m;
  }
  /** Something solid was hit: things on the island sway, trees drop leaves. */
  knock(p: V3, n: V3, power: number) {
    const what = this.env?.knock(p, n, power);
    if (what?.startsWith("tree")) this.fx.burst({ ...p, y: p.y + 2.2 }, { n: Math.ceil(3 * power), color: this.world.biome.grassB, color2: this.world.biome.tip, speed: 1.6, size: 0.16, life: 1.5, gravity: 2.4, drag: 1.6, add: 0, spread: 1.3, shape: SHAPE.shard });
  }
  get runTime() {
    return this.hud.time;
  }
  /** Time of the host as it is shown here. */
  get simTime() {
    return this.clock;
  }

  // ---------------------------------------------------------------- frame

  private play(dt: number, real: number) {
    const { input, body, stats, combat, fx, audio } = this;
    if (!combat || !this.env) return;
    const modal = this.store.state.modal;
    this.keys(modal);
    const set = this.profile.settings;
    const control = input.locked && modal === "none" && !this.downed && !this.dead;
    const look = input.locked && modal === "none";
    if (look) body.turn(input.dx, input.dy, slowed(set.sensitivity, this.vm.aiming), set.invertY);
    if (dt > 0) body.recoil.update(dt);
    this.interpolate(dt);

    if (dt > 0) {
      for (let i = this.timers.length - 1; i >= 0; i--) {
        this.timers[i].t -= dt;
        if (this.timers[i].t <= 0) this.timers.splice(i, 1)[0].f();
      }
      this.vitals(dt);
      if (!this.dead) {
        this.tricks.update(dt, control);
        body.update(dt, control ? input : null, stats, this.world);
        this.keepIn();
        const fire = this.world.haven?.line;
        if (fire && this.hp < stats.maxHp && Math.hypot(fire.x - body.p.x, fire.z - body.p.z) < HAVEN_R) this.hp = Math.min(stats.maxHp, this.hp + stats.maxHp * WARMTH * dt);
        this.bodyEvents();
        if (this.lessons && control) {
          if (body.grounded && body.speed > 3 && (this.walked += dt) > 1.2) this.lessons.did("move");
          if (this.vm.aiming.k > 0.8) this.lessons.did("aim");
        }
        this.skills.update(dt, control);
      }
      this.island.update(dt);
      this.abyss.update(dt);
      this.flareT -= dt;
      if (control && input.hit("flare")) this.throwFlare();
      this.scout(dt);
      combat.update(dt, control && !this.tricks.guarding);
      this.zones(dt);
      this.orbit(dt);
      this.hazards.update(dt);
      this.shots.update(dt);
      this.pickups(dt);
      this.enemies.update(dt);
      this.ailments(dt);
      this.avatars.update(dt);
      this.mates(dt);
      this.interact(dt, control);
      this.stateT += dt;
      if (this.stateT >= 0.05) {
        this.stateT = 0;
        this.sendState();
      }
    }
    this.camp.update(real);
    fx.update(this.world.camp ? real : dt);
    this.camera(real, dt);
    const cam = this.view.camera;
    const posing = modal === "camp" && this.store.state.camp === "mirror";
    if (posing) {
      this.camp.frame(cam);
      cam.updateMatrixWorld();
    }
    this.hud.beacons.forEach((b, i) => this.env?.setBeacon(i, b, this.hud.active === i));
    const lit = this.hud.beacons.reduce((a, b) => a + (b >= 1 ? 1 : b * 0.3), 0);
    this.env.sky.ignite = clamp01((this.stage + lit / 3.4 + (this.hud.phase === "depart" ? 0.4 : 0)) / 3);
    this.env.update(cam.position, new THREE.Vector3(body.p.x, body.p.y, body.p.z), real);
    audio.listener(cam.position, body.yaw);
    this.listen(real);
    let near = 0;
    for (const v of this.enemies.views.values()) if (Math.hypot(v.x - body.p.x, v.z - body.p.z) < 34) near += ENEMIES[v.type].cost;
    // Under the ground the drums fall silent only by the fire.
    const fire = this.world.haven?.line;
    const drums = this.abyss.here ? this.abyss.drums : this.hud.phase !== "delve" || (fire && Math.hypot(fire.x - body.p.x, fire.z - body.p.z) < HAVEN_R) ? 0 : this.hud.lock ? 1 : 0.7;
    audio.setHeat(clamp01(near / 7 + (this.hud.active >= 0 ? 0.6 : 0) + drums), clamp01((near - 9) / 9 + (this.hud.lock ? 0.6 : 0) + (this.skills.barrage > 0 ? 0.6 : 0) + this.wounds * 0.3), real);
    audio.mood(this.downed ? 1 : clamp01((0.3 - this.hp / stats.maxHp) * 2.6), this.slowmo > 0.1 && this.session?.solo ? 1 : 0);
    audio.loop("low_health_loop", !this.downed && !this.dead && this.hp / stats.maxHp < 0.3 ? 0.8 : 0);
    audio.loop("slide_loop", body.sliding && dt > 0 ? 0.6 : 0, clamp(body.speed / 14, 0.7, 1.4));
    const b = this.hud.active >= 0 ? this.world.pois.filter((p) => p.kind === "beacon")[this.hud.active] : null;
    const bd = b ? Math.hypot(b.x - body.p.x, b.z - body.p.z) : 99;
    audio.loop("beacon_loop", b && bd < 40 ? 0.7 * (1 - bd / 40) : 0, 0.8 + (this.hud.beacons[this.hud.active] ?? 0) * 0.6);
    const at = onScreen(cam, body.look());
    this.vm.update(dt || real * 0.0001, {
      aim: control && input.down("aim") && !this.tricks.guarding, at, aspect: cam.aspect,
      speed: body.speed, grounded: body.grounded, sliding: body.sliding, dx: look ? input.dx : 0, dy: look ? input.dy : 0,
      reload: combat.reloadT > 0 ? 1 - combat.reloadT / combat.reloadDur : 0, vy: body.v.y, charge: combat.charge,
      door: this.tricks.guarding ? { left: this.tricks.door, heat: this.tricks.heat } : null,
      visible: !this.downed && !this.dead && !posing,
    });
    this.post(real);
    this.overlay.draw(dt, cam, {
      plates: modal === "none" && !this.mapOpen ? this.plates() : [],
      crosshair: !this.downed && !this.dead && modal === "none" && !this.mapOpen, markers: this.mapOpen || modal === "camp" ? [] : this.markers(), chart: modal === "none" && !this.abyss.here ? this.sheet() : null, yaw: body.yaw, charge: combat.charge,
      spread: (combat.weapon.spread * (combat.weapon.kind === "arc" || combat.weapon.kind === "cone" ? 0.25 : 1) + combat.bloom) * steadied(this.vm.aiming), mark: this.tricks.mark, aiming: this.vm.aiming, at,
    });
    // Shards nobody has looked at call again every now and then.
    this.nagT = this.picks.length && modal === "none" ? this.nagT + real : 0;
    if (this.nagT > 14) {
      this.nagT = 0;
      this.audio.play("card_open", { vol: 0.45 });
    }
    this.uiT -= real;
    if (this.uiT <= 0) {
      this.pushHud(HUD_STEP - this.uiT);
      this.uiT = HUD_STEP;
    }
  }

  /** Doors and stars of the others: they stay until their owner says otherwise. */
  private mates(dt: number) {
    const { fx } = this;
    for (const [slot, m] of this.mateTrick) {
      const s = this.avatars.list.get(slot)?.snap;
      m.t -= dt;
      if (!s || m.t <= 0) {
        this.mateTrick.delete(slot);
        continue;
      }
      if (m.star) {
        if (Math.random() < dt * 20) fx.burst(m.star, { n: 1, color: 0xffffff, color2: 0xffe07a, speed: 0.2, size: 1.5, life: 0.16, shape: SHAPE.glint });
        continue;
      }
      const rim = Array.from({ length: 5 }, (_, i) => {
        const a = s.yaw + (i / 4 - 0.5) * 1.7;
        return { x: s.x + Math.sin(a) * 1.05, z: s.z + Math.cos(a) * 1.05 };
      });
      for (const y of [0.35, 1.75]) rim.slice(1).forEach((q, i) => fx.beam({ ...rim[i], y: s.y + y }, { ...q, y: s.y + y }, CLASSES.stoker.color, 0.1, Math.max(dt * 2, 0.02)));
      for (const q of rim) fx.beam({ ...q, y: s.y + 0.35 }, { ...q, y: s.y + 1.75 }, CLASSES.stoker.color, 0.05, Math.max(dt * 2, 0.02));
    }
  }

  private bodyEvents() {
    const { body, audio, fx, build, stats } = this;
    for (const e of body.events.splice(0)) {
      switch (e.e) {
        case "jump":
          audio.play(e.air ? "jump_double" : "jump", { vol: 0.6 });
          if (e.air) this.lessons?.did("leap");
          if (e.air) fx.burst(body.p, { n: 12, color: 0xfff0c0, color2: 0x8ff0e0, speed: 4, size: 0.3, life: 0.4, drag: 4 });
          break;
        case "land":
          this.dip = Math.min(0.32, e.speed * 0.012);
          audio.play("land", { vol: clamp(e.speed / 22, 0.15, 0.9) });
          this.skills.land(e.pound, { ...body.p });
          this.combat?.landed();
          if (e.speed > 10) {
            const n = Math.round(clamp(e.speed * 0.5, 5, 14));
            for (let i = 0; i < n; i++) {
              const a = (i / n) * Math.PI * 2;
              fx.burst({ ...body.p, y: body.p.y + 0.12 }, { n: 1, color: 0xa79f98, speed: 0.4, size: 0.35, grow: 1.5, life: 0.6, drag: 4, add: 0, shape: SHAPE.puff, dir: { x: Math.cos(a) * e.speed * 0.3, y: 0.3, z: Math.sin(a) * e.speed * 0.3 } });
            }
          }
          if (e.speed > 24) {
            this.shake(0.3);
            fx.burst(body.p, { n: 18, color: 0xa0b0c8, speed: 7, up: 1, size: 0.7, grow: 1.5, life: 0.6, add: 0.1, drag: 4 });
          }
          break;
        case "dash":
          audio.play("dash");
          this.lessons?.did("dash");
          this.skills.dash();
          this.abyss.dashed();
          this.punch.vy -= 0.4;
          this.send({ k: "fx", fx: { f: "dash", p: { ...body.p } } });
          if (this.combat) this.combat.breathT = build.breath ? 2.5 : 0;
          if (build.trail) this.boom({ ...body.p, y: body.p.y + 0.8 }, 4.5, 60 * build.trail * stats.spell * spellScale(this.stage), "fire", 8);
          break;
        case "slide":
          this.lessons?.did("slide");
          if (build.slideload) {
            this.combat?.topUp(0.4 * build.slideload);
            audio.play("reload_end", { vol: 0.6 });
          }
          break;
        case "pad":
          audio.play("jumppad");
          fx.shell({ ...body.p, y: body.p.y + 0.3 }, 0.5, 4, 0.5, 0x6ff0ff);
          break;
        case "step":
          audio.play(`footstep_${1 + Math.floor(Math.random() * 3)}`, { vol: 0.4, vary: 0.12 });
          break;
        case "fall":
          this.hp = Math.max(1, this.hp - stats.maxHp * 0.2);
          this.hurtFx = 1;
          audio.play("hurt");
          this.toast("Бездна вернула тебя", "bad", "Падение стоит пятой части здоровья");
          break;
        case "lungeEnd":
          this.skills.lungeEnd();
          break;
        default:
          assertNever(e);
      }
    }
  }

  private vitals(dt: number) {
    const s = this.stats;
    this.lastHurt += dt;
    if (this.downed && !this.dead) {
      if (this.spareT > 0) {
        this.spareT -= dt;
        if (this.spareT <= 0) {
          this.spares--;
          this.stand(0.5);
          this.toast("Запасной фитиль сгорел", "bad", this.spares > 0 ? `Осталось: ${this.spares}` : "Больше запасных нет");
        }
      } else {
        this.downT -= dt;
        if (this.downT <= 0) this.dead = true;
      }
      return;
    }
    if (this.dead) return;
    // Down in the abyss wounds do not close by themselves: only by the fire, or with the blood of others.
    const rest = this.lastHurt > 5 && !this.build.berserk && !s.drain && (!this.abyss.here || this.abyss.calm) ? 5 : 0;
    this.hp = Math.min(s.maxHp, this.hp + (s.regen * (this.abyss.here && !this.abyss.calm ? 0.35 : 1) + rest) * s.regenMul * s.heal * dt);
    if (s.drain && !this.world.camp && this.hp > s.maxHp * 0.25) this.hp -= s.drain * s.maxHp * dt;
    if (this.shield > s.shield) this.shield = Math.max(s.shield, this.shield - (this.lastHurt > 3 ? 12 : 4) * dt);
    else if (this.lastHurt > 4) this.shield = Math.min(s.shield, this.shield + (s.shield / 2.5) * s.shieldRate * dt);
  }

  /** Burning, frozen and charged enemies carry their element until it runs out. */
  private ailments(dt: number) {
    const { fx, audio } = this;
    const eye = this.body.p;
    this.stepT += dt;
    const beat = this.stepT >= 0.07;
    if (beat) this.stepT = 0;
    for (const v of this.enemies.views.values()) {
      const now = v.status | (v.state === ES.frozen ? 1 << 10 : 0);
      const was = this.ailing.get(v.id) ?? 0;
      if (now !== was) this.ailing.set(v.id, now);
      const c = center(v);
      if (now & SF.burn && !(was & SF.burn)) audio.play("ignite", { at: c, vol: 0.5, gap: 0.12 });
      if (now & (1 << 10) && !(was & (1 << 10))) {
        audio.play("freeze", { at: c, vol: 0.7, gap: 0.1 });
        fx.burst(c, { n: 9, color: 0xffffff, color2: 0x8fe8ff, speed: 4, up: 1, size: 0.16, life: 0.8, gravity: 9, shape: SHAPE.shard, add: 0.4 });
      }
      if (now & SF.shock && !(was & SF.shock)) audio.play("zap", { at: c, vol: 0.4, gap: 0.12 });
      if (!beat || !now || Math.hypot(v.x - eye.x, v.z - eye.z) > 45) continue;
      const r = ENEMIES[v.type].r;
      const at = { x: c.x + (Math.random() - 0.5) * r * 1.8, y: c.y + (Math.random() - 0.4) * r * 1.6, z: c.z + (Math.random() - 0.5) * r * 1.8 };
      if (now & SF.burn) {
        fx.burst(at, { n: 1, color: 0xffd070, color2: 0xff5a1e, speed: 0.4, up: 2.6, size: 0.45 + r * 0.35, grow: -0.2, life: 0.5, drag: 1, shape: SHAPE.fire });
        if (Math.random() < 0.3) fx.burst(at, { n: 1, color: 0xffe0a0, color2: 0xff7a2e, speed: 1, up: 3, size: 0.09, life: 1, gravity: -2 });
      }
      if (now & (1 << 10) || (now & SF.chill && Math.random() < 0.35)) {
        fx.burst(at, { n: 1, color: 0xffffff, color2: 0x9fe8ff, speed: 0.3, up: -0.5, size: 0.24, life: 0.8, drag: 0.5, shape: SHAPE.glint });
        if (Math.random() < 0.4) fx.burst(at, { n: 1, color: 0xbfeaff, speed: 0.3, up: -0.4, size: 0.4, grow: 0.8, life: 0.9, add: 0.3, shape: SHAPE.puff });
      }
      if (now & SF.shock && Math.random() < 0.45) {
        fx.lightning(at, { x: c.x + (Math.random() - 0.5) * r * 2.4, y: c.y + (Math.random() - 0.5) * r * 2.4, z: c.z + (Math.random() - 0.5) * r * 2.4 }, 0xc69bff, 0.04, 0.12);
      }
    }
    for (const id of this.ailing.keys()) if (!this.enemies.views.has(id)) this.ailing.delete(id);
  }

  private zones(dt: number) {
    const b = this.body.p;
    this.inDome = false;
    for (const d of this.domes) {
      d.t -= dt;
      if (Math.hypot(b.x - d.p.x, b.y - d.p.y, b.z - d.p.z) < d.r) {
        this.inDome = true;
        this.heal(this.stats.maxHp * 0.07 * dt, true);
      }
    }
    this.domes = this.domes.filter((d) => d.t > 0);
    for (const w of this.wells) {
      w.t -= dt;
      for (let i = 0; i < 2; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = w.r * (0.5 + Math.random() * 0.5);
        this.fx.burst({ x: w.p.x + Math.cos(a) * r, y: w.p.y + (Math.random() - 0.5) * 3, z: w.p.z + Math.sin(a) * r }, {
          n: 1, color: 0xffb0f0, color2: 0xa040ff, speed: 0.2, size: 0.4, life: 0.5, streak: 1, drag: 0, dir: { x: -Math.cos(a) * r * 2 - Math.sin(a) * 6, y: 0, z: -Math.sin(a) * r * 2 + Math.cos(a) * 6 },
        });
      }
    }
    this.wells = this.wells.filter((w) => w.t > 0);
  }

  private orbit(dt: number) {
    const n = this.build.orbit ? 3 * this.build.orbit : 0;
    this.orbs = [];
    if (!n || this.downed || this.dead) return;
    this.orbitT += dt;
    for (let i = 0; i < n; i++) {
      const a = this.orbitT * 2.6 + (i / n) * Math.PI * 2;
      this.orbs.push({ x: this.body.p.x + Math.cos(a) * 3.2, y: this.body.p.y + 1.1, z: this.body.p.z + Math.sin(a) * 3.2 });
    }
    const beat = 0.3;
    if (Math.floor(this.orbitT / beat) === Math.floor((this.orbitT - dt) / beat)) return;
    for (const o of this.orbs) {
      if (this.combat?.nearest(o, 1.5, new Set())) this.boom(o, 1.6 / this.stats.aoe, 26 * this.stats.dmg * spellScale(this.stage), "fire", 1, false);
    }
  }

  /** The island itself makes a sound now and then: somewhere aside, never on top of the player. */
  private listen(dt: number) {
    this.hush -= dt;
    if (this.hush > 0) return;
    this.hush = this.abyss.here ? 6 + Math.random() * 12 : 5 + Math.random() * 9;
    const calls = this.abyss.here ? beltOf(this.world.level.depth ?? 1).calls : this.world.roof ? DEEP_CALLS : this.world.biome.calls;
    const a = Math.random() * Math.PI * 2;
    const d = 9 + Math.random() * 16;
    const { p } = this.body;
    this.audio.play(calls[Math.floor(Math.random() * calls.length)], { at: { x: p.x + Math.cos(a) * d, y: p.y + 3, z: p.z + Math.sin(a) * d }, vol: 0.85, vary: 0.14, echo: this.world.roof || this.world.edge ? 0.7 : 0.35, reach: 60 });
  }

  private pickups(dt: number) {
    const b = this.body.p;
    for (const [id, d] of this.drops) {
      d.mesh.rotation.y += dt * 2;
      d.mesh.position.y = d.p.y + Math.sin(shared.uTime.value * 3 + id) * 0.15 + 0.1;
      if (Math.random() < dt * 5) this.fx.burst(d.p, { n: 1, color: 0x7dffc8, speed: 0.6, up: 1.2, size: 0.2, life: 0.6 });
      const need = this.hp < this.stats.maxHp - 3;
      if (!need || this.downed || this.dead || Math.hypot(b.x - d.p.x, b.y + 0.8 - d.p.y, b.z - d.p.z) >= 2.4) continue;
      // The answer takes a round trip: asking in every frame until then would only flood a slow route.
      const now = performance.now();
      if (now - d.asked < TAKE_AGAIN) continue;
      d.asked = now;
      this.send({ k: "take", id });
    }
  }

  private flags() {
    const b = this.body;
    return (b.grounded ? PF.ground : 0) | (b.sliding ? PF.slide : 0) | (this.downed ? PF.down : 0) | (this.dead ? PF.dead : 0)
      | ((this.combat?.fired ?? 0) > 0 ? PF.fire : 0) | (this.downed && this.spareT > 0 ? PF.spare : 0)
      | (this.shield > 0 ? PF.shield : 0) | (this.store.state.modal !== "none" ? PF.busy : 0);
  }
  private sendState() {
    const b = this.body;
    if (!this.combat) return;
    this.session?.sendState({
      x: b.p.x, y: b.p.y, z: b.p.z, vx: b.v.x, vz: b.v.z, yaw: b.yaw, pitch: b.pitch, hp: this.hp / this.stats.maxHp,
      weapon: this.combat.weapon.id, flags: this.flags(),
    });
  }

  private interpolate(dt: number) {
    const last = this.snaps[this.snaps.length - 1];
    if (!last) return;
    if (this.session?.isHost) {
      const goal = last.time - 0.06;
      this.clock += dt;
      const err = goal - this.clock;
      this.clock = Math.abs(err) > 0.4 ? goal : this.clock + err * Math.min(1, dt * 4);
    } else {
      this.snapClock.step(performance.now() / 1000, dt);
      this.clock = this.snapClock.time;
    }
    let i = this.snaps.length - 1;
    while (i > 0 && this.snaps[i - 1].time > this.clock) i--;
    const b = this.snaps[i];
    const a = this.snaps[i - 1] ?? b;
    const t = b.time > a.time ? clamp((this.clock - a.time) / (b.time - a.time), 0, 1.25) : 1;
    const prev = new Map(a.enemies.map((e) => [e.id, e]));
    this.enemies.apply(b.enemies.map((e) => {
      const p = prev.get(e.id);
      if (!p) return e;
      return { ...e, x: lerp(p.x, e.x, t), y: lerp(p.y, e.y, t), z: lerp(p.z, e.z, t), yaw: p.yaw + wrapAngle(e.yaw - p.yaw) * Math.min(t, 1) };
    }));
    const pp = new Map(a.players.map((p) => [p.slot, p]));
    for (const p of b.players) {
      if (p.slot === this.slot) continue;
      const q = pp.get(p.slot) ?? p;
      const s: PlayerSnap = { ...p, x: lerp(q.x, p.x, t), y: lerp(q.y, p.y, t), z: lerp(q.z, p.z, t), yaw: q.yaw + wrapAngle(p.yaw - q.yaw) * Math.min(t, 1), pitch: lerp(q.pitch, p.pitch, Math.min(t, 1)) };
      this.avatars.set(p.slot, this.colorOf(p.slot), s, this.clsOf(p.slot), this.lobbyPlayers.find((q) => q.slot === p.slot)?.skin ?? 0);
    }
    for (const slot of this.avatars.list.keys()) if (!b.players.some((p) => p.slot === slot)) this.avatars.remove(slot);
  }

  private camera(real: number, dt: number) {
    const { body, view } = this;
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
    const n = (f: number) => (Math.sin(shared.uTime.value * f) + Math.sin(shared.uTime.value * f * 1.7 + 2)) * 0.5;
    const right = -body.v.x * Math.cos(body.yaw) + body.v.z * Math.sin(body.yaw);
    this.tilt = damp(this.tilt, clamp(-right * 0.0028, -0.04, 0.04) + (body.sliding ? 0.055 : 0), 9, real);
    if (this.dead) {
      const mate = [...this.avatars.list.values()].find((a) => !(a.snap.flags & PF.dead));
      const c = mate?.snap ?? body.p;
      const l = body.look();
      cam.position.lerp(new THREE.Vector3(c.x - l.x * 6, Math.max(c.y + 2.2 - l.y * 5, this.world.height(c.x - l.x * 6, c.z - l.z * 6) + 0.6), c.z - l.z * 6), 1 - Math.exp(-6 * real));
      cam.lookAt(c.x, c.y + 1.3, c.z);
    } else {
      const eye = this.downed ? 0.45 : body.eye;
      cam.position.set(body.p.x, body.p.y + eye - this.dip, body.p.z);
      cam.rotation.set(
        body.pitch + body.recoil.y + p.y * 0.35 + n(31) * sh * 0.05, body.yaw + body.recoil.x + Math.PI + p.x * 0.35 + n(27) * sh * 0.05,
        this.tilt + n(23) * sh * 0.05 + (this.downed ? 0.35 : 0), "YXZ",
      );
    }
    const boost = clamp((body.speed - 9) * 0.55, 0, 13) + (body.dashT > 0 ? 6 : 0) + (body.lungeT > 0 ? 16 : 0) + (body.gliding ? 4 : 0) + (this.skills.barrage > 0 ? 3 : 0);
    this.fov = damp(this.fov, this.profile.settings.fov + (dt > 0 ? boost : 0), 9, real);
    view.setFov(zoomed(this.fov, this.vm.aiming));
    cam.updateMatrixWorld();
  }

  private post(dt: number) {
    const g = this.view.grade;
    this.hurtFx = Math.max(0, this.hurtFx - dt * 1.6);
    this.flashFx = Math.max(0, this.flashFx - dt * 1.5);
    const low = this.downed ? 0.8 : clamp01(0.32 - this.hp / this.stats.maxHp) * 1.8 * (0.7 + 0.3 * Math.sin(shared.uTime.value * 5));
    g.put("uHurt", Math.max(this.hurtFx, low));
    g.put("uDead", this.dead ? 1 : this.downed ? 0.6 : 0);
    g.put("uFlash", this.flashFx ** 2);
    g.put("uFocus", this.shield > 0 ? 0.25 * clamp01(this.shield / Math.max(1, this.stats.shield)) : 0);
    const pace = Math.hypot(this.body.v.x, this.body.v.y * 0.7, this.body.v.z);
    this.rush = damp(this.rush, this.isPaused() ? 0 : clamp01((pace - 12) / 17), pace > 30 ? 20 : 7, dt);
    this.warm = damp(this.warm, this.skills.barrage > 0 ? 1 : 0, 5, dt);
    g.put("uDread", this.abyss.fright);
    g.put("uDeep", this.abyss.here ? 1 : 0);
    g.put("uSpeed", this.rush);
    g.put("uWarm", this.warm);
    g.put("uSlow", clamp01(this.slowmo * 1.5));
    this.view.setRipples(this.fx.ripples);
  }

  // ---------------------------------------------------------------- interaction

  private cost(p: Poi) {
    return p.kind === "chest" ? Math.round(CHEST * (1 + this.stage * 0.75) * CHEST_MORE ** this.opened.chest) : 0;
  }

  /** Name and health over every foe that is more than common and can be seen. */
  private plates(): Plate[] {
    const out: Plate[] = [];
    const eye = this.body.eyePos();
    for (const v of this.enemies.views.values()) {
      if (!v.rank || v.state === ES.spawn) continue;
      const def = ENEMIES[v.type];
      const h = def.h * sizeOf(v);
      const p = { x: v.x, y: v.y + (def.flying ? h * 0.6 : h) + 0.55, z: v.z };
      const d = Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z);
      if (d > (v.rank === 1 ? 24 : 48)) continue;
      let s = this.sight.get(v.id);
      if (!s || this.simTime > s.t) {
        s = { t: this.simTime + 0.2, ok: this.world.clear(eye, { ...p, y: p.y - 0.6 }) };
        this.sight.set(v.id, s);
      }
      if (!s.ok) continue;
      if (v.rank === 3 && !this.met.has(v.id)) {
        this.met.add(v.id);
        this.toast(nameOf(v.type, 3), "bad", UNIQUES[v.type]?.line);
      }
      out.push({ p, name: nameOf(v.type, v.rank), color: RANKS[v.rank].color, hp: v.hp, rank: v.rank, traits: affixesOf(v.affixes).map((a) => AFFIX[a].name).join(" · ") });
    }
    return out;
  }

  private findUse(): Use | null {
    const b = this.body.p;
    for (const [slot, a] of this.avatars.list) {
      const s = a.snap;
      if (!(s.flags & PF.down) || s.flags & (PF.dead | PF.spare)) continue;
      if (Math.hypot(s.x - b.x, s.y - b.y, s.z - b.z) < 3.4) {
        return { key: `r${slot}`, text: `Вернуть огонь: ${this.name(slot)}`, hold: 2, run: () => this.send({ k: "revive", slot }) };
      }
    }
    const here = this.camp.use(b) ?? this.abyss.use(b);
    if (here) return here;
    const beacons = this.world.pois.filter((p) => p.kind === "beacon");
    for (const p of this.world.pois) {
      const d = Math.hypot(p.x - b.x, p.z - b.z);
      const reach = p.kind === "quest" ? 4.6 : p.kind === "gate" || p.kind === "cave" ? 5 : p.kind === "tram" ? 8 : p.kind === "beacon" ? 4.6 : 3.4;
      if (d > reach || Math.abs(p.y - b.y) > 4 || this.hud.used.includes(p.id)) continue;
      const use = () => this.send({ k: "use", id: p.id });
      switch (p.kind) {
        case "beacon":
          if (this.hud.phase !== "beacons" || this.hud.active >= 0 || (this.hud.beacons[beacons.indexOf(p)] ?? 0) >= 1) break;
          return { key: `p${p.id}`, text: "Разжечь маяк", hold: 0.55, run: () => { use(); this.lessons?.did("beacon"); } };
        case "chest": {
          const c = this.cost(p);
          const bad = this.sparks < c;
          return { key: `p${p.id}`, text: bad ? `Сундук: нужно ${c} искр` : `Открыть сундук за ${c} искр`, hold: 0.35, bad, run: use };
        }
        case "nest": {
          const guarded = [...this.enemies.views.values()].some((e) => Math.hypot(e.x - p.x, e.z - p.z) < 26 && e.rank > 1);
          return { key: `p${p.id}`, text: guarded ? "Сначала победи стражей гнезда" : "Забрать сокровище", hold: 0.4, bad: guarded, run: use };
        }
        case "altar":
          return { key: `p${p.id}`, text: this.opened.altar ? "Отдать 40% здоровья за искры" : "Отдать 40% здоровья за звёздный осколок", hold: 0.7, run: use };
        case "stash":
          return { key: `p${p.id}`, text: "Забрать искры из тайника", hold: 0.25, run: use };
        case "haven":
          break;
        case "cave": {
          if (this.waiting() || this.hud.active >= 0 || (this.hud.phase !== "beacons" && this.hud.phase !== "gate" && this.hud.phase !== "delve")) break;
          if (this.hud.phase === "delve") return { key: `p${p.id}`, text: "Подняться на остров: вход за вами обвалится", hold: 0.7, run: use };
          const busy = this.hud.quest !== null && !(this.hud.quest.q === "star" && this.hud.quest.n <= 0);
          return { key: `p${p.id}`, text: busy ? "Сначала закончите начатое поручение" : "Спуститься в подземелье", hold: 0.7, bad: busy, run: use };
        }
        case "well":
          return { key: `p${p.id}`, text: "Напиться из источника", hold: 0.3, run: use };
        case "gate":
          if (this.hud.phase !== "gate") break;
          return { key: `p${p.id}`, text: "Сломать печать и вызвать хозяина острова", hold: 0.9, run: use };
        case "tram":
          if (this.world.camp) {
            if (this.waiting()) break;
            const ride = `Отправиться: ${HOME[this.stage].name}`;
            return this.stage === 0 && this.sparks < PURSE
              ? { key: `p${p.id}`, text: ride, hold: 0.6, run: () => this.depart() }
              : { key: `p${p.id}`, text: "Войти в вагон: лавка и отправление", hold: 0.2, run: () => this.openShop() };
          }
          if (this.hud.phase !== "depart" || this.stage >= BIOMES.length - 1 || this.waiting()) break;
          return { key: `p${p.id}`, text: "Ехать в лагерь", hold: 0.45, run: () => this.depart() };
        case "quest": {
          if (!p.quest || p.id === this.island.questId || (this.hud.phase !== "beacons" && this.hud.phase !== "gate")) break;
          const busy = this.hud.quest !== null && !(this.hud.quest.q === "star" && this.hud.quest.n <= 0);
          return { key: `p${p.id}`, text: busy ? "Сначала закончите начатое поручение" : `${QUEST_INFO[p.quest].name}: взяться`, hold: 0.45, bad: busy, run: use };
        }
        case "mailbox":
          return { key: `p${p.id}`, text: "Открыть почтовый ящик", hold: 0.3, run: use };
        case "shrine":
          return { key: `p${p.id}`, text: "Коснуться осквернённого алтаря: сила и расплата", hold: 0.7, run: use };
        case "font":
          return { key: `p${p.id}`, text: "Купель: смыть или освятить скверну", hold: 0.25, run: () => this.openFont() };
        case "cache":
          return { key: `p${p.id}`, text: "Открыть тайник старателя", hold: 0.4, run: use };
        case "hearth":
          if (this.abyss.now?.st !== "rest") break;
          return { key: `p${p.id}`, text: "Присесть у костра: лавка", hold: 0.2, run: () => this.openShop() };
        case "rift":
          if (this.hud.votes.includes(this.slot) || this.hud.phase === "boss") break;
          return { key: `p${p.id}`, text: "Шагнуть в бездну. Пути назад не будет", hold: 1.4, run: use };
        case "door": {
          const a = this.abyss.now;
          const way = a?.st === "rest" ? a.ways[this.doorOf(p)] : undefined;
          if (!way) break;
          const w = WAYS[way];
          return { key: `p${p.id}`, text: `${w.name}. ${w.risk}. ${w.gain}`, hold: 0.9, run: use };
        }
        default:
          assertNever(p.kind);
      }
    }
    return null;
  }

  private doorOf(p: Poi) {
    return this.world.pois.filter((q) => q.kind === "door").indexOf(p);
  }
  private throwFlare() {
    const a = this.abyss.now;
    if (!a || this.flareT > 0) return;
    if ((a.flares[this.slot] ?? 0) <= 0) {
      this.audio.play("denied");
      this.toast("Факелы кончились", "info", `Они лежат в тайниках, и ещё один даёт каждый ярус. С собой помещается ${FLARES}`);
      return;
    }
    this.flareT = 0.6;
    this.vm.toss();
    const eye = this.body.eyePos();
    const d = this.body.look();
    const t = Math.max(1, (this.world.raycast(eye, d, THROW)?.t ?? THROW) - 0.6);
    const x = eye.x + d.x * t;
    const z = eye.z + d.z * t;
    const p = { x, y: this.world.ground(x, z, eye.y + d.y * t + 0.5, 1) + 0.15, z };
    this.fx.beam(eye, p, 0xff6a4a, 0.08, 0.25);
    this.audio.play("dash", { vol: 0.5, rate: 1.4 });
    this.send({ k: "flare", p });
  }

  /** This player is in the tram already and the others are not. */
  private waiting() {
    return this.hud.ready.includes(this.slot);
  }

  /** Notes the places nearby for the map and the friends who fell. */
  private scout(dt: number) {
    this.lowT -= dt;
    this.chat();
    const b = this.body.p;
    for (const p of this.world.pois) if (!this.found.has(p.id) && Math.hypot(p.x - b.x, p.z - b.z) < FIND) this.found.add(p.id);
    for (const [slot, a] of this.avatars.list) {
      const down = !!(a.snap.flags & PF.down);
      if (down && !this.fallen.has(slot)) {
        this.fallen.add(slot);
        this.voice.say("mateDown");
      } else if (!down) this.fallen.delete(slot);
    }
  }

  private prompt: { text: string; hold: number; bad?: boolean } | null = null;
  private interact(dt: number, control: boolean) {
    const u = control ? this.findUse() : null;
    this.prompt = u ? { text: u.text, hold: 0, bad: u.bad } : null;
    if (!u || !this.input.down("use")) {
      this.use = null;
      return;
    }
    if (u.bad) {
      if (this.input.hit("use")) this.audio.play("denied");
      return;
    }
    // One press does one thing: at the bottom of the rift the same key would wake the robot at once.
    if (this.use && this.use.t < 0) return;
    if (this.use?.key !== u.key) this.use = { key: u.key, t: 0 };
    this.use.t += dt;
    if (this.prompt) this.prompt.hold = clamp01(this.use.t / u.hold);
    if (this.use.t >= u.hold) {
      u.run();
      this.use.t = -1e9;
    }
  }

  private keys(modal: string) {
    const { input } = this;
    if (input.hit("perks") && !this.downed && !this.dead) {
      if (modal === "none" && this.picks.length) this.openPicks();
      else if (modal === "perks" || modal === "trophy") this.resume();
      else if (modal === "none") this.toast("Осколков для выбора пока нет", "info");
    }
    if (input.hit("map") && modal === "none" && this.abyss.here) this.toast("Карт бездны не бывает", "info", "Кроха помнит дорогу сам");
    else if (input.hit("map") && modal === "none") {
      this.showMap(!this.mapOpen);
      this.lessons?.did("map");
      this.audio.play(this.mapOpen ? "map_open" : "map_close");
    }
    if ((modal === "camp" || modal === "bot" || modal === "font") && input.hit("use")) this.resume();
    if (modal === "letter") {
      this.pickOpen += 1 / 60;
      if (input.hit("use") || input.hit("perks")) this.resume();
    }
    if (modal === "perks" || modal === "trophy") {
      this.pickOpen += 1 / 60;
      (["pick1", "pick2", "pick3"] as const).forEach((a, i) => input.hit(a) && this.choose(i));
      if (modal === "perks" && input.hit("reroll")) this.reroll();
    }
  }

  // ---------------------------------------------------------------- modals

  private setModal(m: Modal) {
    this.stalls.note(`окно ${m}`);
    if (m === "pause" && this.owed && this.env) this.rebuild();
    this.showMap(false);
    if (m === "letter") this.pickOpen = 0;
    this.store.set({ modal: m, build: this.buildList() });
  }
  private buildList() {
    return Object.entries(this.build).flatMap(([id, n]) => {
      const perk = PERK_BY_ID.get(id);
      return perk ? [{ perk, n }] : [];
    });
  }
  private closeModal() {
    this.camp.undress();
    this.store.set({ modal: "none", cards: null, trophy: null, letter: null });
  }
  openCamp(tab: CampTab) {
    this.store.set({ camp: tab });
    this.setModal("camp");
    this.audio.play("ui_click");
    this.input.unlock();
    if (tab === "mirror") this.camp.dressUp();
  }
  /** Takes a weapon from the rack into the slot in use. */
  take(id: WeaponId) {
    const { combat } = this;
    if (!combat || !this.world.camp) return;
    combat.hold(combat.cur ? 1 : 0, id, this.hands?.find((h) => h.id === id)?.seal);
    this.audio.play("weapon_swap");
    this.store.set({ profileRev: this.store.state.profileRev + 1 });
  }
  /** Turns the hand to one of the two weapons. */
  handTo(i: 0 | 1) {
    const { combat } = this;
    if (!combat || combat.cur === i) return;
    combat.hold(i, combat.slots[i].id, combat.slots[i].seal);
    this.audio.play("weapon_swap", { vol: 0.6 });
    this.store.set({ profileRev: this.store.state.profileRev + 1 });
  }
  resume() {
    this.closeModal();
    this.input.lock();
  }
  openPicks() {
    if (!this.picks.length) return;
    this.pickOpen = 0;
    this.setModal("perks");
    this.showPick();
    this.audio.play("card_open");
    this.input.unlock();
  }
  private showPick() {
    const p = this.picks[0];
    if (!p) {
      this.resume();
      return;
    }
    if (p.arms) {
      this.store.set({ modal: "trophy", cards: null, trophy: { list: p.arms, left: this.picks.length } });
      return;
    }
    p.list ??= p.boons ? rollBoons(this.rng, this.build, p.boons) : p.style ? rollStyles(this.rng, this.build, 3) : rollPerks(this.rng, this.build, this.stats.luck, 3, p.floor, this.profile.cls);
    if (!p.list.length) {
      this.picks.shift();
      this.sparks += 50;
      this.showPick();
      return;
    }
    this.store.set({ modal: "perks", trophy: null, cards: { list: p.list, floor: p.floor, title: p.title, style: !!p.style, tier: p.boons ?? null, rerolls: this.rerolls, left: this.picks.length }, build: this.buildList() });
  }
  choose(i: number) {
    const p = this.picks[0];
    if (p?.arms) {
      this.arm(p.arms[i]);
      return;
    }
    const perk = p?.list?.[i];
    if (!perk) return;
    this.picks.shift();
    this.gain(perk);
    this.audio.play(p.boons === "corrupt" ? "altar" : p.style ? "style_pick" : perk.rarity === "legendary" || perk.rarity === "epic" ? "card_legendary" : "card_pick");
    this.pickOpen = 0;
    this.showPick();
  }
  /** Takes a sealed weapon into the hand in use, or trades the offer for sparks. */
  private arm(t: Trophy | undefined) {
    if (!t || !this.combat) return;
    this.combat.equip(t.id, t.seal);
    this.audio.play("trophy");
    this.toast(WEAPONS[t.id].name, "gold", WEAPONS[t.id].deep ? "Бездна одолжила его до конца рейса" : "Печать мастера: урон выше на четверть");
    this.picks.shift();
    this.pickOpen = 0;
    this.showPick();
  }
  skipArms() {
    if (!this.picks[0]?.arms) return;
    this.picks.shift();
    this.sparks += 60;
    this.audio.play("buy");
    this.showPick();
  }
  /** Not everybody wants to pay the price of a corrupted gift. */
  skipBoon() {
    if (!this.picks[0]?.boons) return;
    this.picks.shift();
    this.sparks += NO_GIFT;
    this.audio.play("buy");
    this.pickOpen = 0;
    this.showPick();
  }
  openFont() {
    this.setModal("font");
    this.showFont();
    this.audio.play("heal", { vol: 0.7 });
    this.input.unlock();
  }
  /** Foes that must still fall before this gift lets go. */
  private freshness(id: string) {
    return Math.max(0, FRESH - (this.slain - (this.fouled.get(id) ?? 0)));
  }
  private showFont() {
    this.store.set({ font: { list: foulIn(this.build), fresh: Object.fromEntries(foulIn(this.build).map((b) => [b.id, this.freshness(b.id)])), price: holyPrice(this.build, this.stage), sparks: this.sparks, spent: this.fontDry }, build: this.buildList() });
  }
  /** Washes a corrupted gift off with everything it gave. */
  wash(id: string) {
    if (this.store.state.modal !== "font" || this.freshness(id) || !foulIn(this.build).some((b) => b.id === id)) return;
    if (this.fontDry) return;
    this.fontDry = true;
    delete this.build[id];
    this.changed("heal");
  }
  /** Keeps the strength of a corrupted gift and takes the price off it. */
  sanctify(id: string) {
    const price = holyPrice(this.build, this.stage);
    if (this.store.state.modal !== "font" || this.fontDry || this.freshness(id) || this.sparks < price || !foulIn(this.build).some((b) => b.id === id)) {
      this.audio.play("denied");
      return;
    }
    this.sparks -= price;
    this.fontDry = true;
    delete this.build[id];
    this.build[holyOf(id)] = 1;
    this.flashFx = 0.8;
    this.changed("card_legendary");
  }
  private changed(sound: string) {
    this.recalc();
    this.sendXp();
    this.audio.play(sound);
    this.showFont();
  }
  openBot() {
    this.setModal("bot");
    this.audio.play("ui_click");
    this.input.unlock();
  }
  tune(id: BotPart) {
    this.send({ k: "tune", id });
  }
  feed() {
    this.send({ k: "feed" });
  }

  reroll() {
    const p = this.picks[0];
    if (!p || this.rerolls <= 0) {
      this.audio.play("denied");
      return;
    }
    this.rerolls--;
    p.list = null;
    this.audio.play("card_open");
    this.showPick();
  }
  private gain(perk: PerkDef) {
    this.build[perk.id] = (this.build[perk.id] ?? 0) + 1;
    if (foulIn(this.build).some((b) => b.id === perk.id)) this.fouled.set(perk.id, this.slain);
    this.recalc();
    this.sendXp();
    this.settleOffers();
    this.toast(perk.name, perk.rarity === "legendary" || perk.rarity === "epic" ? "gold" : "good", perk.desc);
  }

  /** A step on a way closes the others: what was dealt before and no longer fits is dealt anew. */
  private settleOffers() {
    const { cls } = this.profile;
    for (const p of this.picks) if (!p.style && !p.boons && !p.arms && p.list?.some((c) => !fits(this.build, c, cls))) p.list = null;
    if (!this.shop) return;
    const spare = rollPerks(this.rng, this.build, this.stats.luck + 0.6, 8, "common", cls).filter((c) => !this.shop?.some((s) => s.perk === c));
    this.shop = this.shop.map((s) => {
      if (s.sold || !s.perk || fits(this.build, s.perk, cls)) return s;
      const perk = spare.shift();
      return perk ? { kind: "perk", perk, price: this.price(RARITY[perk.rarity].price), sold: false } : { ...s, sold: true };
    });
  }

  /** The shop stands in the camp before an island and asks the prices of the one behind. */
  private price(base: number) {
    return Math.round(base * (1 + Math.max(0, this.stage - (this.world.camp ? 1 : 0)) * 0.35) * (1 + 0.06 * (this.world.level.depth ?? 0)));
  }
  openShop() {
    this.shop ??= [
      ...rollPerks(this.rng, this.build, this.stats.luck + 0.6, 4, "common", this.profile.cls).map((perk): ShopItem => ({ kind: "perk", perk, price: this.price(RARITY[perk.rarity].price), sold: false })),
      { kind: "spare", price: this.price(SPARE_PRICE), sold: false },
      { kind: "reroll", price: 20, sold: false },
    ];
    this.setModal("shop");
    this.store.set({ shop: { items: [...this.shop], sparks: this.sparks } });
    this.audio.play("ui_click");
    this.input.unlock();
  }
  buy(i: number) {
    const it = this.shop?.[i];
    if (!it || it.sold || this.sparks < it.price || !this.shop) {
      this.audio.play("denied");
      return;
    }
    this.sparks -= it.price;
    this.audio.play("buy");
    switch (it.kind) {
      case "perk":
        it.sold = true;
        if (it.perk) this.gain(it.perk);
        break;
      case "spare":
        it.sold = true;
        this.spares++;
        break;
      case "reroll": {
        const fresh = rollPerks(this.rng, this.build, this.stats.luck + 0.6, 4, "common", this.profile.cls);
        this.shop = this.shop.map((s, n) => (s.kind === "perk" && fresh[n] ? { kind: "perk", perk: fresh[n], price: this.price(RARITY[fresh[n].rarity].price), sold: false } : s));
        it.price = Math.round(it.price * 1.6);
        break;
      }
      default:
        assertNever(it.kind);
    }
    this.store.set({ shop: { items: [...this.shop], sparks: this.sparks }, build: this.buildList() });
  }
  depart() {
    this.send({ k: "ready" });
    this.audio.play("tram_depart");
    this.resume();
    if (!this.session?.solo) this.toast("Ждём остальных в вагоне", "info");
  }

  // ---------------------------------------------------------------- HUD

  toast(text: string, tone: "info" | "good" | "bad" | "gold", sub?: string) {
    const id = ++this.toastId;
    this.stalls.note(text);
    this.store.set({ toasts: [...this.store.state.toasts.slice(-3), { id, text, sub, tone }] });
    setTimeout(() => this.store.set({ toasts: this.store.state.toasts.filter((t) => t.id !== id) }), 3600);
  }
  banner(title: string, sub: string, tone: "stage" | "boss" | "good", time: number) {
    const id = ++this.toastId;
    this.store.set({ banner: { id, title, sub, tone } });
    setTimeout(() => {
      if (this.store.state.banner?.id === id) this.store.set({ banner: null });
    }, time * 1000);
  }

  /** A new level is for the whole squad: everyone flares up, and the medal stands on the screen for a while. */
  private showLevel(level: number) {
    const { fx } = this;
    this.audio.play("level_up");
    this.flashFx = Math.max(this.flashFx, 0.6);
    fx.levelUp(this.body.p, true);
    for (const a of this.avatars.list.values()) if (!(a.snap.flags & (PF.down | PF.dead))) fx.levelUp(a.snap, false);
    const id = ++this.toastId;
    this.nagT = 0;
    this.store.set({ grown: { id, level } });
    setTimeout(() => {
      if (this.store.state.grown?.id === id) this.store.set({ grown: null });
    }, 3400);
  }

  private markers(): Marker[] {
    const out: Marker[] = [];
    const beacons = this.world.pois.filter((p) => p.kind === "beacon");
    for (const p of this.world.pois) {
      const at = (h: number) => ({ x: p.x, y: p.y + h, z: p.z });
      const used = this.hud.used.includes(p.id);
      switch (p.kind) {
        case "beacon": {
          const i = beacons.indexOf(p);
          const b = this.hud.beacons[i] ?? 0;
          if (this.hud.phase === "beacons" && b < 1 && (this.hud.active < 0 || this.hud.active === i)) {
            out.push({ p: at(10.5), label: this.hud.active === i ? `${Math.floor(b * 100)}%` : "", color: "#ffb45c", icon: "beacon", clampEdge: true, progress: b });
          }
          break;
        }
        case "gate":
          if (this.hud.phase === "gate") out.push({ p: at(3), label: "Печать", color: "#ff7ad0", icon: "gate", clampEdge: true });
          break;
        case "tram":
          if (this.world.camp) out.push({ p: at(5), label: "Трамвай", color: "#ffd98a", icon: "tram", clampEdge: true });
          else if (this.hud.phase === "depart" && this.stage < BIOMES.length - 1) out.push({ p: at(5), label: "Трамвай", color: "#ffd98a", icon: "tram", clampEdge: true });
          break;
        case "chest":
          if (!used) out.push({ p: at(2), label: "", color: "#ffd98a", icon: "chest", clampEdge: false, maxDist: 42 });
          break;
        case "nest":
          if (!used) out.push({ p: at(2.6), label: "Гнездо", color: "#d68bff", icon: "nest", clampEdge: false, maxDist: 60 });
          break;
        case "altar":
          if (!used) out.push({ p: at(2.8), label: "", color: "#ff5c7a", icon: "altar", clampEdge: false, maxDist: 42 });
          break;
        case "stash":
          if (!used) out.push({ p: at(1.8), label: "", color: "#ffe9a0", icon: "stash", clampEdge: false, maxDist: 34 });
          break;
        case "haven":
          out.push({ p: at(4), label: "Лагерь", color: "#ffb45c", icon: "haven", clampEdge: false, maxDist: 90 });
          break;
        case "cave":
          if (this.hud.phase === "delve") out.push({ p: at(4), label: "Выход", color: "#b8a0ff", icon: "cave", clampEdge: true });
          else if (!used) out.push({ p: at(5.5), label: "Подземелье", color: "#b8a0ff", icon: "cave", clampEdge: false, maxDist: 110 });
          break;
        case "well":
          if (!used) out.push({ p: at(2.8), label: "", color: "#6fffe0", icon: "well", clampEdge: false, maxDist: 42 });
          break;
        case "quest":
          if (!used && p.id !== this.island.questId && (this.hud.phase === "beacons" || this.hud.phase === "gate")) out.push({ p: at(3.4), label: p.quest ? QUEST_INFO[p.quest].name : "", color: "#8ff0ff", icon: "quest", clampEdge: false, maxDist: 75 });
          break;
        case "mailbox":
          if (!used) out.push({ p: at(2.2), label: "", color: "#f4ecde", icon: "mailbox", clampEdge: false, maxDist: 42 });
          break;
        case "shrine":
          if (!used) out.push({ p: at(2.8), label: "Скверна", color: "#c04dff", icon: "shrine", clampEdge: false, maxDist: 60 });
          break;
        case "font":
          if (!this.abyss.here || this.abyss.now?.st === "rest") out.push({ p: at(2.8), label: "Купель", color: "#8fe8ff", icon: "font", clampEdge: false, maxDist: 60 });
          break;
        case "rift":
          out.push({ p: at(2.4), label: this.hud.votes.length ? `Бездна ${this.hud.votes.length}/${this.avatars.list.size + 1}` : "Бездна", color: "#a88aff", icon: "rift", clampEdge: this.hud.votes.length > 0, maxDist: this.hud.votes.length ? undefined : 70 });
          break;
        // In the dark a store shows itself only to those who come close.
        case "cache":
          if (!used) out.push({ p: at(2), label: "Тайник", color: "#ffb45c", icon: "chest", clampEdge: false, maxDist: 34 });
          break;
        case "door": {
          const a = this.abyss.now;
          const i = this.doorOf(p);
          if (a?.st !== "rest" || !a.ways[i]) break;
          out.push({ p: at(2.6), label: WAYS[a.ways[i]].name, color: "#e6dcff", icon: "rift", clampEdge: true });
          break;
        }
        case "hearth":
          if (this.abyss.now?.st === "rest") out.push({ p: at(2.8), label: "Привал", color: "#ffb45c", icon: "hearth", clampEdge: false, maxDist: 60 });
          break;
        default:
          assertNever(p.kind);
      }
    }
    out.push(...this.camp.markers(), ...this.abyss.markers());
    for (const g of this.island.goals()) out.push({ p: { ...g.p, y: g.p.y + 2.4 }, label: "", color: "#8ff0ff", icon: "goal", clampEdge: true, progress: g.k });
    for (const [slot, a] of this.avatars.list) {
      const s = a.snap;
      if (s.flags & PF.dead) continue;
      const down = !!(s.flags & PF.down);
      out.push({ p: { x: s.x, y: s.y + 2.3, z: s.z }, label: down ? this.name(slot) : this.name(slot), color: down ? "#ff4d6d" : hex(this.colorOf(slot)), icon: down ? "down" : "mate", clampEdge: true });
    }
    return out;
  }

  private showMap(on: boolean) {
    if (on === this.mapOpen) return;
    this.mapOpen = on;
    this.store.set({ map: on });
  }

  /** Everything the map knows right now. */
  private sheet(): Chart {
    const map = (this.chart ??= drawChart(this.world));
    const marks: ChartMark[] = [];
    const { phase, active } = this.hud;
    let beacon = 0;
    for (const p of this.world.pois) {
      const used = this.hud.used.includes(p.id);
      const known = !used && this.found.has(p.id);
      const add = (color: string, icon: ChartMark["icon"], label: string, major = false) => marks.push({ x: p.x, z: p.z, color, icon, label, major });
      switch (p.kind) {
        case "beacon": {
          const i = beacon++;
          const lit = (this.hud.beacons[i] ?? 0) >= 1;
          add(lit ? "#ffd98a" : "#ffb45c", "beacon", lit ? "Маяк горит" : active === i ? "Маяк разгорается" : "Маяк", !lit && phase === "beacons" && (active < 0 || active === i));
          break;
        }
        case "gate": if (phase !== "depart") add("#ff7ad0", "gate", "Печать", phase === "gate"); break;
        case "tram": add("#ffd98a", "tram", "Трамвай", phase === "depart" || phase === "camp"); break;
        case "chest": if (known) add("#ffd98a", "chest", "Сундук"); break;
        case "nest": if (known) add("#d68bff", "nest", "Гнездо"); break;
        case "altar": if (known) add("#ff5c7a", "altar", "Алтарь"); break;
        case "stash": if (known) add("#ffe9a0", "stash", "Тайник"); break;
        case "haven": add("#ffb45c", "haven", "Лагерь", true); break;
        case "cave": if (!used) add("#b8a0ff", "cave", phase === "delve" ? "Выход" : "Подземелье", phase === "delve"); break;
        case "well": if (known) add("#6fffe0", "well", "Источник"); break;
        case "mailbox": if (known) add("#f4ecde", "mailbox", "Почта"); break;
        case "shrine": if (known) add("#c04dff", "shrine", "Осквернённый алтарь"); break;
        case "font": if (known) add("#8fe8ff", "font", "Купель"); break;
        case "rift": if (known) add("#a88aff", "rift", "Спуск в бездну"); break;
        case "cache":
        case "door":
        case "hearth": break;
        case "quest": if (!used && p.quest && p.id !== this.island.questId) add("#8ff0ff", "quest", QUEST_INFO[p.quest].name); break;
        default: assertNever(p.kind);
      }
    }
    for (const g of this.island.goals()) marks.push({ x: g.p.x, z: g.p.z, color: "#8ff0ff", icon: "goal", label: "", major: true });
    for (const [slot, a] of this.avatars.list) {
      if (a.snap.flags & PF.dead) continue;
      const down = !!(a.snap.flags & PF.down);
      marks.push({ x: a.snap.x, z: a.snap.z, color: down ? "#ff4d6d" : hex(this.colorOf(slot)), icon: "mate", label: this.name(slot), major: true });
    }
    const foes = [...this.enemies.views.values()].filter((v) => v.type !== "anchor" && v.type !== "dummy").map((v) => ({ x: v.x, z: v.z, big: ENEMIES[v.type].boss === true || (v.status & SF.elite) !== 0 }));
    return { map, x: this.body.p.x, z: this.body.p.z, yaw: this.body.yaw, marks, foes, title: this.world.biome.name, sub: this.objective(), open: this.mapOpen };
  }

  private objective() {
    const { lit } = this;
    const { ready } = this.hud;
    if (ready.length && this.avatars.list.size) return `${this.hud.phase === "camp" || this.hud.phase === "depart" ? "В вагоне" : "У входа"}: ${ready.length} из ${this.avatars.list.size + 1}`;
    const { votes } = this.hud;
    if (votes.length && this.avatars.list.size) return `${this.abyss.here ? "Выбрали ход" : "У спуска в бездну"}: ${votes.length} из ${this.avatars.list.size + 1}`;
    switch (this.hud.phase) {
      case "abyss":
        return this.abyss.objective();
      case "camp":
        return `Дальше: ${HOME[this.stage].name}`;
      case "beacons":
        return this.hud.active >= 0 ? "Держитесь у маяка, пока он разгорается" : `Разожгите маяки: ${lit} из 3`;
      case "delve":
        if (this.hud.lock) return `Зал заперт. Осталось врагов: ${this.hud.lock.left}`;
        return "Сокровище лежит на дне. Там же спуск в бездну";
      case "gate":
        return "Сломайте печать в центре острова";
      case "boss":
        return "Погасите хозяина острова";
      case "depart":
        return this.stage < BIOMES.length - 1 ? "Возвращайтесь к трамваю" : "Смотрите на небо";
      default:
        return assertNever(this.hud.phase);
    }
  }

  private lesson(dt: number): Lesson | null {
    if (!this.lessons || this.abyss.here || this.downed || this.dead) return null;
    const { camp } = this.world;
    const { phase } = this.hud;
    if (!camp && (phase === "gate" || phase === "boss" || phase === "depart")) this.lessons.did("beacon");
    return this.lessons.next(this.store.state.modal === "none" ? dt : 0, !!camp || phase === "delve", this.profile.settings.keys, this.profile.cls) ?? (camp ? { keys: [], text: "Осмотрись в лагере: верстак, стойка с оружием, тир. Потом иди к трамваю", done: false } : null);
  }

  private pushHud(dt = 0) {
    const { combat, body, stats } = this;
    if (!combat) return;
    const slot = combat.slots[combat.cur];
    this.store.set({
      hud: {
        hp: this.hp, maxHp: stats.maxHp, shield: this.shield, maxShield: stats.shield, ammo: slot.ammo, mag: combat.weapon.kind === "melee" || combat.weapon.blood ? 0 : combat.magOf(slot.id),
        reloading: combat.reloadT > 0 ? 1 - combat.reloadT / combat.reloadDur : 0, weapon: slot.id, other: combat.slots[1 - combat.cur].id, charge: combat.charge,
        spells: combat.spells.map((s) => ({ id: s.id, cd: Math.max(0, s.cd), max: s.max })), dashes: body.dashes, maxDashes: stats.dashes, dashFill: body.dashFill,
        trick: this.tricks.ui, sparks: this.sparks, level: this.hud.level, xp: this.hud.xp, time: this.hud.time,
        threat: this.hud.threat, phase: this.hud.phase, beacons: this.hud.beacons, lock: this.hud.lock, active: this.hud.active, boss: this.hud.boss, picks: this.picks.length,
        prompt: this.prompt,
        skill: { cls: this.profile.cls, cd: Math.max(0, this.skills.cd), max: this.skills.max, active: this.skills.active, pips: this.skills.pips },
        down: this.downed || this.dead ? { t: this.dead ? 0 : this.spareT > 0 ? this.spareT : this.downT, spare: this.spareT > 0, dead: this.dead } : null,
        team: [...this.avatars.list].map(([s, a]) => ({ slot: s, name: this.name(s), color: this.colorOf(s), hp: a.snap.hp, down: !!(a.snap.flags & PF.down), dead: !!(a.snap.flags & PF.dead) })),
        parts: this.profile.parts, meter: this.world.camp ? this.meter.read(this.clock) : null, objective: this.objective(), quest: this.island.questUi(), power: this.island.powerUi(), abyss: this.abyss.ui(), seal: slot.seal ?? null, hint: this.lesson(dt),
      },
    });
  }

  /** Development hooks for automated playtests; stripped from production by the caller. */
  debug() {
    return {
      game: this, PERKS, ES,
      host: () => (this.session instanceof HostSession ? this.session.sim : null),
      give: (id: string) => { const p = PERK_BY_ID.get(id); if (p) this.gain(p); },
      sparks: (n: number) => { this.sparks += n; },
      /** Takes a running solo game to the camp before island `n`. */
      camp: (n: number) => { if (this.session instanceof HostSession) this.session.sim?.loadCamp(n); },
      /** Throws a running solo game down the abyss, `n` floors deep. */
      dive: (n = 1, way: Way = "calm") => {
        const sim = this.session instanceof HostSession ? this.session.sim : null;
        if (!sim) return;
        sim.dive(way);
        for (let i = 1; i < n; i++) sim.dive(way);
      },
      boon: (tier: Tier) => { this.picks.unshift({ floor: "epic", title: TIER[tier].name, list: null, boons: tier }); this.openPicks(); },
      /** Takes a running solo game to a level by its id. */
      level: (id: string) => {
        const l = LEVELS.find((v) => v.id === id);
        if (l && this.session instanceof HostSession) this.session.sim?.loadStage(l.chapter, l);
      },
    };
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.worker?.terminate();
    document.removeEventListener("visibilitychange", this.onHide);
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("beforeunload", this.onUnload);
    window.removeEventListener("pointerup", this.onGesture, true);
    window.removeEventListener("keydown", this.onGesture, true);
    this.leave();
    this.arena.leave();
    this.stopCrew();
    this.voice.stop();
    this.island.dispose();
    this.camp.dispose();
    this.abyss.dispose();
    this.input.dispose();
    this.shots.dispose();
    this.enemies?.dispose(this.view.scene);
    this.avatars.dispose();
    this.clearKeepers();
    this.fx.dispose(this.view.scene);
    if (this.phial) {
      leave(this.phial);
      this.phial.removeFromParent();
    }
    this.phials.dispose();
    this.env?.dispose(this.view.scene);
    this.vm.dispose();
    this.view.dispose();
  }
}
