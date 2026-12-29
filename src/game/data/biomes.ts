export interface Biome {
  name: string;
  subtitle: string;
  lore: string;
  skyTop: number;
  skyMid: number;
  skyLow: number;
  aurora: number;
  fog: number;
  fogDensity: number;
  grassA: number;
  grassB: number;
  dirt: number;
  rock: number;
  rockHi: number;
  tip: number;
  hemiSky: number;
  hemiGround: number;
  moon: number;
  moonIntensity: number;
  /** The colour of a second kind of stone and of its veins, and flowers in the grass. */
  vein: number;
  bloom: number;
  /** Leaves, petals or ash carried by the wind. */
  drift: { kind: "petal" | "leaf" | "flake"; color: number; color2: number };
  /** Picture tint: what the shadows and the lights lean to. */
  tint: { low: number; high: number };
  /** What the roads are laid with, the metal in the joints (null leaves moss there), and how much water stands in the hollows, 0 to 1. */
  paving: "path" | "tiles" | "glaze";
  inlay: number | null;
  wet: number;
  trees: readonly string[];
  props: readonly string[];
  mote: number;
  /** Big things of this island only, placed few and far apart. */
  landmarks: readonly string[];
  /** Terrain: height range, terrace step, hill size, small bumps, and round craters. */
  land: { amp: number; step: number; freq: number; bump: number; craters: number };
  gravity: number;
  /** Drift of the particles in the air: metres per second, and how much they stretch along it. */
  air: { x: number; y: number; size: number; density: number };
  power: { name: string; warn: string; act: string };
  ambience: string;
  /** Sounds of the place that are heard now and then. */
  calls: readonly string[];
}

export const BIOMES: readonly Biome[] = [
  {
    name: "Сады Отлива", subtitle: "Остров первый",
    lore: "Когда звезда погасла, море ушло. Сады остались ждать прилива и научились светиться сами.",
    skyTop: 0x0c1a3f, skyMid: 0x1d5673, skyLow: 0x63b7ab, aurora: 0x54ffc8,
    fog: 0x2f7280, fogDensity: 0.0078,
    grassA: 0x1d6a5c, grassB: 0x74bf72, dirt: 0xa08c70, rock: 0x4c5674, rockHi: 0xa9a7b4, tip: 0xd4f7a0,
    hemiSky: 0x86c4dc, hemiGround: 0x2a5050, moon: 0xffd6ac, moonIntensity: 3,
    vein: 0x4fae9c, bloom: 0xff9ed2, drift: { kind: "petal", color: 0xffb8dc, color2: 0xbff5e6 }, tint: { low: 0x18466a, high: 0xffe6c4 },
    paving: "path", inlay: null, wet: 0.85,
    trees: ["tree_a", "tree_a", "mushroom"], props: ["rock_a", "rock_a", "rock_b", "pillar", "statue", "lamp", "arch"], mote: 0x9affe0,
    landmarks: ["boat", "shellbig"], land: { amp: 19, step: 4.8, freq: 0.0115, bump: 1.6, craters: 0 }, gravity: 1, air: { x: 0.5, y: 0.35, size: 1, density: 420 },
    power: { name: "Прилив", warn: "Море возвращается", act: "Вода замедляет, но заклинания в ней готовы вдвое быстрее" }, ambience: "amb_tide", calls: ["isle_drip", "isle_drip", "isle_bird", "isle_leaves"],
  },
  {
    name: "Янтарные террасы", subtitle: "Остров второй",
    lore: "Здесь варили свет в медных котлах. Котлы остыли, а механизмы всё ещё видят сны о полудне.",
    skyTop: 0x241545, skyMid: 0x8a3a63, skyLow: 0xffa565, aurora: 0xff9a6a,
    fog: 0x9a5560, fogDensity: 0.0082,
    grassA: 0x7d5a34, grassB: 0xd9b45e, dirt: 0x9a7f74, rock: 0x4e3f5e, rockHi: 0xa98c92, tip: 0xfff0b4,
    hemiSky: 0xa99adc, hemiGround: 0x54344c, moon: 0xffdcb0, moonIntensity: 3.2,
    vein: 0x3fa08e, bloom: 0xfff0b8, drift: { kind: "leaf", color: 0xf2a03c, color2: 0xc8452e }, tint: { low: 0x3a2a68, high: 0xffdca0 },
    paving: "tiles", inlay: 0xa8743c, wet: 0.5,
    trees: ["tree_b", "tree_b"], props: ["gear", "rock_b", "rock_a", "gear", "pillar", "lamp", "arch"], mote: 0xffcf7a,
    landmarks: ["boiler", "clock"], land: { amp: 31, step: 7.4, freq: 0.0125, bump: 1.7, craters: 0 }, gravity: 1, air: { x: 1.4, y: 1.7, size: 0.72, density: 620 },
    power: { name: "Гейзеры", warn: "Котлы дышат", act: "Встань на решётку, и пар подбросит тебя" }, ambience: "amb_gears", calls: ["amber_creak", "amber_creak", "amber_steam", "amber_bell"],
  },
  {
    name: "Фарфоровая пустошь", subtitle: "Остров последний",
    lore: "Тут упал самый большой осколок. Всё живое побелело и застыло, глядя на небо.",
    skyTop: 0x0b0b2c, skyMid: 0x3c3a8c, skyLow: 0xb79be8, aurora: 0x8f7bff,
    fog: 0x5a55a0, fogDensity: 0.0075,
    grassA: 0x7278a8, grassB: 0xd3cfe6, dirt: 0xb9b2c6, rock: 0x565a86, rockHi: 0xd8d2e4, tip: 0xffffff,
    hemiSky: 0xaab4f0, hemiGround: 0x44406a, moon: 0xffdcc8, moonIntensity: 2.8,
    vein: 0xe0b45c, bloom: 0x9fd8ff, drift: { kind: "flake", color: 0xffffff, color2: 0xcfc6ff }, tint: { low: 0x2a2c78, high: 0xffeadc },
    paving: "glaze", inlay: 0xf0be62, wet: 0.62,
    trees: ["tree_c", "tree_c", "crystal"], props: ["crystal", "rock_b", "statue", "pillar", "arch", "crystal", "lamp"], mote: 0xd0c0ff,
    landmarks: ["face", "hand"], land: { amp: 23, step: 0, freq: 0.0145, bump: 2.6, craters: 9 }, gravity: 0.74, air: { x: 0.9, y: -1.1, size: 0.62, density: 760 },
    power: { name: "Взгляд", warn: "Затмение открывает глаз", act: "Спрячься за камень так, чтобы не видеть звезду" }, ambience: "amb_void", calls: ["waste_crack", "waste_crack", "waste_sigh", "waste_glass"],
  },
];
