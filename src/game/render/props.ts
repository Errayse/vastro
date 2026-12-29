import * as THREE from "three";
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
