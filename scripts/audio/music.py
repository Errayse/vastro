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


# ---------------------------------------------------------------- peak: summed with combat, never heard alone
def peak():
    """Only what combat lacks: low drums and toms between its hits, stabs in its gaps, an ostinato an octave above its strings."""
    s = Song(120, 128)
    big = ["x.....x...x.....", "x..x....x..x....", "x...............", "x..x..x...x..x.."]
    toms = ["..o-..o-..o-.-oo", ".-o-.-o-.-o-.-oo", "......o-......oo", "-.o--.o--.o-o.oo"]
    for bar in range(32):
        sec, i, t0 = bar // 8, bar % 8, bar * 4
        thin = sec == 2 and i < 4
        lvl = {"x": 1.0, "o": .75, "-": .45}
        for k, c in enumerate("x...x...x.x.x.xx" if i == 7 else big[sec if thin or sec != 2 else 1]):
            if c in lvl:
                s.add("odaiko", S.taiko(lvl[c], 50, .5, k % 5), t0 + k / 4, .9, -.12 if k % 8 else .12)
        for k, c in enumerate("oo-ooo-ooo-ooooo" if i == 7 else toms[sec if thin or sec != 2 else 1]):
            if c in lvl:
                s.add("toms", S.taiko(lvl[c], (96, 118, 106, 132)[k % 4], .16, k % 5), t0 + k / 4, .8, (-.55, .5, -.3, .6)[k % 4])
        # Clockwork anvil on the off-beats, where combat leaves its backbeat open.
        for k in (() if thin else (2, 10) if sec == 0 else (2, 6, 10, 14)):
            s.add("anvil", S.tick(1.0, k % 8 == 6), t0 + k / 4, .9, .3 if k % 8 == 2 else -.3)
            s.add("anvil", S.hat(.7, .05, k % 6), t0 + k / 4, .5, -.4)
    # Combat stabs on steps 6, 9 and 12 of these bars; peak takes the other bars and the pick-ups.
    taken = {1, 3, 9, 11, 13, 25, 27, 29, 31}
    voiced = lead_voices(GRID, 53, 71)
    for bar, v in enumerate(voiced):
        sec, i = bar // 8, bar % 8
        if bar in taken or sec == 2 and i < 4:
            steps = ()
        elif i == 7:
            steps = ((8, .8), (11, .9), (14, 1.0))
        else:
            steps = ((0, 1.0), (3, .8), (10, .85)) if sec % 2 else ((0, 1.0), (3, .8), (6, .9), (14, .75))
        for st, vel in steps:
            tones = v
            if GRID[bar] == "A7" and st < 8:
                tones = lead_voices(["A7sus"], 53, 71)[0]
            for j, m in enumerate(tones):
                s.add("stab", S.brass(m, .12, vel, att=.010, bright=1.4), bar * 4 + st / 4, .6, (j - 1.5) * .35)
            s.add("stab", S.brass(bass_note(GRID[bar], 38), .14, vel, att=.010, bright=1.2), bar * 4 + st / 4, .55)
    for bar, name in enumerate(GRID):
        sec, i = bar // 8, bar % 8
        for hb, nm, hd in halves(name):
            ns = arp_notes(nm, 74, 96)
            pat = ([2, 0, 1, 0], [2, 1, 0, 1, 3, 1, 0, 1], [1, 0, 2, 0], [3, 2, 1, 2, 4, 2, 1, 2])[sec]
            for k in range(int(hd * 4)):
                kk = k + int(hb * 4)
                if sec == 2 and i < 4 and kk % 2:
                    continue
                m = ns[min(pat[kk % len(pat)], len(ns) - 1)]
                v = .95 if kk % 16 in (0, 3, 6, 8, 11, 14) else .6
                s.add("ostinato", S.spicc(m, .08, v, .9), bar * 4 + kk / 4, .8, .5 if kk % 2 else .15)
    for bar in (7, 15, 23, 31):
        for j, m in enumerate(voiced[bar]):
            s.add("swell", S.brass(m, 1.9, .9, att=.1, swell=.95, bright=1.2), bar * 4, .6, (j - 1.5) * .4)
    for b in (32, 64, 80, 96, 128):
        s.add("air", S.riser(1.0, .9, 900, 10000), b - 2, .6)
    s.duck(["ostinato", "swell"], range(128), .25, .09)
    s.fx("odaiko", lambda x: S.shelf(S.hp(x, 55, 2), 110, -4, False))
    s.fx("toms", lambda x: S.hp(x, 85, 2))
    s.fx("stab", lambda x: S.hp(x, 110, 2))
    lv = dict(odaiko=-19.5, toms=-21, anvil=-31, stab=-20, ostinato=-22, swell=-24, air=-31)
    out = s.render(lv, {"hall": dict(odaiko=-12, toms=-13, stab=-8, ostinato=-11, swell=-7, anvil=-10, air=-8),
                        "room": dict(odaiko=-9, toms=-8, ostinato=-11, anvil=-10)}, irs())
    return S.master(out, -20, ceil=-6, low=-3, high=1.5, sat=.6), s


# ---------------------------------------------------------------- shared by the island layers
def steps(pattern):
    """(step, level) of every mark in a 16-step pattern."""
    return [(k, {"x": 1.0, "o": .72, "-": .45}[c]) for k, c in enumerate(pattern) if c != "."]


def stabs(song, bar, name, pattern, lo=53, hi=71, root=38, bright=1.4, dur=.12):
    for k, v in steps(pattern):
        for j, m in enumerate(lead_voices([name], lo, hi)[0]):
            song.add("stab", S.brass(m, dur, v, att=.010, bright=bright), bar * 4 + k / 4, .6, (j - 1.5) * .35)
        song.add("stab", S.brass(bass_note(name, root), dur + .02, v, att=.010, bright=1.2), bar * 4 + k / 4, .55)


def ostinato(song, bus, bar, name, pat, lo, hi, inst, gain=.8, rate=4, accents=(0, 3, 6, 8, 11, 14), spread=.4):
    ns = arp_notes(name, lo, hi)
    for k in range(rate * 4):
        i = pat[k % len(pat)]
        if i is None:
            continue
        v = .95 if k * 4 // rate in accents else .58
        song.add(bus, inst(ns[min(i, len(ns) - 1)], v), bar * 4 + k / rate, gain, spread if k % 2 else -spread * .5)


# ---------------------------------------------------------------- island 2, Amber Terraces: G harmonic minor, 132 bpm
AMBER = ("D5:.5 G5:.5 A5:1 D6:1.5 C6:.5 | A5:1 Bb5:.5 A5:.5 F#5:2 | G5:.5 A5:.5 Bb5:1 Eb6:1.5 D6:.5 | C6:1 Bb5:.5 A5:.5 D5:2 | "
         "G5:.5 C6:.5 D6:1 Eb6:1.5 C6:.5 | D6:1.5 Bb5:.5 G5:2 | Bb5:.5 A5:.5 G5:1 Eb5:1 G5:1 | F#5:1.5 G5:.5 A5:2")
AMBER_LIFT = ("D6:1.5 C6:.5 Bb5:1 F5:1 | C6:1.5 A5:.5 F5:2 | Bb5:1.5 A5:.5 G5:1 D5:1 | A5:1 C6:1 F#5:2 | "
              "G5:1.5 Bb5:.5 Eb6:2 | D6:1.5 C6:.5 Bb5:2 | C6:1 Bb5:.5 A5:.5 G5:1 Eb5:1 | F#5:1 A5:1 D6:2")
AMBER_CALL = ("D4:.5 G4:.5 A4:1 D5:2 | Eb5:1.5 D5:.5 C5:2 | D4:.5 G4:.5 Bb4:1 D5:2 | C5:1.5 A4:.5 F#4:2 | "
              "Eb4:.5 G4:.5 Bb4:1 D5:2 | Eb5:1.5 D5:.5 C5:1 G4:1 | A4:1 C5:1 Eb5:2 | D5:1.5 C5:.5 A4:1 F#4:1")
AMBER_VAMP_CH = ["Gm", "Cm/G", "Gm", "D7/F#", "Ebmaj7", "Cm7", "F#dim7", "D7"]
AMBER_CH = ["Gm", "D7/F#", "Ebmaj7", "D7", "Cm7", "Gm/Bb", "Ebmaj7", "D7b9"]
AMBER_LIFT_CH = ["Bb", "F/A", "Gm", "D7/F#", "Ebmaj7", "Bb/D", "Cm7", "D7b9"]
AMBER_GRID = AMBER_VAMP_CH + AMBER_CH + AMBER_LIFT_CH + AMBER_CH
AMBER_TIME = (132, 128)


def amber_calm():
    s = Song(*AMBER_TIME)
    r = S.rng(31)
    frag = tune("D5:.5 G5:.5 A5:1 D6:2 | r:4 | D5:.5 G5:.5 Bb5:1 D6:2 | r:2 C6:1 A5:1 | G5:.5 Bb5:.5 D6:1 Eb6:2 | r:4 | r:2 A5:1 C6:1 | F#5:2 r:2")
    for b, m, d in frag:
        echo(s, "lead", S.musicbox(m, .85), b, .8, .15)
    for b, m, d in tune(AMBER):
        echo(s, "lead", S.musicbox(m, .95 if b % 1 == 0 else .8), 32 + b, .9, .1)
        s.add("reed", S.brass(m - 12, d * s.spb / S.SR * .9, .45, att=.06, bright=.6), 32 + b, .5, -.2)
        echo(s, "lead", S.musicbox(m + 12, .75), 96 + b, .6, .2)
        s.add("wood", S.marimba(m, .9), 96 + b, .8, -.1)
        s.add("reed", S.brass(m - 12, d * s.spb / S.SR * .9, .55, att=.05, bright=.7), 96 + b, .7, .15)
    for b, m, d in tune(AMBER_LIFT):
        s.add("reed", S.brass(m - 12, d * s.spb / S.SR * .95, .6, att=.07, bright=.7), 64 + b, .9, -.1)
        s.add("reed", S.strings(m, d * s.spb / S.SR, .6, att=.12, bright=.5), 64 + b, .6, .25)
        if d >= 1:
            echo(s, "lead", S.musicbox(m, .6), 64 + b, .5, .3)
    pats = ([0, None, 2, None, None, 3, None, 1, 0, None, 2, None, 4, None, 3, None], [0, 2, None, 3, 2, None, 4, 2, 0, None, 3, 2, None, 4, 3, None],
            [0, 2, 3, 2, 4, 2, 3, 2, 1, 2, 3, 2, 5, 3, 2, 3], [0, 2, 4, 2, 3, 2, 5, 3, 0, 2, 4, 2, 5, 4, 3, 2])
    for bar, name in enumerate(AMBER_GRID):
        sec = bar // 8
        ostinato(s, "marimba", bar, name, pats[sec], 55, 79, S.marimba, .8)
        b = bass_note(name, 31)
        for at, m, v, d in ((0, b, .9, .6), (1.5, b + 12, .55, .35), (3, b + 7 if (b + 7) % 12 in chord(name)[2] else b, .65, .5)):
            if sec or at != 1.5:
                s.add("bass", S.upright(m, d, v), bar * 4 + at, .9)
        for k in range(16):
            if sec or k % 2 == 0:
                s.add("ticks", S.tick((.7, .25, .45, .25)[k % 4], k % 8 >= 4), bar * 4 + k / 4, .6, .4 if k % 4 else -.35, abs(r.normal(0, .002)))
        for k, v in steps(("....x.......x...", "x..o..x...o.x..-", "x..o..x...o.x..-", "x..o..x.o.o.x.oo")[sec]):
            s.add("block", S.woodblock(v * .8, 830 if k % 8 == 0 else 1110), bar * 4 + k / 4, .7, -.4 if k % 8 else .35)
        if sec:
            s.add("softkick", S.kick(.5, 50, .35, .13), bar * 4, .7)
            s.add("softkick", S.kick(.4, 50, .3, .11), bar * 4 + 2.5, .7)
        if bar % 2:
            s.add("cogs", S.cog(.6, 540), bar * 4 + 3, .6, .5)
            s.add("cogs", S.cog(.4, 700), bar * 4 + 3.25, .6, .55)
    for sec, ch in enumerate((AMBER_VAMP_CH, AMBER_CH, AMBER_LIFT_CH, AMBER_CH)):
        pads(s, "pad", ch, sec * 32, S.strings, .7, 50, 70, .3, vel=.6, att=.45, bright=.4)
        if sec > 1:
            pads(s, "choir", ch, sec * 32, S.choir, .7, 50, 68, .3, vowel="oh", att=.4)
    for b in (32, 64, 96, 128):
        s.add("air", S.riser(1.8, .5, 500, 5000, 1), b - 4, .5)
    lv = dict(lead=-19, lead_echo=-27, reed=-22.5, wood=-24, marimba=-21.5, bass=-21, ticks=-31.5, block=-29, softkick=-26, cogs=-34, pad=-25, choir=-27, air=-36)
    out = s.render(lv, {"hall": dict(lead=-9, lead_echo=-4, reed=-7, pad=-7, choir=-5, marimba=-13, cogs=-6, block=-11, air=-4),
                        "room": dict(marimba=-9, block=-7, ticks=-8, wood=-8, bass=-18)}, irs())
    return S.master(out, -18.5, low=1, high=1, sat=.5), s


def amber_combat():
    s = Song(*AMBER_TIME)
    kp = []
    for bar, name in enumerate(AMBER_GRID):
        sec, i = bar // 8, bar % 8
        half = sec == 2 and i < 4
        k = "x..x..x.x..x..x." if sec == 0 else "x.....x.x......." if half else "x...x..xx...x.x."
        sn, tk, g = ("........x......." if half else "....x.......x..."), ("x..o..x...o.x..." if sec % 2 == 0 else "x.....o.x..o..o."), "" if half else "..-....-..-....-"
        if i == 7:
            k, sn, tk, g = "x...x...x.x.x.x.", "....x..o..o.oxox", "x.ox.ox.x.oxoxxx", ""
        kp.append(k)
        drums(s, bar, k, sn, 2, tk, ghost=g, hat_v=.8)
        for q, v in steps(("x.oo-.o.x.oo-.oo", "x.-ox.-ox.-ox.oo", "o...o...o...o.o.", "xo-ox-oxxo-ox-oo")[sec]):
            s.add("block", S.woodblock(v, (760, 1010, 880, 1240)[q % 4]), bar * 4 + q / 4, .8, (-.5, .4, -.2, .55)[q % 4])
        for q, v in steps("....x.......x..." if half else "....x..o....x.-o"):
            s.add("cogs", S.cog(v, 560 if q % 8 == 4 else 760), bar * 4 + q / 4, .8, .3)
        for q in range(16):
            s.add("ticks", S.tick(.7 if q % 4 == 0 else .4, q % 8 >= 4), bar * 4 + q / 4, .6, .5 if q % 2 else -.5)
        if i == 0:
            s.add("crash", S.crash(1.0, 1.1, sec), bar * 4, .9, .2 if sec % 2 else -.2)
            s.add("boom", S.boom(.8, 38, .6), bar * 4, .7)
        b, nx = bass_note(name, 31), bass_note(AMBER_GRID[(bar + 1) % 32], 31)
        for q, c in enumerate("0.....0.8...0..." if half else ("0.08.00.0.08.080", "0.8.0.800.8.0.80", "0.8.0.800.8.0.80", "0088008800880808")[sec]):
            if c != ".":
                m = nx + (1 if nx < b else -1) if q == 15 and i % 2 else b + (12 if c == "8" else 0)
                s.add("bass", S.synthbass(m, .4 if half else .09, 1.0 if q % 4 == 0 else .78, 950 + 200 * sec), bar * 4 + q / 4, .9)
        if not half:
            pat = ([0, 2, 1, 2, 3, 2, 1, 2], [0, 1, 2, 3, 4, 3, 2, 1], [4, 2, 3, 2, 5, 2, 3, 2], [2, 3, 4, 3, 5, 3, 4, 3])[sec]
            ostinato(s, "spicc", bar, name, pat, 55, 79, lambda m, v: S.spicc(m, .09, v), .85)
        ostinato(s, "marimba", bar, name, [0, 3, 2, 4, 3, 2] if half else [4, 2, 3, 1, 2, 0], 67, 88, S.marimba, .7, spread=.6)
        if bar in (1, 3, 5, 9, 11, 13, 25, 27, 29):
            stabs(s, bar, name, "......o..o..x...")
    beat = s.spb / S.SR
    for b, m, d in tune(AMBER_CALL):
        s.add("brass", S.brass(m, d * beat * .9, .9), b, .95, -.12)
        s.add("brass", S.brass(m - 12, d * beat * .9, .75), b, .6, .25)
    for b, m, d in tune(AMBER):
        s.add("brass", S.brass(m - 12, d * beat * .92, .95), 32 + b, 1.0, -.1)
        s.add("lead", S.musicbox(m + 12, .85), 32 + b, .55, .25)
        s.add("brass", S.brass(m, d * beat * .92, 1.0), 96 + b, .8, .1)
        s.add("brass", S.brass(m - 12, d * beat * .92, .95), 96 + b, .9, -.15)
        s.add("high", S.strings(m + 12, d * beat, .9, att=.05), 96 + b, .5, .2)
        s.add("lead", S.musicbox(m + 12, .9), 96 + b, .5, .3)
    for b, m, d in tune(AMBER_LIFT):
        s.add("high", S.strings(m, d * beat, 1.0, att=.06), 64 + b, .95, .05)
        s.add("high", S.strings(m - 12, d * beat, .9, att=.06), 64 + b, .7, -.25)
        s.add("brass", S.brass(m - 12, d * beat * .95, .7), 64 + b, .55 if b < 16 else .8, -.1)
        s.add("lead", S.musicbox(m, .8), 64 + b, .5, .2)
    pads(s, "choir", AMBER_LIFT_CH, 64, S.choir, .9, 51, 70, .15, vowel="ah", att=.16, rel=.5)
    pads(s, "choir", AMBER_CH, 96, S.choir, .85, 51, 70, .15, vowel="ah", att=.12, rel=.5)
    for b in (32, 64, 96, 128):
        s.add("air", S.riser(1.8, .9, 400, 9000, 1), b - 4, .7)
    s.duck(["choir", "bass", "spicc", "high", "marimba"], kick_beats(kp), .36, .10)
    s.fx("bass", lambda x: S.hp(x, 45, 2))
    s.fx("taiko", lambda x: S.shelf(S.hp(x, 48, 2), 110, -3, False))
    lv = dict(kick=-20, snare=-21, taiko=-21, hat=-29, block=-24, cogs=-25.5, ticks=-31, crash=-25, boom=-26, bass=-20, spicc=-23, marimba=-23, stab=-23,
              brass=-18, high=-19.5, lead=-24, choir=-23.5, air=-29)
    out = s.render(lv, {"hall": dict(brass=-9, stab=-7, high=-8, choir=-6, taiko=-11, lead=-6, crash=-10, air=-8, spicc=-13, marimba=-14, cogs=-11),
                        "room": dict(snare=-8, taiko=-8, spicc=-10, block=-8, cogs=-9, marimba=-10, hat=-16, kick=-22, ticks=-8)}, irs())
    return S.master(out, -15.2, low=-2, high=1.5, sat=.8), s


def amber_peak():
    s = Song(*AMBER_TIME)
    for bar, name in enumerate(AMBER_GRID):
        sec, i = bar // 8, bar % 8
        thin = sec == 2 and i < 4
        for k, v in steps("x...x...x.x.xxxx" if i == 7 else "x..............." if thin else "x..x..x....x.x.." if sec % 2 else "x....x..x....x.."):
            s.add("odaiko", S.taiko(v, 51, .45, k % 5), bar * 4 + k / 4, .9, -.12 if k % 8 else .12)
        for k, v in steps("ooxooxooxooxoxxx" if i == 7 else "......o-......oo" if thin else ".-o.-o.-o.-o.-oo"):
            s.add("toms", S.taiko(v, (98, 124, 110, 138)[k % 4], .14, k % 5), bar * 4 + k / 4, .8, (-.55, .5, -.3, .6)[k % 4])
        for k, v in steps("..x...x...x...x." if not thin else "..o.......o....."):
            s.add("anvil", S.cog(v, 1480 if k % 8 == 2 else 1240, .08), bar * 4 + k / 4, .8, .35 if k % 8 == 2 else -.35)
        ostinato(s, "ostinato", bar, name, ([2, 0, 1, 0], [3, 1, 2, 0, 2, 1], [1, 0, 2, 0], [4, 2, 3, 1, 3, 2])[sec], 74, 97, lambda m, v: S.spicc(m, .07, v, .9), .8, 2 if thin else 4)
        if i == 7:
            stabs(s, bar, name, "x..x..o.x.o.....")
        elif not thin and bar not in (1, 3, 5, 9, 11, 13, 25, 27, 29):
            stabs(s, bar, name, "x..o.......x..o." if sec % 2 else "x..o..o.......x.")
        if i == 7:
            for j, m in enumerate(lead_voices([name], 53, 71)[0]):
                s.add("swell", S.brass(m, 1.7, .9, att=.1, swell=.95, bright=1.2), bar * 4, .6, (j - 1.5) * .4)
    for b in (32, 64, 80, 96, 128):
        s.add("air", S.riser(.9, .9, 900, 10000, 1), b - 2, .6)
    s.duck(["ostinato", "swell"], range(128), .25, .09)
    s.fx("odaiko", lambda x: S.shelf(S.hp(x, 55, 2), 110, -4, False))
    s.fx("toms", lambda x: S.hp(x, 85, 2))
    s.fx("stab", lambda x: S.hp(x, 110, 2))
    lv = dict(odaiko=-19.5, toms=-21, anvil=-28, stab=-20, ostinato=-22, swell=-24, air=-31)
    out = s.render(lv, {"hall": dict(odaiko=-12, toms=-13, stab=-8, ostinato=-11, swell=-7, anvil=-9, air=-8),
                        "room": dict(odaiko=-9, toms=-8, ostinato=-11, anvil=-9)}, irs())
    return S.master(out, -20, ceil=-6, low=-3, high=1, sat=.6), s


# ---------------------------------------------------------------- island 3, Porcelain Waste: E minor with a flat second and a tritone, 80 bpm
WASTE = ("B4:.5 E5:.5 F#5:1 B5:2 | r:4 | A5:1.5 E5:.5 C5:2 | r:4 | B4:.5 E5:.5 G5:1 B5:2 | A5:3 D5:1 | C5:1 E5:1 A5:2 | D#5:3 r:1 | "
         "Eb5:2 G5:2 | B5:3 G5:1 | Bb5:2 Gb5:2 | A5:2 F#5:1 D#5:1 | "
         "B4:.5 E5:.5 F#5:1 B5:2 | B5:1.5 A5:.5 G5:2 | G5:1 E5:1 Bb5:2 | B5:2 G5:1 E5:1 | C6:2 A5:1 E5:1 | F5:1 A5:1 C6:2 | D6:2 Bb5:1 F5:1 | D#5:2 A5:1 F#5:1")
WASTE_GRID = ["Emadd9", "Emadd9", "Fmaj7/E", "Emadd9", "Cmaj7", "Bbmaj7", "Am", "B7b9",
              "Cm/G", "Em/G", "Ebm/Gb", "B7/F#",
              "Emadd9", "G/D", "C#dim7", "Cmaj7", "Am", "Fmaj7", "Bbmaj7", "B7b9"]
WASTE_TIME = (80, 80)


def waste_calm():
    s = Song(*WASTE_TIME)
    r = S.rng(41)
    for b, m, d in tune(WASTE):
        echo(s, "lead", S.celesta(m + (12 if b < 32 else 0), .8), b, .9, .1, (1.5, 3), (.42, .2))
        if d >= 2:
            s.add("bells", S.bell(float(S.mtof(m)), 4.5, .6, .04, int(m) % 7), b, .7, -.3)
        if b >= 48:
            s.add("bow", S.glass(m, d * .75 + .2, .8, att=.35, rel=1.6), b, .7, .2)
    pads(s, "choir", WASTE_GRID, 0, S.choir, .9, 40, 60, .6, vel=.8, vowel="oo", att=1.1, rel=1.6, breath=.35)
    pads(s, "bow", WASTE_GRID[8:12], 32, S.glass, .5, 59, 76, .6, att=1.2, rel=1.8)
    # Porcelain shards: chord tones that fall off the grid, now and then a semitone sour.
    for bar, name in enumerate(WASTE_GRID):
        ns = arp_notes(name, 76, 98)
        for _ in range(3 if bar % 4 else 2):
            m = int(ns[r.integers(len(ns))]) + (1 if r.uniform() < .12 else 0)
            s.add("shards", S.musicbox(m, r.uniform(.3, .65), 1.3), bar * 4 + r.integers(1, 16) / 4, .6, r.uniform(-.8, .8), r.uniform(0, .03))
        s.add("low", S.glass(bass_note(name, 28) + 12, 2.6, .9, att=.7, rel=1.4), bar * 4, .7)
        if bar % 4 == 0:
            s.add("drum", S.taiko(.45, 45, 1.0), bar * 4, .8)
            s.add("drum", S.boom(.4, 33, 1.0), bar * 4, .6)
        if bar % 2:
            s.add("ticks", S.woodblock(.35, 1900), bar * 4 + 2, .5, .6)
            s.add("ticks", S.woodblock(.22, 1780), bar * 4 + 2.75, .5, .65)
    for b in (32, 48, 80):
        s.add("air", S.riser(2.8, .5, 1200, 8000, 2), b - 4, .5)
    lv = dict(lead=-18.5, lead_echo=-25, bells=-22, bow=-23.5, choir=-20.5, shards=-25.5, low=-24, drum=-25, ticks=-37, air=-35)
    out = s.render(lv, {"hall": dict(lead=-4, lead_echo=-1, bells=-3, bow=-4, choir=-5, shards=-1, low=-12, drum=-5, ticks=0, air=-3)}, irs())
    return S.master(out, -18.5, low=0, high=3, sat=.3), s


def waste_combat():
    s = Song(*WASTE_TIME)
    beat = s.spb / S.SR
    kp = []
    for bar, name in enumerate(WASTE_GRID):
        sec = 0 if bar < 8 else 1 if bar < 12 else 2
        fill = bar in (7, 11, 19)
        k = ("x.....x...x.....", "x.........x.....", "x..x..x...x..x..")[sec]
        tk = "x..xx..xx.x.xxxx" if fill else ("x.....o.x..o..o.", "x...........o.o.", "x..o..x.x..o.oo.")[sec]
        kp.append(k)
        drums(s, bar, k, "........x......." if not fill else "........x...o.oo", 1 if sec != 1 else 0, "", hat_v=.7, kv=1.0, sv=1.0)
        for q, v in steps(tk):
            s.add("taiko", S.taiko(v, 44 if q % 8 == 0 else 55, .75, q % 5), bar * 4 + q / 4, .9, (-.25, .3)[q % 2])
        s.add("plate", S.cog(1.0, 233, .32), bar * 4 + 2, .8, .2)
        s.add("plate", S.snare(.8, .22, .5, 3), bar * 4 + 2, .6, -.1)
        if bar in (0, 4, 8, 12, 16):
            s.add("crash", S.crash(1.0, 1.7, bar % 5), bar * 4, .9, -.2)
            s.add("boom", S.boom(1.0, 33, 1.1), bar * 4, .8)
            s.add("toll", S.bell(164.81 if bar != 8 else 155.56, 5.0, 1.0, .25, 3), bar * 4, .9, .15)
        root = bass_note(name, 28)
        pcs = chord(name)[2]
        fifth = root + 7 if (root + 7) % 12 in pcs else root + 12
        for q, m in ((0, root), (3, root), (6, fifth), (8, root), (11, root + 12), (14, fifth)):
            if sec != 1 or q in (0, 6):
                s.add("bass", S.synthbass(m, .3 if sec == 1 else .16, 1.0 if q in (0, 8) else .8, 700), bar * 4 + q / 4, .9)
        for q in range(16):
            if sec == 1 and q % 4:
                continue
            m = {3: 12, 6: fifth - root, 11: 12, 14: fifth - root}.get(q, 0)
            s.add("spicc", S.spicc(root + 12 + m, .13, 1.0 if q in (0, 3, 6, 8, 11, 14) else .5, .8), bar * 4 + q / 4, .9, -.35)
            s.add("spicc", S.spicc(root + 24 + m, .12, .8 if q in (0, 3, 6, 8, 11, 14) else .4, .8), bar * 4 + q / 4, .6, .35)
        # Icy eighths high above the drums.
        ostinato(s, "ice", bar, name, [4, 1, 3, 0, 2, 1, 3, 2], 71, 91, lambda m, v: S.celesta(m, v, .35), .7, 2, (0, 6, 8, 14), .6)
    for b, m, d in tune(WASTE):
        s.add("brass", S.brass(m - 24, d * beat * .95, 1.0, att=.06, bright=1.15), b, 1.0, -.1)
        if b >= 32:
            s.add("brass", S.brass(m - 12, d * beat * .95, .9, att=.06), b, .75, .15)
        s.add("lead", S.celesta(m + 12, .95), b, .7, .2)
        s.add("lead", S.bell(float(S.mtof(m)), 3.0, .7, .05, int(m) % 7), b, .5, -.25)
        if b >= 48:
            s.add("high", S.strings(m, d * beat, 1.0, att=.1), b, .8, .1)
    pads(s, "choir", WASTE_GRID, 0, S.choir, .95, 47, 66, .2, vowel="oh", att=.3, rel=.8, breath=.2)
    for bar in (1, 3, 5, 13, 15, 17):
        for j, m in enumerate(lead_voices([WASTE_GRID[bar]], 45, 62)[0]):
            s.add("swell", S.brass(m, 2.6, 1.0, att=.1, swell=.9, bright=1.1), bar * 4, .7, (j - 1.5) * .4)
    for b in (32, 48, 80):
        s.add("air", S.riser(2.8, 1.0, 300, 7000, 2), b - 4, .7)
    s.duck(["choir", "bass", "spicc", "high"], kick_beats(kp), .36, .14)
    s.fx("bass", lambda x: S.hp(x, 40, 2))
    s.fx("taiko", lambda x: S.shelf(S.hp(x, 40, 2), 90, -2, False))
    lv = dict(kick=-20, snare=-20.5, taiko=-18, hat=-31, plate=-23, crash=-25, boom=-25, toll=-22.5, bass=-21, spicc=-22, ice=-23.5, brass=-18.5, lead=-20.5, high=-21,
              choir=-21, swell=-23, air=-29)
    out = s.render(lv, {"hall": dict(brass=-7, lead=-4, ice=-7, high=-7, choir=-5, swell=-6, taiko=-7, plate=-6, toll=-5, crash=-8, snare=-8, air=-6, spicc=-12),
                        "room": dict(snare=-7, taiko=-9, spicc=-10, hat=-14, kick=-22)}, irs())
    return S.master(out, -15.2, low=-2, high=2.5, sat=.8), s


def waste_peak():
    s = Song(*WASTE_TIME)
    for bar, name in enumerate(WASTE_GRID):
        sec = 0 if bar < 8 else 1 if bar < 12 else 2
        fill = bar in (7, 11, 19)
        for k, v in steps("..x...x.x.x.x.x." if fill else ("...x.....x....x.", "......x.......x.", ".x...x...x..x..x")[sec]):
            s.add("odaiko", S.taiko(v, 49, .55, k % 5), bar * 4 + k / 4, .9, .15 if k % 4 else -.15)
        # Thirty-seconds at 80 bpm: the drums double the pace without touching the pulse.
        for k in range(32):
            v = (.95, .3, .5, .3)[k % 4] if fill or k % 16 in (0, 1, 2, 3, 6, 7, 10, 12, 13, 14) else 0
            if v and (sec != 1 or fill or k >= 24):
                s.add("toms", S.taiko(v, (92, 116, 104, 130)[(k // 2) % 4], .13, k % 5), bar * 4 + k / 8, .8, (-.55, .5, -.3, .6)[(k // 2) % 4])
        for k, v in steps("....x.......x..o"):
            s.add("shatter", S.cog(v, 2350 if k == 4 else 2090, .10), bar * 4 + k / 4, .7, .4 if k == 4 else -.4)
        ostinato(s, "ostinato", bar, name, [1, 0, 2, 0, 1, 0] if sec != 2 else [2, 1, 3, 1, 2, 0], 76, 98, lambda m, v: S.spicc(m, .07, v, .8), .8, 4 if sec == 1 else 8,
                 (0, 3, 6, 8, 11, 14))
        if fill:
            stabs(s, bar, name, "x...x...x..x..x.", 50, 67, 36)
        elif sec != 1 and bar % 2 == 0:
            stabs(s, bar, name, "x.....x....o....", 50, 67, 36)
        elif sec != 1:
            stabs(s, bar, name, "x..x............", 50, 67, 36)
        for q in ((0, 2) if sec == 2 else (0,)):
            for j, m in enumerate(lead_voices([name], 62, 79)[0]):
                s.add("cry", S.choir(m, .34, 1.0, "ah", .02, .45), bar * 4 + q, .6, (j - 1.5) * .4)
    for b in (32, 48, 64, 80):
        s.add("air", S.riser(1.45, .9, 900, 10000, 2), b - 2, .6)
    s.duck(["ostinato", "cry"], range(80), .25, .12)
    s.fx("odaiko", lambda x: S.shelf(S.hp(x, 55, 2), 110, -4, False))
    s.fx("toms", lambda x: S.hp(x, 85, 2))
    s.fx("stab", lambda x: S.hp(x, 100, 2))
    lv = dict(odaiko=-19.5, toms=-20.5, shatter=-28, stab=-20.5, ostinato=-23, cry=-23, air=-31)
    out = s.render(lv, {"hall": dict(odaiko=-9, toms=-12, stab=-7, ostinato=-10, cry=-5, shatter=-4, air=-7),
                        "room": dict(odaiko=-9, toms=-8, ostinato=-12, shatter=-10)}, irs())
    return S.master(out, -20, ceil=-6, low=-3, high=1.5, sat=.6), s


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


# ---------------------------------------------------------------- island ambiences, 20 s
def stereo_bed(n, bands, seed, mod):
    """Decorrelated periodic noise bands: (lo, hi, level, slope, exponent on `mod`)."""
    out = np.zeros((2, n))
    for i, (lo, hi, a, sl, ex) in enumerate(bands):
        for c in range(2):
            out[c] += a * mod ** ex * (.6 * S.periodic_noise(n, lo, hi, seed + i, sl) + .8 * S.periodic_noise(n, lo, hi, seed + 50 + i * 2 + c, sl))
    return out


def bed(x, rms=-23):
    x = S.circ(lambda y: S.hp(y, 40, 2), x)
    return S.limit(x * S.db(rms - S.rms_db(x)), -3)


def tide():
    n = 20 * S.SR
    t = S.tt(n)
    r = S.rng(91)
    # Three unequal waves; each one climbs slowly, breaks and drains.
    surf = np.full(n, .12)
    for at, a in ((1.2, 1.0), (7.6, .72), (13.4, .9)):
        u = (t - at) % 20
        surf += a * np.where(u < 2.4, (u / 2.4) ** 2.2, np.exp(-(u - 2.4) / 1.5)) * np.clip((20 - u) / 2, 0, 1)
    x = stereo_bed(n, [(50, 180, .5, -.3, .4), (180, 600, .55, -.4, .8), (600, 1800, .42, -.4, 1.2), (1800, 5000, .26, -.5, 1.8), (5000, 11000, .14, -.6, 2.4)], 900, surf)
    s = Song(60, 20)
    for _ in range(46):
        f = 320 * 5 ** r.uniform()
        d = r.uniform(.03, .09)
        k = secs(d)
        s.add("bubbles", S.sine(f * (1 + .7 * np.linspace(0, 1, k) ** 2), k) * S.exp_env(k, d * .35, .003) * r.uniform(.15, .8), r.choice([4.6, 11.0, 17.2]) + r.normal(0, 1.1), .5,
              r.uniform(-.8, .8))
    for b, pts, d, g, p in ((3.0, ((0, 155), (.5, 208), (1.6, 185), (2.6, 233), (3.4, 147)), 3.4, .8, -.4), (12.2, ((0, 233), (.9, 175), (2.0, 196), (2.9, 131)), 2.9, .55, .5)):
        k = secs(d)
        f = np.exp(S.curve([(a, np.log(v)) for a, v in pts], k)) * (1 + .006 * np.sin(S.TAU * 4.6 * S.tt(k)))
        s.add("whale", (S.sine(f, k) + .35 * S.sine(f * 2, k) + .14 * S.sine(f * 3.01, k)) * np.sin(np.pi * np.linspace(0, 1, k)) ** 1.3, b, g, p)
    y = s.render(dict(bubbles=-27, whale=-27), {"hall": dict(bubbles=-4, whale=5)}, irs())
    return bed(x / np.std(x) * .06 + y * .5), s


def gears():
    n = 20 * S.SR
    t = S.tt(n)
    s = Song(60, 20)
    r = S.rng(92)
    for k in range(40):
        s.add("clock", S.tick(.8 if k % 2 == 0 else .6, k % 2 == 1), k / 2, .8, -.35)
    for k in range(100):
        s.add("small", S.tick(.30 if k % 5 else .5, False), k / 5 + .07, .5, .55, abs(r.normal(0, .003)))
    for k in range(8):
        s.add("wheel", S.cog(.7, (310, 275)[k % 2], .11), k * 2.5 + .25, .8, .2)
        s.add("wheel", S.cog(.4, 420, .06), k * 2.5 + .43, .7, .25)
    for i in range(14):
        s.add("ratchet", S.cog(.35, 980 + 14 * i, .025), 8.6 + i * .075, .6, -.6)
        s.add("ratchet", S.cog(.3, 1240 - 9 * i, .025), 16.1 + i * .095, .6, .65)
    for b, d, p, sd in ((3.4, 1.7, -.5, 1), (10.4, 2.3, .45, 2), (14.6, 1.3, -.1, 3)):
        k = secs(d)
        u = np.linspace(0, 1, k)
        s.add("steam", S.svf_bp(S.white(k, 930 + sd), S.geom(4200, 1500, k), .7) * np.minimum(u / .12, 1) ** 1.5 * (1 - u) ** 1.6, b, .8, p)
    y = s.render(dict(clock=-31, small=-37, wheel=-29, ratchet=-35, steam=-29), {"hall": dict(clock=-8, small=-6, wheel=-5, ratchet=-3, steam=-5), "room": dict(clock=-6, small=-6)}, irs())
    turn = 1 + .22 * np.sin(S.TAU * .4 * t) + .1 * np.sin(S.TAU * .15 * t + 1)
    hum = sum(a * np.sin(S.TAU * f * t + f) for f, a in ((55, 1), (55.1, .5), (110, .55), (110.15, .3), (164.8, .22), (220.1, .12), (329.6, .05)))
    x = stereo_bed(n, [(60, 240, .6, -.3, 1), (240, 900, .35, -.5, 1), (900, 3500, .10, -.6, 1)], 940, turn)
    return bed(x / np.std(x) * .035 + hum * turn * .035 + y * .9), s


def void():
    n = 20 * S.SR
    t = S.tt(n)
    gust = .58 + .20 * np.sin(S.TAU * t / 20 + 2) + .12 * np.sin(S.TAU * 2 * t / 20) + .08 * np.sin(S.TAU * 5 * t / 20 + 1)
    x = stereo_bed(n, [(90, 260, .18, -.3, .5), (500, 1400, .22, -.4, 1), (1400, 3200, .42, -.7, 1.4), (3200, 5600, .20, -1.0, 1.9)], 960, gust)
    x /= np.std(x)
    for f0, k, g in ((1245, 2, .22), (1760, 3, .16), (2637, 1, .10)):
        f = f0 * 2 ** (.7 / 12 * np.sin(S.TAU * k * t / 20 + k))
        for c in range(2):
            w = S.periodic_noise(n, 500, 6000, 970 + k * 3 + c)
            y = S._svf(np.concatenate([w, w]), np.concatenate([f, f]), 60.0, 1)[n:]
            x[c] += y / np.std(y) * g * gust ** 2
    s = Song(60, 20)
    for b, nm, v, p in ((1.4, "B6", .5, -.6), (1.75, "F#7", .3, -.3), (4.9, "E7", .35, .6), (8.2, "C7", .45, .2), (8.42, "B6", .3, .3), (8.9, "E6", .4, 0),
                        (12.6, "F7", .28, -.7), (15.1, "B6", .45, .5), (15.3, "D#7", .28, .6), (15.9, "F#6", .3, .4), (18.6, "E7", .25, -.2)):
        m = note(nm)
        s.add("chimes", S.musicbox(m, v, 1.5), b, .5, p)
        s.add("chimes", S.celesta(m, v, .5), b, .3, p)
    y = s.render(dict(chimes=-23), {"hall": dict(chimes=4)}, irs())
    return bed(x * .05 + y * .3, -24), s


# ---------------------------------------------------------------- the abyss, 132 bpm, 64 beats
DEEP_GRID = ["Am", "Am", "Bb", "Am", "Am", "Am", "Ebmaj7", "E7b9", "Am", "Am", "Bb", "Bb", "Fm", "Fm", "E7b9", "E7b9"]
DEEP_TIME = (132, 64)


def deep_calm():
    """Hardly music: a floor that hums, and a tune that never gets past its middle."""
    s = Song(*DEEP_TIME)
    n = s.n
    t = S.tt(n)
    loop = n / S.SR
    f = lambda hz: round(hz * loop) / loop
    drone = sum(a * np.sin(S.TAU * f(hz) * t + 2.2 * np.sin(S.TAU * k * t / loop + k)) for hz, a, k in ((55, 1, 1), (58.3, .5, 2), (82.4, .35, 3), (27.5, .8, 1)))
    s.add("drone", np.stack([drone, np.roll(drone, n // 7)]) * (.75 + .25 * np.sin(S.TAU * 2 * t / loop)), 0)
    for start, off in ((6, 0), (36, .04)):
        for i, (nm, b) in enumerate((("A4", 0), ("C5", 1.5), ("E5", 2.5), ("D5", 4), ("C5", 5), ("B4", 6.5))):
            s.add("box", S.musicbox(note(nm) + (12 if start > 10 else 0) - off, .5 - i * .05, .7), start + b * 1.25, .8, -.2 + i * .1, .02 * i)
    for b, m, v in ((0, 45, "oo"), (16, 46, "oo"), (28, 51, "oh"), (40, 45, "oo"), (52, 52, "oh")):
        s.add("choir", S.choir(m, 5.0, .8, v, 2.0, 2.6, .6), b, .8, -.3)
        s.add("choir", S.choir(m + 1 if b in (28, 52) else m + 7, 4.6, .6, v, 2.4, 2.6, .7), b + .6, .7, .35)
    for b in (0, 32):
        s.add("drum", S.boom(.6, 29, 1.6), b, .8)
        s.add("drum", S.taiko(.4, 40, 1.4), b + .03, .8)
    for b, d in ((13, 3.0), (47, 3.4)):
        s.add("air", S.riser(d, .4, 180, 1400, 5)[..., ::-1], b, .6, .3)
    lv = dict(drone=-23, box=-26, choir=-24, drum=-25, air=-36)
    out = s.render(lv, {"hall": dict(box=1, choir=-2, drum=-4, air=0)}, irs())
    return S.master(out, -20, low=1, high=-1, sat=.3), s


def deep_combat():
    s = Song(*DEEP_TIME)
    kp = []
    for bar, name in enumerate(DEEP_GRID):
        sec = 0 if bar < 8 else 1 if bar < 12 else 2
        fill = bar in (7, 11, 15)
        k = ("x..x..x.x..x..x.", "x..x..x.x.x.x.x.", "x.x...x.x.x...x.")[sec]
        kp.append(k)
        drums(s, bar, k, "....x.......x..." if not fill else "....x..x..x.xxxx", 1, "", hat_v=.6, kv=1.0, sv=1.0)
        for q, v in steps("x.....x...x....." if not fill else "x.x.x.xxx.xxxxxx"):
            s.add("taiko", S.taiko(v, 47 if q % 8 == 0 else 60, .5, q % 5), bar * 4 + q / 4, .9, (-.3, .3)[q % 2])
        s.add("plate", S.cog(1.0, 196 if bar % 2 else 233, .4), bar * 4 + 1, .8, .25)
        s.add("plate", S.cog(.8, 311, .2), bar * 4 + 3.5, .7, -.35)
        root = bass_note(name, 28)
        # The riff sits on the root, bites the semitone above it, and drops.
        for q, m, v in ((0, 0, 1), (1, 0, .7), (3, 0, .9), (4, 1, 1), (6, 0, .9), (7, 0, .7), (8, 0, 1), (10, 6, .95), (11, 5, .9), (12, 1, 1), (14, 0, .9)):
            s.add("riff", S.synthbass(root + m, .12, v, 1500, 2.4), bar * 4 + q / 4, .9)
            s.add("riff", S.synthbass(root + 12 + m, .1, v * .8, 2200, 2.0), bar * 4 + q / 4, .7, .15)
            s.add("low", S.synthbass(root - 12 + m if root + m >= 40 else root + m, .13, v, 420, 1.0), bar * 4 + q / 4, .9)
        for q in range(0, 16, 2):
            s.add("spicc", S.spicc(root + 24 + (0, 1, 0, 6, 0, 1, 7, 6)[q // 2], .1, .9 if q % 6 == 0 else .5, 1.0), bar * 4 + q / 4, .7, -.4 if q % 4 else .4)
        if bar in (0, 8, 12):
            s.add("crash", S.crash(1.0, 1.5, bar), bar * 4, .8, -.2)
            s.add("boom", S.boom(1.0, 31, 1.2), bar * 4, .9)
        if bar % 4 == 3:
            for j, m in enumerate(lead_voices([name], 45, 62)[0]):
                s.add("swell", S.brass(m, 1.6, 1.0, att=.08, swell=.95, bright=1.2), bar * 4, .7, (j - 1.5) * .4)
    pads(s, "choir", DEEP_GRID, 0, S.choir, .95, 45, 64, .1, vowel="oh", att=.1, rel=.5, breath=.25)
    # The tune of the lullaby in brass; here too it stops half way.
    for start in (32, 48):
        for nm, b, d in (("A2", 0, 1.4), ("C3", 1.5, .9), ("E3", 2.5, 1.4), ("D3", 4, .9), ("C3", 5, 1.4), ("B2", 6.5, 3.4)):
            s.add("brass", S.brass(note(nm), d * s.spb / S.SR, 1.0, att=.04, bright=1.3), start + b, 1.0, -.1)
            s.add("brass", S.brass(note(nm) + 12, d * s.spb / S.SR, .8, att=.05), start + b, .6, .2)
    for b in (30, 46, 62):
        s.add("air", S.riser(.9, .9, 300, 8000, 2), b, .6)
    s.duck(["riff", "low", "choir", "spicc"], kick_beats(kp), .42, .11)
    s.fx("riff", lambda x: S.hp(S.drive(x * 3.2, 3.2), 90, 2))
    s.fx("low", lambda x: S.hp(x, 34, 2))
    lv = dict(kick=-18.5, snare=-19.5, hat=-31, taiko=-20.5, plate=-24, riff=-19.5, low=-21, spicc=-25, crash=-26, boom=-24, choir=-23, swell=-23, brass=-19.5, air=-30)
    out = s.render(lv, {"hall": dict(brass=-7, choir=-5, swell=-6, taiko=-9, plate=-5, crash=-8, snare=-11, air=-6),
                        "room": dict(snare=-8, taiko=-9, riff=-16, spicc=-10)}, irs())
    return S.master(out, -14.8, low=-1, high=2, sat=1.0), s


def deep_peak():
    s = Song(*DEEP_TIME)
    for bar, name in enumerate(DEEP_GRID):
        fill = bar % 4 == 3
        for q in range(16):
            v = 1.0 if q % 3 == 0 or fill else .45
            s.add("toms", S.taiko(v, (84, 110, 96, 126)[q % 4], .14, q % 5), bar * 4 + q / 4, .8, (-.5, .5, -.2, .4)[q % 4])
        for q, v in steps("..x...x...x...x." if not fill else "x.x.x.x.x.x.x.x."):
            s.add("anvil", S.cog(v, 1480 if q % 8 == 2 else 1320, .14), bar * 4 + q / 4, .7, .4 if q % 8 == 2 else -.4)
        ostinato(s, "ostinato", bar, name, [0, 1, 0, 2, 0, 1, 3, 2], 69, 92, lambda m, v: S.spicc(m, .08, v, 1.1), .8, 4, (0, 3, 6, 8, 11, 14))
        stabs(s, bar, name, "x..x..x.....x.x." if bar % 2 else "x..x..x.........", 50, 67, 36)
        for j, m in enumerate(lead_voices([name], 62, 79)[0]):
            s.add("cry", S.choir(m, .3, 1.0, "ah", .02, .4), bar * 4, .6, (j - 1.5) * .4)
            if bar % 2:
                s.add("cry", S.choir(m + 1, .22, .8, "ah", .02, .3), bar * 4 + 2.5, .5, (1.5 - j) * .4)
    for b in (14, 30, 46, 62):
        s.add("air", S.riser(.9, .9, 900, 10000, 2), b, .6)
    s.duck(["ostinato", "cry"], range(64), .25, .1)
    s.fx("toms", lambda x: S.hp(x, 80, 2))
    s.fx("stab", lambda x: S.hp(x, 100, 2))
    lv = dict(toms=-20.5, anvil=-28, stab=-21, ostinato=-24, cry=-23.5, air=-31)
    out = s.render(lv, {"hall": dict(toms=-12, stab=-8, ostinato=-10, cry=-5, anvil=-4, air=-7), "room": dict(toms=-8, ostinato=-12, anvil=-10)}, irs())
    return S.master(out, -20, ceil=-6, low=-3, high=1.5, sat=.7), s


def deep_bed(seed, hum, bands, rate, extra=None):
    """The room tone of a belt: air, a hum of its own, and far things that happen once in a loop."""
    n = 20 * S.SR
    t = S.tt(n)
    mod = .7 + .2 * np.sin(S.TAU * t / 20 + seed) + .1 * np.sin(S.TAU * rate * t / 20)
    x = stereo_bed(n, bands, 1200 + seed * 40, mod)
    x /= np.std(x)
    h = sum(a * np.sin(S.TAU * f * t + 1.6 * np.sin(S.TAU * k * t / 20 + k)) for f, a, k in hum)
    y = x * .045 + np.stack([h, np.roll(h, 9000)]) * .05
    s = Song(60, 20)
    if extra:
        extra(s, S.rng(1300 + seed))
        y = y + s.render({k: -29 for k in s.bus}, {"hall": {k: 3 for k in s.bus}}, irs()) * .7
    return bed(y, -23.5), s


def deep_1():
    """The snuffery: cinders tick as they cool, chains turn."""
    def far(s, r):
        for _ in range(70):
            s.add("cinder", S.woodblock(r.uniform(.1, .4), r.uniform(1800, 4200)), r.uniform(0, 20), .5, r.uniform(-.9, .9))
        for b in (2.5, 9.4, 15.8):
            for i in range(9):
                s.add("chain", S.cog(.4, 700 + 60 * (i % 3), .05), b + i * .16 + r.uniform(0, .05), .6, -.5 + b / 16)
    return deep_bed(1, ((48.0, 1, 1), (51.05, .7, 2), (96.0, .3, 3)), [(40, 160, .8, -.3, 1), (160, 700, .4, -.5, 1.3), (1500, 5000, .08, -.6, 2)], 3, far)


def deep_2():
    """The moat: wind over the necks of a thousand broken jugs, and drops."""
    def far(s, r):
        for _ in range(26):
            s.add("drops", S.musicbox(int(r.integers(78, 98)), r.uniform(.1, .35), .5), r.uniform(0, 20), .5, r.uniform(-.8, .8))
        for b, m in ((1.0, 57), (8.5, 58), (14.0, 53)):
            s.add("jug", S.glass(m, 3.5, .8, att=1.4, rel=2), b, .7, -.4 + b / 18)
    return deep_bed(2, ((61.75, 1, 1), (65.4, .5, 3), (185, .12, 2)), [(60, 300, .6, -.3, 1), (400, 1100, .5, -.4, 1.5), (1100, 3000, .2, -.6, 2)], 4, far)


def deep_3():
    """The quiet hour: someone rocks something, and does not stop."""
    def far(s, r):
        for i in range(10):
            s.add("rock", S.woodblock(.5, 260 if i % 2 else 310), i * 2 + .2, .6, -.3)
            s.add("rock", S.woodblock(.25, 420), i * 2 + 1.25, .5, -.2)
        for b, k in ((4.0, "A5"), (4.8, "C6"), (5.3, "E6"), (6.1, "D6"), (6.6, "C6"), (7.5, "B5")):
            s.add("hum", S.choir(note(k) - 12, .7, .5, "oo", .15, .8, .4), b, .5, .5)
    return deep_bed(3, ((55, 1, 1), (82.5, .5, 2), (110.3, .25, 3)), [(50, 220, .7, -.3, 1), (220, 900, .3, -.5, 1.2), (3000, 7000, .05, -.8, 1.5)], 5, far)


def deep_4():
    """Nothing at all. The ear begins to make things up."""
    def far(s, r):
        for b, m in ((3.0, 69), (12.7, 68)):
            s.add("ring", S.glass(m + 12, 4.0, .5, att=2.0, rel=2.4), b, .4, .3 - b / 20)
        s.add("one", S.taiko(.5, 36, 1.8), 9.0, .8)
    return deep_bed(4, ((31.0, 1.4, 1), (33.05, 1, 2), (46.25, .4, 1)), [(30, 110, .8, -.2, 1), (110, 400, .18, -.5, 1)], 2, far)


CUES = {"music_calm_4": deep_calm, "music_combat_4": deep_combat, "music_peak_4": deep_peak, "amb_deep_1": deep_1, "amb_deep_2": deep_2, "amb_deep_3": deep_3, "amb_deep_4": deep_4,
        "music_menu": menu, "music_calm": calm, "music_combat": combat, "music_peak": peak, "music_boss": boss, "music_victory": victory,
        "music_defeat": defeat, "amb_wind": wind, "music_calm_2": amber_calm, "music_combat_2": amber_combat, "music_peak_2": amber_peak,
        "music_calm_3": waste_calm, "music_combat_3": waste_combat, "music_peak_3": waste_peak, "amb_tide": tide, "amb_gears": gears, "amb_void": void}

if __name__ == "__main__":
    for name in sys.argv[1:] or CUES:
        x, song = CUES[name]()
        np.save(f"/tmp/audio/{name}.npy", x.astype(np.float32))
        print(name, x.shape[1] / S.SR, "peak", round(20 * np.log10(np.abs(x).max()), 2), "rms", round(S.rms_db(x), 2), flush=True)
        for k, b in sorted(song.bus.items()):
            print(f"   {k:10s} rms {S.rms_db(b):6.1f} pk {20 * np.log10(np.abs(b).max() + 1e-9):6.1f}")
