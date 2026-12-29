shader_type canvas_item;
render_mode blend_disabled, unshaded;
uniform int layer = 0;
uniform float size = 1024.0;

  vec2 r2(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
  float r1(vec2 p){ return r2(p + 17.3).x; }
  // Value noise that repeats after n cells.
  float vt(vec2 p, float n){ vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(mix(r1(mod(i, n)), r1(mod(i + vec2(1.0, 0.0), n)), f.x), mix(r1(mod(i + vec2(0.0, 1.0), n)), r1(mod(i + 1.0, n)), f.x), f.y); }
  // The same with its own number of cells along each side.
  float vs(vec2 p, vec2 n){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(r1(mod(i, n)), r1(mod(i + vec2(1.0, 0.0), n)), f.x), mix(r1(mod(i + vec2(0.0, 1.0), n)), r1(mod(i + 1.0, n)), f.x), f.y); }
  float ft(vec2 uv, float n){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += vt(uv * n + float(i) * 3.0, n) * a; n *= 2.0; a *= 0.5; } return s / 0.97; }
  // Distance to the border of a cell, distance to its middle, its number.
  
  vec3 cells(vec2 uv, float n, float loose, out vec2 off){ vec2 p = uv * n, i = floor(p), f = fract(p); vec2 best = vec2(0.0); float m = 9.0; vec2 id = vec2(0.0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)); vec2 r = g + mix(vec2(0.5), r2(mod(i + g, vec2(n))), loose) - f; float d = dot(r, r); if (d < m) { m = d; best = r; id = mod(i + g, n); } }
    float e = 9.0;
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) { vec2 g = vec2(float(x), float(y)); vec2 r = g + mix(vec2(0.5), r2(mod(i + g, vec2(n))), loose) - f; vec2 q = r - best; if (dot(q, q) > 0.0001) e = min(e, dot(0.5 * (best + r), normalize(q))); }
    off = best;
    return vec3(e, sqrt(m), r1(id + 5.0)); }
  // Matted turf: clumps, blades lying every way, and a few pebbles.
  float turf(vec2 uv){ vec2 off;
    float clump = ft(uv, 5.0);
    vec2 w = uv + (vec2(ft(uv + 0.3, 4.0), ft(uv + 0.7, 4.0)) - 0.5) * 0.16;
    float a = 1.0 - abs(vs(vec2(w.x * 46.0, w.y * 9.0), vec2(46.0, 9.0)) * 2.0 - 1.0);
    float b = 1.0 - abs(vs(vec2(w.x * 11.0, w.y * 40.0) + 9.0, vec2(11.0, 40.0)) * 2.0 - 1.0);
    float blades = max(a * a, b * b * 0.9);
    vec3 c = cells(uv, 11.0, 0.95, off);
    float stone = smoothstep(0.02, 0.2, c.x) * step(0.86, c.z) * sqrt(max(0.0, 1.0 - c.y * 1.5));
    return clump * 0.55 + blades * 0.24 * smoothstep(0.25, 0.6, clump + 0.1) + stone * 0.5;
  }
  // Worn flagstones with rounded shoulders and sand between them.
  float path(vec2 uv){ vec2 off;
    vec2 w = uv + (vec2(ft(uv, 6.0), ft(uv + 0.5, 6.0)) - 0.5) * 0.05;
    vec3 c = cells(w, 7.0, 0.72, off);
    float slab = smoothstep(0.0, 0.085, c.x + (ft(uv, 22.0) - 0.5) * 0.06);
    float worn = 0.72 + 0.28 * c.z - 0.12 * ft(uv + c.z, 9.0);
    float chip = smoothstep(0.62, 0.7, ft(uv + c.z * 0.37, 13.0)) * 0.12;
    vec3 g = cells(uv, 30.0, 0.95, off);
    float sand = 0.16 * sqrt(max(0.0, 1.0 - g.y * 1.4)) * step(0.45, g.z) + ft(uv, 40.0) * 0.08;
    return mix(sand, worn - chip + ft(uv, 34.0) * 0.07, slab);
  }
  // Broken rock: big facets, ledges lying across, cracks.
  float rock(vec2 uv){ vec2 off;
    vec2 w = uv + (vec2(ft(uv, 4.0), ft(uv + 0.4, 4.0)) - 0.5) * 0.2;
    // Every facet leans its own way.
    vec3 a = cells(w, 4.0, 0.95, off); float la = dot(off, vec2(cos(a.z * 40.0), sin(a.z * 40.0)));
    vec3 b = cells(w + 0.31, 9.0, 0.95, off); float lb = dot(off, vec2(cos(b.z * 40.0), sin(b.z * 40.0)));
    float facet = 0.2 + a.z * 0.16 + b.z * 0.07 + la * 0.5 + lb * 0.2;
    float q = w.y * 7.0 + ft(uv, 5.0) * 1.6;
    float ledge = fract(q); ledge = smoothstep(0.0, 0.22, ledge) * smoothstep(1.0, 0.72, ledge);
    float crack = mix(1.0, smoothstep(0.0, 0.045, a.x), smoothstep(0.45, 0.6, ft(uv + 0.2, 3.0)));
    return (facet + ledge * 0.3 + ft(uv, 14.0) * 0.26) * mix(0.5, 1.0, crack) + 0.05;
  }
  // The skin of things: pores, hairline scratches and worn patches.
  float grain(vec2 uv){ vec2 off;
    float s = 0.0;
    s += smoothstep(0.93, 1.0, 1.0 - abs(vt(vec2(uv.x * 6.0 + uv.y * 24.0, uv.y * 6.0 - uv.x * 24.0), 6.0) * 2.0 - 1.0)) * smoothstep(0.5, 0.7, vt(uv * 7.0, 7.0));
    s += smoothstep(0.94, 1.0, 1.0 - abs(vt(vec2(uv.x * 30.0 - uv.y * 10.0, uv.y * 10.0 + uv.x * 10.0) + 4.0, 10.0) * 2.0 - 1.0)) * smoothstep(0.5, 0.7, vt(uv * 9.0 + 3.0, 9.0));
    vec3 c = cells(uv, 44.0, 0.95, off);
    float pore = (1.0 - smoothstep(0.0, 0.34, c.y)) * step(0.72, c.z);
    return clamp(0.5 + (ft(uv, 9.0) - 0.5) * 0.6 + (ft(uv, 48.0) - 0.5) * 0.3 - s * 0.22 - pore * 0.24, 0.0, 1.0);
  }
float height(vec2 uv){ return layer == 0 ? turf(uv) : layer == 1 ? path(uv) : layer == 2 ? rock(uv) : grain(uv); }
void fragment(){
  vec2 u = UV;
  if (layer == 4) {
    vec2 off;
    vec2 w = u + (vec2(ft(u, 3.0), ft(u + 0.5, 3.0)) - 0.5) * 0.35;
    float billow = 0.0, a = 0.5, n = 4.0;
    for (int i = 0; i < 4; i++) { billow += abs(vt(u * n + 7.0, n) * 2.0 - 1.0) * a; n *= 2.0; a *= 0.5; }
    vec3 c = cells(w, 5.0, 0.95, off);
    COLOR = vec4(ft(u, 4.0), ft(w, 5.0), 1.0 - billow, 0.02 + 0.98 * smoothstep(0.07, 0.0, c.x));
  } else {
    // Шаг прежний, в долях плитки: рельеф получается тем же, а точек вчетверо больше.
    float e = 1.0 / 512.0;
    float h = height(u), x0 = height(u - vec2(e, 0.0)), x1 = height(u + vec2(e, 0.0)), y0 = height(u - vec2(0.0, e)), y1 = height(u + vec2(0.0, e));
    float w = 7.0;
    float wide = (height(u + vec2(w, 0.0) * e) + height(u - vec2(w, 0.0) * e) + height(u + vec2(0.0, w) * e) + height(u - vec2(0.0, w) * e)
      + height(u + vec2(w, w) * e * 0.7) + height(u - vec2(w, w) * e * 0.7) + height(u + vec2(-w, w) * e * 0.7) + height(u + vec2(w, -w) * e * 0.7)) / 8.0;
    float steep = layer == 3 ? 5.0 : 9.0;
    vec2 slope = clamp(vec2(x0 - x1, y0 - y1) * steep, vec2(-1.0), vec2(1.0));
    COLOR = vec4(slope * 0.5 + 0.5, clamp(0.5 + (h - wide) * 2.6, 0.0, 1.0), clamp(h, 0.0, 1.0));
  }
}
