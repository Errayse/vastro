shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, cull_disabled, shadows_disabled;
uniform sampler2D mist : repeat_enable, filter_linear_mipmap;
uniform float on = 0.0;
void fragment() {
	vec2 u = UV * 2.0 - 1.0;
	float r = length(u), a = atan(u.y, u.x);
	float turn = a * 0.955 + log(max(r, 0.05)) * 1.4;
	float s = smoothstep(0.35, 0.8, texture(mist, vec2(turn * 0.5 - TIME * 0.03, log(max(r, 0.05)) * 0.5 + TIME * 0.07)).x);
	float rim = smoothstep(0.06, 0.0, abs(r - 0.93)) + 0.5 * smoothstep(0.03, 0.0, abs(r - 0.72));
	vec3 c = mix(vec3(0.35, 0.7, 0.75) * 0.25, vec3(1.0, 0.45, 0.8), on);
	ALBEDO = c * (rim + s * on * 1.4 * smoothstep(1.0, 0.3, r)) * step(r, 1.0);
}
