"""Join the clips of the opening film, lay the logo and the sound over them.

    pip install numpy scipy && python3 scripts/film/cut.py CLIPS_DIR [--over DIR] [--promo OUT.mp4]

CLIPS_DIR holds the clips named in plan.json (01.mp4, 01b.mp4 ...) and sound/ with the music and the effects made for them.
They are too heavy for git and lie in the files of the project: logo-intro/sinematik. DIR is the output of render.mjs.
public/video/intro.webm is the clean film for the game; `--promo` adds a 1920x1080 mp4 with the words in the picture.

Everything here is made with neural networks through Higgsfield: the clips with Kling 4.5 from Seedream 5.5 stills, the voice
of Vera with Eleven v4, the music with Eleven Music 2.5, the effects in sound/ with Mirelo SFX 2. The settings screen says so.
"""
import argparse
import json
import pathlib
import re
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from scipy import signal

ROOT = pathlib.Path(__file__).resolve().parents[2]
AUDIO = ROOT / "public/audio"
SR = 48000
FPS = 24
# The moment of the last clip of the lid when it hits the ground.
BLOW = 0.3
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

    def piece(self, bus, path, at, to, gain=1.0, start=0.0, fade_in=.02, fade_out=.4):
        """Plays a file from its second `start` between two moments of the film."""
        if start < 0:
            at, start = at - start, 0
        x = load(path.stem, path.parent)[int(start * SR):][:int((to - at) * SR)]
        env = np.ones(len(x))
        a, b = int(fade_in * SR), int(fade_out * SR)
        env[:a] *= np.linspace(0, 1, a) ** 2
        env[-b:] *= np.linspace(1, 0, b) ** 1.5
        self.add(bus, x * env[:, None], at, gain)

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
        duck = 1 / (1 + 14 * np.clip(level, 0, .2))
        x = self.buses["music"] * duck[:, None] + self.buses["sfx"] * (duck ** .85)[:, None] + voice
        said = level > .02
        rest = x - voice
        print(f"speech stands {20 * np.log10(np.sqrt(np.mean(voice[said] ** 2)) / np.sqrt(np.mean(rest[said] ** 2))):.1f} dB over the rest")
        x = signal.sosfilt(signal.butter(2, 28, "high", fs=SR, output="sos"), x, axis=0)
        env = np.ones(self.n)
        tail = int(1.1 * SR)
        env[-tail:] = np.linspace(1, 0, tail) ** 1.5
        return x * env[:, None]


def clip_sound(clips, scene):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", str(scene["from"]), "-t", str(scene["to"] - scene["from"]), "-i", str(clips / f"{scene['clip']}.mp4"), "-vn", "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"], capture_output=True, check=True).stdout
    x = np.frombuffer(raw, "<f4").reshape(-1, 2).astype(float)
    n = int(.04 * SR)
    env = np.ones(len(x))
    env[:n], env[-n:] = np.linspace(0, 1, n), np.linspace(1, 0, n)
    return x * env[:, None]


def score(clips, scenes, words):
    at = {s["id"]: s["start"] for s in scenes}
    m = Mix(scenes[-1]["start"] + scenes[-1]["dur"])

    # The clips with clean effects keep their own sound, the rest came with music and get effects made for them.
    own = {"chalk": 1.0, "lamp": .9, "foundry": .9, "hammer": 1.0, "shut": 1.3, "shard": 1.0, "still": 1.0, "hush": 1.1}
    for s in scenes:
        if s["id"] in own:
            m.add("sfx", clip_sound(clips, s), s["start"], own[s["id"]])
    m.piece("sfx", clips / "sound/sky.mp3", at["day"], at["tram"] + .3, .3, fade_in=.6, fade_out=.8)
    m.bed("amb_wind", 0, at["day"] + .5, .3, 1.2)
    m.hit("tram_arrive", at["tram"] + .2, .25)
    m.bed("amb_tide", at["sea"], at["lamp"], .6, .6)
    m.hit("tide_fall", at["sea"] + .3, .5, .7)
    m.hit("beam_charge", at["sea"] + 7, .25, .6, .4)
    m.hit("letter", at["desk"] + 8, .45)
    m.piece("sfx", clips / "sound/fair.mp3", at["fair"], at["lid"], 2.4, fade_in=.3, fade_out=.6)
    m.bed("cog_roll", at["lid"], at["shut"] + .4, .5, .6)
    m.hit("forge_hit", at["shut"] + BLOW, 1.0, .55, .7)
    m.hit("slam", at["shut"] + BLOW, .8, .7, .5)
    # The shard falls and beats like a heart.
    for i in range(4):
        for shift, gain in ((0, 1.1), (.26, .7)):
            m.hit("shot_sub", at["shard"] + .6 + i * 1.05 + shift, gain, .55, .15)
    m.hit("doll_crack", at["still"] + 6.4, .4, 1.2, .6)
    m.hit("moth_screech", at["hush"] + 1.2, .16, .7, .6)
    m.piece("sfx", clips / "sound/rain.mp3", at["farewell"], at["wake"] + .4, .8, fade_in=.6, fade_out=1)
    m.hit("ignite", at["wake"] + 3.6, .6)
    m.piece("sfx", clips / "sound/gate.mp3", at["finale"], at["finale"] + 9, .8, fade_in=.2, fade_out=1)
    m.hit("beacon_done", at["finale"] + 11, .5)

    # Four cues, each laid so that its turn falls on a cut.
    m.piece("music", clips / "sound/music_1.mp3", 0, at["desk"] + .4, 1.0, start=13.9 - at["day"], fade_in=1.5, fade_out=2)
    m.piece("music", clips / "sound/music_1.mp3", at["desk"] + .3, at["foundry"] - .1, .9, start=.6, fade_in=.3, fade_out=.8)
    blow = at["shut"] + BLOW
    m.piece("music", clips / "sound/music_2.mp3", at["foundry"], blow + 2, .75, start=33.6 - (blow - at["foundry"]), fade_in=.03, fade_out=1)
    m.piece("music", clips / "sound/music_3.mp3", at["farewell"] - 16, at["wake"] + 2, 1.15, fade_in=.5, fade_out=2.5)
    m.piece("music", clips / "sound/music_4.mp3", at["finale"] - 9, at["finale"] + scenes[-1]["dur"], 1.0, fade_in=.5, fade_out=2)

    m.say("beacon_g2_1", at["finale"] + 8.2, 1.25, .5)
    # Vera tells the story close to the ear, with a little of the room around her.
    for line in words:
        for t, take in line.get("voice", []):
            m.say(take, t, 1.15, .05, ROOT / "scripts/film/voice")
    return m.master()


def shoot(clips, over, plan, scene):
    """One scene as a nearly lossless file: cut, faded, and for the last one slowed at the end and with the logo over it."""
    a, b, dur = scene["from"], scene["to"], scene["dur"]
    f = f"[0:v]trim={a}:{b},setpts=PTS-STARTPTS,fps={FPS},scale=1926:816:flags=lanczos,crop=1920:816,setsar=1"
    if hold := scene.get("hold"):
        slow = 4
        cut = b - a - slow
        f += (f",split[p][q];[p]trim=0:{cut},setpts=PTS-STARTPTS[r];[q]trim=start={cut},setpts=(PTS-STARTPTS)*{(slow + hold) / slow},"
              f"minterpolate=fps={FPS}:mi_mode=mci,tpad=stop_mode=clone:stop_duration=1,trim=0:{slow + hold},setpts=PTS-STARTPTS[t];[r][t]concat=n=2")
    f += f",tpad=stop_mode=clone:stop_duration=1,trim=end_frame={round(dur * FPS)}"
    inputs = ["-i", str(clips / f"{scene['clip']}.mp4")]
    if scene is plan["scenes"][-1]:
        first = round((scene["start"] + plan["logo"]) * FPS)
        inputs += ["-framerate", str(FPS), "-start_number", str(first), "-i", str(over / "title/%05d.png")]
        f += f",format=yuv444p[film];[1:v]setpts=PTS+{plan['logo']}/TB[name];[film][name]overlay=eof_action=pass:format=auto"
    if scene.get("fadeIn"):
        f += f",fade=t=in:st=0:d={scene['fadeIn'][0]}:c={scene['fadeIn'][1]}"
    if scene.get("fadeOut"):
        f += f",fade=t=out:st={dur - scene['fadeOut'][0]}:d={scene['fadeOut'][0]}:c={scene['fadeOut'][1]}"
    out = over / f"scene_{scene['id']}.mkv"
    subprocess.run(["ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex", f"{f},format=yuv420p[out]", "-map", "[out]", "-r", str(FPS), "-c:v", "libx264", "-crf", "8", "-preset", "veryfast", str(out)], check=True)
    return out


def main():
    p = argparse.ArgumentParser()
    p.add_argument("clips", type=pathlib.Path)
    p.add_argument("--over", default=pathlib.Path(tempfile.gettempdir()) / "vastro-film", type=pathlib.Path, help="the output of render.mjs")
    p.add_argument("--promo", type=pathlib.Path)
    p.add_argument("--sound-only", action="store_true")
    a = p.parse_args()
    plan = json.loads((ROOT / "scripts/film/plan.json").read_text())
    scenes, end = plan["scenes"], 0
    for s in scenes:
        s["start"], s["dur"] = end, s["to"] - s["from"] + s.get("hold", 0)
        end = round(end + s["dur"], 4)
    words = json.loads((a.over / "captions.json").read_text())
    x = score(a.clips, scenes, words)
    raw, wav = a.over / "raw.wav", a.over / "sound.wav"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-", "-c:a", "pcm_f32le", str(raw)], input=x.astype("<f4").tobytes(), check=True)
    # One gain for the whole film and a limiter for the peaks: the hush has to stay quieter than the fight.
    report = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(raw), "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True, check=True).stderr
    loud = float(re.findall(r"I:\s+(-?[\d.]+) LUFS", report)[-1])
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(raw), "-af", f"volume={-15.5 - loud:.2f}dB,alimiter=limit=0.8:attack=4:release=90:level=false", "-ar", str(SR), str(wav)], check=True)
    if a.sound_only:
        return
    with ThreadPoolExecutor(4) as pool:
        parts = list(pool.map(lambda s: shoot(a.clips, a.over, plan, s), reversed(scenes)))[::-1]
    whole, listing = a.over / "whole.mkv", a.over / "scenes.txt"
    listing.write_text("".join(f"file '{f.name}'\n" for f in parts))
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-i", str(listing), "-c", "copy", str(whole)], check=True)
    source = ["-i", str(whole), "-i", str(wav)]
    out = ROOT / "public/video/intro.webm"
    out.parent.mkdir(exist_ok=True)
    jobs = [["ffmpeg", "-v", "error", "-y", *source, "-map", "0:v", "-map", "1:a", "-c:v", "libvpx-vp9", "-b:v", "1500k", "-maxrate", "3500k", "-bufsize", "7000k", "-crf", "36", "-row-mt", "1", "-tile-columns", "2", "-threads", "4", "-g", "96",
             "-cpu-used", "4", "-color_range", "tv", "-c:a", "libopus", "-b:a", "128k", "-shortest", "-map_metadata", "-1", str(out)]]
    if a.promo:
        chain = "[0:v]pad=1920:1080:0:(oh-ih)/2:black[v];[v][2:v]overlay=0:948,format=yuv420p[out]"
        jobs.append(["ffmpeg", "-v", "error", "-y", *source, "-framerate", str(FPS), "-i", str(a.over / "captions/%05d.png"), "-filter_complex", chain, "-map", "[out]", "-map", "1:a", "-c:v", "libx264", "-crf", "18",
                     "-preset", "fast", "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", "-t", str(end), str(a.promo)])
    for p in [subprocess.Popen(j) for j in jobs]:
        assert p.wait() == 0, "ffmpeg failed"


if __name__ == "__main__":
    main()
