import { label, walkKeys, type Bind, type Layout } from "../data/binds";
import type { ClassId } from "../data/classes";

export type Act = "move" | "leap" | "dash" | "trick" | "aim" | "slide" | "skill" | "spell" | "beacon" | "map";
export interface Lesson { keys: string[]; text: string; done: boolean }

/** Every hero has a trick of his own, and the stoker has to hold the button. */
const TRICK: Record<ClassId, string> = {
  gunner: "Стреляй, чтобы набрать жар, и выпусти его Выхлопом",
  runner: "Брось Перо. Нажми ещё раз и окажешься рядом с ним",
  stoker: "Держи Заслонку, когда бьют спереди. Отпусти, и пар ударит в ответ",
  stargazer: "Повесь Двойника. Он повторяет твои удары, а второе нажатие роняет его",
};

/** `island`: makes sense only where there is something to light or to fight. */
const LESSONS: readonly { act: Act; keys: readonly Bind[]; text: string; island?: true }[] = [
  { act: "move", keys: [], text: "Пробегись. Смотреть помогает мышь" },
  { act: "leap", keys: ["jump"], text: "Прыгни, а в воздухе прыгни ещё раз" },
  { act: "dash", keys: ["dash"], text: "Сделай рывок. В рывке ты неуязвим" },
  { act: "trick", keys: ["trick"], text: "" },
  { act: "slide", keys: ["slide"], text: "Подкатись на бегу. Прыжок сохранит скорость" },
  { act: "aim", keys: ["aim"], text: "Прицелься. Кнопку можно сменить в настройках" },
  { act: "spell", keys: ["spell1", "spell2"], text: "Брось заклинание. Огонь по льду даёт паровой взрыв" },
  { act: "beacon", keys: ["use"], text: "Найди маяк по оранжевой метке и удерживай клавишу", island: true },
  { act: "skill", keys: ["skill"], text: "Примени способность героя рядом с врагами", island: true },
  { act: "map", keys: ["map"], text: "Открой карту. Восклицательный знак отмечает поручения", island: true },
];
/** Seconds the praise stays, and seconds until a lesson that is not done steps aside. */
const PRAISE = 1.1;
const PATIENCE = 25;

/** Hints of the first run. Each one waits for the action it teaches; what the player already did is never taught. */
export class Lessons {
  private left = [...LESSONS];
  private readonly skipped = new Set<Act>();
  private now: Act | null = null;
  private t = 0;
  private praise = 0;

  did(act: Act) {
    if (act === this.now) {
      if (this.praise <= 0) this.praise = PRAISE;
    } else this.left = this.left.filter((l) => l.act !== act);
  }

  /** Moves the clock and gives the lesson to show, if there is one for this place. */
  next(dt: number, camp: boolean, keys: Layout, hero: ClassId): Lesson | null {
    if (this.praise > 0) {
      this.praise -= dt;
      if (this.praise <= 0) this.drop();
    }
    const l = this.left.find((x) => !(camp && x.island));
    if (!l) {
      this.now = null;
      return null;
    }
    if (l.act !== this.now) {
      this.now = l.act;
      this.t = this.praise = 0;
    }
    // A key may be missing or the moment wrong: try once more at the end, then let the player be.
    // The beacon comes back until it is lit: the run stands still without it.
    if (this.praise <= 0 && (this.t += dt) > PATIENCE) {
      this.drop();
      if (l.act === "beacon" || !this.skipped.has(l.act)) this.left.push(l);
      this.skipped.add(l.act);
      return this.next(0, camp, keys, hero);
    }
    return { keys: l.act === "move" ? [walkKeys(keys)] : l.keys.map((k) => label(keys, k)), text: l.act === "trick" ? TRICK[hero] : l.text, done: this.praise > 0 };
  }

  private drop() {
    this.left = this.left.filter((l) => l.act !== this.now);
    this.now = null;
    this.praise = 0;
  }
}
