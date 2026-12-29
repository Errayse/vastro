shader_type spatial;
render_mode unshaded, cull_disabled, depth_draw_never, fog_disabled, shadows_disabled;
// Небо с погасшей звездой Вастро: перенос src/game/render/sky.ts.
uniform float ignite = 0.0;
uniform vec3 sun; uniform vec3 top; uniform vec3 mid; uniform vec3 low; uniform vec3 fog_c; uniform vec3 aur;
varying vec3 vd;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
	return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += vn(p) * a; p = p * 2.03 + 11.7; a *= 0.5; } return s; }

void vertex() {
	vd = VERTEX;
	vec4 p = PROJECTION_MATRIX * vec4(mat3(VIEW_MATRIX) * VERTEX, 1.0);
	p.z = p.w * 0.00001;
	POSITION = p;
}
void fragment() {
	vec3 d = normalize(vd);
	float y = d.y;
	vec3 col = mix(low, mid, smoothstep(0.0, 0.26, y));
	col = mix(col, top, smoothstep(0.18, 0.75, y));
	float fog_sun = pow(max(dot(d, sun), 0.0), 5.0);
	col = mix(fog_c * (1.0 + fog_sun * 0.9) + vec3(0.16, 0.08, 0.02) * fog_sun, col, smoothstep(-0.06, 0.12, y));
	vec2 s = d.xz / (0.35 + abs(y));
	float neb = fbm(s * 1.6 + 3.0);
	col += mid * pow(neb, 3.0) * 1.3 * smoothstep(0.0, 0.4, y);
	vec2 g = vec2(atan(d.z, d.x) * 64.0, asin(clamp(y, -1.0, 1.0)) * 64.0);
	vec2 id = floor(g);
	float r = h21(id);
	vec2 off = vec2(h21(id + 3.1), h21(id + 7.7)) * 0.7 + 0.15;
	float st = smoothstep(0.09, 0.0, length(fract(g) - off)) * step(0.86, r);
	col += st * (0.55 + 0.45 * sin(TIME * (1.0 + r * 3.0) + r * 90.0)) * smoothstep(0.02, 0.35, y) * 1.4;
	float band = fbm(vec2(s.x * 0.7 + TIME * 0.015, s.y * 0.7));
	float ribbon = smoothstep(0.075, 0.0, abs(band - 0.5 + 0.06 * sin(s.x * 1.4 + TIME * 0.12)));
	float rays = 0.55 + 0.45 * vn(vec2(s.x * 13.0 + s.y * 5.0, TIME * 0.35));
	col += aur * ribbon * rays * smoothstep(0.08, 0.4, y) * smoothstep(1.0, 0.5, y) * 0.22;
	vec3 u = normalize(cross(sun, vec3(0.0, 1.0, 0.0)));
	vec3 v = cross(u, sun);
	float front = dot(d, sun);
	vec2 q = vec2(dot(d, u), dot(d, v)) / 0.19;
	float R = length(q);
	float halo = exp(-max(R - 1.0, 0.0) * 1.7) * step(0.0, front);
	vec3 fire = mix(vec3(1.0, 0.34, 0.1), vec3(1.0, 0.82, 0.45), ignite);
	col += fire * halo * (0.26 + 0.75 * ignite);
	if (front > 0.0 && R < 1.0) {
		float z = sqrt(1.0 - R * R);
		vec3 n = vec3(q, z);
		vec2 uvp = n.xy / (0.55 + z) * 2.2 + vec2(TIME * 0.004, 0.0);
		float c1 = abs(fbm(uvp * 1.5) - 0.47);
		float c2 = abs(fbm(uvp * 3.4 + 9.0) - 0.47);
		float crack = smoothstep(0.03 + 0.05 * ignite, 0.0, c1) + 0.55 * smoothstep(0.025 + 0.04 * ignite, 0.0, c2);
		vec3 crust = mix(top * 0.6, mid * 0.7, 0.35 + 0.5 * dot(n, normalize(vec3(-0.4, 0.6, 0.5)))) + fbm(uvp * 5.0) * 0.04;
		vec3 body = crust + fire * crack * (0.8 + 2.4 * ignite) * (0.8 + 0.2 * sin(TIME * 0.9));
		body += fire * ignite * 0.8 * z;
		body += fire * pow(1.0 - z, 3.0) * (0.35 + ignite);
		col = mix(col, body, smoothstep(1.0, 0.985, R));
	}
	if (front > 0.0) {
		vec2 e = mat2(vec2(0.94, 0.34), vec2(-0.34, 0.94)) * q;
		e.y *= 5.2;
		float er = length(e);
		float ang = atan(e.y, e.x);
		float ring = smoothstep(1.45, 1.5, er) * smoothstep(2.15, 2.0, er);
		float gaps = step(0.36, vn(vec2(ang * 5.0, floor(er * 14.0)))) * (0.5 + 0.5 * vn(vec2(ang * 40.0, er * 30.0)));
		float hide = (R < 1.0 && e.y > 0.0) ? 0.0 : 1.0;
		col += mix(low, fire, 0.4 + 0.5 * ignite) * ring * gaps * hide * (0.4 + 0.5 * ignite);
	}
	ALBEDO = (col + mid * 0.22 * smoothstep(0.1, 0.6, y) * (1.0 - smoothstep(1.0, 0.985, length(vec2(dot(d, u), dot(d, v)) / 0.19)) * step(0.0, front))) * 1.45;
}
