// Из чего сделана вещь: перенос stylize() из src/game/render/materials.ts.
// Крашеные цвета говорят, где металл, где глазурь и где горит лампа.
#include "common.gdshaderinc"
uniform sampler2D map : source_color, filter_linear_mipmap_anisotropic;
uniform vec4 tint : source_color = vec4(1.0);
uniform vec3 rim_color; uniform vec3 moss_color; uniform vec3 dust_color;
uniform float metal = 0.0;
uniform float gloss = 0.2;
uniform float relief = 0.7;
uniform float grain = 0.5;
uniform float moss = 0.0;
uniform float through = 0.0;
uniform float glow = 0.0;
uniform float rim = 0.35;
uniform float size = 1.0;
varying vec3 sw;
varying vec3 sp;
varying vec3 sn;
varying float foot;

float ink_of(vec3 c) { return dot(c, vec3(0.35, 0.5, 0.15)); }

void style(vec3 base, vec2 uv, vec3 vertex, vec3 view, mat4 inv_view, vec4 fx, inout vec3 normal,
		out vec3 albedo, out float metallic, out float roughness, out float ao, out vec3 emission) {
	vec3 inked = base;
	vec3 c = base;
	float close_up = smoothstep(34.0, 6.0, length(vertex));
	vec3 world_n = normalize((inv_view * vec4(normal, 0.0)).xyz);
	vec3 an = abs(sn);
	vec2 q = an.y > max(an.x, an.z) ? sp.xz : an.x > an.z ? sp.zy : sp.xy;
	vec4 skin = mix(vec4(0.5), texture(surf, vec3(q * 0.9 / pow(size, 0.7), 3.0)), grain);
	c *= mix(1.0, 0.72 + 0.56 * skin.w, close_up * 0.8);
	float brass = metal * smoothstep(0.03, 0.16, inked.r - inked.b) * smoothstep(-0.02, 0.05, inked.g - inked.b)
		* smoothstep(0.3, 0.55, (inked.r - inked.b) / max(inked.r, 0.001)) * (1.0 - smoothstep(0.3, 0.6, inked.g));
	float mossy = 0.0;
	if (moss > 0.0) {
		float n = texture(surf, vec3(sw.xz * 0.23 + sw.y * 0.17, 0.0)).w;
		mossy = smoothstep(0.62, 0.86, world_n.y * 0.8 + n * 0.45) * moss;
		float low = smoothstep(0.9, 0.0, foot + (n - 0.5) * 0.9) * min(1.0, moss + 0.15);
		c = mix(c, dust_color * (0.6 + 0.5 * n), low * 0.6);
		c = mix(c, moss_color * (0.55 + 0.75 * n), mossy);
		brass *= 1.0 - max(mossy, low * 0.6);
	}
	float ink = ink_of(inked);
	float glaze = gloss * smoothstep(0.12, 0.5, ink + max(0.0, gloss - 0.55));
	roughness = mix(mix(0.92, 0.26, glaze), 0.34, brass);
	roughness = clamp(roughness + (0.5 - skin.w) * 0.5 + (0.5 - ink) * 0.12, 0.12, 1.0);
	roughness = mix(roughness, 0.97, mossy);
	metallic = brass * 0.92;

	vec2 slope = vec2(dFdx(skin.w), dFdy(skin.w)) * 0.1;
	slope += vec2(ink_of(texture(map, uv + dFdx(uv)).rgb) - ink, ink_of(texture(map, uv + dFdy(uv)).rgb) - ink) * relief * 0.6;
	vec3 sx = dFdx(vertex), sy = dFdy(vertex);
	vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
	float det = dot(sx, r1);
	vec3 grad = sign(det) * (slope.x * r1 + slope.y * r2) * 0.035 * size;
	normal = normalize(mix(normal, normalize(max(abs(det), 1e-9) * normal - grad), close_up * 0.85));

	ao = mix(1.0, 0.5 + 0.5 * smoothstep(0.0, 1.1, foot), moss > 0.0 ? 1.0 : 0.4) * mix(1.0, 0.7 + 0.6 * skin.z, close_up * 0.6);
	float mx = max(c.r, max(c.g, c.b));
	float mn = min(c.r, min(c.g, c.b));
	float g = smoothstep(0.34, 0.85, mx) * smoothstep(0.42, 0.8, (mx - mn) / max(mx, 0.001)) * (1.0 - mossy) * (1.0 - brass * 0.8);
	emission = c * g * glow;
	float edge = pow(1.0 - max(dot(view, normal), 0.0), 3.0);
	emission += rim_color * edge * rim * 0.3 * (0.35 + 0.65 * smoothstep(-0.4, 0.8, world_n.y));
	emission += c * litglow(sw, 900.0) * 0.6;
	// fx: вспышка от попадания, иней, огонь.
	c = mix(c, vec3(0.55, 0.85, 1.0), fx.y * 0.75);
	emission += vec3(0.12, 0.35, 0.5) * fx.y;
	emission += vec3(1.0, 0.36, 0.08) * fx.z * (0.35 + edge) * (0.8 + 0.4 * sin(TIME * 22.0 + sw.y * 7.0));
	emission = mix(emission, vec3(1.5, 1.35, 1.2), clamp(fx.x, 0.0, 1.0) * mix(0.28, 0.8, smoothstep(3.0, 14.0, length(vertex))));
	albedo = c;
}
