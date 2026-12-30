import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { readFile } from "../../lib/files";

export interface Model {
  scene: THREE.Group;
  clips: THREE.AnimationClip[];
}

export const PROP_MODELS = [
  "tram", "beacon", "chest", "altar", "well", "tree_a", "tree_b", "tree_c", "mushroom", "rock_a", "rock_b", "arch", "pillar",
  "crystal", "lamp", "gear", "statue", "jumppad",
  "boat", "shellbig", "boiler", "clock", "face", "hand", "valve", "forge", "vent", "mailbox",
  "heap", "snuffer", "cups", "horse", "blocks", "doorway", "chair",
] as const;
export const CHAR_MODELS = [
  "c_gunner", "c_runner", "c_stoker", "c_stargazer",
  "vera", "keeper", "brute", "ringer", "shade", "moth", "mourner", "wick", "mothqueen", "eclipse", "crab", "jelly", "cog", "gunner", "doll", "weaver", "anchor",
  "w_revolver", "w_smg", "w_shotgun", "w_rail", "w_launcher", "w_tesla", "w_bow", "w_flame", "w_disc", "w_needle",
  "w_salute", "w_spinner", "w_match", "w_hopper", "w_swift", "w_twins", "w_cannon", "w_mine", "w_hammer", "w_thread", "w_pleiad", "w_scythe",
  "kroha", "sooter", "blind", "palm", "nanny", "heart", "cap", "choir", "cradle", "stalker", "amalgam", "bell", "w_vein", "w_maw", "w_pupil",
] as const;

/** Furniture of the camps. */
export const CAMP_MODELS = [
  "camp_dummy", "camp_tent", "camp_campfire", "camp_bench", "camp_rack", "camp_mirror", "camp_seat", "camp_table", "camp_crates", "camp_map", "camp_gramophone",
] as const;

const cache = new Map<string, Model>();

/** Loads every model once. A broken file is replaced by a simple shape so the game stays playable. */
export async function loadModels(onProgress: (f: number) => void) {
  const loader = new GLTFLoader();
  const names = [...PROP_MODELS, ...CHAR_MODELS, ...CAMP_MODELS].filter((n) => !cache.has(n));
  let done = 0;
  await Promise.all(
    names.map(async (n) => {
      try {
        const g = await loader.parseAsync(await readFile(`models/${n}.glb`), "");
        cache.set(n, { scene: g.scene, clips: g.animations });
      } catch (err) {
        console.warn(`Model ${n} failed to load`, err);
        const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.6, 1), new THREE.MeshStandardMaterial({ color: 0x8a70c8 }));
        cache.set(n, { scene: new THREE.Group().add(m), clips: [] });
      }
      onProgress(++done / names.length);
    }),
  );
}

export function model(name: string): Model {
  const m = cache.get(name);
  if (!m) throw new Error(`Model ${name} is not loaded`);
  return m;
}

/** Bakes a static model into one geometry and its texture. */
export function staticMesh(name: string): { geometry: THREE.BufferGeometry; map: THREE.Texture | null } {
  const { scene } = model(name);
  scene.updateMatrixWorld(true);
  let found: THREE.Mesh | null = null;
  scene.traverse((o) => {
    if (!found && o instanceof THREE.Mesh) found = o;
  });
  const mesh = found as THREE.Mesh | null;
  if (!mesh) return { geometry: new THREE.IcosahedronGeometry(0.5, 1), map: null };
  const geometry = mesh.geometry.clone();
  // Quantised attributes cannot take a matrix without losing range: widen them first.
  for (const key of ["position", "normal"]) {
    const a = geometry.getAttribute(key);
    if (!a) continue;
    const f = new Float32Array(a.count * 3);
    for (let i = 0; i < a.count; i++) {
      f[i * 3] = a.getX(i);
      f[i * 3 + 1] = a.getY(i);
      f[i * 3 + 2] = a.getZ(i);
    }
    geometry.setAttribute(key, new THREE.BufferAttribute(f, 3));
  }
  geometry.applyMatrix4(mesh.matrixWorld);
  const mat = mesh.material as THREE.MeshStandardMaterial;
  return { geometry, map: mat.map ?? null };
}
