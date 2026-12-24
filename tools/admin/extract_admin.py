"""Admin building, Afil Gate WTP (KWSP2-AFIL-ADM-A-01..03, PDF pages 179..181, 1:75): walls, columns and windows of each
floor from the vector drawing. Plan metres: x east from grid F, y north from grid 1. Writes admin_raw.json for make_admin.py.
   python3 extract_admin.py <drawings.pdf> <out.json>"""
import json, sys, collections
import numpy as np
import pymupdf
from PIL import Image, ImageDraw
from scipy import ndimage as nd

PDF, OUT = sys.argv[1], sys.argv[2]
K = 26.46e-3          # m per pt at 1:75 (A3 sheet)
S = 0.025             # raster m per px
OX, OY = 1.5, 1.5     # raster origin offset (m)
W, H = int(21 / S), int(14.5 / S)
HATCH, WALL, COLUMN, WINDOW = (0.5, 0.5, 0.5), (0.43, 0.87, 0.0), (1.0, 0.0, 0.0), (0.0, 0.65, 0.87)


def colour(dr):
    return tuple(round(c, 2) for c in dr['color']) if dr.get('color') else None


def rects_of(mask):
    """Axis-aligned rectangles covering a mask (greedy: longest runs first)."""
    m = mask.copy()
    out = []
    while m.any():
        lab, n = nd.label(m)
        sl = nd.find_objects(lab)
        best = None
        for i, s in enumerate(sl):
            sub = lab[s] == i + 1
            # widest full row band / full column band inside the component's bbox
            for axis in (0, 1):
                prof = sub.all(axis=1 - axis) if True else None
            h, w = sub.shape
            # try the bbox itself if full
            if sub.all():
                best = (s[0].start, s[1].start, h, w)
                break
        if best is None:
            # take the largest rectangle by scanning row runs
            best = largest_rect(m)
        r0, c0, h, w = best
        m[r0:r0 + h, c0:c0 + w] = False
        if h * w * S * S >= 0.004:
            out.append((c0 * S - OX, r0 * S - OY, (c0 + w) * S - OX, (r0 + h) * S - OY))
    return out


def largest_rect(m):
    H_, W_ = m.shape
    heights = np.zeros(W_, int)
    best = (0, 0, 0, 0, 0)
    for r in range(H_):
        heights = np.where(m[r], heights + 1, 0)
        stack = []
        for c in range(W_ + 1):
            h = heights[c] if c < W_ else 0
            start = c
            while stack and stack[-1][1] >= h:
                s0, sh = stack.pop()
                a = sh * (c - s0)
                if a > best[0]:
                    best = (a, r - sh + 1, s0, sh, c - s0)
                start = s0
            stack.append((start, h))
    return best[1:]


def floor(page):
    p = pymupdf.open(PDF)[page - 1]
    drs = p.get_drawings()
    cols = [((d['rect'].x0 + d['rect'].x1) / 2, (d['rect'].y0 + d['rect'].y1) / 2) for d in drs if colour(d) == COLUMN and len(d['items']) == 1]
    X0 = min(c[0] for c in cols)
    Y0 = max(c[1] for c in cols)
    P = lambda q: ((q.x - X0) * K, (Y0 - q.y) * K)
    R = lambda q: ((P(q)[0] + OX) / S, (P(q)[1] + OY) / S)
    im = Image.new('L', (W, H), 0)
    g = ImageDraw.Draw(im)
    for d in drs:
        if colour(d) not in (HATCH, WALL):
            continue
        for it in d['items']:
            if it[0] == 'l':
                g.line([R(it[1]), R(it[2])], fill=255, width=1)
            elif it[0] == 'c':
                g.line([R(it[1]), R(it[4])], fill=255, width=1)
    m = np.asarray(im) > 0
    m = nd.binary_opening(nd.binary_closing(m, np.ones((9, 9))), np.ones((4, 4)))
    walls = rects_of(m)
    columns = sorted({(round(P(pymupdf.Point(*c))[0], 3), round(P(pymupdf.Point(*c))[1], 3)) for c in cols})
    # windows: the glass line ('qu') of each window symbol, with the two 25 mm frame ends
    wins = []
    for d in drs:
        if colour(d) != WINDOW or len(d['items']) != 1 or d['items'][0][0] != 'qu':
            continue
        r = d['rect']
        a, b = P(pymupdf.Point(r.x0, r.y1)), P(pymupdf.Point(r.x1, r.y0))
        L = max(b[0] - a[0], b[1] - a[1])
        if L < 0.3:
            continue
        along_x = (b[0] - a[0]) > (b[1] - a[1])
        if along_x:
            wins.append(dict(x0=round(a[0] - 0.025, 3), x1=round(b[0] + 0.025, 3), y=round((a[1] + b[1]) / 2, 3), axis='x'))
        else:
            wins.append(dict(y0=round(a[1] - 0.025, 3), y1=round(b[1] + 0.025, 3), x=round((a[0] + b[0]) / 2, 3), axis='y'))
    return dict(walls=[[round(v, 3) for v in w] for w in walls], columns=columns, windows=wins), m


out = {}
for name, page in (('ground', 179), ('first', 180), ('second', 181)):
    f, m = floor(page)
    out[name] = f
    print(name, len(f['walls']), 'wall rects', len(f['columns']), 'columns', len(f['windows']), 'windows')
    img = Image.new('RGB', (W, H), (255, 255, 255))
    g = ImageDraw.Draw(img)
    T = lambda x, y: ((x + OX) / S, H - (y + OY) / S)
    for x0, y0, x1, y1 in f['walls']:
        g.rectangle([T(x0, y1), T(x1, y0)], fill=(120, 120, 120), outline=(0, 0, 0))
    for x, y in f['columns']:
        g.rectangle([T(x - 0.2, y + 0.2), T(x + 0.2, y - 0.2)], outline=(255, 0, 0))
    for w in f['windows']:
        if w['axis'] == 'x':
            g.line([T(w['x0'], w['y']), T(w['x1'], w['y'])], fill=(0, 120, 255), width=4)
            g.text(T(w['x0'], w['y'] + 0.4), f"{w['x1'] - w['x0']:.3f}", fill=(0, 0, 255))
        else:
            g.line([T(w['x'], w['y0']), T(w['x'], w['y1'])], fill=(0, 120, 255), width=4)
            g.text(T(w['x'] + 0.2, (w['y0'] + w['y1']) / 2), f"{w['y1'] - w['y0']:.3f}", fill=(0, 0, 255))
    img.save(f'/tmp/adm_{name}.png')
json.dump(out, open(OUT, 'w'), indent=1)
