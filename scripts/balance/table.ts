import { writeFileSync } from "node:fs";
import { makeRng } from "../../src/game/core/util";
import { CLASSES } from "../../src/game/data/classes";
import { ENEMIES } from "../../src/game/data/enemies";
import { ELEMENT_NAMES, lengthOf, PATH_IDS, PATHS } from "../../src/game/data/perks";
import { AFFIX, AFFIXES, COMMON_PAY, maskOf, payOf, RANKS, UNIQUES, type Rank } from "../../src/game/data/ranks";
import { STAGE_HP } from "../../src/game/sim/host";
import { draft, power } from "./power";
import { play } from "./run";
import { POINTS, trees, worth } from "./tree";

/** Cards an ordinary player holds at the end of each island: levels, half of the chests, a nest, a boss and some errands. */
const CARDS = [15, 25, 40];
const DRAFTS = 300;
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
const row = (...c: (string | number)[]) => `| ${c.join(" | ")} |`;
const head = (...c: string[]) => `${row(...c)}\n${row(...c.map(() => "---"))}`;
const n1 = (v: number) => v.toFixed(1).replace(".", ",");

export function main(): number {
  const out: string[] = ["# Баланс рейса", "", "Файл пишет `npm run balance`. Бот проходит острова целиком, а сборки набираются случайно по правилам игры. Это расчёт, а не замер живой игры.", ""];

  out.push("## Опыт и искры", "", "Одиночный рейс, открыто и убито всё. Искры только с врагов, без тайников и поручений.", "", head("Сложность", "Остров", "Минута", "Уровень", "Искры", "Обычных", "Меченых", "Редких", "Именных"));
  const minutes = [0, 0, 0];
  for (const [seed, difficulty] of [[991, 0], [1982, 0], [2973, 2]]) {
    for (const r of play(seed, difficulty)) {
      if (!difficulty) minutes[r.stage] += r.min / 2;
      out.push(row(difficulty, r.stage + 1, Math.round(r.min), r.level, r.sparks, ...r.ranks));
    }
  }

  out.push("", "## Сила сборок", "", "Урон в секунду по толпе в конце острова и во сколько раз быстрее падает обычный враг, чем в первую минуту рейса.", "", head("Путь", ...CARDS.map((c, i) => `Остров ${i + 1}, ${c} осколков`), "Враг падает быстрее"));
  const start = power({}, 0).dps;
  let bad = 0;
  const all = CARDS.map(() => [] as number[]);
  for (const id of PATH_IDS) {
    const dps = CARDS.map((cards, stage) => {
      const list: number[] = [];
      for (let i = 0; i < DRAFTS; i++) {
        const b = draft(makeRng(i * 7 + 3), cards, PATHS[id].root);
        if (b[PATHS[id].root]) list.push(power(b, stage).dps);
      }
      return median(list);
    });
    dps.forEach((d, i) => all[i].push(d));
    const speed = dps.map((d, i) => d / start / (STAGE_HP[i] * (1 + minutes[i] * 0.7 * 0.05)));
    out.push(row(`${ELEMENT_NAMES[PATHS[id].element]} · ${PATHS[id].name}, ${lengthOf(id)} ступеней`, ...dps.map(Math.round), speed.map((v) => `×${n1(v)}`).join(", ")));
  }
  for (const a of all) if (Math.max(...a) > 2 * median(a) || Math.min(...a) < median(a) / 2) bad = 1;

  out.push("", "## Сила дерева", "", "Готовые пути на каждом герое без осколков: во сколько раз больше урон и живучесть, чем у того же героя с пустым деревом. Сила учитывает оба числа, но живучесть весит меньше.", "", head("Герой", "Путь", ...POINTS.map((n) => `${n} очков: урон, живучесть`), "Сила"));
  const list = trees();
  for (const r of list) out.push(row(CLASSES[r.cls].name, r.plan.name, ...r.at.map((a) => `×${n1(a.dps / r.bare.dps)}, ×${n1(a.ehp / r.bare.ehp)}`), r.at.map((a) => `×${n1(worth(a, r.bare))}`).join(", ")));
  for (const i of POINTS.keys()) {
    const a = list.map((r) => worth(r.at[i], r.bare));
    if (Math.max(...a) > 2 * median(a) || Math.min(...a) < median(a) / 2) bad = 1;
  }

  out.push("", "## Редкость врагов", "", head("Редкость", "Здоровье", "Урон", "Опыт", "Искры", "Детали"));
  RANKS.forEach((r, i) => out.push(row(r.name || "Обычный", `×${n1(r.hp)}`, `×${String(r.dmg).replace(".", ",")}`, `×${n1(r.xp)}`, `×${n1(r.pay * COMMON_PAY)}`, r.parts)));
  out.push("", head("Свойство", "Что делает", "К искрам"), ...AFFIXES.map((a) => row(AFFIX[a].name, AFFIX[a].desc, `+${Math.round(AFFIX[a].pay * 100)}%`)));
  out.push("", "Сколько искр в среднем падает с Панцирника: " + ([[0, []], [1, ["haste"]], [2, ["haste", "storm"]], [2, ["greed", "storm"]], [3, UNIQUES.crab?.affixes ?? []]] as [Rank, (typeof AFFIXES)[number][]][])
    .map(([rank, list]) => `${(rank === 3 ? UNIQUES.crab?.name : RANKS[rank].name || "обычный")}${rank && rank < 3 ? ` (${list.map((a) => AFFIX[a].name).join(", ")})` : ""}: ${n1(payOf("crab", rank, maskOf(list)))}`).join("; ") + ".");
  out.push("", "## Именные", "", head("Имя", "Кто это", "Свойства"), ...Object.entries(UNIQUES).map(([t, u]) => row(u.name, ENEMIES[t as keyof typeof UNIQUES].name, u.affixes.map((a) => AFFIX[a].name).join(", "))), "");
  writeFileSync("docs/balance.md", out.join("\n"));
  console.log(out.join("\n"));
  if (bad) console.error("Один из путей больше чем вдвое сильнее или слабее середины");
  return bad;
}
