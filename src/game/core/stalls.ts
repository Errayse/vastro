/** What the game was busy with in one frame, in milliseconds, and what the video card was given to build. */
export interface Work {
  host: number;
  rules: number;
  draw: number;
  shaders: number;
  textures: number;
  shapes: number;
}
export interface Stall {
  /** Seconds since the game was opened. */
  at: number;
  /** How long the picture stood still, ms. */
  gap: number;
  /** An ordinary frame around that time, ms. */
  usual: number;
  work: Work;
  /** Change of memory in use, MB; a big drop means that the browser was collecting garbage. */
  heap: number | null;
  /** A new place was being built: this pause is expected. */
  load: boolean;
  place: string;
  /** What had happened in the two seconds before. */
  notes: string[];
}

const KEPT = 200;
/** A pause is seen from about three frames at 60 a second, and only if it stands out. */
const LONG = 45;
const TIMES = 2.6;
const FRESH = 2000;
const NOTES = 24;

const heapNow = () => (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;

/** Remembers the moments when the picture stood still, so that a player can send them instead of describing them. */
export class Stalls {
  readonly list: Stall[] = [];
  private usual = 16;
  private last: { at: number; work: Work; load: boolean } | null = null;
  private heap = heapNow();
  private notes: { at: number; text: string }[] = [];

  note(text: string, now = performance.now()) {
    this.notes.push({ at: now, text });
    if (this.notes.length > NOTES) this.notes.shift();
  }

  /** The picture was hidden: the time until the next frame means nothing. */
  skip() {
    this.last = null;
  }

  /** Called when a frame begins; `place` is asked only if the one before it took too long. */
  begin(now: number, place: () => string) {
    const { last } = this;
    if (!last) return;
    const gap = now - last.at;
    const heap = heapNow();
    if (gap > LONG && gap > this.usual * TIMES) {
      this.list.push({
        at: last.at / 1000, gap, usual: this.usual, work: last.work, load: last.load, place: place(),
        heap: heap !== null && this.heap !== null ? (heap - this.heap) / 2 ** 20 : null,
        notes: this.notes.filter((n) => last.at - n.at < FRESH && n.at <= now).map((n) => `${n.text} (${Math.round(now - n.at)} мс назад)`),
      });
      if (this.list.length > KEPT) this.list.shift();
    }
    // Slowly, so that a pause does not count as usual.
    this.usual += (Math.min(gap, this.usual * 2) - this.usual) * 0.05;
    this.heap = heap;
  }

  end(at: number, work: Work, load: boolean) {
    this.last = { at, work, load };
  }

  /** Pauses that should not have been. */
  get count() {
    return this.list.filter((s) => !s.load).length;
  }

  report(about: Record<string, string | number>): string {
    const ms = (v: number) => `${v.toFixed(v < 10 ? 1 : 0)} мс`;
    const lines = this.list.map((s) => {
      const { work: w } = s;
      const busy = w.host + w.rules + w.draw;
      return [
        `${s.at.toFixed(1)} с: ${ms(s.gap)} вместо ${ms(s.usual)}${s.load ? " [загрузка места]" : ""}, ${s.place}`,
        `  хост ${ms(w.host)}, правила ${ms(w.rules)}, отрисовка ${ms(w.draw)}, вне кадра ${ms(Math.max(0, s.gap - busy))}`,
        `  новых шейдеров ${w.shaders}, текстур ${w.textures}, форм ${w.shapes}${s.heap === null ? "" : `, память ${s.heap > 0 ? "+" : ""}${s.heap.toFixed(1)} МБ`}`,
        ...(s.notes.length ? [`  перед этим: ${s.notes.join("; ")}`] : []),
      ].join("\n");
    });
    return [...Object.entries(about).map(([k, v]) => `${k}: ${v}`), `Подвисаний: ${this.count}, пауз на загрузке: ${this.list.length - this.count}`, "", ...lines, ""].join("\n");
  }
}
