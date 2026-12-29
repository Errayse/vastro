shader_type spatial;
render_mode cull_disabled, diffuse_lambert_wrap;
uniform vec3 viewer;
uniform float reach = 60.0;
varying float shine;
void vertex() {
	vec3 org = MODEL_MATRIX[3].xyz;
	shine = UV2.x;
	VERTEX *= 1.0 - smoothstep(reach * 0.6, reach, distance(org.xz, viewer.xz));
	VERTEX.x += sin(TIME * 1.7 + org.x * 0.7 + org.z * 0.4) * 0.12 * VERTEX.y;
	VERTEX.z += cos(TIME * 1.3 + org.z * 0.7) * 0.12 * VERTEX.y;
}
void fragment() {
	ALBEDO = COLOR.rgb;
	ROUGHNESS = 0.7;
	NORMAL = FRONT_FACING ? NORMAL : -NORMAL;
	EMISSION = COLOR.rgb * shine * 1.3;
}
