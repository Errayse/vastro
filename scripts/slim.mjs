// Makes a game model out of a big generated one: fewer triangles, one small picture, feet on the ground.
// node scripts/slim.mjs in.glb out.glb '{"tris":3000,"tex":512,"size":2,"axis":"y","foot":true,"turn":0}'
import { readFile, writeFile } from "node:fs/promises";
import { MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

const [src, dst, raw = "{}"] = process.argv.slice(2);
// `size` is the length along `axis` in metres; `foot` puts the lowest point at zero; `turn` is in degrees around the height.
const o = { tris: 3000, tex: 512, quality: 82, size: 1, axis: "y", foot: true, turn: 0, name: "model", lift: 0, ...JSON.parse(raw) };
await MeshoptSimplifier.ready;

const file = await readFile(src);
const jl = file.readUInt32LE(12);
const doc = JSON.parse(file.subarray(20, 20 + jl).toString());
const bin = file.subarray(28 + jl);
const KIND = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const get = (i) => {
  const a = doc.accessors[i];
  const v = doc.bufferViews[a.bufferView];
  const T = KIND[a.componentType];
  const w = WIDTH[a.type];
  const from = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const step = v.byteStride ?? w * T.BYTES_PER_ELEMENT;
  const out = new T(a.count * w);
  for (let k = 0; k < a.count; k++) out.set(new T(bin.buffer.slice(bin.byteOffset + from + k * step, bin.byteOffset + from + k * step + w * T.BYTES_PER_ELEMENT)), k * w);
  return out;
};

const node = doc.nodes.findIndex((n) => n.mesh !== undefined);
const prim = doc.meshes[doc.nodes[node].mesh].primitives[0];
const skin = doc.skins?.[doc.nodes[node].skin];
const at = prim.attributes;
let pos = get(at.POSITION);
let nor = get(at.NORMAL);
const uv = get(at.TEXCOORD_0);
const joints = skin && get(at.JOINTS_0);
const weights = skin && get(at.WEIGHTS_0);
const index = Uint32Array.from(get(prim.indices));

// The seams of the texture are welded first, or every one of them would stay a border.
const [slim, error] = MeshoptSimplifier.simplifyWithAttributes(index, pos, 3, Float32Array.from({ length: (pos.length / 3) * 5 }, (_, i) => {
  const v = Math.floor(i / 5);
  const k = i % 5;
  return k < 3 ? nor[v * 3 + k] : uv[v * 2 + k - 3];
}), 5, [0.35, 0.35, 0.35, 0.6, 0.6], null, o.tris * 3, 0.2, ["Permissive"]);

// Shreds that hang apart from the body, smaller than `shreds` of all triangles, are thrown away.
let whole = slim;
if (o.shreds) {
  const up = new Map();
  const spot = (v) => `${pos[v * 3].toFixed(4)},${pos[v * 3 + 1].toFixed(4)},${pos[v * 3 + 2].toFixed(4)}`;
  const root = (k) => { while (up.get(k) !== k) k = up.get(k); return k; };
  for (const v of slim) if (!up.has(spot(v))) up.set(spot(v), spot(v));
  for (let i = 0; i < slim.length; i += 3) for (const j of [1, 2]) up.set(root(spot(slim[i])), root(spot(slim[i + j])));
  const size = new Map();
  for (const v of slim) { const r = root(spot(v)); size.set(r, (size.get(r) ?? 0) + 1); }
  whole = slim.filter((v) => size.get(root(spot(v))) > slim.length * o.shreds);
}
const map = new Map();
const idx = Array.from(whole, (v) => { if (!map.has(v)) map.set(v, map.size); return map.get(v); });
const kept = [...map.keys()];
const n = kept.length;

if (!skin) {
  const a = (o.turn * Math.PI) / 180;
  const rot = (s) => { const d = new Float32Array(s.length); for (let i = 0; i < s.length; i += 3) { d[i] = s[i] * Math.cos(a) + s[i + 2] * Math.sin(a); d[i + 1] = s[i + 1]; d[i + 2] = -s[i] * Math.sin(a) + s[i + 2] * Math.cos(a); } return d; };
  pos = rot(pos);
  nor = rot(nor);
}
const lo = [Infinity, Infinity, Infinity];
const hi = [-Infinity, -Infinity, -Infinity];
for (const v of kept) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], pos[v * 3 + k]); hi[k] = Math.max(hi[k], pos[v * 3 + k]); }
const ax = "xyz".indexOf(o.axis);
const scale = o.size / (hi[ax] - lo[ax]);
const mid = lo.map((v, k) => (k === 1 && o.foot ? v : (v + hi[k]) / 2));

const parts = [];
let len = 0;
const views = [];
const accessors = [];
const push = (buf, target) => {
  const pad = (4 - (len % 4)) % 4;
  parts.push(Buffer.alloc(pad), buf);
  len += pad;
  views.push({ buffer: 0, byteOffset: len, byteLength: buf.length, ...(target && { target }) });
  len += buf.length;
  return views.length - 1;
};
const acc = (arr, type, componentType, count, extra = {}, target = 34962) => {
  accessors.push({ bufferView: push(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength), target), componentType, count, type, ...extra });
  return accessors.length - 1;
};
const attributes = {};
const P = new Float32Array(n * 3);
const N = new Float32Array(n * 3);
const T = new Float32Array(n * 2);
kept.forEach((v, i) => {
  for (let k = 0; k < 3; k++) {
    P[i * 3 + k] = skin ? pos[v * 3 + k] : (pos[v * 3 + k] - mid[k]) * scale + (k === 1 ? o.lift : 0);
    N[i * 3 + k] = nor[v * 3 + k];
  }
  T.set(uv.subarray(v * 2, v * 2 + 2), i * 2);
});
const span = [0, 1, 2].map((k) => { const l = Array.from({ length: n }, (_, i) => P[i * 3 + k]); return [Math.min(...l), Math.max(...l)]; });
attributes.POSITION = acc(P, "VEC3", 5126, n, { min: span.map((s) => s[0]), max: span.map((s) => s[1]) });
attributes.NORMAL = acc(N, "VEC3", 5126, n);
attributes.TEXCOORD_0 = acc(T, "VEC2", 5126, n);
if (skin) {
  const J = new Uint8Array(n * 4);
  const W = new Float32Array(n * 4);
  kept.forEach((v, i) => { J.set(joints.subarray(v * 4, v * 4 + 4), i * 4); W.set(weights.subarray(v * 4, v * 4 + 4), i * 4); });
  attributes.JOINTS_0 = acc(J, "VEC4", 5121, n);
  attributes.WEIGHTS_0 = acc(W, "VEC4", 5126, n);
}
const indices = acc(Uint16Array.from(idx), "SCALAR", 5123, idx.length, {}, 34963);

const img = doc.images[doc.textures[doc.materials[0].pbrMetallicRoughness.baseColorTexture.index].source];
const iv = doc.bufferViews[img.bufferView];
const png = bin.subarray(iv.byteOffset ?? 0, (iv.byteOffset ?? 0) + iv.byteLength);
const webp = await sharp(png).resize(o.tex, o.tex, { kernel: "lanczos3" }).webp({ quality: o.quality }).toBuffer();
const picture = push(webp);

const out = {
  asset: { version: "2.0" }, scene: 0, extensionsUsed: ["EXT_texture_webp"], extensionsRequired: ["EXT_texture_webp"],
  scenes: [{ nodes: [0] }], nodes: [{ name: o.name, mesh: 0 }],
  meshes: [{ primitives: [{ attributes, indices, material: 0 }] }],
  materials: [{ doubleSided: true, pbrMetallicRoughness: { roughnessFactor: 0.75, metallicFactor: 0, baseColorTexture: { index: 0 } } }],
  textures: [{ sampler: 0, extensions: { EXT_texture_webp: { source: 0 } } }], samplers: [{ magFilter: 9729, minFilter: 9987 }], images: [{ bufferView: picture, mimeType: "image/webp" }],
};
if (skin) {
  out.nodes = doc.nodes.map((q, i) => (i === node ? { ...q, mesh: 0, skin: 0 } : q));
  out.scenes = [{ nodes: (doc.scenes?.[0].nodes ?? [0]).slice() }];
  const raw = (i) => { const a = doc.accessors[i]; const v = get(i); return acc(v, a.type, a.componentType, a.count, { ...(a.min && { min: a.min }), ...(a.max && { max: a.max }) }, 0); };
  out.skins = [{ ...skin, inverseBindMatrices: raw(skin.inverseBindMatrices) }];
  const seen = new Map();
  const once = (i) => { if (!seen.has(i)) seen.set(i, raw(i)); return seen.get(i); };
  // Scale tracks of these rigs never change anything.
  out.animations = doc.animations.map((c) => {
    const samplers = [];
    const channels = c.channels.filter((h) => h.target.path !== "scale").map((h) => { const s = c.samplers[h.sampler]; samplers.push({ ...s, input: once(s.input), output: once(s.output) }); return { ...h, sampler: samplers.length - 1 }; });
    return { name: c.name, channels, samplers };
  });
}
out.accessors = accessors;
out.bufferViews = views.map(({ target, ...v }) => ({ ...v, ...(target && { target }) }));
out.buffers = [{ byteLength: len }];
let json = Buffer.from(JSON.stringify(out));
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)]);
let body = Buffer.concat(parts);
body = Buffer.concat([body, Buffer.alloc((4 - (body.length % 4)) % 4)]);
const head = Buffer.alloc(20);
head.write("glTF", 0);
head.writeUInt32LE(2, 4);
head.writeUInt32LE(28 + json.length + body.length, 8);
head.writeUInt32LE(json.length, 12);
head.write("JSON", 16);
const mark = Buffer.alloc(8);
mark.writeUInt32LE(body.length, 0);
mark.write("BIN\0", 4);
await writeFile(dst, Buffer.concat([head, json, mark, body]));
console.log(dst.split("/").pop(), "tris", idx.length / 3, "verts", n, "kb", Math.round((28 + json.length + body.length) / 1024), "err", error.toFixed(4), "box", span.map((s) => (s[1] - s[0]).toFixed(2)).join("×"));
