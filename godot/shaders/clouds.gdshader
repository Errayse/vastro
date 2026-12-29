shader_type spatial;
render_mode unshaded, cull_disabled, fog_disabled, shadows_disabled;
uniform vec3 a; uniform vec3 b;
varying vec3 w;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
	return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 p) { float s = 0.0, k = 0.5; for (int i = 0; i < 5; i++) { s += vn(p) * k; p = p * 2.03 + 11.7; k *= 0.5; } return s; }
void vertex() { w = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
void fragment() {
	vec2 p = w.xz * 0.012;
	float n = fbm(p + vec2(TIME * 0.012, TIME * 0.006) + fbm(p * 1.8 - TIME * 0.01) * 0.9);
	float d = length(w.xz - CAMERA_POSITION_WORLD.xz);
	vec3 c = mix(a * 0.75, b * 1.05, smoothstep(0.3, 0.75, n));
	ALBEDO = mix(c, a, smoothstep(150.0, 480.0, d));
	ALPHA = mix(0.75, 1.0, smoothstep(0.3, 0.6, n));
}
