/** The painting behind the title comes alive: rain, windows, the headlight, drifting mist and floating porcelain. */
export const TITLE = { scene: "/ui/title/scene.webp", motion: "/ui/title/motion.webp", logo: "/ui/title/logo.webp" } as const;

const VERTEX = `attribute vec2 p; varying vec2 v; void main() { v = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
// Coordinates inside the painting run from its top left corner; the aspect is 16:9.
const FRAGMENT = `precision highp float;
varying vec2 v;
uniform sampler2D scene, motion;
uniform vec2 size, look;
uniform float time, light;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float mist(vec2 p) { return noise(p) * 0.55 + noise(p * 2.1 + 7.0) * 0.3 + noise(p * 4.3 + 3.0) * 0.15; }

// Streaks fall along the same slant as the painted ones.
float rain(vec2 p, float scale, float speed) {
  p.x += p.y * 0.2;
  p *= vec2(scale, scale * 0.075);
  p.y -= time * speed;
  float column = hash(vec2(floor(p.x), 3.0));
  p.y += column * 17.0;
  float drop = hash(floor(p) + 0.5);
  vec2 f = fract(p);
  return step(0.72, drop) * smoothstep(0.09, 0.0, abs(f.x - 0.5)) * smoothstep(0.0, 0.7, f.y) * smoothstep(1.0, 0.86, f.y);
}

void main() {
  // The painting covers the window from its middle.
  vec2 fit = size.x * 9.0 > size.y * 16.0 ? vec2(1.0, size.y * 16.0 / (size.x * 9.0)) : vec2(size.x * 9.0 / (size.y * 16.0), 1.0);
  vec2 uv = (vec2(v.x, 1.0 - v.y) - 0.5) * fit * 0.982 + 0.5;
  vec2 q = uv * vec2(1.7778, 1.0);
  float depth = texture2D(motion, uv).r;
  uv += look * (depth - 0.35) * 0.011;
  float shard = texture2D(motion, uv).b;
  float seat = floor(uv.x * 9.0) + floor(uv.y * 5.0) * 3.0;
  uv += vec2(cos(time * 0.4 + seat), sin(time * 0.7 + seat * 1.7) * 1.8) * 0.0022 * shard;

  vec3 c = texture2D(scene, uv).rgb;
  float lum = dot(c, vec3(0.3, 0.55, 0.15));

  // Stars breathe, each in its own time.
  float sky = smoothstep(0.42, 0.2, uv.y);
  c *= 1.0 + sky * smoothstep(0.35, 0.7, lum) * 0.5 * sin(time * (0.7 + hash(floor(uv * 90.0)) * 2.0) + hash(floor(uv * 90.0) + 4.0) * 6.3) * step(uv.x, 0.72);

  // Windows and lamps are flames.
  float lamp = texture2D(motion, uv).g;
  vec2 house = floor(uv * vec2(64.0, 36.0));
  float flame = noise(vec2(time * 1.7 + hash(house) * 40.0, hash(house + 9.0) * 20.0));
  c += c * lamp * (flame * 0.75 - 0.22);

  // The headlight lies on the wet sleepers.
  vec2 beam = (uv - vec2(0.4995, 0.661)) * vec2(1.7778, 1.0);
  float burn = 0.86 + 0.14 * noise(vec2(time * 2.3, 1.0));
  float glow = exp(-dot(beam, beam) * 420.0) * 0.55 + exp(-length(beam) * 9.0) * 0.2;
  c += vec3(1.0, 0.76, 0.42) * glow * burn;
  float road = smoothstep(0.74, 0.86, uv.y) * smoothstep(0.42, 0.0, abs(uv.x - 0.46 + (uv.y - 0.74) * 0.35));
  float shine = noise(vec2(uv.x * 60.0, uv.y * 130.0 - time * 1.3));
  c += c * road * vec3(1.0, 0.72, 0.4) * (shine - 0.35) * 0.55 * burn;

  // The moon ray, faintly.
  float ray = smoothstep(0.05, 0.0, abs((uv.x - 0.745) * 0.8 + (uv.y - 0.2) * 0.83)) * smoothstep(0.18, 0.26, uv.y) * smoothstep(0.52, 0.3, uv.y);
  c += vec3(0.3, 0.48, 0.75) * ray * 0.2 * noise(vec2(uv.x * 14.0 - time * 0.25, uv.y * 5.0));

  // Mist flows between the islands and thins out near the rails.
  float low = smoothstep(0.42, 0.72, uv.y) * smoothstep(1.02, 0.8, uv.y) * (1.0 - smoothstep(0.35, 0.6, lum));
  float drift = mist(q * vec2(2.6, 5.0) + vec2(time * 0.045, sin(time * 0.05)));
  c = mix(c, vec3(0.46, 0.43, 0.68), low * smoothstep(0.42, 0.85, drift) * 0.4);

  vec2 r = q + look * 0.01;
  c += vec3(0.62, 0.72, 0.95) * (rain(r, 95.0, 5.2) * 0.09 + rain(r + 3.1, 52.0, 4.1) * 0.12 + rain(r + 8.7, 24.0, 3.2) * 0.1);
  // Drops break on the track.
  vec2 cell = vec2(q.x * 26.0, uv.y * 60.0);
  float beat = time * 1.6 + hash(floor(cell)) * 9.0;
  vec2 spot = fract(cell) - 0.3 - 0.4 * vec2(hash(floor(cell) + floor(beat)), hash(floor(cell) - floor(beat)));
  float ringed = length(spot * vec2(1.0, 1.3));
  float age = fract(beat);
  c += vec3(0.6, 0.7, 0.9) * smoothstep(0.8, 0.9, uv.y) * step(0.6, hash(floor(cell) + floor(beat) * 1.7)) * smoothstep(0.035, 0.0, abs(ringed - age * 0.28)) * (1.0 - age) * 0.16;

  gl_FragColor = vec4(c * light, 1.0);
}`;

const load = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = reject;
  img.src = src;
});

export interface TitleScene {
  draw(time: number, look: readonly [number, number], light?: number): void;
  dispose(): void;
}

/** Null when there is no WebGL: the still painting under the canvas remains. */
export async function titleScene(canvas: HTMLCanvasElement): Promise<TitleScene | null> {
  const images = await Promise.all([load(TITLE.scene), load(TITLE.motion)]);
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type) as WebGLShader;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) console.error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "p");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  images.forEach((img, i) => {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  });
  const at = (name: string) => gl.getUniformLocation(program, name);
  gl.uniform1i(at("motion"), 1);
  const [size, look, time, light] = ["size", "look", "time", "light"].map(at);
  return {
    draw(t, l, k = 1) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(size, canvas.width, canvas.height);
      gl.uniform2f(look, l[0], l[1]);
      gl.uniform1f(time, t);
      gl.uniform1f(light, k);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
  };
}
