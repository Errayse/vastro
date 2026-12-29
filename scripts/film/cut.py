"""Lay the sound under the frames of `render.mjs` and make the film.

    pip install numpy scipy && python3 scripts/film/cut.py [FRAMES_DIR] [--promo OUT.mp4]

Everything is taken from public/audio, so the film speaks and plays with the voices and the score of the game.
public/video/intro.webm is the clean film for the game; `--promo` adds a 1920x1080 mp4 with the words in the picture.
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


def load(name):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(AUDIO / f"{name}.mp3"), "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"], capture_output=True, check=True).stdout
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

    def say(self, name, at, gain=1.0, wet=0.0):
        x = load(f"voice/{name}")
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


def score(shots):
    at = {s["id"]: s["start"] for s in shots}
    end = shots[-1]["start"] + shots[-1]["dur"]
    m = Mix(end)
    bar = 240 / 132
    crack = at["crack"] + 1.15

    # The world with its light on.
    m.music("music_calm", 0, crack, 1.35, fade_in=.8, fade_out=.12)
    m.bed("amb_tide", 0, crack, .4, .6)
    m.hit("skill_star", 5.9, .5, .7)
    m.hit("tide_rise", crack - 2.1, .5, 1.6)
    # The star breaks and nothing is left but air.
    m.hit("boss_death", crack, .95, .8, .3)
    m.hit("explosion_big", crack, 1.0, .7, .3)
    m.hit("anchor_break", crack + .05, .9, .8)
    m.hit("shield_break", crack + .5, .5, .6, .5)
    m.bed("amb_void", crack + .8, at["wick"] + 1.2, .85, 1.5)
    # The hush.
    m.music("music_calm_3", at["hush"] - .4, at["vera"] - .3, .5, start=.0, fade_in=2.5, fade_out=1.0)
    m.hit("moth_screech", at["hush"] + 1.1, .22, .8, .5)
    m.hit("moth_screech", at["hush"] + 3.1, .32, .9, .5)
    m.hit("doll_scream", at["hush"] + 4.2, .2, .55, .6)
    m.hit("gaze_end", at["hush"] + 5.1, .7, .8, .3)
    m.hit("voice_star", at["porcelain"] + .2, .3, .7, .8)
    # A wick catches.
    m.hit("ignite", at["wick"] + 1, .7, .9)
    m.hit("spell_ready", at["wick"] + 1, .5, .8, .4)
    m.hit("ignite", at["wick"] + 1.85, .9)
    m.hit("revived", at["wick"] + 1.9, .6)
    # Tram number zero: from here to the last fight the cuts fall on the bars.
    m.music("music_calm_2", at["vera"], at["gunner"], 1.05, start=0, fade_in=.05, fade_out=.1)
    m.hit("tram_arrive", at["vera"] - .9, .6)
    m.bed("amb_wind", at["vera"], at["gunner"], .5, .8)
    m.hit("tram_depart", at["ride"] - .5, .85)
    m.bed("cog_roll", at["ride"], at["gunner"], .45, .4)
    m.bed("wind_loop", at["ride"], at["gunner"], .5, .4)
    m.hit("tide_rise", at["gunner"] - 1.95, .5, 1.9)
    fight = bar * 8
    for name, gain in (("music_combat_2", .95), ("music_peak_2", .85)):
        m.music(name, at["gunner"], at["star"], gain, start=fight, fade_in=.005, fade_out=.25)
    m.hit("slam", at["gunner"], .5)
    for i in range(4):
        t = at["gunner"] + .08 + i * .32
        m.hit("shot_revolver", t, .75)
        m.hit("shot_tail", t, .3)
        m.hit("enemy_death_small", t + .1, .5)
    m.hit("skill_runner", at["runner"], .7)
    for i in range(3):
        m.hit("dash", at["runner"] + .3 + i * .36, .5)
        m.hit("doll_crack", at["runner"] + .42 + i * .36, .6)
    m.bed("flame_loop", at["stoker"], at["stargazer"], .8, .08)
    for i in range(4):
        m.hit("explosion", at["stoker"] + .5 + i * .24, .55, 1 + .06 * i)
    m.hit("spell_chain", at["stargazer"] + .1, .8)
    m.bed("jelly_zap", at["stargazer"] + .15, at["stargazer"] + 1.3, 1.1, .06)
    for i in range(4):
        m.hit("enemy_death_small", at["stargazer"] + 1.05 + i * .08, .5, 1 + .1 * i)
    m.hit("beacon_start", at["beacon"], .6)
    m.hit("beacon_done", at["beacon"] + .62, .95)
    m.hit("explosion_big", at["beacon"] + .65, .5)
    m.hit("boss_roar", at["ringer"], .6)
    m.hit("ringer_bell", at["ringer"] + .85, .9)
    m.hit("boss_slam", at["ringer"] + .82, .95)
    m.hit("moth_screech", at["queen"], .7, .55, .3)
    for i in range(5):
        m.hit("shot_shotgun" if i % 2 else "shot_pleiad", at["queen"] + .1 + i * .32, .55)
    m.hit("boss_roar", at["queen"] + .9, .8, 1.15)
    # She hears them.
    m.hit("boss_death", at["star"], .5, .7, .4)
    m.bed("amb_void", at["star"], at["logo"] + 1.5, .7, .8)
    for t in (1.1, 2.7):
        m.hit("shot_sub", at["star"] + t, 1.1, .6, .3)
        m.hit("voice_star", at["star"] + t, .5, .9, .6)
    m.hit("tide_rise", at["logo"] - 1.9, .55, 1.9)
    # The logo: the last note of the fanfare meets the star as it wakes.
    wake = at["logo"] + 2.75
    m.hit("tram_arrive", at["logo"] + .1, .7)
    m.music("music_victory", wake - 2.4, end, 1.5, fade_in=.01)
    m.hit("rail_charge", wake - .75, .5, 1.1)
    m.hit("beacon_done", wake - .05, .5)

    m.say("run_g1_0", at["vera"] + .4)
    m.say("run_r1_0", at["ride"] + .4)
    m.say("beacon_g1_0", at["beacon"] + .95)
    m.say("beacon_g2_1", at["star"] + .85, .95, .55)
    return m.master()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("frames", nargs="?", default=pathlib.Path(tempfile.gettempdir()) / "vastro-film", type=pathlib.Path)
    p.add_argument("--promo", type=pathlib.Path)
    p.add_argument("--sound-only", action="store_true")
    a = p.parse_args()
    shots = json.loads((a.frames / "shots.json").read_text())
    x = score(shots)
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
    files = [f for s in shots for f in sorted((a.frames / s["id"]).glob("*.jpg"))]
    assert len(files) == sum(s["frames"] for s in shots), "some frames are missing: run render.mjs for every shot"
    listing.write_text("".join(f"file '{f}'\nduration {1 / FPS}\n" for f in files))
    source = ["-r", str(FPS), "-f", "concat", "-safe", "0", "-i", str(listing), "-i", str(wav)]
    end = shots[-1]["start"] + shots[-1]["dur"]
    fades = f"fade=t=in:st=0:d=0.6,fade=t=out:st={end - .6:.3f}:d=0.6"
    out = ROOT / "public/video/intro.webm"
    out.parent.mkdir(exist_ok=True)
    jobs = []
    vp9 = ["ffmpeg", "-v", "error", "-y", *source, "-vf", f"{fades},format=yuv420p", "-r", str(FPS), "-c:v", "libvpx-vp9", "-b:v", "1800k", "-maxrate", "3200k", "-bufsize", "6400k", "-crf", "38", "-row-mt", "1", "-tile-columns", "2", "-threads", "4", "-g", "96",
           "-cpu-used", "2", "-color_range", "tv", "-c:a", "libopus", "-b:a", "112k", "-shortest", "-map_metadata", "-1", str(out)]
    jobs.append(vp9)
    if a.promo:
        words = json.loads((a.frames / "captions.json").read_text())
        inputs, chain, last = [], f"[0:v]{fades},pad=1920:1080:0:(oh-ih)/2:black[v]", "v"
        for i, c in enumerate(words):
            inputs += ["-loop", "1", "-t", str(c["to"] - c["from"]), "-r", str(FPS), "-i", str(a.frames / f"captions/{i}.png")]
            chain += (f";[{i + 2}:v]fade=t=in:st=0:d=0.3:alpha=1,fade=t=out:st={c['to'] - c['from'] - .3:.2f}:d=0.3:alpha=1,setpts=PTS+{c['from']}/TB[c{i}]"
                      f";[{last}][c{i}]overlay=0:948:eof_action=pass[w{i}]")
            last = f"w{i}"
        jobs.append(["ffmpeg", "-v", "error", "-y", *source, *inputs, "-filter_complex", chain + f";[{last}]format=yuv420p[out]", "-map", "[out]", "-map", "1:a", "-r", str(FPS), "-c:v", "libx264", "-crf", "17",
                     "-preset", "medium", "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", "-t", str(end), str(a.promo)])
    for p in [subprocess.Popen(j) for j in jobs]:
        assert p.wait() == 0, "ffmpeg failed"


if __name__ == "__main__":
    main()
