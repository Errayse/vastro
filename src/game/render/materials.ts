import * as THREE from "three";

/** Uniforms shared by every stylised material, updated once per frame. */
export const shared = {
  uTime: { value: 0 },
  uRim: { value: new THREE.Color(0x8fd3e6) },
  uSunDir: { value: new THREE.Vector3(0.45, 0.42, -0.79).normalize() },
  uSunFog: { value: new THREE.Color(0xffc890) },
  /** xyz = beacon position, w = how brightly it is lit. */
  uLit: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
  uViewer: { value: new THREE.Vector3() },
};

let patched = false;
/** Fog that thickens toward the abyss and glows in the direction of the star. A negative density means that there is no sky, so no glow either. */
export function patchFog() {
  if (patched) return;
  patched = true;
  THREE.ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG
    varying float vFogDepth;
    varying vec3 vFogW;
  #endif`;
  THREE.ShaderChunk.fog_vertex = `#ifdef USE_FOG
    vFogDepth = length(mvPosition.xyz);
    vFogW = transpose(mat3(viewMatrix)) * mvPosition.xyz;
  #endif`;
  THREE.ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
    uniform vec3 fogColor;
    uniform float fogDensity;
    varying float vFogDepth;
    varying vec3 vFogW;
  #endif`;
  THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
    float fogY = cameraPosition.y + vFogW.y;
    float fogD = abs(fogDensity) * (1.0 + 2.2 * smoothstep(2.0, -20.0, fogY));
    float fogF = 1.0 - exp(-fogD * fogD * vFogDepth * vFogDepth);
    vec3 fogDir = vFogW / max(vFogDepth, 0.001);
    float fogSun = step(0.0, fogDensity) * pow(max(dot(fogDir, normalize(vec3(0.45, 0.42, -0.79))), 0.0), 5.0);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor * (1.0 + fogSun * 0.9) + vec3(0.16, 0.08, 0.02) * fogSun, fogF);
  #endif`;
}

export interface StyleOptions {
  /** Emission of saturated bright texels: turns painted lamps into light. */
  glow?: number;
  rim?: number;
  /** Wind sway amplitude in metres per metre of height. */
  sway?: number;
  /** Read per-instance iFx (flash, frozen, burn, phase) and iTint. */
  instanced?: boolean;
  /** Wing flap amplitude for moths, model units. */
  flap?: number;
  /** Leg swing for four-legged beasts: height of the leg zone. */
  legs?: number;
  /** A skin: shadows, middle tones and lights that replace the painted colours. Lamps keep their light. */
  tones?: readonly [number, number, number];
  /** Non-instanced flash uniform holder. */
  fx?: { uFx: { value: THREE.Vector4 } };
}

const rgb = (n: number) => {
  const c = new THREE.Color(n);
  return `vec3(${[c.r, c.g, c.b].map((v) => v.toFixed(4)).join(", ")})`;
};

export function stylize(mat: THREE.MeshStandardMaterial, o: StyleOptions): THREE.MeshStandardMaterial {
  const key = JSON.stringify({ ...o, fx: !!o.fx });
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (s) => {
    s.uniforms.uTime = shared.uTime;
    s.uniforms.uRimC = shared.uRim;
    s.uniforms.uLit = shared.uLit;
    if (o.fx) s.uniforms.uFx = o.fx.uFx;
    const inst = o.instanced;
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>
        uniform float uTime;
        varying vec3 vStyleW;
        ${inst ? "attribute vec4 iFx; attribute float iMove; varying vec4 vFx;" : ""}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        ${inst ? "vFx = iFx;" : ""}
        ${o.flap && inst ? `{
          float w = max(abs(position.x) - ${(o.flap * 0.12).toFixed(3)}, 0.0);
          float f = sin(uTime * (${o.flap > 3 ? "5.0" : "17.0"}) + iFx.w * 6.28 - w * ${(1.4 / o.flap).toFixed(3)}) * (1.0 - iFx.y);
          transformed.y += w * (f * 0.75 + 0.2);
          transformed.x -= sign(position.x) * w * abs(f) * 0.22;
        }` : ""}
        ${o.legs && inst ? `{
          float k = clamp((${o.legs.toFixed(2)} - position.y) / ${o.legs.toFixed(2)}, 0.0, 1.0) * iMove;
          float side = sign(position.x * position.z);
          transformed.z += sin(uTime * 19.0 + iFx.w * 6.28 + side * 1.57) * k * 0.34;
          transformed.y += max(cos(uTime * 19.0 + iFx.w * 6.28 + side * 1.57), 0.0) * k * 0.16;
        }` : ""}
        ${o.sway ? `{
          vec3 org = vec3(0.0);
          #ifdef USE_INSTANCING
            org = instanceMatrix[3].xyz;
          #endif
          float amp = ${o.sway.toFixed(4)} * position.y;
          transformed.x += sin(uTime * 1.1 + org.x * 0.3 + position.y * 0.5) * amp;
          transformed.z += cos(uTime * 0.9 + org.z * 0.3 + position.y * 0.4) * amp;
        }` : ""}`)
      .replace("#include <project_vertex>", `#include <project_vertex>
        {
          vec4 sw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            sw = instanceMatrix * sw;
          #endif
          vStyleW = (modelMatrix * sw).xyz;
        }`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
        uniform float uTime;
        uniform vec3 uRimC;
        uniform vec4 uLit[3];
        varying vec3 vStyleW;
        ${inst ? "varying vec4 vFx;" : o.fx ? "uniform vec4 uFx;" : ""}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        ${o.tones ? `{
          vec3 c = diffuseColor.rgb;
          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float lamp = smoothstep(0.5, 0.9, mx) * smoothstep(0.55, 0.85, (mx - mn) / max(mx, 0.001));
          float l = pow(clamp(dot(c, vec3(0.35, 0.5, 0.15)) * 1.15, 0.0, 1.0), 0.6);
          vec3 t = l < 0.5 ? mix(${rgb(o.tones[0])}, ${rgb(o.tones[1])}, l * 2.0) : mix(${rgb(o.tones[1])}, ${rgb(o.tones[2])}, l * 2.0 - 1.0);
          diffuseColor.rgb = mix(t, c, lamp * 0.85);
        }` : ""}`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        {
          vec3 c = diffuseColor.rgb;
          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float sat = (mx - mn) / max(mx, 0.001);
          float g = smoothstep(0.34, 0.85, mx) * smoothstep(0.42, 0.8, sat);
          totalEmissiveRadiance += c * g * ${(o.glow ?? 0).toFixed(2)};
          float rim = pow(1.0 - max(dot(normalize(vViewPosition), normal), 0.0), 3.0);
          totalEmissiveRadiance += uRimC * rim * ${(o.rim ?? 0.35).toFixed(2)};
          for (int i = 0; i < 3; i++) {
            float d = length(vStyleW - uLit[i].xyz);
            totalEmissiveRadiance += c * vec3(1.0, 0.68, 0.34) * uLit[i].w * 1.1 * exp(-d * d / 900.0);
          }
          ${inst || o.fx ? `
          vec4 fx = ${inst ? "vFx" : "uFx"};
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55, 0.85, 1.0), fx.y * 0.75);
          totalEmissiveRadiance += vec3(0.12, 0.35, 0.5) * fx.y;
          totalEmissiveRadiance += vec3(1.0, 0.36, 0.08) * fx.z * (0.35 + rim) * (0.8 + 0.4 * sin(uTime * 22.0 + vStyleW.y * 7.0));
          totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(1.5, 1.35, 1.2), clamp(fx.x, 0.0, 1.0) * mix(0.28, 0.8, smoothstep(3.0, 14.0, length(vViewPosition))));` : ""}
        }`);
  };
  return mat;
}
