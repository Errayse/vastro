import * as THREE from "three";

/**
 * Every surface texture of the game is drawn here by the video card when the game starts, so there is nothing to download
 * and nobody else's picture in it. One array: xy = slope, z = cavity (0 in a crack, 1 on top), w = height.
 */
export const SURF = { turf: 0, path: 1, rock: 2, grain: 3, tiles: 4, glaze: 5 } as const;
const LAYERS = 6;
const SIZE = 512;

const TILED = `
  vec2 r2(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
  float r1(vec2 p){ return r2(p + 17.3).x; }
  // Value noise that repeats after n cells.
  float vt(vec2 p, float n){ vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(mix(r1(mod(i, n)), r1(mod(i + vec2(1, 0), n)), f.x), mix(r1(mod(i + vec2(0, 1), n)), r1(mod(i + 1.0, n)), f.x), f.y); }
  // The same with its own number of cells along each side.
  float vs(vec2 p, vec2 n){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(r1(mod(i, n)), r1(mod(i + vec2(1, 0), n)), f.x), mix(r1(mod(i + vec2(0, 1), n)), r1(mod(i + 1.0, n)), f.x), f.y); }
  float ft(vec2 uv, float n){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += vt(uv * n + float(i) * 3.0, n) * a; n *= 2.0; a *= 0.5; } return s / 0.97; }
  // Distance to the border of a cell, distance to its middle, its number.
  vec2 off;
  vec3 cells(vec2 uv, float n, float loose){ vec2 p = uv * n, i = floor(p), f = fract(p); vec2 best = vec2(0.0); float m = 9.0; vec2 id = vec2(0.0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y); vec2 r = g + mix(vec2(0.5), r2(mod(i + g, n)), loose) - f; float d = dot(r, r); if (d < m) { m = d; best = r; id = mod(i + g, n); } }
    float e = 9.0;
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) { vec2 g = vec2(x, y); vec2 r = g + mix(vec2(0.5), r2(mod(i + g, n)), loose) - f; vec2 q = r - best; if (dot(q, q) > 0.0001) e = min(e, dot(0.5 * (best + r), normalize(q))); }
    off = best;
    return vec3(e, sqrt(m), r1(id + 5.0)); }`;

const LOOKS = `
  // Matted turf: clumps, blades lying every way, and a few pebbles.
  float turf(vec2 uv){
    float clump = ft(uv, 5.0);
    vec2 w = uv + (vec2(ft(uv + 0.3, 4.0), ft(uv + 0.7, 4.0)) - 0.5) * 0.16;
    float a = 1.0 - abs(vs(vec2(w.x * 46.0, w.y * 9.0), vec2(46.0, 9.0)) * 2.0 - 1.0);
    float b = 1.0 - abs(vs(vec2(w.x * 11.0, w.y * 40.0) + 9.0, vec2(11.0, 40.0)) * 2.0 - 1.0);
    float blades = max(a * a, b * b * 0.9);
    vec3 c = cells(uv, 11.0, 0.95);
    float stone = smoothstep(0.02, 0.2, c.x) * step(0.86, c.z) * sqrt(max(0.0, 1.0 - c.y * 1.5));
    return clump * 0.55 + blades * 0.24 * smoothstep(0.25, 0.6, clump + 0.1) + stone * 0.5;
  }
  // Worn flagstones with rounded shoulders and sand between them.
  float path(vec2 uv){
    vec2 w = uv + (vec2(ft(uv, 6.0), ft(uv + 0.5, 6.0)) - 0.5) * 0.05;
    vec3 c = cells(w, 7.0, 0.72);
    float slab = smoothstep(0.0, 0.085, c.x + (ft(uv, 22.0) - 0.5) * 0.06);
    float worn = 0.72 + 0.28 * c.z - 0.12 * ft(uv + c.z, 9.0);
    float chip = smoothstep(0.62, 0.7, ft(uv + c.z * 0.37, 13.0)) * 0.12;
    vec3 g = cells(uv, 30.0, 0.95);
    float sand = 0.16 * sqrt(max(0.0, 1.0 - g.y * 1.4)) * step(0.45, g.z) + ft(uv, 40.0) * 0.08;
    return mix(sand, worn - chip + ft(uv, 34.0) * 0.07, slab);
  }
  // Laid by a clockmaster: eight-sided plates with small squares between them, a ring cut into every plate, strips of brass in the joints.
  float tiles(vec2 uv){
    vec2 p = uv * 5.0; vec2 q = abs(fract(p) - 0.5); vec2 id = mod(floor(p), 5.0);
    float cut = 0.71 - q.x - q.y;
    float plate = min(0.5 - max(q.x, q.y), cut * 0.7071);
    vec2 corner = mod(floor(p + 0.5), 5.0);
    float own = cut > 0.0 ? r1(id + 3.0) : r1(corner + 11.0);
    float edge = cut > 0.0 ? plate : -cut * 0.7071;
    float slab = smoothstep(0.02, 0.055, edge + (ft(uv, 24.0) - 0.5) * 0.012);
    float r = length(fract(p) - 0.5);
    float groove = (1.0 - smoothstep(0.008, 0.022, abs(r - 0.3))) * step(0.0, cut) * step(0.35, own);
    float spokes = (1.0 - smoothstep(0.006, 0.02, min(q.x, q.y))) * step(r, 0.29) * step(0.75, own);
    float chip = smoothstep(0.64, 0.7, ft(uv + own * 0.37, 12.0)) * 0.16;
    return mix(0.2 + ft(uv, 40.0) * 0.03, 0.74 + own * 0.16 - max(groove, spokes) * 0.2 - chip + (ft(uv, 30.0) - 0.5) * 0.1, slab);
  }
  // Glazed plates as big as doors, a web of hairline cracks in the glaze, and old breaks mended with gold.
  float glaze(vec2 uv){
    vec2 w = uv + (vec2(ft(uv, 3.0), ft(uv + 0.5, 3.0)) - 0.5) * 0.12;
    vec3 c = cells(w, 4.0, 0.9);
    float slab = smoothstep(0.0, 0.05, c.x);
    vec3 h = cells(w + 0.17, 17.0, 0.9);
    float hair = (1.0 - smoothstep(0.0, 0.045, h.x)) * smoothstep(0.4, 0.6, ft(uv + 0.6, 4.0));
    float sag = (1.0 - c.y) * 0.12;
    return mix(0.2, 0.72 + c.z * 0.12 + sag - hair * 0.16 + (ft(uv, 7.0) - 0.5) * 0.12, slab);
  }
  // Broken rock: big facets, ledges lying across, cracks.
  float rock(vec2 uv){
    vec2 w = uv + (vec2(ft(uv, 4.0), ft(uv + 0.4, 4.0)) - 0.5) * 0.2;
    // Every facet leans its own way.
    vec3 a = cells(w, 4.0, 0.95); float la = dot(off, vec2(cos(a.z * 40.0), sin(a.z * 40.0)));
    vec3 b = cells(w + 0.31, 9.0, 0.95); float lb = dot(off, vec2(cos(b.z * 40.0), sin(b.z * 40.0)));
    float facet = 0.2 + a.z * 0.16 + b.z * 0.07 + la * 0.5 + lb * 0.2;
    float q = w.y * 7.0 + ft(uv, 5.0) * 1.6;
    float ledge = fract(q); ledge = smoothstep(0.0, 0.22, ledge) * smoothstep(1.0, 0.72, ledge);
    float crack = mix(1.0, smoothstep(0.0, 0.045, a.x), smoothstep(0.45, 0.6, ft(uv + 0.2, 3.0)));
    return (facet + ledge * 0.3 + ft(uv, 14.0) * 0.26) * mix(0.5, 1.0, crack) + 0.05;
  }
  // The skin of things: pores, hairline scratches and worn patches.
  float grain(vec2 uv){
    float s = 0.0;
    s += smoothstep(0.93, 1.0, 1.0 - abs(vt(vec2(uv.x * 6.0 + uv.y * 24.0, uv.y * 6.0 - uv.x * 24.0), 6.0) * 2.0 - 1.0)) * smoothstep(0.5, 0.7, vt(uv * 7.0, 7.0));
    s += smoothstep(0.94, 1.0, 1.0 - abs(vt(vec2(uv.x * 30.0 - uv.y * 10.0, uv.y * 10.0 + uv.x * 10.0) + 4.0, 10.0) * 2.0 - 1.0)) * smoothstep(0.5, 0.7, vt(uv * 9.0 + 3.0, 9.0));
    vec3 c = cells(uv, 44.0, 0.95);
    float pore = (1.0 - smoothstep(0.0, 0.34, c.y)) * step(0.72, c.z);
    return clamp(0.5 + (ft(uv, 9.0) - 0.5) * 0.6 + (ft(uv, 48.0) - 0.5) * 0.3 - s * 0.22 - pore * 0.24, 0.0, 1.0);
  }`;

const FRAG = `precision highp float; varying vec2 vU; uniform float uLayer;
  ${TILED} ${LOOKS}
  float height(vec2 uv){ return uLayer < 0.5 ? turf(uv) : uLayer < 1.5 ? path(uv) : uLayer < 2.5 ? rock(uv) : uLayer < 3.5 ? grain(uv) : uLayer < 4.5 ? tiles(uv) : glaze(uv); }
  void main(){
    float e = 1.0 / ${SIZE}.0;
    float h = height(vU), x0 = height(vU - vec2(e, 0.0)), x1 = height(vU + vec2(e, 0.0)), y0 = height(vU - vec2(0.0, e)), y1 = height(vU + vec2(0.0, e));
    float w = 7.0;
    float wide = (height(vU + vec2(w, 0.0) * e) + height(vU - vec2(w, 0.0) * e) + height(vU + vec2(0.0, w) * e) + height(vU - vec2(0.0, w) * e)
      + height(vU + vec2(w, w) * e * 0.7) + height(vU - vec2(w, w) * e * 0.7) + height(vU + vec2(-w, w) * e * 0.7) + height(vU + vec2(w, -w) * e * 0.7)) / 8.0;
    float steep = uLayer > 2.5 && uLayer < 3.5 ? 5.0 : 9.0;
    vec2 slope = clamp(vec2(x0 - x1, y0 - y1) * steep, -1.0, 1.0);
    gl_FragColor = vec4(slope * 0.5 + 0.5, clamp(0.5 + (h - wide) * 2.6, 0.0, 1.0), clamp(h, 0.0, 1.0));
  }`;

/** Tiled noise for effects: xyz = three unlike clouds, w = cracks. */
const MIST = `precision highp float; varying vec2 vU; ${TILED}
  void main(){
    vec2 w = vU + (vec2(ft(vU, 3.0), ft(vU + 0.5, 3.0)) - 0.5) * 0.35;
    float billow = 0.0, a = 0.5, n = 4.0; for (int i = 0; i < 4; i++) { billow += abs(vt(vU * n + 7.0, n) * 2.0 - 1.0) * a; n *= 2.0; a *= 0.5; }
    vec3 c = cells(w, 5.0, 0.95);
    gl_FragColor = vec4(ft(vU, 4.0), ft(w, 5.0), 1.0 - billow, smoothstep(0.07, 0.0, c.x));
  }`;

function drawn(size: number, layers: number) {
  const t = layers > 1 ? new THREE.WebGLArrayRenderTarget(size, size, layers, { depthBuffer: false }) : new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
  const x = t.texture;
  x.wrapS = x.wrapT = THREE.RepeatWrapping;
  x.magFilter = THREE.LinearFilter;
  x.minFilter = THREE.LinearMipmapLinearFilter;
  x.generateMipmaps = true;
  return t;
}

let surf: THREE.WebGLRenderTarget | null = null;
let mist: THREE.WebGLRenderTarget | null = null;
let pmrem: THREE.PMREMGenerator | null = null;
/** Shared by every material that shows a surface; filled by `drawSurfaces`. */
export const surfaces = { uSurf: { value: null as THREE.Texture | null }, uMist: { value: null as THREE.Texture | null }, /** Small relief and pores; the low quality goes without. */ detail: true };

/** Draws the textures once. Must run before the first frame. */
export function drawSurfaces(renderer: THREE.WebGLRenderer) {
  surf = drawn(SIZE, LAYERS);
  mist = drawn(256, 1);
  surf.texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const scene = new THREE.Scene();
  const cam = new THREE.Camera();
  const vertexShader = "varying vec2 vU; void main(){ vU = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
  const pen = (fragmentShader: string) => new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: { uLayer: { value: 0 } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
  const ground = pen(FRAG);
  const cloud = pen(MIST);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), ground);
  quad.frustumCulled = false;
  scene.add(quad);
  for (let i = 0; i < LAYERS; i++) {
    ground.uniforms.uLayer.value = i;
    renderer.setRenderTarget(surf, i);
    renderer.render(scene, cam);
  }
  quad.material = cloud;
  renderer.setRenderTarget(mist);
  renderer.render(scene, cam);
  renderer.setRenderTarget(null);
  quad.geometry.dispose();
  ground.dispose();
  cloud.dispose();
  surfaces.uSurf.value = surf.texture;
  surfaces.uMist.value = mist.texture;
  pmrem = new THREE.PMREMGenerator(renderer);
}

export function disposeSurfaces() {
  surf?.dispose();
  mist?.dispose();
  pmrem?.dispose();
  surf = mist = pmrem = null;
  surfaces.uSurf.value = surfaces.uMist.value = null;
}

export interface Air {
  top: number;
  mid: number;
  low: number;
  ground: number;
  star: number;
  sun: THREE.Vector3;
}

/** Soft light and reflections of a sky with these colours: what lies in the shade is lit by it. */
export function skyLight(a: Air): THREE.WebGLRenderTarget | null {
  if (!pmrem) return null;
  const c = (n: number) => ({ value: new THREE.Color(n) });
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, toneMapped: false,
    uniforms: { top: c(a.top), mid: c(a.mid), low: c(a.low), ground: c(a.ground), star: c(a.star), uSun: { value: a.sun } },
    vertexShader: "varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `varying vec3 vD; uniform vec3 top, mid, low, ground, star, uSun;
      void main(){ vec3 d = normalize(vD);
        vec3 c = mix(low, mid, smoothstep(0.02, 0.35, d.y)); c = mix(c, top, smoothstep(0.3, 0.9, d.y)); c = mix(ground, c, smoothstep(-0.12, 0.06, d.y));
        // A big soft lamp where the star hangs, and a cold one across from it: metal needs something to mirror.
        float s = max(dot(d, uSun), 0.0);
        c += star * (pow(s, 5.0) * 0.9 + smoothstep(0.93, 0.97, s) * 5.0);
        float b = max(dot(d, normalize(vec3(-uSun.x, 0.5, -uSun.z))), 0.0);
        c += mid * smoothstep(0.86, 0.95, b) * 2.2;
        gl_FragColor = vec4(c, 1.0); }`,
  });
  const scene = new THREE.Scene();
  const ball = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 20), mat);
  scene.add(ball);
  const t = pmrem.fromScene(scene, 0.02, 0.1, 50);
  ball.geometry.dispose();
  mat.dispose();
  return t;
}
