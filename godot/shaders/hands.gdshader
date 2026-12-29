shader_type spatial;
render_mode diffuse_lambert_wrap, shadows_disabled;
#include "style.gdshaderinc"
// Руки и оружие: свой угол обзора и сжатая глубина, чтобы ствол не проходил сквозь стены.
uniform float zoom = 1.0;
uniform float painted = 0.0;

void vertex() {
	sp = VERTEX;
	sn = NORMAL;
	sw = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	foot = 5.0;
	if (PROJECTION_MATRIX[2][3] != 0.0) {
		vec4 p = PROJECTION_MATRIX * (MODELVIEW_MATRIX * vec4(VERTEX, 1.0));
		p.xy *= zoom;
		p.z = mix(p.z, p.w, 0.85);
		POSITION = p;
	}
}
void fragment() {
	vec3 n = NORMAL;
	style(mix(texture(map, UV).rgb * tint.rgb, COLOR.rgb, painted), UV, VERTEX, VIEW, INV_VIEW_MATRIX, vec4(0.0), n, ALBEDO, METALLIC, ROUGHNESS, AO, EMISSION);
	NORMAL = n;
}
