import { clamp01, lerp, smoothstep } from "@/game/core/util";
import { INTRO } from "@/game/data/intro";
import { SPEAKERS } from "@/game/story";
import { DustText } from "@/ui/dust";
import { FINALE, SHOTS, type Glow, type Look, type Shot } from "./shots";
import logoUrl from "../../public/ui/title/logo.webp?url&no-inline";
import cyrillic from "@fontsource/yeseva-one/files/yeseva-one-cyrillic-400-normal.woff2?url";
import latin from "@fontsource/yeseva-one/files/yeseva-one-latin-400-normal.woff2?url";

/** The film is made of paintings. The page draws any frame on demand, so `render.mjs` may shoot them in any order. */
const FPS = 24;
const GLOWS = 6;
const WORDS = "Звезда погасла. Ночной трамвай ещё ходит.";
const files = import.meta.glob<string>("./art/*.webp", { eager: true, query: "?url&no-inline", import: "default" });
const W = innerWidth;
const H = innerHeight;

const FRAGMENT = `precision highp float;
varying vec2 v;
uniform sampler2D one, oneMotion, two, twoMotion;
uniform vec4 view;
uniform vec2 eye;
uniform float time, second, light, flicker, rain, embers, dust, mist, white, aspect;
uniform vec4 spots[${GLOWS}];
uniform vec3 adds[${GLOWS}];

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float cloud(vec2 p) { return noise(p) * 0.55 + noise(p * 2.1 + 7.0) * 0.3 + noise(p * 4.3 + 3.0) * 0.15; }
float drops(vec2 p, float scale, float speed) {
  p.x += p.y * 0.2;
  p *= vec2(scale, scale * 0.075);
  p.y -= time * speed;
  p.y += hash(vec2(floor(p.x), 3.0)) * 17.0;
  vec2 f = fract(p);
  return step(0.7, hash(floor(p) + 0.5)) * smoothstep(0.09, 0.0, abs(f.x - 0.5)) * smoothstep(0.0, 0.7, f.y) * smoothstep(1.0, 0.86, f.y);
}
// Round motes that wander along \`way\`.
float motes(vec2 p, float scale, vec2 way) {
  p = p * scale + way * time;
  vec2 cell = floor(p);
  float who = hash(cell);
  vec2 at = 0.5 + 0.32 * vec2(sin(time * (0.5 + who) + who * 40.0), cos(time * (0.4 + who) + who * 17.0));
  float r = 0.03 + 0.05 * hash(cell + 5.0);
  return step(0.55, who) * smoothstep(r, 0.0, length(fract(p) - at)) * (0.55 + 0.45 * sin(time * 3.0 * who + who * 60.0));
}
// The painting seen from a shifted eye: walk along the depth until the surface is met.
vec2 seen(sampler2D motion, vec2 uv) {
  vec2 p = uv;
  for (int i = 0; i < 5; i++) p = uv + eye * (texture2D(motion, p).r - 0.4) * vec2(1.0, aspect);
  return p;
}
vec3 paint(sampler2D art, sampler2D motion, vec2 uv) {
  vec2 p = clamp(seen(motion, uv), 0.001, 0.999);
  vec3 c = texture2D(art, p).rgb;
  float lamp = texture2D(motion, p).g;
  return c + c * lamp * flicker * (noise(vec2(p.x * 22.0 + time * 2.1, p.y * 14.0 - time * 1.7)) * 0.7 - 0.34);
}
void main() {
  vec2 s = vec2(v.x, 1.0 - v.y);
  vec2 uv = view.xy + (s - 0.5) * view.zw;
  vec3 c = paint(one, oneMotion, uv);
  if (second > 0.0) c = mix(c, paint(two, twoMotion, uv), second);
  c *= light;
  for (int i = 0; i < ${GLOWS}; i++) {
    vec2 d = (uv - spots[i].xy) * vec2(1.0, 1.0 / aspect);
    float k = exp(-dot(d, d) / max(1e-5, spots[i].z * spots[i].z) * 3.0);
    c *= max(0.0, 1.0 + spots[i].w * k);
    // Light screens the paint, so faces keep their form in it.
    c = 1.0 - (1.0 - min(c, 1.0)) * (1.0 - clamp(adds[i] * k, 0.0, 1.0));
  }
  vec2 q = s * vec2(${(16 / 6.8).toFixed(4)}, 1.0);
  float lum = dot(c, vec3(0.3, 0.55, 0.15));
  float low = smoothstep(0.35, 0.95, s.y) * (1.0 - smoothstep(0.3, 0.6, lum));
  c = mix(c, vec3(0.36, 0.33, 0.56) * light, mist * low * smoothstep(0.4, 0.85, cloud(q * vec2(2.0, 4.2) + vec2(time * 0.06, sin(time * 0.05)))) * 0.45);
  vec2 r = q + eye * 4.0;
  c += vec3(0.62, 0.72, 0.95) * rain * (drops(r, 95.0, 5.2) * 0.09 + drops(r + 3.1, 52.0, 4.1) * 0.12 + drops(r + 8.7, 24.0, 3.2) * 0.1);
  c += vec3(1.0, 0.62, 0.24) * embers * (motes(r, 9.0, vec2(-0.12, 0.5)) * 0.9 + motes(r + 4.0, 17.0, vec2(0.15, 0.7)) * 0.7);
  c += vec3(0.75, 0.82, 1.0) * dust * (motes(r, 11.0, vec2(0.08, -0.32)) * 0.5 + motes(r + 2.0, 22.0, vec2(0.1, -0.4)) * 0.35);
  vec2 edge = (s - 0.5) * vec2(0.95, 0.8);
  c *= 1.0 - dot(edge, edge) * 0.85;
  c = mix(c, vec3(1.0, 0.985, 0.95), clamp(white, 0.0, 1.0));
  // A whisper of grain hides the steps in dark skies.
  c += (hash(s * vec2(1931.0, 877.0) + fract(time) * 7.0) - 0.5) * 0.012;
  gl_FragColor = vec4(c, 1.0);
}`;

const glCanvas = Object.assign(document.createElement("canvas"), { width: W, height: H });
const gl = glCanvas.getContext("webgl", { alpha: false, antialias: false, preserveDrawingBuffer: true }) as WebGLRenderingContext;
const program = gl.createProgram();
for (const [type, text] of [[gl.VERTEX_SHADER, "attribute vec2 p; varying vec2 v; void main() { v = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }"], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
  const shader = gl.createShader(type) as WebGLShader;
  gl.shaderSource(shader, text);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
  gl.attachShader(program, shader);
}
gl.linkProgram(program);
gl.useProgram(program);
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
gl.enableVertexAttribArray(0);
gl.vertexAttribPointer(gl.getAttribLocation(program, "p"), 2, gl.FLOAT, false, 0, 0);
const at = (name: string) => gl.getUniformLocation(program, name);
["one", "oneMotion", "two", "twoMotion"].forEach((n, i) => gl.uniform1i(at(n), i));

async function picture(url: string) {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}
interface Art { art: WebGLTexture; motion: WebGLTexture; aspect: number }
const arts = new Map<string, Promise<Art>>();
const file = (name: string) => files[`./art/${name}.webp`];
function texture(img: HTMLImageElement) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
  for (const [k, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, value);
  return t;
}
function load(name: string) {
  let a = arts.get(name);
  if (!a) {
    a = Promise.all([picture(file(name)), picture(file(`${name}.motion`))]).then(([art, motion]) => ({ art: texture(art), motion: texture(motion), aspect: art.width / art.height }));
    arts.set(name, a);
  }
  return a;
}

/** The part of the painting that the window shows: middle and size. */
const frameOf = (l: Look, aspect: number) => [l.x, l.y, l.w, (l.w * aspect * H) / W] as const;

async function draw(shot: Shot, t: number) {
  const l = shot.look(t, clamp01(t / shot.dur));
  const a = await load(shot.art);
  const b = shot.second ? await load(shot.second) : a;
  [a.art, a.motion, b.art, b.motion].forEach((tex, i) => {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, tex);
  });
  gl.viewport(0, 0, W, H);
  gl.uniform4f(at("view"), ...frameOf(l, a.aspect));
  gl.uniform2f(at("eye"), (l.px ?? 0) * 0.011, (l.py ?? 0) * 0.008);
  const n = { time: t + 20 + SHOTS.indexOf(shot) * 3, second: l.second ?? 0, light: l.light ?? 1, flicker: l.flicker ?? 0, rain: l.rain ?? 0, embers: l.embers ?? 0, dust: l.dust ?? 0, mist: l.mist ?? 0, white: l.white ?? 0, aspect: a.aspect };
  for (const [k, value] of Object.entries(n)) gl.uniform1f(at(k), value);
  for (let i = 0; i < GLOWS; i++) {
    const g: Glow = l.glows?.[i] ?? { at: [0, 0], r: 0.001 };
    gl.uniform4f(at(`spots[${i}]`), g.at[0], g.at[1], g.r, g.gain ?? 0);
    gl.uniform3f(at(`adds[${i}]`), ...(g.add ?? [0, 0, 0] as const));
  }
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  return frameOf(l, a.aspect);
}

const [logo, tram] = await Promise.all([picture(logoUrl), picture(file("tram"))]);
for (const [name, url] of [["Title", cyrillic], ["TitleLatin", latin]]) document.fonts.add(await new FontFace(name, `url(${url})`).load());
const lit = Object.assign(document.createElement("canvas"), { width: logo.width, height: logo.height });
const litCtx = lit.getContext("2d") as CanvasRenderingContext2D;

/** The tram rides out of the ring, somebody blinks in the dark above it, and the name lights up from there. */
function finale(ctx: CanvasRenderingContext2D, t: number, view: readonly [number, number, number, number]) {
  const px = (x: number, y: number) => [((x - view[0]) / view[2] + 0.5) * W, ((y - view[1]) / view[3] + 0.5) * H] as const;
  const unit = W / view[2];
  const light = (x: number, y: number, r: number, k: number, hue = "255 206 130") => {
    if (k <= 0) return;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgb(255 244 214 / ${Math.min(1, k)})`);
    g.addColorStop(0.18, `rgb(${hue} / ${Math.min(1, k * 0.55)})`);
    g.addColorStop(1, `rgb(${hue} / 0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  // The tram comes from the vanishing point of the rails; its place in the painting is where it stops.
  const come = clamp01((t - 0.6) / (FINALE.stop - 0.6));
  if (come > 0) {
    const near = 1 - (1 - come) ** 2.2;
    const scale = lerp(0.16, 1, near ** 1.7);
    const [bx, by] = px(lerp(0.5, 0.5, near), lerp(0.7, 0.738, near ** 1.7));
    const w = (400 / 3200) * unit * scale;
    const h = (w * tram.height) / tram.width;
    const jolt = Math.sin(t * 21) * (1 - come) * 1.2;
    ctx.save();
    ctx.globalAlpha = smoothstep(0, 0.18, come);
    ctx.filter = `brightness(${lerp(0.55, 1, near)}) blur(${lerp(1.6, 0, near)}px)`;
    ctx.drawImage(tram, bx - w / 2, by - h * 0.925 + jolt, w, h);
    ctx.restore();
    ctx.globalCompositeOperation = "lighter";
    const ly = by - h * 0.925 + h * 0.683 + jolt;
    light(bx, ly, unit * lerp(0.03, 0.075, near), 0.8 * smoothstep(0, 0.1, come));
    light(bx, ly, unit * lerp(0.08, 0.26, near), 0.13 * smoothstep(0, 0.1, come));
    ctx.globalCompositeOperation = "source-over";
  }
  const [sx, sy] = px(0.5, 0.25);
  // Three short: a golden crack opens in the dark and shuts again.
  const blink = FINALE.blink.reduce((s, b) => s + smoothstep(b, b + 0.07, t) * smoothstep(b + 0.3, b + 0.16, t), 0) + smoothstep(2.3, 3, t) * smoothstep(FINALE.wake + 0.3, FINALE.wake - 0.3, t) * 0.75;
  if (blink > 0.01) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    light(sx, sy, unit * 0.13, 0.3 * blink);
    ctx.strokeStyle = `rgb(255 226 160 / ${Math.min(1, blink)})`;
    ctx.shadowColor = "rgb(255 170 70)";
    ctx.shadowBlur = 18;
    ctx.lineJoin = "round";
    // A crack in the copper: thick in the middle, thin at the ends, with two short branches.
    const crack = [[-96, 30], [-83, 20], [-70, 19], [-58, 8], [-41, 9], [-30, -2], [-13, 1], [-4, -9], [12, -7], [24, -17], [43, -14], [55, -25], [72, -24], [86, -37]];
    const branches = [[[-41, 9], [-35, 19], [-37, 27], [-29, 36]], [[24, -17], [21, -28], [28, -36], [27, -44]]];
    const line = (points: number[][], width: (k: number) => number) => {
      for (let i = 1; i < points.length; i++) {
        ctx.beginPath();
        ctx.moveTo(sx + points[i - 1][0], sy + points[i - 1][1]);
        ctx.lineTo(sx + points[i][0], sy + points[i][1]);
        ctx.lineWidth = Math.max(0.4, width((i - 0.5) / (points.length - 1)) * Math.min(1, blink));
        ctx.stroke();
      }
    };
    ctx.lineCap = "round";
    line(crack, (k) => 5.2 * Math.sin(k * Math.PI));
    for (const b of branches) line(b, (k) => 2.2 * (1 - k));
    ctx.restore();
  }
  const wake = t - FINALE.wake;
  if (wake > -0.2) {
    const [x0, y0] = px(1440 / 5440, 130 / 3060);
    const lw = (2560 / 5440) * unit;
    const lh = (lw * logo.height) / logo.width;
    const reach = lerp(0, logo.width * 0.72, smoothstep(0, 1.5, wake));
    const g = litCtx.createRadialGradient(logo.width / 2, logo.height * 0.44, Math.max(0, reach - 260), logo.width / 2, logo.height * 0.44, Math.max(1, reach));
    g.addColorStop(0, "#000");
    g.addColorStop(1, "transparent");
    litCtx.globalCompositeOperation = "copy";
    litCtx.fillStyle = g;
    litCtx.fillRect(0, 0, logo.width, logo.height);
    litCtx.globalCompositeOperation = "source-in";
    litCtx.drawImage(logo, 0, 0);
    ctx.save();
    ctx.shadowColor = "rgb(6 9 26 / 0.8)";
    ctx.shadowBlur = 26;
    const z = 1 + 0.05 * Math.exp(-Math.max(0, wake) * 2.4);
    ctx.translate(x0 + lw / 2, y0 + lh / 2);
    ctx.scale(z, z);
    ctx.drawImage(lit, -lw / 2, -lh / 2, lw, lh);
    ctx.restore();
    ctx.globalCompositeOperation = "lighter";
    light(sx, sy, unit * (0.2 + 0.35 * clamp01(wake)), wake > 0 ? Math.exp(-wake * 2.2) * 1.1 : smoothstep(-0.2, 0, wake));
    ctx.globalCompositeOperation = "source-over";
  }
  const said = smoothstep(FINALE.words, FINALE.words + 0.9, t);
  if (said > 0) {
    ctx.save();
    ctx.globalAlpha = said;
    const g = ctx.createLinearGradient(0, H * 0.78, 0, H);
    g.addColorStop(0, "rgb(8 11 26 / 0)");
    g.addColorStop(1, "rgb(8 11 26 / 0.85)");
    ctx.fillStyle = g;
    ctx.fillRect(0, H * 0.78, W, H * 0.22);
    ctx.font = `${H * 0.05}px Title, TitleLatin`;
    ctx.textAlign = "center";
    ctx.fillStyle = "#f6ead2";
    ctx.shadowColor = "rgb(6 9 20 / 0.95)";
    ctx.shadowBlur = H * 0.02;
    ctx.fillText(WORDS, W / 2, H * 0.935);
    ctx.restore();
  }
}

const out = document.getElementById("out") as HTMLCanvasElement;
out.width = W;
out.height = H;
const ctx = out.getContext("2d") as CanvasRenderingContext2D;
let sum = 0;
const starts = SHOTS.map((s) => (sum += s.dur) - s.dur);

async function put(i: number, t: number, alpha: number) {
  const view = await draw(SHOTS[i], t);
  ctx.globalAlpha = alpha;
  ctx.drawImage(glCanvas, 0, 0);
  ctx.globalAlpha = 1;
  if (SHOTS[i].id === "finale") finale(ctx, t, view);
}
async function shoot(n: number) {
  const now = n / FPS;
  let i = starts.length - 1;
  while (starts[i] > now + 1e-6) i--;
  const t = now - starts[i];
  const { cross } = SHOTS[i];
  if (t < cross) await put(i - 1, SHOTS[i - 1].dur + t, 1);
  await put(i, t, t < cross ? smoothstep(0, 1, (t + 0.5 / FPS) / cross) : 1);
  const blob = await new Promise<Blob | null>((r) => out.toBlob(r, "image/jpeg", 0.96));
  const b = new Uint8Array(await (blob as Blob).arrayBuffer());
  let s = "";
  for (let k = 0; k < b.length; k += 0x8000) s += String.fromCharCode(...b.subarray(k, k + 0x8000));
  return btoa(s);
}
const strip = Object.assign(document.createElement("canvas"), { width: 1920, height: 132 });
let spoken: { from: number; dust: DustText } | undefined;
/** The words over one frame of the promo cut, in the same star dust as in the game. */
function caption(n: number) {
  const now = n / FPS;
  const g = strip.getContext("2d")!;
  g.clearRect(0, 0, strip.width, strip.height);
  const line = INTRO.find((c) => now >= c.from && now < c.to);
  if (line) {
    if (spoken?.from !== line.from) spoken = { from: line.from, dust: new DustText({ width: strip.width, height: strip.height, size: 40, font: "Title, TitleLatin" }, line.text, line.who && SPEAKERS[line.who]) };
    spoken.dust.draw(g, now - line.from, line.to - now);
  }
  return strip.toDataURL("image/png").split(",")[1];
}
const list = SHOTS.map((s, i) => ({ id: s.id, start: starts[i], dur: s.dur }));
Object.assign(window, { film: { shoot, list, frames: Math.round(sum * FPS), caption, captions: INTRO } });
