shader_type sky;
// То, что светит в тени и отражается в лужах и латуни. Само небо рисует skydome.
uniform vec3 top; uniform vec3 mid; uniform vec3 low; uniform vec3 ground; uniform vec3 star; uniform vec3 sun;
void sky() {
	vec3 d = EYEDIR;
	vec3 c = mix(low, mid, smoothstep(0.02, 0.35, d.y));
	c = mix(c, top, smoothstep(0.3, 0.9, d.y));
	c = mix(ground, c, smoothstep(-0.12, 0.06, d.y));
	float s = max(dot(d, sun), 0.0);
	c += star * (pow(s, 5.0) * 0.9 + smoothstep(0.93, 0.97, s) * 5.0);
	float b = max(dot(d, normalize(vec3(-sun.x, 0.5, -sun.z))), 0.0);
	c += mid * smoothstep(0.86, 0.95, b) * 2.2;
	COLOR = c;
}
