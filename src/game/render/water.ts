import * as THREE from "three";
import type { World } from "../world/world";
import { shared } from "./materials";
import { surfaces } from "./surface";

/** The sea of the first island: a sheet that knows the ground under it, so foam gathers along the shore. */
export class Water {
  readonly mesh: THREE.Mesh<THREE.CircleGeometry, THREE.ShaderMaterial>;
  private readonly ground: THREE.DataTexture;

  constructor(world: World) {
    const half = new Uint16Array(world.heights.length);
    for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(Math.max(world.heights[i], -80));
    this.ground = new THREE.DataTexture(half, world.grid, world.grid, THREE.RedFormat, THREE.HalfFloatType);
    this.ground.magFilter = this.ground.minFilter = THREE.LinearFilter;
    this.ground.needsUpdate = true;
    const b = world.biome;
    this.mesh = new THREE.Mesh(new THREE.CircleGeometry(Math.max(620, world.half * 1.7), 96).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      // The picture keeps `opacity * (1 - opacity)` where the sea is, so its surface counts as a mirror; its own depth is needed for that.
      transparent: true, depthWrite: true, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneMinusSrcAlphaFactor, blendDstAlpha: THREE.ZeroFactor,
      uniforms: {
        uTime: shared.uTime, uMist: surfaces.uMist, uGround: { value: this.ground }, uHalf: { value: world.half }, uSun: shared.uSunDir,
        uDeep: { value: new THREE.Color(b.skyMid).multiplyScalar(0.55) }, uShoal: { value: new THREE.Color(b.aurora) },
        uSky: { value: new THREE.Color(b.skyLow) }, uFog: { value: new THREE.Color(b.fog) }, uDens: { value: b.fogDensity },
      },
      vertexShader: "varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
      fragmentShader: `varying vec3 vW; uniform float uTime, uHalf, uDens; uniform sampler2D uGround, uMist; uniform vec3 uDeep, uShoal, uSky, uFog, uSun;
        float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
        float wave(vec2 p){ return n2(p * 0.22 + uTime * 0.16) + 0.5 * n2(p * 0.55 - vec2(uTime * 0.3, uTime * 0.11)) + 0.22 * n2(p * 1.6 + uTime * 0.6); }
        void main(){
          vec2 uv = (vW.xz + uHalf) / (2.0 * uHalf);
          float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
          float deep = vW.y - mix(-60.0, texture2D(uGround, uv).r, inside);
          vec2 e = vec2(0.35, 0.0);
          float w = wave(vW.xz);
          vec3 n = normalize(vec3(w - wave(vW.xz + e.xy), 0.55, w - wave(vW.xz + e.yx)));
          vec3 v = normalize(cameraPosition - vW);
          float up = v.y > 0.0 ? 1.0 : -1.0;
          float fres = pow(1.0 - clamp(dot(n * up, v), 0.0, 1.0), 4.0);
          vec3 c = mix(uShoal * 0.42, uDeep, smoothstep(0.0, 3.2, deep));
          c = mix(c, uSky, 0.12 + 0.62 * fres);
          c += vec3(1.0, 0.86, 0.62) * pow(max(dot(reflect(-v, n), normalize(uSun)), 0.0), 90.0) * 1.6;
          float band = sin(deep * 7.0 - uTime * 1.7 + w * 5.0);
          // Lace: foam is thick at the very edge and breaks into threads as the wave runs back.
          float lace = texture2D(uMist, vW.xz * 0.21 + n.xz * 0.05 + uTime * 0.012).w, net = texture2D(uMist, vW.xz * 0.09 - uTime * 0.01).z;
          float thick = (1.0 - smoothstep(0.0, 0.3, deep)) * 0.72 + (1.0 - smoothstep(0.2, 1.7, deep)) * smoothstep(0.35, 0.95, band) * 0.75;
          float foam = smoothstep(0.62, 0.78, thick * 0.75 + net * 0.35 + lace * 0.3) * inside * smoothstep(0.0, 0.12, thick);
          // Light gathered by the ripples dances on the shallow floor.
          float caustic = pow(1.0 - abs(texture2D(uMist, vW.xz * 0.11 + uTime * 0.02).x - texture2D(uMist, vW.xz * 0.13 - uTime * 0.017).y), 14.0);
          c += uShoal * caustic * (1.0 - smoothstep(0.3, 3.0, deep)) * inside * 0.35;
          c = mix(c, mix(vec3(0.92, 1.0, 0.97), uSky, 0.35), clamp(foam, 0.0, 1.0) * 0.9);
          float d = length(cameraPosition - vW);
          float f = 1.0 - exp(-uDens * uDens * d * d * 1.4);
          c = mix(c, uFog, f);
          float a = mix(0.5, 0.9, smoothstep(0.0, 2.6, deep)) + foam * 0.4 + fres * 0.2;
          gl_FragColor = vec4(c, clamp(a, 0.0, 0.96) * mix(1.0, smoothstep(0.0, 0.14, deep), inside) * smoothstep(620.0, 420.0, length(vW.xz)));
        }`,
    }));
    this.mesh.visible = false;
    this.mesh.renderOrder = 1;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.ground.dispose();
  }
}

/** The lid over the star looks down: a lens that opens in the sky where the star hangs. */
export class Eye {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  open = 0;

  constructor() {
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(150, 150), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: shared.uTime, uK: { value: 0 } },
      vertexShader: "varying vec2 vU; void main(){ vU = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `varying vec2 vU; uniform float uTime, uK;
        void main(){
          vec2 p = vU * 1.25; float r = length(p), a = atan(p.y, p.x);
          float lid = uK * 0.62 * sqrt(max(0.0, 1.0 - p.x * p.x * 1.3));
          float in_ = smoothstep(0.03, -0.03, abs(p.y) - lid) * smoothstep(0.88, 0.84, abs(p.x));
          float iris = smoothstep(0.42, 0.38, r) * smoothstep(0.12, 0.17, r);
          float fib = 0.65 + 0.35 * sin(a * 34.0 + sin(r * 20.0 - uTime * 2.0) * 1.5);
          float edge = smoothstep(0.05, 0.0, abs(abs(p.y) - lid)) * smoothstep(0.88, 0.8, abs(p.x)) * uK;
          float rays = pow(max(0.0, sin(a * 9.0 + uTime * 0.4)), 7.0) * smoothstep(1.2, 0.3, r) * uK * uK * 0.55;
          vec3 c = vec3(1.0, 0.55, 0.95) * iris * fib * in_ * 1.7 + vec3(1.0, 0.85, 1.0) * in_ * 0.22 + vec3(1.0, 0.8, 0.95) * edge * 1.5 + vec3(0.9, 0.35, 0.9) * rays;
          c += vec3(1.0, 0.5, 0.95) * smoothstep(1.2, 0.0, r) * 0.22 * uK;
          gl_FragColor = vec4(c, 1.0);
        }`,
    }));
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
  }

  update(cam: THREE.Vector3, dir: { x: number; y: number; z: number }) {
    this.mesh.visible = this.open > 0.01;
    this.mesh.material.uniforms.uK.value = this.open;
    this.mesh.position.set(cam.x + dir.x * 330, cam.y + dir.y * 330, cam.z + dir.z * 330);
    this.mesh.lookAt(cam);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
