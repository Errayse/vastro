"""Lay the sound under the frames of `render.mjs` and make the film.

    pip install numpy scipy && python3 scripts/film/cut.py [FRAMES_DIR] [--promo OUT.mp4]

Everything is taken from public/audio, so the film speaks and plays with the voices and the score of the game.
public/video/intro.webm is the clean film for the game; `--promo` adds a 1920x1080 mp4 with the words in the picture.

Vera's takes in scripts/film/voice are synthetic: Supertonic 3 (OpenRAIL-M, sale is allowed, listeners have to be told
that the voice is generated; the settings screen says so), voice 0, language ru, 24 steps, speed 0.86 to 0.98.
"""
import argparse
import json
import pathlib
import re
import subprocess
import tempfile

import numpy as np
from scipy import signal

ROOT = pathlib.Path(__file__).resolve().parents[2]
AUDIO = ROOT / "public/audio"
SR = 48000
FPS = 24
MANIFEST = json.loads((AUDIO / "manifest.json").read_text())


def load(name, folder=AUDIO):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(folder / f"{name}.mp3"), "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"], capture_output=True, check=True).stdout
    x = np.frombuffer(raw, "<f4").reshape(-1, 2).astype(float)
    m = MANIFEST.get(name)
    # Loops carry a guard band on both sides; music has to start on its first beat.
    return x[int(m["loopStart"] * SR):int(m["loopEnd"] * SR)] if m and m["loop"] else x


def room(x, seconds=2.8, wet=.35):
    rng = np.random.default_rng(3)
    t = np.arange(int(SR * seconds)) / SR
    tail = rng.normal(size=(len(t), 2)) * np.exp(-t * 6.9 / seconds)[:, None]
    tail = signal.lfilter([.25], [1, -.75], tail, axis=0)
    tail /= np.sqrt((tail ** 2).sum(0))
    y = np.vstack([x, np.zeros((len(t) - 1, 2))])
    return y + wet * np.stack([signal.fftconvolve(x[:, c], tail[:, c])[:len(y)] for c in (0, 1)], 1)


class Mix:
    def __init__(self, seconds):
        self.n = int(seconds * SR)
        self.buses = {k: np.zeros((self.n, 2)) for k in ("music", "sfx", "voice")}

    def add(self, bus, x, at, gain=1.0):
        i = int(at * SR)
        if i < 0:
            x, i = x[-i:], 0
        x = x[:self.n - i]
        self.buses[bus][i:i + len(x)] += x * gain

    def music(self, name, at, to, gain=1.0, start=0.0, fade_in=.02, fade_out=.4):
        """Plays a piece of the score from its second `start` between two moments of the film."""
        x = load(name)
        need = int((to - at + fade_out) * SR)
        i = int(start * SR)
        x = np.take(x, np.arange(i, i + need), axis=0, mode="wrap") if MANIFEST[name]["loop"] else x[i:i + need]
        env = np.ones(len(x))
        a, b = int(fade_in * SR), int(fade_out * SR)
        env[:a] *= np.linspace(0, 1, a) ** 2
        if len(x) == need:
            env[-b:] *= np.linspace(1, 0, b) ** 1.5
        self.add("music", x * env[:, None], at, gain)

    def hit(self, name, at, gain=1.0, rate=1.0, wet=.0):
        x = load(name)
        if rate != 1:
            x = signal.resample_poly(x, 100, int(100 * rate), axis=0)
        self.add("sfx", room(x, wet=wet) if wet else x, at, gain)

    def bed(self, name, at, to, gain=1.0, fade=.5):
        x = load(name)
        n = int((to - at) * SR)
        x = np.take(x, np.arange(n), axis=0, mode="wrap")
        a = min(int(fade * SR), n // 2)
        env = np.ones(n)
        env[:a] = np.linspace(0, 1, a)
        env[-a:] = np.linspace(1, 0, a)
        self.add("sfx", x * env[:, None], at, gain)

    def say(self, name, at, gain=1.0, wet=0.0, folder=AUDIO / "voice"):
        x = load(name, folder)
        x = x / (np.sqrt(np.mean(x[np.abs(x).max(1) > .02] ** 2)) + 1e-9) * .18
        self.add("voice", room(x, wet=wet) if wet else x, at, gain)

    def master(self):
        voice = self.buses["voice"]
        # Speech pushes the rest aside.
        level = signal.sosfiltfilt(signal.butter(2, 2.5, fs=SR, output="sos"), np.abs(voice).max(1))
        duck = 1 / (1 + 34 * np.clip(level, 0, .2))
        x = self.buses["music"] * duck[:, None] + self.buses["sfx"] * (duck ** .85)[:, None] + voice
        said = level > .02
        rest = x - voice
        print(f"speech stands {20 * np.log10(np.sqrt(np.mean(voice[said] ** 2)) / np.sqrt(np.mean(rest[said] ** 2))):.1f} dB over the rest")
        x = signal.sosfilt(signal.butter(2, 28, "high", fs=SR, output="sos"), x, axis=0)
        env = np.ones(self.n)
        tail = int(1.1 * SR)
        env[-tail:] = np.linspace(1, 0, tail) ** 1.5
        return x * env[:, None]


def rain(seconds):
    """Rain on slate: soft noise with single drops in it."""
    rng = np.random.default_rng(11)
    n = int(seconds * SR)
    x = signal.sosfilt(signal.butter(2, [500, 7500], "band", fs=SR, output="sos"), rng.normal(size=(n, 2)), axis=0) * .05
    drops = np.zeros((n, 2))
    for i in rng.integers(0, n - 3000, int(seconds * 45)):
        t = np.arange(1400) / SR
        drops[i:i + 1400] += (np.sin(2 * np.pi * rng.uniform(1400, 4200) * t) * np.exp(-t * 260) * rng.uniform(.01, .06))[:, None] * [rng.uniform(.3, 1), rng.uniform(.3, 1)]
    env = np.minimum(1, np.minimum(np.arange(n), np.arange(n)[::-1]) / SR)
    return (x + drops) * env[:, None]


def score(shots, words):
    at = {s["id"]: s["start"] for s in shots}
    end = shots[-1]["start"] + shots[-1]["dur"]
    m = Mix(end)
    bar = 240 / 132

    # A roof at night, then the memory of the day.
    m.bed("amb_wind", 0, at["day"] + .8, .5, 1.2)
    m.music("music_calm_3", .8, at["day"] + .4, .6, fade_in=2.5, fade_out=.9)
    m.music("music_calm", at["day"], at["lamp"] + .3, 1.15, fade_in=.5, fade_out=1.2)
    m.bed("amb_tide", at["day"], at["lamp"], .45, 1)
    m.hit("tram_arrive", at["day"] + 1.4, .2)
    m.hit("tide_fall", at["bright"] + .2, .5, .7)
    m.hit("beam_charge", at["bright"] + 2.5, .16, .6, .4)
    # The lamp burns brightest before the end.
    m.bed("flame_loop", at["lamp"], at["lamp"] + 5.2, .28, 1.2)
    m.hit("rail_charge", at["lamp"] + 3.4, .4, .8)
    m.hit("needle_pop", at["lamp"] + 5.15, 1.0, .7, .3)
    m.hit("shard_break", at["lamp"] + 5.18, .5, 1.1, .2)
    m.music("music_calm_3", at["lamp"] + 5.6, at["foundry"] - .25, .6, start=8, fade_in=1.6, fade_out=.25)
    m.hit("letter", at["sum"] + 3.9, .5)
    # The hammer keeps the bar, and the same music goes on to the fair.
    for i in range(12):
        t = at["foundry"] + i * bar / 2
        m.hit("forge_hit", t, .95 if i % 2 == 0 else .7, 1 if i % 2 == 0 else 1.08, .25)
    m.bed("flame_loop", at["foundry"], at["fair"], .3, .3)
    m.music("music_calm_2", at["foundry"], at["lid"] + 5.38, 1.25, start=0, fade_in=.02, fade_out=.03)
    m.bed("wick_fuse", at["fair"], at["lid"], .4, .3)
    m.hit("tide_rise", at["lid"] + 5.4 - 1.95, .6, 1.9)
    m.bed("cog_roll", at["lid"] + 1.4, at["lid"] + 5.35, .7, .5)
    # The lid is shut: one blow and silence.
    m.hit("forge_hit", at["lid"] + 5.4, 1.2, .55, .7)
    m.hit("slam", at["lid"] + 5.4, .9, .7, .5)
    # The shard falls and beats like a heart.
    m.hit("anchor_break", at["shard"] - .02, .8, .8, .5)
    m.bed("amb_void", at["shard"], at["platform"] + .5, .75, .8)
    for i in range(4):
        for shift, gain in ((0, 1.25), (.26, .8)):
            m.hit("shot_sub", at["shard"] + i * 1.05 + shift, gain, .55, .15)
    m.hit("explosion_big", at["still"] - .45, .55, .6, .6)
    for shift, rate, gain in ((.3, 1.5, .5), (.75, 1.9, .35), (1.4, 2.3, .22)):
        m.hit("shield_break", at["still"] + shift, gain, rate, .8)
        m.hit("doll_crack", at["still"] + shift + .1, gain * .8, 1.2, .6)
    m.music("music_calm_3", at["still"] + 1.6, at["platform"] + .4, .55, start=16, fade_in=2.5, fade_out=1.2)
    m.hit("moth_screech", at["hush"] + 1.2, .2, .7, .6)
    m.hit("moth_screech", at["hush"] + 4.6, .28, .6, .6)
    m.hit("gaze_end", at["hush"] + 6.6, .6, .7, .4)
    # The farewell, the way back and the ring.
    m.add("sfx", rain(end - at["platform"] + .2), at["platform"] - .3, .9)
    m.music("music_menu", at["platform"], at["finale"] + 5.2, .9, start=0, fade_in=1.0, fade_out=1.2)
    m.hit("tram_depart", at["platform"] + 6.6, .75)
    m.hit("ignite", at["wake"] + 3, .8)
    m.hit("revived", at["wake"] + 3.1, .45)
    for i in range(3):
        m.hit("ignite", at["wake"] + 4.5 + i * .45, .45, 1.15 + .1 * i)
    for t in (.9, 1.3, 1.7):
        m.hit("valve", at["finale"] + t, .55, .8, .6)
        m.hit("voice_star", at["finale"] + t, .22, 1.3, .6)
    m.bed("cog_roll", at["finale"] + 1.2, at["finale"] + 5.3, .4, 1.2)
    m.hit("tram_arrive", at["finale"] + 3.2, .75)
    wake = at["finale"] + 6
    m.hit("tide_rise", wake - 1.95, .5, 1.9)
    m.music("music_victory", wake - 2.4, end, 1.45, fade_in=.01)
    m.hit("beacon_done", wake - .05, .6)
    m.say("beacon_g2_1", at["finale"] + 2.2, 1.2, .5)
    # Vera tells the story close to the ear, with a little of the room around her.
    for line in words:
        for t, take in line.get("voice", []):
            m.say(take, t, 1.15, .06, ROOT / "scripts/film/voice")
    return m.master()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("frames", nargs="?", default=pathlib.Path(tempfile.gettempdir()) / "vastro-film", type=pathlib.Path)
    p.add_argument("--promo", type=pathlib.Path)
    p.add_argument("--sound-only", action="store_true")
    a = p.parse_args()
    shots = json.loads((a.frames / "shots.json").read_text())
    words = json.loads((a.frames / "captions.json").read_text())
    x = score(shots, words)
    raw, wav = a.frames / "raw.wav", a.frames / "sound.wav"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-", "-c:a", "pcm_f32le", str(raw)], input=x.astype("<f4").tobytes(), check=True)
    # One gain for the whole film and a limiter for the peaks: the hush has to stay quieter than the fight.
    report = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(raw), "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True, check=True).stderr
    loud = float(re.findall(r"I:\s+(-?[\d.]+) LUFS", report)[-1])
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(raw), "-af", f"volume={-15.5 - loud:.2f}dB,alimiter=limit=0.84:attack=4:release=90:level=false", "-ar", str(SR), str(wav)], check=True)
    if a.sound_only:
        return
    # One list of frames for all shots.
    listing = a.frames / "frames.txt"
    files = sorted((a.frames / "frames").glob("*.jpg"))
    assert len(files) == round((shots[-1]["start"] + shots[-1]["dur"]) * FPS), "some frames are missing: run render.mjs again"
    listing.write_text("".join(f"file '{f}'\nduration {1 / FPS}\n" for f in files))
    source = ["-r", str(FPS), "-f", "concat", "-safe", "0", "-i", str(listing), "-i", str(wav)]
    end = shots[-1]["start"] + shots[-1]["dur"]
    fades = f"fade=t=in:st=0:d=0.6,fade=t=out:st={end - .6:.3f}:d=0.6"
    out = ROOT / "public/video/intro.webm"
    out.parent.mkdir(exist_ok=True)
    jobs = []
    vp9 = ["ffmpeg", "-v", "error", "-y", *source, "-vf", f"{fades},format=yuv420p", "-r", str(FPS), "-c:v", "libvpx-vp9", "-b:v", "1300k", "-maxrate", "3000k", "-bufsize", "6400k", "-crf", "38", "-row-mt", "1", "-tile-columns", "2", "-threads", "4", "-g", "96",
           "-cpu-used", "2", "-color_range", "tv", "-c:a", "libopus", "-b:a", "112k", "-shortest", "-map_metadata", "-1", str(out)]
    jobs.append(vp9)
    if a.promo:
        chain = f"[0:v]{fades},pad=1920:1080:0:(oh-ih)/2:black[v];[v][2:v]overlay=0:948,format=yuv420p[out]"
        jobs.append(["ffmpeg", "-v", "error", "-y", *source, "-r", str(FPS), "-i", str(a.frames / "captions/%05d.png"), "-filter_complex", chain, "-map", "[out]", "-map", "1:a", "-r", str(FPS), "-c:v", "libx264", "-crf", "17",
                     "-preset", "medium", "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", "-t", str(end), str(a.promo)])
    for p in [subprocess.Popen(j) for j in jobs]:
        assert p.wait() == 0, "ffmpeg failed"


if __name__ == "__main__":
    main()
