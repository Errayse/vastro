import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { makeNoise, makeRng, range, smoothstep, TAU } from "../core/util";
import type { Quest } from "../data/story";
import { CELL, SOLID, type Islet, type Poi, type Prop, type World } from "../world/world";
import { Void } from "./void";
import { Wobble } from "./wobble";
import type { V3 } from "../core/util";
import { staticMesh } from "./assets";
import { Air } from "./air";
import { flower, pebble, tuft } from "./flora";
import { LAMP_PARS, lampUniforms, shared, stuffOf, stylize, SURF_PARS } from "./materials";
import { Sky } from "./sky";
import { skyLight, SURF, surfaces } from "./surface";

export interface Quality {
  grass: number;
  grassDist: number;
  shadow: number;
  pixelRatio: number;
  bloom: boolean;
  smaa: boolean;
  /** Fine relief of the ground and of things. */
  detail: boolean;
  /** Contact shadows and rays of the star: samples per pixel, 0 for none. */
  soft: number;
}
export const QUALITY: Record<"low" | "medium" | "high", Quality> = {
  low: { grass: 0.3, grassDist: 34, shadow: 0, pixelRatio: 0.8, bloom: true, smaa: false, detail: false, soft: 0 },
  medium: { grass: 0.65, grassDist: 48, shadow: 1024, pixelRatio: 1, bloom: true, smaa: false, detail: true, soft: 6 },
  high: { grass: 1, grassDist: 64, shadow: 2048, pixelRatio: 1.5, bloom: true, smaa: true, detail: true, soft: 12 },
};

/** What marks the place of an errand before anybody takes it. */
const QUEST_MODEL: Record<Quest, { model: string; s: number }> = {
  fireflies: { model: "mushroom", s: 0.8 }, pearls: { model: "shellbig", s: 0.55 }, valves: { model: "valve", s: 1.2 },
  forge: { model: "forge", s: 1 }, anchors: { model: "anchor", s: 0.5 }, duel: { model: "statue", s: 0.8 },
  race: { model: "lamp", s: 0.75 }, bells: { model: "clock", s: 0.5 }, hunt: { model: "hand", s: 0.6 }, star: { model: "crystal", s: 0.5 },
};
const GLOW: Record<string, number> = { lamp: 1.5, tram: 1.5, crystal: 1.5, mushroom: 1.5, boiler: 1.2, clock: 1.2, forge: 1.7, mailbox: 1.3, anchor: 1.6, vent: 1.1, boat: 1, shellbig: 1 };

const TERRAIN_FRAG = `
  float tn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
    vec4 h = fract(sin(vec4(dot(i, vec2(127.1,311.7)), dot(i+vec2(1,0), vec2(127.1,311.7)), dot(i+vec2(0,1), vec2(127.1,311.7)), dot(i+vec2(1,1), vec2(127.1,311.7)))) * 43758.5453);
    return mix(mix(h.x,h.y,f.x), mix(h.z,h.w,f.x), f.y); }`;

/** Squares of ground drawn as one, in grid cells, and how coarse they get with distance: every n-th point up to so many metres. */
const CHUNK = 32;
const DETAIL = [[1, 85], [2, 190], [4, Infinity]] as const;
/** Side of the squares that props and trees are gathered in, and where trees turn into simple shapes. */
const TILE = 56;
const WOOD_NEAR = 105;
const GRASS = 20;
/** Lamps, crystals and the like that really shine under the ground: only so many of the nearest at once. */
const SHINE: Record<string, { color: number; y: number; power: number; far?: number } | undefined> = {
  lamp: { color: 0xffb866, y: 3.5, power: 60 }, beacon: { color: 0xffa050, y: 7, power: 90 }, crystal: { color: 0xb8a0ff, y: 1.6, power: 34 },
  mushroom: { color: 0x7affd8, y: 2.6, power: 34 }, boiler: { color: 0xff8a40, y: 2.4, power: 60 }, forge: { color: 0xff8a40, y: 1.6, power: 50 }, tram: { color: 0xffd9a0, y: 4.5, power: 80 },
  // The hall of the boss is lit from above, or the fight would be lost in the dark.
  gate: { color: 0xcfe0ff, y: 17, power: 520, far: 70 },
  shrine: { color: 0xb050ff, y: 2, power: 46 }, font: { color: 0x8fe8ff, y: 1.6, power: 34 }, rift: { color: 0x7a5cff, y: 1.4, power: 40 },
};
const SHINING = 6;
/** In the abyss little shines by itself: painted lamps and crystals keep this much of their glow. */
const DEEP_GLOW = 0.3;
/** Squares of grass sown in one frame while running. */
const SOW = 2;

/** Frees the instances of a square; their shapes and materials are shared. */
const lift = (g: THREE.Group) => {
  for (const m of g.children) if (m instanceof THREE.InstancedMesh) m.dispose();
};

/** Everything static on an island: ground, grass, props, sky, lights. */
export class Environment {
  readonly group = new THREE.Group();
  readonly sky: Sky;
  readonly sun: THREE.DirectionalLight;
  readonly beaconBeams: THREE.Mesh[] = [];
  readonly poiMeshes = new Map<number, THREE.Mesh>();
  private readonly mouths = new Map<number, THREE.Mesh>();
  /** Grass grows only around the player. A square without any is null. */
  private readonly grass = new Map<number, { mesh: THREE.Group | null; x: number; z: number }>();
  private blade!: { geometry: THREE.BufferGeometry; material: THREE.Material; patch: ReturnType<typeof makeNoise> };
  private bloom!: { geometry: THREE.BufferGeometry; material: THREE.Material };
  private stone!: { geometry: THREE.BufferGeometry; material: THREE.Material };
  private readonly ground: { mesh: THREE.Mesh; levels: (THREE.BufferGeometry | null)[]; x: number; z: number }[] = [];
  /** Things drawn between two distances from the player. */
  private readonly tiles: { mesh: THREE.InstancedMesh; x: number; z: number; from: number; to: number }[] = [];
  /** Past this nothing shows through the fog. */
  private readonly view: number;
  /** What sways when it is hit. */
  private readonly wobble = new Wobble();
  private readonly pads: THREE.Mesh[] = [];
  private readonly gate: THREE.Mesh;
  private readonly disposables: { dispose(): void }[] = [];
  private readonly air: Air;
  private gateOpen = 0;
  /** The ground of an abyss floor and the dark around it. */
  private readonly void: Void | null;
  private readonly glow: THREE.WebGLRenderTarget | null;
  /** Under the ground: places that shine, the lights shared between them, and the lamp the player carries. */
  private readonly shine: { x: number; y: number; z: number; color: number; power: number; far: number }[] = [];
  private readonly lights: { light: THREE.PointLight; at: number }[] = [];
  private lantern: THREE.PointLight | null = null;

  /** A floor of the abyss: total darkness. */
  private get deep() {
    return this.world.level.depth !== undefined;
  }

  constructor(readonly world: World, scene: THREE.Scene, private readonly q: Quality) {
    const b = world.biome;
    this.sky = new Sky(b);
    this.void = this.deep ? new Void(world, q) : null;
    if (this.void) this.group.add(this.void.group);
    const dark = world.roof !== null || this.deep;
    if (!dark) this.group.add(this.sky.group);
    scene.background = dark ? new THREE.Color(b.fog) : null;
    scene.fog = new THREE.FogExp2(b.fog, dark ? -b.fogDensity : b.fogDensity);
    shared.uRim.value.set(b.hemiSky);
    for (const v of shared.uLit.value) v.set(0, -999, 0, 0);

    shared.uMoss.value.set(b.grassA).lerp(new THREE.Color(b.grassB), 0.35);
    shared.uDust.value.set(b.dirt);
    shared.uKey.value.set(b.moon);
    shared.uFill.value.set(b.hemiSky).lerp(new THREE.Color(b.fog), 0.5);
    // What the star does not reach is lit by the whole sky at once.
    this.glow = skyLight({ top: b.skyTop, mid: b.skyMid, low: b.skyLow, ground: b.hemiGround, star: this.deep ? 0 : b.moon, sun: shared.uSunDir.value });
    scene.environment = this.glow?.texture ?? null;
    scene.environmentIntensity = this.deep ? 0.06 : world.roof ? 0.35 : 0.9;
    this.group.add(new THREE.HemisphereLight(b.hemiSky, b.hemiGround, this.deep ? 0.3 : world.roof ? 1.35 : this.glow ? 0.95 : 1.7));
    this.sun = new THREE.DirectionalLight(b.moon, b.moonIntensity);
    // The vault would keep every ray of the star out.
    if (q.shadow && !dark) {
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(q.shadow, q.shadow);
      const c = this.sun.shadow.camera;
      c.left = c.bottom = -46;
      c.right = c.top = 46;
      c.near = 1;
      c.far = 190;
      this.sun.shadow.bias = -0.0006;
      this.sun.shadow.normalBias = 0.05;
      this.sun.shadow.intensity = 0.86;
      this.sun.shadow.radius = 2.4;
    }
    this.group.add(this.sun, this.sun.target);

    this.view = Math.min(620, 2.05 / b.fogDensity);
    if (!this.void) {
      const mat = this.groundMaterial();
      this.buildTerrain(world.heights, mat, false);
      if (world.roof) this.buildTerrain(world.roof, mat, true);
    }
    if (dark) this.buildLights();
    this.buildGrass();
    this.buildProps();
    this.buildIslets();
    this.buildPois();
    this.gate = this.buildGate();
    this.air = new Air(world, q);
    this.group.add(this.air.group);
    this.reveal(world.spawn.x, world.spawn.z, Infinity);
    // What shows up only later on must be known to the video card from the start.
    for (const look of [this.blade, this.bloom, this.stone]) {
      const sample = this.track(new THREE.InstancedMesh(look.geometry, look.material, 1));
      sample.visible = false;
      this.group.add(sample);
    }
    if (dark) {
      this.setLock({ ...world.arena, r: 1 });
      this.setLock(null);
    }
    scene.add(this.group);
  }

  private track<T extends { dispose(): void }>(d: T): T {
    this.disposables.push(d);
    return d;
  }

  /** One set of points for the whole island; near and far squares pick more or fewer of them. */
  private buildTerrain(heights: Float32Array, mat: THREE.Material, over: boolean) {
    const w = this.world;
    const { grid, half } = w;
    const side = over ? -1 : 1;
    const hidden = this.deepRock();
    const gone = (k: number) => heights[k] < -60 || hidden?.[k] === 1;
    // Every border of a square exists twice: the second row hangs lower and closes the cracks between coarse and fine neighbours.
    const lines = Math.floor((grid - 1) / CHUNK) + 1;
    const across = grid * grid;
    const total = across + lines * grid * 2;
    const pos = new Float32Array(total * 3);
    const normal = new Float32Array(total * 3);
    const trail = new Float32Array(total);
    const put = (k: number, i: number, j: number, drop: number) => {
      const at = j * grid + i;
      pos[k * 3] = i * CELL - half;
      pos[k * 3 + 1] = heights[at] - drop * side;
      pos[k * 3 + 2] = j * CELL - half;
      const nx = heights[i > 0 ? at - 1 : at] - heights[i < grid - 1 ? at + 1 : at];
      const nz = heights[j > 0 ? at - grid : at] - heights[j < grid - 1 ? at + grid : at];
      const l = Math.sqrt(nx * nx + nz * nz + 4 * CELL * CELL);
      normal[k * 3] = (nx / l) * side;
      normal[k * 3 + 1] = ((2 * CELL) / l) * side;
      normal[k * 3 + 2] = (nz / l) * side;
      trail[k] = w.trail[at];
    };
    for (let j = 0; j < grid; j++) for (let i = 0; i < grid; i++) put(j * grid + i, i, j, 0);
    const low = (i: number, j: number, row: boolean) => across + (row ? (j / CHUNK) * grid + i : lines * grid + (i / CHUNK) * grid + j);
    for (let n = 0; n < lines; n++) {
      for (let i = 0; i < grid; i++) {
        put(low(i, n * CHUNK, true), i, n * CHUNK, 5);
        put(low(n * CHUNK, i, false), n * CHUNK, i, 5);
      }
    }
    const points = { position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(normal, 3), aTrail: new THREE.BufferAttribute(trail, 1) };
    for (let cj = 0; cj < grid - 1; cj += CHUNK) {
      for (let ci = 0; ci < grid - 1; ci += CHUNK) {
        const ei = Math.min(grid - 1, ci + CHUNK);
        const ej = Math.min(grid - 1, cj + CHUNK);
        let bottom = Infinity;
        let top = -Infinity;
        for (let j = cj; j <= ej; j++) {
          for (let i = ci; i <= ei; i++) {
            const h = heights[j * grid + i];
            if (hidden?.[j * grid + i]) continue;
            if (h < bottom) bottom = h;
            if (h > top) top = h;
          }
        }
        if (top < -60) continue;
        const middle = new THREE.Vector3(((ci + ei) / 2) * CELL - half, (bottom + top) / 2, ((cj + ej) / 2) * CELL - half);
        const ball = new THREE.Sphere(middle, Math.hypot((CHUNK * CELL) / Math.SQRT2, (top - bottom) / 2 + 5));
        const levels = DETAIL.map(([step]) => {
          const idx: number[] = [];
          for (let j = cj; j < ej; j += step) {
            for (let i = ci; i < ei; i += step) {
              const i1 = Math.min(ei, i + step);
              const j1 = Math.min(ej, j + step);
              const q = [j * grid + i, j1 * grid + i, j * grid + i1, j1 * grid + i1];
              if (q.every(gone)) continue;
              if (over) idx.push(q[0], q[2], q[1], q[2], q[3], q[1]);
              else idx.push(q[0], q[1], q[2], q[2], q[1], q[3]);
            }
          }
          const hem = (a: number, b: number, c: number, d: number) => {
            if (!gone(a) || !gone(b)) idx.push(a, b, c, b, d, c, a, c, b, b, c, d);
          };
          for (const j of [cj, ej]) if (j % CHUNK === 0) for (let i = ci; i < ei; i += step) {
            const i1 = Math.min(ei, i + step);
            hem(j * grid + i, j * grid + i1, low(i, j, true), low(i1, j, true));
          }
          for (const i of [ci, ei]) if (i % CHUNK === 0) for (let j = cj; j < ej; j += step) {
            const j1 = Math.min(ej, j + step);
            hem(j * grid + i, j1 * grid + i, low(i, j, false), low(i, j1, false));
          }
          if (!idx.length) return null;
          const g = this.track(new THREE.BufferGeometry());
          for (const [k, v] of Object.entries(points)) g.setAttribute(k, v);
          g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
          g.boundingSphere = ball;
          return g;
        });
        const first = levels.find((g) => g);
        if (!first) continue;
        const mesh = new THREE.Mesh(first, mat);
        mesh.receiveShadow = true;
        this.ground.push({ mesh, levels, x: middle.x, z: middle.z });
        this.group.add(mesh);
      }
    }
  }

  /** Grid points so far inside the rock that nobody can see them. */
  private deepRock(): Uint8Array | null {
    const w = this.world;
    if (!w.roof) return null;
    const { grid } = w;
    const reach = 5;
    // Open air spreads by a few points along the rows, then along the columns.
    const spread = (from: Uint8Array, step: number, other: number) => {
      const to = new Uint8Array(from.length);
      for (let a = 0; a < grid; a++) {
        let last = -99;
        for (let b = 0; b < grid + reach; b++) {
          if (b < grid && from[a * other + b * step]) last = b;
          const at = b - reach;
          if (at >= 0 && last >= at - reach) to[a * other + at * step] = 1;
        }
      }
      return to;
    };
    const open = Uint8Array.from({ length: grid * grid }, (_, k) => (w.rock(k) ? 0 : 1));
    return spread(spread(open, 1, grid), grid, 1).map((v) => 1 - v);
  }

  /** Where light comes from when there is no sky. */
  private buildLights() {
    const w = this.world;
    // In the abyss only the font has a light of its own; the rest is up to the robot.
    const things = [...(this.deep ? [] : w.props), ...w.pois.filter((p) => !this.deep || p.kind === "font").map((p) => ({ model: p.kind === "quest" && p.quest ? QUEST_MODEL[p.quest].model : p.kind, x: p.x, y: p.y, z: p.z, s: 1 })), ...(w.level.delve ? [{ model: "gate", ...w.arena, s: 1 }] : [])];
    for (const p of things) {
      const o = SHINE[p.model];
      if (o) this.shine.push({ x: p.x, y: p.y + o.y * p.s, z: p.z, color: o.color, power: o.power, far: o.far ?? 30 });
    }
    for (let i = 0; i < (this.deep ? 1 : SHINING); i++) {
      const light = new THREE.PointLight(0xffffff, 0, 30, 1.6);
      this.lights.push({ light, at: -1 });
      this.group.add(light);
    }
    this.lantern = this.deep ? new THREE.PointLight(0xffe2b8, 2.6, 9, 1.4) : new THREE.PointLight(0xffe2b8, 26, 30, 1.5);
    this.group.add(this.lantern);
  }

  /** The nearest lamps shine. One left behind fades before its light moves on. */
  private relight(cam: THREE.Vector3, dt: number) {
    this.lantern?.position.copy(cam);
    const near: { i: number; d: number }[] = [];
    this.shine.forEach((s, i) => {
      const d = Math.hypot(s.x - cam.x, s.y - cam.y, s.z - cam.z);
      if (d < 75) near.push({ i, d });
    });
    const want = near.sort((a, b) => a.d - b.d).slice(0, this.lights.length).map((n) => n.i);
    const waiting = want.filter((i) => !this.lights.some((l) => l.at === i));
    for (const l of this.lights) {
      const keep = want.includes(l.at);
      if (!keep && l.light.intensity < 0.5) {
        l.at = waiting.shift() ?? -1;
        const s = this.shine[l.at];
        if (s) {
          l.light.position.set(s.x, s.y, s.z);
          l.light.color.set(s.color);
          l.light.distance = s.far;
        }
      }
      const goal = want.includes(l.at) ? this.shine[l.at].power : 0;
      l.light.intensity += (goal - l.light.intensity) * (1 - Math.exp(-5 * dt));
    }
  }

  private groundMaterial() {
    const b = this.world.biome;
    const fine = this.q.detail && !!surfaces.uSurf.value;
    const m = this.track(new THREE.MeshStandardMaterial({ roughness: 0.95 }));
    const c = (n: number) => ({ value: new THREE.Color(n) });
    const u = { gA: c(b.grassA), gB: c(b.grassB), dirt: c(b.dirt), rockA: c(b.rock), rockB: c(b.rockHi), vein: c(b.vein), inlay: c(b.inlay ?? 0), uWet: { value: !this.q.soft ? 0 : this.world.roof ? 0.9 : b.wet } };
    const spots = this.world.clearings.slice(0, 5).map((s) => new THREE.Vector3(s.x, s.z, s.r));
    // Where the tide comes the ground stays wet.
    const shore = this.world.rule === "tide" ? this.world.tideY : -999;
    m.customProgramCacheKey = () => `ground${fine}${b.paving}${b.inlay}`;
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u, lampUniforms, { uLit: shared.uLit, uSpots: { value: spots }, uTime: shared.uTime, uClock: shared.uTime, uSurf: surfaces.uSurf, uShore: { value: shore }, uWorm: { value: new THREE.Color(b.mote).multiplyScalar(!this.world.roof ? 0 : this.deep ? 0.12 : 1) } });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aTrail; varying float vTrail; varying vec3 vW; varying vec3 vWN;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvTrail = aTrail; vW = (modelMatrix * vec4(position,1.0)).xyz; vWN = normalize(mat3(modelMatrix) * normal);");
      // Without the fine textures the same mixture is made of plain noise.
      const look = fine ? `
          vec4 turf = texture(uSurf, vec3(vW.xz * 0.21, ${SURF.turf}.0));
          // The same turf again, turned and stretched, so that no square repeats.
          vec4 turf2 = texture(uSurf, vec3(mat2(0.8, 0.6, -0.6, 0.8) * vW.xz * 0.083, ${SURF.turf}.0));
          vec4 slab = texture(uSurf, vec3(vW.xz * 0.17, ${SURF[b.paving]}.0));
          vec3 side = pow(abs(wn), vec3(4.0)); side /= side.x + side.y + side.z;
          float bend = (tn(vW.xz * 0.07) - 0.5) * 2.0;
          vec4 rx = texture(uSurf, vec3(vW.zy * 0.085 + bend * 0.1, ${SURF.rock}.0)), rz = texture(uSurf, vec3(vW.xy * 0.085 + bend * 0.1, ${SURF.rock}.0)), ry = texture(uSurf, vec3(vW.xz * 0.085, ${SURF.rock}.0));
          vec4 crag = rx * side.x + rz * side.z + ry * side.y;` : `
          vec4 turf = vec4(0.5, 0.5, 0.5, fine), turf2 = turf, slab = vec4(0.5, 0.5, 0.5, 0.35 + fine * 0.5), crag = turf;`;
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>
          ${fine ? SURF_PARS : ""}
          varying float vTrail; varying vec3 vW; varying vec3 vWN; uniform vec3 gA, gB, dirt, rockA, rockB, vein, inlay, uSpots[5]; uniform float uWet; uniform vec4 uLit[3]; uniform float uTime, uShore; uniform vec3 uWorm; ${TERRAIN_FRAG} ${LAMP_PARS}
          vec3 meadow(vec2 p, vec3 a, vec3 b, float fine) { float big = tn(p * 0.045) * 0.6 + tn(p * 0.13) * 0.4; return mix(a, b, clamp(big * 0.95 + fine * 0.3 - 0.18, 0.0, 1.0)); }`)
        .replace("#include <color_fragment>", `
          vec3 wn = normalize(vWN);
          float fine = tn(vW.xz * 1.7) * 0.5 + tn(vW.xz * 4.3) * 0.5;
          ${look}
          vec3 grass = meadow(vW.xz, gA, gB, turf.w * 0.6 + turf2.w * 0.4);
          grass *= 0.62 + 0.42 * turf.z + 0.34 * turf2.w;
          // Bald patches where the soil shows.
          float bald = smoothstep(0.56, 0.74, tn(vW.xz * 0.09 + 31.0) * 0.6 + tn(vW.xz * 0.37) * 0.25 + (1.0 - turf.w) * 0.25);
          grass = mix(grass, dirt * (0.42 + 0.5 * turf.w), bald * 0.7);
          // Layers of the cliff: every bed has a tone of its own, veins run between them.
          float bed = vW.y * 0.42 + tn(vW.xz * 0.05) * 2.6;
          float layers = tn(vec2(bed * 2.1, (vW.x + vW.z) * 0.03));
          vec3 rock = mix(rockA, rockB, smoothstep(0.2, 0.9, layers * 0.7 + crag.w * 0.45));
          rock *= 0.5 + 0.75 * crag.z;
          float seam = smoothstep(0.052, 0.012, abs(fract(bed * 0.5) - 0.5)) * smoothstep(0.35, 0.7, tn(vW.xz * 0.21 + 5.0)) * smoothstep(0.75, 0.5, crag.z);
          rock = mix(rock, vein, seam * 0.75);
          float flatness = smoothstep(0.70, 0.86, wn.y + (turf.w - crag.w) * 0.16 + (fine - 0.5) * 0.06);
          float path = smoothstep(0.2, 0.62, vTrail + (fine - 0.5) * 0.4);
          float ringG = 0.0;
          for (int i = 0; i < 5; i++) {
            float d = length(vW.xz - uSpots[i].xy);
            float r = uSpots[i].z;
            path = max(path, smoothstep(r + 1.5, r - 3.0, d + (fine - 0.5) * 3.0));
            ringG = max(ringG, smoothstep(0.35, 0.05, abs(d - r * 0.93)) + smoothstep(0.22, 0.05, abs(d - r * 0.55)));
          }
          // The taller of the two wins where stones and turf meet, so stones stick out of the grass one by one.
          float stones = smoothstep(-0.12, 0.12, slab.w - turf.w * 0.7 - 0.95 + path * 1.35);
          vec3 tile = dirt * (0.62 + 0.4 * slab.w) * (0.74 + 0.32 * slab.z) * (0.82 + 0.34 * fine);
          // Moss in the joints, thicker here and there.
          tile = mix(tile, mix(gA, dirt, 0.35) * 0.75, (1.0 - smoothstep(0.1, 0.4, slab.w)) * (0.45 + 0.5 * smoothstep(0.35, 0.65, tn(vW.xz * 0.24))));
          // Here and there the metal in the joints is still whole.
          float joint = ${fine && b.inlay !== null ? "(1.0 - smoothstep(0.24, 0.42, slab.w)) * stones * smoothstep(0.25, 0.75, path) * smoothstep(0.34, 0.5, tn(vW.xz * 0.16 + 3.0))" : "0.0"};
          tile = mix(tile, inlay, joint);
          vec3 flatC = mix(grass, tile, stones);
          diffuseColor.rgb = mix(rock, flatC, flatness);
          diffuseColor.rgb = mix(diffuseColor.rgb, rockB * 1.15, ringG * 0.55 * flatness * smoothstep(0.2, 0.5, slab.w));
          float wet = smoothstep(0.9, -0.3, vW.y - uShore + (fine - 0.5) * 1.2);
          float pool = wet * flatness * (1.0 - smoothstep(0.3, 0.5, mix(turf.w, slab.w, stones)));
          // Water stands in the hollows of level ground: the higher it rises the fewer stones stick out.
          float hollow = tn(vW.xz * 0.085 + 60.0) * 0.66 + tn(vW.xz * 0.23 + 8.0) * 0.34;
          float level = smoothstep(0.72 - uWet * 0.24, 0.86 - uWet * 0.2, hollow) * smoothstep(0.955, 0.99, wn.y) * step(0.0, vWN.y) * step(0.01, uWet);
          float puddle = smoothstep(-0.05, 0.05, level * 1.15 - mix(turf.w * 0.9 + 0.12, slab.w, stones)) * step(0.001, level) * flatness;
          pool = max(pool, puddle);
          wet = max(wet, smoothstep(0.0, 0.35, level) * 0.75 * flatness);
          diffuseColor.rgb *= mix(1.0, 0.55, wet) * mix(1.0, 0.6, pool);`)
        .replace("#include <roughnessmap_fragment>", `
          float rough = mix(mix(0.72, 0.98, 1.0 - crag.z), mix(0.95, mix(0.96, 0.58, slab.w), stones), flatness);
          float roughnessFactor = mix(mix(rough, rough * 0.5, wet), 0.06, pool);
          roughnessFactor = mix(roughnessFactor, 0.3, joint * flatness * (1.0 - pool));`)
        .replace("#include <metalnessmap_fragment>", "float metalnessFactor = joint * flatness * (1.0 - pool) * 0.9;")
        // How much of the scene this point mirrors goes to the picture in place of its opacity; `SoftPass` reads it.
        .replace("#include <dithering_fragment>", "#include <dithering_fragment>\ngl_FragColor.a = 1.0 - pool * 0.85 * (1.0 - fogF);")
        .replace("#include <normal_fragment_maps>", fine ? `
          {
            vec2 t = mix((turf.xy + turf2.xy - 1.0) * 0.9, (slab.xy - 0.5) * 1.5, stones) * (1.0 - pool);
            vec3 up = vec3(wn.x + t.x, wn.y, wn.z + t.y);
            vec2 a = (rx.xy - 0.5) * 2.0, b = (rz.xy - 0.5) * 2.0, c = (ry.xy - 0.5) * 2.0;
            vec3 cliff = wn + vec3(0.0, a.y, a.x) * side.x + vec3(b.x, b.y, 0.0) * side.z + vec3(c.x, 0.0, c.y) * side.y;
            normal = normalize((viewMatrix * vec4(normalize(mix(cliff, up, flatness)), 0.0)).xyz);
          }` : "")
        .replace("#include <aomap_fragment>", `
          {
            float shade = mix(mix(0.35, 1.0, smoothstep(0.1, 0.55, crag.z)), mix(0.55 + 0.45 * turf.z * 2.0, mix(0.6, 1.0, smoothstep(0.1, 0.5, slab.w)), stones), flatness);
            reflectedLight.indirectDiffuse *= min(shade, 1.0);
            // A lamp in a puddle is a lamp, not a second sun.
            reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(1.1));
            reflectedLight.indirectSpecular *= mix(min(shade, 1.0), 1.0, pool);
          }`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
          totalEmissiveRadiance += diffuseColor.rgb * lamplight(vW, vWN);
          for (int i = 0; i < 3; i++) {
            float d = length(vW - uLit[i].xyz);
            totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.66, 0.32) * uLit[i].w * (1.15 * exp(-d * d / 1100.0) + 0.5 * exp(-d * d / 60.0));
          }
          // Glow-worms hang from the vault in flocks.
          if (vWN.y < -0.5) {
            vec2 cell = floor(vW.xz * 1.6);
            float pick = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
            vec2 off = vec2(pick, fract(pick * 57.0)) * 0.5 + 0.25;
            float dotW = smoothstep(0.13, 0.0, length(fract(vW.xz * 1.6) - off)) * step(0.55, pick);
            totalEmissiveRadiance += uWorm * dotW * smoothstep(0.42, 0.7, tn(vW.xz * 0.06 + 9.0)) * (1.1 + 0.6 * sin(uTime * (0.4 + pick) + pick * 60.0));
          }`);
    };
    return m;
  }

  private buildGrass() {
    const w = this.world;
    const b = w.biome;
    const blade = this.track(tuft());

    const m = this.track(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }));
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, {
        ...lampUniforms, uSunD: shared.uSunDir, uClock: shared.uTime, uTime: shared.uTime, uViewer: shared.uViewer, uLit: shared.uLit, uDist: { value: this.q.grassDist },
        gA: { value: new THREE.Color(b.grassA) }, gB: { value: new THREE.Color(b.grassB) }, tip: { value: new THREE.Color(b.tip) },
      });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", `#include <common>
          uniform float uTime, uDist; uniform vec3 uViewer; varying float vH; varying vec3 vGW; ${TERRAIN_FRAG}`)
        .replace("#include <begin_vertex>", `
          vec3 org = instanceMatrix[3].xyz;
          float dv = distance(org.xz, uViewer.xz);
          float sc = 1.0 - smoothstep(uDist * 0.6, uDist, dv);
          vec3 transformed = position * vec3(1.0, sc, 1.0);
          float hh = position.y;
          float gust = tn(org.xz * 0.06 + uTime * 0.5);
          transformed.x += (sin(uTime * 2.1 + org.x * 0.6 + org.z * 0.3) * 0.1 + gust * 0.32) * hh * sc;
          transformed.z += cos(uTime * 1.7 + org.z * 0.6) * 0.1 * hh * sc;
          vec2 away = org.xz - uViewer.xz;
          float press = smoothstep(1.5, 0.2, length(away)) * step(abs(org.y - uViewer.y), 1.5);
          transformed.xz += normalize(away + 0.001) * press * hh * 0.8;
          transformed.y *= 1.0 - press * 0.6;
          vH = hh; vGW = org;`);
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>
          uniform vec3 gA, gB, tip, uSunD; uniform vec4 uLit[3]; varying float vH; varying vec3 vGW; ${TERRAIN_FRAG} ${LAMP_PARS}`)
        // Both sides of a blade are lit alike, or half of the field would be black.
        .replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;")
        .replace("#include <color_fragment>", `
          float big = tn(vGW.xz * 0.045) * 0.6 + tn(vGW.xz * 0.13) * 0.4;
          float own = fract(sin(dot(vGW.xz, vec2(12.9898, 78.233))) * 43758.5453);
          vec3 gc = mix(gA, gB, clamp(big * 0.95 + (own - 0.5) * 0.3 + 0.02, 0.0, 1.0));
          // Dark at the root, where neighbours shade it, and dry at the end.
          diffuseColor.rgb = mix(gc * 0.5, mix(gc, tip, 0.2 + 0.35 * own), smoothstep(0.02, 0.6, vH));`)
        .replace("#include <aomap_fragment>", `
          reflectedLight.indirectDiffuse *= 0.35 + 0.65 * smoothstep(0.0, 0.4, vH);
          #if NUM_DIR_LIGHTS > 0
          {
            // Against the star the blades shine through.
            float behind = pow(saturate(dot(normalize(vViewPosition), -(viewMatrix * vec4(uSunD, 0.0)).xyz)), 4.0);
            reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[0].color * behind * smoothstep(0.1, 0.6, vH) * 0.5;
          }
          #endif`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
          totalEmissiveRadiance += tip * smoothstep(0.4, 0.8, vH) * 0.035 + diffuseColor.rgb * lamplight(vGW, vec3(0.0, 1.0, 0.0)) * (0.4 + 0.6 * smoothstep(0.0, 0.4, vH));
          for (int i = 0; i < 3; i++) {
            float d = length(vGW - uLit[i].xyz);
            totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.7, 0.36) * uLit[i].w * 1.1 * exp(-d * d / 1100.0);
          }`);
    };

    this.blade = { geometry: blade, material: m, patch: makeNoise(w.seed ^ 5) };
    const petals = this.track(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, vertexColors: true }));
    petals.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uTime: shared.uTime, uClock: shared.uTime, uViewer: shared.uViewer, uDist: { value: this.q.grassDist } });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aGlow; varying float vGlow; uniform float uTime, uDist; uniform vec3 uViewer;")
        .replace("#include <begin_vertex>", `
          vGlow = aGlow;
          vec3 org = instanceMatrix[3].xyz;
          vec3 transformed = position * (1.0 - smoothstep(uDist * 0.6, uDist, distance(org.xz, uViewer.xz)));
          transformed.x += sin(uTime * 1.7 + org.x * 0.7 + org.z * 0.4) * 0.12 * position.y;
          transformed.z += cos(uTime * 1.3 + org.z * 0.7) * 0.12 * position.y;`);
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying float vGlow; uniform float uTime;")
        .replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;")
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vGlow * 1.5;");
    };
    this.bloom = { geometry: this.track(flower(w.stage, b.grassB, b.bloom)), material: petals };
    const stone = this.track(new THREE.MeshStandardMaterial({ color: new THREE.Color(b.rock).lerp(new THREE.Color(b.rockHi), 0.45) }));
    this.stone = { geometry: this.track(pebble()), material: stylize(stone, { rim: 0.2, stuff: { grain: 1, moss: 0.7, gloss: 0.1 }, plain: !this.q.detail }) };
  }

  /** One square of grass, the same every time somebody comes back to it. */
  private sow(cx: number, cz: number): THREE.Group | null {
    // Nothing grows in the abyss.
    if (this.deep) return null;
    const w = this.world;
    const per = Math.round(1500 * this.q.grass);
    const r = makeRng(w.seed ^ 99 ^ Math.imul(cx + 512, 73856093) ^ Math.imul(cz + 512, 19349663));
    const at: number[] = [];
    for (let i = 0; i < per; i++) {
      const x = (cx + r()) * GRASS;
      const z = (cz + r()) * GRASS;
      const h = w.height(x, z);
      if (h < -3 || w.room(x, z) < 2 || Math.abs(x) > w.half || Math.abs(z) > w.half) continue;
      if (w.normal(x, z).y < 0.84 || w.isClear(x, z) || w.trail[Math.round((z + w.half) / CELL) * w.grid + Math.round((x + w.half) / CELL)] > 0.5) continue;
      const patch = this.blade.patch.fbm(x * 0.05, z * 0.05, 2);
      if (patch < (w.roof ? 0.12 : -0.16) && r() < (w.roof ? 0.95 : 0.75)) continue;
      at.push(x, h - 0.04, z, range(r, 0.8, 1.35) * (1 + smoothstep(0, 0.4, patch) * 0.8), r() * TAU);
    }
    // Flowers keep together in patches; stones lie anywhere, more of them by the roads.
    const blooms: number[] = [];
    const stones: number[] = [];
    for (let i = 0; i < Math.round(70 * this.q.grass); i++) {
      const x = (cx + r()) * GRASS;
      const z = (cz + r()) * GRASS;
      const pick = r();
      const size = r();
      const yaw = r() * TAU;
      const h = w.height(x, z);
      if (h < -3 || Math.abs(x) > w.half - 2 || Math.abs(z) > w.half - 2 || w.normal(x, z).y < 0.8) continue;
      const road = w.trail[Math.round((z + w.half) / CELL) * w.grid + Math.round((x + w.half) / CELL)];
      const patch = this.blade.patch.fbm(x * 0.07 + 40, z * 0.07 - 9, 2);
      if (!w.isClear(x, z) && road < 0.3 && patch > 0.12 && pick < 0.75) blooms.push(x, h - 0.02, z, 0.8 + size * 0.6, yaw);
      else if (road < 0.6 && pick > (road > 0.08 ? 0.5 : 0.82)) stones.push(x, h - 0.02, z, 0.05 + size ** 3 * 0.32, yaw);
    }
    if (!at.length && !blooms.length && !stones.length) return null;
    const group = new THREE.Group();
    const M = new THREE.Matrix4();
    const lay = (list: number[], look: { geometry: THREE.BufferGeometry; material: THREE.Material }, wide: number) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(look.geometry, look.material, list.length / 5);
      for (let i = 0; i < list.length; i += 5) {
        const s = wide || list[i + 3];
        const cos = Math.cos(list[i + 4]) * s;
        const sin = Math.sin(list[i + 4]) * s;
        mesh.setMatrixAt(i / 5, M.set(cos, 0, sin, list[i], 0, list[i + 3], 0, list[i + 1], -sin, 0, cos, list[i + 2], 0, 0, 0, 1));
      }
      mesh.receiveShadow = this.q.shadow > 0;
      mesh.computeBoundingSphere();
      group.add(mesh);
    };
    lay(at, this.blade, 1.15);
    lay(blooms, this.bloom, 0);
    lay(stones, this.stone, 0);
    this.group.add(group);
    return group;
  }

  /** Shows what can be seen from a point: fine ground, trees and grass near, simple ones far away. */
  private reveal(x: number, z: number, sow: number) {
    for (const g of this.ground) {
      const d = Math.hypot(g.x - x, g.z - z) - (CHUNK * CELL) / 2;
      g.mesh.visible = d < this.view;
      if (!g.mesh.visible) continue;
      const geometry = g.levels[DETAIL.findIndex(([, to]) => d < to)];
      if (geometry) g.mesh.geometry = geometry;
      else g.mesh.visible = false;
    }
    for (const t of this.tiles) {
      const d = Math.hypot(t.x - x, t.z - z);
      t.mesh.visible = d >= t.from && d < t.to;
    }
    const reach = this.q.grassDist + GRASS * 0.7;
    const n = Math.ceil(reach / GRASS);
    const cx = Math.floor(x / GRASS);
    const cz = Math.floor(z / GRASS);
    const fresh: { i: number; j: number; d: number }[] = [];
    for (let i = cx - n; i <= cx + n; i++) {
      for (let j = cz - n; j <= cz + n; j++) {
        const d = Math.hypot((i + 0.5) * GRASS - x, (j + 0.5) * GRASS - z);
        if (d < reach && !this.grass.has(i * 1024 + j)) fresh.push({ i, j, d });
      }
    }
    for (const { i, j } of fresh.sort((a, b) => a.d - b.d).slice(0, sow)) this.grass.set(i * 1024 + j, { mesh: this.sow(i, j), x: (i + 0.5) * GRASS, z: (j + 0.5) * GRASS });
    for (const [key, g] of this.grass) {
      const d = Math.hypot(g.x - x, g.z - z);
      if (g.mesh) g.mesh.visible = d < reach;
      if (d < reach + GRASS * 2) continue;
      if (g.mesh) {
        this.group.remove(g.mesh);
        lift(g.mesh);
      }
      this.grass.delete(key);
    }
  }

  private propMaterial(name: string, map: THREE.Texture | null, far = false) {
    const tree = name.startsWith("tree");
    const m = this.track(new THREE.MeshStandardMaterial({ map, roughness: 0.82, side: tree ? THREE.DoubleSide : THREE.FrontSide }));
    const glow = (GLOW[name] ?? (tree ? 0.75 : 0.7)) * (this.deep ? DEEP_GLOW : 1);
    return stylize(m, { glow, rim: this.deep ? 0.5 : 0.3, ash: this.deep ? 0.85 : 0, stuff: stuffOf(name), plain: !this.q.detail || far, sway: tree ? 0.012 : name === "mushroom" ? 0.006 : 0 });
  }

  private buildProps() {
    // Everything goes in tiles: what lies behind the player or in the fog must cost nothing.
    const groups = new Map<string, Prop[]>();
    const wood = (p: Prop) => p.model.startsWith("tree") || p.model === "mushroom";
    for (const p of [...this.world.props, ...this.world.vents.map((v) => ({ model: "vent", x: v.x, y: v.y, z: v.z, yaw: v.shift, s: 1.35 }))]) {
      const tile = `/${Math.floor(p.x / TILE)}/${Math.floor(p.z / TILE)}`;
      for (const key of p.model.startsWith("tree") ? [p.model + tile, `far:${p.model}${tile}`] : [p.model + tile]) {
        const list = groups.get(key);
        if (list) list.push(p);
        else groups.set(key, [p]);
      }
    }
    const looks = new Map<string, { geometry: THREE.BufferGeometry; material: THREE.Material }>();
    const M = new THREE.Matrix4();
    const Q = new THREE.Quaternion();
    const E = new THREE.Euler();
    const tone = new THREE.Color();
    for (const [key, list] of groups) {
      const name = key.split("/")[0];
      const far = name.startsWith("far:");
      let look = looks.get(name);
      if (!look) {
        const { geometry, map } = staticMesh(far ? name.slice(4) : name);
        look = far ? this.distant(name.slice(4), geometry, map) : { geometry: this.track(geometry), material: this.propMaterial(name, map) };
        looks.set(name, look);
      }
      const mesh = this.track(new THREE.InstancedMesh(look.geometry, look.material, list.length));
      list.forEach((p, i) => {
        Q.setFromEuler(E.set(0, p.yaw, 0));
        mesh.setMatrixAt(i, M.compose(new THREE.Vector3(p.x, p.y, p.z), Q, new THREE.Vector3(p.s, p.s, p.s)));
        // No two trees or stones are quite the same colour.
        const own = Math.abs(Math.sin(p.x * 12.99 + p.z * 78.23) * 43758.5) % 1;
        const [warm, light] = wood(p) ? [(own - 0.5) * 0.34, 0.86 + ((own * 7) % 1) * 0.26] : [(own - 0.5) * 0.1, 0.9 + ((own * 7) % 1) * 0.16];
        mesh.setColorAt(i, tone.setRGB(light * (1 + warm * 0.35), light * (1 - warm * 0.55), light * (1 + warm * 0.5)));
      });
      mesh.castShadow = mesh.receiveShadow = this.q.shadow > 0 && !far;
      mesh.computeBoundingSphere();
      if (!far) list.forEach((p, i) => {
        const solid = SOLID[name];
        if (!solid) return;
        const own = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.yaw);
        this.wobble.add({
          model: name, x: p.x, y: p.y, z: p.z, r: solid.r * p.s, h: solid.h * p.s,
          pose: (lean, press) => {
            mesh.setMatrixAt(i, M.compose(new THREE.Vector3(p.x, p.y, p.z), Q.copy(lean).multiply(own), new THREE.Vector3(p.s * (1 + press * 0.5), p.s * (1 - press), p.s * (1 + press * 0.5))));
            mesh.instanceMatrix.addUpdateRange(i * 16, 16);
            mesh.instanceMatrix.needsUpdate = true;
          },
        });
      });
      this.group.add(mesh);
      const near = !far && wood(list[0]) ? WOOD_NEAR : this.view;
      this.tiles.push({ mesh, x: (Math.floor(list[0].x / TILE) + 0.5) * TILE, z: (Math.floor(list[0].z / TILE) + 0.5) * TILE, from: far ? WOOD_NEAR : 0, to: near });
    }
  }

  /** A tree as it looks through the haze: the same one, with all points within half a step melted into one. */
  private distant(name: string, full: THREE.BufferGeometry, map: THREE.Texture | null) {
    full.computeBoundingBox();
    const step = (full.boundingBox?.max.y ?? 6) / 13;
    const pos = full.getAttribute("position");
    const normal = full.getAttribute("normal");
    const uv = full.getAttribute("uv") as THREE.BufferAttribute | undefined;
    const cells = new Map<string, number>();
    const sums: number[][] = [];
    const cellOf = Array.from({ length: pos.count }, (_, i) => {
      const p = [pos.getX(i), pos.getY(i), pos.getZ(i)];
      const key = p.map((v) => Math.round(v / step)).join();
      let n = cells.get(key);
      if (n === undefined) {
        n = sums.length;
        cells.set(key, n);
        sums.push([0, 0, 0, 0, 0, 0, 0, uv?.getX(i) ?? 0, uv?.getY(i) ?? 0]);
      }
      const o = sums[n];
      [...p, normal.getX(i), normal.getY(i), normal.getZ(i), 1].forEach((v, q) => { o[q] += v; });
      return n;
    });
    const idx: number[] = [];
    const seen = new Set<string>();
    const count = full.index?.count ?? pos.count;
    for (let i = 0; i < count; i += 3) {
      const t = [0, 1, 2].map((q) => cellOf[full.index?.getX(i + q) ?? i + q]);
      const key = [...t].sort((x, y) => x - y).join();
      if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2] || seen.has(key)) continue;
      seen.add(key);
      idx.push(...t);
    }
    const geometry = this.track(new THREE.BufferGeometry());
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(sums.flatMap((o) => [o[0] / o[6], o[1] / o[6], o[2] / o[6]]), 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(sums.flatMap((o) => new THREE.Vector3(o[3], o[4], o[5]).normalize().toArray()), 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(sums.flatMap((o) => [o[7], o[8]]), 2));
    geometry.setIndex(idx);
    full.dispose();
    return { geometry, material: this.propMaterial(name, map, true) };
  }

  private isletGeometry(o: Islet) {
    const noise = makeNoise(o.seed);
    const g = new THREE.CylinderGeometry(o.r, o.r * 0.1, o.r * 1.3, 44, 20);
    g.deleteAttribute("uv");
    g.deleteAttribute("normal");
    const p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const top = y > o.r * 0.64;
      const a = Math.atan2(z, x);
      const [ax, az] = [Math.cos(a), Math.sin(a)];
      // The rim keeps the outline people stand on; below it the rock is torn into ribs and shelves.
      const rim = 1 + noise.fbm(ax * 2 + o.r * 0.23, az * 2, 3) * 0.12;
      const low = 0.5 - y / (o.r * 1.3);
      const shelf = Math.sin(low * 21 + noise.noise(ax * 1.5, az * 1.5) * 4) * 0.07;
      const rib = (1 - Math.abs(noise.noise(ax * 3.1 + 7, az * 3.1 + low))) * 0.3 + noise.fbm(ax * 4 + low * 3, az * 4 - low * 2, 3) * 0.35;
      const k = top ? rim : rim * (1 + 0.25 * Math.sin(low * Math.PI) + (shelf + rib - 0.12) * Math.min(1, low * 5));
      const hang = top ? 0 : low * low * (noise.fbm(ax * 5 + 3, az * 5, 2) * 1.1 + 0.25) * o.r;
      p.setXYZ(i, x * k, top ? o.r * 0.65 : y - hang, z * k);
    }
    g.translate(o.x, o.y - o.r * 0.65, o.z);
    const whole = mergeVertices(g, 0.001);
    whole.computeVertexNormals();
    g.dispose();
    return whole;
  }

  private buildIslets() {
    const mat = this.groundMaterial();
    for (const o of this.world.islets) {
      const mesh = new THREE.Mesh(this.track(this.isletGeometry(o)), mat);
      mesh.castShadow = mesh.receiveShadow = this.q.shadow > 0;
      this.group.add(mesh);
      this.turf(o);
    }
  }

  /** Grass and flowers on a floating rock. */
  private turf(o: Islet) {
    const rng = makeRng(o.seed ^ 77);
    const M = new THREE.Matrix4();
    for (const [look, n] of [[this.blade, 4], [this.bloom, 0.22]] as const) {
      const mesh = this.track(new THREE.InstancedMesh(look.geometry, look.material, Math.max(1, Math.round(o.r * o.r * n * this.q.grass))));
      for (let i = 0; i < mesh.count; i++) {
        const a = rng() * TAU;
        const r = Math.sqrt(rng()) * o.r * 0.88;
        const turn = rng() * TAU;
        const s = range(rng, 0.7, 1.2);
        mesh.setMatrixAt(i, M.makeRotationY(turn).scale(new THREE.Vector3(s, s, s)).setPosition(o.x + Math.cos(a) * r, o.y - 0.04, o.z + Math.sin(a) * r));
      }
      mesh.receiveShadow = this.q.shadow > 0;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }
  }

  private buildPois() {
    const beamGeo = this.track(new THREE.CylinderGeometry(1, 1.6, 220, 20, 1, true).translate(0, 110, 0));
    const make = (name: string, x: number, y: number, z: number, yaw: number) => {
      const { geometry, map } = staticMesh(name);
      const mesh = new THREE.Mesh(this.track(geometry), this.propMaterial(name, map));
      mesh.position.set(x, y, z);
      mesh.rotation.y = yaw;
      mesh.castShadow = mesh.receiveShadow = this.q.shadow > 0;
      this.group.add(mesh);
      return mesh;
    };
    for (const p of this.world.pois) {
      switch (p.kind) {
        case "beacon": {
          this.poiMeshes.set(p.id, make("beacon", p.x, p.y - 0.1, p.z, p.yaw));
          const beam = new THREE.Mesh(beamGeo, this.track(new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
            uniforms: { uTime: shared.uTime, uOn: { value: 0 }, uC: { value: new THREE.Color(0xffb45c) } },
            vertexShader: `varying vec2 vU; varying float vF; void main(){ vU = uv; vec4 mv = modelViewMatrix * vec4(position,1.0);
              vec3 n = normalize(normalMatrix * normal); vF = abs(dot(n, normalize(mv.xyz))); gl_Position = projectionMatrix * mv; }`,
            fragmentShader: `varying vec2 vU; varying float vF; uniform float uTime, uOn; uniform vec3 uC;
              void main(){ float a = pow(vF, 2.2) * pow(1.0 - vU.y, 1.6) * uOn * (0.85 + 0.15 * sin(vU.y * 60.0 - uTime * 5.0)); gl_FragColor = vec4(uC * a * 1.5, a); }`,
          })));
          beam.position.set(p.x, p.y + 7.4, p.z);
          beam.frustumCulled = false;
          beam.visible = false;
          this.beaconBeams.push(beam);
          this.group.add(beam);
          break;
        }
        case "shrine":
        case "font":
        case "cache":
          this.poiMeshes.set(p.id, make({ shrine: "altar", font: "well", cache: "chest" }[p.kind], p.x, p.y, p.z, p.yaw));
          break;
        // The robot's own view draws these.
        case "rift":
        case "door":
        case "hearth":
          break;
        case "chest":
        case "nest":
          this.poiMeshes.set(p.id, make("chest", p.x, p.y, p.z, p.yaw));
          if (p.kind === "nest") this.poiMeshes.get(p.id)?.scale.setScalar(1.45);
          break;
        case "quest": {
          if (!p.quest) break;
          const q = QUEST_MODEL[p.quest];
          const m = make(q.model, p.x, p.y - 0.05, p.z, p.yaw);
          m.scale.setScalar(q.s);
          this.poiMeshes.set(p.id, m);
          break;
        }
        case "stash": {
          const m = make("crystal", p.x, p.y - 0.1, p.z, p.yaw);
          m.scale.setScalar(0.42);
          this.poiMeshes.set(p.id, m);
          break;
        }
        case "haven":
          break;
        case "cave":
          this.buildMouth(p);
          break;
        case "altar":
        case "mailbox":
        case "well":
          this.poiMeshes.set(p.id, make(p.kind, p.x, p.y, p.z, p.yaw));
          break;
        case "gate":
        case "tram":
          break;
        default: {
          const never: never = p.kind;
          throw new Error(String(never));
        }
      }
    }
    for (const p of this.world.pads) this.pads.push(make("jumppad", p.x, p.y, p.z, 0));
    for (const [id, m] of this.poiMeshes) {
      const p = this.world.pois[id];
      const model = p.kind === "quest" && p.quest ? QUEST_MODEL[p.quest].model : p.kind === "nest" || p.kind === "cache" ? "chest" : p.kind === "stash" ? "crystal" : p.kind;
      const solid = SOLID[p.kind] ?? SOLID[model];
      if (!solid) continue;
      // Only the difference is applied: whatever else turns the thing meanwhile stays in force.
      const undo = new THREE.Quaternion();
      this.wobble.add({
        model, x: p.x, y: p.y, z: p.z, r: solid.r, h: solid.h,
        pose: (lean) => {
          m.quaternion.premultiply(undo).premultiply(lean);
          undo.copy(lean).invert();
        },
      });
    }
  }

  private lockMesh: THREE.Mesh | null = null;
  /** The veil around a hall that was shut. */
  setLock(l: { x: number; z: number; r: number } | null) {
    if (!l) {
      if (this.lockMesh) this.lockMesh.visible = false;
      return;
    }
    if (!this.lockMesh) {
      this.lockMesh = new THREE.Mesh(this.track(new THREE.CylinderGeometry(1, 1, 1, 72, 1, true).translate(0, 0.5, 0)), this.track(new THREE.ShaderMaterial({
        transparent: true, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: shared.uTime, uMist: surfaces.uMist },
        vertexShader: "varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader: `varying vec2 vU; uniform float uTime; uniform sampler2D uMist;
          void main(){
            // Thorns of light: threads that grow from the ground and never stand still.
            vec2 q = vec2(vU.x * 9.0, vU.y * 1.1 - uTime * 0.05);
            float n = texture2D(uMist, q * 0.5).x, m = texture2D(uMist, q * vec2(1.0, 0.7) + uTime * 0.02 + n * 0.15).y;
            float thread = 1.0 - smoothstep(0.015, 0.07, abs(n - m));
            float foot = 1.0 - smoothstep(0.0, 0.05, abs(vU.y - 0.17));
            float k = (0.10 + thread * 0.95 + foot * 0.35) * pow(1.0 - vU.y, 1.8);
            gl_FragColor = vec4(mix(vec3(0.95, 0.12, 0.26), vec3(1.0, 0.62, 0.55), thread) * k, 1.0); }`,
      })));
      this.group.add(this.lockMesh);
    }
    this.lockMesh.visible = true;
    this.lockMesh.position.set(l.x, this.world.height(l.x, l.z) - 2, l.z);
    this.lockMesh.scale.set(l.r, 13, l.r);
  }

  /** The dark under the arch of a dungeon: it swallows light and turns slowly. */
  private buildMouth(p: Poi) {
    const m = this.track(new THREE.ShaderMaterial({
      transparent: true, side: THREE.DoubleSide,
      uniforms: { uTime: shared.uTime, uMist: surfaces.uMist, uC: { value: new THREE.Color(this.world.roof ? 0xffd9a0 : 0x8f7bff) } },
      vertexShader: "varying vec2 vU; void main(){ vU = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: `varying vec2 vU; uniform float uTime; uniform vec3 uC; uniform sampler2D uMist;
        void main(){ vec2 q = vec2(vU.x, vU.y * 1.15 + 0.1); float r = length(q), a = atan(q.y, q.x);
          float turn = a * 0.955 + log(max(r, 0.05)) * 1.4;
          float sw = smoothstep(0.35, 0.75, texture2D(uMist, vec2(turn - uTime * 0.03, log(max(r, 0.05)) * 0.5 + uTime * 0.09)).x);
          float rim = smoothstep(0.55, 0.98, r);
          vec3 c = mix(vec3(0.004, 0.004, 0.014), uC * 0.8, smoothstep(0.3, 1.0, r) * sw * 0.75 + rim * 0.2);
          gl_FragColor = vec4(c, smoothstep(1.06, 0.9, r)); }`,
    }));
    const mesh = new THREE.Mesh(this.track(new THREE.PlaneGeometry(4.2, 5)), m);
    mesh.position.set(p.x, p.y + 2.2, p.z);
    mesh.rotation.y = p.yaw;
    this.group.add(mesh);
    this.mouths.set(p.id, mesh);
  }

  private buildGate() {
    const g = this.track(new THREE.CircleGeometry(4.2, 48).rotateX(-Math.PI / 2));
    const m = this.track(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: shared.uTime, uOn: { value: 0 }, uMist: surfaces.uMist },
      vertexShader: "varying vec2 vU; void main(){ vU = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: `varying vec2 vU; uniform float uTime, uOn; uniform sampler2D uMist;
        float line(float d, float w){ return 1.0 - smoothstep(w, w + 0.012, abs(d)); }
        void main(){ float r = length(vU), a = atan(vU.y, vU.x);
          float rings = line(r - 0.95, 0.012) + line(r - 0.8, 0.004) + line(r - 0.77, 0.004) + line(r - 0.42, 0.007);
          // The scale of an old instrument: marks between the hoops, every fifth one longer.
          float k = (a + uTime * 0.12) * 60.0 / 6.2832, id = floor(k), tick = 1.0 - smoothstep(0.1, 0.22, abs(fract(k) - 0.5));
          float mark = tick * step(r, 0.93) * step(mod(id, 5.0) < 0.5 ? 0.82 : 0.88, r);
          // An eight-pointed star of two squares turns the other way.
          float b = a - uTime * 0.2, q = 0.7854, s1 = r * cos(mod(b, q * 2.0) - q) - 0.545, s2 = r * cos(mod(b + q, q * 2.0) - q) - 0.545;
          float rays = (line(s1, 0.004) + line(s2, 0.004)) * step(0.43, r);
          float n = texture2D(uMist, vec2(a * 0.955 + r * 1.2 - uTime * 0.12, r * 1.4 - uTime * 0.25)).x;
          float sw = (1.0 - smoothstep(0.1, 0.42, r)) * (0.35 + smoothstep(0.45, 0.65, n) * 0.9) + (1.0 - smoothstep(0.42, 0.95, r)) * smoothstep(0.5, 0.8, n) * 0.25;
          rings += mark;
          vec3 c = mix(vec3(1.0, 0.35, 0.75), vec3(1.0, 0.75, 0.35), r);
          float v = (rings + rays + sw) * uOn;
          gl_FragColor = vec4(c * v * 1.6, v); }`,
    }));
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(this.world.arena.x, this.world.arena.y + 0.3, this.world.arena.z);
    mesh.visible = false;
    this.group.add(mesh);
    return mesh;
  }

  setBeacon(i: number, progress: number, active: boolean) {
    const poi = this.world.pois.filter((p) => p.kind === "beacon")[i];
    if (!poi) return;
    const beam = this.beaconBeams[i];
    const mat = beam.material as THREE.ShaderMaterial;
    const target = progress >= 1 ? 1 : active ? 0.12 + progress * 0.35 : 0;
    const now = mat.uniforms.uOn.value + (target - mat.uniforms.uOn.value) * 0.04;
    mat.uniforms.uOn.value = now;
    beam.visible = now > 0.01;
    beam.scale.set(0.5 + now, 1, 0.5 + now);
    shared.uLit.value[i].set(poi.x, poi.y + 6, poi.z, now);
  }

  setPoiUsed(id: number) {
    // The way down has fallen in.
    const mouth = this.mouths.get(id);
    if (mouth) mouth.visible = false;
    const m = this.poiMeshes.get(id);
    const kind = this.world.pois[id]?.kind;
    if (!m || kind === "beacon") return;
    (m.material as THREE.MeshStandardMaterial).color.setScalar(0.35);
    if (kind === "chest" || kind === "nest" || kind === "cache") m.rotation.x = -0.12;
  }

  /** Where the robot of the abyss is and how brightly it burns. */
  setBot(p: V3 | null, light: number) {
    this.void?.lamp.set(p?.x ?? 0, (p?.y ?? -999) + 2, p?.z ?? 0, p ? light : 0);
  }

  showPoi(id: number, on: boolean) {
    const m = this.poiMeshes.get(id);
    if (m) m.visible = on;
  }

  setGate(open: boolean) {
    this.gateOpen = open ? 1 : 0;
  }

  /** A shot or a blade met something at `p`, whose surface looks along `n`. Answers what it was. */
  knock(p: V3, n: V3, power: number) {
    return this.wobble.hit(p, { x: -n.x, z: -n.z }, power);
  }
  blast(p: V3, r: number) {
    this.wobble.blast(p, r);
  }

  update(cam: THREE.Vector3, feet: THREE.Vector3, dt: number) {
    this.wobble.update(dt);
    this.sky.update(cam, dt);
    shared.uViewer.value.copy(feet);
    this.reveal(cam.x, cam.z, SOW);
    this.air.update(cam, dt);
    this.void?.update(cam);
    if (this.lights.length) this.relight(cam, dt);
    // Snap the shadow camera to texels so shadow edges do not crawl.
    const snap = 92 / Math.max(this.q.shadow, 1);
    const sx = Math.round(feet.x / snap) * snap;
    const sz = Math.round(feet.z / snap) * snap;
    this.sun.target.position.set(sx, feet.y, sz);
    this.sun.position.copy(shared.uSunDir.value).multiplyScalar(95).add(this.sun.target.position);
    const gm = this.gate.material as THREE.ShaderMaterial;
    gm.uniforms.uOn.value += (this.gateOpen - gm.uniforms.uOn.value) * (1 - Math.exp(-2 * dt));
    this.gate.visible = gm.uniforms.uOn.value > 0.01;
    for (const p of this.pads) p.rotation.y += dt * 0.8;
  }

  /** Materials are handed to `later`: while they live, the next place can use the shaders they share. */
  dispose(scene: THREE.Scene, later: (free: () => void) => void = (free) => free()) {
    scene.remove(this.group);
    scene.background = null;
    for (const g of this.grass.values()) if (g.mesh) lift(g.mesh);
    this.glow?.dispose();
    scene.environment = null;
    this.sky.dispose();
    this.air.dispose();
    this.void?.dispose();
    this.sun.dispose();
    for (const d of this.disposables) if (!(d instanceof THREE.Material)) d.dispose();
    later(() => {
      for (const d of this.disposables) if (d instanceof THREE.Material) d.dispose();
    });
  }
}
