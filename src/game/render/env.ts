import * as THREE from "three";
import { makeNoise, makeRng, range, smoothstep, TAU } from "../core/util";
import type { Quest } from "../data/story";
import { CELL, GRID, HALF, type Islet, type World } from "../world/world";
import { staticMesh } from "./assets";
import { shared, stylize } from "./materials";
import { Sky } from "./sky";

export interface Quality {
  grass: number;
  grassDist: number;
  shadow: number;
  pixelRatio: number;
  bloom: boolean;
  smaa: boolean;
}
export const QUALITY: Record<"low" | "medium" | "high", Quality> = {
  low: { grass: 0.3, grassDist: 34, shadow: 0, pixelRatio: 0.8, bloom: true, smaa: false },
  medium: { grass: 0.65, grassDist: 48, shadow: 1024, pixelRatio: 1, bloom: true, smaa: false },
  high: { grass: 1, grassDist: 64, shadow: 2048, pixelRatio: 1.5, bloom: true, smaa: true },
};

/** What marks the place of an errand before anybody takes it. */
const QUEST_MODEL: Record<Quest, { model: string; s: number }> = {
  fireflies: { model: "mushroom", s: 0.8 }, pearls: { model: "shellbig", s: 0.55 }, valves: { model: "valve", s: 1.2 },
  forge: { model: "forge", s: 1 }, anchors: { model: "anchor", s: 0.5 }, duel: { model: "statue", s: 0.8 },
};
const GLOW: Record<string, number> = { lamp: 1.5, tram: 1.5, crystal: 1.5, mushroom: 1.5, boiler: 1.2, clock: 1.2, forge: 1.7, mailbox: 1.3, anchor: 1.6, vent: 1.1, boat: 1, shellbig: 1 };

const TERRAIN_FRAG = `
  float tn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
    vec4 h = fract(sin(vec4(dot(i, vec2(127.1,311.7)), dot(i+vec2(1,0), vec2(127.1,311.7)), dot(i+vec2(0,1), vec2(127.1,311.7)), dot(i+vec2(1,1), vec2(127.1,311.7)))) * 43758.5453);
    return mix(mix(h.x,h.y,f.x), mix(h.z,h.w,f.x), f.y); }`;

/** Everything static on an island: ground, grass, props, sky, lights. */
export class Environment {
  readonly group = new THREE.Group();
  readonly sky: Sky;
  readonly sun: THREE.DirectionalLight;
  readonly beaconBeams: THREE.Mesh[] = [];
  readonly poiMeshes = new Map<number, THREE.Mesh>();
  private readonly grassChunks: { mesh: THREE.InstancedMesh; x: number; z: number }[] = [];
  private readonly pads: THREE.Mesh[] = [];
  private readonly gate: THREE.Mesh;
  private readonly disposables: { dispose(): void }[] = [];
  private readonly motes: THREE.Points;
  private gateOpen = 0;

  constructor(readonly world: World, scene: THREE.Scene, private readonly q: Quality) {
    const b = world.biome;
    this.sky = new Sky(b);
    this.group.add(this.sky.group);
    scene.fog = new THREE.FogExp2(b.fog, b.fogDensity);
    shared.uRim.value.set(b.hemiSky);
    for (const v of shared.uLit.value) v.set(0, -999, 0, 0);

    this.group.add(new THREE.HemisphereLight(b.hemiSky, b.hemiGround, 1.55));
    this.sun = new THREE.DirectionalLight(b.moon, b.moonIntensity);
    if (q.shadow) {
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(q.shadow, q.shadow);
      const c = this.sun.shadow.camera;
      c.left = c.bottom = -46;
      c.right = c.top = 46;
      c.near = 1;
      c.far = 190;
      this.sun.shadow.bias = -0.0006;
      this.sun.shadow.normalBias = 0.05;
      this.sun.shadow.intensity = 0.8;
    }
    this.group.add(this.sun, this.sun.target);

    this.buildTerrain();
    this.buildGrass();
    this.buildProps();
    this.buildIslets();
    this.buildPois();
    this.gate = this.buildGate();
    this.motes = this.buildMotes();
    scene.add(this.group);
  }

  private track<T extends { dispose(): void }>(d: T): T {
    this.disposables.push(d);
    return d;
  }

  private buildTerrain() {
    const w = this.world;
    const pos = new Float32Array(GRID * GRID * 3);
    for (let j = 0; j < GRID; j++) {
      for (let i = 0; i < GRID; i++) {
        const k = (j * GRID + i) * 3;
        pos[k] = i * CELL - HALF;
        pos[k + 1] = w.heights[j * GRID + i];
        pos[k + 2] = j * CELL - HALF;
      }
    }
    const g = this.track(new THREE.BufferGeometry());
    g.setAttribute("aTrail", new THREE.BufferAttribute(w.trail, 1));
    const idx: number[] = [];
    for (let j = 0; j < GRID - 1; j++) {
      for (let i = 0; i < GRID - 1; i++) {
        const a = j * GRID + i;
        if (Math.max(w.heights[a], w.heights[a + 1], w.heights[a + GRID], w.heights[a + GRID + 1]) < -60) continue;
        idx.push(a, a + GRID, a + 1, a + 1, a + GRID, a + GRID + 1);
      }
    }
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, this.groundMaterial());
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private groundMaterial() {
    const b = this.world.biome;
    const m = this.track(new THREE.MeshStandardMaterial({ roughness: 0.95 }));
    const c = (n: number) => ({ value: new THREE.Color(n) });
    const u = { gA: c(b.grassA), gB: c(b.grassB), dirt: c(b.dirt), rockA: c(b.rock), rockB: c(b.rockHi) };
    const spots = this.world.clearings.slice(0, 5).map((s) => new THREE.Vector3(s.x, s.z, s.r));
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u, { uLit: shared.uLit, uSpots: { value: spots }, uTime: shared.uTime });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aTrail; varying float vTrail; varying vec3 vW; varying vec3 vWN;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvTrail = aTrail; vW = (modelMatrix * vec4(position,1.0)).xyz; vWN = normalize(mat3(modelMatrix) * normal);");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>
          varying float vTrail; varying vec3 vW; varying vec3 vWN; uniform vec3 gA, gB, dirt, rockA, rockB, uSpots[5]; uniform vec4 uLit[3]; uniform float uTime; ${TERRAIN_FRAG}`)
        .replace("#include <color_fragment>", `
          vec3 wn = normalize(vWN);
          float big = tn(vW.xz * 0.045) * 0.6 + tn(vW.xz * 0.13) * 0.4;
          float fine = tn(vW.xz * 1.7) * 0.5 + tn(vW.xz * 4.3) * 0.5;
          vec3 grass = mix(gA, gB, clamp(big * 0.8 + fine * 0.28 - 0.1, 0.0, 1.0));
          float layers = tn(vec2(vW.y * 1.3 + tn(vW.xz * 0.2) * 2.0, (vW.x + vW.z) * 0.12));
          vec3 rock = mix(rockA, rockB, smoothstep(0.25, 0.85, layers) * 0.8 + fine * 0.15);
          float flatness = smoothstep(0.72, 0.88, wn.y + (fine - 0.5) * 0.12);
          float path = smoothstep(0.25, 0.75, vTrail + (fine - 0.5) * 0.35) * 0.85;
          float ringG = 0.0;
          for (int i = 0; i < 5; i++) {
            float d = length(vW.xz - uSpots[i].xy);
            float r = uSpots[i].z;
            path = max(path, smoothstep(r + 1.5, r - 3.0, d + (fine - 0.5) * 3.0));
            ringG = max(ringG, smoothstep(0.35, 0.05, abs(d - r * 0.93)) + smoothstep(0.22, 0.05, abs(d - r * 0.55)));
          }
          vec3 tile = mix(dirt * 0.82, dirt * 1.12, fine);
          grass = mix(grass, tile, path * 0.85);
          diffuseColor.rgb = mix(rock, grass, flatness);
          diffuseColor.rgb = mix(diffuseColor.rgb, rockB * 1.1, ringG * 0.45 * flatness);
          diffuseColor.rgb *= 0.85 + 0.3 * tn(vW.xz * 0.5);`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
          for (int i = 0; i < 3; i++) {
            float d = length(vW - uLit[i].xyz);
            totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.66, 0.32) * uLit[i].w * (1.15 * exp(-d * d / 1100.0) + 0.5 * exp(-d * d / 60.0));
          }`);
    };
    return m;
  }

  private buildGrass() {
    const w = this.world;
    const b = w.biome;
    const blade = this.track(new THREE.BufferGeometry());
    // Five leaning blades per tuft, two triangles each.
    const p: number[] = [];
    const rng = makeRng(7);
    for (let i = 0; i < 5; i++) {
      const a = rng() * TAU;
      const r = rng() * 0.26;
      const h = 0.34 + rng() * 0.42;
      const lean = 0.18 + rng() * 0.2;
      const cx = Math.cos(a) * r;
      const cz = Math.sin(a) * r;
      const sx = Math.sin(a * 2.7) * 0.05;
      const sz = Math.cos(a * 2.7) * 0.05;
      const tx = cx + Math.cos(a) * lean;
      const tz = cz + Math.sin(a) * lean;
      const mx = (cx + tx) / 2 - Math.cos(a) * 0.04;
      const mz = (cz + tz) / 2 - Math.sin(a) * 0.04;
      p.push(cx - sx, 0, cz - sz, cx + sx, 0, cz + sz, mx + sx * 0.7, h * 0.6, mz + sz * 0.7);
      p.push(cx - sx, 0, cz - sz, mx + sx * 0.7, h * 0.6, mz + sz * 0.7, mx - sx * 0.7, h * 0.6, mz - sz * 0.7);
      p.push(mx - sx * 0.7, h * 0.6, mz - sz * 0.7, mx + sx * 0.7, h * 0.6, mz + sz * 0.7, tx, h, tz);
    }
    blade.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    const up = new Float32Array(p.length);
    for (let i = 1; i < up.length; i += 3) up[i] = 1;
    blade.setAttribute("normal", new THREE.BufferAttribute(up, 3));

    const m = this.track(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }));
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, {
        uTime: shared.uTime, uViewer: shared.uViewer, uLit: shared.uLit, uDist: { value: this.q.grassDist },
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
          uniform vec3 gA, gB, tip; uniform vec4 uLit[3]; varying float vH; varying vec3 vGW; ${TERRAIN_FRAG}`)
        .replace("#include <color_fragment>", `
          float big = tn(vGW.xz * 0.045) * 0.6 + tn(vGW.xz * 0.13) * 0.4;
          vec3 gc = mix(gA, gB, clamp(big * 0.9 + 0.05, 0.0, 1.0));
          diffuseColor.rgb = mix(gc * 0.8, mix(gc, tip, 0.45), smoothstep(0.05, 0.7, vH));`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
          totalEmissiveRadiance += tip * smoothstep(0.45, 0.8, vH) * 0.16;
          for (int i = 0; i < 3; i++) {
            float d = length(vGW - uLit[i].xyz);
            totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.7, 0.36) * uLit[i].w * 1.1 * exp(-d * d / 1100.0);
          }`);
    };

    const size = 20;
    const n = Math.ceil((HALF * 2) / size);
    const M = new THREE.Matrix4();
    const Q = new THREE.Quaternion();
    const Y = new THREE.Vector3(0, 1, 0);
    const P = new THREE.Vector3();
    const S = new THREE.Vector3();
    const r = makeRng(w.seed ^ 99);
    const noise = makeNoise(w.seed ^ 5);
    const per = Math.round(1500 * this.q.grass);
    for (let cz = 0; cz < n; cz++) {
      for (let cx = 0; cx < n; cx++) {
        const mats: THREE.Matrix4[] = [];
        for (let i = 0; i < per; i++) {
          const x = -HALF + (cx + r()) * size;
          const z = -HALF + (cz + r()) * size;
          const h = w.height(x, z);
          if (h < -3) continue;
          const nn = w.normal(x, z);
          if (nn.y < 0.84 || w.isClear(x, z) || w.trail[Math.round((z + HALF) / CELL) * GRID + Math.round((x + HALF) / CELL)] > 0.5) continue;
          const patch = noise.fbm(x * 0.05, z * 0.05, 2);
          if (patch < -0.16 && r() < 0.75) continue;
          const s = range(r, 0.8, 1.35) * (1 + smoothstep(0, 0.4, patch) * 0.8);
          Q.setFromAxisAngle(Y, r() * TAU);
          mats.push(M.clone().compose(P.set(x, h - 0.04, z), Q, S.set(1.15, s, 1.15)));
        }
        if (!mats.length) continue;
        const mesh = new THREE.InstancedMesh(blade, m, mats.length);
        mats.forEach((mm, i) => mesh.setMatrixAt(i, mm));
        mesh.receiveShadow = this.q.shadow > 0;
        mesh.computeBoundingSphere();
        this.track(mesh);
        this.grassChunks.push({ mesh, x: -HALF + (cx + 0.5) * size, z: -HALF + (cz + 0.5) * size });
        this.group.add(mesh);
      }
    }
  }

  private propMaterial(name: string, map: THREE.Texture | null) {
    const tree = name.startsWith("tree");
    const m = this.track(new THREE.MeshStandardMaterial({ map, roughness: 0.82, side: tree ? THREE.DoubleSide : THREE.FrontSide }));
    const glow = GLOW[name] ?? (tree ? 0.75 : 0.7);
    return stylize(m, { glow, rim: 0.3, sway: tree ? 0.012 : name === "mushroom" ? 0.006 : 0 });
  }

  private buildProps() {
    // Trees go in tiles: a wood behind the player's back must cost nothing.
    const groups = new Map<string, typeof this.world.props>();
    for (const p of [...this.world.props, ...this.world.vents.map((v) => ({ model: "vent", x: v.x, y: v.y, z: v.z, yaw: v.shift, s: 1.35 }))]) {
      const key = p.model.startsWith("tree") || p.model === "mushroom" ? `${p.model}/${Math.floor(p.x / 56)}/${Math.floor(p.z / 56)}` : p.model;
      const list = groups.get(key);
      if (list) list.push(p);
      else groups.set(key, [p]);
    }
    const looks = new Map<string, { geometry: THREE.BufferGeometry; material: THREE.Material }>();
    const M = new THREE.Matrix4();
    const Q = new THREE.Quaternion();
    const E = new THREE.Euler();
    for (const [key, list] of groups) {
      const name = key.split("/")[0];
      let look = looks.get(name);
      if (!look) {
        const { geometry, map } = staticMesh(name);
        look = { geometry: this.track(geometry), material: this.propMaterial(name, map) };
        looks.set(name, look);
      }
      const mesh = this.track(new THREE.InstancedMesh(look.geometry, look.material, list.length));
      list.forEach((p, i) => {
        Q.setFromEuler(E.set(0, p.yaw, 0));
        mesh.setMatrixAt(i, M.compose(new THREE.Vector3(p.x, p.y, p.z), Q, new THREE.Vector3(p.s, p.s, p.s)));
      });
      mesh.castShadow = mesh.receiveShadow = this.q.shadow > 0;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }
  }

  private isletGeometry(o: Islet) {
    const noise = makeNoise(o.seed);
    const g = new THREE.CylinderGeometry(o.r, o.r * 0.12, o.r * 1.3, 18, 7);
    const p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const top = y > o.r * 0.64;
      const a = Math.atan2(z, x);
      const k = 1 + noise.fbm(Math.cos(a) * 2 + y * 0.35, Math.sin(a) * 2, 3) * (top ? 0.12 : 0.55);
      const bulge = top ? 1 : 1 + 0.25 * Math.sin(((y / (o.r * 1.3)) + 0.5) * Math.PI);
      p.setXYZ(i, x * k * bulge, top ? o.r * 0.65 : y - Math.max(0, noise.noise(x, z)) * 0.8, z * k * bulge);
    }
    g.translate(o.x, o.y - o.r * 0.65, o.z);
    const flat = g.toNonIndexed();
    flat.computeVertexNormals();
    g.dispose();
    return flat;
  }

  private buildIslets() {
    const mat = this.groundMaterial();
    for (const o of this.world.islets) {
      const mesh = new THREE.Mesh(this.track(this.isletGeometry(o)), mat);
      mesh.castShadow = mesh.receiveShadow = this.q.shadow > 0;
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
  }

  private buildGate() {
    const g = this.track(new THREE.CircleGeometry(4.2, 48).rotateX(-Math.PI / 2));
    const m = this.track(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: shared.uTime, uOn: { value: 0 } },
      vertexShader: "varying vec2 vU; void main(){ vU = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: `varying vec2 vU; uniform float uTime, uOn;
        void main(){ float r = length(vU), a = atan(vU.y, vU.x);
          float rings = smoothstep(0.03, 0.0, abs(r - 0.94)) + smoothstep(0.02, 0.0, abs(r - 0.78)) + smoothstep(0.015, 0.0, abs(r - 0.4));
          float rays = smoothstep(0.93, 1.0, cos(a * 8.0 + uTime * 0.5)) * smoothstep(0.4, 0.45, r) * smoothstep(0.78, 0.75, r);
          float sw = smoothstep(0.4, 0.0, r) * (0.6 + 0.4 * sin(a * 3.0 - uTime * 4.0 + r * 14.0));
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

  private buildMotes() {
    const air = this.world.biome.air;
    const n = Math.round(air.density * (0.4 + 0.6 * this.q.grass));
    const p = new Float32Array(n * 3);
    for (let i = 0; i < p.length; i++) p[i] = Math.random();
    const g = this.track(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    const m = this.track(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: shared.uTime, uCam: shared.uViewer, uC: { value: new THREE.Color(this.world.biome.mote) }, uAir: { value: new THREE.Vector3(air.x, air.y, air.size) } },
      vertexShader: `uniform float uTime; uniform vec3 uCam, uAir; varying float vA;
        void main(){ vec3 box = vec3(56.0, 22.0, 56.0);
          vec3 q = position * box + vec3(sin(uTime * 0.3 + position.y * 40.0), 0.0, cos(uTime * 0.25 + position.x * 40.0)) * 1.4
            + vec3(uAir.x, uAir.y, uAir.x * 0.4) * uTime * (0.55 + 0.9 * fract(position.x * 7.3 + position.z * 3.1));
          vec3 w = uCam + mod(q - uCam, box) - box * 0.5;
          vec4 mv = viewMatrix * vec4(w, 1.0);
          float tw = 0.5 + 0.5 * sin(uTime * (1.0 + position.z * 2.0) + position.x * 60.0);
          vA = tw * smoothstep(28.0, 12.0, length(mv.xyz)) * smoothstep(0.8, 3.0, -mv.z);
          gl_PointSize = (26.0 + 34.0 * position.y) * uAir.z / max(-mv.z, 0.5) * 2.0;
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uC; varying float vA;
        void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = pow(max(1.0 - d, 0.0), 2.5) * vA; gl_FragColor = vec4(uC * a, a); }`,
    }));
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    this.group.add(pts);
    return pts;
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
    const m = this.poiMeshes.get(id);
    const kind = this.world.pois[id]?.kind;
    if (!m || kind === "beacon") return;
    (m.material as THREE.MeshStandardMaterial).color.setScalar(0.35);
    if (kind === "chest" || kind === "nest") m.rotation.x = -0.12;
  }

  showPoi(id: number, on: boolean) {
    const m = this.poiMeshes.get(id);
    if (m) m.visible = on;
  }

  setGate(open: boolean) {
    this.gateOpen = open ? 1 : 0;
  }

  update(cam: THREE.Vector3, feet: THREE.Vector3, dt: number) {
    this.sky.update(cam, dt);
    shared.uViewer.value.copy(feet);
    const d = this.q.grassDist + 14;
    for (const c of this.grassChunks) c.mesh.visible = Math.abs(c.x - cam.x) < d && Math.abs(c.z - cam.z) < d;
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

  dispose(scene: THREE.Scene) {
    scene.remove(this.group);
    this.sky.dispose();
    this.sun.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
