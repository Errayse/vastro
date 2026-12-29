shader_type spatial;
render_mode cull_disabled, depth_draw_never, shadows_disabled;
// Прилив: перенос src/game/render/water.ts. Здесь вода преломляет дно и отражает небо по-настоящему.
uniform sampler2D ground : filter_linear, repeat_disable;
uniform sampler2D mist : filter_linear_mipmap, repeat_enable;
uniform sampler2D screen : hint_screen_texture, filter_linear_mipmap, repeat_disable;
uniform float half_size; uniform vec3 deep_c; uniform vec3 shoal; uniform vec3 sky_c;
varying vec3 w;
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
	return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
float wave(vec2 p, float t) { return n2(p * 0.22 + t * 0.16) + 0.5 * n2(p * 0.55 - vec2(t * 0.3, t * 0.11)) + 0.22 * n2(p * 1.6 + t * 0.6); }
void vertex() { w = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
void fragment() {
	vec2 uv = (w.xz + half_size) / (2.0 * half_size);
	float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
	float deep = w.y - mix(-60.0, texture(ground, uv).r, inside);
	float k = wave(w.xz, TIME);
	vec3 n = normalize(vec3(k - wave(w.xz + vec2(0.35, 0.0), TIME), 0.9, k - wave(w.xz + vec2(0.0, 0.35), TIME)));
	float clear = exp(-max(deep, 0.0) * 0.55);
	vec3 floor_c = textureLod(screen, SCREEN_UV + n.xz * 0.035 * smoothstep(0.0, 1.0, deep), (1.0 - clear) * 3.0).rgb;
	vec3 c = mix(shoal * 0.3, deep_c, smoothstep(0.0, 3.2, deep));
	float band = sin(deep * 7.0 - TIME * 1.7 + k * 5.0);
	float lace = texture(mist, w.xz * 0.21 + n.xz * 0.05 + TIME * 0.012).w, net = texture(mist, w.xz * 0.09 - TIME * 0.01).z;
	float thick = (1.0 - smoothstep(0.0, 0.5, deep)) * 1.1 + (1.0 - smoothstep(0.2, 1.7, deep)) * smoothstep(0.35, 0.95, band) * 0.75;
	float foam = smoothstep(0.62, 0.78, thick * 0.75 + net * 0.35 + lace * 0.3) * inside * smoothstep(0.0, 0.12, thick);
	float caustic = pow(1.0 - abs(texture(mist, w.xz * 0.11 + TIME * 0.02).x - texture(mist, w.xz * 0.13 - TIME * 0.017).y), 14.0);
	ALBEDO = mix(c, mix(vec3(0.92, 1.0, 0.97), sky_c, 0.35), foam);
	EMISSION = floor_c * clear * (1.0 - foam) + shoal * caustic * (1.0 - smoothstep(0.3, 3.0, deep)) * inside * 0.2;
	ALBEDO *= 1.0 - clear * (1.0 - foam);
	NORMAL = normalize((VIEW_MATRIX * vec4(n * (FRONT_FACING ? 1.0 : -1.0), 0.0)).xyz);
	ROUGHNESS = mix(0.05, 0.7, foam);
	SPECULAR = 0.6;
	ALPHA = 1.0;
	// Из-под воды поверхность лишь подкрашивает то, что за ней: иначе всё над головой чернеет.
	if (!FRONT_FACING) {
		ALBEDO = vec3(0.0);
		EMISSION = shoal * (0.12 + caustic * 0.5);
		ROUGHNESS = 1.0;
		SPECULAR = 0.0;
		ALPHA = 0.22 + caustic * 0.3;
	}
}
