import { clamp, type V3 } from "../core/util";

interface Entry {
  file: string;
  loop: boolean;
  gain: number;
  loopStart: number;
  loopEnd: number;
  dur: number;
}
export type MusicMode = "menu" | "run" | "boss" | "victory" | "defeat" | "none";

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
  private music: { name: string; loop: Loop }[] = [];
  private mode: MusicMode = "none";
  private vol = { master: 0.8, music: 0.6, sfx: 0.9 };
  private ear: V3 = { x: 0, y: 0, z: 0 };
  private yaw = 0;
  private heat = 0;

  private loaded: Promise<void> = Promise.resolve();

  preload(onProgress: (f: number) => void) {
    this.loaded = this.fetchAll(onProgress);
    return this.loaded;
  }

  private async fetchAll(onProgress: (f: number) => void) {
    try {
      this.manifest = (await (await fetch("/audio/manifest.json")).json()) as Record<string, Entry>;
    } catch {
      onProgress(1);
      return;
    }
    const names = Object.keys(this.manifest);
    let done = 0;
    await Promise.all(names.map(async (n) => {
      try {
        const r = await fetch(`/audio/${this.manifest[n].file}`);
        if (r.ok) this.raw.set(n, await r.arrayBuffer());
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
    this.musicBus.connect(this.master);
    this.sfxBus.connect(this.master);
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
    this.setMusic(m);
  }

  setVolumes(v: { master: number; music: number; sfx: number }) {
    this.vol = { master: v.master, music: v.music, sfx: v.sfx };
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(v.master, t, 0.05);
    this.musicBus.gain.setTargetAtTime(v.music * 1.4, t, 0.05);
    this.sfxBus.gain.setTargetAtTime(v.sfx, t, 0.05);
  }

  listener(p: V3, yaw: number) {
    this.ear = p;
    this.yaw = yaw;
  }

  play(name: string, o: { vol?: number; rate?: number; vary?: number; at?: V3; gap?: number; reach?: number } = {}) {
    const ctx = this.ctx;
    const buf = this.buffers.get(name);
    if (!ctx || !buf) return;
    const now = ctx.currentTime;
    if (now - (this.last.get(name) ?? -1) < (o.gap ?? 0.028)) return;
    let gain = (o.vol ?? 1) * (this.manifest[name]?.gain ?? 1);
    let pan = 0;
    if (o.at) {
      const dx = o.at.x - this.ear.x;
      const dz = o.at.z - this.ear.z;
      const d = Math.hypot(dx, o.at.y - this.ear.y, dz);
      const reach = o.reach ?? 60;
      if (d > reach) return;
      gain *= (1 - d / reach) ** 1.6;
      // Right vector of the listener is (-cos, sin) for forward (sin, cos).
      if (d > 0.5) pan = clamp((-dx * Math.cos(this.yaw) + dz * Math.sin(this.yaw)) / d, -1, 1) * 0.75;
    }
    if (gain < 0.008) return;
    this.last.set(name, now);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = (o.rate ?? 1) * (1 + (Math.random() - 0.5) * 2 * (o.vary ?? 0.05));
    const g = ctx.createGain();
    g.gain.value = gain;
    if (pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      src.connect(g).connect(p).connect(this.sfxBus);
    } else src.connect(g).connect(this.sfxBus);
    src.start();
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
    l.src.playbackRate.setTargetAtTime(rate, t, 0.05);
    if (vol <= 0) {
      l.src.stop(t + 0.4);
      this.loops.delete(name);
    }
  }
  stopLoops() {
    for (const n of [...this.loops.keys()]) this.loop(n, 0);
  }

  setMusic(mode: MusicMode) {
    if (mode === this.mode) return;
    this.mode = mode;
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
        add("music_calm", 1, at);
        add("music_combat", 0, at);
        add("amb_wind", 0.45);
        break;
      }
      case "boss": add("music_boss", 1); break;
      case "victory": add("music_victory", 1); break;
      case "defeat": add("music_defeat", 1); break;
      case "none": break;
      default: {
        const never: never = mode;
        throw new Error(String(never));
      }
    }
  }

  /** 0 = calm layer, 1 = full combat layer. */
  setHeat(v: number, dt: number) {
    this.heat += (v - this.heat) * (1 - Math.exp(-(v > this.heat ? 1.6 : 0.35) * dt));
    if (this.mode !== "run" || !this.ctx) return;
    const t = this.ctx.currentTime;
    for (const m of this.music) {
      const g = this.manifest[m.name]?.gain ?? 1;
      if (m.name === "music_calm") m.loop.gain.gain.setTargetAtTime(g * Math.cos(this.heat * 1.35), t, 0.15);
      if (m.name === "music_combat") m.loop.gain.gain.setTargetAtTime(g * Math.sin(this.heat * 1.57), t, 0.15);
    }
  }
}
