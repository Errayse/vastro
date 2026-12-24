"""VASTRO sound effects. Each function returns mono audio; loops are periodic over their exact length."""
import sys

import numpy as np
from scipy import signal

import synth as S
from synth import (SR, TAU, bp, curve, drive, exp_env, fade, geom, hp, lp, mix, mtof, note, rng, saw, secs, sine, svf_bp, svf_hp, svf_lp,
                   sweep, tt, verb_mono, white)

SFX, LOOPS, GAIN = {}, set(), {}


def sfx(gain=.7, loop=False):
    def deco(fn):
        name = fn.__name__.rstrip("_")
        SFX[name] = fn
        GAIN[name] = gain
        if loop:
            LOOPS.add(name)
        return fn
    return deco


def mono(x):
    return x.mean(0) if x.ndim == 2 else x


# ---------------------------------------------------------------- building blocks
def click(amp=1.0, f=3500, tau=.0012, seed=1):
    n = secs(tau * 8)
    return amp * (hp(white(n, seed), f, 2) * .45 + sine(sweep(f * 1.6, f * .3, n, tau), n, 1.2) * .6) * exp_env(n, tau, .0001)


def thump(f0, f1, dur, bend=.018, tau=None, amp=1.0):
    n = secs(dur)
    return amp * sine(sweep(f0, f1, n, bend), n) * exp_env(n, tau or dur / 4, .0006)


def noise(dur, lo, hi, tau, seed=2, attack=.0005, amp=1.0):
    n = secs(dur)
    return amp * bp(white(n, seed), lo, hi) * exp_env(n, tau, attack)


def noise_sweep(dur, f0, f1, q=1.2, seed=3, amp=1.0):
    n = secs(dur)
    return amp * svf_bp(white(n, seed), geom(f0, f1, n), q)


def modal(freqs, amps, taus, dur, seed=0, bend=0.0):
    n = secs(dur)
    t = tt(n)
    r = rng(seed)
    w = 1 + bend * np.exp(-t / .02)
    out = np.zeros(n)
    for f, a, k in zip(freqs, amps, taus):
        if f < 18000:
            out += a * np.sin(TAU * np.cumsum(f * w) / SR + r.uniform(0, 1.2)) * np.exp(-t / k)
    out[:secs(.0004)] *= np.linspace(0, 1, secs(.0004))
    return fade(out, 0, dur * .3)


def ping(f, dur=.4, amp=1.0, seed=0, bright=1.0):
    """Small struck glass: inharmonic wine-glass modes (n^2-like spacing)."""
    return modal([f, f * 2.32, f * 4.25, f * 6.63, f * 9.38], [amp, .5 * amp * bright, .32 * amp * bright, .2 * amp * bright, .1 * amp * bright],
                 [dur * .28, dur * .17, dur * .10, dur * .06, dur * .035], dur, seed)


def shatter(dur, count, lo=2200, hi=9000, seed=5, tau=.10, grain=.06):
    """Cloud of tiny glass shards with falling density."""
    r = rng(seed)
    out = np.zeros(secs(dur + grain * 1.5))
    for _ in range(count):
        at = min(r.exponential(tau), dur * .95)
        f = lo * (hi / lo) ** r.uniform()
        g = ping(f, grain * r.uniform(.6, 1.6), r.uniform(.25, 1) * np.exp(-at / (tau * 2.2)), int(r.integers(1e6)))
        i = secs(at)
        k = min(len(g), len(out) - i)
        out[i:i + k] += g[:k]
    return out / (np.max(np.abs(out)) + 1e-9)


def bellnote(nm, vel=1.0, dec=.5):
    return mono(S.celesta(note(nm) if isinstance(nm, str) else nm, vel, dec))


def boxnote(nm, vel=1.0):
    return mono(S.musicbox(note(nm) if isinstance(nm, str) else nm, vel))


def run(names, step, fn=bellnote, accel=1.0, **kw):
    out, t, d = [], 0.0, step
    for nm in names.split():
        out.append((fn(nm, **kw), t))
        t += d
        d *= accel
    return mix(*out)


def warm_chord(names, dur, att=.05, vel=1.0, rel=.6, vowel="ah"):
    parts = []
    for nm in names.split():
        m = note(nm)
        parts += [mono(S.choir(m, dur, vel, vowel, att, rel)) * .8, mono(S.glass(m, dur, vel, att, rel)) * .9]
    return mix(*parts)


def gunbody(crack_f, body_lo, body_hi, tau, f0, f1, seed, sat=2.2):
    return drive(mix(click(1.1, 3000, .0014, seed), noise(tau * 6, body_lo, body_hi, tau, seed, .0003, 1.0) * .8,
                     noise(.03, crack_f, crack_f * 3, .006, seed + 1, .0002) * .9, thump(f0, f1, tau * 5 + .05, .014, tau * 1.3 + .015, 1.2)) * .8, sat)


# ---------------------------------------------------------------- weapons
@sfx(.62)
def shot_revolver():
    x = gunbody(2600, 260, 3400, .045, 330, 62, 11, 2.6)
    ring = modal([1240, 2130, 3370, 5210], [.10, .09, .06, .04], [.07, .05, .04, .03], .3, 4)
    x = mix(x, ring, (noise(.35, 180, 1500, .10, 12) * .16, .012))
    return verb_mono(x, .20, .45, 5000, 5, tail=.28)


@sfx(.42)
def shot_smg():
    x = mix(click(1.0, 4200, .0009, 21), noise(.10, 700, 5200, .016, 22, .0002), thump(420, 110, .09, .008, .020, 1.1),
            modal([2300, 3900], [.12, .1], [.015, .01], .06, 2))
    return fade(drive(x * .8, 2.4)[:secs(.125)], 0, .04)


@sfx(.72)
def shot_shotgun():
    x = gunbody(1900, 130, 2600, .075, 240, 44, 31, 3.2)
    x = mix(x, (noise(.2, 900, 5000, .03, 33) * .5, .007), (noise(.5, 90, 900, .16, 34) * .35, .01), (click(.35, 2500, .002, 35), .013))
    return verb_mono(drive(x, 1.5), .24, .6, 4500, 6, tail=.38)


@sfx(.75)
def shot_rail():
    n = secs(.55)
    beam = saw(geom(2400, 90, n), n) + saw(geom(2436, 90.5, n), n, .4)
    beam = svf_lp(beam, geom(11000, 350, n), 1.4) * exp_env(n, .13, .0004)
    fm = np.sin(TAU * np.cumsum(geom(5200, 420, n)) / SR + 3.5 * np.exp(-tt(n) / .08) * sine(geom(1900, 160, n), n)) * exp_env(n, .10, .0004)
    x = mix(click(1.3, 3800, .0018, 41), beam * .55, fm * .45, thump(300, 38, .5, .03, .13, 1.3), noise(.3, 2200, 11000, .035, 42) * .7,
            (shatter(.4, 26, 3000, 11000, 43, .12) * .16, .02))
    return verb_mono(drive(x * .75, 2.4), .3, .8, 8000, 7, tail=.55)


@sfx(.45)
def rail_charge():
    n = secs(.7)
    e = (np.arange(n) / n) ** 1.3
    f = geom(180, 1480, n)
    x = svf_lp(saw(f, n) + saw(f * 1.006, n, .3) + .7 * saw(f * 1.5, n, .6), f * 2.5 + 300, 2.0)
    trem = .72 + .28 * np.sin(TAU * np.cumsum(geom(9, 46, n)) / SR)
    x = x * trem * .35 + sine(f * 2, n) * .22 + noise_sweep(.7, 900, 9000, 2, 45) * .28
    return fade(drive(x * e, 1.4), .004, .012)


@sfx(.68)
def shot_launcher():
    n = secs(.4)
    tube = svf_bp(white(n, 51), sweep(900, 190, n, .05), 2.2) * exp_env(n, .07)
    x = mix(click(.6, 1800, .002, 52), thump(210, 52, .4, .03, .09, 1.4), tube * 1.1, modal([310, 505, 840], [.3, .2, .12], [.06, .05, .03], .3, 5),
            (noise_sweep(.35, 2500, 500, .9, 53) * exp_env(secs(.35), .10, .02) * .25, .02))
    return verb_mono(drive(x * .8, 2), .22, .5, 4000, 8, tail=.3)


@sfx(.5)
def shot_tesla():
    n = secs(.2)
    r = rng(61)
    gate = np.repeat(r.choice([.15, .5, 1.0], n // 90 + 1), 90)[:n]
    gate = lp(gate, 1500, 1)
    f = 900 * 2 ** (np.repeat(r.uniform(-1.2, 1.4, n // 260 + 1), 260)[:n])
    x = svf_bp(saw(f, n), sweep(6500, 1600, n, .05), 1.6) * gate * 1.4 + hp(white(n, 62), 3500) * gate * .5
    x = mix(click(1, 5000, .001, 63), x * exp_env(n, .055, .0003), thump(520, 130, .12, .012, .025, .8))
    return verb_mono(drive(x, 2.0), .15, .3, 9000, 9, tail=.12)


def latch(f, seed, amp=1.0):
    return mix(click(amp * .7, 3500, .0009, seed), modal([f, f * 1.71, f * 2.63, f * 3.9, f * .42], [amp * .5, amp * .4, amp * .28, amp * .16, amp * .5],
                                                       [.022, .016, .011, .007, .018], .12, seed))


@sfx(.45)
def reload_start():
    slide = noise(.12, 1200, 6500, .05, 71, .03) * .22
    return verb_mono(mix(latch(1350, 72, .8), (slide, .05), (latch(980, 73, 1.0), .15), (thump(180, 90, .08, .01, .02, .5), .15)), .12, .3, tail=.12)


@sfx(.5)
def reload_end():
    return verb_mono(mix(latch(1120, 75, .7), (noise(.07, 1500, 7000, .02, 76, .01) * .2, .03), (latch(1680, 77, 1.1), .085),
                         (thump(230, 85, .1, .01, .025, .8), .085), (ping(3520, .25, .12, 3), .09)), .12, .3, tail=.14)


@sfx(.4)
def empty_click():
    return mix(latch(2100, 78, .8), (latch(1500, 79, .35), .035))


@sfx(.42)
def weapon_swap():
    w = noise_sweep(.18, 700, 3800, 1.3, 81) * np.sin(np.pi * np.linspace(0, 1, secs(.18))) ** 1.5
    return verb_mono(mix(w * .7, (latch(1250, 82, .9), .12), (latch(1900, 83, .5), .165)), .12, .3, tail=.1)


# ---------------------------------------------------------------- impacts
@sfx(.78)
def explosion():
    n = secs(1.0)
    rum = svf_lp(white(n, 91), sweep(5200, 160, n, .12), .8) * exp_env(n, .22, .001)
    x = mix(click(1.2, 2200, .003, 92), rum * 1.3, thump(170, 36, .9, .05, .22, 1.7), (noise(.4, 700, 4500, .07, 93) * .35, .02),
            (shatter(.7, 22, 900, 5000, 94, .2, .05) * .10, .06))
    return verb_mono(drive(x * .7, 3), .28, 1.0, 3500, 10, tail=.5)


@sfx(.9)
def explosion_big():
    n = secs(1.9)
    rum = svf_lp(white(n, 101), sweep(6500, 110, n, .2), .8) * exp_env(n, .42, .001)
    crackle = hp(white(n, 102), 1200) * (white(n, 103) > 2.6) * exp_env(n, .5, .02)
    x = mix(click(1.3, 1800, .004, 104), rum * 1.5, thump(140, 27, 1.8, .09, .45, 2.0), (thump(90, 32, 1.0, .06, .25, .8), .09),
            (noise(.7, 400, 3200, .16, 105) * .5, .05), lp(crackle, 6000) * .5, (shatter(1.2, 40, 1200, 7000, 106, .35, .08) * .12, .1))
    return verb_mono(drive(x * .7, 3.2), .34, 1.8, 3200, 11, tail=1.0)


@sfx(.4)
def hit():
    return mix(click(1, 4500, .0008, 111), modal([2850, 4700, 1500], [.4, .25, .3], [.009, .006, .008], .05, 1), thump(700, 260, .04, .006, .008, .4))


@sfx(.5)
def hit_crit():
    return verb_mono(mix(click(.7, 5000, .001, 112), ping(note_hz("A6"), .38, .7, 1), (ping(note_hz("E7"), .34, .55, 2), .018), thump(600, 210, .05, .008, .012, .5)),
                     .14, .35, 12000, 12, tail=.12)


def note_hz(nm):
    return float(mtof(note(nm)))


@sfx(.55)
def kill():
    crunch = shatter(.26, 46, 1700, 9500, 121, .035, .05)
    pop = thump(620, 118, .14, .016, .035, 1.25)
    x = mix(click(1.0, 3600, .0012, 122), pop, crunch * .75, (ping(note_hz("D7"), .45, .30, 4), .03), (ping(note_hz("A7"), .4, .16, 5), .055),
            noise(.08, 900, 5000, .016, 123) * .5)
    return verb_mono(drive(x * .8, 1.7), .18, .5, 12000, 13, tail=.2)


# ---------------------------------------------------------------- movement
def whoosh(dur, pts, q=1.0, seed=5, peak=.3, tonal=0.0):
    n = secs(dur)
    f = np.exp(curve([(t * dur, np.log(v)) for t, v in pts], n))
    u = np.arange(n) / n
    rise, fall = np.clip(u / peak, 0, 1), np.clip((u - peak) / (1 - peak), 0, 1)
    e = np.sin(np.pi / 2 * rise) ** 1.6 * np.cos(np.pi / 2 * fall) ** 1.8
    x = svf_bp(white(n, seed), f, q) + .5 * svf_bp(white(n, seed + 1), f * 2.1, q * 1.4) + .35 * svf_lp(white(n, seed + 2), f * .5, .7)
    if tonal:
        x = x + tonal * sine(f * .5, n)
    return x * e


@sfx(.5)
def dash():
    x = whoosh(.36, [(0, 500), (.22, 3400), (1, 380)], 1.1, 131, .16, .25)
    return verb_mono(mix(x, thump(190, 70, .12, .02, .03, .6), click(.2, 2500, .002, 132)), .15, .4, tail=.12)


@sfx(.35)
def jump():
    return mix(whoosh(.2, [(0, 420), (1, 1500)], 1.2, 141, .15, .3), thump(150, 240, .1, .03, .03, .5), click(.15, 1800, .002, 142))


@sfx(.4)
def jump_double():
    x = mix(whoosh(.32, [(0, 900), (.5, 3800), (1, 5200)], 1.3, 143, .2, .12) * .9, bellnote("A5", .35, .14) * .5, (bellnote("E6", .35, .16) * .5, .045))
    return verb_mono(x, .2, .5, 12000, 14, tail=.14)


@sfx(.45)
def land():
    x = mix(thump(165, 58, .2, .015, .045, 1.2), noise(.12, 180, 1900, .022, 151) * .6, click(.25, 1600, .002, 152), (noise(.1, 1500, 5000, .02, 153) * .14, .012))
    return drive(x * .8, 1.7)


@sfx(.35, True)
def slide_loop():
    n = SR
    t = tt(n)
    x = S.periodic_noise(n, 350, 1800, 161, -.4) * (1 + .22 * np.sin(TAU * 7 * t) + .12 * np.sin(TAU * 13 * t + 1))
    x += .35 * S.periodic_noise(n, 2500, 7000, 162, -.5) * (1 + .4 * np.sin(TAU * 11 * t + 2)) + .5 * S.periodic_noise(n, 80, 220, 163)
    return x * .2


@sfx(.5)
def grapple_fire():
    n = secs(.32)
    zip_ = svf_bp(saw(geom(260, 1500, n), n), geom(900, 5200, n), 2.5) * exp_env(n, .11, .002)
    ratchet = mix(*[(latch(2300 + 90 * i, 170 + i, .28), .02 + i * .024) for i in range(9)])
    return verb_mono(drive(mix(click(1, 3000, .0014, 171), thump(300, 95, .12, .012, .03, .9), zip_ * .6, ratchet,
                               noise_sweep(.3, 1200, 6500, 1.2, 172) * exp_env(secs(.3), .1, .01) * .35), 1.5), .12, .35, tail=.12)


@sfx(.55)
def grapple_attach():
    x = mix(click(1, 3200, .001, 175), modal([870, 1490, 2390, 3610, 5230], [.5, .45, .35, .22, .12], [.10, .08, .055, .035, .02], .4, 7), thump(260, 80, .14, .01, .035, 1.1),
            (mono(S.pluck(50, .5, 1, .7)) * .5, .012))
    return verb_mono(drive(x * .8, 1.6), .16, .45, tail=.16)


@sfx(.6)
def jumppad():
    n = secs(.5)
    b = sine(110 + 420 * (1 - np.exp(-tt(n) / .12)) + 24 * np.sin(TAU * 17 * tt(n)) * np.exp(-tt(n) / .1), n) * exp_env(n, .13, .002)
    x = mix(b, thump(210, 60, .2, .015, .05, 1.1), whoosh(.45, [(0, 500), (1, 4200)], 1.2, 181, .2) * .55, (run("D5 A5 D6", .04, dec=.25) * .55, .02))
    return verb_mono(drive(x * .8, 1.5), .2, .6, 10000, 15, tail=.25)


def footstep(seed, f):
    x = mix(thump(f * 1.9, f, .09, .010, .020, .9), noise(.07, 350, 2400, .012, seed) * .7, (noise(.06, 1600, 6000, .010, seed + 1) * .22, .018),
            click(.18, 2200, .0012, seed + 2), modal([f * 6.1, f * 9.7], [.10, .07], [.02, .014], .08, seed))
    return drive(x * .8, 1.3)


@sfx(.22)
def footstep_1():
    return footstep(191, 92)


@sfx(.22)
def footstep_2():
    return footstep(195, 84)


@sfx(.22)
def footstep_3():
    return footstep(199, 101)


# ---------------------------------------------------------------- spells
@sfx(.62)
def spell_fire():
    n = secs(.75)
    fl = lp(np.abs(white(n, 201)), 22, 2)
    fl = .4 + fl / fl.max()
    roar = svf_lp(white(n, 202), 300 + 3600 * np.exp(-tt(n) / .16), 1.0) * exp_env(n, .2, .012) * fl
    x = mix(roar * 1.6, thump(150, 48, .5, .05, .12, 1.3), whoosh(.4, [(0, 400), (.3, 2600), (1, 700)], .9, 203, .15) * .6, hp(white(n, 204), 1800) * (white(n, 205) > 2.7) * exp_env(n, .25) * .5,
            click(.4, 2000, .003, 206))
    return verb_mono(drive(x * .8, 2), .2, .7, 5000, 16, tail=.3)


@sfx(.55)
def spell_frost():
    sh = shatter(.6, 60, 2600, 10500, 211, .16, .11)
    x = mix(sh * .6, noise_sweep(.5, 9000, 2400, 1.0, 212) * exp_env(secs(.5), .12, .004) * .45, thump(420, 120, .2, .03, .05, .7), run("A6 E6 D7 A7", .035, dec=.35) * .5,
            click(.5, 5000, .001, 213))
    return verb_mono(x, .3, .9, 14000, 17, tail=.4)


@sfx(.58)
def spell_chain():
    r = rng(221)
    parts = [(click(1, 4000, .0014, 222), 0), (thump(480, 85, .2, .015, .05, 1.0), 0)]
    for i, at in enumerate((0, .075, .14, .195)):
        n = secs(.13)
        f = 700 * 2 ** (np.repeat(r.uniform(-1, 2, n // 200 + 1), 200)[:n])
        z = svf_bp(saw(f, n), sweep(7000, 2000, n, .04), 1.4) + hp(white(n, 223 + i), 4000) * .5
        parts.append((z * exp_env(n, .034, .0004) * (1 - .16 * i), at))
        parts.append((click(.6 - .1 * i, 5000, .001, 230 + i), at))
    return verb_mono(drive(mix(*parts) * .8, 2.2), .26, .8, 11000, 18, tail=.35)


@sfx(.75)
def spell_well():
    n = secs(1.15)
    t = tt(n)
    f = 38 + 95 * np.exp(-t / .16)
    wob = 1 + .3 * np.sin(TAU * np.cumsum(5 + 8 * np.exp(-t / .3)) / SR)
    sub = (sine(f, n) + .45 * sine(f * 2, n) + .22 * sine(f * 3.01, n)) * exp_env(n, .36, .012) * wob
    suck = noise_sweep(.42, 3800, 160, 1.6, 241) * np.linspace(0, 1, secs(.42)) ** .6 * exp_env(secs(.42), .2, .03)
    x = mix(sub * 1.3, suck * .9, (mono(S.choir(38, .5, 1, "oo", .1, .5)) * 1.2, .05), click(.3, 1500, .003, 242))
    return verb_mono(drive(x * .8, 2), .28, 1.2, 4000, 19, tail=.4)


@sfx(.58)
def spell_dome():
    x = mix(warm_chord("D3 A3 D4 F#4 A4", .75, .09, 1, .7), run("D5 A5 D6 F#6", .06, dec=.6) * .35, thump(110, 55, .5, .05, .16, .55),
            whoosh(.6, [(0, 300), (1, 2500)], 1, 251, .35) * .22)
    return verb_mono(x, .3, 1.2, 9000, 20, tail=.4)


@sfx(.5)
def spell_swarm():
    r = rng(261)
    sc = [note(k) for k in "D6 F6 A6 C7 E7 A7 D7".split()]
    parts = [(bellnote(int(sc[r.integers(7)]), r.uniform(.25, .7), .14), i * .021 + r.uniform(0, .012)) for i in range(26)]
    n = secs(.6)
    buzz = svf_bp(saw(190 * (1 + .05 * sine(27, n)), n) + saw(203, n, .4), 2600 + 900 * sine(11, n), 2.5) * np.sin(np.pi * np.linspace(0, 1, n)) ** .8
    return verb_mono(mix(*parts, buzz * .35, whoosh(.55, [(0, 1200), (1, 5000)], 1.2, 262, .25) * .4), .28, .8, 14000, 21, tail=.3)


@sfx(.5)
def spell_ready():
    return verb_mono(mix(run("A5 E6", .07, dec=.4), (ping(note_hz("A7"), .4, .15, 6), .07)), .25, .7, 12000, 22, tail=.3)


@sfx(.72)
def reaction():
    n = secs(.8)
    sw = svf_lp(saw(geom(1600, 70, n), n) + saw(geom(1580, 70.6, n), n, .4), sweep(9000, 300, n, .1), 1.2) * exp_env(n, .13)
    x = mix(click(1.2, 3000, .002, 271), thump(260, 40, .7, .035, .17, 1.6), sw * .5, noise(.5, 500, 8000, .07, 272) * .8, (shatter(.5, 45, 1800, 10000, 273, .12, .08) * .5, .015),
            (run("D5 A5 E6 A6", .022, dec=.5) * .7, .02))
    return verb_mono(drive(x * .75, 2.3), .32, 1.1, 9000, 23, tail=.5)


# ---------------------------------------------------------------- player state
@sfx(.6)
def hurt():
    n = secs(.24)
    g = svf_bp(saw(sweep(210, 105, n, .06), n), 760, 1.6) * exp_env(n, .06, .002)
    x = mix(click(.8, 2200, .002, 281), thump(240, 68, .24, .02, .055, 1.4), noise(.15, 250, 2600, .028, 282) * .9, g * .7)
    return verb_mono(drive(x * .8, 2.4), .12, .3, 4000, 24, tail=.1)


@sfx(.65)
def shield_break():
    n = secs(.5)
    down = svf_lp(saw(geom(1300, 160, n), n), geom(5000, 500, n), 1.8) * exp_env(n, .13)
    x = mix(click(1.1, 4000, .0016, 291), shatter(.55, 80, 1500, 9500, 292, .10, .11), down * .35, thump(330, 70, .25, .02, .06, 1.1), noise(.2, 2500, 9000, .035, 293) * .6)
    return verb_mono(drive(x * .8, 1.6), .26, .8, 12000, 25, tail=.35)


@sfx(.5, True)
def low_health_loop():
    n = secs(1.2)
    out = np.zeros(n)
    for at, a in ((.02, 1.0), (.29, .72)):
        b = mix(thump(98, 44, .32, .03, .075, 1.3), noise(.1, 90, 420, .025, 301) * .5) * a
        i = secs(at)
        out[i:i + len(b)] += b
    return fade(drive(out * .8, 1.6), .002, .05)


@sfx(.65)
def downed():
    n = secs(1.1)
    f = geom(330, 73, n)
    fall = svf_lp(saw(f, n) + saw(f * 1.008, n, .5), geom(2600, 260, n), 1.2) * exp_env(n, .4, .01)
    x = mix(fall * .45, thump(130, 40, .7, .05, .2, 1.3), run("A5 E5 D5 A4", .15, boxnote, 1.15, vel=.8) * .9, noise(.3, 200, 1500, .06, 311) * .5)
    return verb_mono(drive(x * .8, 1.4), .3, 1.3, 6000, 26, tail=.5)


@sfx(.62)
def revived():
    x = mix(run("A4 D5 E5 A5", .085, accel=.95, dec=.6), (run("A5 D6 F#6 A6", .085, dec=.6) * .5, .045), (warm_chord("D4 F#4 A4 D5", .6, .15, .9, .7) * .6, .15),
            whoosh(.5, [(0, 400), (1, 4500)], 1, 321, .6) * .25, (thump(120, 60, .3, .03, .09, .7), .3))
    return verb_mono(x, .3, 1.2, 10000, 27, tail=.5)


@sfx(.5)
def heal():
    x = mix(run("D5 F#5 A5 D6", .06, dec=.45) * .8, warm_chord("D4 A4 F#5", .35, .08, .8, .45, "oo") * .6, whoosh(.4, [(0, 1200), (1, 5000)], 1.4, 331, .4) * .15)
    return verb_mono(x, .28, .9, 10000, 28, tail=.35)


@sfx(.35)
def pickup_spark():
    x = mix(ping(note_hz("D6"), .16, .55, 1, .6), (ping(note_hz("A6"), .22, .75, 2, .7), .028), click(.15, 5000, .0008, 341))
    return fade(x, 0, .06)


@sfx(.65)
def level_up():
    x = mix(run("A4 D5 E5 A5 D6", .075, dec=.7), (run("A5 D6 E6 A6 D7", .075, boxnote, vel=.6) * .6, .01), (warm_chord("D4 A4 D5 F#5 A5", .7, .06, 1, .9) * .7, .30),
            (thump(130, 55, .5, .04, .15, 1.0), .30), (shatter(.6, 24, 3500, 9000, 351, .25, .15) * .14, .32), whoosh(.34, [(0, 500), (1, 6000)], 1.2, 352, .9) * .3)
    return verb_mono(x, .32, 1.5, 11000, 29, tail=.7)


# ---------------------------------------------------------------- cards, shops, UI
@sfx(.5)
def card_open():
    x = mix(whoosh(.3, [(0, 700), (.5, 3000), (1, 1500)], 1.1, 361, .35) * .7, *[(latch(2600 + i * 180, 362 + i, .16), .05 + i * .035) for i in range(5)],
            (run("D5 A5 E6", .05, dec=.45) * .55, .08))
    return verb_mono(x, .25, .8, 11000, 30, tail=.3)


@sfx(.25)
def card_hover():
    return mix(ping(note_hz("E6"), .10, .5, 1, .5), noise(.05, 2500, 8000, .010, 371, .003) * .15)


@sfx(.5)
def card_pick():
    x = mix(latch(1500, 381, .5), thump(260, 110, .1, .012, .025, .6), (run("D5 A5 D6", .045, dec=.45) * .85, .008), (ping(note_hz("A7"), .3, .1, 2), .1))
    return verb_mono(x, .22, .7, 11000, 31, tail=.25)


@sfx(.7)
def card_legendary():
    n = secs(1.4)
    shim = mix(*[(ping(note_hz(k), .7, .16, i), .25 + i * .07) for i, k in enumerate("A6 D7 F#7 A7 E7 D7 F#7 A7 D8".split())])
    x = mix(thump(120, 42, .8, .05, .24, 1.2), (warm_chord("D3 A3 D4 F#4 A4 D5", .95, .05, 1, 1.0) * .75, .02), run("A4 D5 E5 A5 F#6 A6", .07, dec=.9) * .8, shim,
            mono(S.brass(50, .9, .9, .06)) * .7, mono(S.brass(57, .9, .8, .06)) * .5, whoosh(.5, [(0, 400), (1, 7000)], 1, 391, .5) * .3, hp(white(n, 392), 6000) * exp_env(n, .35, .02) * .06)
    return verb_mono(drive(x * .6, 1.2), .36, 2.0, 11000, 32, tail=.9)


@sfx(.6)
def chest_open():
    n = secs(.35)
    cr = svf_bp(saw(70 + 30 * np.sin(TAU * 3.1 * tt(n)) + 40 * np.linspace(0, 1, n), n), 900 + 700 * np.linspace(0, 1, n), 4) * np.sin(np.pi * np.linspace(0, 1, n))
    x = mix(latch(760, 401, 1), thump(170, 75, .15, .015, .04, .9), (cr * .35, .05), (run("A4 D5 F#5 A5 D6", .055, accel=.95, dec=.7) * .8, .3),
            (warm_chord("D4 A4 D5", .4, .1, .8, .6) * .5, .32), (shatter(.5, 18, 3500, 9000, 402, .2, .14) * .15, .34))
    return verb_mono(x, .3, 1.2, 10000, 33, tail=.5)


@sfx(.6)
def altar():
    x = mix(mono(S.bell(196.0, 2.0, 1.0, .1, 2)) * .9, warm_chord("D3 A3 E4 A4", .7, .2, .9, .8, "oh") * .7, (thump(95, 46, .5, .04, .15, .8), 0), (run("A5 E6", .18, dec=.8) * .3, .15))
    return verb_mono(x, .34, 1.8, 7000, 34, tail=.6)


@sfx(.5)
def buy():
    x = mix(*[(ping(f, .22, .5 - .05 * i, i), i * .042) for i, f in enumerate((2637, 3136, 3951))], (latch(1700, 411, .5), 0), (bellnote("D6", .7, .35) * .8, .10), (bellnote("A6", .6, .4) * .7, .15))
    return verb_mono(x, .2, .5, 12000, 35, tail=.2)


@sfx(.45)
def denied():
    n = secs(.11)

    def b(f):
        return svf_lp(S.square(f, n) + S.square(f * 1.012, n, .3), f * 5, 1.1) * fade(exp_env(n, .06, .003), 0, .03)
    return drive(mix(b(155), (b(116), .12), click(.2, 1500, .002, 421)) * .8, 1.4)


@sfx(.22)
def ui_hover():
    return mix(ping(note_hz("A6"), .05, .5, 1, .4), click(.18, 5000, .0006, 431))


@sfx(.35)
def ui_click():
    return mix(latch(1900, 432, .6), ping(note_hz("D6"), .12, .5, 1, .5), thump(320, 170, .05, .008, .012, .4))


@sfx(.35)
def ui_back():
    return mix(latch(1300, 433, .5), ping(note_hz("A5"), .10, .5, 1, .5), (ping(note_hz("D5"), .14, .55, 2, .5), .045))


@sfx(.5)
def ui_ready():
    return verb_mono(mix(latch(1600, 434, .5), run("D5 A5", .085, dec=.4), (ping(note_hz("D7"), .35, .15, 1), .09), (thump(180, 90, .12, .012, .03, .5), .085)), .22, .6, 10000, 36, tail=.25)


@sfx(.5)
def player_join():
    return verb_mono(mix(mono(S.bell(880, .9, .8, 0, 4)) * .7, (mono(S.bell(1174.7, .9, .8, 0, 5)) * .7, .13), whoosh(.3, [(0, 600), (1, 2600)], 1, 441, .5) * .2), .25, .8, 9000, 37, tail=.3)


# ---------------------------------------------------------------- beacons and world
@sfx(.62)
def beacon_start():
    n = secs(1.2)
    f = geom(73.4, 146.8, n)
    x = svf_lp(saw(f, n) + saw(f * 1.007, n, .4) + .6 * saw(f * 1.498, n, .7), geom(180, 2600, n), 1.4) * np.linspace(.15, 1, n) ** 1.2
    x = fade(x, .01, .18) * .4
    y = mix(latch(620, 451, 1), thump(130, 50, .4, .03, .1, 1.0), x, *[(latch(1500 + 60 * i, 452 + i, .3), .12 + .9 * (1 - .82 ** i)) for i in range(10)],
            (run("A4 D5 E5 A5", .1, dec=.7) * .55, .62))
    return verb_mono(drive(y * .8, 1.4), .28, 1.2, 8000, 38, tail=.4)


@sfx(.35, True)
def beacon_loop():
    n = 2 * SR
    t = tt(n)
    x = np.zeros(n)
    for f, a, k in ((73.5, .8, 1), (147, .8, 1), (147.5, .5, 2), (220.5, .5, 3), (221, .35, 1), (294, .3, 2), (440.5, .14, 3), (587.5, .10, 4), (882, .05, 5)):
        x += a * np.sin(TAU * f * t + f) * (1 + .3 * np.sin(TAU * k * .5 * t + k))
    x += .12 * S.periodic_noise(n, 300, 1600, 461, -.4) * (1 + .4 * np.sin(TAU * 4 * t)) + .04 * S.periodic_noise(n, 3000, 8000, 462)
    return np.tanh(x * .5) * .5


@sfx(.85)
def beacon_done():
    lead = "A4 D5 E5 A5"
    ch = warm_chord("D3 A3 D4 F#4 A4 D5", 1.7, .06, 1, 1.5)
    br = mix(*[mono(S.brass(note(k), 1.5, 1, .05)) for k in "D2 D3 A3 D4 F#4 A4".split()])
    x = mix(click(.7, 2000, .003, 471), thump(150, 36, 1.4, .06, .38, 1.9), whoosh(.9, [(0, 300), (.25, 5000), (1, 900)], .8, 472, .12) * .5, (ch * .85, .03), (br * .62, .02),
            (run(lead, .11, dec=1.1) * .8, .04), (run("A5 D6 F#6 A6 D7", .11, boxnote, vel=.7) * .55, .2), (shatter(1.4, 50, 2800, 9500, 473, .5, .22) * .13, .05),
            (mono(S.bell(293.66, 2.6, .8, 0, 6)) * .5, .02))
    return verb_mono(drive(x * .5, 1.4), .40, 2.4, 9000, 39, tail=1.2)


@sfx(.7)
def wave_warning():
    def horn(d, v):
        return mix(mono(S.brass(38, d, v, .05, bright=1.2)), mono(S.brass(45, d, v, .05, bright=1.1)) * .8, mono(S.brass(50, d, v * .9, .05)) * .7, mono(S.brass(51, d, v * .6, .05)) * .4)
    x = mix(horn(.35, .9), (horn(.9, 1.0), .45), mono(S.taiko(1, 58, .5)), (mono(S.taiko(1, 54, .7)) * 1.1, .45), (mono(S.bell(146.8, 1.8, .8, .3, 7)) * .5, .45))
    return verb_mono(drive(x * .8, 1.6), .34, 1.6, 5000, 40, tail=.6)


@sfx(.85)
def boss_intro():
    sw = mono(S.riser(1.0, 1.0, 150, 5000, 4))
    br = mix(*[mono(S.brass(note(k), 1.5, 1, .06, bright=1.3)) for k in "D2 A2 D3 Eb3 A3 D4".split()])
    ch = mix(*[mono(S.choir(note(k), 1.4, 1, "ah", .08, 1.0)) for k in "D3 A3 D4 F4 Ab4".split()])
    x = mix(sw * 1.2, (thump(120, 26, 1.9, .08, .5, 2.2), 1.0), (br * .8, 1.0), (ch * .8, 1.0), (mono(S.bell(110, 3.0, 1, .5, 8)) * .9, 1.0), (mono(S.crash(1, .9, 7)) * 1.2, 1.0),
            (mono(S.taiko(1, 50, .7)), 1.0), (mono(S.taiko(.7, 60, .4)), .5), (mono(S.taiko(.85, 60, .4)), .75))
    return verb_mono(drive(x * .6, 2), .36, 2.4, 5000, 41, tail=1.0)


def growl(dur, pts, seed, form=(420, 900, 2300), rough=33, breath=.4):
    n = secs(dur)
    t = tt(n)
    f = np.exp(curve([(a * dur, np.log(b)) for a, b in pts], n))
    j = lp(white(n, seed), 40, 2)
    f = f * (1 + .08 * j / np.std(j))
    src = saw(f, n) + .8 * saw(f * .503, n, .3) + .5 * saw(f * 1.012, n, .6)
    src = drive(src * (.6 + .4 * np.sin(TAU * np.cumsum(rough * (1 + .2 * j / np.std(j))) / SR)), 1.8) + breath * white(n, seed + 1)
    mv = 1 + .25 * np.sin(np.pi * t / dur)
    return sum(a * svf_bp(src, c * mv, 3.2) for c, a in zip(form, (1, .7, .4))) + .5 * svf_lp(src, 220, .8)


@sfx(.85)
def boss_roar():
    n = secs(1.7)
    e = curve([(0, 0), (.07, 1), (.7, .9), (1.7, 0)], n) ** 1.3
    a = growl(1.7, [(0, 70), (.15, 118), (.6, 92), (1, 42)], 481) * e
    b = growl(1.7, [(0, 150), (.2, 260), (.7, 170), (1, 80)], 485, (700, 1500, 3200), 47, .6) * e
    x = mix(a, b * .5, thump(90, 32, 1.4, .1, .4, 1.1), shatter(1.3, 40, 900, 5000, 487, .5, .2) * .12 * .8)
    return verb_mono(drive(x * .7, 2.6), .34, 1.8, 5000, 42, tail=.8)


@sfx(.88)
def boss_slam():
    n = secs(1.0)
    deb = svf_lp(white(n, 491), sweep(3500, 200, n, .12), .8) * exp_env(n, .2, .001)
    x = mix(click(1.2, 1500, .004, 492), thump(160, 29, 1.2, .045, .3, 2.2), deb * 1.0, mono(S.taiko(1, 44, .6)) * 1.0, (modal([187, 311, 496, 777], [.4, .3, .2, .1], [.2, .15, .1, .07], .7, 9), .0),
            (shatter(.7, 30, 700, 4000, 493, .22, .05) * .2, .06))
    return verb_mono(drive(x * .7, 3), .3, 1.4, 3500, 43, tail=.6)


@sfx(.9)
def boss_death():
    n = secs(2.2)
    e = curve([(0, 1), (.4, .9), (2.2, 0)], n) ** 1.5
    g = growl(2.2, [(0, 170), (.3, 105), (1, 28)], 501, (520, 1100, 2500), 24) * e
    x = mix(click(1, 2000, .003, 502), g * .7, thump(150, 30, 1.0, .06, .3, 1.5), shatter(1.2, 90, 1200, 8500, 503, .4, .16) * .5, (thump(170, 25, 1.8, .07, .5, 2.2), 1.35),
            (noise(1.2, 100, 5000, .22, 504) * 1.0, 1.35), (shatter(1.1, 70, 2000, 9500, 505, .3, .2) * .5, 1.36), (warm_chord("D4 A4 D5 F#5", .9, .2, .9, 1.2) * .5, 1.5),
            (run("A5 D6 E6 A6", .13, dec=1) * .4, 1.6), (mono(S.bell(73.4, 3, 1, .5, 9)) * .7, 1.35))
    return verb_mono(drive(x * .65, 2.2), .36, 2.4, 6000, 44, tail=1.1)


# ---------------------------------------------------------------- enemies
@sfx(.5)
def enemy_shoot():
    n = secs(.3)
    v = svf_lp(saw(geom(720, 150, n), n) + saw(geom(700, 143, n), n, .4), sweep(3800, 400, n, .06), 2.2) * exp_env(n, .07, .001)
    x = mix(click(.6, 2500, .0015, 511), v * .7, thump(260, 80, .18, .02, .04, .9), noise_sweep(.25, 3000, 500, 2, 512) * exp_env(secs(.25), .06, .002) * .6)
    return verb_mono(drive(x, 1.8), .18, .4, 5000, 45, tail=.14)


@sfx(.48)
def enemy_leap():
    n = secs(.36)
    g = growl(.36, [(0, 120), (1, 330)], 521, (600, 1300, 2700), 55, .7) * np.sin(np.pi * np.linspace(0, 1, n)) ** .7
    return verb_mono(drive(mix(g * .8, whoosh(.36, [(0, 400), (1, 2400)], 1.2, 522, .45) * .6), 1.7), .16, .4, 6000, 46, tail=.12)


@sfx(.5)
def enemy_spawn():
    n = secs(.75)
    rev = np.linspace(0, 1, n) ** 2.2
    dark = svf_bp(white(n, 531), geom(250, 1700, n), 2.5) * rev * 1.3
    x = mix(dark, mono(S.choir(39, .5, 1, "oo", .3, .2)) * .9, mono(S.choir(45, .5, 1, "oo", .35, .2)) * .7, (thump(210, 52, .3, .03, .07, 1.2), .70), (noise(.2, 400, 3500, .035, 532) * .6, .70))
    return verb_mono(drive(x * .8, 1.6), .28, .9, 5000, 47, tail=.3)


@sfx(.48)
def enemy_death_small():
    n = secs(.32)
    sq = svf_bp(saw(geom(880, 190, n), n), geom(2400, 500, n), 2) * exp_env(n, .07, .001)
    x = mix(click(.7, 3000, .0012, 541), thump(420, 90, .2, .02, .04, 1.0), sq * .5, noise_sweep(.35, 4500, 400, 1, 542) * exp_env(secs(.35), .08, .001) * .7, shatter(.25, 16, 2400, 8000, 543, .06, .06) * .3)
    return verb_mono(drive(x * .8, 1.7), .2, .5, 8000, 48, tail=.18)


@sfx(.65)
def enemy_death_big():
    n = secs(.9)
    g = growl(.9, [(0, 190), (.3, 120), (1, 38)], 551, (480, 1000, 2300), 30) * exp_env(n, .28, .004)
    x = mix(click(1, 2200, .003, 552), thump(210, 36, .9, .04, .22, 1.7), g * .8, noise_sweep(.7, 3500, 180, .9, 553) * exp_env(secs(.7), .16, .001) * .8, (shatter(.6, 45, 1500, 8000, 554, .15, .1) * .4, .03))
    return verb_mono(drive(x * .75, 2.2), .28, 1.1, 5000, 49, tail=.4)


@sfx(.5)
def wick_fuse():
    n = secs(1.0)
    e = np.linspace(.12, 1, n) ** 1.5
    x = svf_bp(white(n, 561), geom(2200, 8500, n), 1.4) + .5 * hp(white(n, 562), 3000) * (white(n, 563) > 1.9) * 1.5
    ton = svf_lp(saw(geom(320, 1350, n), n), geom(900, 4500, n), 2) * (.6 + .4 * np.sign(np.sin(TAU * np.cumsum(geom(8, 34, n)) / SR)))
    return fade((x * .8 + lp(ton, 7000) * .22) * e, .004, .01)


@sfx(.5)
def moth_screech():
    n = secs(.6)
    t = tt(n)
    f = np.exp(curve([(0, np.log(1500)), (.09, np.log(3100)), (.3, np.log(2500)), (.6, np.log(1300))], n)) * (1 + .045 * np.sin(TAU * 38 * t))
    e = curve([(0, 0), (.03, 1), (.35, .75), (.6, 0)], n)
    x = np.sin(TAU * np.cumsum(f) / SR + 1.6 * np.sin(TAU * np.cumsum(f * 1.41) / SR)) * .5 + svf_bp(white(n, 571), f * 1.3, 4) * .8
    flap = np.clip(np.sin(TAU * 31 * t), 0, 1)
    x = lp(x * e, 9500) + bp(white(n, 572), 250, 1200) * flap * e * .5
    return verb_mono(drive(x * .8, 1.4), .25, .7, 8000, 50, tail=.25)


@sfx(.7)
def ringer_bell():
    x = mix(click(.8, 1800, .003, 581), mono(S.bell(98.0, 2.6, 1.0, .8, 10)) * 1.2, mono(S.bell(103.0, 1.6, .6, .8, 11)) * .6, thump(140, 49, .5, .03, .12, 1.0))
    n = len(x)
    rattle = bp(x, 900, 4000) * (.5 + .5 * np.sign(np.sin(TAU * 61 * tt(n)))) * np.exp(-tt(n) / .25)
    return verb_mono(drive(mix(x, lp(rattle, 6000) * .8) * .8, 1.8), .3, 1.8, 5000, 51, tail=.6)


@sfx(.5)
def beam_charge():
    n = secs(.9)
    e = np.linspace(0, 1, n) ** 1.4
    f = geom(98, 294, n)
    x = svf_lp(saw(f, n) + saw(f * 1.011, n, .3) + saw(f * 1.41, n, .7) * .6, geom(300, 5200, n), 2.4) * .35
    x = x * (.65 + .35 * np.sin(TAU * np.cumsum(geom(7, 40, n)) / SR)) + noise_sweep(.9, 500, 7000, 2.5, 591) * .4 + mono(S.choir(57, .9, 1, "ah", .3, .05))[:n] * .5
    return fade(drive(x * e, 1.7), .003, .015)


@sfx(.45, True)
def beam_loop():
    n = SR
    t = tt(n)
    k3 = np.concatenate([np.zeros(n), np.zeros(n)])
    tt2 = tt(2 * n)
    for f in (98, 99, 147, 196, 277):
        k3 += saw(float(f), 2 * n, .1 * (f % 7))
    y = svf_lp(k3, 1700 + 900 * np.sin(TAU * 4 * tt2) + 400 * np.sin(TAU * 9 * tt2), 1.8)[n:] * .25
    y = y * (.8 + .2 * np.sin(TAU * 25 * t)) + .30 * S.periodic_noise(n, 2200, 7500, 601, -.5) * (.7 + .3 * np.sin(TAU * 50 * t)) + .35 * np.sin(TAU * 49 * t)
    return np.tanh(y * .9) * .6


@sfx(.65)
def tram_arrive():
    def ding(v):
        return mono(S.bell(830.6, 1.3, v, .08, 12))
    n = secs(1.5)
    steam = (svf_hp(white(n, 612), geom(1400, 3000, n), .7) * .5 + bp(white(n, 613), 500, 2600) * .5) * curve([(0, 0), (.05, 1), (.4, .55), (1.5, 0)], n) ** 1.4
    m = secs(1.0)
    brake = svf_bp(saw(geom(1180, 760, m), m), geom(2400, 1500, m), 5) * curve([(0, .1), (.5, .5), (1, 0)], m)
    x = mix(click(.3, 3500, .001, 614), ding(1.0), (ding(.9), .26), (steam * .42, .75), (brake * .08, .1), (thump(120, 46, .4, .03, .1, .9), .72), (latch(520, 615, .7), .72),
            *[(thump(105, 62, .12, .015, .03, .5), .12 + .15 * i) for i in range(4)])
    return verb_mono(x, .28, 1.4, 8000, 52, tail=.5)


@sfx(.65)
def tram_depart():
    n = secs(2.2)
    f = geom(48, 135, n)
    mot = svf_lp(saw(f, n) + saw(f * 2.01, n, .4) * .5, geom(220, 1100, n), 1.5) * curve([(0, 0), (.25, .7), (1.5, .8), (2.2, 0)], n)
    pf, at = [], .1
    d = .36
    while at < 1.8:
        pf.append((noise(.22, 700, 5500, .05, 620 + len(pf), .006) * .42 * (1 - at / 2.6), at))
        pf.append((thump(125, 58, .16, .02, .04, .8 * (1 - at / 2.8)), at))
        at += d
        d *= .84
    b = mono(S.bell(830.6, 1.3, .8, .08, 12))
    x = mix(click(.3, 3500, .001, 614), b, mot * .4, *pf, (whoosh(1.2, [(0, 400), (1, 2200)], .9, 621, .6) * .25, .9))
    return verb_mono(drive(x * .8, 1.3), .26, 1.4, 7000, 53, tail=.5)


# Longest useful length per effect; ringing tails are eased out over the final 45 %.
CAPS = dict(downed=2.0, level_up=2.0, card_open=.8, card_pick=.9, card_legendary=2.7, chest_open=1.9, altar=2.1, buy=.8, spell_ready=.8, spell_dome=1.9,
            spell_swarm=1.0, reaction=1.3, revived=1.9, heal=1.1, ui_ready=.75, jumppad=.7, jump_double=.42, beacon_start=2.3, beacon_done=4.2,
            boss_death=4.6, boss_intro=3.8, player_join=.95, spell_frost=1.1, hit_crit=.32)


def finish(name):
    """High-pass, trim to the onset, fade the tail at -56 dB and normalise."""
    x = np.asarray(SFX[name](), float)
    if name in LOOPS:
        x = S.circ(lambda y: hp(y, 30, 2), x)
        x = x - x.mean()
        return x * S.db(-3.3) / np.max(np.abs(x))
    x = signal.sosfilt(S._sos("high", 26, 2), x)
    pk = np.max(np.abs(x))
    start = int(np.argmax(np.abs(x) > pk * S.db(-46)))
    env = np.maximum.accumulate(np.abs(x)[::-1])[::-1]
    end = int(np.max(np.nonzero(env > pk * S.db(-54))[0])) + 1
    if name in CAPS and end - start > secs(CAPS[name]):
        end = start + secs(CAPS[name])
        x = fade(x[:end], 0, CAPS[name] * .45)
    x = fade(x[start:end], .0003, min(.08, (end - start) / SR * .3))
    x -= x.mean() * np.hanning(len(x)) * 2
    return x * S.db(-3.3) / np.max(np.abs(x))


if __name__ == "__main__":
    for nm in sys.argv[1:] or SFX:
        y = finish(nm)
        np.save(f"/tmp/audio/{nm}.npy", y.astype(np.float32))
        print(f"{nm:18s} {len(y) / SR:5.2f}s rms {S.rms_db(y):6.1f}", flush=True)
