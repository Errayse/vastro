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


# ---------------------------------------------------------------- shared by the skills, feedback and movement sets
def flyby(dur, at, f, near=.03, v=.3, q=2.0, seed=5, tonal=0.0):
    """Doppler pass: the pitch falls through the closest point at `at` seconds, where the level peaks."""
    n = secs(dur)
    u = tt(n) - at
    d = np.sqrt(u ** 2 + near ** 2)
    fc = f / (1 + v * u / d)
    x = svf_bp(white(n, seed), fc, q) + .4 * svf_bp(white(n, seed + 1), fc * 2.3, q)
    if tonal:
        x = x + tonal * sine(fc * .5, n)
    return x * (near / d) ** 1.5


def around(n, *parts):
    """Place (signal, offset_sec) on a circle of n samples, so tails wrap into the loop start."""
    out = np.zeros(n)
    for x, o in parts:
        np.add.at(out, (secs(o) + np.arange(len(x))) % n, x)
    return out


def rubble(dur, count, lo=260, hi=1500, seed=5, tau=.2):
    """Stone chips: short dull modes with a gritty contact, falling density."""
    r = rng(seed)
    parts = [(np.zeros(secs(dur)), 0)]
    for i in range(count):
        at = min(r.exponential(tau), dur * .9)
        f = lo * (hi / lo) ** r.uniform()
        g = mix(modal([f, f * 1.47, f * 2.09], [1, .6, .4], [.014, .010, .007], .08, seed + i), noise(.03, f * 2, f * 7, .005, seed + 50 + i) * .8)
        parts.append((g * r.uniform(.3, 1) * np.exp(-at / (tau * 2.5)), at))
    x = mix(*parts)
    return x / np.max(np.abs(x))


def sparks(dur, tau, seed, rare=2.7, lo=1800):
    n = secs(dur)
    return hp(white(n, seed), lo) * (white(n, seed + 1) > rare) * exp_env(n, tau, .004)


def arc(dur, tau, seed, lo=700, step=200):
    """Electric arc: a saw jumping between random pitches through a falling band-pass."""
    n = secs(dur)
    f = lo * 2 ** np.repeat(rng(seed).uniform(-1, 2, n // step + 1), step)[:n]
    return (svf_bp(saw(f, n), sweep(7500, 1900, n, .04), 1.4) + hp(white(n, seed + 1), 4000) * .5) * exp_env(n, tau, .0003)


def casing(f, seed, amp=1.0):
    """Thin brass tube tapping on stone."""
    return mix(click(amp * .35, 5000, .0006, seed), modal([f, f * 1.58, f * 2.31, f * 3.4], [amp * .6, amp * .5, amp * .3, amp * .15], [.030, .020, .012, .007], .14, seed))


# ---------------------------------------------------------------- lamplighter skills
@sfx(.64)
def skill_gunner():
    n = secs(1.12)
    u = np.arange(n) / n
    fl = lp(np.abs(white(n, 701)), 24, 2)
    roar = svf_lp(white(n, 702), geom(500, 3600, n), .9) * (.45 + fl / fl.max()) * (.25 + .75 * u ** 1.4)
    f = geom(62, 392, n)
    gear = svf_lp(saw(f, n) + .7 * saw(f * 1.503, n, .4), geom(500, 5200, n), 1.8) * u ** 1.3
    teeth, at, d = [], .16, .074
    while at < 1.08:
        teeth.append((latch(1050 + 900 * at, 710 + len(teeth) % 7, .28 + .5 * at), at))
        at += d
        d = max(.017, d * .925)
    x = mix(click(.8, 2000, .003, 703), thump(175, 46, .5, .05, .13, 1.5), noise_sweep(.4, 350, 2600, .8, 704) * exp_env(secs(.4), .11, .008) * 1.3,
            fade(roar, .01, .06) * .75, (fade(gear, .01, .04) * .42, 0), *teeth, (latch(760, 720, 1.3), 1.09), (thump(240, 62, .2, .015, .05, 1.2), 1.09))
    return verb_mono(drive(x * .7, 2), .2, .6, 6000, 60, tail=.3)


@sfx(.4, True)
def barrage_loop():
    n = 2 * SR
    t = tt(n)
    flick = np.clip(1 + .30 * S.periodic_noise(n, 5, 16, 731), .25, 2)
    x = (S.periodic_noise(n, 70, 420, 732, -.3) + .55 * S.periodic_noise(n, 420, 1900, 733, -.5)) * flick * .5
    x += .3 * np.sin(TAU * 55 * t) + .16 * np.sin(TAU * 110.5 * t) + .10 * np.sin(TAU * 220 * t) * (1 + .5 * np.sin(TAU * 22 * t))
    teeth = around(n, *[(latch((1500, 1280, 1390, 1280)[i % 4], 734 + i % 4, (1.0, .6, .75, .6)[i % 4]), i / 22) for i in range(44)])
    return np.tanh((x * .7 + teeth * .75) * .9)


@sfx(.6)
def skill_runner():
    n = secs(.8)
    roll = np.clip(1 + .55 * S.periodic_noise(n, 6, 20, 741), .1, 3)
    thunder = svf_lp(white(n, 742), sweep(1700, 240, n, .2), .8) * exp_env(n, .34, .03) * roll
    x = mix(click(1.4, 4200, .0014, 743), noise(.05, 2500, 13000, .008, 744, .0002) * 1.3, arc(.14, .035, 745) * .9, thump(420, 60, .3, .02, .06, 1.1),
            flyby(.42, .10, 2300, .035, .55, 1.6, 747, .35) * 1.4, (arc(.08, .02, 749, 900) * .4, .06), (thunder * 1.7, .05))
    return verb_mono(drive(x * .75, 2.2), .26, .9, 5500, 61, tail=.35)


@sfx(.66)
def skill_tank():
    cloth = whoosh(.46, [(0, 260), (.4, 1100), (1, 3000)], 1.0, 751, .36) * (1 + .45 * np.sin(TAU * 21 * tt(secs(.46))))
    steam = noise(.3, 2600, 9500, .07, 754, .003)
    x = mix(click(.9, 1700, .003, 755), thump(165, 41, .42, .03, .10, 1.8), latch(540, 756, 1.3), steam * .55, (cloth * 1.15, .02), (latch(820, 757, .5), .07),
            (steam[:secs(.16)] * np.linspace(1, 0, secs(.16)) * .3, .11))
    return verb_mono(drive(x * .75, 2.3), .18, .5, 5000, 62, tail=.2)


@sfx(.9)
def slam():
    n = secs(1.3)
    sub = sine(geom(74, 25, n), n) * exp_env(n, .38, .004)
    dirt = svf_lp(white(n, 761), sweep(4200, 170, n, .10), .8) * exp_env(n, .17, .001)
    metal = modal([208, 331, 523, 789, 1187, 1730], [.5, .45, .4, .28, .18, .10], [.50, .42, .32, .22, .14, .08], 1.3, 762)
    x = mix(click(1.3, 1600, .004, 763), thump(185, 31, 1.0, .035, .24, 2.1), sub * 1.1, dirt * 1.3, mono(S.taiko(1, 47, .5)) * .8, (metal * .85, .004),
            (rubble(.9, 46, 240, 1700, 764, .24) * .55, .05), (thump(120, 38, .4, .04, .1, .7), .085))
    return verb_mono(drive(x * .68, 3), .3, 1.3, 4000, 63, tail=.6)


@sfx(.68)
def skill_star():
    fall = mix(*[(ping(note_hz(k), .5, .55 - .025 * i, 771 + i, .7), i * .052) for i, k in enumerate("D8 A7 F#7 D7 E7 A6 F#6 D6".split())])
    m = secs(.74)
    inhale = (shatter(.74, 60, 2400, 8500, 772, .2, .12)[:m][::-1] * .5 + noise_sweep(.74, 1400, 8000, 1.3, 773) * .4) * np.linspace(0, 1, m) ** 2.2
    pull = mono(S.choir(note("A4"), .7, .8, "oo", .6, .06))[:m] * .8
    bloom = mix(warm_chord("D4 A4 D5 F#5 A5", .45, .015, 1, .7) * .8, run("D6 A6 D7 F#7", .024, dec=.6) * .6, thump(150, 52, .45, .04, .13, .95),
                shatter(.7, 42, 2800, 9500, 774, .2, .16) * .34, whoosh(.5, [(0, 5000), (1, 900)], .9, 775, .04) * .4)
    x = mix(fall * .8, (fade(inhale, .01, .012), .12), (pull, .12), (bloom, .86))
    return verb_mono(drive(x * .6, 1.2), .34, 1.5, 11000, 64, tail=.7)


@sfx(.42)
def star_hit():
    x = mix(ping(note_hz("D7"), .5, .5, 781, .55), (ping(note_hz("A6"), .5, .5, 782, .5), .006), (ping(note_hz("F#7"), .3, .16, 783, .4), .03),
            thump(230, 78, .16, .014, .035, .95), noise(.08, 700, 4200, .012, 784) * .3)
    return verb_mono(x, .2, .6, 9000, 65, tail=.25)


@sfx(.58)
def skill_ready():
    x = mix(mono(S.bell(note_hz("A4"), .9, .8, 0, 13)), (mono(S.bell(note_hz("D5"), 1.2, 1.0, 0, 14)), .11), (mono(S.brass(note("D4"), .22, .7, .03)) * .35, .11),
            latch(1150, 791, .22), (thump(170, 95, .12, .012, .03, .35), .11))
    return verb_mono(x, .2, .6, 6000, 66, tail=.3)


# ---------------------------------------------------------------- movement loops
@sfx(.35, True)
def glide_loop():
    n = 2 * SR
    t = tt(n)
    ph = TAU * 9 * t + .5 * np.sin(TAU * t) + .3 * np.sin(TAU * 1.5 * t + 1)
    beat, back = np.clip(np.sin(ph), 0, 1) ** 1.6, np.clip(-np.sin(ph + .4), 0, 1) ** 2.5
    x = S.periodic_noise(n, 140, 620, 801, -.3) * (beat + .35 * back + .06)
    x += .30 * S.periodic_noise(n, 1100, 3200, 802, -.3) * (back + .5 * beat + .12)
    return (x + .15 * S.periodic_noise(n, 3200, 9000, 803, -.4) * (1 + .3 * np.sin(TAU * .5 * t) + .25 * beat)) * .3


@sfx(.45, True)
def wind_loop():
    n = secs(2.5)
    t = tt(n)
    x = np.zeros(n)
    for i, (lo, hi, a) in enumerate(((60, 200, .75), (200, 650, 1.0), (650, 1800, .75), (1800, 5000, .42), (5000, 12000, .20))):
        gust = 1 + .14 * S.periodic_noise(n, 2 + i, 7 + 2 * i, 811 + i) + .12 * np.sin(TAU * (1 + i % 3) * t / 2.5 + i)
        x += a * S.periodic_noise(n, lo, hi, 821 + i, -.4) * np.clip(gust, .3, 2)
    return x * .2


@sfx(.4, True)
def ice_loop():
    n = secs(1.5)
    t = tt(n)
    stroke = .62 + .38 * np.sin(TAU * 2 * t / 1.5 - 1)
    grit = np.clip(1 + .5 * S.periodic_noise(n, 30, 110, 831), .1, 3)
    src = S.periodic_noise(n, 1500, 7500, 832, -.4) * grit
    x = src * .35
    for k, (f, q, a) in enumerate(((1870, 16, .5), (2790, 20, .55), (4230, 22, .5), (6350, 22, .35))):
        fc = f * (1 + .035 * np.sin(TAU * (k + 1) * t / 1.5 + k))
        y = S._svf(np.concatenate([src, src]), np.concatenate([fc, fc]), float(q), 1)[n:]
        x += a * y / np.std(y) * (.6 + .4 * np.sin(TAU * (k % 3 + 1) * t / 1.5 + 2 * k))
    return (x * stroke + .30 * S.periodic_noise(n, 180, 700, 833, -.3) * grit) * .2


# ---------------------------------------------------------------- gunplay layers
@sfx(.7)
def shot_sub():
    return thump(128, 41, .2, .022, .06)


@sfx(.3)
def shot_tail():
    parts = []
    for i, (at, a, f) in enumerate(((0, 1, 2600), (.13, .62, 1700), (.27, .5, 1250), (.45, .34, 850), (.66, .2, 600))):
        n = secs(.42)
        parts.append((svf_lp(bp(white(n, 841 + i), 110, 4000), geom(f, f * .3, n), .7) * exp_env(n, .085 + .02 * i, .014 + .008 * i) * a, at))
    return verb_mono(mix(*parts), .75, 1.3, 3200, 67, tail=.3)


@sfx(.2)
def casing_1():
    return verb_mono(mix(casing(3650, 851), (casing(3820, 852, .55), .115), (casing(3710, 853, .28), .185)), .1, .3, 12000, 68, tail=.08)


@sfx(.2)
def casing_2():
    return verb_mono(mix(casing(4280, 855, .8), (casing(4090, 856, .6), .145)), .1, .3, 12000, 69, tail=.08)


@sfx(.4)
def ammo_low():
    return mix(click(.9, 4500, .0007, 861), modal([2480, 3730, 5890, 8120], [.55, .42, .25, .12], [.016, .011, .007, .004], .1, 862), thump(520, 300, .03, .006, .006, .35))


@sfx(.45)
def reload_nova():
    r = rng(871)
    brass = [(casing(r.uniform(2900, 5200), 872 + i, r.uniform(.3, .75) * (1 - .035 * i)), .03 + .40 * (i / 17) ** 1.35 + r.uniform(0, .012)) for i in range(18)]
    wave = modal([466, 742, 1163, 1811, 2690], [.5, .45, .35, .25, .15], [.13, .11, .08, .06, .04], .5, 873, .05)
    x = mix(click(1.1, 3000, .0016, 874), thump(290, 66, .25, .02, .055, 1.3), wave * .8, whoosh(.42, [(0, 1100), (.3, 5200), (1, 1500)], 1.1, 875, .12) * .8, *brass)
    return verb_mono(drive(x * .75, 1.7), .2, .6, 11000, 70, tail=.22)


# ---------------------------------------------------------------- strikes, elements and near misses
@sfx(.56)
def shard_break():
    body = modal([1130, 1870, 2710, 4080, 5930], [.6, .55, .45, .3, .18], [.030, .024, .018, .012, .008], .2, 881)
    bits = [(modal([f, f * 1.62, f * 2.55], [a, a * .6, a * .35], [.018, .012, .008], .09, 882 + i), at)
            for i, (at, f, a) in enumerate(((.10, 1650, .40), (.165, 2240, .32), (.24, 1480, .26), (.31, 2620, .2), (.39, 1930, .13)))]
    x = mix(click(1.2, 3200, .0016, 883), body, thump(380, 95, .16, .014, .035, 1.0), noise(.12, 1100, 7000, .018, 884) * .8,
            (shatter(.45, 60, 1500, 6800, 885, .08, .05) * .75, .006), *bits)
    return verb_mono(drive(x * .8, 1.7), .18, .5, 9000, 71, tail=.18)


@sfx(.5)
def ignite():
    n = secs(.42)
    t = tt(n)
    fl = lp(np.abs(white(n, 891)), 30, 2)
    e = np.minimum(t / .045, 1) ** .8 * np.exp(-np.maximum(t - .045, 0) / .095)
    puff = svf_lp(white(n, 892), 260 + 2500 * np.exp(-((t - .06) / .06) ** 2), 1.1) * e * (.5 + fl / fl.max())
    x = mix(puff * 1.7, sine(48 + 62 * np.exp(-t / .07), n) * e * 1.1, sparks(.42, .13, 893, 2.6) * .45, click(.22, 2500, .002, 895))
    return verb_mono(drive(fade(x, 0, .08) * .8, 1.8), .14, .4, 4500, 72, tail=.12)


@sfx(.55)
def freeze():
    r = rng(901)
    parts = []
    for i in range(70):
        at = .34 * r.uniform() ** 1.5
        f = 2600 * 2 ** (r.uniform(0, 1.3) + 1.2 * at)
        parts.append((modal([f, f * 1.73], [1, .5], [.006, .004], .03, 902 + i) * r.uniform(.2, .9), at))
    x = mix(click(.7, 4500, .001, 903), *parts, noise_sweep(.38, 2600, 9500, 1.6, 904) * exp_env(secs(.38), .14, .006) * .45, thump(520, 210, .07, .01, .014, .55),
            (ping(note_hz("B6"), .22, .4, 905, .8), .30), (click(.6, 4200, .001, 906), .30))
    return verb_mono(x, .2, .5, 14000, 73, tail=.16)


@sfx(.42)
def zap():
    x = mix(click(1.3, 5200, .0008, 911), arc(.16, .028, 912, 1100, 110), (arc(.07, .014, 914, 1500, 70) * .55, .055), thump(640, 170, .06, .007, .012, .7))
    return verb_mono(drive(x * .8, 2.2), .12, .3, 10000, 74, tail=.12)


@sfx(.42)
def whiz():
    x = flyby(.3, .085, 2100, .020, .42, 3.5, 921, .5) + flyby(.3, .088, 5200, .012, .42, 1.2, 923) * .5
    return fade(drive(x * .7, 1.3), .004, .08)


@sfx(.55)
def dodge():
    m = secs(.27)
    u = np.linspace(0, 1, m)
    air = (noise_sweep(.27, 420, 5200, 1.1, 931) + .4 * noise_sweep(.27, 1100, 9000, 1.4, 932)) * u ** 1.7
    x = mix(fade(air, .002, .014) * 1.2, (whoosh(.26, [(0, 3600), (1, 500)], 1.0, 933, .05) * .55, .26), (ping(note_hz("A7"), .4, .42, 934, .7), .262),
            (ping(note_hz("E7"), .4, .40, 935, .7), .275), (thump(200, 88, .12, .015, .03, .6), .262))
    return verb_mono(x, .22, .7, 13000, 75, tail=.22)


@sfx(.4)
def streak():
    f = note_hz("D5")
    x = mix(modal([f, f * 2, f * 3, f * 4, f * 6], [1, .34, .16, .10, .04], [.105, .07, .045, .03, .015], .34, 941), click(.14, 4500, .0007, 942))
    return verb_mono(x, .1, .35, 9000, 76, tail=.06)


@sfx(.5)
def ghost_cut():
    n = secs(.36)
    f = geom(2350, 1175, n)
    edge = (sine(f, n) + .6 * sine(f * 1.507, n) + .4 * sine(f * 2.76, n)) * exp_env(n, .085, .004)
    breath = mono(S.choir(note("A5"), .16, .8, "oo", .02, .22))
    x = mix(whoosh(.3, [(0, 1700), (.2, 7800), (1, 1300)], 2.2, 951, .14) * 1.3, edge * .24, breath * 1.3, (flyby(.2, .05, 6200, .02, .3, 3, 953) * .4, .02), click(.35, 6000, .0008, 954))
    return verb_mono(x, .32, .8, 12000, 77, tail=.2)


@sfx(.5)
def duel_hit():
    f = note_hz("A5")
    x = mix(click(1.0, 3800, .0009, 961), modal([f, f * 2.76, f * 5.4], [.6, .32, .14], [.040, .020, .009], .2, 962), thump(360, 125, .12, .009, .022, 1.2), noise(.05, 1200, 5200, .007, 963) * .5)
    return verb_mono(drive(x * .8, 1.8), .08, .25, 8000, 78, tail=.05)


@sfx(.42)
def ricochet():
    n = secs(.36)
    t = tt(n)
    tumble = np.sin(TAU * np.cumsum(geom(46, 27, n)) / SR)
    f = geom(3500, 1450, n) * (1 + .018 * tumble)
    e = exp_env(n, .10, .003) * (.72 + .28 * tumble)
    whine = svf_bp(white(n, 971), f, 16)
    x = mix(click(1.2, 3600, .0011, 972), modal([1720, 2910, 4730], [.4, .35, .22], [.018, .013, .008], .1, 973), noise(.05, 1500, 9000, .008, 974) * .7,
            (whine / np.std(whine) * e * .30, .006), (np.sin(TAU * np.cumsum(f) / SR + .8 * np.sin(TAU * np.cumsum(f * 1.5) / SR)) * e * np.exp(-t / .2) * .20, .006))
    return verb_mono(drive(x * .8, 1.4), .2, .6, 9000, 79, tail=.14)


@sfx(.6)
def hook_strike():
    chain = [(latch(2050 + 170 * (i % 3), 981 + i, .32 * .84 ** i), .055 + .031 * i) for i in range(7)]
    x = mix(click(1.1, 2600, .0018, 982), thump(270, 58, .26, .018, .055, 1.6), noise(.12, 260, 2400, .024, 983) * 1.0, modal([690, 1120, 1810, 2930], [.4, .36, .26, .14], [.06, .045, .03, .02], .28, 984),
            *chain, (whoosh(.2, [(0, 2200), (1, 500)], 1.0, 985, .06) * .35, .01))
    return verb_mono(drive(x * .75, 2.2), .15, .45, 5500, 80, tail=.18)


# ---------------------------------------------------------------- styles and the constellation tree
@sfx(.85)
def style_pick():
    n = secs(2.2)
    t = tt(n)
    gong = modal([73.4, 110.6, 146.8, 196.5, 251, 329, 437, 571], [1, .5, .8, .45, .4, .3, .22, .16], [1.1, .8, .8, .6, .5, .42, .34, .26], 2.2, 991, .02)
    # A real gong blooms: its upper modes swell in after the strike.
    wash = sum(np.sin(TAU * f * t + f) for f in (683, 911, 1187, 1543, 2011, 2617)) * (1 - np.exp(-t / .09)) * np.exp(-t / .42)
    choir = mix(*[mono(S.choir(note(k), 1.15, 1, "ah", .07, 1.0)) for k in "D3 A3 D4 F#4 A4".split()])
    x = mix(click(.7, 1500, .004, 992), thump(125, 33, 1.3, .06, .36, 1.7), gong * .75, wash * .055, (choir * 1.0, .03), (warm_chord("D4 A4 D5 F#5", 1.0, .06, 1, 1.0) * .5, .05),
            mono(S.brass(note("D2"), 1.0, 1, .05)) * .7, mono(S.brass(note("A2"), 1.0, .9, .05)) * .5, (run("D5 A5 D6 F#6 A6", .06, dec=.9) * .55, .10),
            (shatter(1.3, 60, 2800, 9500, 993, .45, .15) * .26, .08), (sparks(1.3, .5, 994, 2.75, 2500) * .22, .05), whoosh(.7, [(0, 300), (.2, 6000), (1, 1200)], .8, 996, .1) * .45)
    return verb_mono(drive(x * .66, 1.7), .36, 2.0, 9000, 81, tail=.8)


@sfx(.66)
def tree_buy():
    x = mix(mono(S.bell(note_hz("D5"), 1.8, 1.0, 0, 15)) * 1.0, (run("A5 D6 F#6", .07, dec=.7) * .5, .06), (warm_chord("D4 A4 D5", .45, .05, .9, .6) * .55, .04), (ping(note_hz("A7"), .6, .2, 1001), .22),
            thump(180, 74, .22, .02, .06, .8), latch(1300, 1002, .3), sparks(.8, .22, 1003, 2.6, 2200) * .5, (shatter(.7, 30, 3000, 9000, 1005, .2, .1) * .24, .05),
            whoosh(.3, [(0, 900), (1, 6000)], 1.2, 1006, .3) * .3)
    return verb_mono(x, .28, 1.2, 10000, 82, tail=.5)


@sfx(.34)
def tree_refund():
    n = secs(.75)
    notes = mix(*[(mix(ping(note_hz(k), .42, a, 1011 + i, .25), bellnote(k, .5 * a, .22) * .8), i * .105) for i, (k, a) in enumerate((("A6", .6), ("F#6", .55), ("D6", .5), ("A5", .45)))])
    dark = svf_lp(white(n, 1012), geom(5200, 220, n), .8) * np.linspace(1, 0, n) ** 1.6
    x = mix(svf_lp(np.pad(notes, (0, secs(.2))), geom(9000, 900, len(notes) + secs(.2)), .7), fade(dark, .006, .05) * .22, (thump(110, 58, .25, .04, .07, .55), .36),
            (warm_chord("D4 A4", .22, .05, .7, .35, "oo") * .4, .02))
    return verb_mono(x, .3, .9, 6000, 83, tail=.35)


# ---------------------------------------------------------------- water, breath and machinery helpers
def bubble(f, dur=.06, rise=.7, amp=1.0):
    n = secs(dur)
    return amp * sine(f * (1 + rise * np.linspace(0, 1, n) ** 2), n) * exp_env(n, dur * .35, .002)


def bubbles(dur, count, seed, lo=320, hi=1700, late=1.0):
    """Rising bubble chirps; `late` above 1 crowds them towards the end, below 1 towards the start."""
    r = rng(seed)
    parts = [(bubble(lo * (hi / lo) ** r.uniform(), r.uniform(.025, .085), r.uniform(.3, 1.1), r.uniform(.2, 1)), dur * r.uniform() ** (1 / late)) for _ in range(count)]
    x = mix(*parts)
    return x / np.max(np.abs(x))


def buzz(t, f, roll=1.0, partials=20):
    """Additive saw-like tone, so that loops with whole cycles stay exactly periodic."""
    return sum(np.sin(TAU * k * f * t + .7 * k * k) / k ** roll for k in range(1, partials + 1) if k * f < 15000)


def voice(f, dur, formants, seed=0, breath=.12, wobble=.01, wobble_hz=6.0, attack=.02):
    """Small throat: glottal saw plus breath through three formants. `f` is a pitch or a curve."""
    n = secs(dur)
    t = tt(n)
    src = saw(S.arr(f, n) * (1 + wobble * np.sin(TAU * wobble_hz * t)), n) * .6 + breath * white(n, seed)
    x = sum(a * svf_bp(src, c, q) for c, q, a in formants) + .25 * svf_lp(src, 500, .7)
    e = np.minimum(t / attack, 1) * np.clip((dur - t) / (dur * .5), 0, 1) ** 1.2
    return x * e


def teeth(start, stop, d0, d1, f0, f1, seed, amp=.4):
    """Ratchet whose spacing glides from d0 to d1 seconds while its pitch glides from f0 to f1."""
    parts, at = [], start
    while at < stop:
        u = (at - start) / (stop - start)
        parts.append((latch(f0 * (f1 / f0) ** u, seed + len(parts) % 6, amp * (.7 + .3 * u)), at))
        at += d0 * (d1 / d0) ** u
    return parts


# ---------------------------------------------------------------- Tidal Gardens
@sfx(.51)
def tide_rise():
    n = secs(3.65)
    t = tt(n)
    e = np.where(t < 3.05, .05 + .95 * (t / 3.05) ** 1.9, np.exp(-(t - 3.05) / .28))
    heave = 1 + .16 * np.sin(TAU * np.cumsum(geom(.9, 2.4, n)) / SR)
    x = svf_lp(white(n, 1101), geom(260, 3800, n), .8) * 1.1 + bp(white(n, 1102), 60, 260) * .9 + svf_bp(white(n, 1103), geom(500, 5200, n), .8) * .5
    under = sine(geom(49, 98, n), n) * .28 + sine(geom(98, 196, n), n) * .22
    froth = np.pad(bubbles(3.4, 80, 1104, 260, 1500, 1.8), (0, n))[:n] * np.minimum(e * 3, 1)
    return verb_mono(drive((x * .55 + under) * heave * e * .8, 1.4) + froth * .16, .22, 1.2, 6000, 84, tail=.4)


@sfx(.41)
def tide_fall():
    n = secs(2.3)
    t = tt(n)
    e = np.minimum(t / .05, 1) * np.exp(-t / .75)
    x = svf_lp(white(n, 1111), geom(4200, 200, n), .8) * 1.1 + svf_bp(white(n, 1112), geom(2400, 260, n), 1.6) * .8
    gulp = np.pad(bubbles(1.9, 46, 1113, 180, 900, .8), (0, n))[:n]
    return verb_mono(drive(x * e * .6 + sine(geom(120, 42, n), n) * e * .5 + gulp * .28 * np.exp(-t / 1.1), 1.3), .22, 1.0, 5000, 85, tail=.35)


def splash(seed, size):
    crown = noise(.45, 700, 7500, .075 * size, seed, .004) * .9
    drops = bubbles(.42, 22, seed + 1, 600, 3000, .6)
    x = mix(click(.35, 2200, .003, seed + 2), thump(210 / size, 70 / size, .22, .03, .05 * size, 1.1), noise(.3, 160, 1500, .045 * size, seed + 3, .002) * .9, (crown, .018), (drops * .42, .06))
    return verb_mono(drive(x * .75, 1.5), .2, .55, 8000, 86, tail=.18)


@sfx(.38)
def splash_1():
    return splash(1121, 1.0)


@sfx(.41)
def splash_2():
    return splash(1131, 1.3)


@sfx(.4)
def geyser_warn():
    n = secs(.72)
    u = np.arange(n) / n
    hiss = svf_hp(white(n, 1141), geom(1800, 4600, n), .8) * .5 + svf_bp(white(n, 1142), geom(900, 3400, n), 3) * .5
    x = hiss * (.18 + .82 * u ** 1.5) + np.pad(bubbles(.62, 26, 1143, 240, 900, 1.4), (0, n))[:n] * .5
    return verb_mono(fade(x, .004, .05), .14, .4, 9000, 87, tail=.1)


@sfx(.61)
def geyser():
    n = secs(1.1)
    t = tt(n)
    fl = lp(np.abs(white(n, 1151)), 18, 2)
    e = np.exp(-t / .34) * (.55 + .7 * fl / fl.max())
    jet = svf_hp(white(n, 1152), geom(700, 2600, n), .7) * .55 + bp(white(n, 1153), 250, 2200) * .9
    x = mix(click(.7, 1800, .003, 1154), thump(150, 44, .6, .05, .15, 1.6), fade(jet * e, .003, .1) * 1.2, (bubbles(.9, 40, 1155, 400, 2400, .8) * .3, .12))
    return verb_mono(drive(x * .75, 2), .2, .8, 7000, 88, tail=.3)


# ---------------------------------------------------------------- the Gaze
@sfx(.67)
def gaze_warn():
    n = secs(3.2)
    u = np.arange(n) / n
    t = tt(n)
    f = geom(36.7, 73.4, n)
    slur = saw(f, n) + .8 * saw(f * 1.414, n, .3) + .6 * saw(f * 2.03, n, .6)
    slur = svf_lp(slur, geom(140, 2300, n), 1.3) * (.75 + .25 * np.sin(TAU * np.cumsum(geom(2.5, 11, n)) / SR))
    cry = mix(*[mono(S.choir(note(k), 2.75, 1, "ah", 2.1, .3)) for k in "D3 Ab3 Eb4".split()])
    cry = np.pad(cry, (0, n))[:n]
    lid = svf_bp(white(n, 1161), geom(160, 1900, n), 5) * (rng(1162).uniform(size=n) > .6) * np.clip((u - .45) / .5, 0, 1) ** 1.5
    beats = [(thump(82, 38, .4, .04, .11, .62 + .08 * i), .02 + .74 * i) for i in range(4)]
    x = (slur * .30 + sine(f, n) * .5) * (.06 + .94 * u ** 1.7) + cry * 2.6 * u ** 1.4 + lid * .7 + noise_sweep(3.2, 300, 6500, 1.2, 1163) * .35 * u ** 3
    x = fade(x, .02, .10)
    return verb_mono(drive(mix(x * .75, *beats), 1.7), .3, 1.4, 5000, 89, tail=.35)


@sfx(.43, True)
def gaze_loop():
    n = 3 * SR
    t = tt(n)
    slow = np.sin(TAU * t / 3)
    x = .6 * np.sin(TAU * 49 * t) + .35 * np.sin(TAU * (148 / 3) * t + 1) + .28 * buzz(t, 98, 1.3, 12) * (1 + .4 * slow) + .24 * buzz(t, 139, 1.4, 10) * (1 - .4 * slow)
    x += (.05 * np.sin(TAU * 1175 * t) + .05 * np.sin(TAU * (3743 / 3) * t)) * (1 + .6 * np.sin(TAU * 2 * t / 3 + 1)) * (1 + .3 * np.sin(TAU * 7 * t))
    x += .22 * S.periodic_noise(n, 90, 700, 1171, -.4) * (1 + .5 * np.sin(TAU * 2 * t / 3)) + .07 * S.periodic_noise(n, 900, 3200, 1172, -.4) * (1 - .6 * slow)
    return np.tanh(x * .8)


@sfx(.58)
def gaze_end():
    n = secs(1.2)
    f = geom(147, 41, n)
    fall = svf_lp(saw(f, n) + .7 * saw(f * 1.414, n, .4), geom(2600, 150, n), 1.2) * exp_env(n, .38, .006)
    x = mix(click(.6, 1500, .003, 1181), thump(140, 38, .6, .04, .15, 1.5), fall * .5, noise_sweep(1.1, 2600, 200, .9, 1182) * exp_env(secs(1.1), .3, .02) * .6,
            (mono(S.choir(note("D3"), .35, .9, "oo", .08, .8)) * 1.6, .08))
    return verb_mono(drive(x * .75, 1.8), .3, 1.3, 4500, 90, tail=.4)


# ---------------------------------------------------------------- creatures of the islands
@sfx(.42)
def crab_block():
    x = mix(click(1.0, 3400, .0012, 1191), modal([415, 698, 1062, 1590, 2380, 3510], [.55, .6, .5, .36, .24, .12], [.14, .12, .085, .06, .04, .02], .6, 1192), thump(300, 130, .1, .01, .022, .9),
            (latch(1720, 1193, .35), .018))
    return verb_mono(drive(x * .75, 1.7), .15, .5, 8000, 91, tail=.16)


@sfx(.57)
def crab_charge():
    n = secs(.8)
    u = np.arange(n) / n
    legs = [(mix(latch(610 + 60 * (i % 3), 1201 + i % 5, .5), thump(170, 80, .07, .01, .018, .6)), .78 * (i / 15) ** .8) for i in range(15)]
    g = growl(.8, [(0, 62), (.7, 104), (1, 120)], 1205, (300, 720, 1700), 27, .5) * u ** .6
    x = mix(*legs, fade(g, .01, .1) * .55, whoosh(.8, [(0, 180), (1, 1500)], .9, 1206, .8) * .8)
    return verb_mono(drive(x * .75, 2), .16, .5, 4500, 92, tail=.2)


@sfx(.37, True)
def jelly_zap():
    n = secs(1.5)
    t = tt(n)
    r = rng(1211)
    hum = buzz(t, 100, .8, 26) * (.6 + .4 * np.clip(1 + .6 * S.periodic_noise(n, 12, 40, 1212), 0, 2))
    snaps = around(n, *[(mix(click(r.uniform(.3, 1), 5000, .0007, 1213 + i), arc(r.uniform(.03, .09), .014, 1230 + i, 900, 90) * r.uniform(.3, .9)), r.uniform(0, 1.5)) for i in range(17)])
    wet = np.sin(TAU * 1466 * t + 2.5 * np.sin(TAU * 8 * t)) * .06 + .10 * S.periodic_noise(n, 2800, 6000, 1214, -.6) * (.6 + .4 * np.sign(np.sin(TAU * 50 * t)))
    return S.circ(lambda y: lp(y, 6500, 3), np.tanh(hum * .16 + snaps * .6 + wet))


@sfx(.51)
def cog_rev():
    n = secs(.8)
    u = np.arange(n) / n
    f = geom(42, 235, n)
    x = svf_lp(saw(f, n) + .6 * saw(f * 2.01, n, .4), geom(260, 3400, n), 1.8) * (.2 + .8 * u ** 1.2) * (.8 + .2 * np.sin(TAU * np.cumsum(f / 4) / SR))
    y = mix(click(.6, 2200, .002, 1221), latch(480, 1222, 1.0), fade(x, .01, .07) * .42, *teeth(.03, .77, .085, .021, 620, 1350, 1223, .5), noise_sweep(.8, 400, 2600, 1.2, 1224) * u ** 1.5 * .4)
    return verb_mono(drive(y * .8, 1.9), .14, .45, 6000, 93, tail=.14)


@sfx(.45, True)
def cog_roll():
    n = 2 * SR
    t = tt(n)
    turn = 1 + .3 * np.sin(TAU * 3 * t) + .12 * np.sin(TAU * 6 * t + 1)
    x = (S.periodic_noise(n, 38, 170, 1231, -.3) * .8 + S.periodic_noise(n, 170, 700, 1232, -.4) * .4 + S.periodic_noise(n, 900, 2600, 1233, -.5) * .12) * turn
    hits = around(n, *[(mix(thump(125, 62, .12, .012, .032, (1.0, .6, .75, .6)[i % 4]), latch((520, 610, 560, 610)[i % 4], 1234 + i % 4, .42)), i / 12) for i in range(24)])
    return np.tanh((x * .5 + hits * .8 + .05 * buzz(t, 73, 1.2, 12) * turn) * .9)


@sfx(.58)
def cog_bounce():
    n = secs(.4)
    boing = sine(sweep(420, 175, n, .05) * (1 + .05 * np.sin(TAU * 24 * tt(n))), n) * exp_env(n, .09, .001)
    x = mix(click(1.0, 2400, .0016, 1241), thump(230, 55, .28, .02, .06, 1.6), modal([236, 391, 640, 1010, 1660, 2540], [.5, .5, .45, .32, .2, .1], [.16, .13, .10, .07, .04, .025], .55, 1242, .03),
            boing * .3, (latch(900, 1243, .5), .04))
    return verb_mono(drive(x * .75, 2), .16, .5, 6000, 94, tail=.18)


@sfx(.37)
def gunner_aim():
    n = secs(1.0)
    u = np.arange(n) / n
    f = geom(420, 2100, n)
    x = (sine(f, n) + .3 * sine(f * 2, n) + .25 * sine(f * 1.5, n)) * (.7 + .3 * np.sin(TAU * np.cumsum(geom(8, 40, n)) / SR))
    y = mix(latch(1250, 1251, .35), fade(x * (.12 + .88 * u ** 1.3), .01, .015) * .5, noise_sweep(1.0, 800, 5200, 3, 1252) * u ** 1.5 * .5, (latch(1700, 1253, .35), .97))
    return verb_mono(y, .14, .4, 8000, 95, tail=.1)


@sfx(.61)
def gunner_shot():
    x = mix(gunbody(3600, 600, 4600, .024, 520, 105, 1261, 2.4), (modal([1580, 2630, 4120], [.22, .18, .1], [.05, .04, .02], .2, 1262), .002),
            (noise(.22, 2400, 9000, .055, 1263, .01) * .3, .02))
    return verb_mono(x, .22, .6, 6000, 96, tail=.24)


@sfx(.41)
def doll_step():
    creak, at = [], 0.0
    r = rng(1271)
    for i in range(17):
        creak.append((modal([1510 + 22 * i, 2470 + 30 * i, 3920], [.5, .4, .2], [.007, .005, .003], .04, 1272 + i) * (.4 + .5 * np.sin(np.pi * i / 16)), at))
        at += .011 * (1 + .5 * np.sin(i * .7)) * r.uniform(.85, 1.2)
    foot = mix(modal([1190, 2130, 3480], [.5, .4, .25], [.022, .016, .009], .15, 1290), click(.5, 4000, .0009, 1291), thump(240, 120, .06, .008, .014, .6))
    return verb_mono(mix(*creak, (foot, at + .012)), .16, .5, 10000, 97, tail=.12)


@sfx(.55)
def doll_scream():
    n = secs(.8)
    t = tt(n)
    f = np.exp(curve([(0, np.log(520)), (.16, np.log(840)), (.45, np.log(790)), (.8, np.log(430))], n)) * (1 + .018 * np.sin(TAU * 7.5 * t))
    e = curve([(0, 0), (.05, 1), (.4, .75), (.8, 0)], n) ** 1.2
    # Two voices a sour quarter-tone apart; the low-pass keeps the cry hollow instead of piercing.
    a = voice(f, .8, ((900, 5, 1), (1650, 6, .6), (2800, 7, .25)), 1301, .25) + .8 * voice(f * 1.032, .8, ((820, 5, 1), (1500, 6, .6), (2700, 7, .2)), 1302, .2)
    x = lp(a, 3800) * e + sine(f * .5, n) * e * .22 + (sine(f, n) + sine(f * 1.032, n)) * e * .12
    return verb_mono(drive(x * .7, 1.2), .42, 1.3, 5000, 98, tail=.45)


@sfx(.47)
def doll_crack():
    ticks = [(mix(click(a, 4600, .0009, 1311 + i), modal([f, f * 1.67, f * 2.6], [a * .6, a * .45, a * .25], [.014, .010, .006], .08, 1320 + i)), at)
             for i, (at, a, f) in enumerate(((0, 1.0, 1720), (.026, .45, 2310), (.041, .6, 1980), (.075, .35, 2760), (.13, .5, 2140), (.142, .3, 3050)))]
    return verb_mono(drive(mix(*ticks, thump(420, 160, .06, .008, .014, .7), (shatter(.22, 14, 2600, 8000, 1330, .05, .04) * .25, .02)), 1.4), .15, .4, 11000, 99, tail=.14)


@sfx(.3, True)
def weaver_thread():
    n = 2 * SR
    t = tt(n)
    vib = .9 * np.sin(TAU * 5 * t) + .5 * np.sin(TAU * .5 * t)
    x = np.zeros(n)
    for f, a, k in ((440, .7, 1), (587.5, .55, 2), (660, .35, 3), (880, .28, 1), (1174.5, .16, 2), (1761, .07, 3)):
        for d, g in ((0, .8), (.5, .16), (-1, .14)):
            x += a * g * np.sin(TAU * (f + d) * t + vib * f / 440 * .35 + f + d) * (1 + .25 * np.sin(TAU * k * .5 * t + k))
    bow = S._svf(np.tile(S.periodic_noise(n, 600, 7000, 1341, -.3), 2), np.full(2 * n, 1762.0), 14.0, 1)[n:]
    return x * .4 + bow / np.std(bow) * .09 * (1 + .4 * np.sin(TAU * 5 * t)) + .04 * S.periodic_noise(n, 3000, 8000, 1342, -.4)


@sfx(.46)
def weaver_cast():
    silk = whoosh(.36, [(0, 900), (.35, 5200), (1, 1800)], 1.6, 1351, .3)
    strings = [(mono(S.pluck(note(k), .5, .8, .8)) * .55, i * .028) for i, k in enumerate("A4 Bb4 D5 F5 A5 Bb5".split())]
    n = secs(.3)
    tw = sine(geom(700, 1900, n) * (1 + .02 * np.sin(TAU * 30 * tt(n))), n) * exp_env(n, .09, .004)
    return verb_mono(mix(click(.4, 4000, .001, 1352), silk * .9, *strings, tw * .22), .28, .8, 9000, 100, tail=.24)


@sfx(.48)
def brute_throw():
    g = growl(.42, [(0, 95), (.35, 150), (1, 70)], 1361, (380, 850, 2100), 31, .5) * np.sin(np.pi * np.linspace(0, 1, secs(.42))) ** .8
    x = mix(g * .8, (whoosh(.4, [(0, 240), (.45, 1700), (1, 320)], .9, 1362, .4) * 1.4, .12), (thump(150, 46, .3, .03, .08, 1.5), .16), thump(110, 70, .1, .02, .03, .7), (rubble(.3, 12, 300, 1400, 1363, .1) * .25, .2))
    return verb_mono(drive(x * .75, 2.1), .16, .5, 4500, 101, tail=.2)


@sfx(.68)
def elite_spawn():
    m = secs(.42)
    rev = np.linspace(0, 1, m) ** 2
    x = mix(svf_bp(white(m, 1371), geom(220, 3200, m), 2) * rev * 1.1, sine(geom(50, 130, m), m) * rev * .6,
            (mix(click(1.0, 2000, .003, 1372), thump(180, 34, .8, .045, .2, 2.0), noise(.4, 300, 4200, .06, 1373) * .8, mono(S.bell(138.6, 1.6, .9, .5, 16)) * .8,
                 *[mono(S.brass(note(k), .4, 1, .03, bright=1.3)) * .55 for k in "D2 D3 Ab3 Db4".split()], mono(S.choir(note("D3"), .3, 1, "ah", .03, .6)) * 1.1,
                 shatter(.5, 30, 1300, 6500, 1374, .14, .1) * .25), .42))
    return verb_mono(drive(x * .65, 2.1), .3, 1.2, 5000, 102, tail=.4)


@sfx(.56)
def tear_wave():
    n = secs(1.15)
    t = tt(n)
    e = np.minimum(t / .10, 1) ** 1.3 * np.exp(-np.maximum(t - .10, 0) / .36)
    x = svf_lp(white(n, 1381), 400 + 2600 * e, .9) * e * 1.2 + sine(geom(88, 44, n), n) * e * .9
    sob = voice(geom(392, 262, secs(.9)), .9, ((480, 5, 1), (900, 6, .4), (2500, 7, .12)), 1382, .2, .02, 5.5, .09)
    drops = mix(*[(ping(note_hz(k), .3, a, 1383 + i, .5), .06 + .085 * i) for i, (k, a) in enumerate((("D7", .5), ("Bb6", .42), ("A6", .4), ("F6", .34), ("D6", .3), ("Bb5", .24)))])
    y = mix(click(.4, 1800, .003, 1390), x * .8, sob * .55, drops * .45, (bubbles(.9, 30, 1391, 400, 2200, .9) * .22, .06))
    return verb_mono(drive(y * .75, 1.6), .28, 1.0, 7000, 103, tail=.35)


@sfx(.23, True)
def zone_loop():
    n = 2 * SR
    r = rng(1401)
    fry = np.zeros(n)
    at = r.integers(0, n, 1500)
    np.add.at(fry, at, r.choice([-1, 1], 1500) * r.uniform(.2, 1, 1500))
    fry = S.circ(lambda y: bp(y, 1500, 4200, 2), fry)
    pops = around(n, *[(bubble(r.uniform(180, 700), r.uniform(.04, .1), r.uniform(.5, 1.4), r.uniform(.3, 1)), r.uniform(0, 2)) for _ in range(20)])
    hiss = S.periodic_noise(n, 1800, 5000, 1402, -.8) * np.clip(1 + .4 * S.periodic_noise(n, 5, 24, 1403), .2, 2)
    return np.tanh(fry / np.std(fry) * .26 + pops * .5 + hiss * .20 + .16 * S.periodic_noise(n, 90, 420, 1404, -.3))


# ---------------------------------------------------------------- events, objects and the world
@sfx(.58)
def event_start():
    x = mix(mono(S.bell(293.66, 2.0, .9, 0, 17)) * .8, *[(mono(S.brass(note(k), d, .9, .03)) * .6, at) for k, at, d in (("A3", 0, .12), ("A3", .16, .10), ("D4", .30, .55), ("A4", .30, .55))],
            (run("A5 D6 A6", .06, dec=.6) * .5, .32), thump(150, 58, .3, .03, .08, .9), (thump(150, 52, .4, .03, .1, 1.0), .30))
    return verb_mono(drive(x * .65, 1.3), .28, 1.2, 8000, 104, tail=.5)


@sfx(.29)
def event_tick():
    return verb_mono(mix(bellnote("A5", .7, .22), (ping(note_hz("D7"), .3, .16, 1411, .6), .004), click(.12, 4000, .0008, 1412)), .18, .5, 10000, 105, tail=.16)


@sfx(.78)
def event_done():
    fan = [(mono(S.brass(note(k), d, 1.0, .025)) * .7, at) for k, at, d in (("D4", 0, .11), ("F#4", .14, .11), ("A4", .28, .11), ("D5", .42, .85), ("A4", .42, .85), ("F#4", .42, .85), ("D3", .42, .9))]
    x = mix(*fan, thump(150, 60, .2, .02, .05, .8), (thump(140, 40, .7, .05, .2, 1.5), .42), (warm_chord("D4 F#4 A4 D5", .7, .03, 1, .8) * .6, .42), (run("D5 F#5 A5 D6 F#6 A6", .055, dec=.8) * .6, .44),
            (shatter(1.0, 40, 3000, 9500, 1421, .3, .15) * .2, .43), (mono(S.crash(.8, .6, 8)) * .7, .42))
    return verb_mono(drive(x * .6, 1.4), .32, 1.6, 9500, 106, tail=.6)


@sfx(.56)
def event_fail():
    x = mix(*[(mono(S.brass(note(k), d, .8, .04, bright=.7)) * .7, at) for k, at, d in (("F4", 0, .2), ("D4", 0, .2), ("Eb4", .26, .2), ("C4", .26, .2), ("D4", .52, .5), ("Ab3", .52, .5), ("D3", .52, .55))],
            (thump(120, 38, .6, .05, .17, 1.4), .52), (mono(S.bell(110, 1.6, .7, .5, 18)) * .6, .52), (noise(.4, 150, 1200, .09, 1431) * .4, .52), thump(140, 70, .12, .015, .03, .6))
    return verb_mono(drive(x * .7, 1.4), .28, 1.2, 4500, 107, tail=.4)


@sfx(.34)
def pearl():
    x = mix(ping(note_hz("F#6"), .3, .6, 1441, .5), (ping(note_hz("A6"), .3, .55, 1442, .5), .055), (ping(note_hz("D7"), .5, .75, 1443, .8), .11), (bubble(620, .07, 1.2, .45), 0), (bubble(880, .06, 1.2, .3), .055),
            (ping(note_hz("A7"), .4, .18, 1444, .6), .13))
    return verb_mono(x, .24, .7, 13000, 108, tail=.25)


@sfx(.46)
def valve():
    parts = []
    for i in range(3):
        n = secs(.2)
        f = 610 * (1 + .10 * np.sin(np.pi * np.linspace(0, 1, n))) * (1 + .04 * i)
        rub = svf_bp(saw(f / 6, n), f * 2.1, 7) * .9 + svf_bp(white(n, 1451 + i), f * 3.2, 5) * .5
        parts += [(rub * np.sin(np.pi * np.linspace(0, 1, n)) ** 1.2 * .5, .02 + .215 * i), (latch(1180 + 60 * i, 1455 + i, .45), .01 + .215 * i)]
    x = mix(*parts, (mix(latch(430, 1460, 1.4), thump(190, 62, .22, .02, .055, 1.5), modal([330, 545, 870, 1390], [.4, .35, .25, .15], [.12, .09, .06, .04], .35, 1461)), .68))
    return verb_mono(drive(x * .75, 1.7), .18, .6, 6000, 109, tail=.2)


@sfx(.67)
def anchor_break():
    n = secs(1.1)
    sigh_f = geom(440, 247, n)
    sigh = voice(sigh_f, 1.1, ((700, 4, 1), (1150, 5, .5), (2700, 6, .2)), 1471, .55, .012, 5, .12)
    x = mix(click(1.2, 3400, .002, 1472), thump(260, 40, .6, .03, .14, 1.5), shatter(1.0, 110, 1500, 9500, 1473, .16, .16) * .95, noise(.3, 1500, 9000, .04, 1474) * .6,
            modal([740, 1110, 1665, 2490], [.35, .3, .25, .15], [.3, .22, .15, .1], .8, 1475) * .6, (sigh * .55, .16), (warm_chord("D4 F4 A4", .35, .12, .8, .6, "oo") * .45, .18))
    return verb_mono(drive(x * .7, 1.5), .34, 1.4, 10000, 110, tail=.6)


@sfx(.52)
def forge_hit():
    x = mix(click(1.2, 3200, .0014, 1481), modal([843, 1377, 2219, 3470, 5180], [.6, .55, .42, .28, .16], [.20, .17, .12, .08, .05], .8, 1482), thump(260, 72, .2, .015, .05, 1.5), noise(.06, 900, 5500, .010, 1483) * .6,
            (sparks(.45, .12, 1484, 2.6, 2600) * .45, .01), (modal([851, 1390, 2240], [.16, .13, .1], [.06, .05, .03], .2, 1486), .13))
    return verb_mono(drive(x * .75, 1.9), .18, .7, 9000, 111, tail=.25)


def rustle(dur, seed, lo=1500, hi=9000, rate=70):
    """Paper: crackling noise whose grain level jumps many times a second."""
    n = secs(dur)
    r = rng(seed)
    g = lp(np.repeat(r.uniform(0, 1, n // (SR // rate) + 1) ** 2.5, SR // rate)[:n], 400, 1)
    return bp(white(n, seed + 1), lo, hi) * g * np.sin(np.pi * np.linspace(0, 1, n)) ** .7


@sfx(.46)
def letter():
    x = mix(rustle(.26, 1491) * 1.3, (rustle(.2, 1493, 2200, 10000, 90) * 1.0, .24), (click(.25, 3000, .0012, 1495), .23), (bellnote("F#5", .55, .3) * .7, .34), (bellnote("D6", .55, .35) * .7, .44),
            (ping(note_hz("A6"), .4, .14, 1496, .5), .45))
    return verb_mono(x, .22, .7, 10000, 112, tail=.25)


@sfx(.4)
def radio_on():
    n = secs(.62)
    t = tt(n)
    fz = bp(white(n, 1501), 420, 3400) * (.35 + .65 * np.exp(-t / .10)) * np.clip(1 + .5 * lp(white(n, 1502), 14, 2) / .02, .3, 1.8)
    tune_ = sine(sweep(2300, 640, n, .10) * (1 + .01 * np.sin(TAU * 13 * t)), n) * exp_env(n, .13, .02)
    warm = (sine(100, n) + .5 * sine(200, n) + .3 * sine(300, n)) * np.minimum(t / .2, 1)
    x = mix(latch(1350, 1503, 1.0), thump(210, 110, .07, .01, .016, .7), (fade(fz * .55 + tune_ * .16 + warm * .07 + sparks(.62, .3, 1504, 2.8, 1200) * .3, .01, .22), .045))
    return drive(bp(x, 110, 6500, 1), 1.4)


def blip(f0, f1, formants, seed, dur=.115):
    """A dry little syllable: an old, slightly trembling voice, rounded off so that long lines never tire."""
    return lp(voice(geom(f0, f1, secs(dur)), dur, formants, seed, .10, .022, 9, .014), 3600)


@sfx(.22)
def voice_blip_1():
    return blip(212, 198, ((560, 5, 1), (1120, 6, .45), (2500, 7, .12)), 1511)


@sfx(.24)
def voice_blip_2():
    return blip(196, 218, ((420, 5, 1), (1750, 7, .30), (2550, 7, .14)), 1512, .10)


@sfx(.26)
def voice_blip_3():
    return blip(226, 188, ((660, 5, 1), (1010, 6, .5), (2450, 7, .10)), 1513, .13)


@sfx(.52)
def voice_star():
    n = secs(1.5)
    t = tt(n)
    e = np.minimum(t / .22, 1) ** 1.5 * np.clip((1.5 - t) / .9, 0, 1) ** 1.3
    w = white(n, 1521)
    vowel = curve([(0, 420), (.5, 680), (1.5, 380)], n)
    air = svf_bp(w, vowel, 5) + .55 * svf_bp(w, vowel * 2.3, 7) + .25 * svf_bp(w, 2700, 6)
    tone = mix(mono(S.choir(note("D2") + 12, 1.0, 1, "oo", .2, .5)), mono(S.choir(note("A2") + 12, 1.0, .7, "oo", .3, .5)))[:n]
    x = air * e * .7 + np.pad(tone, (0, n))[:n] * 2.0 + sine(73.4, n) * e * .35 + (ping(note_hz("A6"), 1.5, .05, 1522, .2)[:n] * np.minimum(t / .1, 1))
    return verb_mono(x, .45, 1.8, 5000, 113, tail=.6)


@sfx(.45)
def map_open():
    x = mix(rustle(.34, 1531, 900, 7500, 60) * 1.3, whoosh(.36, [(0, 500), (1, 2600)], 1.0, 1533, .55) * .5, *[(latch(1700 + 140 * i, 1534 + i, .16), .10 + .05 * i) for i in range(5)], (bellnote("D5", .5, .25) * .6, .30),
            (bellnote("A5", .5, .3) * .6, .36), click(.25, 2200, .001, 1540))
    return verb_mono(x, .2, .6, 9000, 114, tail=.2)


@sfx(.43)
def map_close():
    x = mix(rustle(.22, 1541, 900, 7000, 75) * 1.2, whoosh(.24, [(0, 2400), (1, 450)], 1.0, 1543, .3) * .5, bellnote("A5", .4, .16) * .4, (bellnote("D5", .45, .2) * .5, .07), (thump(190, 85, .1, .012, .025, .8), .21), (latch(980, 1544, .6), .21))
    return verb_mono(x, .16, .45, 8000, 115, tail=.12)


@sfx(.63)
def trophy():
    grab = mix(latch(880, 1551, 1.2), thump(210, 70, .16, .015, .04, 1.1), (latch(1420, 1552, .8), .07), noise(.09, 1500, 7000, .02, 1553, .008) * .3)
    chord_ = mix(*[mono(S.brass(note(k), .5, .9, .03)) * .5 for k in "D3 A3 D4 F#4".split()])
    x = mix(grab, (chord_, .13), (run("D5 F#5 A5 D6", .05, dec=.6) * .7, .13), (warm_chord("D4 A4 D5", .4, .04, .9, .5) * .4, .15), (ping(note_hz("A7"), .6, .2, 1554, .6), .33), (thump(130, 52, .4, .035, .11, 1.0), .13),
            (modal([1174, 1932, 3080], [.2, .16, .1], [.25, .18, .1], .6, 1555), .13))
    return verb_mono(drive(x * .65, 1.4), .28, 1.0, 9000, 116, tail=.35)


@sfx(.34)
def reconnect():
    return verb_mono(mix(bellnote("A4", .6, .22), (bellnote("E5", .5, .26) * .9, .16), mono(S.glass(note("A3"), .2, .6, .06, .3)) * .5), .2, .7, 6000, 117, tail=.22)


@sfx(.47)
def reconnected():
    x = mix(run("A4 E5 F#5", .075, dec=.4) * .8, (bellnote("D5", .9, .6), .225), (warm_chord("D4 F#4 A4 D5", .3, .05, .9, .55) * .65, .22), (ping(note_hz("D7"), .5, .12, 1561, .5), .24))
    return verb_mono(x, .26, 1.0, 8000, 118, tail=.35)


# ---------------------------------------------------------------- island weapons
@sfx(.5)
def shot_bow():
    string = mono(S.pluck(note("D3"), .35, 1, .9)) * .9 + np.pad(mono(S.pluck(note("D4"), .2, .8, .9)) * .4, (0, secs(.35) - secs(.2)))
    comet = whoosh(.42, [(0, 5200), (.2, 3000), (1, 700)], 1.5, 1571, .10) * 1.1
    trail = mix(*[(ping(note_hz(k), .22, .3 - .04 * i, 1573 + i, .6), .02 + .035 * i) for i, k in enumerate("A7 F#7 D7 A6 F#6".split())])
    x = mix(click(1.1, 3400, .0012, 1572), string, thump(330, 88, .16, .012, .035, 1.2), comet, trail * .55)
    return verb_mono(drive(x * .75, 1.7), .22, .6, 10000, 119, tail=.22)


@sfx(.46)
def bow_draw():
    n = secs(.56)
    u = np.arange(n) / n
    f = geom(147, 294, n)
    ten = svf_bp(saw(f, n) + .5 * saw(f * 1.005, n, .4), geom(600, 2600, n), 2.2) * u ** 1.4
    creak = [(modal([640 + 26 * i, 1120 + 40 * i, 1890], [.5, .4, .2], [.010, .007, .004], .05, 1581 + i) * (.35 + .4 * i / 13), .02 + .52 * (i / 14) ** .85) for i in range(14)]
    return fade(mix(latch(1500, 1580, .3), ten * .35, *creak, noise_sweep(.56, 900, 6500, 2, 1595) * u ** 2 * .3), 0, .03)


@sfx(.35, True)
def flame_loop():
    n = 2 * SR
    t = tt(n)
    lick = np.clip(1 + .42 * S.periodic_noise(n, 7, 26, 1601), .2, 2.4)
    x = S.periodic_noise(n, 90, 500, 1602, -.2) * .55 * lick + S.periodic_noise(n, 500, 2600, 1603, -.4) * .55 * lick ** 1.4 + S.periodic_noise(n, 2600, 8500, 1604, -.5) * .26 * np.clip(lick, .5, 2)
    r = rng(1605)
    crackle = np.zeros(n)
    np.add.at(crackle, r.integers(0, n, 70), r.standard_normal(70))
    crackle = S.circ(lambda y: hp(lp(y, 7000, 1), 1500), crackle)
    return np.tanh((x + crackle / np.max(np.abs(crackle)) * .7 + .18 * np.sin(TAU * 61 * t) * lick) * .8)


@sfx(.51)
def shot_flame():
    x = mix(click(.35, 2400, .0018, 1611), noise_sweep(.16, 700, 2600, .8, 1612) * exp_env(secs(.16), .038, .004) * 1.6, thump(170, 72, .14, .02, .03, 1.1), noise(.12, 1800, 7000, .02, 1613, .003) * .35)
    return drive(x * .8, 1.6)


@sfx(.51)
def shot_disc():
    n = secs(.42)
    t = tt(n)
    wob = np.sin(TAU * 15 * t)
    tone = sine(sweep(880, 392, n, .12) * (1 + .055 * wob), n) + .35 * sine(sweep(1760, 784, n, .12) * (1 + .055 * wob), n)
    spin = svf_bp(white(n, 1621), sweep(4200, 1300, n, .12) * (1 + .22 * wob), 2.2) * (.65 + .35 * wob)
    m = secs(.05)
    scratch = svf_bp(white(m, 1622) + saw(geom(900, 260, m), m), geom(3600, 1100, m), 2) * exp_env(m, .02, .001)
    x = mix(click(.9, 3000, .0013, 1623), scratch * 1.1, thump(290, 92, .14, .012, .03, 1.2), tone * exp_env(n, .11, .004) * .34, spin * exp_env(n, .13, .006) * 1.0)
    return verb_mono(drive(x * .8, 1.7), .15, .4, 8000, 120, tail=.14)


@sfx(.41)
def disc_bounce():
    n = secs(.2)
    twang = sine(740 * (1 + .06 * np.sin(TAU * 21 * tt(n)) * np.exp(-tt(n) / .08)), n) * exp_env(n, .05, .0008)
    x = mix(click(.9, 3600, .0009, 1631), twang * .55, modal([1480, 2290, 3710], [.35, .25, .14], [.03, .02, .012], .16, 1632), thump(340, 150, .07, .008, .016, .8))
    return verb_mono(drive(x * .8, 1.4), .12, .35, 9000, 121, tail=.1)


@sfx(.57)
def shot_needle():
    n = secs(.11)
    z = sine(geom(1750, 3900, n), n) * exp_env(n, .026, .0008)
    x = mix(click(.6, 5000, .0006, 1641), z * .6, noise(.06, 3500, 11000, .010, 1642, .001) * .5, thump(620, 300, .04, .006, .009, .5), (ping(note_hz("A7"), .12, .14, 1643, .4), .02))
    return verb_mono(x, .1, .25, 12000, 122, tail=.06)


@sfx(.49)
def needle_pop():
    r = rng(1651)
    sc = [note_hz(k) for k in "D6 F#6 A6 D7 F#7 A7".split()]
    pops = [(mix(thump(820 + 130 * i, 340, .05, .006, .010, .7), click(.5, 4600, .0007, 1652 + i), ping(sc[i % 6], .2, .4, 1670 + i, .6)), .013 * i + r.uniform(0, .005)) for i in range(9)]
    x = mix(*pops, thump(300, 82, .2, .015, .045, 1.4), noise(.2, 900, 6500, .03, 1680, .002) * .7, (shatter(.3, 26, 2800, 9500, 1681, .07, .05) * .35, .05))
    return verb_mono(drive(x * .7, 1.6), .2, .55, 11000, 123, tail=.2)


# Longest useful length per effect; ringing tails are eased out over the final 45 %. Leave out sounds that peak at the end.
CAPS = dict(downed=2.0, level_up=2.0, card_open=.8, card_pick=.9, card_legendary=2.7, chest_open=1.9, altar=2.1, buy=.8, spell_ready=.8, spell_dome=1.9,
            spell_swarm=1.0, reaction=1.3, revived=1.9, heal=1.1, ui_ready=.75, jumppad=.7, jump_double=.42, beacon_start=2.3, beacon_done=4.2,
            boss_death=4.6, boss_intro=3.8, player_join=.95, spell_frost=1.1, hit_crit=.32,
            skill_gunner=1.4, skill_runner=.95, skill_tank=.65, slam=1.7, skill_star=1.8, star_hit=.6, skill_ready=.75, shot_sub=.2, shot_tail=1.05,
            casing_1=.35, casing_2=.35, shard_break=.6, ignite=.45, freeze=.5, zap=.3, whiz=.3, dodge=.62, streak=.35, ammo_low=.2, ghost_cut=.48,
            reload_nova=.7, duel_hit=.25, ricochet=.42, style_pick=2.2, tree_buy=1.35, tree_refund=.95, hook_strike=.5,
            tide_fall=2.5, splash_1=.55, splash_2=.65, geyser=1.25, gaze_end=1.5, crab_block=.5,
            cog_bounce=.55, gunner_shot=.45, doll_scream=1.1, doll_crack=.35, weaver_cast=.6, brute_throw=.65,
            elite_spawn=1.3, tear_wave=1.4, event_start=1.4, event_tick=.45, event_done=2.0, event_fail=1.5, pearl=.6, anchor_break=1.7, forge_hit=.75,
            letter=.95, voice_star=1.9, map_open=.75, map_close=.45, trophy=1.2, reconnect=.6, reconnected=1.0, shot_bow=.55, shot_disc=.5,
            disc_bounce=.25, shot_needle=.2, needle_pop=.5)


# ---------------------------------------------------------------- the second arsenal
@sfx(.5)
def shot_salute():
    x = gunbody(3000, 320, 3800, .032, 380, 84, 1701, 2.4)
    return verb_mono(mix(x, (noise_sweep(.16, 5200, 1500, 1.8, 1702) * exp_env(secs(.16), .05, .004) * .3, .01)), .16, .35, 7000, 121, tail=.16)


@sfx(.36)
def shot_spinner():
    x = mix(click(1.0, 3600, .0009, 1711), noise(.09, 500, 4200, .014, 1712, .0002), thump(330, 96, .09, .009, .022, 1.2), modal([1650, 2740], [.14, .1], [.012, .009], .05, 1713))
    return fade(drive(x * .8, 2.4)[:secs(.11)], 0, .04)


@sfx(.5)
def shot_hopper():
    boing = sine(sweep(340, 760, secs(.2), .06), secs(.2)) * exp_env(secs(.2), .05, .003) * .4
    return verb_mono(mix(gunbody(2800, 300, 3600, .028, 360, 90, 1721, 2.2), (boing, .012), (ping(1900, .2, .16, 1722), .02)), .16, .35, 8000, 122, tail=.16)


@sfx(.5)
def shot_swift():
    n = secs(.34)
    spin = svf_bp(white(n, 1731), sweep(5200, 1800, n, .12) * (1 + .3 * np.sin(TAU * 26 * tt(n))), 2.6) * exp_env(n, .11, .006)
    return verb_mono(drive(mix(click(.8, 3400, .001, 1732), spin * 1.2, modal([2150, 3480, 5620], [.3, .22, .14], [.07, .05, .03], .3, 1733), thump(300, 110, .1, .01, .025, .9)) * .8, 1.6), .18, .4, 9000, 123, tail=.16)


@sfx(.75)
def shot_cannon():
    steam = noise_sweep(.4, 6500, 1400, .8, 1741) * exp_env(secs(.4), .11, .03) * .35
    return verb_mono(drive(mix(gunbody(1500, 90, 2000, .085, 190, 36, 1742, 3.0), modal([212, 347, 561], [.5, .32, .2], [.12, .09, .06], .45, 1743), (steam, .03)), 1.5), .25, .7, 3800, 124, tail=.4)


@sfx(.55)
def shot_mine():
    n = secs(.22)
    tube = svf_bp(white(n, 1751), sweep(700, 210, n, .04), 2.4) * exp_env(n, .05)
    return verb_mono(drive(mix(click(.5, 1600, .002, 1752), thump(250, 66, .28, .025, .06, 1.3), tube), 1.9), .18, .4, 4500, 125, tail=.2)


@sfx(.45)
def mine_set():
    return verb_mono(mix(latch(820, 1761, .9), (latch(1240, 1762, .6), .06), (ping(1480, .16, .2, 1763), .07)), .14, .3, 8000, 126, tail=.12)


@sfx(.34)
def shot_thread():
    n = secs(.24)
    hum = (saw(np.full(n, 220.0), n) + saw(np.full(n, 331.0), n, .3) + .6 * saw(np.full(n, 443.0), n, .6)) * .3
    x = svf_bp(hum, sweep(2600, 1500, n, .1), 1.4) + noise(.24, 3000, 9000, .1, 1771, .01) * .12
    return fade(drive(x * np.minimum(1, tt(n) / .02), 1.5), .004, .11)


@sfx(.48)
def shot_pleiad():
    bells = mix(*[(ping(note_hz(k), .34, .34 - .05 * i, 1781 + i, .7), .03 * i) for i, k in enumerate("D7 A6 F#7".split())])
    return verb_mono(mix(click(.5, 3600, .001, 1785), bells, whoosh(.3, [(0, 3800), (.3, 2400), (1, 900)], 1.4, 1786, .12) * .6, thump(260, 90, .12, .012, .03, .8)), .26, .7, 10000, 127, tail=.26)


@sfx(.46)
def shot_match():
    return fade(mix(whoosh(.24, [(0, 900), (.4, 3600), (1, 1300)], 1.7, 1791, .4), (modal([2900, 4650], [.07, .05], [.06, .04], .2, 1792), .05)), .002, .04)


@sfx(.55)
def shot_scythe():
    return fade(mix(whoosh(.4, [(0, 420), (.45, 1900), (1, 520)], 1.4, 1801, .45), whoosh(.36, [(0, 180), (.45, 520), (1, 200)], 1.0, 1802, .45) * .7), .003, .06)


@sfx(.58)
def blade_hit():
    x = mix(click(1.0, 2600, .0014, 1811), noise(.12, 700, 5200, .022, 1812), thump(240, 72, .16, .014, .04, 1.3), (shatter(.18, 9, 2600, 8200, 1813, .05) * .3, .006), modal([1340, 2210, 3620], [.2, .15, .1], [.05, .035, .02], .2, 1814))
    return verb_mono(drive(x * .8, 2.0), .14, .3, 7000, 128, tail=.14)


# ---------------------------------------------------------------- voices of the islands: heard now and then around the player
@sfx(.5)
def isle_drip():
    a = sum((np.pad(sweep(f * .72, f, secs(.16), .02) * exp_env(secs(.16), .035), (secs(t), secs(.6 - t))) * v) for f, t, v in ((1180, 0, 1), (1560, .13, .6), (980, .34, .4)))
    return verb_mono(a, .55, 1.8, 5200, 2101, tail=1.8)


@sfx(.5)
def isle_bird():
    """A night bird that sings like a glass whistle."""
    parts = []
    for i, (f0, f1, d, t) in enumerate(((1750, 2150, .16, 0), (2150, 2050, .1, .2), (2050, 2680, .26, .34), (2300, 1720, .34, .72))):
        n = secs(d)
        f = geom(f0, f1, n) * (1 + .012 * np.sin(TAU * 23 * tt(n)))
        parts.append(((sine(f, n) + .16 * sine(f * 2.01, n)) * np.hanning(n) ** .7 * (.8 if i % 2 else 1), t))
    return verb_mono(mix(*parts), .5, 2.2, 6500, 2102, tail=2.0)


@sfx(.5)
def isle_leaves():
    n = secs(2.4)
    grain = np.clip(svf_bp(white(n, 2103), curve([(0, 1800), (.45, 3600), (1, 1500)], n), .8), -1, 1)
    gust = curve([(0, 0), (.4, 1), (.65, .55), (1, 0)], n) * (.6 + .4 * np.abs(lp(white(n, 2104), 9) * 30).clip(0, 1))
    return verb_mono(grain * gust, .3, 1.2, 6000, 2104, tail=.8)


@sfx(.5)
def amber_creak():
    """Old wood and a brass hinge that give way to the wind."""
    n = secs(1.1)
    rate = curve([(0, 34), (.4, 62), (.7, 48), (1, 22)], n)
    slip = (np.diff(np.floor(np.cumsum(rate) / SR), prepend=0) > 0) * (.6 + .4 * rng(2105).random(n))
    body = sum(svf_bp(slip * 30, f, 14) * g for f, g in ((310, 1), (545, .7), (910, .5), (1480, .25)))
    return verb_mono(body * curve([(0, .2), (.3, 1), (.8, .7), (1, 0)], n), .45, 1.6, 4200, 2106, tail=1.4)


@sfx(.5)
def amber_steam():
    n = secs(1.7)
    x = svf_bp(white(n, 2107), curve([(0, 5200), (.15, 3300), (1, 1300)], n), .7) * curve([(0, 0), (.03, 1), (.3, .5), (1, 0)], n)
    whistle = sine(geom(1240, 880, n), n) * curve([(0, 0), (.1, .1), (.35, .05), (1, 0)], n)
    return verb_mono(x + whistle, .35, 1.5, 5000, 2108, tail=1.2)


@sfx(.5)
def amber_bell():
    """A clock tower somewhere below strikes twice."""
    f = 174.6
    one = modal([f, f * 2.02, f * 2.41, f * 3.01, f * 4.18, f * 5.43], [1, .7, .6, .35, .22, .12], [1.5, 1.0, .8, .6, .35, .2], 3.0, 2109)
    return lp(verb_mono(mix(one, (one * .6, 1.25)), .6, 3.2, 3000, 2110, tail=2.4), 2600)


@sfx(.5)
def waste_crack():
    x = mix(click(1, 3100, .002, 2111), (shatter(.7, 16, 1900, 6800, 2112, .16) * .55, .05), (modal([1420, 2380, 3910], [.6, .4, .25], [.12, .08, .05], .5, 2113), .01), (click(.5, 2500, .002, 2114), .42))
    return verb_mono(x, .6, 2.8, 6000, 2115, tail=2.4)


@sfx(.5)
def waste_sigh():
    """Something very large breathes out under the glaze."""
    n = secs(3.4)
    env = np.hanning(n) ** 1.3
    air = svf_bp(white(n, 2116), curve([(0, 320), (.4, 760), (1, 240)], n), 3.5)
    low = sum(sine(geom(f * 1.03, f * .94, n), n) * g for f, g in ((98, .4), (147.6, .25), (208, .14)))
    return verb_mono((air + low) * env, .6, 3.5, 2600, 2117, tail=2.6)


@sfx(.5)
def waste_glass():
    parts = [(modal([f, f * 2.76, f * 5.4], [1, .3, .1], [1.1, .5, .2], 2.2, 2118 + i) * v, t) for i, (f, t, v) in enumerate(((1174.7, 0, .8), (1108.7, .55, .6), (830.6, 1.3, .7)))]
    return verb_mono(mix(*parts), .65, 3.4, 5200, 2122, tail=2.6)


# ---------------------------------------------------------------- the abyss
def breath(dur, f, seed, q=2.4, voice=0.0, falls=.8):
    """Air through a throat: noise in a moving formant, and if asked a low voice under it."""
    n = secs(dur)
    env = curve([(0, 0), (.28, 1), (.5, .75), (1, 0)], n) ** 1.4
    pts = curve([(0, f * .7), (.35, f), (1, f * falls)], n)
    x = svf_bp(white(n, seed), pts, q) + .5 * svf_bp(white(n, seed + 1), pts * 2.7, q * 1.6)
    if voice:
        g = geom(f * .13, f * .09, n) * (1 + .012 * np.sin(TAU * 5.1 * tt(n)))
        x = x + voice * svf_bp(saw(g, n), pts, 3)
    return x * env


@sfx(.42)
def deep_drip():
    x = mix(*[(ping(f, .16, a, 3001 + i, .4) * .8 + 0, t) for i, (f, t, a) in enumerate(((1480, 0, .9), (930, .035, .5), (1310, .62, .28)))])
    return verb_mono(x, .8, 4.4, 4200, 3010, tail=3.6)


@sfx(.5)
def deep_metal():
    """Somewhere far a hook is let go and drags over iron."""
    n = secs(1.6)
    drag = svf_bp(white(n, 3011), 900 + 500 * np.sin(TAU * 1.3 * tt(n)), 5) * (np.abs(np.sin(TAU * 11 * tt(n))) ** 3) * np.hanning(n) * .5
    hitx = modal([196, 311, 467, 742, 1190], [.8, .6, .5, .3, .2], [1.4, 1.1, .8, .5, .3], 2.4, 3012)
    return lp(verb_mono(mix(hitx * .7, (drag, .5)), .75, 4.6, 2600, 3013, tail=3.6), 2400)


@sfx(.55)
def deep_breath():
    """Right behind the shoulder: in, and after too long, out."""
    return verb_mono(mix(breath(1.1, 1150, 3021, 2.2, 0, 1.3) * .7, (breath(1.9, 620, 3023, 2.6, .5), 1.7)), .28, 1.4, 3600, 3025, tail=.9)


@sfx(.5)
def deep_bell():
    f = 98.0
    x = modal([f, f * 1.19, f * 2.0, f * 2.52, f * 3.03, f * 4.2], [1, .6, .7, .4, .25, .12], [3.4, 2.6, 2.0, 1.3, .9, .4], 5.0, 3031)
    return lp(verb_mono(x, .85, 5.2, 1700, 3032, tail=4), 1500)


@sfx(.45)
def deep_china():
    """A shard rolls down a heap and settles."""
    r = rng(3041)
    x = mix(*[(modal([f, f * 2.31, f * 3.9], [.5, .3, .15], [.09, .05, .03], .3, 3042 + i) * a, t)
              for i, (f, t, a) in enumerate((1500 * 1.9 ** r.uniform(), .08 * i ** 1.35 + r.uniform(0, .05), .9 * .86 ** i) for i in range(12))])
    return verb_mono(x, .6, 3.2, 6000, 3055, tail=2.6)


@sfx(.5)
def deep_whisper():
    """Several mouths at once, and not a word to make out."""
    r = rng(3061)
    parts = []
    for v in range(3):
        at = v * .23
        for i in range(7):
            d = r.uniform(.07, .2)
            n = secs(d)
            f = r.choice([900, 1500, 2300, 3400]) * r.uniform(.85, 1.15)
            parts.append((svf_bp(white(n, 3062 + v * 20 + i), np.full(n, f), 4) * np.hanning(n) * r.uniform(.4, 1), at))
            at += d * r.uniform(.8, 1.7)
    return verb_mono(mix(*parts), .5, 2.8, 5200, 3140, tail=2.2)


LULL = "A5 C6 E6 D6 C6 B5".split()


@sfx(.55)
def deep_lull():
    """A humming voice; it comes to the middle of the song and stops, always there."""
    t, parts = 0, []
    for i, k in enumerate(LULL):
        d = (.62, .4, .62, .4, .62, 1.3)[i]
        n = secs(d + .25)
        f = note_hz(k) / 2 * (1 + .011 * np.sin(TAU * 5 * tt(n)) * np.minimum(tt(n) / .3, 1)) * curve([(0, .97), (.12, 1), (1, .995 if i < 5 else .9)], n)
        v = (sine(f, n) + .3 * sine(f * 2, n) + .1 * sine(f * 3, n) + .1 * svf_bp(white(n, 3150 + i), f * 2, 3)) * np.sin(np.pi * np.linspace(0, 1, n)) ** .6
        parts.append((v * (.8 if i < 5 else .55), t))
        t += d
    return lp(verb_mono(mix(*parts), .62, 3.4, 3000, 3160, tail=2.8), 2600)


@sfx(.45)
def deep_box():
    """A music box somebody has wound for two turns only."""
    parts = [(boxnote(k, .7) * (1 - .06 * i), .34 * i * (1 + .07 * i)) for i, k in enumerate("A5 E6 C6 F6 E6".split())]
    return verb_mono(mix(*parts, (click(.4, 2400, .002, 3171), 2.7)), .65, 3.6, 5000, 3172, tail=3)


@sfx(.55)
def deep_step():
    """Bare feet on wet stone. They stop when you do."""
    one = mix(thump(120, 52, .16, .02, .04, 1.1), noise(.12, 300, 2600, .025, 3181, .004) * .8, (noise(.09, 1800, 6000, .02, 3182, .01) * .35, .06))
    return verb_mono(mix(one, (one * .8, .56), (one * .95, 1.1), (one * .6, 1.52)), .5, 2.2, 3000, 3183, tail=1.6)


@sfx(.75)
def deep_sigh():
    """The little lamp lets its breath go. In a moment it will be dark."""
    n = secs(1.3)
    tone = sine(geom(740, 392, n) * (1 + .02 * np.sin(TAU * 7 * tt(n))), n) + .3 * sine(geom(1480, 784, n), n)
    return verb_mono(mix(breath(1.4, 1500, 3191, 1.8, 0, .5) * .8, tone * curve([(0, 0), (.12, 1), (.55, .5), (1, 0)], n) * .5), .45, 2.0, 5000, 3193, tail=1.4)


@sfx(.95)
def deep_snuff():
    """All light goes at once, and the room falls in after it."""
    n = secs(.5)
    suck = svf_bp(white(n, 3201), geom(500, 5200, n), 1.2) * np.linspace(0, 1, n) ** 3
    low = secs(2.4)
    drop = sine(geom(92, 27, low), low) * exp_env(low, .8, .004)
    x = mix(suck * .9, (thump(150, 30, 1.2, .06, .4, 1.6), .47), (drop * .9, .48), (noise(1.4, 60, 420, .4, 3202) * .8, .48))
    return verb_mono(drive(x, 1.8), .35, 2.6, 2400, 3203, tail=1.8)


@sfx(.95)
def deep_lunge():
    """An inhaled scream."""
    n = secs(1.0)
    f = geom(240, 1250, n) * (1 + .05 * np.sin(TAU * 31 * tt(n)))
    x = (saw(f, n) + saw(f * 1.06, n, .3) + saw(f * 1.51, n, .6) * .6) * .4
    x = svf_bp(x, geom(700, 3200, n), 1.6) + svf_bp(white(n, 3211), geom(900, 6000, n), 1.4) * .9
    return verb_mono(drive(x * np.linspace(.05, 1, n) ** 1.7, 2.2), .4, 1.6, 6000, 3212, tail=1)


@sfx(.6)
def deep_slip():
    n = secs(.8)
    x = svf_bp(white(n, 3221), geom(3600, 260, n), 1.6) * exp_env(n, .22, .01) + sine(geom(320, 52, n), n) * exp_env(n, .2, .005) * .7
    return verb_mono(x, .5, 2.4, 3600, 3222, tail=1.6)


@sfx(.8)
def deep_slap():
    x = mix(click(1, 1800, .003, 3231), thump(210, 48, .4, .02, .1, 1.5), noise(.14, 500, 4200, .03, 3232) * .9, (shatter(.4, 14, 1800, 6000, 3233, .1) * .35, .03))
    return verb_mono(drive(x, 1.9), .3, 1.2, 4500, 3234, tail=.7)


@sfx(.6)
def deep_sniff():
    """Two short pulls of air: it has smelt somebody."""
    a = breath(.2, 2100, 3241, 1.8, 0, 1.4)
    return verb_mono(mix(a, (a * .8, .26), (breath(.55, 900, 3243, 2.5, .9, .6) * .9, .56)), .3, 1.2, 5000, 3245, tail=.6)


@sfx(.9)
def deep_rise():
    """Something that was over begins again, backwards."""
    x = mix(modal([311, 370, 622, 932], [.7, .5, .4, .2], [.9, .7, .5, .3], 1.5, 3251), shatter(1.0, 22, 1600, 6500, 3252, .3) * .4)
    x = x[::-1] * np.linspace(.1, 1, len(x)) ** 2
    return verb_mono(mix(x, (thump(80, 40, .4, .03, .1, .9), len(x) / SR - .02)), .4, 1.8, 4500, 3253, tail=1.2)


@sfx(1.0)
def deep_finish():
    """The blow that ends it: porcelain, iron, and warm breath rushing out."""
    x = mix(click(1.3, 2600, .003, 3261), thump(260, 36, .6, .025, .14, 1.8), shatter(.55, 34, 1700, 8000, 3262, .09) * .8, noise(.25, 200, 2600, .06, 3263) * 1.1,
            (breath(.8, 1300, 3264, 1.4, 0, .4) * .7, .08), (run("A4 E5 A5", .05, bellnote, 1.0, vel=.6) * .4, .1))
    return verb_mono(drive(x, 2.0), .28, 1.2, 6000, 3266, tail=.8)


@sfx(1.0)
def deep_heart_die():
    x = mix(thump(120, 26, 1.6, .08, .5, 1.8), noise(1.2, 60, 700, .3, 3271) * .9, (shatter(1.2, 50, 1500, 7000, 3272, .3) * .6, .06),
            (S.choir(57, 1.8, 1.0, "ah", .05, 1.2)[0] * .5, .12))
    return verb_mono(drive(x, 1.8), .45, 3.0, 5000, 3273, tail=2.2)


@sfx(.9)
def deep_beat():
    """One beat of a heart too big for its room."""
    a = mix(thump(86, 31, .55, .04, .16, 1.6), noise(.3, 50, 260, .08, 3281) * .8)
    return verb_mono(drive(mix(a, (a * .7, .27)), 1.8), .4, 2.4, 1400, 3282, tail=1.4)


@sfx(.8, loop=True)
def deep_wall():
    """The dark that walks: a landslide that never lands, with voices in it."""
    n = secs(4)
    t = tt(n)
    x = S.periodic_noise(n, 30, 190, 3291, -.4) * (1 + .4 * np.sin(TAU * .75 * t)) + .5 * S.periodic_noise(n, 190, 900, 3292, -.6) * (1 + .5 * np.sin(TAU * 1.25 * t + 1))
    for k, f in enumerate((73.5, 77.75, 110.25, 116.5)):
        x = x + .35 * np.sin(TAU * f * t + 3 * np.sin(TAU * .5 * t + k)) * np.std(x)
    v = S.periodic_noise(n, 700, 2400, 3295, -.3)
    return x + .22 * v * np.maximum(0, np.sin(TAU * 1.0 * t)) ** 3 * np.std(x) / np.std(v)


@sfx(.5, loop=True)
def bot_hum():
    """What he hums: hardly a tune, warm as a stove. It has the middle of the song."""
    n = secs(8)
    out = np.zeros(n)
    for i, (k, at, d) in enumerate((("A3", .1, 1.1), ("C4", 1.2, .8), ("E4", 2.0, 1.1), ("D4", 3.1, .7), ("C4", 3.8, 1.0), ("E4", 4.9, .8), ("G4", 5.7, .9), ("A3", 6.7, 1.1))):
        m = secs(d)
        f = note_hz(k) * (1 + .008 * np.sin(TAU * 4.7 * tt(m)))
        v = (sine(f, m) + .35 * sine(f * 2, m) + .16 * sine(f * 3, m) + .06 * np.sign(sine(f, m))) * np.sin(np.pi * np.linspace(0, 1, m)) ** .7
        j = secs(at)
        out[j:j + m] += v
    return out + .05 * S.periodic_noise(n, 90, 500, 3301, -.4) / 1.0


@sfx(.55, loop=True)
def heart_loop():
    n = secs(1.5)
    out = np.zeros(n)
    for at, a in ((.02, 1.0), (.33, .65)):
        b = mix(thump(74, 34, .45, .04, .12, 1.4), noise(.2, 50, 300, .05, 3311) * .5) * a
        j = secs(at)
        out[j:j + len(b)] += b
    return fade(out, .002, .1)


@sfx(.85)
def shot_vein():
    """Not gunpowder: a wet snap and a drop of iron."""
    n = secs(.3)
    x = mix(click(1.0, 2300, .0022, 3321), thump(190, 58, .22, .015, .05, 1.4), noise(.14, 300, 2600, .028, 3322) * 1.0,
            svf_bp(white(n, 3323), geom(3200, 480, n), 2.6) * exp_env(n, .05, .002) * .7, (ping(620, .1, .3, 3324, .4), .03))
    return verb_mono(drive(x, 2.6), .16, .5, 5200, 3325, tail=.22)


@sfx(1.0)
def shot_maw():
    """Jaws."""
    n = secs(.45)
    growl = svf_bp(saw(geom(150, 62, n) * (1 + .1 * np.sin(TAU * 38 * tt(n))), n), geom(1300, 380, n), 1.6) * exp_env(n, .12, .003)
    x = mix(click(1.4, 1500, .003, 3331), growl * 1.2, thump(170, 34, .45, .02, .11, 1.7), noise(.2, 160, 3400, .05, 3332) * 1.1, (click(.8, 2900, .002, 3333), .11))
    return verb_mono(drive(x, 2.8), .22, .7, 4200, 3334, tail=.36)


@sfx(.5)
def shot_pupil():
    n = secs(.24)
    x = (sine(np.full(n, 466.0), n) + sine(np.full(n, 493.9), n) + .7 * sine(np.full(n, 698.5), n) + .4 * saw(np.full(n, 116.5), n)) * .35 + noise(.24, 1800, 6000, .1, 3341, .01) * .1
    return fade(drive(x * np.minimum(1, tt(n) / .02), 1.7), .004, .11)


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
