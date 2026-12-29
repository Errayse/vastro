// Переносит данные текущей игры в проект Godot: уровни, цвета островов, оружие, врагов
// и контрольные суммы островов, по которым --check сверяет обе версии.
// Запуск из корня репозитория: node godot/tools/export-data.mjs
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "vite";
import { plain } from "./plain-glb.mjs";

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "error", optimizeDeps: { noDiscovery: true } });
const load = (p) => vite.ssrLoadModule(p);
const out = new URL("../data/", import.meta.url).pathname;
const root = new URL("../../", import.meta.url).pathname;
try {
  const { LEVELS } = await load("/src/game/data/levels.ts");
  const { levelLook } = await load("/src/game/data/looks.ts");
  const { PLACED } = await load("/src/game/data/story.ts");
  const { WEAPONS } = await load("/src/game/data/weapons.ts");
  const { ENEMIES } = await load("/src/game/data/enemies.ts");
  const { SOLID, World } = await load("/src/game/world/world.ts");
  const save = (name, v) => writeFileSync(out + name, JSON.stringify(v, null, 1) + "\n");
  save("game.json", { placed: PLACED, solid: SOLID, weapons: WEAPONS, enemies: ENEMIES, levels: LEVELS.map((l) => ({ ...l, look: levelLook(l) })) });
  const ref = [];
  for (const l of LEVELS) for (const seed of [1, 20261229]) {
    const t = performance.now();
    const w = new World(seed, l.chapter, l);
    ref.push({ id: l.id, seed, sum: w.sum, grid: w.grid, attempt: w.attempt, colliders: w.colliders.length, props: w.props.length, pois: w.pois.length, pads: w.pads.length, islets: w.islets.length, vents: w.vents.length, ms: Math.round(performance.now() - t) });
  }
  save("reference.json", ref);
} finally {
  await vite.close();
}

const models = ["tram", "beacon", "chest", "altar", "well", "tree_a", "mushroom", "rock_a", "rock_b", "arch", "pillar", "lamp", "statue", "boat", "shellbig", "crystal", "valve", "mailbox", "jumppad",
  "c_gunner", "shade", "moth", "crab", "jelly", "mothqueen", "w_revolver", "w_shotgun", "w_smg", "w_match"];
const sounds = ["amb_tide", "amb_wind", "isle_drip", "isle_bird", "isle_leaves", "music_calm", "music_combat", "music_boss", "music_victory", "ammo_low", "beacon_done", "beacon_loop", "beacon_start", "blade_hit", "boss_death", "boss_intro", "boss_roar",
  "crab_block", "crab_charge", "dash", "downed", "empty_click", "enemy_death_big", "enemy_death_small", "enemy_leap", "enemy_shoot", "enemy_spawn", "elite_spawn", "explosion", "footstep_1", "footstep_2", "footstep_3", "grapple_attach", "grapple_fire", "heal", "hit", "hit_crit", "hurt",
  "ignite", "jelly_zap", "jump", "jump_double", "jumppad", "kill", "land", "moth_screech", "pickup_spark", "chest_open", "reload_end", "reload_start", "shot_match", "shot_revolver", "shot_shotgun", "shot_smg", "shot_sub", "shot_tail", "slam", "slide_loop", "tide_fall", "tide_rise", "tram_arrive", "ui_click", "weapon_swap", "wave_warning", "casing_1", "casing_2", "splash_1", "splash_2"];
for (const [dir, ext, list] of [["models", "glb", models], ["audio", "mp3", sounds]]) {
  mkdirSync(`${root}godot/assets/${dir}`, { recursive: true });
  for (const n of list) {
    const from = `${root}public/${dir}/${n}.${ext}`, to = `${root}godot/assets/${dir}/${n}.${ext}`;
    if (ext === "glb") writeFileSync(to, plain(readFileSync(from)));
    else copyFileSync(from, to);
  }
}
const gains = JSON.parse(readFileSync(`${root}public/audio/manifest.json`, "utf8"));
writeFileSync(`${out}audio.json`, JSON.stringify(Object.fromEntries([...sounds].sort().map((n) => [n, { gain: gains[n]?.gain ?? 1 }])), null, 1) + "\n");
