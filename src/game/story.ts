import type { AudioSys } from "./audio/audio";
import type { Profile } from "./data/meta";
import { LETTERS, LINES, type Letter, type Line, type Moment, type Quest, type Speaker } from "./data/story";

export const SPEAKERS: Record<Speaker, string> = { vera: "Вера", star: "Вастро", horn: "Мастер Горн" };
/** Moments that may be skipped when somebody is already talking. */
const MINOR: readonly Moment[] = ["lowHp", "mateDown", "beacon", "power"];
export const LETTER_PRIZE = 300;

interface Said {
  id: string;
  who: Speaker;
  text: string;
  /** Letters are on paper already, so they need no subtitles. */
  letter?: boolean;
}

/** Decides who says what and when: one voice at a time, new lines before old ones. */
export class Narrator {
  private readonly said = new Set<string>();
  private queue: Said[] = [];
  private busy = false;
  private turn = 0;

  constructor(
    private readonly audio: AudioSys, private readonly profile: () => Profile, private readonly save: () => void,
    private readonly stage: () => number, private readonly show: (line: { id: string; who: Speaker; text: string } | null) => void,
  ) {}

  /** A new run may repeat what the last one said. */
  reset() {
    this.said.clear();
    this.stop();
  }

  say(on: Moment, quest?: Quest) {
    if (this.busy && MINOR.includes(on)) return;
    const stage = this.stage();
    const fits = LINES.filter((l) => l.on === on && (l.island === undefined || l.island === stage) && l.quest === quest && !this.said.has(l.id));
    const heard = this.profile().heard;
    const line = fits.find((l) => !heard.includes(l.id)) ?? fits[Math.floor(Math.random() * fits.length)];
    if (!line) return;
    this.said.add(line.id);
    this.queue.push(line);
    if (this.queue.length > 3) this.queue.shift();
    if (!this.busy) void this.next();
  }

  /** Reads a letter aloud instead of whatever is being said; a found one is announced first. */
  read(l: Letter, found = false) {
    this.stop();
    if (found) this.say("letter");
    this.queue.push({ id: l.id, who: "horn", text: l.text, letter: true });
    if (!this.busy) void this.next();
  }

  stop() {
    this.turn++;
    this.queue = [];
    this.busy = false;
    this.audio.hush();
    this.show(null);
  }

  private async next() {
    const line = this.queue.shift();
    const turn = this.turn;
    if (!line) {
      this.busy = false;
      return;
    }
    this.busy = true;
    if (line.who === "vera") this.audio.play("radio_on", { vol: 0.6 });
    const dur = await this.audio.voice(line.id, line.who);
    if (turn !== this.turn) return;
    if (!line.letter) this.show({ id: line.id, who: line.who, text: line.text });
    const p = this.profile();
    if (!line.letter && !p.heard.includes(line.id)) {
      p.heard.push(line.id);
      this.save();
    }
    const wait = dur || (line.letter ? 0 : this.mumble(line, turn));
    setTimeout(() => {
      if (turn !== this.turn) return;
      this.show(null);
      setTimeout(() => turn === this.turn && void this.next(), 350);
    }, wait * 1000 + 500);
  }

  /** Without a recording the radio only murmurs; the words are on screen. */
  private mumble(line: Said, turn: number) {
    const time = Math.max(2.4, line.text.length * 0.058);
    for (let t = 0.1; t < time - 0.6; t += 0.17 + Math.random() * 0.12) {
      setTimeout(() => turn === this.turn && this.audio.play(line.who === "star" ? "voice_star" : `voice_blip_${1 + Math.floor(Math.random() * 3)}`, { vol: 0.35, vary: 0.12, gap: 0.05 }), t * 1000);
    }
    return time;
  }
}

/** The next letter of this island the player has not read; null when all of them are known. */
export const nextLetter = (known: readonly string[], island: number) => LETTERS.find((l) => l.island === island && !known.includes(l.id)) ?? null;
