import { clamp, type V3 } from "../core/util";
import { BIOMES } from "../data/biomes";
import type { Speaker } from "../data/story";
import { readFile } from "../../lib/files";

interface Entry {
  file: string;
  loop: boolean;
  gain: number;
  loopStart: number;
  loopEnd: number;
  dur: number;
}
export type MusicMode = "menu" | "run" | "boss" | "victory" | "defeat" | "none";

interface PlayOptions {
  vol?: number;
  rate?: number;
  vary?: number;
  at?: V3;
  gap?: number;
  reach?: number;
  /** Share sent to the shared room; by default it grows with distance. */
  echo?: number;
}

const OPEN = 20000;
const VOICES = 48;
/** Sounds that push the music aside, and how hard. */
const DUCK: Record<string, number> = {
  explosion_big: 0.45, slam: 0.5, boss_death: 0.8, boss_roar: 0.65, beacon_done: 0.5, skill_gunner: 0.4, skill_runner: 0.35, skill_tank: 0.35, skill_star: 0.35, downed: 0.6, shot_rail: 0.3,
};

function lowpass(ctx: AudioContext, f: number) {
  const n = ctx.createBiquadFilter();
  n.type = "lowpass";
  n.frequency.value = f;
  n.Q.value = 0.4;
  return n;
}
/** Generated room: a few early slaps, then darkening noise. */
function impulse(ctx: AudioContext) {
  const rate = ctx.sampleRate;
  const n = Math.floor(rate * 1.9);
  const buf = ctx.createBuffer(2, n, rate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let low = 0;
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      const k = 0.55 * Math.exp(-t * 2.2) + 0.03;
      low += (Math.random() * 2 - 1 - low) * k;
      d[i] = low * Math.exp(-t * 3.4) * Math.min(1, t * 60);
    }
    for (const [at, v] of [[0.021, 0.5], [0.043, 0.36], [0.071, 0.26], [0.113, 0.18]]) d[Math.floor((at + c * 0.006) * rate)] += v;
  }
  return buf;
}

interface Loop {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

/** Web Audio mixer: pooled one-shots, layered music, positional pan without HRTF cost. */
export class AudioSys {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private sfxBus!: GainNode;
  private manifest: Record<string, Entry> = {};
  private readonly raw = new Map<string, ArrayBuffer>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly loops = new Map<string, Loop>();
  private readonly last = new Map<string, number>();
  private echo!: GainNode;
  private muffle!: BiquadFilterNode;
  private duckBus!: GainNode;
  private musicTone!: BiquadFilterNode;
  private voices = 0;
  private pitch = 1;
  private peak = 0;
  /** Tells whether something solid stands between the ear and a point. */
  blocked: ((p: V3) => boolean) | null = null;
  private music: { name: string; loop: Loop }[] = [];
  private mode: MusicMode = "none";
  private vol = { master: 0.8, music: 0.6, sfx: 0.9, voice: 1 };
  private voiceBus!: GainNode;
  /** Music and effects step back through these while somebody talks. */
  private talk: GainNode[] = [];
  private speech: AudioBufferSourceNode | null = null;
  private readonly lines = new Map<string, Promise<AudioBuffer | null>>();
  /** Suffix of the island whose layers are playing. */
  private isle = "";
  private ear: V3 = { x: 0, y: 0, z: 0 };
  private yaw = 0;
  private heat = 0;

  /** Bumped by `hush`, so a line that finishes loading after a stop does not start. */
  private speak = 0;
  private loaded: Promise<void>;
  private readonly filesReady: Promise<void>;
  private markReady = () => {};

  constructor() {
    // A click can arrive while the files are still on their way. Unlock waits for this.
    this.filesReady = new Promise((resolve) => { this.markReady = resolve; });
    this.loaded = this.filesReady;
  }

  preload(onProgress: (f: number) => void) {
    this.loaded = this.fetchAll(onProgress).finally(() => this.markReady());
    return this.loaded;
  }

  private async fetchAll(onProgress: (f: number) => void) {
    try {
      this.manifest = JSON.parse(new TextDecoder().decode(await readFile("audio/manifest.json"))) as Record<string, Entry>;
    } catch {
      onProgress(1);
      return;
    }
    const names = Object.keys(this.manifest);
    let done = 0;
    await Promise.all(names.map(async (n) => {
      try {
        this.raw.set(n, await readFile(`audio/${this.manifest[n].file}`));
      } catch {
        // A missing sound stays silent.
      }
      onProgress(++done / names.length);
    }));
  }

  /** Browsers only allow audio after a gesture, so this runs on the first click. */
  async unlock() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") await this.ctx.resume();
      return;
    }
    const ctx = new AudioContext({ latencyHint: "interactive" });
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 5;
    comp.attack.value = 0.003;
    comp.release.value = 0.16;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.connect(comp);
    this.musicBus = ctx.createGain();
    this.sfxBus = ctx.createGain();
    this.musicTone = lowpass(ctx, OPEN);
    this.duckBus = ctx.createGain();
    this.talk = [ctx.createGain(), ctx.createGain()];
    this.musicBus.connect(this.musicTone).connect(this.duckBus).connect(this.talk[0]).connect(this.master);
    this.voiceBus = ctx.createGain();
    this.voiceBus.connect(this.master);
    this.muffle = lowpass(ctx, OPEN);
    this.sfxBus.connect(this.muffle).connect(this.talk[1]).connect(this.master);
    // One shared room: sounds send into it by distance, so far fights sound far.
    this.echo = ctx.createGain();
    const room = ctx.createConvolver();
    room.buffer = impulse(ctx);
    const wet = ctx.createGain();
    wet.gain.value = 0.9;
    this.echo.connect(room).connect(wet).connect(this.sfxBus);
    this.setVolumes(this.vol);
    // The first click can land while the files are still downloading.
    await this.loaded;
    await Promise.all([...this.raw].map(async ([n, b]) => {
      try {
        this.buffers.set(n, await ctx.decodeAudioData(b));
      } catch {
        // Undecodable file: silent.
      }
    }));
    this.raw.clear();
    const m = this.mode;
    this.mode = "none";
    this.setMusic(m, this.stage, this.air);
  }
  private stage = 0;
  /** The room tone asked for instead of that of the island. */
  private air = "";

  setVolumes(v: { master: number; music: number; sfx: number; voice: number }) {
    this.vol = { master: v.master, music: v.music, sfx: v.sfx, voice: v.voice };
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(v.master, t, 0.05);
    this.musicBus.gain.setTargetAtTime(v.music * 1.4, t, 0.05);
    this.sfxBus.gain.setTargetAtTime(v.sfx, t, 0.05);
    this.voiceBus.gain.setTargetAtTime(v.voice, t, 0.05);
  }

  /** A refused or broken download is tried again: the hosting limits requests, and a lost line stays silent. */
  private async fetchVoice(id: string, ctx: AudioContext): Promise<AudioBuffer | null> {
    for (let i = 0; i < 4; i++) {
      try {
        const r = await fetch(`/audio/voice/${id}.mp3`);
        if (r.ok) return await ctx.decodeAudioData(await r.arrayBuffer());
        if (r.status !== 429 && r.status < 500) return null;
        const wait = Math.min(60, Number(r.headers.get("retry-after")) || 2 ** i);
        await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      } catch {
        if (i === 3) return null;
        await new Promise((resolve) => setTimeout(resolve, 2 ** i * 1000));
      }
    }
    return null;
  }

  loadVoice(id: string): Promise<AudioBuffer | null> {
    const { ctx } = this;
    if (!ctx) return Promise.resolve(null);
    let got = this.lines.get(id);
    if (!got) {
      got = this.fetchVoice(id, ctx).then((buf) => {
        if (!buf) this.lines.delete(id);
        return buf;
      });
      this.lines.set(id, got);
    }
    return got;
  }

  /** Plays a recorded line and answers with its length; zero when there is no recording or no sound yet. */
  async voice(id: string, who: Speaker): Promise<number> {
    const { ctx } = this;
    if (!ctx) return 0;
    const gen = this.speak;
    const buf = await this.loadVoice(id);
    // The line was stopped while its file was still on the way.
    if (!buf || gen !== this.speak) return 0;
    this.hush();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.voiceBus);
    if (who === "star") {
      const e = ctx.createGain();
      e.gain.value = 0.8;
      src.connect(e).connect(this.echo);
    }
    const t = ctx.currentTime;
    this.talk[0]?.gain.setTargetAtTime(0.5, t, 0.12);
    this.talk[1]?.gain.setTargetAtTime(0.72, t, 0.12);
    src.onended = () => {
      if (this.speech === src) this.hush();
    };
    src.start();
    this.speech = src;
    return buf.duration;
  }
  hush() {
    this.speak++;
    const was = this.speech;
    this.speech = null;
    if (!this.ctx || !was) return;
    was.stop();
    for (const g of this.talk) g.gain.setTargetAtTime(1, this.ctx.currentTime, 0.35);
  }

  listener(p: V3, yaw: number) {
    this.ear = p;
    this.yaw = yaw;
  }

  play(name: string, o: PlayOptions = {}) {
    const ctx = this.ctx;
    const buf = this.buffers.get(name);
    if (!ctx || !buf) return;
    const now = ctx.currentTime;
    if (now - (this.last.get(name) ?? -1) < (o.gap ?? 0.028)) return;
    let gain = (o.vol ?? 1) * (this.manifest[name]?.gain ?? 1);
    let pan = 0;
    let far = 0;
    let cut = OPEN;
    if (o.at) {
      const dx = o.at.x - this.ear.x;
      const dz = o.at.z - this.ear.z;
      const d = Math.hypot(dx, o.at.y - this.ear.y, dz);
      const reach = o.reach ?? 60;
      if (d > reach) return;
      gain *= (1 - d / reach) ** 1.6;
      far = d / reach;
      // Air eats the highs first, walls eat most of the rest.
      cut = OPEN * Math.exp(-2.4 * far);
      if (gain > 0.06 && d > 5 && this.blocked?.(o.at)) {
        cut = Math.min(cut, 1100);
        gain *= 0.7;
      }
      // Right vector of the listener is (-cos, sin) for forward (sin, cos).
      if (d > 0.5) pan = clamp((-dx * Math.cos(this.yaw) + dz * Math.sin(this.yaw)) / d, -1, 1) * 0.75;
    }
    if (gain < 0.008 || (this.voices > VOICES && gain < 0.3)) return;
    this.last.set(name, now);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = (o.rate ?? 1) * this.pitch * (1 + (Math.random() - 0.5) * 2 * (o.vary ?? 0.05));
    const g = ctx.createGain();
    g.gain.value = gain;
    const nodes: AudioNode[] = [src, g];
    let out: AudioNode = src.connect(g);
    if (cut < OPEN * 0.8) {
      const f = lowpass(ctx, cut);
      out = out.connect(f);
      nodes.push(f);
    }
    if (pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      out = out.connect(p);
      nodes.push(p);
    }
    out.connect(this.sfxBus);
    const send = o.echo ?? (o.at ? 0.1 + 0.5 * far : 0);
    if (send > 0.02) {
      const e = ctx.createGain();
      e.gain.value = send;
      out.connect(e).connect(this.echo);
      nodes.push(e);
    }
    this.voices++;
    src.onended = () => {
      this.voices--;
      for (const n of nodes) n.disconnect();
    };
    src.start();
    const push = DUCK[name];
    if (push) this.duck(push * Math.min(1, gain * 1.6), Math.min(0.9, buf.duration * 0.5));
  }

  /** A shot in layers: the weapon itself, a chest thump by weight and a tail that rolls over the island. */
  shot(id: string, o: { at?: V3; vol: number; weight: number }) {
    this.play(`shot_${id}`, { at: o.at, vol: o.vol, vary: 0.06, echo: 0.1 + 0.16 * o.weight });
    if (o.weight > 0.25) this.play("shot_sub", { at: o.at, vol: o.vol * o.weight * 0.8, rate: 1.25 - 0.4 * o.weight, vary: 0.05 });
    this.play("shot_tail", { at: o.at, vol: o.vol * (0.16 + 0.4 * o.weight), vary: 0.1, gap: 0.16, echo: 0.3 });
  }

  /** Big hits push the music down for a moment. */
  duck(k: number, time: number) {
    if (!this.ctx || k < 0.05) return;
    const t = this.ctx.currentTime;
    const g = this.duckBus.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(1 - k, t, 0.02);
    g.setTargetAtTime(1, t + time * 0.4, time * 0.5);
  }

  /** Near death the world goes dull; in slow motion everything sinks in pitch. */
  mood(hurt: number, slow: number) {
    this.pitch += (1 - slow * 0.3 - this.pitch) * 0.2;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const f = OPEN * Math.exp(-3.1 * hurt - 1.5 * slow);
    this.muffle.frequency.setTargetAtTime(f, t, 0.12);
    this.musicTone.frequency.setTargetAtTime(OPEN * Math.exp(-3.4 * hurt - 1.8 * slow), t, 0.15);
  }

  private startLoop(name: string, bus: GainNode, vol: number, at = 0): Loop | null {
    const buf = this.buffers.get(name);
    if (!this.ctx || !buf) return null;
    const src = this.ctx.createBufferSource();
    const m = this.manifest[name];
    src.buffer = buf;
    src.loop = m.loop;
    if (m.loop && m.loopEnd > 0) {
      src.loopStart = m.loopStart;
      src.loopEnd = m.loopEnd;
    }
    const gain = this.ctx.createGain();
    gain.gain.value = vol;
    src.connect(gain).connect(bus);
    src.start(at || this.ctx.currentTime, m.loop ? m.loopStart : 0);
    return { src, gain };
  }

  /** Keeps a looping effect at a volume; zero fades it out and frees it. */
  loop(name: string, vol: number, rate = 1) {
    if (!this.ctx) return;
    let l = this.loops.get(name);
    if (!l) {
      if (vol <= 0) return;
      const made = this.startLoop(name, this.sfxBus, 0);
      if (!made) return;
      l = made;
      this.loops.set(name, l);
    }
    const t = this.ctx.currentTime;
    l.gain.gain.setTargetAtTime(vol * (this.manifest[name]?.gain ?? 1), t, 0.06);
    l.src.playbackRate.setTargetAtTime(rate * this.pitch, t, 0.05);
    if (vol <= 0) {
      l.src.stop(t + 0.4);
      this.loops.delete(name);
    }
  }
  stopLoops() {
    for (const n of [...this.loops.keys()]) this.loop(n, 0);
  }

  /** Every island has its own layers and its own air; the last master of the islands has his own theme. */
  setMusic(mode: MusicMode, stage = this.stage, air = "") {
    if (mode === this.mode && stage === this.stage && air === this.air) return;
    this.mode = mode;
    this.stage = stage;
    this.air = air;
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    for (const m of this.music) {
      m.loop.gain.gain.cancelScheduledValues(t);
      m.loop.gain.gain.setTargetAtTime(0, t, 0.5);
      m.loop.src.stop(t + 2.5);
    }
    this.music = [];
    const add = (name: string, vol: number, at = 0) => {
      const loop = this.startLoop(name, this.musicBus, 0, at);
      if (!loop) return;
      loop.gain.gain.setTargetAtTime(vol * (this.manifest[name]?.gain ?? 1), t, 0.7);
      this.music.push({ name, loop });
    };
    switch (mode) {
      case "menu": add("music_menu", 1); add("amb_wind", 0.5); break;
      case "run": {
        // Both layers start on the same sample so the crossfade stays in time.
        const at = t + 0.06;
        const s = stage > 0 && this.buffers.has(`music_calm_${stage + 1}`) ? `_${stage + 1}` : "";
        this.isle = s;
        add(`music_calm${s}`, 1, at);
        add(`music_combat${s}`, 0, at);
        add(`music_peak${s}`, 0, at);
        if (!air) add("amb_wind", 0.3);
        add(air || BIOMES[stage % BIOMES.length].ambience, air ? 1.25 : 0.7);
        break;
      }
      case "boss": add(stage === 2 && this.buffers.has("music_boss_3") ? "music_boss_3" : "music_boss", 1); break;
      case "victory": add("music_victory", 1); break;
      case "defeat": add("music_defeat", 1); break;
      case "none": break;
      default: {
        const never: never = mode;
        throw new Error(String(never));
      }
    }
  }

  /** `v` moves from the calm layer to the combat layer, `top` adds the third one over it. */
  setHeat(v: number, top: number, dt: number) {
    this.peak += (top - this.peak) * (1 - Math.exp(-(top > this.peak ? 1.4 : 0.3) * dt));
    this.heat += (v - this.heat) * (1 - Math.exp(-(v > this.heat ? 1.6 : 0.35) * dt));
    if (this.mode !== "run" || !this.ctx) return;
    const t = this.ctx.currentTime;
    for (const m of this.music) {
      const g = this.manifest[m.name]?.gain ?? 1;
      if (m.name === `music_calm${this.isle}`) m.loop.gain.gain.setTargetAtTime(g * Math.cos(this.heat * 1.35), t, 0.15);
      if (m.name === `music_combat${this.isle}`) m.loop.gain.gain.setTargetAtTime(g * Math.sin(this.heat * 1.57), t, 0.15);
      if (m.name === `music_peak${this.isle}`) m.loop.gain.gain.setTargetAtTime(g * this.peak * this.heat, t, 0.2);
    }
  }
}
