import * as THREE from "three";
import { makeRng, TAU } from "../core/util";
import type { World } from "../world/world";
import { shared } from "./materials";
import type { Quality } from "./env";
import { surfaces } from "./surface";

/** Things that light the ground around them, and how: colour, height of the light, how far it reaches in metres. */
const LAMPS: Record<string, { color: number; y: number; far: number; power: number } | undefined> = {
  lamp: { color: 0xffb25c, y: 3.4, far: 8, power: 1.5 }, tram: { color: 0xffc070, y: 2.6, far: 11, power: 1.1 }, crystal: { color: 0xa890ff, y: 1.3, far: 5, power: 1 },
  mushroom: { color: 0xff86d0, y: 2.2, far: 5, power: 0.7 }, forge: { color: 0xff7a30, y: 1.4, far: 7, power: 1.4 }, boiler: { color: 0xff8a40, y: 1.8, far: 7, power: 0.8 },
  mailbox: { color: 0xffc070, y: 1.4, far: 4, power: 0.8 }, tree_a: { color: 0x8af4ff, y: 3.2, far: 6, power: 0.55 },
};

/** What hangs in the air of an island: sparks, leaves on the wind, mist in the hollows, and the pools of light under its lamps. */
export class Air {
  readonly group = new THREE.Group();
  private readonly own: { dispose(): void }[] = [];
  private readonly lamps: { x: number; y: number; z: number; far: number; power: number; color: THREE.Color }[] = [];
  /** Which lamp each of the shared lights belongs to, and how brightly it burns by now. */
  private readonly held = shared.uLamp.value.map(() => ({ at: -1, k: 0 }));
  private t = 0;

  constructor(world: World, q: Quality) {
    const { air, mote, drift } = world.biome;
    this.sparks(Math.round(air.density * (0.4 + 0.6 * q.grass)), mote, new THREE.Vector3(air.x, air.y, air.size));
    for (const v of shared.uLamp.value) v.set(0, -999, 0, 1);
    for (const c of shared.uLampC.value) c.set(0, 0, 0);
    for (const p of [...world.props, ...world.pois.map((v) => ({ model: v.kind, x: v.x, y: v.y, z: v.z, s: 1 }))]) {
      const l = LAMPS[p.model];
      if (l) this.lamps.push({ x: p.x, y: p.y + l.y * p.s, z: p.z, far: l.far * Math.sqrt(p.s), power: l.power, color: new THREE.Color(l.color) });
    }
    // In the abyss nothing glows by itself.
    if (q.detail && world.level.depth === undefined) this.halos();
    // Under a vault there is no wind, and the lamps there are real lights.
    if (world.roof || world.edge) {
      this.lamps.length = 0;
      return;
    }
    if (q.detail) this.shafts(world);
    this.leaves(Math.round((air.density / 5) * (0.4 + 0.6 * q.grass)), drift, new THREE.Vector3(Math.max(0.8, air.x), 0, 0));
    if (q.detail) this.mist(world);
  }

  private keep<T extends { dispose(): void }>(d: T): T {
    this.own.push(d);
    return d;
  }

  private cloud(n: number, m: THREE.ShaderMaterial) {
    const g = this.keep(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.BufferAttribute(Float32Array.from({ length: n * 3 }, () => Math.random()), 3));
    const pts = new THREE.Points(g, this.keep(m));
    pts.frustumCulled = false;
    this.group.add(pts);
  }

  /** Glints that wander; every fourth is a firefly that keeps near the ground and blinks slowly. */
  private sparks(n: number, color: number, air: THREE.Vector3) {
    this.cloud(n, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: shared.uTime, uCam: shared.uViewer, uC: { value: new THREE.Color(color) }, uAir: { value: air } },
      vertexShader: `uniform float uTime; uniform vec3 uCam, uAir; varying float vA; varying float vFly;
        void main(){ vec3 box = vec3(56.0, 22.0, 56.0);
          vFly = step(0.75, fract(position.x * 91.7));
          vec3 q = position * box + vec3(sin(uTime * 0.3 + position.y * 40.0), 0.0, cos(uTime * 0.25 + position.x * 40.0)) * 1.4
            + vec3(uAir.x, uAir.y, uAir.x * 0.4) * uTime * (0.55 + 0.9 * fract(position.x * 7.3 + position.z * 3.1)) * (1.0 - vFly * 0.9);
          vec3 w = uCam + mod(q - uCam, box) - box * 0.5;
          // Fireflies circle at the height of the knee.
          vec3 loop = vec3(sin(uTime * 0.7 + position.z * 50.0), sin(uTime * 1.1 + position.x * 30.0) * 0.5, cos(uTime * 0.6 + position.y * 50.0)) * 1.2;
          w = mix(w, vec3(w.x, uCam.y + 0.9 + position.y * 1.4, w.z) + loop, vFly);
          vec4 mv = viewMatrix * vec4(w, 1.0);
          float tw = mix(0.5 + 0.5 * sin(uTime * (1.0 + position.z * 2.0) + position.x * 60.0), smoothstep(0.1, 0.9, sin(uTime * 0.9 + position.x * 70.0)), vFly);
          vA = tw * smoothstep(28.0, 12.0, length(mv.xyz)) * smoothstep(0.8, 3.0, -mv.z) * mix(0.7, 1.6, vFly);
          gl_PointSize = mix(22.0 + 26.0 * position.y, 46.0, vFly) * uAir.z / max(-mv.z, 0.5) * 2.0;
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uC; varying float vA; varying float vFly;
        void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float halo = pow(max(1.0 - d, 0.0), 3.0); float core = smoothstep(0.24, 0.1, d);
          vec3 c = mix(uC, vec3(1.0, 0.86, 0.45), vFly * 0.7); float a = (halo * 0.55 + core) * vA; gl_FragColor = vec4((c + core * 0.5) * a, a); }`,
    }));
  }

  /** The air itself shines around a lamp. One mesh for all of them. */
  private halos() {
    if (!this.lamps.length) return;
    const g = this.keep(new THREE.InstancedBufferGeometry());
    const quad = this.keep(new THREE.PlaneGeometry(2, 2));
    g.index = quad.index;
    g.setAttribute("position", quad.getAttribute("position"));
    g.setAttribute("iAt", new THREE.InstancedBufferAttribute(new Float32Array(this.lamps.flatMap((l) => [l.x, l.y, l.z, l.far * 0.42])), 4));
    g.setAttribute("iC", new THREE.InstancedBufferAttribute(new Float32Array(this.lamps.flatMap((l) => [l.color.r * l.power, l.color.g * l.power, l.color.b * l.power])), 3));
    const mesh = new THREE.Mesh(g, this.keep(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true, uniforms: { uTime: shared.uTime, uMist: surfaces.uMist },
      vertexShader: `attribute vec4 iAt; attribute vec3 iC; varying vec2 vQ; varying vec3 vC; varying vec2 vOwn;
        void main(){ vQ = position.xy; vOwn = iAt.xz * 0.13;
          vec4 mv = viewMatrix * vec4(iAt.xyz, 1.0); float d = length(mv.xyz);
          vC = iC * smoothstep(1.5, 6.0, d) * smoothstep(120.0, 50.0, d);
          // A step towards the eye, so that the post does not cut the glow in two.
          mv.xyz *= 1.0 - min(0.7 / max(d, 0.1), 0.5); mv.xy += position.xy * iAt.w * step(0.001, vC.r + vC.b);
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec2 vQ; varying vec3 vC; varying vec2 vOwn; uniform float uTime; uniform sampler2D uMist;
        void main(){ float r = length(vQ); if (r > 1.0) discard;
          float n = texture2D(uMist, vQ * 0.22 + vOwn + vec2(uTime * 0.012, -uTime * 0.02)).x;
          float k = pow(1.0 - r, 2.6) * (0.45 + 1.1 * n) * 0.34;
          gl_FragColor = vec4(vC * k, 0.0); }`,
    })));
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    this.group.add(mesh);
  }

  /** Slanting beams of the star between the trees. They stand still and slowly breathe with the clouds. */
  private shafts(world: World) {
    const trees = world.props.filter((p) => p.model.startsWith("tree") || p.model === "arch");
    const step = Math.max(1, Math.floor(trees.length / 90));
    const at = trees.filter((_, i) => i % step === 0).flatMap((p, i) => [p.x + Math.sin(i * 2.4) * 3.4, world.height(p.x, p.z), p.z + Math.cos(i * 2.4) * 3.4, 0.7 + ((i * 7) % 10) * 0.13]);
    if (!at.length) return;
    const g = this.keep(new THREE.InstancedBufferGeometry());
    const quad = this.keep(new THREE.PlaneGeometry(2, 1).translate(0, 0.5, 0));
    g.index = quad.index;
    g.setAttribute("position", quad.getAttribute("position"));
    g.setAttribute("iAt", new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
    const mesh = new THREE.Mesh(g, this.keep(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, premultipliedAlpha: true,
      uniforms: { uTime: shared.uTime, uMist: surfaces.uMist, uSun: shared.uSunDir, uC: { value: new THREE.Color(world.biome.moon) } },
      vertexShader: `attribute vec4 iAt; uniform vec3 uSun; varying vec2 vQ; varying float vK; varying float vOwn;
        void main(){ vQ = position.xy; vOwn = iAt.x * 0.37 + iAt.z * 0.61;
          vec3 axis = normalize(uSun + vec3(0.0, 0.5, 0.0)); vec3 foot = iAt.xyz - axis * 0.8;
          vec3 eye = cameraPosition - foot; vec3 wide = normalize(cross(axis, eye));
          vec3 w = foot + axis * position.y * 15.0 * iAt.w + wide * position.x * (0.9 + position.y * 0.5) * iAt.w;
          float d = length(eye.xz); vK = smoothstep(4.0, 11.0, d) * smoothstep(75.0, 40.0, d);
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); if (vK <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }`,
      fragmentShader: `varying vec2 vQ; varying float vK; varying float vOwn; uniform float uTime; uniform vec3 uC; uniform sampler2D uMist;
        void main(){ float threads = texture2D(uMist, vec2(vQ.x * 0.28 + vOwn, vOwn + uTime * 0.006)).x;
          float side = 1.0 - vQ.x * vQ.x; float up = smoothstep(0.0, 0.16, vQ.y) * (1.0 - smoothstep(0.45, 1.0, vQ.y));
          float breath = 0.65 + 0.35 * sin(uTime * 0.23 + vOwn * 9.0);
          gl_FragColor = vec4(uC * side * side * up * smoothstep(0.32, 0.72, threads) * breath * vK * 0.3, 0.0); }`,
    })));
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    this.group.add(mesh);
  }

  /** Petals, leaves or flakes of glaze that tumble by. */
  private leaves(n: number, d: World["biome"]["drift"], wind: THREE.Vector3) {
    this.cloud(n, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: shared.uTime, uCam: shared.uViewer, uA: { value: new THREE.Color(d.color) }, uB: { value: new THREE.Color(d.color2) }, uKey: shared.uKey, uFill: shared.uFill, uWind: { value: wind } },
      vertexShader: `uniform float uTime; uniform vec3 uCam, uWind, uA, uB; varying float vA; varying vec4 vTurn; varying vec3 vC;
        void main(){ vec3 box = vec3(46.0, 18.0, 46.0); float own = fract(position.x * 7.3 + position.z * 3.1);
          float t = uTime * (0.7 + own * 0.6);
          vec3 q = position * box + vec3(uWind.x * 1.6, -${d.kind === "flake" ? "0.5" : "0.85"}, uWind.x * 0.7) * t + vec3(sin(t * 1.3 + own * 40.0), sin(t * 2.1 + own * 9.0) * 0.35, cos(t * 1.1 + own * 30.0)) * 0.9;
          vec3 w = uCam + mod(q - uCam, box) - box * 0.5 + vec3(0.0, 5.0, 0.0);
          vec4 mv = viewMatrix * vec4(w, 1.0);
          vA = smoothstep(23.0, 14.0, length(mv.xyz)) * smoothstep(0.6, 1.6, -mv.z);
          float spin = t * 1.7 + own * 60.0; vTurn = vec4(cos(spin), sin(spin), 0.35 + 0.65 * abs(cos(t * 2.3 + own * 20.0)), own);
          vC = mix(uA, uB, own);
          gl_PointSize = (${d.kind === "flake" ? "5.0" : "11.0"} + 8.0 * own) * projectionMatrix[1][1] * 6.0 / max(-mv.z, 0.6);
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uKey, uFill; varying float vA; varying vec4 vTurn; varying vec3 vC;
        void main(){ vec2 p = (gl_PointCoord - 0.5) * 2.2; p = vec2(p.x * vTurn.x - p.y * vTurn.y, p.x * vTurn.y + p.y * vTurn.x); p.y /= vTurn.z;
          ${d.kind === "leaf" ? "float w = 0.42 * (1.0 - p.x * p.x) * (1.0 + 0.25 * sin(p.x * 9.0)); float e = abs(p.y) - w; float vein = smoothstep(0.05, 0.0, abs(p.y));"
            : d.kind === "petal" ? "float w = 0.5 * sqrt(max(0.0, 1.0 - p.x * p.x)) * (0.65 + 0.35 * p.x); float e = abs(p.y) - w; float vein = smoothstep(0.5, -0.6, p.x) * 0.6;"
              : "float e = max(abs(p.x) * 1.2 + abs(p.y) * 0.8, abs(p.y - p.x * 0.3) * 1.5) - 0.62; float vein = step(0.0, p.x + p.y) * 0.5;"}
          float a = smoothstep(0.06, -0.02, e) * step(abs(p.x), 1.0) * vA; if (a < 0.02) discard;
          vec3 c = vC * (uFill * 0.55 + uKey * (0.35 + 0.65 * vTurn.z)) * (0.85 + 0.4 * vein);
          gl_FragColor = vec4(c, a); }`,
    }));
  }

  /** Low sheets of mist that lie in the hollows and thin out when somebody comes near. */
  private mist(w: World) {
    const thick = Math.min(1.6, w.biome.fogDensity / 0.0078);
    const rng = makeRng(w.seed ^ 0x51f);
    const at: number[] = [];
    // Low open places first: of a few random ones the lowest wins.
    for (let i = 0; i < Math.min(260, Math.round((w.half * w.half) / 900)); i++) {
      let best: { x: number; y: number; z: number } | null = null;
      for (let k = 0; k < 6; k++) {
        const x = (rng() * 2 - 1) * w.half * 0.92;
        const z = (rng() * 2 - 1) * w.half * 0.92;
        const y = w.height(x, z);
        if (y > -6 && w.normal(x, z).y > 0.9 && (!best || y < best.y)) best = { x, y, z };
      }
      if (best) at.push(best.x, best.y, best.z, rng());
    }
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = this.keep(new THREE.InstancedBufferGeometry());
    g.index = quad.index;
    g.setAttribute("position", quad.getAttribute("position"));
    g.setAttribute("iAt", new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
    g.instanceCount = at.length / 4;
    const m = this.keep(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: shared.uTime, uMist: surfaces.uMist, uFog: { value: new THREE.Color(w.biome.fog) }, uKey: shared.uKey, uSun: shared.uSunDir, uThick: { value: thick } },
      vertexShader: `attribute vec4 iAt; uniform float uTime; varying vec2 vU; varying vec2 vQ; varying float vA; varying vec3 vD;
        void main(){ vec3 c = iAt.xyz + vec3(sin(uTime * 0.05 + iAt.w * 50.0) * 6.0, 0.0, cos(uTime * 0.04 + iAt.w * 70.0) * 6.0);
          float far = distance(c, cameraPosition); vA = smoothstep(9.0, 26.0, far) * smoothstep(170.0, 90.0, far);
          if (vA <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), cameraPosition - c));
          float wide = 26.0 + 20.0 * iAt.w; vU = position.xy * 2.0; vQ = position.xy * vec2(1.0, 0.34) + iAt.w * 7.0 + vec2(uTime * 0.006, 0.0);
          vec3 w = c + side * position.x * wide + vec3(0.0, (position.y + 0.38) * wide * 0.24, 0.0); vD = w - cameraPosition;
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`,
      fragmentShader: `uniform sampler2D uMist; uniform vec3 uFog, uKey, uSun; uniform float uTime, uThick; varying vec2 vU; varying vec2 vQ; varying float vA; varying vec3 vD;
        void main(){ float n = texture2D(uMist, vQ).x * 0.65 + texture2D(uMist, vQ * 2.1 - uTime * 0.004).y * 0.5;
          float body = smoothstep(1.0, 0.1, length(vU * vec2(1.0, 1.1))) * smoothstep(-0.8, -0.35, vU.y);
          float a = smoothstep(0.32, 0.8, n) * body * vA * 0.34 * uThick;
          float sun = pow(max(dot(normalize(vD), uSun), 0.0), 4.0);
          gl_FragColor = vec4(uFog * 1.25 + uKey * (0.05 + 0.3 * sun), a); }`,
    }));
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    this.group.add(mesh);
  }

  /** The nearest lamps light the ground. One left behind goes out before its light moves on. */
  update(eye: THREE.Vector3, dt: number) {
    this.t -= dt;
    if (this.t <= 0) {
      this.t = 0.25;
      const near = this.lamps.map((l, i) => ({ i, d: Math.hypot(l.x - eye.x, l.z - eye.z) / l.far })).filter((n) => n.d < 9).sort((a, b) => a.d - b.d).slice(0, this.held.length).map((n) => n.i);
      this.want = near;
    }
    const free = this.want.filter((i) => !this.held.some((h) => h.at === i));
    this.held.forEach((h, k) => {
      const on = this.want.includes(h.at);
      h.k += ((on ? 1 : 0) - h.k) * (1 - Math.exp(-4 * dt));
      if (!on && h.k < 0.03) {
        h.at = free.shift() ?? -1;
        h.k = 0;
        const l = this.lamps[h.at];
        if (l) shared.uLamp.value[k].set(l.x, l.y, l.z, l.far);
      }
      const l = this.lamps[h.at];
      if (l) shared.uLampC.value[k].copy(l.color).multiplyScalar(l.power * h.k * (1 + 0.05 * Math.sin(shared.uTime.value * 7 + h.at * TAU * 0.37)));
      else shared.uLampC.value[k].set(0, 0, 0);
    });
  }
  private want: number[] = [];

  dispose() {
    for (const d of this.own) d.dispose();
  }
}
