import type { AudioSys } from "./audio/audio";
import { CLASSES, type ClassId } from "./data/classes";
import type { Profile } from "./data/meta";
import type { Talk } from "./data/talks";
import { DAWNS, LETTERS, SCENES, type Letter, type Moment, type Quest, type Scene, type Speaker } from "./data/story";

export const SPEAKERS: Record<Speaker, string> = {
  vera: "Вера", star: "Вастро", horn: "Мастер Горн",
  gunner: CLASSES.gunner.name, runner: CLASSES.runner.name, stoker: CLASSES.stoker.name, stargazer: CLASSES.stargazer.name,
};
/** Moments that may be skipped when somebody is already talking. */
const MINOR: readonly Moment[] = ["lowHp", "mateDown", "beacon", "power", "calm"];
/** Talk that breaks off when something happens. */
const SMALL_TALK: readonly Moment[] = ["run", "arrive", "calm", "ack", "pick", "questDone", "questFail"];
const isSmall = (on: Turn["on"]) => on !== "talk" && SMALL_TALK.includes(on);
export const LETTER_PRIZE = 300;
/** Seconds between two answers of one exchange, and after its end. */
const BREATH = 0.12;
const PAUSE = 0.8;

export interface Said {
  id: string;
  who: Speaker;
  text: string;
}
/** What is on screen: the line and, inside an exchange, the one it answers. */
export interface Spoken extends Said {
  prev: Said | null;
}
interface Turn extends Said {
  on: Moment | "talk";
  /** The exchange it opens; marked as heard when it starts. */
  opens?: string;
  /** Letters are on paper already, so they need no subtitles. */
  letter?: boolean;
  last: boolean;
  /** Called when the exchange was heard to its end. */
  then?: () => void;
}

/** Moments where a chapter has the word alone, however often it repeats. */
const PLOT: readonly Moment[] = ["win", "boss"];
/** The scenes that suit the moment: the chapter first, then those for the hero's own class or pair, then the common ones. */
export function fitting(on: Moment, at: { island: number; quest?: Quest; crew: readonly ClassId[]; dawn?: number; letters?: number }): readonly Scene[] {
  const fits = SCENES.filter((s) => s.on === on && (s.island === undefined || s.island === at.island) && s.quest === at.quest
    && (s.dawn === undefined || s.dawn === at.dawn) && (s.letters ?? 0) <= (at.letters ?? 0)
    && (!s.cls || s.cls === at.crew[0]) && (!s.duo || s.duo.every((c) => at.crew.includes(c))));
  const sorted = [...fits.filter((s) => s.duo), ...fits.filter((s) => s.cls), ...fits.filter((s) => !s.cls && !s.duo)];
  const chapter = sorted.filter((s) => s.dawn !== undefined);
  return PLOT.includes(on) && chapter.length ? chapter : [...chapter, ...sorted.filter((s) => s.dawn === undefined)];
}

/** Decides who says what and when: one voice at a time, new exchanges before old ones. */
export class Narrator {
  private readonly said = new Set<string>();
  private queue: Turn[] = [];
  private now: Turn | null = null;
  private before: Said | null = null;
  private turn = 0;
  private quietSince = 0;

  constructor(
    private readonly audio: AudioSys, private readonly profile: () => Profile, private readonly save: () => void,
    private readonly stage: () => number,
    /** Classes in the crew, the player's own first. */
    private readonly crew: () => readonly ClassId[],
    private readonly show: (line: Spoken | null) => void,
  ) {}

  /** A new run may repeat what the last one said. */
  reset() {
    this.said.clear();
    this.stop();
  }

  /** Seconds since the last word. */
  get quiet() {
    return this.now || this.queue.length ? 0 : (performance.now() - this.quietSince) / 1000;
  }

  /** `island` picks the words of another chapter: the rule of this level may come from there. */
  say(on: Moment, quest?: Quest, island = this.stage()) {
    if (this.now && MINOR.includes(on)) return;
    const { heard, dawn, letters } = this.profile();
    const fits = fitting(on, { island, quest, crew: this.crew(), dawn, letters: letters.length }).filter((s) => !this.said.has(s.id));
    const old = PLOT.includes(on) ? fits : fits.filter((s) => s.dawn === undefined);
    const scene = fits.find((s) => !heard.includes(s.id)) ?? old[Math.floor(Math.random() * old.length)];
    if (!scene) return;
    this.said.add(scene.id);
    // Whoever is speaking finishes the sentence, and the small talk after it is dropped.
    if (!SMALL_TALK.includes(on) || on === "pick") this.queue = this.queue.filter((t) => !isSmall(t.on));
    scene.lines.forEach(([who, text], i) => {
      this.queue.push({ id: `${scene.id}_${i}`, who, text, on, opens: i ? undefined : scene.id, last: i === scene.lines.length - 1 });
    });
    if (on === "quest") this.say("ack");
    if (!this.now) void this.next();
  }

  /** The hero introduces himself when his class is chosen. */
  greet() {
    this.said.clear();
    this.stop();
    this.say("pick");
  }

  /** Reads a letter aloud instead of whatever is being said; a found one is announced first. */
  read(l: Letter, found = false) {
    this.stop();
    if (found) this.say("letter");
    this.queue.push({ id: l.id, who: "horn", text: l.text, on: "letter", letter: true, last: true });
    if (!this.now) void this.next();
  }

  /** A conversation by the fire takes the place of whatever is being said. Nobody has to stand still for it. */
  tell(t: Talk, then: () => void) {
    this.stop();
    t.lines.forEach(([who, text], i) => {
      const last = i === t.lines.length - 1;
      this.queue.push({ id: `${t.id}_${i}`, who: who === "me" ? this.crew()[0] : who, text, on: "talk", opens: i ? undefined : t.id, last, then: last ? then : undefined });
    });
    void this.next();
  }
  get telling() {
    return this.now?.on === "talk";
  }

  stop() {
    this.turn++;
    this.queue = [];
    this.now = null;
    this.quietSince = performance.now();
    this.audio.hush();
    this.show(null);
  }

  private async next() {
    const line = this.queue.shift() ?? null;
    const turn = this.turn;
    this.now = line;
    if (!line) {
      this.quietSince = performance.now();
      return;
    }
    // The answer is loaded while the question sounds, so nobody waits for the network.
    for (const t of this.queue.slice(0, 2)) this.audio.loadVoice(t.id);
    if (line.who === "vera") this.audio.play("radio_on", { vol: line.opens ? 0.6 : 0.25 });
    const dur = await this.audio.voice(line.id, line.who);
    if (turn !== this.turn) return;
    if (!line.letter) this.show({ id: line.id, who: line.who, text: line.text, prev: line.opens ? null : this.before });
    this.before = line;
    const p = this.profile();
    if (line.opens && line.on !== "talk" && !p.heard.includes(line.opens)) {
      p.heard.push(line.opens);
      this.save();
    }
    const wait = dur || (line.letter ? 0 : this.mumble(line, turn));
    setTimeout(() => {
      if (turn !== this.turn) return;
      if (line.last) this.show(null);
      line.then?.();
      setTimeout(() => turn === this.turn && void this.next(), (line.last ? PAUSE : BREATH) * 1000);
    }, wait * 1000);
  }

  /** Without a recording the radio only murmurs; the words are on screen. */
  private mumble(line: Said, turn: number) {
    const time = Math.max(1.6, line.text.length * 0.062);
    for (let t = 0.1; t < time - 0.6; t += 0.17 + Math.random() * 0.12) {
      setTimeout(() => turn === this.turn && this.audio.play(line.who === "star" ? "voice_star" : `voice_blip_${1 + Math.floor(Math.random() * 3)}`, { vol: 0.35, vary: 0.12, gap: 0.05 }), t * 1000);
    }
    return time;
  }
}

/** The next letter of this island the player has not read; null when all of them are known. */
export const nextLetter = (known: readonly string[], island: number) => LETTERS.find((l) => l.island === island && !known.includes(l.id)) ?? null;

/** What was said at a dawn, to read again. The first one had words for every hero, so it shows those of the current one. */
export function chapter(dawn: number, cls: ClassId): Scene["lines"] {
  const at = { island: 2, crew: [cls], dawn };
  return [...(fitting("win", at)[0]?.lines ?? []), ...(dawn === DAWNS.length ? fitting("coda", at)[0]?.lines ?? [] : [])];
}
