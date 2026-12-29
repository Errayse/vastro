shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, cull_disabled, shadows_disabled, fog_disabled;
// Свет, который клинок оставляет в воздухе. UV.x: возраст, UV.y: от рукояти к острию.
uniform float zoom = 1.0;
uniform vec3 color;
uniform float power = 1.0;
void vertex() {
	vec4 p = PROJECTION_MATRIX * (MODELVIEW_MATRIX * vec4(VERTEX, 1.0));
	p.xy *= zoom;
	p.z = mix(p.z, p.w, 0.85);
	POSITION = p;
}
void fragment() {
	float a = clamp(1.0 - UV.x, 0.0, 1.0);
	float edge = smoothstep(0.0, 0.85, UV.y) * smoothstep(1.0, 0.95, UV.y);
	float hot = smoothstep(0.78, 0.95, UV.y) * smoothstep(1.0, 0.96, UV.y);
	ALBEDO = (color * edge * 0.7 + (color + 0.5) * hot * 1.4) * a * a * power;
}
