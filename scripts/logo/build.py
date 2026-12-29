"""Draw the VASTRO logo and the app icon.

    pip install numpy scipy fonttools brotli && python3 scripts/logo/build.py

The last letter is the dead star itself, and the rail of tram number zero runs under the word and around it.
Letters are outlines of Yeseva One (SIL OFL 1.1), so the files need no font. Every logo has two states of the same size:
lit, and `-dark` for the moment before the star wakes; `-plain` is one colour for small prints.
"""
import json
import math
import pathlib
import sys

import numpy as np
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from scipy.spatial import Voronoi

ROOT = pathlib.Path(__file__).resolve().parents[2]
FONTS = ROOT / "node_modules/@fontsource/yeseva-one/files"
H = 1330
BASE = 940  # baseline of the letters
R = 372  # radius of the star
CAR = 1.12  # size of the tram


def f(v):
    return f"{v:.1f}".rstrip("0").rstrip(".")


def line(points, close=False):
    return "M" + "L".join(f"{f(x)} {f(y)}" for x, y in points) + ("Z" if close else "")


def letters(text, subset, x):
    """Outlines of all letters but the last, and where the last one would be centred."""
    font = TTFont(FONTS / f"yeseva-one-{subset}-400-normal.woff2")
    glyphs, names = font.getGlyphSet(), font.getBestCmap()
    kern = {"ВА": -6, "АС": -26, "СТ": 6, "ТР": 8, "VA": -122, "AS": -24, "ST": 10, "TR": 8}
    out = []
    for i, ch in enumerate(text[:-1]):
        pen = SVGPathPen(glyphs, ntos=f)
        glyphs[names[ord(ch)]].draw(TransformPen(pen, (1, 0, 0, -1, x, BASE)))
        out.append(pen.getCommands())
        x += glyphs[names[ord(ch)]].width + kern.get(text[i:i + 2], 0) + 14
    return out, x + R - 4


def jag(a, b, rng, k=0.13, depth=3):
    """A broken line between two points."""
    pts = [np.array(a, float), np.array(b, float)]
    for _ in range(depth):
        new = [pts[0]]
        for p, q in zip(pts, pts[1:]):
            d = q - p
            new += [(p + q) / 2 + np.array([-d[1], d[0]]) * rng.uniform(-k, k), q]
        pts = new
    return pts


def blade(points, w0, w1):
    """A crack as a closed shape: wide at one end, thin at the other."""
    p = np.array(points)
    d = np.gradient(p, axis=0)
    n = np.stack([-d[:, 1], d[:, 0]], 1) / (np.linalg.norm(d, axis=1)[:, None] + 1e-6)
    w = np.linspace(w0, w1, len(p))[:, None] / 2
    return line(list(p + n * w) + list((p - n * w)[::-1]), True)


def star_cracks(cx, cy, r, seed, cells, wide):
    """Plates of a cooled crust: a Voronoi net laid over a ball, wide in the middle and thin at the limb."""
    rng = np.random.default_rng(seed)
    pts = []
    while len(pts) < cells:
        p = rng.uniform(-1.25, 1.25, 2)
        if all(np.hypot(*(p - q)) > 0.36 for q in pts):
            pts.append(p)
        elif rng.random() < 0.002:
            break
    vor = Voronoi(np.array(pts + [[9, 9], [-9, 9], [9, -9], [-9, -9]]))
    # From the flat net to the ball: distances shrink toward the limb.
    ball = lambda p: np.array([cx, cy]) + r * np.sin(np.clip(np.hypot(*p), 0, 1.5) * 1.05) * p / (np.hypot(*p) + 1e-6)
    main, thin = [], []
    for a, b in vor.ridge_vertices:
        if a < 0 or b < 0:
            continue
        p, q = vor.vertices[a], vor.vertices[b]
        if min(np.hypot(*p), np.hypot(*q)) > 1.35:
            continue
        mid = np.hypot(*((p + q) / 2))
        w = wide * r * max(0.25, 1 - 0.62 * mid) * rng.uniform(0.7, 1.35)
        path = jag(ball(p), ball(q), rng, 0.12)
        (main if w > wide * r * 0.62 else thin).append(blade(path, w * rng.uniform(0.7, 1.2), w * rng.uniform(0.5, 1)))
    return "".join(main), "".join(thin)


def veins(cx, cy, seed, left):
    """Cracks that run from the star into the porcelain letters and get thin on the way."""
    rng = np.random.default_rng(seed)
    out = []
    for y0, y1, reach in ((-120, -250, 0.74), (60, 40, 0.98), (200, 250, 0.6)):
        a = np.array([cx - R * 0.9, cy + y0])
        b = np.array([cx - (cx - left) * reach, cy + y1])
        path = jag(a, b, rng, 0.1, 5)
        out.append(blade(path, 17, 2))
        for i in range(3, len(path) - 4, 4):
            k = 1 - i / len(path)
            ang = rng.uniform(0.5, 1.25) * rng.choice([-1, 1]) + math.pi
            end = path[i] + np.array([math.cos(ang), math.sin(ang)]) * rng.uniform(90, 230) * (0.5 + k)
            out.append(blade(jag(path[i], end, rng, 0.16, 3), 10 * k + 3, 1))
    return "".join(out)


def rail(cx, cy, left):
    """The line from the first letter to the star and once around it. Returns points and half widths."""
    tilt, rx, ry = -0.32, R * 1.5, R * 0.46
    ring = []
    for a in np.linspace(math.pi * 0.62, -math.pi * 1.17, 150):
        x, y = rx * math.cos(a), ry * math.sin(a)
        ring.append((cx + x * math.cos(tilt) - y * math.sin(tilt), cy + 26 + x * math.sin(tilt) + y * math.cos(tilt), math.sin(a)))
    ring = np.array(ring)
    p3 = ring[0, :2]
    t = ring[1, :2] - ring[0, :2]
    t /= np.hypot(*t)
    p0 = np.array([left - 170, BASE + 300])
    p1 = np.array([left + (p3[0] - left) * 0.42, BASE + 215])
    p2 = p3 - t * 760
    s = np.linspace(0, 1, 170)[:, None]
    lead = (1 - s) ** 3 * p0 + 3 * (1 - s) ** 2 * s * p1 + 3 * (1 - s) * s * s * p2 + s ** 3 * p3
    pts = np.vstack([lead, ring[1:, :2]])
    depth = np.concatenate([np.full(len(lead), ring[0, 2]), ring[1:, 2]])
    near = 1 + 0.35 * np.clip(depth, -1, 1)
    near[:len(lead)] *= np.linspace(1.35, 1, len(lead))
    # Even steps, or the sleepers would crowd.
    d = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(pts, axis=0).T))])
    u = np.arange(0, d[-1], 13)
    return np.stack([np.interp(u, d, pts[:, 0]), np.interp(u, d, pts[:, 1]), np.interp(u, d, near), np.interp(u, d, depth)], 1)


def rail_svg(track, i0, i1, lit):
    p = track[i0:i1]
    if len(p) < 3:
        return ""
    d = np.gradient(p[:, :2], axis=0)
    n = np.stack([-d[:, 1], d[:, 0]], 1) / np.linalg.norm(d, axis=1)[:, None]
    g = 17 * p[:, 2:3]
    a, b = p[:, :2] - n * g, p[:, :2] + n * g
    ties = "".join(f"M{f(q[0])} {f(q[1])}L{f(r[0])} {f(r[1])}" for q, r in zip((p[:, :2] - n * g * 1.75)[2::4], (p[:, :2] + n * g * 1.75)[2::4]))
    both = line(a) + line(b)
    top, low = ("#ffe9bd", "#b5762f") if lit else ("#8f8494", "#4a4358")
    return (f'<path d="{ties}" stroke="#0a0f1f" stroke-width="25"/><path d="{both}" stroke="#0a0f1f" stroke-width="23"/>'
            f'<path d="{ties}" stroke="{low}" stroke-width="12"/><path d="{both}" stroke="{low}" stroke-width="12"/>'
            f'<path d="{both}" stroke="{top}" stroke-width="5" transform="translate(0 -2.500)"/>')


def tram_svg(lit):
    """Number zero from the side: 420 wide, wheels at y = 0, nose to the right."""
    glass = "url(#glass)" if lit else "#232b4a"
    brass, cream, roof = ("#d9a660", "#f1e6d2", "#26335f") if lit else ("#6f6574", "#6e7088", "#1b2342")
    win = "".join(f'<rect x="{-176 + i * 54}" y="-122" width="40" height="50" rx="8"/>' for i in range(6))
    lamp = '<path d="M206 -62L640 -150L640 60Z" fill="url(#beam)"/><circle cx="203" cy="-58" r="34" fill="#ffd796" opacity=".55" filter="url(#soft)"/>' if lit else ""
    return (f'{lamp}<g stroke="#0a0f1f" stroke-width="14" stroke-linejoin="round" paint-order="stroke">'
            f'<path d="M-150 -30L-96 -30L-118 2L-176 2Z" fill="{brass}"/><path d="M96 -30L150 -30L176 2L118 2Z" fill="{brass}"/>'
            f'<path d="M-200 -136H176Q206 -136 208 -96V-40Q208 -26 194 -26H-196Q-210 -26 -210 -40V-122Q-210 -136 -200 -136Z" fill="{cream}"/>'
            f'<path d="M-216 -132Q-206 -178 -150 -178H130Q196 -178 216 -132Z" fill="{roof}"/><path d="M-120 -178H100V-196Q100 -202 92 -202H-112Q-120 -202 -120 -196Z" fill="{roof}"/></g>'
            f'<g fill="{glass}" stroke="{brass}" stroke-width="7">{win}<path d="M150 -122H176Q190 -122 192 -96V-72H150Z"/></g>'
            f'<path d="M-210 -52H208V-26H-210Z" fill="{roof}"/><path d="M-213 -56H211" stroke="{brass}" stroke-width="8"/><path d="M-216 -134H216" stroke="{brass}" stroke-width="9"/>'
            f'<circle cx="203" cy="-58" r="13" fill="{"#fff6dc" if lit else "#4c5270"}" stroke="{brass}" stroke-width="6"/>')


def star_svg(cx, cy, r, main, thin, lit, k=1.0):
    """`k` scales the glow for small pictures."""
    glow = f'<circle cx="{f(cx)}" cy="{f(cy)}" r="{f(r * 1.55)}" fill="url(#halo)"/>' if lit else ""
    hot, warm = ("#fff3cf", "#ffa23e") if lit else ("#3a3352", "#1a1730")
    light = f'<g clip-path="url(#ball)"><path d="{main}{thin}" fill="#ff7a1e" filter="url(#wide)"/><path d="{main}{thin}" fill="#ffb24d" filter="url(#soft)"/></g>' if lit else ""
    rim = "#ffd08a" if lit else "#6f6a8c"
    return (f'{glow}<circle cx="{f(cx)}" cy="{f(cy)}" r="{f(r + 13 * k)}" fill="#0a0f1f"/><circle cx="{f(cx)}" cy="{f(cy)}" r="{f(r)}" fill="url(#crust)"/>'
            f'<clipPath id="ball"><circle cx="{f(cx)}" cy="{f(cy)}" r="{f(r)}"/></clipPath>'
            f'<g clip-path="url(#ball)"><path d="{main}{thin}" fill="#07060f" transform="translate({f(-7 * k)} {f(-9 * k)})" opacity=".75"/></g>{light}'
            f'<g clip-path="url(#ball)"><path d="{main}{thin}" fill="{warm}" stroke="{warm}" stroke-width="{f(5 * k)}"/><path d="{main}" fill="{hot}"/></g>'
            f'<circle cx="{f(cx)}" cy="{f(cy)}" r="{f(r)}" fill="url(#shade)"/><circle cx="{f(cx)}" cy="{f(cy)}" r="{f(r - 3 * k)}" fill="none" stroke="{rim}" stroke-width="{f(6 * k)}" opacity=".8"/>')


def defs(cx, cy, r, lit, blur=1.0):
    face = [("0", "#fffaf0"), (".42", "#ffeccb"), (".72", "#f6c27a"), ("1", "#c07a33")] if lit else [("0", "#8d90ab"), (".5", "#666a8a"), ("1", "#3c4062")]
    crust = ("#5a4460", "#2a2344", "#120f26") if lit else ("#4a4a70", "#262748", "#111329")
    stops = lambda s: "".join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in s)
    return (f'<defs><linearGradient id="face" gradientUnits="userSpaceOnUse" x1="0" y1="{BASE - 710}" x2="0" y2="{BASE + 10}">{stops(face)}</linearGradient>'
            f'<linearGradient id="brass" gradientUnits="userSpaceOnUse" x1="0" y1="{BASE - 720}" x2="0" y2="{BASE + 30}">{stops([("0", "#ffe6b4"), (".45", "#c99449"), (".55", "#8a5a24"), ("1", "#e0a659")] if lit else [("0", "#77718a"), ("1", "#3d3850")])}</linearGradient>'
            f'<radialGradient id="crust" cx=".36" cy=".3" r=".8">{stops([("0", crust[0]), (".5", crust[1]), ("1", crust[2])])}</radialGradient>'
            f'<radialGradient id="shade" cx=".4" cy=".36" r=".64"><stop offset=".55" stop-color="#05040d" stop-opacity="0"/><stop offset="1" stop-color="#05040d" stop-opacity=".62"/></radialGradient>'
            f'<radialGradient id="halo"><stop offset=".5" stop-color="#ff9a3c" stop-opacity=".62"/><stop offset=".72" stop-color="#ff7f2a" stop-opacity=".2"/><stop offset="1" stop-color="#ff7f2a" stop-opacity="0"/></radialGradient>'
            '<linearGradient id="glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffb648"/><stop offset="1" stop-color="#fff0c4"/></linearGradient>'
            '<linearGradient id="beam"><stop offset="0" stop-color="#ffdf9e" stop-opacity=".6"/><stop offset="1" stop-color="#ffdf9e" stop-opacity="0"/></linearGradient>'
            f'<filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="{f(11 * blur)}"/></filter>'
            f'<filter id="wide" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="{f(34 * blur)}"/></filter></defs>')


def logo(text, subset, lit, tram=True):
    left = 190
    glyphs, cx = letters(text, subset, left)
    cy = BASE - 352
    main, thin = star_cracks(cx, cy, R, 11, 30, 0.062)
    word = "".join(glyphs)
    track = rail(cx, cy, left)
    width = cx + R * 1.72
    # Where the ring leaves the front of the star and goes behind it.
    turn = int(np.argmax(track[:, 0]))
    ride = int(len(track) * 0.205)
    p, q = track[ride], track[ride + 4]
    ang = math.degrees(math.atan2(q[1] - p[1], q[0] - p[0]))
    car = f'<g transform="translate({f(p[0])} {f(p[1] - 16)}) rotate({f(ang)}) scale({CAR})">{tram_svg(lit)}</g>' if tram else ""
    crack = veins(cx, cy, 5, left)
    deep = "#6b3f1c" if lit else "#262a48"
    glow = f'<path d="{word}" fill="#ff9d3f" opacity=".5" filter="url(#wide)"/>' if lit else ""
    inlay = (f'<path d="{crack}" fill="#ff8a24" filter="url(#soft)" opacity=".9"/><path d="{crack}" fill="#c4571a" stroke="#c4571a" stroke-width="6"/><path d="{crack}" fill="#ffe3a0"/>'
             if lit else f'<path d="{crack}" fill="#23274a" stroke="#23274a" stroke-width="4"/>')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {f(width)} {H}" fill="none"><title>{text.capitalize()}</title>{defs(cx, cy, R, lit)}'
            '<linearGradient id="fade" gradientUnits="userSpaceOnUse" x1="20" y1="0" x2="420" y2="0"><stop stop-color="#000"/><stop offset="1" stop-color="#fff"/></linearGradient>'
            f'<mask id="start" maskUnits="userSpaceOnUse" x="0" y="0" width="{f(width)}" height="{H}"><path d="M0 0H{f(width)}V{H}H0Z" fill="url(#fade)"/></mask><g>'
            f'{rail_svg(track, turn, len(track), lit)}{glow}'
            f'<g stroke-linejoin="round"><path d="{word}" fill="#0a0f1f" stroke="#0a0f1f" stroke-width="58" transform="translate(0 16)"/>'
            f'<path d="{word}" stroke="{deep}" stroke-width="30" transform="translate(0 15)"/><path d="{word}" stroke="url(#brass)" stroke-width="28"/>'
            f'<path d="{word}" fill="#0a0f1f" stroke="#0a0f1f" stroke-width="9"/><path d="{word}" fill="url(#face)"/></g>'
            f'<clipPath id="word"><path d="{word}"/></clipPath><g clip-path="url(#word)"><path d="{word}" stroke="#fff" stroke-opacity="{".85" if lit else ".22"}" stroke-width="13" transform="translate(0 7)"/>'
            f'<path d="{word}" stroke="#7a3d10" stroke-opacity=".4" stroke-width="13" transform="translate(0 -8)"/>{inlay}</g>'
            f'{star_svg(cx, cy, R, main, thin, lit)}<g mask="url(#start)">{rail_svg(track, 0, turn + 1, lit)}</g>'
            f'{car}</g></svg>')


def plain(text, subset):
    left = 190
    glyphs, cx = letters(text, subset, left)
    cy = BASE - 352
    main, thin = star_cracks(cx, cy, R, 11, 30, 0.062)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{left - 10} {BASE - 740} {f(cx + R - left + 30)} 780" fill="currentColor"><title>{text.capitalize()}</title>'
            f'<path d="{"".join(glyphs)}"/><mask id="m"><circle cx="{f(cx)}" cy="{cy}" r="{R}" fill="#fff"/><path d="{main}{thin}" fill="#000" stroke="#000" stroke-width="9"/></mask>'
            f'<circle cx="{f(cx)}" cy="{cy}" r="{R}" mask="url(#m)"/></svg>')


def icon():
    """The star in its ring on an enamel tile. Few thick cracks, so that it still reads at 16 pixels."""
    c, r = 512, 306
    rng = np.random.default_rng(4)
    at = lambda x, y: (c + x * r, c + y * r)
    bones = [((-0.28, -1.0), (-0.12, -0.36)), ((-0.12, -0.36), (0.16, 0.1)), ((0.16, 0.1), (-0.06, 0.52)), ((-0.06, 0.52), (0.1, 1.02)),
             ((-0.12, -0.36), (-0.62, -0.12)), ((-0.62, -0.12), (-1.0, -0.3)), ((-0.62, -0.12), (-0.7, 0.62)), ((0.16, 0.1), (0.62, -0.1)),
             ((0.62, -0.1), (1.0, 0.16)), ((0.62, -0.1), (0.52, -0.84))]
    main = "".join(blade(jag(at(*a), at(*b), rng, 0.09), 44 if i < 4 else 32, 36 if i < 4 else 18) for i, (a, b) in enumerate(bones))
    ring = []
    for a in np.linspace(math.pi * 1.2, -math.pi * 0.72, 160):
        x, y, t = 432 * math.cos(a), 122 * math.sin(a), -0.38
        ring.append((c + x * math.cos(t) - y * math.sin(t), c + 12 + x * math.sin(t) + y * math.cos(t), math.sin(a)))
    ring = np.array(ring)
    part = lambda front: "".join(line(s[:, :2]) for s in np.split(ring, np.where(np.diff((ring[:, 2] > 0).astype(int)))[0] + 1) if len(s) > 1 and (s[1, 2] > 0) == front)
    band = lambda d: f'<path d="{d}" stroke="#0a0f1f" stroke-width="66"/><path d="{d}" stroke="#a9692a" stroke-width="42"/><path d="{d}" stroke="#ffd995" stroke-width="22" transform="translate(0 -7)"/>'
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" fill="none">{defs(c, c, r, True, 1.2)}'
            '<radialGradient id="tile" cx=".5" cy=".45" r=".75"><stop offset="0" stop-color="#2c3a70"/><stop offset="1" stop-color="#0b1020"/></radialGradient>'
            '<rect width="1024" height="1024" rx="224" fill="url(#tile)"/><rect x="26" y="26" width="972" height="972" rx="200" stroke="#c79a5b" stroke-width="20"/>'
            f'<g stroke-linecap="round">{band(part(False))}</g>{star_svg(c, c, r, main, "", True, 1.3)}<g stroke-linecap="round">{band(part(True))}</g></svg>')


def film(out):
    """The same logo in layers, for the opening film: the tram rides in and the star wakes."""
    out.mkdir(parents=True, exist_ok=True)
    _, cx = letters("ВАСТРО", "cyrillic", 190)
    track = rail(cx, BASE - 352, 190)
    for name, lit in (("lit", True), ("dark", False)):
        (out / f"{name}.svg").write_text(logo("ВАСТРО", "cyrillic", lit, tram=False))
    (out / "tram.svg").write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-260 -240 940 340" fill="none">{defs(0, 0, R, True)}{tram_svg(True)}</svg>')
    (out / "track.json").write_text(json.dumps({"width": round(cx + R * 1.72, 1), "height": H, "car": CAR, "stop": int(len(track) * 0.205), "star": [cx, BASE - 352, R],
                                                "track": [[round(float(x), 1), round(float(y), 1)] for x, y in track[:, :2]]}))


def main():
    if "--film" in sys.argv:
        return film(ROOT / "scripts/film/art")
    ui, app = ROOT / "public/ui", ROOT / "src/app"
    ui.mkdir(parents=True, exist_ok=True)
    for name, text, subset in (("logo", "ВАСТРО", "cyrillic"), ("logo-latin", "VASTRO", "latin")):
        (ui / f"{name}.svg").write_text(logo(text, subset, True))
        (ui / f"{name}-dark.svg").write_text(logo(text, subset, False))
        (ui / f"{name}-plain.svg").write_text(plain(text, subset))
    (app / "icon.svg").write_text(icon())


if __name__ == "__main__":
    main()
