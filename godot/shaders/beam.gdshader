shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, cull_disabled, fog_disabled, shadows_disabled;
uniform float on = 0.0;
uniform vec3 color : source_color = vec3(1.0, 0.7, 0.36);
void fragment() {
	float f = pow(abs(dot(normalize(NORMAL), VIEW)), 2.2);
	ALBEDO = color * 1.5;
	ALPHA = f * pow(UV.y, 1.6) * on * (0.85 + 0.15 * sin(UV.y * 60.0 + TIME * 5.0));
}
