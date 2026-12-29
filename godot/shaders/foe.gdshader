shader_type spatial;
render_mode cull_disabled, diffuse_lambert_wrap;
#include "style.gdshaderinc"
// Враги рисуются пачками. INSTANCE_CUSTOM: вспышка, иней, огонь, сдвиг по времени. COLOR.a: шагает ли.
uniform float flap = 0.0;
uniform float legs = 0.0;
varying flat vec4 fx;

void vertex() {
	fx = INSTANCE_CUSTOM;
	float big = length(MODEL_MATRIX[1].xyz);
	sp = VERTEX * big;
	sn = NORMAL;
	vec3 p = VERTEX;
	if (flap > 0.0) {
		float k = max(abs(p.x) - flap * 0.12, 0.0);
		float f = sin(TIME * (flap > 3.0 ? 5.0 : 17.0) + fx.w * 6.28 - k * 1.4 / flap) * (1.0 - fx.y);
		VERTEX.y += k * (f * 0.75 + 0.2);
		VERTEX.x -= sign(p.x) * k * abs(f) * 0.22;
	}
	if (legs > 0.0) {
		float k = clamp((legs - p.y) / legs, 0.0, 1.0) * COLOR.a;
		float a = TIME * 19.0 + fx.w * 6.28 + sign(p.x * p.z) * 1.57;
		VERTEX.z += sin(a) * k * 0.34;
		VERTEX.y += max(cos(a), 0.0) * k * 0.16;
	}
	sw = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	foot = sw.y - MODEL_MATRIX[3].y;
}
void fragment() {
	vec3 n = NORMAL;
	style(texture(map, UV).rgb, UV, VERTEX, VIEW, INV_VIEW_MATRIX, fx, n, ALBEDO, METALLIC, ROUGHNESS, AO, EMISSION);
	NORMAL = n;
	BACKLIGHT = ALBEDO * through * 0.6;
}
