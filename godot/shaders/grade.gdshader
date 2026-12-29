shader_type canvas_item;
render_mode unshaded;
// Последний слой картинки: перенос GRADE из src/game/render/view.ts.
uniform sampler2D screen : hint_screen_texture, filter_nearest;
uniform vec3 low; uniform vec3 high;
uniform float hurt = 0.0; uniform float dead = 0.0; uniform float flash = 0.0; uniform float speed = 0.0;
float gh(float x) { return fract(sin(x * 127.1) * 43758.5453); }
void fragment() {
	vec2 c = SCREEN_UV - 0.5;
	float r = dot(c * vec2(1.15, 1.0), c * vec2(1.15, 1.0));
	vec3 col = texture(screen, SCREEN_UV).rgb;
	float lum = dot(col, vec3(0.299, 0.587, 0.114));
	col = mix(vec3(lum), col, 1.2 - dead * 1.05);
	float dark = 1.0 - smoothstep(0.0, 0.42, lum);
	col = mix(col, col * 0.86 + low * 0.11, dark * 0.8);
	col *= mix(vec3(1.0), high, smoothstep(0.35, 0.95, lum) * 0.6);
	col = mix(col, col * col * (3.0 - 2.0 * col), 0.45) * 1.05;
	col *= 1.0 - smoothstep(0.2, 0.7, r) * 0.32;
	col = mix(col, vec3(0.85, 0.1, 0.22), hurt * smoothstep(0.08, 0.5, r) * 0.7);
	col += vec3(1.0, 0.78, 0.45) * flash * 0.55;
	float ang = atan(c.y, c.x * 1.2) * 26.0;
	float cell = floor(ang);
	float beat = TIME * 7.0 + gh(cell) * 9.0;
	float ray = smoothstep(0.5, 0.1, abs(fract(ang) - 0.5) / (0.18 + r)) * step(0.62, gh(cell * 3.7 + floor(beat))) * (1.0 - fract(beat));
	col += vec3(0.75, 0.86, 1.0) * ray * speed * smoothstep(0.07, 0.42, r) * 0.32;
	col += (fract(sin(dot(SCREEN_UV + fract(TIME), vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 160.0;
	COLOR = vec4(col, 1.0);
}
