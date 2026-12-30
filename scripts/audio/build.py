"""Render, encode, align and verify every VASTRO sound.

    pip install numpy scipy numba && python3 scripts/audio/build.py [--sfx | --music | name ...]

Loops are written with a wrapped guard band on both sides: file = tail(PAD) + loop + head(PAD). The codec therefore sees
continuous material at the seam, and because the content is circular any window of the exact loop length is seamless even
if a browser trims the encoder delay differently from ffmpeg.
"""
import json
import os
import pathlib
import subprocess
import sys

import numpy as np
from scipy import signal

import music
import sfx
import synth as S

OUT = pathlib.Path(__file__).resolve().parents[2] / "public" / "audio"
TMP = pathlib.Path(os.environ.get("VASTRO_AUDIO_TMP", "/tmp/audio"))
PAD = 4096
MIN_LEN = S.secs(.2)
LAYERS = [[f"music_{layer}{island}" for layer in ("calm", "combat", "peak")] for island in ("", "_2", "_3", "_4")]
MUSIC_LOOPS = {"music_menu", "music_boss", "amb_wind", "amb_tide", "amb_gears", "amb_void", "amb_deep_1", "amb_deep_2", "amb_deep_3", "amb_deep_4"}.union(*LAYERS)
MUSIC_GAIN = dict(music_menu=.6, music_boss=.58, music_victory=.7, music_defeat=.65, amb_wind=.4,
                  amb_tide=.4, amb_gears=.4, amb_void=.4, amb_deep_1=.55, amb_deep_2=.55, amb_deep_3=.5, amb_deep_4=.6) | {name: .55 for group in LAYERS for name in group}


def encode(x, path, kbps):
    x = np.atleast_2d(x)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(S.SR), "-ac", str(len(x)), "-i", "-", "-c:a", "libmp3lame",
                    "-b:a", f"{kbps}k", "-compression_level", "0", "-map_metadata", "-1", str(path)], input=x.T.astype("<f4").tobytes(), check=True)


def decode(path, ch):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le", "-ac", str(ch), "-ar", str(S.SR), "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, "<f4").reshape(-1, ch).T.astype(float)


def offset(src, dec):
    """Lag of the decoded file against the source, from the cross-correlation peak."""
    k = min(src.shape[1], dec.shape[1], S.SR * 8)
    c = signal.correlate(dec[0, :k], src[0, :k], "full", "fft")
    return int(np.argmax(c)) - (k - 1)


def process(name):
    is_music = name in music.CUES
    loop = name in MUSIC_LOOPS or name in sfx.LOOPS
    x = music.CUES[name]()[0] if is_music else sfx.finish(name)
    x = np.atleast_2d(x)
    if not loop and x.shape[1] < MIN_LEN:  # decoders fail to probe mp3 files of only two or three frames
        x = np.pad(x, ((0, 0), (0, MIN_LEN - x.shape[1])))
    ch, n = x.shape
    np.save(TMP / f"{name}.npy", x.astype(np.float32))
    src = np.concatenate([x[:, -PAD:], x, x[:, :PAD]], axis=1) if loop else x
    path = OUT / f"{name}.mp3"
    ceil = S.db(-.8 if is_music else -2.7)
    g = 1.0
    for _ in range(4):
        encode(src * g, path, 128 if is_music else 96)
        d = decode(path, ch)
        pk = np.max(np.abs(d))
        if pk <= ceil:
            break
        g *= ceil / pk * .995
    lag = offset(src, d)
    dur = d.shape[1] / S.SR
    row = {"file": f"{name}.mp3", "loop": loop, "gain": MUSIC_GAIN[name] if is_music else sfx.GAIN[name], "loopStart": 0, "loopEnd": round(dur, 6), "dur": round(dur, 6)}
    rep = dict(name=name, dur=dur, peak=20 * np.log10(pk), rms=S.rms_db(d), dc=float(np.max(np.abs(d.mean(1)))), kb=path.stat().st_size / 1024, lag=lag)
    if loop:
        a = lag + PAD
        b = a + n
        row["loopStart"], row["loopEnd"] = round(a / S.SR, 6), round(b / S.SR, 6)
        body = d[:, a:b]
        # Seam quality: the jump into the loop start compared with ordinary sample steps, and how closely the codec
        # output just before loopEnd / after loopStart agrees with the guard copies.
        rep["seam"] = float(np.max(np.abs(body[:, 0] - body[:, -1])))
        rep["step99"] = float(np.percentile(np.abs(np.diff(body[0])), 99))
        w = 1024
        ref = np.concatenate([d[:, b - w:b], d[:, b:b + w]], axis=1)
        wrap = np.concatenate([d[:, b - w:b], d[:, a:a + w]], axis=1)
        rep["guard"] = 20 * np.log10(np.std(ref - wrap) / np.std(ref) + 1e-9)
        fit = np.sum(body * x) / np.sum(x * x)
        rep["err"] = 20 * np.log10(np.std(body - x * fit) / np.std(body))
    else:
        on = np.argmax(np.max(np.abs(d), 0) > pk * .05) / S.SR * 1000
        rep["onset_ms"] = float(on)
        rep["end"] = 20 * np.log10(np.max(np.abs(d[:, -220:])) / pk + 1e-9)
    return row, rep


def main(argv):
    OUT.mkdir(parents=True, exist_ok=True)
    TMP.mkdir(parents=True, exist_ok=True)
    names = list(music.CUES) + list(sfx.SFX)
    pick = [a for a in argv if not a.startswith("--")] or (list(sfx.SFX) if "--sfx" in argv else list(music.CUES) if "--music" in argv else names)
    mf = OUT / "manifest.json"
    man = json.loads(mf.read_text()) if mf.exists() else {}
    for name in pick:
        row, rep = process(name)
        man[name] = row
        print(f"{name:18s} " + " ".join(f"{k}={v:.4f}" if k in ("dc", "seam", "step99") else f"{k}={v:.2f}" for k, v in rep.items() if k != "name"), flush=True)
    for group in LAYERS:
        layers = [man[name] for name in group if name in man]
        assert all(m[k] == layers[0][k] for m in layers for k in ("loopStart", "loopEnd", "dur")), f"loop points differ: {group}"
    mf.write_text(json.dumps({k: man[k] for k in names if k in man}, indent=1) + "\n")
    print("total MB", sum(f.stat().st_size for f in OUT.iterdir()) / 1e6)


if __name__ == "__main__":
    main(sys.argv[1:])
