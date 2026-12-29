shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, depth_test_disabled, cull_disabled, shadows_disabled, fog_disabled;
// Звезда выстрела сзади и два языка вдоль ствола. UV2.x: язык ли это.
uniform float zoom = 1.0;
uniform vec3 color;
uniform float on = 0.0;
uniform float seed = 0.0;
uniform sampler2D mist : repeat_enable, filter_linear_mipmap;
void vertex() {
	vec4 p = PROJECTION_MATRIX * (MODELVIEW_MATRIX * vec4(VERTEX, 1.0));
	p.xy *= zoom;
	POSITION = p;
}
void fragment() {
	vec2 u = UV * 2.0 - 1.0;
	float heat;
	if (UV2.x > 0.5) {
		float x = UV.x;
		float n = texture(mist, vec2(x * 0.5 - seed, u.y * 0.3 + seed)).z;
		float w = mix(0.2, 0.62, smoothstep(0.0, 0.35, x)) * (1.0 - x * x);
		heat = 1.0 - abs(u.y) / max(w, 0.02) + (n - 0.6) * 1.1 * x - (1.0 - on) * 0.6;
	} else {
		float r = length(u), a = atan(u.y, u.x) + seed;
		float n = texture(mist, vec2(a * 0.32, seed)).x;
		float k = a * 1.114, id = floor(k), own = fract(sin(id * 57.3 + floor(seed * 9.0) * 3.7) * 911.7);
		float star = pow(1.0 - abs(fract(k) - 0.5) * 2.0, 2.6) * (0.35 + 0.95 * own) + (n - 0.6) * 0.25;
		heat = 1.0 - r / (0.24 + 0.85 * star) - (1.0 - on) * 0.5;
	}
	ALBEDO = (color * smoothstep(0.0, 0.14, heat) * 2.0 + smoothstep(0.3, 0.7, heat) * vec3(1.8, 1.6, 1.4)) * smoothstep(0.0, 0.3, on);
}
