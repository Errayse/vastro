shader_type spatial;
render_mode diffuse_lambert_wrap, specular_schlick_ggx;
#include "common.gdshaderinc"
// Земля, дороги и скалы: перенос groundMaterial() из src/game/render/env.ts.
uniform vec3 gA; uniform vec3 gB; uniform vec3 dirt; uniform vec3 rockA; uniform vec3 rockB; uniform vec3 vein;
uniform vec3 spots[5];
uniform float shore = -999.0;
varying vec3 w;
varying vec3 wn;
varying float trail;

void vertex() {
	w = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	wn = normalize(mat3(MODEL_MATRIX) * NORMAL);
	trail = UV2.x;
}
vec3 meadow(vec2 p, float fine) {
	float big = tn(p * 0.045) * 0.6 + tn(p * 0.13) * 0.4;
	return mix(gA, gB, clamp(big * 0.95 + fine * 0.3 - 0.18, 0.0, 1.0));
}
void fragment() {
	vec3 n = normalize(wn);
	float fine = tn(w.xz * 1.7) * 0.5 + tn(w.xz * 4.3) * 0.5;
	vec4 turf = texture(surf, vec3(w.xz * 0.21, 0.0));
	// Тот же дёрн, повёрнутый и растянутый, чтобы плитка не повторялась.
	vec4 turf2 = texture(surf, vec3(mat2(vec2(0.8, 0.6), vec2(-0.6, 0.8)) * w.xz * 0.083, 0.0));
	vec4 slab = texture(surf, vec3(w.xz * 0.17, 1.0));
	vec3 side = pow(abs(n), vec3(4.0));
	side /= side.x + side.y + side.z;
	float bend = (tn(w.xz * 0.07) - 0.5) * 2.0;
	vec4 rx = texture(surf, vec3(w.zy * 0.085 + bend * 0.1, 2.0));
	vec4 rz = texture(surf, vec3(w.xy * 0.085 + bend * 0.1, 2.0));
	vec4 ry = texture(surf, vec3(w.xz * 0.085, 2.0));
	vec4 crag = rx * side.x + rz * side.z + ry * side.y;
	// Мелкая фактура, видная вблизи: в текущей игре на земле её нет.
	float near = smoothstep(16.0, 2.0, length(VERTEX));
	vec4 pores = texture(surf, vec3(w.xz * 0.9 + w.y * 0.37, 3.0));

	vec3 grass = meadow(w.xz, turf.w * 0.6 + turf2.w * 0.4);
	grass *= 0.62 + 0.42 * turf.z + 0.34 * turf2.w;
	float bald = smoothstep(0.56, 0.74, tn(w.xz * 0.09 + 31.0) * 0.6 + tn(w.xz * 0.37) * 0.25 + (1.0 - turf.w) * 0.25);
	grass = mix(grass, dirt * (0.42 + 0.5 * turf.w), bald * 0.7);
	float bed = w.y * 0.42 + tn(w.xz * 0.05) * 2.6;
	float layers = tn(vec2(bed * 2.1, (w.x + w.z) * 0.03));
	vec3 rock = mix(rockA, rockB, smoothstep(0.2, 0.9, layers * 0.7 + crag.w * 0.45));
	rock *= 0.5 + 0.75 * crag.z;
	float seam = smoothstep(0.052, 0.012, abs(fract(bed * 0.5) - 0.5)) * smoothstep(0.35, 0.7, tn(w.xz * 0.21 + 5.0)) * smoothstep(0.75, 0.5, crag.z);
	rock = mix(rock, vein, seam * 0.75);
	float flatness = smoothstep(0.70, 0.86, n.y + (turf.w - crag.w) * 0.16 + (fine - 0.5) * 0.06);
	float path = smoothstep(0.2, 0.62, trail + (fine - 0.5) * 0.4);
	float ring = 0.0;
	for (int i = 0; i < 5; i++) {
		float d = length(w.xz - spots[i].xy);
		float r = spots[i].z;
		path = max(path, smoothstep(r + 1.5, r - 3.0, d + (fine - 0.5) * 3.0));
		ring = max(ring, smoothstep(0.35, 0.05, abs(d - r * 0.93)) + smoothstep(0.22, 0.05, abs(d - r * 0.55)));
	}
	float stones = smoothstep(-0.12, 0.12, slab.w - turf.w * 0.7 - 0.95 + path * 1.35);
	vec3 tile = dirt * (0.62 + 0.4 * slab.w) * (0.74 + 0.32 * slab.z) * (0.82 + 0.34 * fine);
	tile = mix(tile, mix(gA, dirt, 0.35) * 0.75, (1.0 - smoothstep(0.1, 0.4, slab.w)) * (0.45 + 0.5 * smoothstep(0.35, 0.65, tn(w.xz * 0.24))));
	vec3 c = mix(rock, mix(grass, tile, stones), flatness);
	c = mix(c, rockB * 1.15, ring * 0.55 * flatness * smoothstep(0.2, 0.5, slab.w));
	c *= mix(1.0, 0.72 + 0.56 * pores.w, near * 0.7);

	// Берег после отлива мокрый. Лужи держатся в низинах дорожек и отражают звезду, фонари и небо.
	float wet = smoothstep(0.9, -0.3, w.y - shore + (fine - 0.5) * 1.2);
	float low = smoothstep(0.52, 0.3, mix(turf.w, slab.w, stones));
	float rain = smoothstep(0.58, 0.72, tn(w.xz * 0.11 + 3.0) * 0.7 + tn(w.xz * 0.31) * 0.3) * path * step(-900.0, shore);
	float pool = max(wet * low, rain * smoothstep(0.62, 0.3, slab.w)) * smoothstep(0.86, 0.97, n.y);
	float damp = max(wet, rain * 0.75);
	c *= mix(1.0, 0.55, damp);

	float rough = mix(mix(0.72, 0.98, 1.0 - crag.z), mix(0.95, mix(0.96, 0.58, slab.w), stones), flatness);
	ALBEDO = c;
	ROUGHNESS = mix(mix(rough, rough * 0.5, damp), 0.04, pool);
	SPECULAR = mix(0.4, 0.6, pool);

	vec2 t = mix((turf.xy + turf2.xy - 1.0) * 0.9, (slab.xy - 0.5) * 1.5, stones) + (pores.xy - 0.5) * 0.5 * near;
	t *= 1.0 - pool;
	vec3 up = vec3(n.x + t.x, n.y, n.z + t.y);
	vec2 a = (rx.xy - 0.5) * 2.0, b = (rz.xy - 0.5) * 2.0, d = (ry.xy - 0.5) * 2.0;
	vec3 cliff = n + vec3(0.0, a.y, a.x) * side.x + vec3(b.x, b.y, 0.0) * side.z + vec3(d.x, 0.0, d.y) * side.y;
	vec3 bent = mix(mix(cliff, up, flatness), vec3(0.0, 1.0, 0.0), pool);
	NORMAL = normalize((VIEW_MATRIX * vec4(normalize(bent), 0.0)).xyz);
	AO = min(1.0, mix(mix(0.35, 1.0, smoothstep(0.1, 0.55, crag.z)), mix(0.55 + 0.9 * turf.z, mix(0.6, 1.0, smoothstep(0.1, 0.5, slab.w)), stones), flatness));
	EMISSION = c * litglow(w, 1100.0) * 0.55;
}
