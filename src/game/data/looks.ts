import { BIOMES, type Biome } from "./biomes";
import { scaleOf } from "../world/lands";
import { RULES, type Level, type Mood } from "./levels";

const mix = (a: number, b: number, k: number) => {
  const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - k) + ((b >> s) & 255) * k) << s;
  return ch(16) | ch(8) | ch(0);
};

const MOOD: Record<Mood, (b: Biome) => Partial<Biome>> = {
  clear: () => ({}),
  mist: (b) => ({
    fogDensity: b.fogDensity * 1.45, fog: mix(b.fog, b.skyLow, 0.3), skyMid: mix(b.skyMid, b.fog, 0.55), skyLow: mix(b.skyLow, b.fog, 0.4),
    moonIntensity: b.moonIntensity * 0.8, air: { ...b.air, density: b.air.density * 1.4 },
  }),
  dusk: (b) => ({
    skyMid: mix(b.skyMid, 0xb0486a, 0.45), skyLow: mix(b.skyLow, 0xffa060, 0.5), fog: mix(b.fog, 0xa0586a, 0.4),
    hemiSky: mix(b.hemiSky, 0xffc0a0, 0.35), moon: mix(b.moon, 0xffc890, 0.5),
  }),
  night: (b) => ({
    skyTop: mix(b.skyTop, 0x02030c, 0.6), skyMid: mix(b.skyMid, 0x0a1030, 0.55), skyLow: mix(b.skyLow, 0x1c2a5c, 0.5), fog: mix(b.fog, 0x141c44, 0.55),
    moonIntensity: b.moonIntensity * 0.85, hemiGround: mix(b.hemiGround, 0x10142c, 0.3), air: { ...b.air, density: b.air.density * 1.5, size: b.air.size * 1.15 },
  }),
};

/** No sky and no moon: darkness of the chapter's own colour, and what grows and stands without the sun. */
const underground = (b: Biome): Partial<Biome> => {
  const dark = mix(b.fog, 0x05060f, 0.8);
  return {
    skyTop: dark, skyMid: dark, skyLow: mix(b.skyLow, dark, 0.75), fog: dark, fogDensity: 0.0165, moonIntensity: 0.25,
    hemiSky: mix(b.hemiSky, 0x20264a, 0.45), hemiGround: mix(b.hemiGround, 0x1a1c38, 0.35),
    trees: [["mushroom"], ["pillar", "gear"], ["crystal"]][BIOMES.indexOf(b)], air: { ...b.air, x: 0.15, y: 0.12 },
  };
};

/** The abyss has only the light that the crew brings along. */
const abyss = (b: Biome): Partial<Biome> => ({
  skyTop: 0x010104, skyMid: 0x010104, skyLow: 0x020208, fog: 0x010105, fogDensity: 0.03, moonIntensity: 0,
  grassA: mix(b.grassA, 0x2c2a34, 0.8), grassB: mix(b.grassB, 0x4a4650, 0.8), dirt: mix(b.dirt, 0x6a6470, 0.6), rock: mix(b.rock, 0x3a3644, 0.6), rockHi: mix(b.rockHi, 0x6e6878, 0.6),
  hemiSky: 0x141a30, hemiGround: 0x06060e, tip: 0x1c2434, mote: 0x3a4a78, trees: ["mushroom", "crystal"], props: ["rock_a", "rock_a", "rock_b", "rock_b", "pillar", "statue"],
  landmarks: [["shellbig"], ["gear"], ["face", "hand"]][BIOMES.indexOf(b)], air: { x: 0.1, y: -0.18, size: 0.7, density: 260 },
});

/** The chapter's colours and models under the name, mood and rule of a level. */
export function levelLook(l: Level): Biome {
  const b = BIOMES[l.chapter];
  const look = { ...b, ...MOOD[l.mood ?? "clear"](b) };
  if (l.land === "cave") Object.assign(look, underground(b));
  if (l.depth) return { ...look, ...abyss(b), name: l.name, lore: l.lore };
  // Over a wide land one sees farther, or it would not look wide.
  return { ...look, fogDensity: look.fogDensity / scaleOf(l) ** 0.4, name: l.name, lore: l.lore, power: BIOMES[RULES.indexOf(l.rule)].power };
}
