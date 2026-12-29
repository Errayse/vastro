// Общие для всех поверхностей вещи: рисованный рельеф, шум земли, свет зажжённых маяков.
uniform sampler2DArray surf : filter_linear_mipmap_anisotropic, repeat_enable;
uniform vec4 lit[3];

float tn(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	vec4 h = fract(sin(vec4(dot(i, vec2(127.1, 311.7)), dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7)), dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7)), dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7)))) * 43758.5453);
	return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y);
}
vec3 litglow(vec3 w, float wide) {
	float s = 0.0;
	for (int i = 0; i < 3; i++) {
		float d = length(w - lit[i].xyz);
		s += lit[i].w * exp(-d * d / wide);
	}
	return vec3(1.0, 0.67, 0.33) * s;
}
