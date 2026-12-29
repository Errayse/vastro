// Godot не читает сжатые координаты (KHR_mesh_quantization): раскрываем их в обычные числа.
export function plain(glb) {
  const size = glb.readUInt32LE(12);
  const j = JSON.parse(glb.subarray(20, 20 + size).toString());
  if (!j.extensionsRequired?.includes("KHR_mesh_quantization")) return glb;
  const bin = glb.subarray(20 + size + 8);
  const N = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const read = { 5120: ["readInt8", 1, 127], 5121: ["readUInt8", 1, 255], 5122: ["readInt16LE", 2, 32767], 5123: ["readUInt16LE", 2, 65535], 5126: ["readFloatLE", 4, 1] };
  const parts = [bin.subarray(0, j.buffers[0].byteLength)];
  let end = parts[0].length;
  const add = (b) => {
    const pad = (4 - (end % 4)) % 4;
    parts.push(Buffer.alloc(pad), b);
    j.bufferViews.push({ buffer: 0, byteOffset: end + pad, byteLength: b.length, target: 34962 });
    end += pad + b.length;
    return j.bufferViews.length - 1;
  };
  const used = new Set(j.meshes.flatMap((m) => m.primitives.flatMap((p) => Object.entries(p.attributes).filter(([k]) => !/JOINTS|WEIGHTS/.test(k)).map(([, v]) => v))));
  for (const i of used) {
    const a = j.accessors[i];
    if (a.componentType === 5126) continue;
    const v = j.bufferViews[a.bufferView], [fn, w, max] = read[a.componentType], n = N[a.type];
    const step = v.byteStride ?? n * w, from = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const out = Buffer.alloc(a.count * n * 4);
    const dec = (x) => (a.normalized ? Math.max(x / max, -1) : x);
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out.writeFloatLE(dec(bin[fn](from + k * step + c * w)), (k * n + c) * 4);
    if (a.min) { a.min = a.min.map(dec); a.max = a.max.map(dec); }
    Object.assign(a, { componentType: 5126, bufferView: add(out), byteOffset: 0 });
    delete a.normalized;
  }
  for (const k of ["extensionsRequired", "extensionsUsed"]) j[k] = j[k]?.filter((e) => e !== "KHR_mesh_quantization");
  for (const m of j.meshes) delete m.extras;
  j.buffers[0].byteLength = end;
  const pad = (b, fill) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);
  const text = pad(Buffer.from(JSON.stringify(j)), 32), data = pad(Buffer.concat(parts), 0);
  const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32LE(x, i * 4)); return b; };
  return Buffer.concat([u32(0x46546c67, 2, 28 + text.length + data.length, text.length, 0x4e4f534a), text, u32(data.length, 0x4e4942), data]);
}
