import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { staticMesh } from "./assets";
import { stuffOf, stylize } from "./materials";

/** Camp furniture: feet on the ground, front to +z, sizes in metres as they are in the files. */
export type Furniture = "tent" | "campfire" | "bench" | "rack" | "mirror" | "seat" | "table" | "crates" | "map" | "gramophone";

export function furniture(kind: Furniture, shadow: boolean): THREE.Mesh {
  const { geometry, map } = staticMesh(`camp_${kind}`);
  const m = new THREE.Mesh(geometry, stylize(new THREE.MeshStandardMaterial({ map, roughness: 0.8, side: kind === "tent" ? THREE.DoubleSide : THREE.FrontSide }), { glow: 1.1, rim: 0.3, stuff: stuffOf(`camp_${kind}`), size: 0.5 }));
  m.castShadow = m.receiveShadow = shadow;
  return m;
}

/** A shape of one colour; the texture belongs to nobody, so it can simply be disposed. */
export function plain(geometry: THREE.BufferGeometry, color: number, glow = 0): THREE.Mesh {
  return new THREE.Mesh(geometry, stylize(new THREE.MeshStandardMaterial({ color, roughness: 0.75, emissive: color, emissiveIntensity: glow }), { glow: 0.4, rim: 0.3, stuff: { grain: 1, gloss: 0.15 }, size: 0.5 }));
}

type Piece = readonly [geometry: THREE.BufferGeometry, color: number];

/** Several shapes of different colours in one mesh. */
export function crafted(pieces: readonly Piece[], stuff: "wood" | "brass" = "wood"): THREE.Mesh {
  const c = new THREE.Color();
  const list = pieces.map(([geometry, color]) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (g !== geometry) geometry.dispose();
    c.setHex(color);
    g.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: g.getAttribute("position").count }, () => [c.r, c.g, c.b]).flat(), 3));
    return g;
  });
  const merged = mergeGeometries(list);
  for (const g of list) g.dispose();
  const metal = stuff === "brass";
  return new THREE.Mesh(merged, stylize(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: metal ? 0.35 : 0.75, metalness: metal ? 0.8 : 0 }), { glow: 0, rim: 0.3, stuff: { grain: 1, gloss: 0.15 }, size: 0.5 }));
}

const WOOD = 0x9a7453;
const DARK = 0x6d4f3e;
const IRON = 0x35323e;
const BRASS = 0xb8894c;

/** A body turned around the vertical. Points are [height, radius]. */
const turned = (points: readonly (readonly [number, number])[], sides = 12) => new THREE.LatheGeometry(points.map(([y, r]) => new THREE.Vector2(Math.max(r, 0.0001), y)), sides);

/** A pole hewn by hand: it is never quite straight, and iron holds its head. The top is at 0. */
export function pole(h: number, own: number): THREE.Mesh {
  const g = new THREE.CylinderGeometry(0.055, 0.085, h, 9, 10).translate(0, -h / 2, 0);
  const at = g.getAttribute("position");
  for (let i = 0; i < at.count; i++) {
    const y = at.getY(i);
    const a = Math.atan2(at.getZ(i), at.getX(i));
    const k = 1 + 0.1 * Math.sin(a * 3 + own * 7 + y * 2.3);
    const lean = Math.sin((-y / h) * Math.PI) * 0.05;
    at.setXYZ(i, at.getX(i) * k + lean * Math.cos(own * 5), y, at.getZ(i) * k + lean * Math.sin(own * 5));
  }
  g.computeVertexNormals();
  const hook = new THREE.TorusGeometry(0.075, 0.013, 7, 16, Math.PI * 1.35);
  return crafted([
    [g, DARK],
    [turned([[-0.16, 0.06], [-0.16, 0.078], [-0.15, 0.082], [-0.05, 0.079], [-0.04, 0.074], [-0.04, 0.06]]), IRON],
    [turned([[-0.05, 0.06], [0, 0.085], [0.02, 0.08], [0.05, 0.03], [0.09, 0.036], [0.12, 0.022], [0.13, 0]]), BRASS],
    [hook.translate(0, -0.03, 0), IRON],
    [turned([[-h - 0.05, 0.19], [-h + 0.06, 0.16], [-h + 0.16, 0.1], [-h + 0.17, 0.05]], 9), 0x55525e],
  ]);
}

/** A board of three planks on a post, front to +z, feet at 0. */
export function signpost(): THREE.Mesh {
  const pieces: Piece[] = [
    [new THREE.CylinderGeometry(0.05, 0.065, 1.85, 9).translate(0, 0.92, -0.075), DARK],
    [turned([[1.84, 0.052], [1.87, 0.07], [1.9, 0.064], [1.95, 0]]).translate(0, 0, -0.075), BRASS],
    [turned([[-0.05, 0.2], [0.05, 0.17], [0.13, 0.1], [0.14, 0.05]], 9).translate(0, 0, -0.075), 0x55525e],
  ];
  for (let i = 0; i < 3; i++) {
    const w = [1.24, 1.31, 1.2][i];
    pieces.push([new RoundedBoxGeometry(w, 0.192, 0.055, 2, 0.016).rotateZ([0.008, -0.006, 0.01][i]).translate([0.015, -0.02, 0.01][i], 1.2 + i * 0.2, 0), [WOOD, 0xa67f5c, 0x8c6849][i]]);
  }
  for (const x of [-0.46, 0.46]) {
    pieces.push([new RoundedBoxGeometry(0.07, 0.62, 0.024, 2, 0.008).translate(x, 1.4, 0.026), IRON]);
    for (let i = 0; i < 3; i++) pieces.push([new THREE.SphereGeometry(0.017, 8, 6).scale(1, 1, 0.6).translate(x, 1.2 + i * 0.2, 0.041), BRASS]);
  }
  return crafted(pieces);
}

/** A round step of planks inside an iron hoop, the top at 0.07. */
export function dais(r: number): THREE.Mesh {
  const pieces: Piece[] = [[turned([[-0.07, r + 0.06], [0.035, r + 0.045], [0.052, r + 0.03], [0.052, r - 0.02]], 48), IRON]];
  const n = 9;
  const w = (r * 2) / n;
  for (let i = 0; i < n; i++) {
    const x = -r + w * (i + 0.5);
    const half = Math.sqrt(Math.max(r * r - Math.max(Math.abs(x) - w * 0.2, 0) ** 2, 0.02)) * 0.985;
    pieces.push([new RoundedBoxGeometry(w - 0.012, 0.09, half * 2, 2, 0.012).translate(x, 0.024, 0), [WOOD, 0xa67f5c, 0x876446][(i * 5) % 3]]);
  }
  for (let i = 0; i < 10; i++) pieces.push([new THREE.SphereGeometry(0.02, 8, 6).translate(Math.cos((i / 10) * Math.PI * 2) * (r + 0.05), 0, Math.sin((i / 10) * Math.PI * 2) * (r + 0.05)), BRASS]);
  return crafted(pieces);
}

/** A bulb hangs from 0 down: only the glass may be coloured, so the caps are a second shape. */
export const bulbGlass = () => turned([[-0.235, 0], [-0.23, 0.03], [-0.2, 0.066], [-0.16, 0.083], [-0.12, 0.074], [-0.085, 0.045], [-0.07, 0.034]], 14);
export const bulbCap = () => turned([[-0.085, 0.036], [-0.08, 0.043], [-0.065, 0.038], [-0.055, 0.043], [-0.04, 0.038], [-0.03, 0.042], [-0.015, 0.02], [0.02, 0.012], [0.03, 0]], 10);

/** The drop that heals: a cut stone held by two brass hoops. All drops share the shapes and the paints. */
export class Phials {
  private readonly stone = new THREE.OctahedronGeometry(0.17, 0).scale(0.82, 1.35, 0.82);
  private readonly heart = new THREE.OctahedronGeometry(0.08, 0).scale(0.8, 1.5, 0.8);
  private readonly hoops = mergeGeometries([
    new THREE.TorusGeometry(0.245, 0.012, 8, 40),
    new THREE.TorusGeometry(0.205, 0.009, 8, 36).rotateY(Math.PI / 2),
    ...[-1, 1].map((s) => new THREE.SphereGeometry(0.026, 10, 8).translate(0, s * 0.245, 0)),
  ]);
  private readonly glass = stylize(new THREE.MeshStandardMaterial({ color: 0x35d89c, emissive: 0x1fbf86, emissiveIntensity: 0.9, roughness: 0.08, transparent: true, opacity: 0.72, flatShading: true }), { glow: 0, rim: 1.4, plain: true });
  private readonly light = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xb8ffe4).multiplyScalar(1.9) });
  private readonly brass = stylize(new THREE.MeshStandardMaterial({ color: 0xd9a75e, metalness: 0.85, roughness: 0.3 }), { glow: 0, rim: 0.6, plain: true });

  make(): THREE.Mesh {
    const m = new THREE.Mesh(this.hoops, this.brass);
    m.add(new THREE.Mesh(this.heart, this.light), new THREE.Mesh(this.stone, this.glass));
    return m;
  }

  dispose() {
    for (const d of [this.stone, this.heart, this.hoops, this.glass, this.light, this.brass]) d.dispose();
  }
}

/** The words of a wooden board. */
export function lettering(text: string, w: number, h: number): THREE.Mesh {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = Math.round((256 * h) / w);
  const x = c.getContext("2d") as CanvasRenderingContext2D;
  x.fillStyle = "#ffe2b0";
  x.font = `700 ${Math.round(c.height * 0.66)}px 'Golos Text', system-ui, sans-serif`;
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.fillText(text, 128, c.height * 0.54, 236);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }));
}
