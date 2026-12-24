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
  trees: readonly string[];
  props: readonly string[];
  mote: number;
}

export const BIOMES: readonly Biome[] = [
  {
    name: "Сады Отлива", subtitle: "Остров первый",
    lore: "Когда звезда погасла, море ушло. Сады остались ждать прилива и научились светиться сами.",
    skyTop: 0x0c1a3f, skyMid: 0x1d5673, skyLow: 0x63b7ab, aurora: 0x54ffc8,
    fog: 0x2f7280, fogDensity: 0.0078,
    grassA: 0x1f6d68, grassB: 0x6fcf97, dirt: 0x6d7f78, rock: 0x4a5a78, rockHi: 0x8fa3b8, tip: 0xb9ffd0,
    hemiSky: 0x8fd3e6, hemiGround: 0x24505a, moon: 0xbfe6ff, moonIntensity: 2.1,
    trees: ["tree_a", "tree_a", "mushroom"], props: ["rock_a", "rock_a", "rock_b", "pillar", "statue", "lamp", "arch"], mote: 0x9affe0,
  },
  {
    name: "Янтарные террасы", subtitle: "Остров второй",
    lore: "Здесь варили свет в медных котлах. Котлы остыли, а механизмы всё ещё видят сны о полудне.",
    skyTop: 0x241545, skyMid: 0x8a3a63, skyLow: 0xffa565, aurora: 0xff9a6a,
    fog: 0x9a5560, fogDensity: 0.0082,
    grassA: 0xa3522f, grassB: 0xf2b04e, dirt: 0x9c6a50, rock: 0x6d3f55, rockHi: 0xd08a70, tip: 0xffe49a,
    hemiSky: 0xffc3a0, hemiGround: 0x5a2c4a, moon: 0xffd9b0, moonIntensity: 2.2,
    trees: ["tree_b", "tree_b"], props: ["gear", "rock_b", "rock_a", "gear", "pillar", "lamp", "arch"], mote: 0xffcf7a,
  },
  {
    name: "Фарфоровая пустошь", subtitle: "Остров последний",
    lore: "Тут упал самый большой осколок. Всё живое побелело и застыло, глядя на небо.",
    skyTop: 0x0b0b2c, skyMid: 0x3c3a8c, skyLow: 0xb79be8, aurora: 0x8f7bff,
    fog: 0x5a55a0, fogDensity: 0.0075,
    grassA: 0x6a72b8, grassB: 0xd8d4ff, dirt: 0x9a96c8, rock: 0x50508c, rockHi: 0xc8c4f0, tip: 0xffffff,
    hemiSky: 0xc0c0ff, hemiGround: 0x3a3570, moon: 0xe0dcff, moonIntensity: 2.2,
    trees: ["tree_c", "tree_c", "crystal"], props: ["crystal", "rock_b", "statue", "pillar", "arch", "crystal", "lamp"], mote: 0xd0c0ff,
  },
];
