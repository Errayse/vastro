import { mkdirSync, writeFileSync } from "node:fs";
import { LANDS, LEVELS, levelProblems, type Level } from "../../src/game/data/levels";
import { World } from "../../src/game/world/world";
import { drawMaps } from "./map";

const SEEDS = 60;
/** Layouts that failed every attempt. The game would still start, but a level with more than a stray one needs mending. */
const MAX_BAD = 0.01;
/** Average layouts thrown away for each one that fits. */
const MAX_RETRIES = 3;
/** Share of the land two runs may have in common. The old islands had 0.88. */
const MAX_SAME = 0.86;
const HINTS: Record<string, string> = {
  "не хватило места": "поставьте size: \"large\" или \"huge\" либо выберите другую землю.",
  "негде прятаться": "для правила gaze нужны укрытия: trees: \"many\", земля forest, canyon или hills.",
  "прилив топит": "поставьте relief: \"normal\" или другое правило.",
  "не дойти": "поставьте relief: \"low\" или paths: \"many\".",
  "мало батутов": "поставьте size: \"large\" или paths: \"few\".",
  "мало гейзеров": "поставьте size: \"large\" или другое правило.",
};

/** Heights in the frame of the tram, land or air, on a coarse grid. */
function outline(w: World) {
  const c = Math.cos(w.tramYaw);
  const s = Math.sin(w.tramYaw);
  const out = new Uint8Array(48 * 48);
  for (let i = 0; i < out.length; i++) {
    const u = ((i % 48) - 23.5) * 5.6 * w.scale;
    const v = (Math.floor(i / 48) - 23.5) * 5.6 * w.scale;
    const h = w.height(u * c - v * s, u * s + v * c);
    // Bands of 7 metres: relief counts as much as the shore.
    out[i] = h < -3 || w.room(u * c - v * s, u * s + v * c) < 1 ? 0 : 1 + Math.floor(Math.max(0, h) / 7);
  }
  return out;
}

export interface Report {
  bad: string[];
  retries: number;
  same: number;
  ms: number;
  far: number;
  worlds: World[];
}

export function survey(level: Level, seeds: number): Report {
  const bad: string[] = [];
  const worlds: World[] = [];
  const maps: Uint8Array[] = [];
  let retries = 0;
  let far = 0;
  const t0 = performance.now();
  for (let i = 1; i <= seeds; i++) {
    const w = new World(Math.imul(i, 0x9e3779b1) >>> 0, level.chapter, level);
    retries += w.attempt;
    bad.push(...new Set(w.faults));
    far += w.walk.far(w.arena.x, w.arena.z);
    maps.push(outline(w));
    if (worlds.length < 8) worlds.push(w);
  }
  const ms = (performance.now() - t0) / seeds;
  let same = 0;
  let pairs = 0;
  for (let i = 0; i < seeds; i++) {
    for (let j = i + 1; j < Math.min(seeds, i + 12); j++) {
      let both = 0;
      let any = 0;
      for (let k = 0; k < maps[i].length; k++) {
        const a = maps[i][k];
        const b = maps[j][k];
        if (!a && !b) continue;
        any++;
        if (a && b && Math.abs(a - b) <= 1) both++;
      }
      same += both / any;
      pairs++;
    }
  }
  return { bad, retries: retries / seeds, same: same / Math.max(1, pairs), ms, far: far / seeds, worlds };
}

export function main(args: string[]): number {
  const [id = "all", count] = args;
  const seeds = Number(count) || (id === "all" ? 20 : SEEDS);
  const list = LEVELS.filter((l) => id === "all" || l.id === id);
  if (!list.length) {
    console.log(`Уровня ${id} нет. Есть: ${LEVELS.map((l) => l.id).join(", ")}.`);
    return 1;
  }
  let failed = 0;
  const twins = LEVELS.map((l) => l.id).filter((v, i, all) => all.indexOf(v) !== i);
  if (twins.length) {
    console.log(`✗ id повторяются: ${twins.join(", ")}. У каждого уровня должен быть свой.`);
    failed++;
  }
  mkdirSync("maps", { recursive: true });
  for (const level of list) {
    const errors = levelProblems(level);
    if (errors.length) {
      console.log(`✗ ${level.id}`);
      for (const e of errors) console.log(`    ${e}`);
      failed++;
      continue;
    }
    const r = survey(level, seeds);
    const notes: string[] = [];
    if (r.bad.length > seeds * MAX_BAD) {
      for (const b of new Set(r.bad)) {
        const hint = Object.entries(HINTS).find(([k]) => b.startsWith(k))?.[1] ?? "";
        notes.push(`${b} (${r.bad.filter((v) => v === b).length} из ${seeds}): ${hint}`);
      }
    }
    if (r.retries > MAX_RETRIES) notes.push(`Подходящая раскладка находится слишком редко (${r.retries.toFixed(1)} лишних попыток): поставьте relief: "low" или size: "large".`);
    if (r.same > MAX_SAME) notes.push(`Забеги слишком похожи (${Math.round(r.same * 100)}%): выберите другую землю из: ${LANDS.join(", ")}.`);
    const file = `maps/${level.id}.png`;
    writeFileSync(file, drawMaps(r.worlds));
    console.log(`${notes.length ? "✗" : "✓"} ${level.id.padEnd(15)} ${level.land.padEnd(12)} похожесть ${Math.round(r.same * 100)}%, до босса ${Math.round(r.far)} м, лишних попыток ${r.retries.toFixed(1)}, ${Math.round(r.ms)} мс, карта ${file}`);
    for (const n of notes) console.log(`    ${n}`);
    if (notes.length) failed++;
  }
  console.log(failed ? `\nНужно исправить: ${failed}.` : "\nВсё в порядке. Посмотрите на карты: белый — трамвай, жёлтые — маяки, розовый — босс, голубые — остальные места.");
  return failed ? 1 : 0;
}
