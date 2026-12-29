shader_type spatial;
render_mode world_vertex_coords, cull_disabled, diffuse_lambert_wrap, specular_disabled;
#include "common.gdshaderinc"
uniform vec3 gA; uniform vec3 gB; uniform vec3 tip;
uniform vec3 viewer;
uniform float reach = 60.0;
varying float vh;
varying flat vec3 org;

void vertex() {
	org = MODEL_MATRIX[3].xyz;
	float sc = 1.0 - smoothstep(reach * 0.6, reach, distance(org.xz, viewer.xz));
	float hh = (VERTEX.y - org.y) / length(MODEL_MATRIX[1].xyz);
	vh = hh;
	vec3 p = vec3(VERTEX.x, org.y + (VERTEX.y - org.y) * sc, VERTEX.z);
	float gust = tn(org.xz * 0.06 + TIME * 0.5);
	p.x += (sin(TIME * 2.1 + org.x * 0.6 + org.z * 0.3) * 0.1 + gust * 0.32) * hh * sc;
	p.z += cos(TIME * 1.7 + org.z * 0.6) * 0.1 * hh * sc;
	// Трава расступается под ногами.
	vec2 away = org.xz - viewer.xz;
	float press = smoothstep(1.5, 0.2, length(away)) * step(abs(org.y - viewer.y), 1.5);
	p.xz += normalize(away + 0.001) * press * hh * 0.8;
	p.y -= press * 0.6 * hh * sc;
	VERTEX = p;
}
void fragment() {
	float big = tn(org.xz * 0.045) * 0.6 + tn(org.xz * 0.13) * 0.4;
	float own = fract(sin(dot(org.xz, vec2(12.9898, 78.233))) * 43758.5453);
	vec3 g = mix(gA, gB, clamp(big * 0.95 + (own - 0.5) * 0.3 + 0.02, 0.0, 1.0));
	ALBEDO = mix(g * 0.5, mix(g, tip, 0.2 + 0.35 * own), smoothstep(0.02, 0.6, vh));
	// Обе стороны травинки освещены одинаково, иначе половина поля чёрная.
	NORMAL = FRONT_FACING ? NORMAL : -NORMAL;
	ROUGHNESS = 0.9;
	AO = 0.35 + 0.65 * smoothstep(0.0, 0.4, vh);
	BACKLIGHT = ALBEDO * smoothstep(0.1, 0.6, vh) * 0.7;
	EMISSION = tip * smoothstep(0.4, 0.8, vh) * 0.02 + ALBEDO * litglow(org, 1100.0) * 0.55;
}
