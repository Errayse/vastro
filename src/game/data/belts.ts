import type { Biome } from "./biomes";
import type { EnemyId } from "./enemies";

/** Five floors of the abyss with a look, dwellers and a master of their own. */
export interface Belt {
  id: string;
  name: string;
  /** What the crew reads on entering, one line a floor. */
  lines: readonly string[];
  look: Partial<Biome>;
  /** The cold colour of eyes, hearts and edges. */
  eye: number;
  foes: Partial<Record<EnemyId, number>>;
  /** What pours out when a trial asks for a crowd of the weak. */
  pack: EnemyId;
  /** Lives in the last floor. */
  master: EnemyId;
  /** Sound of the place, and the lone sounds heard in it. */
  hum: string;
  calls: readonly string[];
  /** A page left by somebody who went down before. */
  note: { id: string; title: string; text: string };
}

const BLACK = { moonIntensity: 0, hemiSky: 0x10141c, hemiGround: 0x030305, tip: 0x15171c, fogDensity: 0.04 } as const;

export const BELTS: readonly Belt[] = [
  {
    id: "snuffery", name: "Гасильня", eye: 0xff8a3a, pack: "sooter", master: "cap", hum: "amb_deep_1", calls: ["deep_drip", "deep_metal", "deep_breath", "deep_bell"],
    lines: ["Сюда сносили лампы, которые больше не нужны.", "Сажа падает, как снег. Под ней что-то ходит.", "Кто-то гасит. Кто-то греет руки о то, что осталось.", "Не считайте шаги. Один из них не ваш."],
    look: {
      ...BLACK, skyTop: 0x010101, skyMid: 0x010101, skyLow: 0x020202, fog: 0x010101, grassA: 0x14130f, grassB: 0x26221c, dirt: 0x3c352d, rock: 0x232126, rockHi: 0x4a4640, vein: 0x7a3a18,
      mote: 0x50463c, trees: ["lamp", "lamp", "heap"], props: ["heap", "lamp", "gear", "snuffer", "lamp", "heap"], landmarks: ["snuffer", "boiler"], paving: "tiles", inlay: null, wet: 0.35,
      air: { x: 0.15, y: -0.5, size: 0.75, density: 620 }, tint: { low: 0x0a0a10, high: 0xffd2a0 }, aurora: 0xff8a3a,
    },
    foes: { sooter: 4.2, blind: 3.4, wick: 1.1, moth: 1 },
    note: { id: "deep0", title: "Листок из Гасильни", text: "Пятый день тушу за ними лампы. Они сперва каждую погладят, заглянут внутрь и только потом отпустят. Вчера одна заглянула мне в фонарь, постояла и вздохнула. Не то, говорит. Или мне послышалось..." },
  },
  {
    id: "moat", name: "Фарфоровый ров", eye: 0x58f0e0, pack: "blind", master: "choir", hum: "amb_deep_2", calls: ["deep_drip", "deep_china", "deep_whisper", "deep_china"],
    lines: ["Под ногами хрустит. Это не камни.", "Лица смотрят вверх. Все в одну сторону.", "Голоса спорят и не могут договориться.", "Здесь складывали тех, кто не удался."],
    look: {
      ...BLACK, skyTop: 0x000203, skyMid: 0x000203, skyLow: 0x010405, fog: 0x000304, grassA: 0x142022, grassB: 0x2c3c3e, dirt: 0x5a6a70, rock: 0x202c34, rockHi: 0x5c6e78, vein: 0x2fc6b8, hemiSky: 0x10201f,
      mote: 0x2f8f8a, trees: ["hand", "cups"], props: ["cups", "face", "hand", "cups", "statue", "face"], landmarks: ["face", "cups"], paving: "glaze", inlay: null, wet: 0.95,
      air: { x: 0.1, y: -0.12, size: 0.6, density: 300 }, tint: { low: 0x03181c, high: 0xe6fff8 }, aurora: 0x58f0e0,
    },
    foes: { blind: 3.6, palm: 2.8, doll: 1.8, nanny: 1.1, sooter: 1.6 },
    note: { id: "deep1", title: "Листок изо рва", text: "Не ходите на голоса. Они там спорят, какое у него было лицо. Каждый показывает своё, и никто не помнит. Я сказал, что тоже не помню. Мне подвинулись." },
  },
  {
    id: "quiet", name: "Тихий час", eye: 0xc09cff, pack: "palm", master: "cradle", hum: "amb_deep_3", calls: ["deep_lull", "deep_breath", "deep_box", "deep_whisper"],
    lines: ["Звёзды здесь лежат на полу. Они не греют.", "Кто-то напевает и сбивается на одном месте.", "Половицы скрипят под кем-то, кого не видно.", "Все легли. Никто не спит."],
    look: {
      ...BLACK, skyTop: 0x020106, skyMid: 0x020106, skyLow: 0x05030c, fog: 0x020106, grassA: 0x1a1430, grassB: 0x3a2f5c, dirt: 0x3a3252, rock: 0x1c172e, rockHi: 0x4a4068, vein: 0xe0c070, hemiSky: 0x1a1430,
      mote: 0xd8c8ff, trees: ["blocks", "clock"], props: ["horse", "blocks", "clock", "horse", "blocks", "mailbox"], landmarks: ["horse", "clock"], paving: "tiles", inlay: 0xb08a4a, wet: 0.7,
      air: { x: 0.08, y: 0.16, size: 0.7, density: 760 }, tint: { low: 0x140a2c, high: 0xffe6f4 }, aurora: 0xa678ff,
    },
    foes: { palm: 2.6, nanny: 1.7, sooter: 2, blind: 2.4, mourner: 1.4, weaver: 0.7 },
    note: { id: "deep2", title: "Листок из Тихого часа", text: "Тут всё время кто-то напевает, и всё одно место. Дойдёт до середины и сбивается, начинает сначала. Я уж сам выучил. Легли спать, а я лежу и жду: ну, дальше-то как?" },
  },
  {
    id: "nothing", name: "Ничто", eye: 0xffffff, pack: "blind", master: "stalker", hum: "amb_deep_4", calls: ["deep_breath", "deep_whisper", "deep_step", "deep_bell"],
    lines: ["Ниже этого места никто не рисовал карт.", "Здесь темно даже там, где светло.", "Тот, кто шёл следом, больше не прячется.", "Эхо отвечает раньше, чем вы скажете."],
    look: {
      ...BLACK, skyTop: 0x000000, skyMid: 0x000000, skyLow: 0x000000, fog: 0x000000, fogDensity: 0.047, grassA: 0x0c0c10, grassB: 0x1c1c22, dirt: 0x34343c, rock: 0x18181e, rockHi: 0x74747e, vein: 0xd8d8e8, hemiSky: 0x0c0c12,
      mote: 0xaaaabc, trees: ["doorway", "chair"], props: ["chair", "doorway", "lamp", "statue", "chair", "doorway"], landmarks: ["doorway", "chair"], paving: "glaze", inlay: null, wet: 0.95,
      air: { x: 0, y: 0.5, size: 0.55, density: 520 }, tint: { low: 0x060608, high: 0xf4f4ff }, aurora: 0xffffff,
    },
    foes: { blind: 3, palm: 2.6, sooter: 2.2, nanny: 1.8, doll: 1.6, mourner: 1, brute: 0.8 },
    note: { id: "deep3", title: "Чистый листок", text: "Дальше я ничего не написал. Здесь некому читать, а он читает через плечо." },
  },
];
export const BELT = 5;
export const beltAt = (depth: number) => Math.min(BELTS.length - 1, Math.floor((Math.max(1, depth) - 1) / BELT));
export const beltOf = (depth: number): Belt => BELTS[beltAt(depth)];
/** Below the last belt waits the one they have all grown into, and then each comes back in turn, stronger every time. */
export const masterOf = (depth: number): EnemyId => (depth <= BELTS.length * BELT ? beltOf(depth).master : (["amalgam", ...BELTS.map((b) => b.master)] as const)[(Math.floor(depth / BELT) - BELTS.length - 1) % (BELTS.length + 1)]);

/** What a floor asks of the crew: no two in a row are the same. */
export const TRIALS = ["siege", "hearts", "chase", "hunt", "mute"] as const;
export type Trial = (typeof TRIALS)[number];
export const TRIAL: Record<Trial, { name: string; call: string; hint: string }> = {
  siege: { name: "Осада", call: "Доведите Кроху и отбейте место", hint: "Засада в пути и бой, пока Кроха плавит пол" },
  hearts: { name: "Сердца тьмы", call: "Три сердца бьются в темноте. Свет их не достаёт", hint: "Выйдите из света и разбейте их: без этого Кроха не пойдёт" },
  chase: { name: "Она идёт", call: "Стена тьмы за спиной. Бегите за Крохой", hint: "Не останавливайтесь: за стеной света нет" },
  hunt: { name: "Чужие шаги", call: "За вами кто-то идёт. Он ждёт, когда вы отстанете", hint: "Свет его не пускает. Сильный отпор прогоняет ненадолго" },
  mute: { name: "Затаить дыхание", call: "Кроха будет гаснуть. Слушайте, когда он вздохнёт", hint: "Вздох: через миг света не станет на несколько секунд" },
};
