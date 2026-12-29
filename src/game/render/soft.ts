import { Pass } from "postprocessing";
import * as THREE from "three";
import { shared } from "./materials";

const VERT = "varying vec2 vU; void main(){ vU = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }";
const DEPTH = `
  uniform sampler2D tDepth; uniform vec2 uClip; uniform vec2 uTan;
  float far(vec2 uv){ float z = texture2D(tDepth, uv).r; return uClip.x * uClip.y / (uClip.y - z * (uClip.y - uClip.x)); }
  vec3 place(vec2 uv, float d){ return vec3((uv * 2.0 - 1.0) * uTan * d, -d); }`;

/**
 * Two kinds of softness found from the depth of the picture, at half its size: the shade where things meet,
 * and rays of the star that stream around trees and rocks. Runs before the hands are drawn, so it never touches them.
 */
export class SoftPass extends Pass {
  private readonly half: THREE.WebGLRenderTarget;
  private readonly calm: THREE.WebGLRenderTarget;
  private readonly find: THREE.ShaderMaterial;
  private readonly blur: THREE.ShaderMaterial;
  private readonly join: THREE.ShaderMaterial;
  private readonly tmp = new THREE.Vector3();
  /** Colour and strength of the rays; black under the ground. */
  readonly rays = new THREE.Color(0, 0, 0);

  constructor(private readonly view: THREE.PerspectiveCamera, samples: number) {
    super("SoftPass");
    this.needsDepthTexture = true;
    const target = () => new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, type: THREE.HalfFloatType });
    this.half = target();
    this.calm = target();
    const lens = { tDepth: { value: null }, uClip: { value: new THREE.Vector2() }, uTan: { value: new THREE.Vector2() } };
    const pen = (uniforms: Record<string, THREE.IUniform>, fragmentShader: string) =>
      new THREE.ShaderMaterial({ uniforms: { ...lens, ...uniforms }, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending });
    this.find = pen({ uSun: { value: new THREE.Vector3() } }, `varying vec2 vU; uniform vec3 uSun; ${DEPTH}
      float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
      void main(){
        float d = far(vU);
        float turn = ign(gl_FragCoord.xy);
        float shade = 0.0;
        if (d < 90.0) {
          vec2 px = 1.0 / vec2(textureSize(tDepth, 0));
          vec3 p = place(vU, d);
          // The flatter side of every edge tells the way the surface looks.
          float l = far(vU - vec2(px.x * 2.0, 0.0)), r = far(vU + vec2(px.x * 2.0, 0.0)), b = far(vU - vec2(0.0, px.y * 2.0)), t = far(vU + vec2(0.0, px.y * 2.0));
          vec3 ex = abs(l - d) < abs(r - d) ? p - place(vU - vec2(px.x * 2.0, 0.0), l) : place(vU + vec2(px.x * 2.0, 0.0), r) - p;
          vec3 ey = abs(b - d) < abs(t - d) ? p - place(vU - vec2(0.0, px.y * 2.0), b) : place(vU + vec2(0.0, px.y * 2.0), t) - p;
          vec3 n = normalize(cross(ex, ey));
          float reach = mix(0.7, 2.2, smoothstep(3.0, 40.0, d));
          vec2 size = min(reach / (d * uTan * 2.0), vec2(0.16));
          for (int i = 0; i < ${samples}; i++) {
            float f = (float(i) + 0.5) / ${samples}.0;
            float a = (float(i) * 2.39996) + turn * 6.2832;
            vec2 q = vU + vec2(cos(a), sin(a)) * size * sqrt(f);
            float qd = far(q);
            vec3 v = place(q, qd) - p;
            float len = length(v);
            shade += max(0.0, dot(n, v) / max(len, 0.001) - 0.12) * smoothstep(reach * 1.6, reach * 0.3, len);
          }
          shade = min(1.0, shade * 2.1 / ${samples}.0) * smoothstep(90.0, 45.0, d);
        }
        float ray = 0.0;
        if (uSun.z > 0.0) {
          vec2 to = (uSun.xy - vU) * 0.72;
          for (int i = 0; i < ${samples + 4}; i++) {
            float f = (float(i) + turn) / ${samples + 4}.0;
            vec2 q = vU + to * f;
            vec2 e = step(vec2(0.0), q) * step(q, vec2(1.0));
            vec2 off = (q - uSun.xy) * vec2(uTan.x / uTan.y, 1.0);
            ray += step(0.99999, texture2D(tDepth, q).r) * e.x * e.y * exp(-dot(off, off) * 9.0) * (1.0 - f * 0.6);
          }
          ray *= uSun.z / ${samples + 4}.0;
        }
        gl_FragColor = vec4(1.0 - shade, ray, min(d, 900.0), 1.0);
      }`);
    this.blur = pen({ tSoft: { value: null }, uStep: { value: new THREE.Vector2() } }, `varying vec2 vU; uniform sampler2D tSoft; uniform vec2 uStep;
      void main(){ vec4 m = texture2D(tSoft, vU); vec2 s = m.xy; float w = 1.0;
        for (int i = -2; i <= 2; i++) { if (i == 0) continue; vec4 q = texture2D(tSoft, vU + uStep * float(i) * 1.5); float k = exp(-abs(q.z - m.z) / (0.12 + m.z * 0.02)); s.x += q.x * k; s.y += q.y; w += k; }
        gl_FragColor = vec4(s.x / w, s.y / 5.0, m.z, 1.0); }`);
    this.join = pen({ tColor: { value: null }, tSoft: { value: null }, uRays: { value: this.rays } }, `varying vec2 vU; uniform sampler2D tColor, tSoft; uniform vec3 uRays;
      void main(){ vec4 c = texture2D(tColor, vU); vec2 s = texture2D(tSoft, vU).xy;
        // What shines by itself needs no shade.
        float lit = smoothstep(0.5, 1.4, max(c.r, max(c.g, c.b)));
        vec3 dark = mix(vec3(s.x * s.x), vec3(s.x), vec3(0.15, 0.25, 0.45));
        c.rgb = c.rgb * mix(dark, vec3(1.0), lit) + uRays * s.y;
        gl_FragColor = c; }`);
    this.fullscreenMaterial = this.find;
  }

  override setDepthTexture(t: THREE.Texture) {
    for (const m of [this.find, this.blur, this.join]) m.uniforms.tDepth.value = t;
  }

  override setSize(w: number, h: number) {
    for (const t of [this.half, this.calm]) t.setSize(Math.max(1, Math.ceil(w / 2)), Math.max(1, Math.ceil(h / 2)));
  }

  override render(renderer: THREE.WebGLRenderer, input: THREE.WebGLRenderTarget, output: THREE.WebGLRenderTarget) {
    const cam = this.view;
    const tan = Math.tan((cam.fov * Math.PI) / 360);
    const u = this.find.uniforms;
    u.uClip.value.set(cam.near, cam.far);
    u.uTan.value.set(tan * cam.aspect, tan);
    // Rays only while the star is ahead, or near the edge of view.
    const s = this.tmp.copy(shared.uSunDir.value).transformDirection(cam.matrixWorldInverse);
    const ahead = -s.z;
    const strength = Math.max(0, Math.min(1, (ahead - 0.15) / 0.4)) * (this.rays.r + this.rays.g + this.rays.b > 0.01 ? 1 : 0);
    u.uSun.value.set((s.x / Math.max(ahead, 0.05) / u.uTan.value.x) * 0.5 + 0.5, (s.y / Math.max(ahead, 0.05) / u.uTan.value.y) * 0.5 + 0.5, strength);
    const draw = (m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) => {
      this.fullscreenMaterial = m;
      renderer.setRenderTarget(to);
      renderer.render(this.scene, this.camera);
    };
    draw(this.find, this.half);
    const { width, height } = this.half;
    this.blur.uniforms.tSoft.value = this.half.texture;
    this.blur.uniforms.uStep.value.set(1 / width, 0);
    draw(this.blur, this.calm);
    this.blur.uniforms.tSoft.value = this.calm.texture;
    this.blur.uniforms.uStep.value.set(0, 1 / height);
    draw(this.blur, this.half);
    this.join.uniforms.tColor.value = input.texture;
    this.join.uniforms.tSoft.value = this.half.texture;
    draw(this.join, this.renderToScreen ? null : output);
  }

  override dispose() {
    for (const m of [this.find, this.blur, this.join]) m.dispose();
    this.half.dispose();
    this.calm.dispose();
    super.dispose();
  }
}
