shader_type spatial;
render_mode diffuse_lambert_wrap;
#include "style.gdshaderinc"
uniform float sway = 0.0;

void vertex() {
	vec3 org = MODEL_MATRIX[3].xyz;
	float big = length(MODEL_MATRIX[1].xyz);
	sp = VERTEX * big;
	sn = NORMAL;
	float amp = sway * VERTEX.y;
	VERTEX.x += sin(TIME * 1.1 + org.x * 0.3 + VERTEX.y * 0.5) * amp;
	VERTEX.z += cos(TIME * 0.9 + org.z * 0.3 + VERTEX.y * 0.4) * amp;
	sw = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	foot = sw.y - org.y;
}
void fragment() {
	vec3 n = NORMAL;
	style(texture(map, UV).rgb * COLOR.rgb * tint.rgb, UV, VERTEX, VIEW, INV_VIEW_MATRIX, vec4(0.0), n, ALBEDO, METALLIC, ROUGHNESS, AO, EMISSION);
	NORMAL = n;
	BACKLIGHT = ALBEDO * through * 0.6;
}
