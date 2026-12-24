"""VASTRO offline synthesis toolkit: oscillators, filters, instruments, reverb, circular mixer.

Mono signals are shape (n,), stereo signals are shape (2, n), all float64 at 44.1 kHz.
"""
import functools
import re

import numpy as np
from numba import njit
from scipy import fft as sfft
from scipy import ndimage, signal

SR = 44100
TAU = 2 * np.pi


def rng(seed):
    return np.random.default_rng(seed)


def secs(d):
    return int(round(d * SR))


def tt(n):
    return np.arange(n) / SR


def db(x):
    return 10 ** (x / 20)


def mtof(m):
    return 440.0 * 2 ** ((np.asarray(m, float) - 69) / 12)


# ---------------------------------------------------------------- DSP kernels
@njit(cache=True, fastmath=True)
def _saw(f, ph):
    n = len(f)
    out = np.empty(n)
    for i in range(n):
        dt = f[i] / 44100.0
        v = 2 * ph - 1
        if ph < dt:
            x = ph / dt
            v -= x + x - x * x - 1
        elif ph > 1 - dt:
            x = (ph - 1) / dt
            v -= x * x + x + x + 1
        out[i] = v
        ph += dt
        if ph >= 1:
            ph -= 1
    return out


@njit(cache=True, fastmath=True)
def _svf(x, fc, q, mode):
    n = len(x)
    out = np.empty(n)
    s1 = 0.0
    s2 = 0.0
    k = 1.0 / q
    for i in range(n):
        g = np.tan(np.pi * min(max(fc[i], 10.0), 20000.0) / 44100.0)
        a1 = 1.0 / (1.0 + g * (g + k))
        v3 = x[i] - s2
        v1 = a1 * s1 + a1 * g * v3
        v2 = s2 + g * v1
        s1 = 2 * v1 - s1
        s2 = 2 * v2 - s2
        if mode == 0:
            out[i] = v2
        elif mode == 1:
            out[i] = v1 * k
        else:
            out[i] = x[i] - k * v1 - v2
    return out


@njit(cache=True, fastmath=True)
def _ks(exc, n, period, damp, fb):
    """Karplus-Strong with one-pole damping and linear-interpolated fractional delay."""
    size = int(period) + 4
    buf = np.zeros(size)
    out = np.empty(n)
    delay = period - damp / (1 - damp + 1e-9)
    if delay < 2:
        delay = 2.0
    di = int(delay)
    fr = delay - di
    w = 0
    lp = 0.0
    for i in range(n):
        a = buf[(w - di) % size]
        b = buf[(w - di - 1) % size]
        y = a * (1 - fr) + b * fr
        lp = y * (1 - damp) + lp * damp
        v = lp * fb
        if i < len(exc):
            v += exc[i]
        buf[w] = v
        out[i] = v
        w = (w + 1) % size
    return out


@njit(cache=True, fastmath=True)
def _comp_gain(level_db, thr, ratio, att, rel):
    n = len(level_db)
    g = np.empty(n)
    s = 0.0
    for i in range(n):
        over = level_db[i] - thr
        target = -over * (1 - 1 / ratio) if over > 0 else 0.0
        c = att if target < s else rel
        s += (target - s) * c
        g[i] = s
    return g


def arr(v, n):
    return np.full(n, float(v)) if np.isscalar(v) else np.asarray(v, float)[:n]


def saw(f, n, phase=0.0):
    return _saw(arr(f, n), phase % 1.0)


def square(f, n, phase=0.0):
    f = arr(f, n)
    return 0.5 * (_saw(f, phase % 1.0) - _saw(f, (phase + 0.5) % 1.0))


def sine(f, n, phase=0.0):
    return np.sin(TAU * np.cumsum(arr(f, n)) / SR + phase)


def _each(fn, x):
    return fn(x) if x.ndim == 1 else np.stack([fn(c) for c in x])


def svf_lp(x, fc, q=0.707):
    f = arr(fc, x.shape[-1])
    return _each(lambda c: _svf(np.ascontiguousarray(c), f, q, 0), x)


def svf_bp(x, fc, q=1.0):
    f = arr(fc, x.shape[-1])
    return _each(lambda c: _svf(np.ascontiguousarray(c), f, q, 1), x)


def svf_hp(x, fc, q=0.707):
    f = arr(fc, x.shape[-1])
    return _each(lambda c: _svf(np.ascontiguousarray(c), f, q, 2), x)


@functools.lru_cache(None)
def _sos(kind, fc, order):
    return signal.butter(order, fc, kind, fs=SR, output="sos")


def lp(x, fc, order=2):
    return signal.sosfilt(_sos("low", fc, order), x)


def hp(x, fc, order=2):
    return signal.sosfilt(_sos("high", fc, order), x)


def bp(x, lo, hi, order=2):
    return signal.sosfilt(_sos("band", (lo, hi), order), x)


def shelf(x, fc, gain_db, high=True):
    """RBJ shelving filter."""
    a = 10 ** (gain_db / 40)
    w = TAU * fc / SR
    c, s = np.cos(w), np.sin(w)
    al = s / 2 * np.sqrt(2)
    r = 2 * np.sqrt(a) * al
    sg = 1 if high else -1
    b = [a * ((a + 1) + sg * (a - 1) * c + r), -2 * sg * a * ((a - 1) + sg * (a + 1) * c),
         a * ((a + 1) + sg * (a - 1) * c - r)]
    d = [(a + 1) - sg * (a - 1) * c + r, 2 * sg * ((a - 1) - sg * (a + 1) * c),
         (a + 1) - sg * (a - 1) * c - r]
    return signal.lfilter(np.array(b) / d[0], np.array(d) / d[0], x)


def peakeq(x, fc, gain_db, q=1.0):
    a = 10 ** (gain_db / 40)
    w = TAU * fc / SR
    al = np.sin(w) / (2 * q)
    b = np.array([1 + al * a, -2 * np.cos(w), 1 - al * a])
    d = np.array([1 + al / a, -2 * np.cos(w), 1 - al / a])
    return signal.lfilter(b / d[0], d / d[0], x)


def circ(fn, x):
    """Apply a causal filter as if the signal had been looping forever."""
    n = x.shape[-1]
    k = min(n, SR * 4)
    return fn(np.concatenate([x[..., -k:], x], axis=-1))[..., k:]


def drive(x, amount):
    """tanh saturation at 2x oversampling, roughly level preserving."""
    n = x.shape[-1]
    up = signal.resample_poly(x, 2, 1, axis=-1)
    y = np.tanh(up * amount) / np.tanh(amount)
    return signal.resample_poly(y, 1, 2, axis=-1)[..., :n]


# ---------------------------------------------------------------- envelopes
def exp_env(n, tau, attack=0.001):
    e = np.exp(-tt(n) / tau)
    a = max(2, secs(attack))
    a = min(a, n)
    e[:a] *= 0.5 - 0.5 * np.cos(np.pi * np.arange(a) / a)
    b = n // 4
    if b > 1:
        e[-b:] *= 0.5 + 0.5 * np.cos(np.pi * np.arange(1, b + 1) / b)
    return e


def adsr(n_hold, a, d, s, r):
    """Smooth attack / exp decay / raised-cosine release. Length n_hold + r."""
    na, nr = max(2, secs(a)), max(2, secs(r))
    n = n_hold + nr
    t = tt(n)
    e = s + (1 - s) * np.exp(-np.maximum(t - a, 0) / max(d, 1e-4))
    na = min(na, n)
    e[:na] *= 0.5 - 0.5 * np.cos(np.pi * np.arange(na) / na)
    e[n_hold:] *= (0.5 + 0.5 * np.cos(np.pi * np.arange(nr) / nr)) ** 1.5
    return e


def fade(x, fin=0.0, fout=0.01):
    x = x.copy()
    n = x.shape[-1]
    a, b = min(n, secs(fin)), min(n, secs(fout))
    if a > 1:
        x[..., :a] *= 0.5 - 0.5 * np.cos(np.pi * np.arange(a) / a)
    if b > 1:
        x[..., -b:] *= 0.5 + 0.5 * np.cos(np.pi * np.arange(1, b + 1) / b)
    return x


def sweep(f0, f1, n, tau):
    return f1 + (f0 - f1) * np.exp(-tt(n) / tau)


def geom(f0, f1, n):
    return f0 * (f1 / f0) ** (np.arange(n) / max(1, n - 1))


def curve(points, n):
    """Piecewise-linear curve over [(t_sec, value), ...]."""
    p = np.array(points, float)
    return np.interp(tt(n), p[:, 0], p[:, 1])


def white(n, seed):
    return rng(seed).standard_normal(n)


def pink(n, seed):
    s = sfft.rfft(white(n, seed))
    f = np.maximum(np.arange(len(s)), 1)
    y = sfft.irfft(s / np.sqrt(f), n)
    return y / (np.std(y) + 1e-12)


def periodic_noise(n, lo, hi, seed, slope=0.0):
    """Noise which is exactly periodic over n samples, band limited with soft edges."""
    f = sfft.rfftfreq(n, 1 / SR)
    r = rng(seed)
    mag = np.exp(-(np.maximum(lo - f, 0) / (0.35 * lo)) ** 2 - (np.maximum(f - hi, 0) / (0.35 * hi)) ** 2)
    mag *= np.maximum(f, 20) ** slope
    y = sfft.irfft(mag * np.exp(1j * r.uniform(0, TAU, len(f))), n)
    return y / np.std(y)


# ---------------------------------------------------------------- stereo helpers
def pan(x, p):
    if x.ndim == 2:
        a = np.sqrt(np.clip(1 - p, 0, 1)), np.sqrt(np.clip(1 + p, 0, 1))
        return np.stack([x[0] * a[0], x[1] * a[1]])
    th = (p + 1) * np.pi / 4
    return np.stack([x * np.cos(th), x * np.sin(th)]) * 1.189


def width(x, w):
    m, s = (x[0] + x[1]) / 2, (x[0] - x[1]) / 2 * w
    return np.stack([m + s, m - s])


def mix(*parts):
    """Sum (signal, offset_sec) or bare signals of unequal length."""
    items = [p if isinstance(p, tuple) else (p, 0.0) for p in parts]
    n = max(s.shape[-1] + secs(o) for s, o in items)
    shape = (2, n) if any(s.ndim == 2 for s, _ in items) else (n,)
    out = np.zeros(shape)
    for s, o in items:
        i = secs(o)
        out[..., i:i + s.shape[-1]] += s
    return out


# ---------------------------------------------------------------- reverb
@functools.lru_cache(None)
def impulse(t60=2.6, bright=6000, predelay=0.018, seed=1, lowcut=180, early=0.5):
    """Stereo IR: sparse early reflections plus diffuse tail with frequency dependent decay."""
    n = secs(t60 * 1.15 + predelay)
    t = tt(n)
    out = np.zeros((2, n))
    bands = [(120, 400, 1.05), (400, 1200, 1.0), (1200, 3200, 0.78), (3200, 7000, 0.5), (7000, 15000, 0.3)]
    for c in range(2):
        for i, (lo, hi, k) in enumerate(bands):
            w = bp(white(n, seed * 100 + c * 10 + i), lo, hi, 1)
            g = 1.0 if hi <= bright else db(-14)
            out[c] += w * np.exp(-6.91 * t / (t60 * k)) * g
        out[c] *= 1 - np.exp(-t / 0.012)
        r = rng(seed * 7 + c)
        pk = np.max(np.abs(out[c]))
        for _ in range(12):
            d = r.uniform(0.004, 0.07)
            out[c, secs(d)] += early * pk * r.choice([-1, 1]) * np.exp(-d / 0.04) * 1.6
    out = np.roll(out, secs(predelay), axis=1)
    out[:, :secs(predelay)] = 0
    out = hp(out, lowcut, 2)
    out = fade(out, 0, t60 * 0.2)
    # Unity gain where music lives; full-band normalisation would make the mid range several dB too wet.
    m = 1 << 18
    f = sfft.rfftfreq(m, 1 / SR)
    h = np.abs(sfft.rfft(out, m, axis=-1)) ** 2
    return out / np.sqrt(np.mean(h[:, (f > 250) & (f < 2500)]))


def reverb_circ(x, ir):
    """Circular convolution: the tail wraps into the start by construction."""
    n = x.shape[-1]
    h = np.zeros((2, n))
    m = ir.shape[-1]
    for i in range(0, m, n):
        seg = ir[:, i:i + n]
        h[:, :seg.shape[-1]] += seg
    return sfft.irfft(sfft.rfft(x, axis=-1, workers=4) * sfft.rfft(h, axis=-1, workers=4), n, axis=-1, workers=4)


def verb_mono(x, wet, t60=0.6, bright=7000, seed=3, lowcut=220, tail=None):
    ir = impulse(t60, bright, 0.004, seed, lowcut, 0.8)[0]
    w = signal.fftconvolve(x, ir)
    n = len(x) + secs(tail if tail is not None else t60)
    out = np.zeros(max(n, len(x)))
    out[:len(x)] = x
    k = min(len(out), len(w))
    out[:k] += w[:k] * wet * 1.7
    return out


# ---------------------------------------------------------------- pitched instruments
# Struck instruments keep a phase-locked centre so they survive mono playback; the detuned side part adds shimmer.
CORE, SIDE = .78, .34


def _unison(freq, n, voices, cents, seed, vib=0.0, vib_hz=5.4, vib_delay=0.25, scoop=0.0, spread=1.0):
    r = rng(seed)
    out = np.zeros((2, n))
    t = tt(n)
    base = np.zeros(n)
    if scoop:
        base -= scoop * np.exp(-t / 0.05)
    for i in range(voices):
        d = 0 if voices == 1 else (2 * i / (voices - 1) - 1) * cents
        c = base + d + r.normal(0, 1)
        if vib:
            dep = vib * np.clip((t - vib_delay) / 0.4, 0, 1)
            c = c + dep * np.sin(TAU * vib_hz * r.uniform(0.93, 1.07) * t + r.uniform(0, TAU))
        s = saw(freq * 2 ** (c / 1200), n, r.uniform())
        p = 0 if voices == 1 else ((i * 2) % voices / (voices - 1) * 2 - 1) * spread
        out += pan(s, p)
    return out / np.sqrt(voices)


@functools.lru_cache(4000)
def musicbox(m, vel=1.0, bright=1.0):
    """Clamped steel tine: near-harmonic body, inharmonic plate modes, comb pluck noise."""
    f = mtof(m)
    r = rng(int(m * 10) + 5)
    dec = np.clip(2.1 * (440 / f) ** 0.45, 0.5, 3.0)
    n = secs(dec * 3.2)
    t = tt(n)
    out = np.zeros((2, n))
    for ratio, a, k in [(1, 1, 1), (2.003, .22, .55), (3.01, .10, .35), (5.42, .15 * bright, .13),
                        (6.27, .28 * bright, .11), (11.2, .12 * bright, .05), (17.5, .04 * bright, .02)]:
        if f * ratio > 17000:
            continue
        e = a * vel ** (0.5 + 0.15 * ratio) * np.exp(-t / (dec * k))
        ph = r.uniform(0, .6)
        core = np.sin(TAU * f * ratio * t + ph)
        for c in range(2):
            det = 2 ** ((1.3 if c else -1.3) * (1 + r.uniform(0, .5)) / 1200)
            out[c] += e * (CORE * core + SIDE * np.sin(TAU * f * ratio * det * t + ph))
    ck = bp(white(secs(.012), int(m)), 2500, 9000) * exp_env(secs(.012), .002, .0003)
    out[:, :len(ck)] += ck * 0.16 * bright
    a = secs(.0012)
    out[:, :a] *= np.linspace(0, 1, a)
    return fade(out, 0, dec * .5) * 0.5 * vel


@functools.lru_cache(4000)
def celesta(m, vel=1.0, dec=None):
    """FM bell with hammer: 1:1 warmth plus fast-decaying 1:4 / 1:7 brightness."""
    f = mtof(m)
    dec = dec or np.clip(1.5 * (523 / f) ** 0.4, 0.4, 2.4)
    n = secs(dec * 3.5)
    t = tt(n)
    out = np.zeros((2, n))
    vox = []
    for d in (0, -2.2, 2.2):
        w = TAU * f * 2 ** (d / 1200) * t
        body = np.sin(w + 0.35 * np.exp(-t / (dec * .5)) * np.sin(w)) * np.exp(-t / dec)
        idx = 1.1 * vel * np.exp(-t / .09) * min(1, 1600 / f)
        ting = np.sin(4 * w + idx * np.sin(w * 3)) * np.exp(-t / (dec * .28)) * .22 if f * 7 < 18000 else 0
        vox.append(body + ting * vel)
    for c in range(2):
        out[c] = CORE * vox[0] + SIDE * vox[1 + c]
    th = lp(white(secs(.02), int(m) + 9), 2500) * exp_env(secs(.02), .004, .0004)
    out[:, :len(th)] += th * .05
    a = secs(.0015)
    out[:, :a] *= np.linspace(0, 1, a)
    return fade(out, 0, dec * .5) * .5 * vel


@functools.lru_cache(4000)
def pluck(m, dur=2.0, vel=1.0, bright=0.5, seed=0):
    """Karplus-Strong string, two slightly detuned polarisations across the stereo field."""
    f = mtof(m)
    n = secs(dur)
    out = np.zeros((2, n))
    per = SR / f
    for c in range(2):
        p = per * 2 ** ((0.8 if c else -0.8) / 1200)
        e = white(int(per) + 2, seed + int(m) * 3 + c)
        e = lp(np.tile(e, 1), min(18000, 700 + 9000 * bright * vel + f * 2), 1)
        k = max(1, int(per * .18))
        e2 = e.copy()
        e2[k:] -= e[:-k]
        fb = 10 ** (-3 * (1 / f) / max(.3, dur * 1.0))
        out[c] = _ks(e2, n, p, .32 - .30 * bright, fb)
    out /= np.max(np.abs(out)) + 1e-9
    return fade(hp(out, 60), .0005, dur * .35) * .55 * vel


@functools.lru_cache(4000)
def upright(m, dur=0.9, vel=1.0):
    """Plucked double bass: dark KS string, sine reinforcement, wooden body and finger noise."""
    f = mtof(m)
    n = secs(dur + .15)
    per = SR / f
    e = lp(white(int(per) + 2, int(m)), 900 + 900 * vel, 1)
    k = max(1, int(per * .28))
    e2 = e.copy()
    e2[k:] -= e[:-k]
    s = _ks(e2, n, per, .55, 10 ** (-3 / f / 1.9))
    s /= np.max(np.abs(s)) + 1e-9
    t = tt(n)
    s = s * .75 + .55 * np.sin(TAU * f * t) * np.exp(-t / .6) + .18 * np.sin(TAU * 2 * f * t) * np.exp(-t / .3)
    s = peakeq(peakeq(s, 105, 3, 1.5), 210, 2.5, 2)
    th = bp(white(secs(.03), 77), 300, 1800) * exp_env(secs(.03), .006)
    s[:len(th)] += th * .12
    s = fade(s, .002, .14)
    return drive(s * .8, 1.2) * .6 * vel


@functools.lru_cache(4000)
def synthbass(m, dur=.22, vel=1.0, cut=900, q=1.3):
    f = mtof(m)
    n = secs(dur)
    e = adsr(n, .003, .12, .55, .05)
    n = len(e)
    s = .6 * saw(f, n, .1) + .4 * square(f * 1.004, n, .3) + .35 * saw(f * .996, n, .6)
    fc = f * 1.2 + cut * vel * (np.exp(-tt(n) / .07) + .22)
    s = svf_lp(svf_lp(s, fc, q), fc * 1.4, .7)
    s = s * e + .7 * np.sin(TAU * f * tt(n)) * e
    return drive(s * .7, 1.6) * .5 * vel


@functools.lru_cache(4000)
def spicc(m, dur=.13, vel=1.0, bright=1.0):
    """Short bowed string section."""
    n = secs(dur)
    e = adsr(n, .008, .09, .35, .11)
    n = len(e)
    s = _unison(mtof(m), n, 5, 11, int(m) + 31)
    fc = 500 + 3800 * vel * bright * np.exp(-tt(n) / .10) + mtof(m)
    s = svf_lp(s, fc, .7)
    s += pan(bp(white(n, int(m)), 1800, 6000), 0) * .10 * np.exp(-tt(n) / .02)
    s = peakeq(s, 480, 2, 1.2)
    return hp(s, 110) * e * .30 * vel


@functools.lru_cache(2000)
def strings(m, dur, vel=1.0, att=.25, bright=1.0):
    n = secs(dur)
    e = adsr(n, att, 1.5, .85, .5)
    n = len(e)
    s = _unison(mtof(m), n, 7, 13, int(m) + 71, vib=7)
    s = svf_lp(s, 900 + 2600 * bright * vel + mtof(m) * .8, .6)
    return hp(peakeq(s, 420, 1.5, 1), 120) * e * .22 * vel


@functools.lru_cache(2000)
def brass(m, dur, vel=1.0, att=.045, swell=0.0, bright=1.0):
    """Horn/trombone section: filter opens with loudness, scoop into the pitch, delayed vibrato."""
    f = mtof(m)
    n = secs(dur)
    e = adsr(n, att, .5, .78, .16)
    n = len(e)
    if swell:
        e = e * (1 - swell + swell * np.clip(tt(n) / dur, 0, 1) ** 1.6)
    s = _unison(f, n, 5, 7, int(m) + 131, vib=7, vib_delay=.35, scoop=35)
    fc = f * 1.1 + 250 + (f * 1.5 + 2100) * bright * vel * e ** 1.7 * (1 + .5 * np.exp(-tt(n) / .07))
    s = svf_lp(svf_lp(s, fc, .8), fc * 1.6, .6)
    s = drive(s * .55, 1.5)
    s = peakeq(peakeq(s, 620, 2.5, 1.2), 1500, 2, 1)
    return hp(s, 70) * e * .36 * vel


FORMANTS = {
    "ah": [(730, 90, 1), (1150, 110, .55), (2750, 160, .22), (3500, 200, .12), (4900, 260, .05)],
    "oh": [(480, 80, 1), (850, 100, .40), (2600, 160, .10), (3300, 200, .06)],
    "oo": [(330, 70, 1), (720, 90, .22), (2400, 160, .05), (3200, 200, .025)],
}


@functools.lru_cache(2000)
def choir(m, dur, vel=1.0, vowel="ah", att=.5, rel=.9, breath=.05):
    n = secs(dur)
    e = adsr(n, att, 2, .9, rel)
    n = len(e)
    s = _unison(mtof(m), n, 6, 9, int(m) + 211, vib=16, vib_hz=5.1, vib_delay=.1)
    s = s + pan(white(n, int(m) + 1), 0) * breath
    out = np.zeros_like(s)
    for f, bw, a in FORMANTS[vowel]:
        f2 = max(f, mtof(m) * 1.02) if f < 800 else f
        b, d = signal.iirpeak(f2, f2 / (bw * 1.5), fs=SR)
        out += signal.lfilter(b, d, s) * a
    out += svf_lp(s, mtof(m) * 1.3, .7) * .10
    out = hp(out, 140)
    return out / np.std(out) * .11 * e * vel  # formant peaks would otherwise make high notes 10 dB louder


@functools.lru_cache(2000)
def glass(m, dur, vel=1.0, att=.7, rel=1.4):
    """Bowed glass: beating sine pairs, slow bow shimmer and pitched friction noise."""
    f = mtof(m)
    n = secs(dur)
    e = adsr(n, att, 3, .85, rel)
    n = len(e)
    r = rng(int(m) + 301)
    t = tt(n)
    out = np.zeros((2, n))
    for ratio, a in [(1, 1), (2.001, .30), (3.004, .16), (4.01, .07), (5.43, .035), (8.1, .012)]:
        if f * ratio > 16000:
            continue
        for chans, g, d in (((0, 1), .8, 0), ((0,), .42, -2.6), ((1,), .42, 2.4)):
            am = 1 + .22 * np.sin(TAU * r.uniform(.15, .7) * t + r.uniform(0, TAU))
            v = g * a * am * np.sin(TAU * f * ratio * 2 ** ((d + r.normal(0, .5)) / 1200) * t + r.uniform(0, TAU))
            for c in chans:
                out[c] += v
    for c in range(2):
        b, d = signal.iirpeak(min(f * 2, 15000), 35, fs=SR)
        out[c] += signal.lfilter(b, d, white(n, int(m) * 2 + c)) * .5
    return out * e * .22 * vel


@functools.lru_cache(200)
def bell(f, dur=4.0, vel=1.0, crack=0.0, seed=0):
    """Church-bell modal bank (hum, prime, tierce, quint, nominal...)."""
    n = secs(dur)
    t = tt(n)
    r = rng(400 + seed)
    out = np.zeros((2, n))
    for ratio, a, k in [(.5, .55, 1), (1, .8, .7), (1.183, .55, .55), (1.506, .30, .42), (2, .9, .38), (2.514, .3, .25),
                        (2.662, .28, .22), (3.011, .35, .2), (4.166, .30, .13), (5.43, .2, .09), (6.79, .14, .06), (8.21, .10, .045)]:
        if f * ratio > 16000:
            continue
        ph = r.uniform(0, .5)
        for c in range(2):
            dd = (1 if c else -1) * r.uniform(.5, 1) * (2.0 + crack * 8)
            s = CORE * np.sin(TAU * f * ratio * t + ph) + SIDE * np.sin(TAU * f * ratio * 2 ** (dd / 1200) * t + ph)
            if crack:
                s = s + crack * .5 * np.sin(TAU * f * ratio * (1 + .017 * r.uniform(.5, 1.5)) * t)
            out[c] += a * s * np.exp(-t / (dur * .42 * k))
    ck = bp(white(secs(.03), 5), 800, 5000) * exp_env(secs(.03), .006, .0004)
    out[:, :len(ck)] += ck * .3
    return fade(out, .0008, dur * .3) * .28 * vel


# ---------------------------------------------------------------- percussion
@functools.lru_cache(500)
def kick(vel=1.0, f1=47, punch=1.0, dec=.16):
    n = secs(dec * 2.6)
    s = sine(f1 + 190 * punch * np.exp(-tt(n) / .011) + 45 * np.exp(-tt(n) / .05), n) * exp_env(n, dec, .0006)
    ck = hp(white(secs(.008), 2), 2200) * exp_env(secs(.008), .0016, .0002)
    s[:len(ck)] += ck * .22
    return pan(fade(drive(s, 1.9), 0, .05) * .85 * vel, 0)


@functools.lru_cache(500)
def taiko(vel=1.0, f=62, dec=.42, seed=0):
    n = secs(dec * 3)
    t = tt(n)
    s = sine(f * (1 + .55 * np.exp(-t / .022)), n) * np.exp(-t / dec)
    for ratio, a, k in [(1.59, .45, .5), (2.14, .32, .34), (2.65, .22, .26), (3.16, .14, .2), (4.06, .08, .14)]:
        s += a * sine(f * ratio * (1 + .25 * np.exp(-t / .02)), n, ratio) * np.exp(-t / (dec * k))
    sk = lp(white(n, 50 + seed), 1400 + 2600 * vel, 2) * np.exp(-t / .016)
    st = bp(white(n, 60 + seed), 1500, 5500) * np.exp(-t / .004)
    s = s + sk * .5 * vel + st * .35 * vel
    return pan(fade(drive(s * .8, 1.6), .0005, dec * .8) * .62 * vel, 0)


@functools.lru_cache(500)
def snare(vel=1.0, dec=.11, tone=1.0, seed=0):
    n = secs(dec * 3.2)
    t = tt(n)
    b = sine(178 * (1 + .5 * np.exp(-t / .012)), n) * np.exp(-t / .055) + .5 * sine(331, n) * np.exp(-t / .035)
    out = np.zeros((2, n))
    for c in range(2):
        w = white(n, 70 + seed + c)
        out[c] = b * .75 * tone + bp(w, 1400, 9500) * np.exp(-t / dec) * .55 + hp(w, 5000) * np.exp(-t / .012) * .4
    return fade(drive(out, 1.4), .0004, .04) * .45 * vel


@functools.lru_cache(500)
def clap(vel=1.0, seed=0):
    n = secs(.26)
    out = np.zeros((2, n))
    for c in range(2):
        e = np.zeros(n)
        for d, a in ((0, .7), (.010 + .001 * c, .8), (.021, .9), (.030, 1)):
            i = secs(d)
            e[i:] = np.maximum(e[i:], a * np.exp(-tt(n - i) / (.006 if d < .03 else .06)))
        out[c] = bp(white(n, 80 + seed + c), 900, 5500) * e
    return fade(out, .0005, .05) * .42 * vel


@functools.lru_cache(500)
def hat(vel=1.0, dec=.022, seed=0):
    n = secs(dec * 6 + .01)
    t = tt(n)
    r = rng(90 + seed)
    m = sum(np.sin(TAU * f * t + r.uniform(0, TAU)) for f in (5321, 6433, 7919, 8867, 10391, 12203)) * .28
    out = np.stack([hp(white(n, 95 + seed * 2 + c) * .7 + m, 6500, 3) for c in range(2)])
    return fade(out * exp_env(n, dec, .0004), 0, .01) * .20 * vel


@functools.lru_cache(500)
def crash(vel=1.0, dec=1.1, seed=0):
    n = secs(dec * 3)
    t = tt(n)
    r = rng(110 + seed)
    m = sum(np.sin(TAU * r.uniform(2800, 11000) * t + r.uniform(0, TAU)) * np.exp(-t / (dec * r.uniform(.3, .9))) for _ in range(26)) * .09
    out = np.stack([hp(white(n, 115 + seed * 2 + c), 3200, 2) * np.exp(-t / (dec * .6)) + m for c in range(2)])
    return fade(out, .001, dec) * .18 * vel


@functools.lru_cache(500)
def tick(vel=1.0, tock=False):
    """Escapement click of the clockwork lamplighters."""
    n = secs(.07)
    t = tt(n)
    k = .80 if tock else 1.0
    s = sum(a * np.sin(TAU * f * k * t) * np.exp(-t / d) for f, a, d in
            ((1870, .8, .012), (2890, .7, .009), (4310, .5, .007), (6240, .35, .004), (640, .4, .010)))
    s += hp(white(n, 7), 3000) * np.exp(-t / .0015) * .5
    return pan(fade(s, .0003, .02) * .22 * vel, 0)


@functools.lru_cache(4000)
def marimba(m, vel=1.0, dec=None):
    """Rosewood bar over a tube: tuned 1:4 partial, a dull 1:9.2 knock and a soft mallet."""
    f = mtof(m)
    dec = dec or np.clip(.34 * (261 / f) ** .6, .07, .6)
    n = secs(dec * 4.5)
    t = tt(n)
    s = np.sin(TAU * f * t) * np.exp(-t / dec)
    for ratio, a, k in ((3.99, .30, .24), (9.2, .13, .08)):
        if f * ratio < 16000:
            s += a * vel * np.sin(TAU * f * ratio * t) * np.exp(-t / (dec * k))
    th = bp(white(secs(.015), int(m) + 3), 400, 3200) * exp_env(secs(.015), .003, .0003)
    s[:len(th)] += th * .22
    return pan(fade(s, .0008, dec) * .5 * vel, 0)


@functools.lru_cache(500)
def woodblock(vel=1.0, f=920):
    n = secs(.11)
    t = tt(n)
    s = sum(a * np.sin(TAU * f * r * t) * np.exp(-t / d) for r, a, d in ((1, 1, .017), (1.52, .55, .011), (2.74, .3, .006)))
    s += bp(white(n, 171), 900, 5000) * np.exp(-t / .002) * .35
    return pan(fade(s, .0004, .03) * .4 * vel, 0)


@functools.lru_cache(500)
def cog(vel=1.0, f=640, dec=.06):
    """Brass gear tooth: a clanking plate with inharmonic modes."""
    n = secs(dec * 5)
    t = tt(n)
    s = sum(a * np.sin(TAU * f * r * t + r) * np.exp(-t / (dec * d)) for r, a, d in
            ((.42, .5, .7), (1, 1, 1), (1.71, .8, .8), (2.63, .55, .55), (3.9, .35, .35), (5.6, .2, .2)))
    s += hp(white(n, 173), 2500) * np.exp(-t / .002) * .5
    return pan(fade(s, .0004, dec * 1.5) * .26 * vel, 0)


@functools.lru_cache(500)
def shaker(vel=1.0, seed=0):
    n = secs(.09)
    e = np.sin(np.pi * np.clip(tt(n) / .09, 0, 1)) ** 2 * np.exp(-tt(n) / .04)
    return np.stack([bp(white(n, 140 + seed * 2 + c), 4500, 12000) * e for c in range(2)]) * .22 * vel


@functools.lru_cache(100)
def riser(dur, vel=1.0, f0=300, f1=7000, seed=0):
    n = secs(dur)
    e = (np.arange(n) / n) ** 2.4
    out = np.stack([svf_bp(white(n, 150 + seed * 2 + c), geom(f0, f1, n), 1.4) for c in range(2)])
    return fade(out * e, .01, .02) * .35 * vel


@functools.lru_cache(100)
def boom(vel=1.0, f=36, dec=.9):
    n = secs(dec * 3)
    s = sine(f + 55 * np.exp(-tt(n) / .06), n) * exp_env(n, dec, .002)
    s += lp(white(n, 9), 300) * np.exp(-tt(n) / .2) * .5
    return pan(fade(drive(s, 1.7), 0, dec) * .75 * vel, 0)


# ---------------------------------------------------------------- notation
PCS = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def note(s):
    m = re.match(r"([A-G])([#b]?)(-?\d)$", s)
    return 12 * (int(m[3]) + 1) + PCS[m[1]] + {"#": 1, "b": -1, "": 0}[m[2]]


def tune(text, beats_per_bar=4):
    """'A4:.5 D5:1 r:2 | ...' -> [(beat, midi, beats)], bars are checked."""
    out = []
    for b, bar in enumerate(text.split("|")):
        pos = 0.0
        for tok in bar.split():
            nm, d = tok.split(":")
            if nm != "r":
                out.append((b * beats_per_bar + pos, note(nm), float(d)))
            pos += float(d)
        assert abs(pos - beats_per_bar) < 1e-6, f"bar {b}: {bar} = {pos}"
    return out


QUAL = {"": (0, 4, 7), "m": (0, 3, 7), "m7": (0, 3, 7, 10), "m9": (0, 3, 7, 10, 14), "maj7": (0, 4, 7, 11), "7": (0, 4, 7, 10),
        "7sus": (0, 5, 7, 10), "add9": (0, 4, 7, 14), "madd9": (0, 3, 7, 14), "7b9": (0, 4, 7, 10, 13), "dim7": (0, 3, 6, 9),
        "5": (0, 7), "maj9": (0, 4, 7, 11, 14)}


def chord(s):
    """'Bbmaj7/D' -> (bass pitch class, root pitch class, pitch classes)."""
    m = re.match(r"([A-G][#b]?)([^/]*)(?:/([A-G][#b]?))?$", s)

    def pc(x):
        return (PCS[x[0]] + {"#": 1, "b": -1}.get(x[1:], 0)) % 12
    root = pc(m[1])
    return pc(m[3]) if m[3] else root, root, [(root + i) % 12 for i in QUAL[m[2]]]


def lead_voices(chords, lo=53, hi=74, k=4):
    """Voice-lead chord pitch classes with minimal total motion inside [lo, hi]."""
    prev, out = None, []
    for name in chords:
        _, root, pcs = chord(name)
        pcs = list(pcs)
        if len(pcs) > k:
            pcs.remove(root)
            pcs = pcs[:k]
        best = None
        opts = [[m for m in range(lo, hi + 1) if m % 12 == p] for p in pcs]
        opts += [[m for m in range(lo, hi + 1) if m % 12 in pcs]] * (k - len(pcs))
        for combo in np.array(np.meshgrid(*opts)).T.reshape(-1, k):
            c = sorted(combo)
            gaps = np.diff(c)
            if min(gaps) == 0 or (min(gaps) == 1 and c[1] - c[0] == 1):
                continue
            cost = abs(np.mean(c) - (lo + hi) / 2) * .8 + max(gaps) * .3 + (3 if min(gaps) == 1 else 0)
            if prev is not None:
                cost += np.sum(np.abs(np.array(c) - prev))
            if best is None or cost < best[0]:
                best = (cost, c)
        prev = np.array(best[1])
        out.append([int(x) for x in best[1]])
    return out


def bass_note(name, lo=33):
    b = chord(name)[0]
    return lo + (b - lo) % 12


# ---------------------------------------------------------------- mixer
def active_loudness(x):
    """K-weighted level averaged over the 0.4 s blocks within 14 dB of the loudest one."""
    y = shelf(hp(x, 60, 1), 1500, 4)
    h = secs(.4)
    p = np.array([np.mean(y[:, i:i + h] ** 2) for i in range(0, max(1, y.shape[1] - h + 1), h)])
    return 10 * np.log10(np.mean(p[p > p.max() * db(-28)]) + 1e-12)


WET = 3.0  # global reverb trim in dB


class Song:
    """Circular multi-bus mixer. Every note tail and reverb tail wraps modulo the loop length."""

    def __init__(self, bpm, beats, loop=True):
        self.spb = 60 * SR / bpm
        self.n = int(round(self.spb * beats))
        self.loop = loop
        self.bus = {}

    def add(self, bus, sig, beat, gain=1.0, p=0.0, late=0.0):
        b = self.bus.setdefault(bus, np.zeros((2, self.n)))
        if sig.ndim == 1 or p:
            sig = pan(sig, p)
        i = int(round(beat * self.spb)) + secs(late)
        if self.loop:
            i %= self.n
        pos = 0
        m = sig.shape[-1]
        while pos < m and i < self.n:
            k = min(m - pos, self.n - i)
            b[:, i:i + k] += sig[:, pos:pos + k] * gain
            pos += k
            i = 0 if self.loop else self.n

    def fx(self, bus, fn):
        self.bus[bus] = circ(fn, self.bus[bus]) if self.loop else fn(self.bus[bus])

    def duck(self, buses, beats, depth=.4, rel=.16):
        g = np.ones(self.n)
        n = secs(rel * 3)
        shape = 1 - depth * np.exp(-tt(n) / rel) * np.minimum(tt(n) / .004, 1)
        for b in beats:
            i = (int(round(b * self.spb)) + np.arange(n)) % self.n
            g[i] = np.minimum(g[i], shape)
        for k in buses:
            if k in self.bus:
                self.bus[k] = self.bus[k] * g

    def render(self, targets, sends, irs):
        """targets: bus -> loudness (dB, K-weighted, while playing). sends: reverb -> {bus: dB re. dry}. irs: reverb -> IR."""
        levels = {k: targets[k] - active_loudness(x) for k, x in self.bus.items()}
        self.levels = levels
        out = np.zeros((2, self.n))
        for k, x in self.bus.items():
            out += x * db(levels.get(k, 0))
        for r, s in sends.items():
            w = np.zeros((2, self.n))
            for k, g in s.items():
                if k in self.bus:
                    w += self.bus[k] * db(levels.get(k, 0) + g + WET)
            ir = irs[r]
            if self.loop:
                out += reverb_circ(w, ir)
            else:
                out += np.stack([signal.fftconvolve(w[c], ir[c])[:self.n] for c in range(2)])
        return out


def compress(x, thr=-16, ratio=2.2, att=.012, rel=.18, makeup=0):
    lev = 10 * np.log10(np.maximum(ndimage.uniform_filter1d(np.mean(x ** 2, axis=0), secs(.008), mode="wrap"), 1e-10))
    g = _comp_gain(lev, thr, ratio, 1 - np.exp(-1 / (att * SR)), 1 - np.exp(-1 / (rel * SR)))
    return x * db(g + makeup)


def limit(x, ceil_db=-1.5, look=.004, rel=.06):
    """Look-ahead limiter; all smoothing is circular so loops stay seamless."""
    c = db(ceil_db)
    pk = np.max(np.abs(np.atleast_2d(x)), axis=0)
    g = np.minimum(1, c / np.maximum(pk, 1e-9))
    w = secs(look) | 1
    g = ndimage.minimum_filter1d(g, w * 2 + 1, mode="wrap")
    slow = ndimage.minimum_filter1d(g, secs(rel), mode="wrap")
    slow = ndimage.uniform_filter1d(slow, secs(rel), mode="wrap")
    g = np.minimum(ndimage.uniform_filter1d(g, w, mode="wrap"), slow * .3 + .7 * ndimage.uniform_filter1d(g, w, mode="wrap"))
    return x * g


def rms_db(x):
    return 20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-12)


def master(x, target_rms=-17, ceil=-1.5, loop=True, low=0, high=0, wid=1.1, sat=.6):
    def eq(y):
        y = hp(y, 28, 2)
        if low:
            y = shelf(y, 110, low, False)
        if high:
            y = shelf(y, 4200, high, True)
        return y
    x = circ(eq, x) if loop else eq(x)
    lowb = circ(lambda y: lp(y, 130, 2), x) if loop else lp(x, 130, 2)
    x = width(x - lowb, wid) + np.mean(lowb, axis=0)
    x = x * db(-17 - rms_db(x))
    comp = functools.partial(compress, thr=-17, ratio=1.9)
    x = circ(comp, x) if loop else comp(x)
    x = x * db(-15 - rms_db(x))
    if sat:
        x = drive(x, sat)
    x = x * db(target_rms - rms_db(x))
    x = limit(x, ceil)
    return x - np.mean(x, axis=1, keepdims=True)
