import * as THREE from "three";
import { BloomEffect, EffectComposer, EffectPass, RenderPass, SMAAEffect, ToneMappingEffect, ToneMappingMode, Effect, BlendFunction } from "postprocessing";
import type { Quality } from "./env";
import type { Ripple } from "./fx";

const GRADE = `
uniform float uHurt, uFocus, uDead, uFlash, uSpeed, uWarm, uSlow;
float gh(float x) { return fract(sin(x * 127.1) * 43758.5453); }
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec2 c = uv - 0.5;
  float r = dot(c * vec2(1.15, 1.0), c * vec2(1.15, 1.0));
  vec3 col = inputColor.rgb;
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(lum), col, 1.12 - uDead * 0.95);
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.22);
  col *= 1.0 - smoothstep(0.16, 0.62, r) * 0.42;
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
  outputColor = vec4(col, inputColor.a);
}`;

class GradeEffect extends Effect {
  constructor() {
    super("Grade", GRADE, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map(["uHurt", "uFocus", "uDead", "uFlash", "uSpeed", "uWarm", "uSlow"].map((k) => [k, new THREE.Uniform(0)])),
    });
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

  constructor(readonly canvas: HTMLCanvasElement, q: Quality) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", stencil: false, depth: false });
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.quality = q;
    this.composer = this.build();
    this.resize();
  }

  setQuality(q: Quality) {
    this.quality = q;
    this.composer.dispose();
    this.composer = this.build();
    this.resize();
  }

  private build() {
    const q = this.quality;
    this.renderer.shadowMap.enabled = q.shadow > 0;
    const c = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
    c.addPass(new RenderPass(this.scene, this.camera));
    // The gun gets its own depth range so it never clips into walls.
    const gun = new RenderPass(this.gunScene, this.gunCamera);
    gun.clearPass.setClearFlags(false, true, false);
    c.addPass(gun);
    const fx: Effect[] = [this.ripple];
    if (q.bloom) fx.push(new BloomEffect({ intensity: 1.15, luminanceThreshold: 0.72, luminanceSmoothing: 0.3, mipmapBlur: true, radius: 0.72 }));
    fx.push(new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }), this.grade);
    c.addPass(new EffectPass(this.camera, ...fx));
    // SMAA samples its input buffer directly, so it needs the finished image of the previous pass.
    if (q.smaa) c.addPass(new EffectPass(this.camera, new SMAAEffect()));
    return c;
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2) * Math.min(1, this.quality.pixelRatio));
    this.composer.setSize(w, h);
    this.camera.aspect = this.gunCamera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.gunCamera.updateProjectionMatrix();
  }

  /** The setting is horizontal FOV at 16:9; narrow windows keep the vertical angle. */
  setFov(h: number) {
    const v = 2 * Math.atan(Math.tan((h * Math.PI) / 360) / (16 / 9)) * (180 / Math.PI);
    if (Math.abs(this.camera.fov - v) < 0.01) return;
    this.camera.fov = v;
    this.camera.updateProjectionMatrix();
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
    this.composer.render(dt);
  }

  dispose() {
    this.composer.dispose();
    this.renderer.dispose();
  }
}
