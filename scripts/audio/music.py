"""VASTRO score. One original motif (A-D-E-A, the lamp being lifted, then a falling answer) in every cue."""
import sys

import numpy as np

import synth as S
from synth import Song, lead_voices, bass_note, chord, tune, note, impulse, secs

THEME = ("A4:.5 D5:.5 E5:1 A5:2 | G5:1.5 E5:.5 F5:1 C5:1 | D5:.5 E5:.5 F5:1 A5:1.5 F5:.5 | E5:3 r:1 | "
         "A4:.5 D5:.5 E5:1 C6:2 | Bb5:1.5 A5:.5 G5:1 F5:1 | D5:.5 F5:.5 A5:1 G5:1 F5:1 | E5:1.5 D5:.5 C#5:2")
LIFT = ("C6:1.5 A5:.5 G5:1 A5:1 | G5:1.5 E5:.5 C5:2 | F5:1.5 E5:.5 D5:1 A5:1 | F5:2 G5:1 A5:1 | "
        "Bb5:1.5 A5:.5 G5:1 D5:1 | A5:1.5 G5:.5 F5:1 C5:1 | D5:1 Eb5:1 G5:1 Bb5:1 | A5:2 E5:1 C#5:1")
CALL = ("A3:.5 D4:.5 E4:1 A4:2 | A4:3 r:1 | F3:.5 Bb3:.5 C4:1 F4:2 | E4:3 r:1 | "
        "A3:.5 D4:.5 F4:1 A4:2 | C5:2 A4:2 | Bb4:2 G4:1 F4:1 | E4:2 C#4:2")

VAMP_CH = ["Dm9", "Dm9", "Bbmaj7", "C", "Dm", "F", "Gm7", "A7"]
THEME_CH = ["Dm9", "C/E", "Bbmaj7", "Am7", "Dm7", "Gm7", "Bbmaj7", "A7"]
LIFT_CH = ["Fmaj7", "C/E", "Dm7", "Bbmaj7", "Gm7", "F/A", "Ebmaj7", "A7"]
CLIMB_CH = ["Bbmaj7", "C", "Dm7", "Am7", "Fmaj7/A", "Gm7", "Bbmaj7", "A7"]
GRID = VAMP_CH + THEME_CH + LIFT_CH + CLIMB_CH


def shift(t, beats=0, semis=0):
    return [(b + beats, m + semis, d) for b, m, d in t]


def halves(name):
    """Dominant bars open as a suspension and resolve on beat three."""
    return [(0, "A7sus", 2), (2, "A7", 2)] if name == "A7" else [(0, name, 4)]


def pads(song, bus, chords, start, inst, gain=1.0, lo=53, hi=74, over=.35, **kw):
    ev = [(i * 4 + b, c, d) for i, name in enumerate(chords) for b, c, d in halves(name)]
    for (b, _, d), v in zip(ev, lead_voices([e[1] for e in ev], lo, hi)):
        for j, m in enumerate(v):
            song.add(bus, inst(m, round(d * song.spb / S.SR + over, 3), **kw), start + b, gain, (j - 1.5) * .28)


def echo(song, bus, sig, beat, gain, p, times=(.75, 1.5), falls=(.38, .17)):
    song.add(bus, sig, beat, gain, p)
    for i, (d, g) in enumerate(zip(times, falls)):
        song.add(bus + "_echo", sig, beat + d, gain * g, (-.6 if i % 2 == 0 else .6))


def arp_notes(name, lo, hi):
    pcs = chord(name)[2]
    return [m for m in range(lo, hi + 1) if m % 12 in pcs]


# Seeds picked by search: their responses are the flattest across A3-A6, so no melody note rings out of the reverb.
HALL = dict(t60=2.9, bright=7000, predelay=.024, seed=161, lowcut=220)
PLATE = dict(t60=1.5, bright=16000, predelay=.010, seed=201, lowcut=300)
ROOM = dict(t60=.55, bright=9000, predelay=.004, seed=4, lowcut=150)


def irs():
    return {"hall": impulse(**HALL), "plate": impulse(**PLATE), "room": impulse(**ROOM)}


# ---------------------------------------------------------------- menu
def menu():
    s = Song(76, 96)
    r = S.rng(11)
    grid = THEME_CH + LIFT_CH + CLIMB_CH
    for sec, (mel, ch) in enumerate([(THEME, THEME_CH), (LIFT, LIFT_CH), (THEME, CLIMB_CH)]):
        t0 = sec * 32
        for b, m, d in tune(mel):
            v = .95 if b % 1 == 0 else .78
            jit = abs(r.normal(0, .005))
            if sec == 1:
                echo(s, "lead", S.celesta(m, v), t0 + b, .85, .08)
                s.add("glasslead", S.glass(m, d * .79 + .1, att=.12, rel=.9), t0 + b, .55, -.1)
            else:
                echo(s, "lead", S.musicbox(m + (12 if sec == 2 else 0), v), t0 + b, .95 if sec == 0 else .72, .05)
                if sec == 2:
                    s.add("lead", S.celesta(m, v * .9), t0 + b, .7, -.15, jit)
        pads(s, "glass", ch, t0, S.glass, .8, 55, 74, .5, att=.9)
        if sec:
            pads(s, "choir", ch, t0, S.choir, .8, 50, 69, .4, vowel="oo" if sec == 1 else "ah", att=.7)
        # Music-box comb: a rocking broken chord, thinner in the first verse.
        for i, name in enumerate(ch):
            for hb, nm, hd in halves(name):
                ns = arp_notes(nm, 57, 81)
                pat = [0, 2, 4, 2, 5, 4, 2, 4] if sec != 1 else [0, 3, 2, 4, 3, 5, 4, 6]
                for k in range(int(hd * 2)):
                    kk = k + int(hb * 2)
                    m = ns[min(pat[kk % 8], len(ns) - 1)]
                    v = (.62, .40, .5, .42)[kk % 4]
                    late = abs(r.normal(0, .007))
                    if sec == 0:
                        s.add("comb", S.musicbox(m, v, .7), t0 + i * 4 + hb + k * .5, .5, -.45 + .1 * (k % 8), late)
                    else:
                        s.add("harp", S.pluck(m, 2.2, v, .45), t0 + i * 4 + hb + k * .5, .8, -.5 + .12 * (kk % 8), late)
                        if sec == 2 and kk % 2:
                            s.add("comb", S.musicbox(m + 12, v * .7, .6), t0 + i * 4 + hb + k * .5 + .25, .4, .5, late)
        for i, name in enumerate(ch):
            b = bass_note(name, 33)
            if sec == 0 and i < 4:
                s.add("bass", S.glass(b + 12, 2.9, att=.8), t0 + i * 4, .6)
                continue
            s.add("bass", S.upright(b, 2.0, .8), t0 + i * 4, .9)
            s.add("bass", S.upright(b + 7 if (b + 7) % 12 in chord(name)[2] else b + 12, .8, .5), t0 + i * 4 + 2.5, .8)
            if sec:
                s.add("bass", S.upright(b + 12, .6, .45), t0 + i * 4 + 3.5, .7)
    counter = "F4:4 | G4:2 E4:2 | F4:2 D4:2 | C4:2 E4:2 | C5:4 | Bb4:2 D5:2 | D5:2 Bb4:2 | D5:2 C#5:2"
    for b, m, d in tune(counter):
        s.add("counter", S.strings(m, d * .79, .7, att=.35, bright=.6), 64 + b, .7, .3)
    for b in range(0, 96):
        s.add("ticks", S.tick(.5 if b % 2 == 0 else .38, b % 2 == 1), b, .55, .25 if b % 2 else -.25)
        if b >= 32:
            s.add("ticks", S.tick(.22, True), b + .5, .4, .5)
    for b in (31, 63, 95):
        s.add("air", S.riser(1.6, .5, 900, 6000), b - 1.03, .5)
    lv = dict(lead=-18.5, lead_echo=-25.5, glasslead=-25, glass=-24.5, choir=-25.5, comb=-24, harp=-23.5, bass=-23, counter=-26, ticks=-34, air=-35)
    out = s.render(lv, {"hall": dict(lead=-7, lead_echo=-3, glasslead=-3, glass=-6, choir=-4, comb=-5, harp=-6, counter=-3, bass=-18, air=-3),
                        "plate": dict(lead=-11, comb=-10, ticks=-8)}, irs())
    assert len(grid) == 24
    return S.master(out, -18.5, low=1.5, high=2.5, sat=.4), s


# ---------------------------------------------------------------- calm
def calm():
    s = Song(120, 128)
    r = S.rng(21)
    # Section A: motif fragments drifting in open space.
    frag = tune("A4:.5 D5:.5 E5:1 A5:2 | r:4 | F4:.5 Bb4:.5 C5:1 F5:2 | r:2 G5:1 E5:1 | "
                "A4:.5 D5:.5 F5:1 A5:2 | r:2 C6:1 A5:1 | r:4 | r:2 E5:1 C#5:1")
    for b, m, d in frag:
        echo(s, "lead", S.musicbox(m + 12, .75), b, .75, .2)
    for b, m, d in tune(THEME):
        echo(s, "lead", S.celesta(m, .9 if b % 1 == 0 else .75), 32 + b, .9, .1)
        s.add("glasslead", S.glass(m, d * .5 + .1, att=.1, rel=.8), 32 + b, .35, -.2)
    for b, m, d in tune(LIFT):
        s.add("glasslead", S.glass(m, d * .5 + .1, att=.09, rel=.8), 64 + b, .85, .1)
        s.add("glasslead", S.strings(m - 12, d * .5, .7, att=.15, bright=.6), 64 + b, .55, -.25)
        if d >= 1:
            echo(s, "lead", S.celesta(m, .6), 64 + b, .5, -.2)
    for b, m, d in tune(THEME):
        echo(s, "lead", S.musicbox(m + 12, .8), 96 + b, .7, .15)
        s.add("lead", S.celesta(m, .8), 96 + b, .62, -.15, .004)
    for sec in range(4):
        ch, t0 = GRID[sec * 8:sec * 8 + 8], sec * 32
        pads(s, "glass", ch, t0, S.glass, .85, 55, 75, .4, att=.6, rel=1.2)
        if sec >= 2:
            pads(s, "choir", ch, t0, S.choir, .8, 50, 70, .3, vowel="oo" if sec == 2 else "oh", att=.5)
        for i, name in enumerate(ch):
            for hb, nm, hd in halves(name):
                ns = arp_notes(nm, 62, 88)
                pat = {0: [0, None, 3, None, 5, None, 4, 2], 1: [0, 2, 4, None, 5, 4, None, 2],
                       2: [0, 2, 3, 5, 4, 6, 5, 3], 3: [0, 2, 4, 5, 6, 5, 4, 2]}[sec]
                for k in range(int(hd * 2)):
                    kk = k + int(hb * 2)
                    if pat[kk] is None:
                        continue
                    m = ns[min(pat[kk], len(ns) - 1)]
                    v = (.7, .45, .58, .48)[kk % 4]
                    s.add("harp", S.pluck(m, 1.6, v, .5), t0 + i * 4 + hb + k * .5, .8, -.6 + .17 * kk, abs(r.normal(0, .005)))
            b = bass_note(name, 33)
            s.add("bass", S.upright(b, 1.1, .85), t0 + i * 4, .95)
            if sec:
                fifth = b + 7 if (b + 7) % 12 in chord(name)[2] else b + 12
                s.add("bass", S.upright(fifth, .5, .55), t0 + i * 4 + 1.5, .8)
                s.add("bass", S.upright(b + 12, .7, .6), t0 + i * 4 + 2.5, .75)
            else:
                s.add("bass", S.upright(b, .8, .5), t0 + i * 4 + 2.5, .8)
            if sec == 1 and i % 2 == 1 or sec == 3:
                nx = bass_note(GRID[(sec * 8 + i + 1) % 32], 33)
                s.add("bass", S.upright(nx + (1 if nx <= b else -1), .28, .5), t0 + i * 4 + 3.5, .7)
    for h in range(256):
        b = h / 2
        s.add("ticks", S.tick((.6, .3, .45, .3)[h % 4], h % 2 == 1), b, .6, .35 if h % 2 else -.35)
        if b >= 32:
            for q, v in ((0, .5), (.25, .22)):
                s.add("shaker", S.shaker(v * (1.25 if h % 2 else .7), h % 5), b + q, .6, .2)
    for bar in range(32):
        if bar >= 8:
            s.add("softkick", S.kick(.55, 50, .35, .14), bar * 4, .7)
            s.add("softkick", S.kick(.4, 50, .3, .12), bar * 4 + 2.5, .7)
        if bar >= 16:
            s.add("rim", S.tick(.9, True), bar * 4 + 1, .9, -.1)
            s.add("rim", S.tick(.9, True), bar * 4 + 3, .9, -.1)
        if bar % 4 == 0:
            s.add("low", S.taiko(.35, 55, .7), bar * 4, .7)
    for b in (32, 64, 96, 128):
        s.add("air", S.riser(2.0, .5, 700, 6000), b - 4, .5)
    lv = dict(lead=-19, lead_echo=-26, glasslead=-22.5, glass=-24.5, choir=-26, harp=-22, bass=-21, ticks=-33, shaker=-34, softkick=-26, rim=-31, low=-28, air=-34)
    out = s.render(lv, {"hall": dict(lead=-8, lead_echo=-3, glasslead=-5, glass=-6, choir=-4, harp=-8, low=-6, air=-3, rim=-8),
                        "plate": dict(harp=-10, ticks=-8, lead=-12, shaker=-14)}, irs())
    return S.master(out, -18.5, low=1, high=2, sat=.4), s


# ---------------------------------------------------------------- combat
def drums(song, bar, kicks="", snares="", hats=0, taikos="", kv=1.0, sv=1.0, ghost="", hat_v=1.0):
    t0 = bar * 4
    lvl = {"x": 1.0, "o": .7, "-": .42}
    for i, c in enumerate(kicks):
        if c in lvl:
            song.add("kick", S.kick(kv * lvl[c]), t0 + i / 4, .9)
    for i, c in enumerate(snares):
        if c in lvl:
            song.add("snare", S.snare(sv * lvl[c], .11, 1, i % 3), t0 + i / 4, .9)
            if c == "x":
                song.add("snare", S.clap(.8 * sv, bar % 3), t0 + i / 4, .6)
    for i, c in enumerate(ghost):
        if c in lvl:
            song.add("snare", S.snare(.25 * lvl[c], .05, .6, i % 4), t0 + i / 4, .8, .1)
    for i, c in enumerate(taikos):
        if c in lvl:
            f = 58 if i % 4 == 0 else (72 if i % 2 else 64)
            song.add("taiko", S.taiko(lvl[c], f, .42, i % 5), t0 + i / 4, .9, (-.3, .25, -.1, .35)[i % 4])
    if hats:
        for i in range(0, 16, 4 // hats if hats < 4 else 1):
            opened = i % 8 == 6 and hats >= 2
            v = (1, .38, .7, .42)[i % 4] * hat_v
            song.add("hat", S.hat(v, .11 if opened else .022, i % 6), t0 + i / 4, .9, .22 if i % 2 else .12)


def kick_beats(pattern_by_bar):
    return [bar * 4 + i / 4 for bar, p in enumerate(pattern_by_bar) for i, c in enumerate(p) if c in "xo"]


def combat():
    s = Song(120, 128)
    K = {"drive": "x..x..x.x..x..x.", "four": "x...x...x...x.o.", "half": "x.....x.....o...", "gallop": "x..xx..xx..xx.x."}
    kp = []
    for bar in range(32):
        sec, i = bar // 8, bar % 8
        fill = i == 7
        if sec == 0:
            k, sn, h, tk, g = K["drive"], "....x.......x...", 4, "x..-..o.-..-o.o.", "..-......-....-."
        elif sec == 1:
            k, sn, h, tk, g = K["four"], "....x.......x...", 4, "o.....o...o.....", ".......-.-....--"
        elif sec == 2 and i < 4:
            k, sn, h, tk, g = K["half"], "........x.......", 2, "x.....x...o.o...", ""
        elif sec == 2:
            k, sn, h, tk, g = K["four"], "........x.....o.", 4, "x..o..x.o.o.x.o.", "..-..-....-..-.."
        else:
            k, sn, h, tk, g = K["gallop"], "....x.......x...", 4, "x..o..x.x..o..xo", "..-......-....-."
        if fill:
            tk = "x.oxo.x.xoxoxxxx"
            sn = "....x...o.o.oooo" if sec != 2 else "o.o.o.o.oooooooo"
            k = "x...x...x.x.x.x."
            h = 2
        kp.append(k)
        drums(s, bar, k, sn, h, tk, ghost=g)
        for e in range(8):
            s.add("ticks", S.tick(.6 if e % 2 == 0 else .4, e % 2 == 1), bar * 4 + e / 2, .6, .5 if e % 2 else -.5)
        if i == 0:
            s.add("crash", S.crash(1.0, 1.2, sec), bar * 4, .9, -.2 if sec % 2 else .2)
            s.add("boom", S.boom(.8, 37, .7), bar * 4, .7)
        if i == 4:
            s.add("crash", S.crash(.6, .8, 5), bar * 4, .8, .3)
    for b in (32, 64, 96, 128):
        s.add("air", S.riser(2.0, .9, 400, 9000), b - 4, .7)
    # Bass: gallop with octave kicks and approach notes.
    for bar, name in enumerate(GRID):
        sec, i = bar // 8, bar % 8
        b = bass_note(name, 33)
        nx = bass_note(GRID[(bar + 1) % 32], 33)
        steps = {0: "0.00800.0.008.00", 1: "0.0.0.8.0.0.0.80", 2: "0.....0.....8.0." if i < 4 else "0.0.0.0.0.0.8.0.",
                 3: "0.00800.0.008.80"}[sec]
        for k, c in enumerate(steps):
            if c == ".":
                continue
            m = b + (12 if c == "8" else 0)
            if k >= 14 and i % 2:
                m = nx + (2 if nx < b else -2)
            long = sec == 2 and i < 4
            s.add("bass", S.synthbass(m, .5 if long else .105, 1.0 if k % 4 == 0 else .8, 1000 + 250 * sec), bar * 4 + k / 4, .9)
    # Ostinato strings: 16ths outlining the harmony with 3+3+2 accents.
    for bar, name in enumerate(GRID):
        sec, i = bar // 8, bar % 8
        if sec == 2 and i < 4:
            continue
        for hb, nm, hd in halves(name):
            ns = arp_notes(nm, 57, 81)
            pat = ([0, 2, 1, 2, 3, 2, 1, 2, 0, 2, 1, 2, 4, 3, 2, 1], [0, 1, 2, 3, 2, 1, 2, 3, 4, 3, 2, 1, 2, 3, 4, 3],
                   [4, 3, 2, 3] * 4, [2, 3, 4, 3, 5, 4, 3, 2, 4, 3, 2, 3, 5, 4, 3, 4])[sec]
            for k in range(int(hd * 4)):
                kk = k + int(hb * 4)
                acc = kk % 16 in (0, 3, 6, 8, 11, 14)
                v = .95 if acc else .55
                m = ns[min(pat[kk], len(ns) - 1)]
                s.add("spicc", S.spicc(m, .10, v), bar * 4 + kk / 4, .85, -.4)
                if acc and sec in (1, 3):
                    s.add("spicc", S.spicc(m - 12, .12, .8), bar * 4 + kk / 4, .7, .45)
    # Horn call, then theme, then soaring lift, then theme at full height.
    for b, m, d in tune(CALL):
        s.add("brass", S.brass(m, d * .5 * .92, .9), b, .95, -.12)
        s.add("brass", S.brass(m - 12, d * .5 * .92, .7), b, .55, .25)
    for b, m, d in tune(THEME):
        s.add("brass", S.brass(m - 12, d * .5 * .93, .95), 32 + b, 1.0, -.1)
        s.add("lead", S.celesta(m + 12, .8), 32 + b, .55, .25)
        s.add("brass", S.brass(m, d * .5 * .95, 1.0), 96 + b, .85, .1)
        s.add("brass", S.brass(m - 12, d * .5 * .93, .95), 96 + b, .85, -.15)
        s.add("hisuper", S.strings(m + 12, d * .5, .9, att=.05), 96 + b, .55, .2)
        s.add("lead", S.musicbox(m + 12, .9), 96 + b, .5, .3)
    for b, m, d in tune(LIFT):
        s.add("hisuper", S.strings(m, d * .5, 1.0, att=.06), 64 + b, .95, .05)
        s.add("hisuper", S.strings(m - 12, d * .5, .9, att=.06), 64 + b, .7, -.25)
        s.add("lead", S.celesta(m, .8), 64 + b, .5, .2)
        if b >= 16:
            s.add("brass", S.brass(m - 12, d * .5 * .95, .75), 64 + b, .7, -.1)
    pads(s, "choir", LIFT_CH, 64, S.choir, .95, 53, 72, .15, vowel="ah", att=.18, rel=.5)
    pads(s, "choir", CLIMB_CH, 96, S.choir, .85, 53, 72, .15, vowel="ah", att=.12, rel=.5)
    pads(s, "glass", VAMP_CH + THEME_CH, 0, S.glass, .7, 55, 74, .3, att=.3, rel=.9)
    # Brass stabs answer the theme.
    for bar in [1, 3, 9, 11, 13, 25, 27, 29, 31]:
        name = GRID[bar]
        for st, v in ((6, .8), (9, .7), (12, .95)):
            nm = "A7" if name == "A7" else name
            for j, m in enumerate(lead_voices([nm], 50, 67)[0]):
                s.add("stab", S.brass(m, .13, v, att=.012, bright=1.3), bar * 4 + st / 4, .6, (j - 1.5) * .3)
    s.duck(["choir", "glass", "bass", "spicc", "hisuper"], kick_beats(kp), .38, .11)
    lv = dict(kick=-20, snare=-20, taiko=-21.5, hat=-26.5, ticks=-35, crash=-24, boom=-26, air=-28, bass=-20, spicc=-22.5, brass=-18, stab=-23,
              hisuper=-19.5, lead=-24, choir=-23, glass=-28)
    s.duck(["bass"], kick_beats(kp), .3, .07)
    s.fx("bass", lambda x: S.hp(x, 45, 2))
    s.fx("taiko", lambda x: S.shelf(S.hp(x, 48, 2), 110, -3, False))
    out = s.render(lv, {"hall": dict(brass=-9, stab=-7, hisuper=-8, choir=-6, glass=-6, taiko=-11, lead=-6, crash=-10, air=-8, spicc=-13),
                        "room": dict(snare=-8, taiko=-8, spicc=-10, hat=-16, kick=-22, ticks=-8)}, irs())
    return S.master(out, -15.2, low=-2, high=2, sat=.8), s


# ---------------------------------------------------------------- boss
def boss():
    s = Song(140, 144)
    intro = ["D5", "D5", "D5", "Eb/D"]
    A = ["Dm", "Dm", "Eb", "Dm", "Bb", "Gm", "Ebmaj7", "A7b9"]
    B = ["Dm", "Bbm/Db", "Gm/D", "Eb", "Dm/F", "Gm", "Bb", "A7b9"]
    C = ["Dm", "Ab", "Gm", "Eb", "Dm", "Bbm", "Ebmaj7", "A7b9"]
    D = ["Dm", "C", "Bbmaj7", "Am7", "Dm7", "Gm7", "Ebmaj7", "A7b9"]
    grid = intro + A + B + C + D
    spb = 60 / 140
    kp = []
    for bar in range(36):
        sec = 0 if bar < 4 else 1 + (bar - 4) // 8
        i = bar if bar < 4 else (bar - 4) % 8
        last = i == (3 if sec == 0 else 7)
        half = sec == 3
        k = {0: "x.....x.........", 1: "x..x..x.x..x..x.", 2: "x..xx.x.x..xx.x.", 3: "x.........x.....", 4: "x.xx..x.x.xx..x."}[sec]
        sn = {0: "", 1: "....x.......x...", 2: "....x.......x..-", 3: "........x.......", 4: "....x..-....x.-o"}[sec]
        tk = {0: "x..x..x.x..x..x.", 1: "x..o..x.o..o..x.", 2: "x.-x-.x.x.-x-.xo", 3: "x.....o...x...o.", 4: "x.ox.ox.x.ox.oxx"}[sec]
        if last:
            tk, sn = "xoxxoxxoxxoxxxxx", "....o...o.o.oooo"
        kp.append(k)
        drums(s, bar, k, sn, {0: 0, 1: 4, 2: 4, 3: 1, 4: 4}[sec], tk, ghost="" if half or sec == 0 else "..-..-...-..-...", hat_v=.85)
        if i == 0:
            s.add("crash", S.crash(1, 1.5, sec), bar * 4, 1.0, .15)
        if i % 4 == 0:
            s.add("boom", S.boom(1.0, 34, 1.0), bar * 4, .85)
        if half and i % 2 == 0 or sec == 0 and i in (0, 2):
            s.add("bell", S.bell(146.83, 5.0, 1.0, .25), bar * 4, .9, -.1)
        # Low-string riff in 3+3+2.
        root = bass_note(grid[bar], 36)
        for q in range(16):
            acc = q in (0, 3, 6, 8, 11, 14)
            if half and not acc:
                continue
            if sec == 0:
                off = {0: 0, 3: 1, 6: 0, 8: 3, 11: 1, 14: -2}.get(q, 0)
            else:
                pcs = chord(grid[bar])[2]
                off = {3: 12, 6: 7 if (root + 7) % 12 in pcs else 0, 11: 12, 14: 7 if (root + 7) % 12 in pcs else 0}.get(q, 0)
            v = 1.0 if acc else .55
            s.add("spicc", S.spicc(root + 12 + off, .10, v, .9), bar * 4 + q / 4, .9, -.35)
            s.add("spicc", S.spicc(root + off, .11, v, .9), bar * 4 + q / 4, .8, .35)
            if acc or sec in (2, 4):
                s.add("bass", S.synthbass(root - 12 + (off if off < 12 else 12) if root - 12 >= 26 else root, .09 if not half else .3, v if not half else .6, 850 + 200 * sec),
                      bar * 4 + q / 4, .9)
        # High 16th shimmer in the last section keeps the glass colour alive.
        if sec in (2, 4):
            ns = arp_notes(grid[bar], 69, 93)
            for q in range(16):
                m = ns[min([4, 3, 1, 3, 2, 1, 0, 1, 4, 3, 1, 3, 5, 3, 2, 1][q], len(ns) - 1)]
                s.add("glint", S.spicc(m, .07, .7 if q % 4 else .95, .8), bar * 4 + q / 4, .5, .5 if q % 2 else .15)
    dark = ("A3:.5 D4:.5 Eb4:1 A4:2 | Ab4:1.5 F4:.5 D4:2 | G4:1.5 Eb4:.5 Bb3:2 | A3:3 r:1 | "
            "D4:.5 F4:.5 Bb4:1 D5:2 | Bb4:2 G4:1 D4:1 | G4:1 Bb4:1 D5:2 | C#5:2 Bb4:1 E4:1")
    cry = "F5:4 | F5:2 Db5:2 | D5:3 G5:1 | G5:4 | A5:4 | Bb5:2 G5:2 | F5:2 D5:2 | E5:2 C#5:2"
    for b, m, d in tune(dark):
        s.add("brass", S.brass(m, d * spb * .93, 1.0, bright=1.2), 16 + b, 1.0, -.1)
        s.add("brass", S.brass(m - 12, d * spb * .93, 1.0, bright=1.1), 16 + b, .9, .2)
    for b, m, d in tune(cry):
        s.add("high", S.strings(m, d * spb, 1.0, att=.08), 48 + b, .85, .1)
        s.add("high", S.choir(m, round(d * spb, 3), 1.0, "ah", .08, .35), 48 + b, .75, -.1)
        s.add("brass", S.brass(m - 24, d * spb * .95, .9, bright=1.1), 48 + b, .8, .1)
    # Half-time: the motif as a broken music box over tolling bells.
    lone = ("A4:.5 D5:.5 Eb5:1 A5:2 | Ab5:3 r:1 | G5:1.5 D5:.5 Bb4:2 | G5:3 r:1 | A4:.5 D5:.5 F5:1 A5:2 | Bb5:2 F5:1 Db5:1 | "
            "D5:1 G5:1 Bb5:2 | A5:2 C#5:2")
    for b, m, d in tune(lone):
        echo(s, "lead", S.musicbox(m + 12, .95), 80 + b, .85, .2)
        s.add("lead", S.celesta(m, .8), 80 + b, .6, -.2)
    for b, m, d in tune(THEME):
        s.add("brass", S.brass(m - 12, d * spb * .95, 1.0, bright=1.25), 112 + b, 1.0, -.15)
        s.add("brass", S.brass(m, d * spb * .95, .95, bright=1.1), 112 + b, .7, .15)
        s.add("high", S.strings(m + 12, d * spb, 1.0, att=.05), 112 + b, .55, .25)
        s.add("high", S.choir(m, round(d * spb, 3), 1.0, "ah", .06, .3), 112 + b, .6, 0)
    for t0, ch, g in ((16, A, .6), (48, B, .8), (80, C, 1.0), (112, D, .8)):
        ev = lead_voices(ch, 50, 69)
        for i, v in enumerate(ev):
            for j, m in enumerate(v):
                s.add("choir", S.choir(m, 1.75, 1.0, "oh" if t0 in (16, 80) else "ah", .12, .5), t0 + i * 4, g, (j - 1.5) * .35)
    for bar in (3, 7, 9, 11, 13, 19, 27, 29, 35):
        for j, m in enumerate(lead_voices([grid[bar]], 46, 62)[0] if grid[bar] != "D5" else [50, 57, 62]):
            s.add("swell", S.brass(m, 1.6, 1.0, att=.1, swell=.9, bright=1.2), bar * 4, .7, (j - 1.5) * .4)
    for b in (16, 48, 80, 112, 144):
        s.add("air", S.riser(1.71, 1.0, 250, 8000), b - 4, .7)
    s.duck(["choir", "bass", "spicc", "high", "glint"], kick_beats(kp), .34, .09)
    s.duck(["bass"], kick_beats(kp), .3, .07)
    s.fx("bass", lambda x: S.hp(x, 42, 2))
    s.fx("taiko", lambda x: S.shelf(S.hp(x, 45, 2), 110, -3, False))
    lv = dict(kick=-20.5, snare=-20.5, taiko=-19.5, hat=-28, crash=-24, boom=-25, bell=-22, spicc=-21, bass=-21, glint=-25, brass=-17.5, high=-19.5, lead=-19,
              lead_echo=-27, choir=-22, swell=-22, air=-28)
    out = s.render(lv, {"hall": dict(brass=-9, high=-7, choir=-6, bell=-5, lead=-6, lead_echo=-3, swell=-7, taiko=-9, crash=-10, glint=-8, air=-8, spicc=-14),
                        "room": dict(snare=-7, taiko=-7, spicc=-9, hat=-15, kick=-22)}, irs())
    return S.master(out, -14.9, low=-2, high=2.5, sat=.9), s


# ---------------------------------------------------------------- stings
def victory():
    s = Song(100, 21.5, loop=False)
    sb = .6
    fan = [(0, "A4", .5), (.5, "D5", .5), (1, "E5", 1), (2, "G5", 1.5), (3.5, "E5", .5), (4, "A5", 5.5)]
    for b, nm, d in fan:
        m = note(nm)
        s.add("brass", S.brass(m, d * sb * .95, 1.0), b, .9, -.1)
        s.add("brass", S.brass(m - 12, d * sb * .95, .95), b, .8, .15)
        s.add("lead", S.celesta(m + 12, .9), b, .7, .2)
        s.add("high", S.strings(m + 12 if b < 4 else m, d * sb, .9, att=.06), b, .5, 0)
    for b, d, v in ((0, 1.9, "Bb2 F3 Bb3 D4 F4"), (2, 1.9, "C3 G3 C4 E4 G4"), (4, 5.5, "D2 A2 D3 F#3 A3 D4 F#4 F#4 F#5")):
        for j, nm in enumerate(v.split()):
            s.add("brass", S.brass(note(nm), d * sb * .95, .8, att=.03), b, .5, (j - 2) * .25)
            s.add("choir", S.choir(note(nm) + (12 if note(nm) < 50 else 0), d * sb, 1.0, "ah", .06, 1.6), b, .6, (j - 2) * .3)
        s.add("low", S.boom(.9, note(v.split()[0]) and 37, .9), b, .8)
        s.add("low", S.synthbass(note(v.split()[0]) if note(v.split()[0]) < 40 else note(v.split()[0]) - 12, d * sb * .7, .7, 500), b, .6)
        s.add("crash", S.crash(1.0 if b == 4 else .5, 1.4), b, .9, .1)
    for i, (b, v) in enumerate([(0, 1), (.5, .6), (1, .7), (1.5, .6), (2, 1), (2.75, .6), (3, .7), (3.25, .7), (3.5, .85), (3.75, .95), (4, 1.0)]):
        s.add("drum", S.taiko(v, 60 if b % 1 == 0 else 72, .5, i % 4), b, .9, -.2 if i % 2 else .2)
    # The lamp answers: glass and music box fading out.
    for b, nm in ((6.5, "A5"), (7, "D6"), (7.5, "E6"), (8.5, "A6"), (10.5, "F#6"), (11.5, "E6"), (12.5, "D6")):
        echo(s, "lead", S.musicbox(note(nm), .8), b, .8, .1)
    for i, nm in enumerate("D5 F#5 A5 D6 F#6 A6 D7".split()):
        s.add("lead", S.celesta(note(nm), .55), 4 + i / 8, .5, -.5 + i / 6)
    for j, nm in enumerate("D3 A3 E4 F#4 A4".split()):
        s.add("glass", S.glass(note(nm), 4.2, att=1.0, rel=3.2), 8, .8, (j - 2) * .3)
    lv = dict(brass=-18, lead=-20, lead_echo=-27, high=-22, choir=-23, low=-24, crash=-24, drum=-21, glass=-24)
    out = s.render(lv, {"hall": dict(brass=-7, lead=-5, lead_echo=-3, high=-6, choir=-4, drum=-8, crash=-9, glass=-5)}, irs())
    y = S.master(out, -16.5, loop=False, high=1.5, sat=.7)
    return S.fade(y, 0, 2.0), s


def defeat():
    s = Song(60, 8.2, loop=False)
    # Retrograde motif: the box runs down, flattening as the spring dies.
    ev = [(0, "A5", 0), (.34, "E5", 0), (.72, "D5", -.05), (1.16, "A4", -.1), (1.72, "F4", -.18), (2.42, "E4", -.3), (3.3, "D4", -.5)]
    for t, nm, sag in ev:
        s.add("lead", S.musicbox(note(nm) + sag, .9), t, .95, .1)
        s.add("lead", S.celesta(note(nm) - 12 + sag, .6), t, .5, -.2)
        s.add("tick", S.tick(.8, t > 1), t + .17 + t * .06, .7, .3)
    for t, d, v in ((0, 1.6, "D3 A3 D4 F4"), (1.7, 1.5, "Bb2 F3 Bb3 D4"), (3.3, 2.4, "D3 A3 D4 F4")):
        for j, nm in enumerate(v.split()):
            s.add("pad", S.glass(note(nm), d, att=.12, rel=1.9), t, .8, (j - 1.5) * .35)
            s.add("pad", S.choir(note(nm), d, .8, "oo", .15, 1.6), t, .8, (j - 1.5) * .35)
    s.add("low", S.boom(.9, 36, 1.0), 0, .8)
    s.add("low", S.taiko(.7, 52, .8), 0, .7)
    s.add("low", S.boom(.8, 34, 1.3), 3.3, .8)
    s.add("low", S.bell(73.4, 4.5, .8, .3), 3.3, .6)
    lv = dict(lead=-18, tick=-28, pad=-21, low=-23)
    out = s.render(lv, {"hall": dict(lead=-5, tick=-6, pad=-5, low=-12)}, irs())
    y = S.master(out, -18, loop=False, high=1, sat=.4)
    return S.fade(y, 0, 1.8), s


def wind():
    n = 20 * S.SR
    t = S.tt(n)
    out = np.zeros((2, n))
    r = S.rng(77)
    bands = [(60, 180, .8, -.3), (180, 420, .9, -.4), (380, 760, .62, -.4), (700, 1300, .30, -.5), (1300, 2600, .12, -.6), (2600, 7000, .05, -.8)]
    gust = .55 + .28 * np.sin(S.TAU * t / 20 - 1.2) + .17 * np.sin(S.TAU * 3 * t / 20 + .7)
    for i, (lo, hi, a, sl) in enumerate(bands):
        for c in range(2):
            lfo = 1 + .35 * np.sin(S.TAU * int(r.integers(1, 5)) * t / 20 + r.uniform(0, S.TAU))
            w = .65 * S.periodic_noise(n, lo, hi, 500 + i, sl) + .75 * S.periodic_noise(n, lo, hi, 600 + i * 2 + c, sl)
            out[c] += w * a * lfo * gust ** (.5 + i * .5)
    # Whistling eaves: narrow resonances with a slowly wandering, periodic pitch.
    for f0, k, g in ((587, 2, .10), (880, 3, .05)):
        f = f0 * 2 ** (.5 / 12 * np.sin(S.TAU * k * t / 20))
        for c in range(2):
            w = S.periodic_noise(n, 200, 3000, 700 + k * 3 + c)
            y = S._svf(np.concatenate([w, w]), np.concatenate([f, f]), 45.0, 1)[n:]
            out[c] += y / np.std(y) * g * gust ** 2.5
    s = Song(60, 20)
    for b, nm, v, p in ((2.3, "A6", .5, .5), (2.62, "D7", .35, .3), (7.1, "E6", .4, -.6), (7.35, "A6", .3, -.4), (7.9, "D6", .3, -.5),
                        (12.8, "F6", .35, .6), (16.2, "D7", .4, -.2), (16.45, "E7", .3, 0), (16.95, "A6", .28, .2)):
        s.add("ch", S.celesta(note(nm), v, .7), b, .5, p)
        s.add("ch", S.musicbox(note(nm) + 12 if note(nm) < 90 else note(nm), v, .4), b, .2, p)
    ch = s.render(dict(ch=-21), {"hall": dict(ch=3)}, irs())
    x = out / np.std(out) * .06 + ch * .22
    x = S.circ(lambda y: S.hp(y, 40, 2), x)
    x = x * S.db(-23 - S.rms_db(x))
    return S.limit(x, -3), s


CUES = {"music_menu": menu, "music_calm": calm, "music_combat": combat, "music_boss": boss, "music_victory": victory, "music_defeat": defeat,
        "amb_wind": wind}

if __name__ == "__main__":
    for name in sys.argv[1:] or CUES:
        x, song = CUES[name]()
        np.save(f"/tmp/audio/{name}.npy", x.astype(np.float32))
        print(name, x.shape[1] / S.SR, "peak", round(20 * np.log10(np.abs(x).max()), 2), "rms", round(S.rms_db(x), 2), flush=True)
        for k, b in sorted(song.bus.items()):
            print(f"   {k:10s} rms {S.rms_db(b):6.1f} pk {20 * np.log10(np.abs(b).max() + 1e-9):6.1f}")
