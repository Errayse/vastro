shader_type spatial;
render_mode unshaded, blend_premul_alpha, depth_draw_never, cull_disabled, shadows_disabled, fog_disabled;
// Искры, дым, лучи и снаряды одной пачкой. INSTANCE_CUSTOM: форма, доля свечения, поворот, запас.
// Первый столбец матрицы: вытянутость в мире (ноль, если пятно смотрит на зрителя), длина второго: размер.
uniform sampler2D mist : repeat_enable, filter_linear_mipmap;
varying flat vec4 k;
varying flat vec3 seed;
varying float near;
void vertex() {
	k = INSTANCE_CUSTOM;
	vec3 org = MODEL_MATRIX[3].xyz;
	seed = fract(org * 0.37);
	vec3 along = MODEL_MATRIX[0].xyz;
	float size = length(MODEL_MATRIX[1].xyz);
	vec3 cam = INV_VIEW_MATRIX[3].xyz;
	vec2 q = VERTEX.xy * 2.0;
	vec3 p;
	if (dot(along, along) > 1e-8) {
		vec3 side = normalize(cross(along, cam - org) + 1e-6);
		p = org + side * q.x * size + along * q.y;
	} else {
		float c = cos(k.z), s = sin(k.z);
		vec2 r = vec2(q.x * c - q.y * s, q.x * s + q.y * c);
		p = org + (INV_VIEW_MATRIX[0].xyz * r.x + INV_VIEW_MATRIX[1].xyz * r.y) * size;
	}
	vec4 v = VIEW_MATRIX * vec4(p, 1.0);
	// У самых глаз искра закрыла бы полэкрана, поэтому там она тает.
	near = smoothstep(0.5, 2.2 + size * 2.0, -v.z);
	POSITION = PROJECTION_MATRIX * v;
}
void fragment() {
	vec2 u = UV * 2.0 - 1.0;
	float r = length(u);
	float a = 0.0;
	vec3 hot = vec3(0.0);
	if (k.x < 0.5) { a = smoothstep(1.0, 0.0, r); a *= a; hot = COLOR.rgb * smoothstep(0.35, 0.0, r); }
	else if (k.x < 1.5) { a = smoothstep(1.0, 0.0, abs(u.x)) * smoothstep(1.0, 0.2, abs(u.y)); hot = vec3(0.6) * a * smoothstep(0.5, 0.0, abs(u.x)); }
	else if (k.x < 2.5) { float n = texture(mist, UV * 0.55 + seed.xy).z; a = smoothstep(1.0, 0.25, r + (n - 0.55) * 0.9) * 0.55; }
	else if (k.x < 3.5) { a = smoothstep(1.0, 0.0, abs(u.x)); hot = vec3(0.8) * smoothstep(0.35, 0.0, abs(u.x)); a *= a; }
	else if (k.x < 4.5) { a = smoothstep(0.14, 0.0, abs(r - 0.84)) + 0.25 * smoothstep(0.84, 0.3, r) * step(r, 0.84); }
	else { a = smoothstep(1.0, 0.55, r) * 0.35 + smoothstep(0.62, 0.45, r); hot = vec3(0.8, 0.75, 0.7) * smoothstep(0.5, 0.1, r); }
	a *= COLOR.a * near;
	ALBEDO = (COLOR.rgb + hot * near) * a;
	ALPHA = a * (1.0 - k.y);
}
