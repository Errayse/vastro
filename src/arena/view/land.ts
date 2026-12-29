import * as THREE from "three";
import { clamp01, damp, makeRng, range, TAU } from "../../game/core/util";
import { BIOMES, type Biome } from "../../game/data/biomes";
import { staticMesh } from "../../game/render/assets";
import type { Quality } from "../../game/render/env";
import { shared, stuffOf, stylize, SURF_PARS } from "../../game/render/materials";
import { Sky } from "../../game/render/sky";
import { skyLight, SURF, surfaces } from "../../game/render/surface";
import { CORE_INFO, LAMP_R, TEAMS, type Core, type Team } from "../data";
import { makeRig, play, type Rig } from "../../game/render/actors";
import { CELL, COLS, HALF_X, HALF_Z, ROWS, STALL, type ArenaMap } from "../map";
import { RIVER, riverAt, TRAM_STOPS, WATER_Y, wayAt } from "../terrain";
import type { LampSnap, WorkSnap } from "../protocol";

/** The mode's own weather: the gardens at deep dusk, with clearer air for long sights. */
const LOOK: Biome = { ...BIOMES[0], fogDensity: 0.0052, moonIntensity: 2.4 };
const NEUTRAL = 0xdfe8f2;
const teamColor = (t: Team | null) => (t === null ? NEUTRAL : TEAMS[t].color);

const NOISE = `float tn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  vec4 h = fract(sin(vec4(dot(i, vec2(127.1,311.7)), dot(i+vec2(1,0), vec2(127.1,311.7)), dot(i+vec2(0,1), vec2(127.1,311.7)), dot(i+vec2(1,1), vec2(127.1,311.7)))) * 43758.5453);
  return mix(mix(h.x,h.y,f.x), mix(h.z,h.w,f.x), f.y); }`;

type Part = [model: string, y: number, scale: number, dx?: number, dz?: number, turn?: number];
const PARTS: Record<WorkSnap["kind"], readonly Part[]> = {
  beacon: [["beacon", 0, 1.44]],
  tower: [["pillar", 0, 1.12], ["crystal", 5.4, 0.68]],
  barracks: [["boiler", 0, 1.12], ["lamp", 0, 0.8, 2.1, 1.7], ["lamp", 0, 0.8, -2.1, 1.7], ["gear", 0.2, 0.55, 0, -1.7]],
  forge: [["forge", 0, 2.05]],
};
const TALL: Record<WorkSnap["kind"], number> = { beacon: 13, tower: 7.4, barracks: 5, forge: 2.9 };
const BAND: Record<WorkSnap["kind"], number> = { beacon: 2.5, tower: 1.3, barracks: 2.75, forge: 1.75 };

/** Meshes of one shape that are written anew every frame. */
class Batch {
  readonly mesh: THREE.InstancedMesh;
  private n = 0;
  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, private readonly cap: number, tinted = false) {
    this.mesh = new THREE.InstancedMesh(geometry, material, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    if (tinted) this.mesh.setColorAt(0, new THREE.Color());
  }
  begin() {
    this.n = 0;
  }
  add(m: THREE.Matrix4, c?: THREE.Color) {
    if (this.n >= this.cap) return;
    this.mesh.setMatrixAt(this.n, m);
    if (c) this.mesh.setColorAt(this.n, c);
    this.n++;
  }
  end() {
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

/** Everything that stands on the battlefield: the island, its sky, the lamps and what the teams have built. */
export class ArenaLand {
  readonly group = new THREE.Group();
  private readonly sky = new Sky(LOOK);
  private readonly glow: THREE.WebGLRenderTarget | null;
  private readonly sun: THREE.DirectionalLight;
  private readonly trash: { dispose(): void }[] = [];
  private readonly parts = new Map<string, Batch>();
  private readonly bands: Batch;
  private readonly orbs: Batch;
  private readonly rings: Batch;
  private readonly owners: { value: THREE.Vector4[] };
  private readonly circles: THREE.ShaderMaterial[] = [];
  private readonly beams: THREE.ShaderMaterial[] = [];
  private readonly shown = new Map<number, number>();
  private readonly ghost = new THREE.Group();
  private readonly ghostMat: THREE.MeshBasicMaterial;
  private readonly tile: THREE.Mesh;
  private ghostKind = "";
  private readonly people: Rig[] = [];
  /** Where the tram is drawn and how far it has come. */
  private readonly tram = { at: -1, k: 0 };
  private time = 0;
  private readonly M = new THREE.Matrix4();
  private readonly Q = new THREE.Quaternion();
  private readonly P = new THREE.Vector3();
  private readonly S = new THREE.Vector3();
  private readonly C = new THREE.Color();
  private readonly Y = new THREE.Vector3(0, 1, 0);

  constructor(private readonly map: ArenaMap, private readonly scene: THREE.Scene, private readonly q: Quality) {
    this.group.add(this.sky.group);
    this.sky.ignite = 0.35;
    scene.fog = new THREE.FogExp2(LOOK.fog, LOOK.fogDensity);
    shared.uRim.value.set(LOOK.hemiSky);
    for (const v of shared.uLit.value) v.set(0, -999, 0, 0);
    for (const c of shared.uLampC.value) c.set(0, 0, 0);
    // The same light and dust that the islands of a voyage have.
    shared.uMoss.value.set(LOOK.grassA).lerp(new THREE.Color(LOOK.grassB), 0.35);
    shared.uDust.value.set(LOOK.dirt);
    shared.uKey.value.set(LOOK.moon);
    shared.uFill.value.set(LOOK.hemiSky).lerp(new THREE.Color(LOOK.fog), 0.5);
    this.glow = skyLight({ top: LOOK.skyTop, mid: LOOK.skyMid, low: LOOK.skyLow, ground: LOOK.hemiGround, star: LOOK.moon, sun: shared.uSunDir.value });
    scene.environment = this.glow?.texture ?? null;
    scene.environmentIntensity = 0.9;
    this.group.add(new THREE.HemisphereLight(LOOK.hemiSky, LOOK.hemiGround, this.glow ? 0.95 : 1.7));
    this.sun = new THREE.DirectionalLight(LOOK.moon, LOOK.moonIntensity);
    if (q.shadow) {
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(q.shadow, q.shadow);
      const c = this.sun.shadow.camera;
      c.left = c.bottom = -44;
      c.right = c.top = 44;
      c.near = 1;
      c.far = 230;
      this.sun.shadow.bias = -0.0006;
      this.sun.shadow.normalBias = 0.05;
      this.sun.shadow.intensity = 0.8;
    }
    this.group.add(this.sun, this.sun.target);
    this.owners = { value: map.lamps.map((l) => new THREE.Vector4(l.x, l.z, l.home ?? -1, 0)) };

    this.ground();
    this.water();
    if (q.grass > 0) this.grass();
    this.rocks();
    const glowing = () => this.track(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    this.bands = this.batch(new THREE.TorusGeometry(1, 0.075, 8, 32).rotateX(Math.PI / 2), glowing(), 260, true);
    this.orbs = this.batch(new THREE.IcosahedronGeometry(1, 2), glowing(), 260, true);
    this.rings = this.batch(new THREE.RingGeometry(0.8, 1, 28).rotateX(-Math.PI / 2), this.track(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4 })), 200, true);
    this.lamps();
    this.ghostMat = this.track(new THREE.MeshBasicMaterial({ color: 0x7dffc8, transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.tile = new THREE.Mesh(this.track(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), this.ghostMat);
    this.ghost.visible = false;
    this.group.add(this.ghost, this.tile);
    this.tile.visible = false;
    scene.add(this.group);
  }

  private track<T extends { dispose(): void }>(d: T): T {
    this.trash.push(d);
    return d;
  }
  private batch(g: THREE.BufferGeometry, m: THREE.Material, cap: number, tinted = false) {
    const b = new Batch(this.track(g), m, cap, tinted);
    this.track(b.mesh);
    this.group.add(b.mesh);
    return b;
  }

  /** The river, a ribbon of moving water between its banks. */
  private water() {
    const pos: number[] = [];
    const idx: number[] = [];
    const line = RIVER.map(([x, z]) => new THREE.Vector3(x, WATER_Y, Math.max(-HALF_Z + 7, Math.min(HALF_Z - 7, z))));
    line.forEach((p, i) => {
      for (const side of [-15, 15]) pos.push(p.x + side, p.y, p.z);
      if (i) idx.push(i * 2 - 2, i * 2, i * 2 - 1, i * 2 - 1, i * 2, i * 2 + 1);
    });
    const g = this.track(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    const m = this.track(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uTime: shared.uTime, deep: { value: new THREE.Color(0x0f4a66) }, glow: { value: new THREE.Color(0x6fe9e0) } },
      vertexShader: "#include <fog_pars_vertex>\nvarying vec3 vW; void main(){ vW = position; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;\n#include <fog_vertex>\n}",
      fragmentShader: `#include <fog_pars_fragment>
        varying vec3 vW; uniform float uTime; uniform vec3 deep, glow; ${NOISE}
        void main(){ vec2 p = vW.xz; float flow = uTime * 1.5;
          float a = tn(vec2(p.x * 0.9, p.y * 0.35 - flow)), b = tn(vec2(p.x * 1.7 + 9.0, p.y * 0.7 - flow * 1.6));
          float foam = smoothstep(0.62, 0.8, a * 0.6 + b * 0.5);
          gl_FragColor = vec4(mix(deep, glow, foam * 0.75 + b * 0.16), 0.74 + foam * 0.2);
          #include <fog_fragment>
        }`,
    }));
    this.group.add(new THREE.Mesh(g, m));
  }

  private ground() {
    const w = COLS + 1;
    const h = ROWS + 1;
    const pos = new Float32Array(w * h * 3);
    const road = new Float32Array(w * h);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const k = j * w + i;
        const x = i * CELL - HALF_X;
        const z = j * CELL - HALF_Z;
        pos.set([x, this.map.heights[k], z], k * 3);
        road[k] = wayAt(x, z);
      }
    }
    const idx: number[] = [];
    const H = this.map.heights;
    for (let j = 0; j < h - 1; j++) {
      for (let i = 0; i < w - 1; i++) {
        const a = j * w + i;
        if (Math.max(H[a], H[a + 1], H[a + w], H[a + w + 1]) < -50) continue;
        // The same diagonal the walking height uses.
        idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
      }
    }
    const g = this.track(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aRoad", new THREE.BufferAttribute(road, 1));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = this.track(new THREE.MeshStandardMaterial({ roughness: 0.95 }));
    const c = (n: number) => ({ value: new THREE.Color(n) });
    const n = this.map.lamps.length;
    // The same drawn turf, flagstones and rock as on the islands of a voyage; without them plain noise does.
    const detail = this.q.detail && !!surfaces.uSurf.value;
    m.customProgramCacheKey = () => `arena${detail}${n}`;
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, {
        gA: c(LOOK.grassA), gB: c(LOOK.grassB), dirt: c(LOOK.dirt), rockA: c(LOOK.rock), rockB: c(LOOK.rockHi), tA: c(TEAMS[0].color), tB: c(TEAMS[1].color), uOwn: this.owners, uTime: shared.uTime, uSurf: surfaces.uSurf,
      });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aRoad; varying float vRoad; varying vec3 vW; varying vec3 vWN;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRoad = aRoad; vW = position; vWN = normal;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>
          ${detail ? SURF_PARS : ""}
          varying float vRoad; varying vec3 vW; varying vec3 vWN; uniform vec3 gA, gB, dirt, rockA, rockB, tA, tB; uniform vec4 uOwn[${n}]; uniform float uTime; ${NOISE}`)
        .replace("#include <color_fragment>", `
          vec3 wn = normalize(vWN);
          float big = tn(vW.xz * 0.045) * 0.6 + tn(vW.xz * 0.13) * 0.4;
          float fine = tn(vW.xz * 1.7) * 0.5 + tn(vW.xz * 4.3) * 0.5;
          ${detail ? `
          vec4 turf = texture(uSurf, vec3(vW.xz * 0.21, ${SURF.turf}.0)), turf2 = texture(uSurf, vec3(mat2(0.8, 0.6, -0.6, 0.8) * vW.xz * 0.083, ${SURF.turf}.0)), stone = texture(uSurf, vec3(vW.xz * 0.17, ${SURF.path}.0));
          vec3 side = pow(abs(wn), vec3(4.0)); side /= side.x + side.y + side.z;
          float bend = (tn(vW.xz * 0.07) - 0.5) * 0.2;
          vec4 rx = texture(uSurf, vec3(vW.zy * 0.085 + bend, ${SURF.rock}.0)), rz = texture(uSurf, vec3(vW.xy * 0.085 + bend, ${SURF.rock}.0)), ry = texture(uSurf, vec3(vW.xz * 0.085, ${SURF.rock}.0));
          vec4 crag = rx * side.x + rz * side.z + ry * side.y;` : "vec4 turf = vec4(0.5, 0.5, 0.75, fine), turf2 = turf, stone = vec4(0.5, 0.5, 0.75, 0.35 + fine * 0.5), crag = turf;"}
          vec3 grass = mix(gA, gB, clamp(big * 0.8 + (turf.w * 0.6 + turf2.w * 0.4) * 0.28 - 0.1, 0.0, 1.0)) * (0.66 + 0.4 * turf.z + 0.2 * turf2.w);
          float layers = tn(vec2(vW.y * 1.3 + tn(vW.xz * 0.2) * 2.0, (vW.x + vW.z) * 0.12));
          vec3 rock = mix(rockA, rockB, smoothstep(0.25, 0.85, layers) * 0.8 + crag.w * 0.2) * (0.55 + 0.62 * crag.z);
          float flatness = smoothstep(0.62, 0.8, wn.y + (fine - 0.5) * 0.12);
          float path = smoothstep(-0.4, -2.6, vRoad + (fine - 0.5) * 2.4);
          vec3 slab = dirt * (0.62 + 0.4 * stone.w) * (0.74 + 0.36 * stone.z) * (0.85 + 0.32 * fine);
          float stones = path * smoothstep(-0.12, 0.12, stone.w - turf.w * 0.7 - 0.95 + path * 1.35);
          diffuseColor.rgb = mix(rock, mix(grass, slab, max(stones, path * 0.35)), flatness);
          float snow = smoothstep(19.0, 25.0, vW.y + (big - 0.5) * 7.0) * smoothstep(0.35, 0.72, wn.y);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.86, 0.96) * (0.85 + 0.15 * fine), snow * (1.0 - path * 0.55));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.52, 0.36) * (0.75 + 0.4 * fine), smoothstep(1.7, 0.6, vW.y) * 0.85);
          diffuseColor.rgb *= 0.85 + 0.3 * tn(vW.xz * 0.5);
          // Whose land this is: the nearest lamp, and how far the next one's land is.
          float d1 = 1e9, d2 = 1e9, o1 = -1.0, o2 = -1.0; vec2 p1 = vec2(0.0), p2 = vec2(0.0);
          for (int i = 0; i < ${n}; i++) {
            float d = distance(vW.xz, uOwn[i].xy);
            if (d < d1) { d2 = d1; o2 = o1; p2 = p1; d1 = d; o1 = uOwn[i].z; p1 = uOwn[i].xy; }
            else if (d < d2) { d2 = d; o2 = uOwn[i].z; p2 = uOwn[i].xy; }
          }
          float rim = (d2 * d2 - d1 * d1) / max(2.0 * distance(p1, p2), 0.01);
          vec3 tc = o1 < 0.0 ? vec3(0.55, 0.62, 0.7) : (o1 < 0.5 ? tA : tB);
          diffuseColor.rgb = mix(diffuseColor.rgb, tc * (0.35 + 0.65 * fine), o1 < 0.0 ? 0.0 : 0.12 * flatness);`)
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(mix(0.72, 0.98, 1.0 - crag.z), mix(0.95, mix(0.96, 0.62, stone.w), stones), flatness);")
        .replace("#include <normal_fragment_maps>", detail ? `
          {
            float soft = 1.0 - 0.7 * snow;
            vec2 t = mix((turf.xy + turf2.xy - 1.0) * 0.9, (stone.xy - 0.5) * 1.5, stones) * soft;
            vec3 up = vec3(wn.x + t.x, wn.y, wn.z + t.y);
            vec2 a = (rx.xy - 0.5) * 2.0, b = (rz.xy - 0.5) * 2.0, c = (ry.xy - 0.5) * 2.0;
            vec3 cliff = wn + (vec3(0.0, a.y, a.x) * side.x + vec3(b.x, b.y, 0.0) * side.z + vec3(c.x, 0.0, c.y) * side.y) * soft;
            normal = normalize((viewMatrix * vec4(normalize(mix(cliff, up, flatness)), 0.0)).xyz);
          }` : "")
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
          float line = smoothstep(0.32, 0.1, abs(rim - 0.35)) * (0.55 + 0.45 * sin((vW.x + vW.z) * 2.4 - uTime * 2.0));
          totalEmissiveRadiance += tc * line * (o1 < 0.0 ? 0.12 : o1 == o2 ? 0.1 : 1.1) * flatness;`);
    };
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private grass() {
    const p: number[] = [];
    const rng = makeRng(7);
    for (let i = 0; i < 5; i++) {
      const a = rng() * TAU;
      const r = rng() * 0.26;
      const h = 0.3 + rng() * 0.36;
      const [cx, cz] = [Math.cos(a) * r, Math.sin(a) * r];
      const [sx, sz] = [Math.sin(a * 2.7) * 0.055, Math.cos(a * 2.7) * 0.055];
      p.push(cx - sx, 0, cz - sz, cx + sx, 0, cz + sz, cx + Math.cos(a) * 0.25, h, cz + Math.sin(a) * 0.25);
    }
    const blade = this.track(new THREE.BufferGeometry());
    blade.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    blade.setAttribute("normal", new THREE.Float32BufferAttribute(p.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    const m = this.track(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }));
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uTime: shared.uTime, uViewer: shared.uViewer, uDist: { value: this.q.grassDist }, gA: { value: new THREE.Color(LOOK.grassA) }, gB: { value: new THREE.Color(LOOK.grassB) }, tip: { value: new THREE.Color(LOOK.tip) } });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", "#include <common>\nuniform float uTime, uDist; uniform vec3 uViewer; varying float vH; varying vec3 vGW;")
        .replace("#include <begin_vertex>", `vec3 org = instanceMatrix[3].xyz;
          float sc = 1.0 - smoothstep(uDist * 0.55, uDist, distance(org.xz, uViewer.xz));
          vec3 transformed = position * vec3(1.0, sc, 1.0);
          transformed.x += (sin(uTime * 2.1 + org.x * 0.6 + org.z * 0.3) * 0.14) * position.y * sc;
          vH = position.y; vGW = org;`);
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\nuniform vec3 gA, gB, tip; varying float vH; varying vec3 vGW; ${NOISE}`)
        .replace("#include <color_fragment>", `float big = tn(vGW.xz * 0.045) * 0.6 + tn(vGW.xz * 0.13) * 0.4;
          vec3 gc = mix(gA, gB, clamp(big * 0.9 + 0.05, 0.0, 1.0)); diffuseColor.rgb = mix(gc * 0.8, mix(gc, tip, 0.45), smoothstep(0.05, 0.6, vH));`)
        // Blades are lit from above on both sides.
        .replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\nnormal = normalize(vNormal);");
    };
    const size = 23;
    const r = makeRng(this.map.seed ^ 99);
    const per = Math.round(900 * this.q.grass);
    for (let cx = -HALF_X; cx < HALF_X; cx += size) {
      for (let cz = -HALF_Z; cz < HALF_Z; cz += size) {
        const list: THREE.Matrix4[] = [];
        for (let i = 0; i < per; i++) {
          const x = cx + r() * size;
          const z = cz + r() * size;
          const y = this.map.height(x, z);
          if (y < -3 || wayAt(x, z) < -1.5 || riverAt(x, z) < 7.5 || y > 21 || this.map.normal(x, z).y < 0.8) continue;
          const s = range(r, 0.8, 1.6);
          list.push(new THREE.Matrix4().compose(this.P.set(x, y - 0.04, z), this.Q.setFromAxisAngle(this.Y, r() * TAU), this.S.set(1.15, s, 1.15)));
        }
        if (!list.length) continue;
        const mesh = this.track(new THREE.InstancedMesh(blade, m, list.length));
        list.forEach((mm, i) => mesh.setMatrixAt(i, mm));
        mesh.receiveShadow = this.q.shadow > 0;
        mesh.computeBoundingSphere();
        this.group.add(mesh);
      }
    }
  }

  private material(name: string, map: THREE.Texture | null) {
    const tree = name.startsWith("tree");
    return stylize(this.track(new THREE.MeshStandardMaterial({ map, roughness: 0.82, side: tree ? THREE.DoubleSide : THREE.FrontSide })), { glow: name === "forge" || name === "crystal" || name === "lamp" || name === "beacon" ? 1.6 : 0.8, rim: 0.3, stuff: stuffOf(name), plain: !this.q.detail, sway: tree ? 0.012 : 0 });
  }

  private rocks() {
    const groups = new Map<string, typeof this.map.rocks>();
    for (const r of this.map.rocks) {
      const key = `${r.model}/${Math.floor(r.x / 62)}`;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    const looks = new Map<string, [THREE.BufferGeometry, THREE.Material]>();
    for (const [key, list] of groups) {
      const name = key.split("/")[0];
      const known = looks.get(name);
      const src = known ? null : staticMesh(name);
      const look = known ?? [this.track((src as NonNullable<typeof src>).geometry), this.material(name, src?.map ?? null)];
      looks.set(name, look as [THREE.BufferGeometry, THREE.Material]);
      const mesh = this.track(new THREE.InstancedMesh(look[0] as THREE.BufferGeometry, look[1] as THREE.Material, list.length));
      list.forEach((r, i) => mesh.setMatrixAt(i, this.M.compose(this.P.set(r.x, this.map.height(r.x, r.z) - 0.15, r.z), this.Q.setFromAxisAngle(this.Y, r.yaw), this.S.setScalar(r.s))));
      mesh.castShadow = mesh.receiveShadow = this.q.shadow > 0;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }
  }

  private lamps() {
    const beam = this.track(new THREE.CylinderGeometry(0.35, 0.7, 60, 14, 1, true).translate(0, 30, 0));
    for (const l of this.map.lamps) {
      const y = this.map.height(l.x, l.z);
      const g = this.track(new THREE.RingGeometry(0.05, LAMP_R, 56, 8).rotateX(-Math.PI / 2).translate(l.x, 0, l.z));
      const a = g.getAttribute("position");
      for (let i = 0; i < a.count; i++) a.setY(i, this.map.height(a.getX(i), a.getZ(i)) + 0.1);
      const uniforms = { uC: { value: new THREE.Color(NEUTRAL) }, uP: { value: new THREE.Vector3(l.x, LAMP_R, l.z) }, uK: { value: 0 }, uOn: { value: 1 }, uTime: shared.uTime };
      const m = this.track(new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, uniforms,
        vertexShader: "varying vec3 vW; void main(){ vW = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader: `varying vec3 vW; uniform vec3 uC, uP; uniform float uK, uOn, uTime;
          void main(){ vec2 d = (vW.xz - uP.xz) / uP.y; float r = length(d); float a = atan(d.x, d.y) / 6.2832 + 0.5;
            float edge = smoothstep(0.93, 0.965, r) * smoothstep(1.0, 0.985, r);
            float arc = step(a, uK) * smoothstep(0.84, 0.87, r) * smoothstep(0.93, 0.915, r);
            float v = (edge * 0.75 + arc * 1.6 + 0.045 * step(r, 0.95)) * uOn; gl_FragColor = vec4(uC * v * 1.4, v); }`,
      }));
      if (l.home === null) this.group.add(new THREE.Mesh(g, m));
      this.circles.push(m);
      const bm = this.track(new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uC: { value: new THREE.Color(NEUTRAL) }, uOn: { value: 0 } },
        vertexShader: `varying vec2 vU; varying float vF; void main(){ vU = uv; vec4 mv = modelViewMatrix * vec4(position,1.0); vF = abs(dot(normalize(normalMatrix * normal), normalize(mv.xyz))); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: "varying vec2 vU; varying float vF; uniform vec3 uC; uniform float uOn; void main(){ float a = pow(vF, 2.0) * pow(1.0 - vU.y, 1.4) * uOn; gl_FragColor = vec4(uC * a * 1.4, a); }",
      }));
      const column = new THREE.Mesh(beam, bm);
      column.position.set(l.x, y + (l.home === null ? 6 : 11), l.z);
      column.frustumCulled = false;
      this.beams.push(bm);
      this.group.add(column);
    }
  }

  private piece(model: string): Batch {
    let b = this.parts.get(model);
    if (b) return b;
    const { geometry, map } = staticMesh(model);
    b = this.batch(geometry, this.material(model, map), 128);
    b.mesh.castShadow = b.mesh.receiveShadow = this.q.shadow > 0;
    this.parts.set(model, b);
    return b;
  }
  private readonly blows = new Map<number, { x: number; z: number; k: number; t: number }>();
  private readonly lean = new THREE.Matrix4();
  private leaning = false;
  private put(b: Batch, x: number, y: number, z: number, sx: number, sy: number, yaw: number, c?: THREE.Color) {
    this.M.compose(this.P.set(x, y, z), this.Q.setFromAxisAngle(this.Y, yaw), this.S.set(sx, sy, sx));
    b.add(this.leaning ? this.M.premultiply(this.lean) : this.M, c);
  }
  private orb(x: number, y: number, z: number, r: number, color: number, k = 1.5) {
    this.put(this.orbs, x, y, z, r, r, 0, this.C.set(color).multiplyScalar(k));
  }

  /** A building was hit along `d`: it shudders to the top. */
  struck(id: number, d: { x: number; z: number }, power: number) {
    const l = Math.hypot(d.x, d.z) || 1;
    this.blows.set(id, { x: d.x / l, z: d.z / l, k: Math.min(1.3, power), t: 0 });
  }
  /** Sets the lean of the building whose foot is at `x, y, z`; everything put after that leans with it. */
  private shudder(id: number, x: number, y: number, z: number, dt: number) {
    const b = this.blows.get(id);
    this.leaning = false;
    if (!b) return;
    b.t += dt;
    const left = b.k * Math.exp(-6 * b.t);
    if (left < 0.02) {
      this.blows.delete(id);
      return;
    }
    this.leaning = true;
    this.lean.makeRotationAxis(this.P.set(b.z, 0, -b.x), Math.sin(b.t * 44 + 0.3) * left * 0.035);
    this.lean.setPosition(this.P.set(-x, -y, -z).applyMatrix4(this.lean).add(this.S.set(x, y, z)));
  }

  /** Where the light of a building is: shots leave from here. */
  top(w: WorkSnap) {
    const m = this.map.middle(w.kind, w.at);
    return { x: m.x, y: this.map.height(m.x, m.z) + TALL[w.kind] - 0.3, z: m.z };
  }

  /** Shows a transparent building on the grid, or hides it. */
  setGhost(kind: "tower" | "barracks" | "forge" | null, at: number, ok: boolean) {
    this.ghost.visible = this.tile.visible = kind !== null;
    if (!kind) return;
    if (kind !== this.ghostKind) {
      this.ghostKind = kind;
      this.ghost.clear();
      for (const [model, y, s, dx = 0, dz = 0] of PARTS[kind]) {
        const mesh = new THREE.Mesh(this.piece(model).mesh.geometry, this.ghostMat);
        mesh.position.set(dx, y, dz);
        mesh.scale.setScalar(s);
        this.ghost.add(mesh);
      }
    }
    const m = this.map.middle(kind, at);
    const y = this.map.height(m.x, m.z);
    this.ghost.position.set(m.x, y, m.z);
    const n = (this.map.footprint(kind, at)?.length ?? 4) ** 0.5 * CELL;
    this.tile.position.set(m.x, y + 0.25, m.z);
    this.tile.scale.set(n, 1, n);
    this.ghostMat.color.set(ok ? 0x5dffb0 : 0xff4a5e);
  }

  update(cam: THREE.Vector3, feet: { x: number; y: number; z: number }, dt: number, works: readonly WorkSnap[], lamps: readonly LampSnap[], drops: readonly { core: Core; x: number; z: number }[], stands: readonly { x: number; y: number; z: number; r: number; color: number }[], runes: readonly { x: number; z: number; color: number }[] = [], stop = -1, dark: readonly [number, number] = [0, 0]) {
    this.time += dt;
    const t = this.time;
    this.sky.update(cam, dt);
    shared.uViewer.value.set(feet.x, feet.y, feet.z);
    this.sun.target.position.set(Math.round(feet.x / 4) * 4, feet.y, Math.round(feet.z / 4) * 4);
    this.sun.position.copy(this.sun.target.position).addScaledVector(shared.uSunDir.value, 95);

    for (const b of [...this.parts.values(), this.bands, this.orbs, this.rings]) b.begin();
    for (const w of works) {
      const m = this.map.middle(w.kind, w.at);
      const y = this.map.height(m.x, m.z);
      this.shudder(w.id, m.x, y, m.z, dt);
      // It grows out of the ground while it is being built.
      const was = this.shown.get(w.id) ?? w.done;
      const k = damp(was, w.done, 6, dt);
      this.shown.set(w.id, k);
      const up = 0.12 + 0.88 * k;
      const yaw = w.team === 0 ? Math.PI / 2 : -Math.PI / 2;
      const cs = Math.cos(yaw);
      const sn = Math.sin(yaw);
      const size = 1 + (w.kind === "beacon" ? 0 : (w.level - 1) * 0.07);
      for (const [model, dy, s, dx = 0, dz = 0] of PARTS[w.kind]) {
        this.put(this.piece(model), m.x + dx * cs + dz * sn, y + dy * up * size - 0.05, m.z - dx * sn + dz * cs, s * size, s * size * up, yaw);
      }
      const out = w.kind === "tower" && dark[w.team] > 0;
      const c = this.C.set(TEAMS[w.team].color).multiplyScalar(out ? 0.12 : 1.35);
      const low = w.hp < 0.35 ? 0.65 + 0.35 * Math.sin(t * 9) : 1;
      for (let i = 0; i < (w.kind === "beacon" ? 3 : w.level); i++) this.put(this.bands, m.x, y + 0.5 + i * 0.55, m.z, BAND[w.kind] * size, 1, 0, c.clone().multiplyScalar(low));
      const top = y + TALL[w.kind] * up * size;
      if (w.kind !== "beacon" && !out) this.orb(m.x, top + 0.7 + Math.sin(t * 2 + w.id) * 0.12, m.z, 0.26, TEAMS[w.team].color);
      if (w.core) for (let i = 0; i < 3; i++) this.orb(m.x + Math.cos(t * 1.6 + i * 2.09) * 1.5, top - 0.8, m.z + Math.sin(t * 1.6 + i * 2.09) * 1.5, 0.17, CORE_INFO[w.core].color, 2);
    }
    this.leaning = false;
    for (const id of this.shown.keys()) if (!works.some((w) => w.id === id)) this.shown.delete(id);

    lamps.forEach((s, i) => {
      const l = this.map.lamps[i];
      if (!l) return;
      const y = this.map.height(l.x, l.z);
      const color = teamColor(s.owner);
      if (l.home === null) {
        this.put(this.piece("lamp"), l.x, y - 0.05, l.z, 1.55, 1.55, i);
        this.orb(l.x, y + 6.9 + Math.sin(t * 1.4 + i) * 0.15, l.z, 0.62, color, s.owner === null ? 0.8 : 1.9);
      }
      this.owners.value[i].z = s.owner ?? -1;
      const u = this.circles[i].uniforms;
      u.uC.value.set(s.by !== null ? TEAMS[s.by].color : color);
      u.uK.value = Math.abs(s.k);
      const b = this.beams[i].uniforms;
      b.uC.value.set(color);
      b.uOn.value = damp(b.uOn.value, s.owner === null ? 0.1 : 0.62, 3, dt);
    });
    for (const d of drops) {
      const y = this.map.height(d.x, d.z);
      this.orb(d.x, y + 1.1 + Math.sin(t * 2.6 + d.x) * 0.15, d.z, 0.34, CORE_INFO[d.core].color, 2.2);
      this.put(this.rings, d.x, y + 0.12, d.z, 0.9 + 0.2 * Math.sin(t * 3), 1, 0, this.C.set(CORE_INFO[d.core].color));
    }
    for (const q of runes) {
      const y = this.map.height(q.x, q.z) + 1.7 + Math.sin(t * 2) * 0.2;
      this.orb(q.x, y, q.z, 0.75, q.color, 2);
      for (let i = 0; i < 5; i++) this.orb(q.x + Math.cos(t * 2 + i * 1.257) * 1.7, y + Math.sin(t * 3 + i) * 0.4, q.z + Math.sin(t * 2 + i * 1.257) * 1.7, 0.18, q.color, 2);
      this.put(this.rings, q.x, y - 1.55, q.z, 2.2 + 0.2 * Math.sin(t * 3), 1, 0, this.C.set(q.color));
    }
    this.traders(feet, dt);
    this.nightTram(stop, dt);
    for (const s of stands) this.put(this.rings, s.x, s.y + 0.1, s.z, s.r, 1, 0, this.C.set(s.color));
    for (const b of [...this.parts.values(), this.bands, this.orbs, this.rings]) b.end();
  }

  /** Traders with their tents and tables; only those who can be seen move. */
  private traders(feet: { x: number; z: number }, dt: number) {
    this.map.traders.forEach((q, i) => {
      const y = this.map.height(q.x, q.z);
      let rig = this.people[i];
      if (!rig) {
        rig = makeRig(q.team === null ? "vera" : "keeper", 1.8, 1, this.q.shadow > 0);
        rig.root.position.set(q.x, y, q.z);
        rig.root.rotation.y = q.yaw;
        this.people[i] = rig;
        this.group.add(rig.root);
        play(rig, "idle");
      }
      rig.root.visible = Math.hypot(q.x - feet.x, q.z - feet.z) < 90;
      if (rig.root.visible) rig.mixer.update(dt);
      const sn = Math.sin(q.yaw);
      const cs = Math.cos(q.yaw);
      const thing = (model: string, side: number, back: number, s: number, turn = 0) => {
        const x = q.x - sn * back + cs * side;
        const z = q.z - cs * back - sn * side;
        this.put(this.piece(model), x, this.map.height(x, z) - 0.03, z, s, s, q.yaw + turn);
      };
      thing(q.team === null ? "camp_tent" : "camp_table", 0, STALL, 1);
      thing("camp_crates", q.team === null ? 2.6 : 2, STALL - 0.6, 0.9, 0.5);
      thing("lamp", -1.9, 0.6, 0.55);
      const lx = q.x - sn * 0.6 - cs * 1.9;
      const lz = q.z - cs * 0.6 + sn * 1.9;
      this.orb(lx, this.map.height(lx, lz) + 2.5, lz, 0.2, 0xffc46a, 2);
      this.put(this.rings, q.x, y + 0.1, q.z, 1.5, 1, 0, this.C.set(0xffc46a));
    });
  }

  /** It slides in along the river out of the dark and leaves the same way. */
  private nightTram(stop: number, dt: number) {
    const m = this.tram;
    if (stop >= 0) m.at = stop;
    m.k = damp(m.k, stop >= 0 ? 1 : 0, stop >= 0 ? 1.5 : 1, dt);
    if (m.at < 0 || m.k < 0.01) {
      this.map.guests = [];
      return;
    }
    const [x, z] = TRAM_STOPS[m.at];
    const from = m.at === 0 ? 1 : -1;
    const y = this.map.height(x, z);
    const far = (1 - m.k) * 46;
    this.put(this.piece("tram"), x, y + far * 0.35 + 0.1, z + from * far, 0.85, 0.85, 0);
    for (let i = 0; i < 6; i++) this.orb(x + (i % 2 ? 2.6 : -2.6), y + 0.9 + far * 0.35, z + from * far + (Math.floor(i / 2) - 1) * 3.4, 0.16, 0xffc46a, 2.2);
    if (stop >= 0) this.put(this.rings, x, y + 0.14, z, 8.6, 1, 0, this.C.set(0xffc46a));
    this.map.guests = m.k > 0.9 ? [-3, 0, 3].map((d) => ({ x, z: z + d, r: 2.1, y0: y - 1, y1: y + 5.4 })) : [];
  }

  dispose() {
    this.map.guests = [];
    for (const p of this.people) {
      p.mixer.stopAllAction();
      p.root.traverse((o) => {
        if (o instanceof THREE.Mesh) (o.material as THREE.Material).dispose();
        if (o instanceof THREE.SkinnedMesh) o.skeleton.dispose();
      });
    }
    this.scene.remove(this.group);
    this.scene.environment = null;
    this.glow?.dispose();
    this.sky.dispose();
    this.sun.dispose();
    for (const d of this.trash) d.dispose();
  }
}
