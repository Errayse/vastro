import * as THREE from "three";
import { BloomEffect, EffectComposer, EffectPass, RenderPass, SMAAEffect, ToneMappingEffect, ToneMappingMode, Effect, BlendFunction } from "postprocessing";
import type { Quality } from "./env";
import type { Ripple } from "./fx";
import type { Biome } from "../data/biomes";
import { SoftPass } from "./soft";
import { rehearse } from "./wings";
import { disposeSurfaces, drawSurfaces, surfaces } from "./surface";

const GRADE = `
uniform vec3 uLow, uHigh;
uniform float uHurt, uFocus, uDead, uFlash, uSpeed, uWarm, uSlow, uDread, uDeep;
float gh(float x) { return fract(sin(x * 127.1) * 43758.5453); }
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec2 c = uv - 0.5;
  float r = dot(c * vec2(1.15, 1.0), c * vec2(1.15, 1.0));
  vec3 col = inputColor.rgb;
  // Nothing green has ever grown in the abyss: moss down there is the colour of ash.
  float moss = max(0.0, col.g - max(col.r, col.b)) * uDeep;
  col += vec3(0.25, -0.8, 0.12) * moss;
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(lum), col, 1.24 - uDead * 1.1);
  // Shadows lean to the colour of the sky and lights to that of the star.
  float dark = 1.0 - smoothstep(0.0, 0.42, lum);
  col = mix(col, col * 0.86 + uLow * 0.11, dark * 0.8);
  col *= mix(vec3(1.0), uHigh, smoothstep(0.35, 0.95, lum) * 0.6);
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.55) * 1.06;
  col *= 1.0 - smoothstep(0.2, 0.7, r) * 0.32;
  col = mix(col, vec3(0.85, 0.1, 0.22), uHurt * smoothstep(0.08, 0.5, r) * 0.7);
  col += vec3(1.0, 0.78, 0.45) * uFlash * 0.55;
  col += vec3(0.3, 0.75, 0.8) * uFocus * smoothstep(0.12, 0.5, r) * 0.35;
  col += vec3(0.55, 0.62, 0.8) * uSpeed * smoothstep(0.2, 0.6, r) * 0.08;
  // Speed lines: thin rays that live for a moment near the edge of view.
  float ang = atan(c.y, c.x * 1.2) * 26.0;
  float cell = floor(ang);
  float beat = time * 7.0 + gh(cell) * 9.0;
  float on = step(0.62, gh(cell * 3.7 + floor(beat)));
  float ray = smoothstep(0.5, 0.1, abs(fract(ang) - 0.5) / (0.18 + r)) * on * (1.0 - fract(beat));
  col += vec3(0.75, 0.86, 1.0) * ray * uSpeed * smoothstep(0.07, 0.42, r) * 0.32;
  // The class ability heats the frame from below.
  float lick = 0.5 + 0.5 * sin(uv.x * 34.0 + time * 9.0) * sin(uv.x * 13.0 - time * 6.0);
  col += vec3(1.0, 0.42, 0.1) * uWarm * (smoothstep(0.16, 0.5, r) * 0.35 + smoothstep(0.24 + 0.1 * lick, 0.0, uv.y) * 0.4);
  col = mix(col, vec3(lum) * vec3(0.72, 0.9, 1.15), uSlow * 0.45);
  // The dark of the abyss comes in from the edges in tongues, takes colour away and swallows weak light.
  if (uDread > 0.001) {
    float a = atan(c.y, c.x * 1.2);
    float t = time * 0.35;
    float edge = r + 0.05 * sin(a * 3.0 + t * 2.0) + 0.04 * sin(a * 7.0 - t * 3.1) + 0.03 * sin(a * 13.0 + t * 5.3 + sin(a * 5.0));
    float throb = 0.04 * uDread * sin(time * (2.0 + 3.0 * uDread));
    float ink = smoothstep(0.62 - 0.5 * uDread - throb, 0.8 - 0.36 * uDread, edge);
    float l2 = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(col, vec3(l2) * vec3(0.8, 0.94, 1.12), uDread * 0.55 * (1.0 - smoothstep(0.25, 0.8, l2)));
    col *= 1.0 - ink * (0.35 + 0.62 * uDread);
    col += (fract(sin(dot(uv * 1.7 + fract(time * 1.3), vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.035 * uDread;
  }
  // A grain too fine to see keeps the sky from breaking into bands.
  col += (fract(sin(dot(uv + fract(time), vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 160.0;
  // Up to here opacity stood for mirrors; the page behind must not show through.
  outputColor = vec4(col, 1.0);
}`;

class GradeEffect extends Effect {
  constructor() {
    super("Grade", GRADE, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([
        ...["uHurt", "uFocus", "uDead", "uFlash", "uSpeed", "uWarm", "uSlow", "uDread", "uDeep"].map((k): [string, THREE.Uniform] => [k, new THREE.Uniform(0)]),
        ["uLow", new THREE.Uniform(new THREE.Color(0x203050))], ["uHigh", new THREE.Uniform(new THREE.Color(0xffffff))],
      ]),
    });
  }
  tint(low: number, high: number) {
    this.uniforms.get("uLow")?.value.set(low);
    this.uniforms.get("uHigh")?.value.set(high);
  }
  put(k: string, v: number) {
    const u = this.uniforms.get(k);
    if (u) u.value = v;
  }
}

const WAVES = 5;
/** Pressure waves: rings of bent light around explosions and heavy landings. */
class RippleEffect extends Effect {
  readonly waves = Array.from({ length: WAVES }, () => new THREE.Vector4());
  constructor() {
    super("Ripple", `
uniform vec4 uWaves[${WAVES}];
void mainUv(inout vec2 uv) {
  vec2 off = vec2(0.0);
  for (int i = 0; i < ${WAVES}; i++) {
    vec4 w = uWaves[i];
    if (w.w <= 0.0) continue;
    vec2 d = (uv - w.xy) * vec2(aspect, 1.0);
    float l = length(d);
    float x = (l - w.z) / (0.02 + w.z * 0.3);
    off -= d / max(l, 0.001) * exp(-x * x) * w.w / vec2(aspect, 1.0);
  }
  uv = clamp(uv + off, 0.0, 1.0);
}
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) { outputColor = inputColor; }`, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([["uWaves", new THREE.Uniform([])]]),
    });
    const u = this.uniforms.get("uWaves");
    if (u) u.value = this.waves;
  }
}

/** The longest wait for shaders, ms. */
const PATIENCE = 120_000;

/** Renderer, camera pair (world + first-person gun) and the post stack. */
export class View {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(95, 1, 0.08, 900);
  readonly gunScene = new THREE.Scene();
  readonly gunCamera = new THREE.PerspectiveCamera(58, 1, 0.01, 10);
  readonly grade = new GradeEffect();
  private readonly ripple = new RippleEffect();
  private readonly tmp = new THREE.Vector3();
  private composer: EffectComposer;
  private quality: Quality;
  private soft: SoftPass | null = null;
  private readonly rays = new THREE.Color(0, 0, 0);
  /** Set when much of the scene is new: the next frame gets everything ready before it is drawn. */
  cold = true;
  /** When the shaders that are being built were ordered; 0 when there are none. */
  private since = 0;
  private ease = 1;
  private readonly spent: (() => void)[] = [];

  constructor(readonly canvas: HTMLCanvasElement, q: Quality) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", stencil: false, depth: false });
    this.renderer.toneMapping = THREE.NoToneMapping;
    // Asking about errors makes the page wait for every shader in turn instead of all of them at once.
    this.renderer.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    surfaces.detail = q.detail;
    this.quality = q;
    this.composer = this.build();
    this.resize();
  }

  /** Draws what every place is made of. Comes before the first place. */
  prepare() {
    return drawSurfaces(this.renderer);
  }

  setQuality(q: Quality) {
    this.quality = q;
    this.ease = 1;
    this.cold = true;
    if (surfaces.detail !== q.detail) {
      surfaces.detail = q.detail;
      // Foes, heroes and guns outlive the change, so their shaders are built again.
      for (const scene of [this.scene, this.gunScene]) scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        for (const it of Array.isArray(m) ? m : m ? [m] : []) if (it instanceof THREE.MeshStandardMaterial) it.needsUpdate = true;
      });
    }
    this.composer.dispose();
    this.composer = this.build();
    this.resize();
  }

  private build() {
    const q = this.quality;
    this.renderer.shadowMap.enabled = q.shadow > 0;
    const c = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
    c.addPass(new RenderPass(this.scene, this.camera));
    this.soft = q.soft ? new SoftPass(this.camera, q.soft) : null;
    if (this.soft) {
      this.soft.rays.copy(this.rays);
      c.addPass(this.soft);
    }
    // The gun gets its own depth range so it never clips into walls.
    const gun = new RenderPass(this.gunScene, this.gunCamera);
    gun.clearPass.setClearFlags(false, true, false);
    c.addPass(gun);
    const fx: Effect[] = [this.ripple];
    if (q.bloom) fx.push(new BloomEffect({ intensity: 0.95, luminanceThreshold: 0.85, luminanceSmoothing: 0.35, mipmapBlur: true, radius: 0.74 }));
    fx.push(new ToneMappingEffect({ mode: ToneMappingMode.AGX }), this.grade);
    c.addPass(new EffectPass(this.camera, ...fx));
    // SMAA samples its input buffer directly, so it needs the finished image of the previous pass.
    if (q.smaa) c.addPass(new EffectPass(this.camera, new SMAAEffect()));
    return c;
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2) * Math.min(1, this.quality.pixelRatio) * this.ease);
    this.composer.setSize(w, h);
    this.camera.aspect = this.gunCamera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.gunCamera.updateProjectionMatrix();
  }

  /** Draws fewer pixels: the only relief for the video card that does not stop the picture. */
  relieve(k: number) {
    this.ease = k;
    this.resize();
  }

  /** Something is still being made ready; until then the last picture stays. */
  get busy() {
    return this.cold || this.since > 0;
  }
  /** How much of it is ready, 0 to 1. */
  ready = 0;

  /**
   * Orders the shaders and sends the textures of both scenes, seen or not, so that none of it happens in a fight.
   * Direct3D may need a minute for the first set. It works aside as long as nobody asks for the result, so nothing is drawn before `built`.
   */
  private order() {
    const { renderer } = this;
    this.cold = false;
    this.since ||= performance.now();
    const was = renderer.getRenderTarget();
    // A shader also depends on where it draws to.
    renderer.setRenderTarget(this.composer.inputBuffer);
    for (const [scene, camera] of [[this.scene, this.camera], [this.gunScene, this.gunCamera]] as const) {
      renderer.compile(scene, camera);
      scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        for (const it of Array.isArray(m) ? m : m ? [m] : []) {
          const { map } = it as THREE.MeshStandardMaterial;
          if (map?.image) renderer.initTexture(map);
        }
      });
    }
    renderer.setRenderTarget(was);
  }
  private built() {
    const programs = (this.renderer.info.programs ?? []) as unknown as { isReady(): boolean }[];
    let done = 0;
    for (const p of programs) if (p.isReady()) done++;
    this.ready = done / Math.max(1, programs.length);
    // Late is better than never: past the limit the picture waits for the rest the old way.
    return done === programs.length || performance.now() - this.since > PATIENCE;
  }
  /** Frees something once the next place is ready. */
  readonly afterWarm = (free: () => void) => {
    this.spent.push(free);
  };

  /** The newest shader and how much the card holds: the difference between two frames tells what the first of them had to build. */
  tally() {
    const { info } = this.renderer;
    let newest = 0;
    for (const p of info.programs ?? []) newest = Math.max(newest, (p as unknown as { id: number }).id);
    return { shaders: newest + 1, textures: info.memory.textures, shapes: info.memory.geometries };
  }
  get card(): string {
    const gl = this.renderer.getContext();
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    return String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  }

  /** The setting is horizontal FOV at 16:9; narrow windows keep the vertical angle. */
  setFov(h: number) {
    const v = 2 * Math.atan(Math.tan((h * Math.PI) / 360) / (16 / 9)) * (180 / Math.PI);
    if (Math.abs(this.camera.fov - v) < 0.01) return;
    this.camera.fov = v;
    this.camera.updateProjectionMatrix();
  }

  /** The mood of the island in the whole picture: rays of its star and the tint of light and shade. */
  setAir(b: Biome, sky = true) {
    this.rays.set(b.moon).multiplyScalar(sky ? 0.26 : 0);
    this.soft?.rays.copy(this.rays);
    this.grade.tint(b.tint.low, b.tint.high);
  }

  /** Projects world-space pressure waves into the distortion pass. */
  setRipples(list: readonly Ripple[]) {
    const cam = this.camera;
    const tan = Math.tan((cam.fov * Math.PI) / 360);
    const newest = list.slice(-WAVES);
    this.ripple.waves.forEach((w, i) => {
      const q = newest[i];
      if (!q) {
        w.w = 0;
        return;
      }
      this.tmp.set(q.p.x, q.p.y, q.p.z).applyMatrix4(cam.matrixWorldInverse);
      const dist = -this.tmp.z;
      if (dist < 0.4) {
        w.w = 0;
        return;
      }
      const k = q.t / q.dur;
      const size = (q.r * (1 - (1 - k) ** 2)) / (2 * tan * dist);
      this.tmp.applyMatrix4(cam.projectionMatrix);
      w.set(this.tmp.x * 0.5 + 0.5, this.tmp.y * 0.5 + 0.5, Math.min(size, 1.4), q.k * (1 - k) * Math.min(1, q.r / dist));
    });
  }

  render(dt: number) {
    // The hands are lit by the same sky.
    this.gunScene.environment = this.scene.environment;
    this.gunScene.environmentIntensity = 1.5 * this.scene.environmentIntensity;
    if (this.cold) this.order();
    if (this.since) {
      if (!this.built()) return;
      this.since = 0;
      rehearse(() => this.composer.render(0));
      for (const free of this.spent.splice(0)) free();
    }
    this.composer.render(dt);
  }

  dispose() {
    for (const free of this.spent.splice(0)) free();
    this.composer.dispose();
    disposeSurfaces();
    this.renderer.dispose();
  }
}
