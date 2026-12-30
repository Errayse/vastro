import * as THREE from "three";
import { SURF, surfaces } from "./surface";

/** Uniforms shared by every stylised material, updated once per frame. */
export const shared = {
  uTime: { value: 0 },
  uRim: { value: new THREE.Color(0x8fd3e6) },
  uSunDir: { value: new THREE.Vector3(0.45, 0.42, -0.79).normalize() },
  uSunFog: { value: new THREE.Color(0xffc890) },
  /** xyz = beacon position, w = how brightly it is lit. */
  uLit: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
  uViewer: { value: new THREE.Vector3() },
  /** Lamps near the player: xyz and reach, and their light. */
  uLamp: { value: Array.from({ length: 6 }, () => new THREE.Vector4(0, -999, 0, 1)) },
  uLampC: { value: Array.from({ length: 6 }, () => new THREE.Color(0, 0, 0)) },
  /** What grows on the tops of old stones, and the dust around their feet. */
  uMoss: { value: new THREE.Color(0x3f8f6a) },
  uDust: { value: new THREE.Color(0x6d7f78) },
  /** Light that smoke and dust catch: from the star and from the sky. */
  uKey: { value: new THREE.Color(0xffe0b8) },
  uFill: { value: new THREE.Color(0x6080a0) },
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
  patchLight();
}

/** Light softer than the textbook one: it reaches a little around the edge of things, and slow clouds pass in front of the star. */
function patchLight() {
  const swap = (chunk: "lights_physical_pars_fragment" | "lights_lambert_pars_fragment" | "lights_fragment_begin", from: string, to: string) => {
    const text = THREE.ShaderChunk[chunk];
    if (!text.includes(from)) throw new Error(`${chunk} has changed in three.js`);
    THREE.ShaderChunk[chunk] = text.replace(from, to);
  };
  const soft = "float dotNL = saturate( ( dot( geometryNormal, directLight.direction ) + 0.22 ) / 1.22 );";
  swap("lights_physical_pars_fragment", "float dotNL = saturate( dot( geometryNormal, directLight.direction ) );", soft);
  // Highlights keep to the lit side, where their formula is valid.
  swap("lights_physical_pars_fragment", "reflectedLight.directSpecular += irradiance * specularBRDF * material", "reflectedLight.directSpecular += saturate( dot( geometryNormal, directLight.direction ) ) * directLight.color * specularBRDF * material");
  swap("lights_lambert_pars_fragment", "float dotNL = saturate( dot( geometryNormal, directLight.direction ) );", soft);
  swap("lights_fragment_begin", "getDirectionalLightInfo( directionalLight, directLight );", `getDirectionalLightInfo( directionalLight, directLight );
		#ifdef USE_FOG
			directLight.color *= cloudShade( cameraPosition + vFogW );
		#endif`);
  THREE.ShaderChunk.fog_pars_fragment += `
  #ifdef USE_FOG
    uniform float uClock;
    float cloudShade(vec3 w){
      vec2 p = (w.xz - w.y * vec2(0.57, -1.0)) * 0.021 + uClock * vec2(0.021, 0.013);
      float n = sin(p.x + sin(p.y * 1.7) * 1.3) * sin(p.y * 1.13 + sin(p.x * 0.8) * 1.6) + 0.45 * sin(p.x * 2.7 + p.y * 1.9 + sin(p.y * 3.1));
      return fogDensity < 0.0 ? 1.0 : mix(0.5, 1.14, smoothstep(-0.75, 0.35, n));
    }
  #endif`;
  // The clock travels with the fog, so that every material that has one has the other.
  Object.assign(THREE.UniformsLib.fog, { uClock: { value: 0 } });
  for (const lib of Object.values(THREE.ShaderLib)) if ("fogColor" in lib.uniforms) lib.uniforms.uClock = { value: 0 };
}

/** Pools of soft light under the nearest lamps: far cheaper than real lights, and there are many lamps. */
export const LAMP_PARS = `uniform vec4 uLamp[6]; uniform vec3 uLampC[6];
  vec3 lamplight(vec3 w, vec3 n){ vec3 s = vec3(0.0);
    for (int i = 0; i < 6; i++) { vec3 d = uLamp[i].xyz - w; float l = length(d); float f = max(0.0, 1.0 - l / (uLamp[i].w * 1.7));
      // A lamp must not burn out the paint of its own post.
      s += uLampC[i] * f * f * min(1.0, l * l * 0.12 + 0.12) * (0.35 + 0.65 * max(0.0, dot(n, d / max(l, 0.01)))); }
    return s; }`;
export const lampUniforms = { uLamp: shared.uLamp, uLampC: shared.uLampC };

export const SURF_PARS = "precision highp sampler2DArray; uniform sampler2DArray uSurf;";

/** What a thing is made of; the painted colours say where. */
export interface Stuff {
  /** How much of the yellow and copper paint is real metal. */
  metal?: number;
  /** Polish of everything else: 0 raw, 1 glazed porcelain. */
  gloss?: number;
  /** Depth pressed out of the painted lines. */
  relief?: number;
  /** Pores and scratches seen up close. */
  grain?: number;
  /** Moss on top and dust around the feet. */
  moss?: number;
  /** Light passing through: leaves, caps, wings. */
  through?: number;
}
const STONE: Stuff = { relief: 1.2, grain: 1, moss: 0.85, gloss: 0.1 };
const TREE: Stuff = { relief: 1, grain: 0.7, gloss: 0.12, through: 0.5, moss: 0.25 };
const BRASS: Stuff = { metal: 0.95, relief: 0.9, grain: 0.9, gloss: 0.35, moss: 0.3 };
const CERAMIC: Stuff = { metal: 0.85, relief: 0.6, grain: 0.35, gloss: 0.75 };
const WOOD: Stuff = { metal: 0.8, relief: 1.1, grain: 1, gloss: 0.15 };
const STUFF: Record<string, Stuff | undefined> = {
  rock_a: STONE, rock_b: STONE, arch: STONE, pillar: STONE, statue: { ...STONE, moss: 0.6 }, altar: { ...STONE, metal: 0.8, moss: 0.5 }, well: { ...STONE, metal: 0.6 },
  heap: { ...BRASS, moss: 0, gloss: 0.3 }, snuffer: { ...BRASS, moss: 0, gloss: 0.3 }, cups: { ...CERAMIC, moss: 0 }, horse: { ...WOOD, moss: 0 }, blocks: { ...WOOD, moss: 0 }, doorway: { ...WOOD, moss: 0 }, chair: { ...WOOD, moss: 0 },
  face: { ...CERAMIC, moss: 0.4 }, hand: { ...CERAMIC, moss: 0.4 }, shellbig: { gloss: 0.6, relief: 0.8, grain: 0.5, moss: 0.4 },
  tree_a: TREE, tree_b: TREE, tree_c: TREE, mushroom: { ...TREE, gloss: 0.45, through: 0.8 }, crystal: { gloss: 0.95, relief: 0.3, grain: 0.15, through: 0.6 },
  gear: { ...BRASS, moss: 0.55 }, boiler: BRASS, clock: BRASS, valve: BRASS, vent: BRASS, forge: BRASS, lamp: { ...BRASS, moss: 0 }, mailbox: BRASS, beacon: { ...BRASS, moss: 0 }, anchor: BRASS, jumppad: BRASS, chest: { ...BRASS, moss: 0.1 },
  tram: { ...BRASS, moss: 0, gloss: 0.45 }, boat: { ...WOOD, moss: 0.6 },
  c_gunner: CERAMIC, c_runner: CERAMIC, c_stoker: CERAMIC, c_stargazer: CERAMIC, vera: CERAMIC, keeper: CERAMIC, doll: { ...CERAMIC, gloss: 0.9 }, cog: BRASS, gunner: BRASS, ringer: { ...BRASS, moss: 0 },
  kroha: { ...BRASS, moss: 0 }, sooter: { gloss: 0.12, relief: 1, grain: 0.9 }, blind: { ...CERAMIC, gloss: 0.75 }, palm: { ...CERAMIC, gloss: 0.8 }, nanny: { ...CERAMIC, gloss: 0.6 },
  heart: { gloss: 0.7, relief: 0.8, grain: 0.3, through: 0.6 }, cap: { ...BRASS, moss: 0, gloss: 0.3 }, choir: { ...CERAMIC, gloss: 0.8 }, cradle: { ...CERAMIC, gloss: 0.55 }, amalgam: { gloss: 0.4, relief: 0.9, grain: 0.7 }, bell: { ...BRASS, moss: 0, gloss: 0.35 }, stalker: { gloss: 0.25, relief: 0.9, grain: 0.7 },
  crab: { gloss: 0.6, metal: 0.8, relief: 0.8, grain: 0.6 }, jelly: { gloss: 0.9, relief: 0.4, through: 0.9 }, moth: { gloss: 0.2, through: 0.7 }, mothqueen: { gloss: 0.25, through: 0.6, relief: 0.8 },
};
export const stuffOf = (model: string): Stuff => STUFF[model] ?? (model.startsWith("w_") ? { metal: 1, gloss: 0.6, relief: 0.7, grain: 0.8 } : model.startsWith("camp_") ? WOOD : { relief: 0.7, grain: 0.5, gloss: 0.3, metal: 0.7 });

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
  /** How much of the paint has faded to ash. Warm brass and rust hold on longer than the rest. */
  ash?: number;
  /** Non-instanced flash uniform holder. */
  fx?: { uFx: { value: THREE.Vector4 } };
  /** A weapon that glows from its far end down to the hands: colour, and how hot it is in `w`. */
  hot?: { value: THREE.Vector4 };
  stuff?: Stuff;
  /** Metres across, for things much smaller than a stone: relief and pores shrink with it. */
  size?: number;
  /** Without small relief and pores: for weak video cards and for what is far away. */
  plain?: boolean;
}

const rgb = (n: number) => {
  const c = new THREE.Color(n);
  return `vec3(${[c.r, c.g, c.b].map((v) => v.toFixed(4)).join(", ")})`;
};

export function stylize(mat: THREE.MeshStandardMaterial, o: StyleOptions): THREE.MeshStandardMaterial {
  const key = JSON.stringify({ ...o, fx: !!o.fx, hot: !!o.hot });
  const { metal = 0, gloss = 0.2, relief = 0, grain = 0, moss = 0, through = 0 } = o.stuff ?? {};
  const { size = 1 } = o;
  // Asked anew at every build of the shader: the quality may change while the material lives.
  const isFine = () => !o.plain && surfaces.detail && !!surfaces.uSurf.value;
  const f = (v: number) => v.toFixed(4);
  mat.customProgramCacheKey = () => key + isFine();
  mat.onBeforeCompile = (s) => {
    const fine = isFine();
    s.uniforms.uTime = shared.uTime;
    s.uniforms.uRimC = shared.uRim;
    s.uniforms.uLit = shared.uLit;
    s.uniforms.uClock = shared.uTime;
    Object.assign(s.uniforms, lampUniforms);
    s.uniforms.uMoss = shared.uMoss;
    s.uniforms.uDust = shared.uDust;
    s.uniforms.uSunD = shared.uSunDir;
    s.uniforms.uSurf = surfaces.uSurf;
    if (o.fx) s.uniforms.uFx = o.fx.uFx;
    if (o.hot) s.uniforms.uHot = o.hot;
    const inst = o.instanced;
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>
        uniform float uTime;
        varying vec3 vStyleW;
        varying vec3 vStyleP;
        varying vec3 vStyleN;
        varying float vFoot;
        ${inst ? "attribute vec4 iFx; attribute vec2 iMove; varying vec4 vFx; varying float vHeat;" : ""}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        ${inst ? "vFx = iFx; vHeat = iMove.y;" : ""}
        ${o.flap && inst ? `{
          float w = max(abs(position.x) - ${(o.flap * 0.12).toFixed(3)}, 0.0);
          float f = sin(uTime * (${o.flap > 3 ? "5.0" : "17.0"}) + iFx.w * 6.28 - w * ${(1.4 / o.flap).toFixed(3)}) * (1.0 - iFx.y);
          transformed.y += w * (f * 0.75 + 0.2);
          transformed.x -= sign(position.x) * w * abs(f) * 0.22;
        }` : ""}
        ${o.legs && inst ? `{
          float k = clamp((${o.legs.toFixed(2)} - position.y) / ${o.legs.toFixed(2)}, 0.0, 1.0) * iMove.x;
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
          mat4 sm = modelMatrix;
          #ifdef USE_INSTANCING
            sm = modelMatrix * instanceMatrix;
          #endif
          vStyleW = (sm * sw).xyz;
          float big = length(sm[1].xyz);
          vStyleP = position * big;
          vStyleN = normal;
          vFoot = vStyleW.y - sm[3].y;
        }`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
        ${fine ? SURF_PARS : ""}
        uniform float uTime;
        uniform vec3 uRimC, uMoss, uDust, uSunD;
        uniform vec4 uLit[3];
        varying vec3 vStyleW, vStyleP, vStyleN;
        varying float vFoot;
        ${inst ? "varying vec4 vFx; varying float vHeat;" : o.fx ? "uniform vec4 uFx;" : ""}
        ${o.hot ? "uniform vec4 uHot;" : ""}
        ${LAMP_PARS}
        float inkOf(vec3 c) { return dot(c, vec3(0.35, 0.5, 0.15)); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        ${o.ash ? `{
          vec3 c = diffuseColor.rgb;
          float grey = dot(c, vec3(0.3, 0.55, 0.15));
          float warm = clamp((c.r - max(c.b, c.g * 0.95)) * 3.0, 0.0, 1.0);
          diffuseColor.rgb = mix(c, vec3(grey) * 0.8, ${o.ash.toFixed(2)} * (1.0 - 0.7 * warm));
        }` : ""}
        vec3 inked = diffuseColor.rgb;
        ${o.tones ? `{
          vec3 c = diffuseColor.rgb;
          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float lamp = smoothstep(0.5, 0.9, mx) * smoothstep(0.55, 0.85, (mx - mn) / max(mx, 0.001));
          float l = pow(clamp(inkOf(c) * 1.15, 0.0, 1.0), 0.6);
          vec3 t = l < 0.5 ? mix(${rgb(o.tones[0])}, ${rgb(o.tones[1])}, l * 2.0) : mix(${rgb(o.tones[1])}, ${rgb(o.tones[2])}, l * 2.0 - 1.0);
          diffuseColor.rgb = mix(t, c, lamp * 0.85);
        }` : ""}
        float closeUp = smoothstep(34.0, 6.0, length(vViewPosition));
        vec4 skin = vec4(0.5, 0.5, 0.5, 0.5);
        #ifdef FLAT_SHADED
        vec3 worldN = normalize(inverseTransformDirection(cross(dFdx(vViewPosition), dFdy(vViewPosition)), viewMatrix));
        #else
        vec3 worldN = normalize(inverseTransformDirection(normalize(vNormal), viewMatrix));
        #endif
        ${fine && grain ? `{
          vec3 an = abs(vStyleN);
          vec2 q = an.y > max(an.x, an.z) ? vStyleP.xz : an.x > an.z ? vStyleP.zy : vStyleP.xy;
          skin = mix(skin, texture(uSurf, vec3(q * ${f(0.9 / size ** 0.7)}, ${SURF.grain}.0)), ${f(grain)});
          diffuseColor.rgb *= mix(1.0, 0.72 + 0.56 * skin.w, closeUp * 0.8);
        }` : ""}
        // Brass and copper are painted warm: warm paint is where the metal is.
        float brass = ${f(metal)} * smoothstep(0.03, 0.16, inked.r - inked.b) * smoothstep(-0.02, 0.05, inked.g - inked.b) * smoothstep(0.3, 0.55, (inked.r - inked.b) / max(inked.r, 0.001)) * (1.0 - smoothstep(0.3, 0.6, inked.g));
        float mossy = 0.0;
        ${moss ? `{
          float n = ${fine ? "texture(uSurf, vec3(vStyleW.xz * 0.23 + vStyleW.y * 0.17, 0.0)).w" : "0.5 + 0.3 * sin(vStyleW.x * 2.1 + vStyleW.y) * sin(vStyleW.z * 1.9)"};
          mossy = smoothstep(0.62, 0.86, worldN.y * 0.8 + n * 0.45) * ${f(moss)};
          float foot = smoothstep(0.9, 0.0, vFoot + (n - 0.5) * 0.9) * ${f(Math.min(1, moss + 0.15))};
          vec3 grown = uMoss * (0.55 + 0.75 * n);
          diffuseColor.rgb = mix(diffuseColor.rgb, uDust * (0.6 + 0.5 * n), foot * 0.6);
          diffuseColor.rgb = mix(diffuseColor.rgb, grown, mossy);
          brass *= 1.0 - max(mossy, foot * 0.6);
        }` : ""}`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        {
          float ink = inkOf(inked);
          float glaze = ${f(gloss)} * smoothstep(0.12, 0.5, ink + ${f(Math.max(0, gloss - 0.55))});
          roughnessFactor = mix(mix(0.92, 0.26, glaze), 0.34, brass);
          roughnessFactor = clamp(roughnessFactor + (0.5 - skin.w) * 0.5 + (0.5 - ink) * 0.12, 0.16, 1.0);
          roughnessFactor = mix(roughnessFactor, 0.97, mossy);
        }`)
      .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>
        metalnessFactor = brass * 0.92;`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        ${fine && (relief || grain) ? `{
          vec2 slope = vec2(0.0);
          #ifdef USE_MAP
            vec2 dU = dFdx(vMapUv), dV = dFdy(vMapUv);
            float h0 = inkOf(inked);
            slope = vec2(inkOf(texture2D(map, vMapUv + dU).rgb) - h0, inkOf(texture2D(map, vMapUv + dV).rgb) - h0) * ${f(relief * 0.6)};
          #endif
          slope += vec2(dFdx(skin.w), dFdy(skin.w)) * 0.1;
          // Bump from screen differences, after Mikkelsen; pressed flat with distance, where a pixel spans too much.
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1);
          vec3 grad = sign(det) * (slope.x * r1 + slope.y * r2) * ${f(0.035 * size)};
          vec3 bent = normalize(max(abs(det), 1e-9) * normal - grad);
          normal = normalize(mix(normal, bent, closeUp * 0.85));
        }` : ""}`)
      .replace("#include <aomap_fragment>", `#include <aomap_fragment>
        {
          // Things sit in the ground, not on it; hollows of the painted relief keep the dark.
          float shade = mix(1.0, 0.5 + 0.5 * smoothstep(0.0, 1.1, vFoot), ${o.instanced || o.fx ? "0.35" : moss ? "1.0" : "0.4"});
          shade *= mix(1.0, 0.7 + 0.6 * skin.z, closeUp * 0.6);
          reflectedLight.indirectDiffuse *= shade;
          reflectedLight.indirectSpecular *= shade;
          ${through ? `
          // Light that comes through from the other side.
          vec3 sunV = (viewMatrix * vec4(uSunD, 0.0)).xyz;
          float behind = pow(saturate(dot(normalize(vViewPosition), -normalize(sunV + normal * 0.45))), 3.0);
          #if NUM_DIR_LIGHTS > 0
            reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[0].color * (behind * 0.55 + 0.05) * ${f(through)};
          #endif` : ""}
        }`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        {
          vec3 c = diffuseColor.rgb;
          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float sat = (mx - mn) / max(mx, 0.001);
          float g = smoothstep(0.34, 0.85, mx) * smoothstep(0.42, 0.8, sat) * (1.0 - mossy) * (1.0 - brass * 0.8);
          totalEmissiveRadiance += c * g * ${(o.glow ?? 0).toFixed(2)};
          float rim = pow(1.0 - max(dot(normalize(vViewPosition), normal), 0.0), 3.0);
          totalEmissiveRadiance += uRimC * rim * ${((o.rim ?? 0.35) * 0.55).toFixed(2)} * (0.35 + 0.65 * smoothstep(-0.4, 0.8, worldN.y));
          totalEmissiveRadiance += c * lamplight(vStyleW, worldN);
          for (int i = 0; i < 3; i++) {
            float d = length(vStyleW - uLit[i].xyz);
            totalEmissiveRadiance += c * vec3(1.0, 0.68, 0.34) * uLit[i].w * 1.1 * exp(-d * d / 900.0);
          }
          ${o.hot ? `{
            float h = uHot.w * smoothstep(0.08, -0.3, vStyleP.z);
            totalEmissiveRadiance += (uHot.rgb * (0.35 + 0.9 * h) + vec3(0.9, 0.7, 0.4) * h * h) * h * (0.55 + 0.6 * mx);
          }` : ""}
          ${inst || o.fx ? `
          vec4 fx = ${inst ? "vFx" : "uFx"};
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55, 0.85, 1.0), fx.y * 0.75);
          roughnessFactor = mix(roughnessFactor, 0.2, fx.y);
          totalEmissiveRadiance += vec3(0.12, 0.35, 0.5) * fx.y;
          totalEmissiveRadiance += vec3(1.0, 0.36, 0.08) * fx.z * (0.35 + rim) * (0.8 + 0.4 * sin(uTime * 22.0 + vStyleW.y * 7.0));
          // A struck body cools like iron: straw, orange, dark red. Ice does not glow.
          float heat = ${inst ? "vHeat" : "fx.w"} * (1.0 - fx.y);
          float near = mix(0.55, 1.0, smoothstep(2.0, 9.0, length(vViewPosition)));
          // The paint goes dark under the glow, or orange on violet would turn pink.
          diffuseColor.rgb *= 1.0 - 0.8 * smoothstep(0.0, 0.6, heat) * near;
          vec3 iron = mix(vec3(0.5, 0.05, 0.02), vec3(1.7, 0.36, 0.02), smoothstep(0.05, 0.5, heat)) + vec3(0.5, 0.75, 0.4) * smoothstep(0.5, 1.0, heat);
          totalEmissiveRadiance = mix(totalEmissiveRadiance, iron * (0.55 + 0.5 * mx), smoothstep(0.0, 0.7, heat) * 0.8 * near);
          totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(1.5, 1.35, 1.2), clamp(fx.x, 0.0, 1.0) * mix(0.28, 0.8, smoothstep(3.0, 14.0, length(vViewPosition))));` : ""}
        }`);
  };
  return mat;
}
