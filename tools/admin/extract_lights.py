"""Light fittings, fans and switch boards of the admin building from the electrical sheets KWSP2-AWTR-AB-AE-01/03/05
(PDF p235 ground, p238 first, p241 second floor). The plan is registered on the outline of the walls (grey), 1:60.
   python3 extract_lights.py <drawings.pdf>  -> prints JSON for make_admin.py"""
import json, re, sys
import pymupdf

PDF = sys.argv[1]
d = pymupdf.open(PDF)
# admin outline in plan metres (admin.json walls bbox)
BX0, BY0, BX1, BY1 = -0.225, -0.225, 17.55, 11.35
GREY = (0.86, 0.86, 0.86)


def col(dr):
    return tuple(round(x, 2) for x in dr['color']) if dr.get('color') else None


def groups(rects, gap=2.0):
    """Union of overlapping (grown by `gap` pt) rectangles."""
    out = []
    for r in rects:
        r = list(r)
        merged = True
        while merged:
            merged = False
            for g in out:
                if r[0] - gap <= g[2] and r[2] + gap >= g[0] and r[1] - gap <= g[3] and r[3] + gap >= g[1]:
                    out.remove(g)
                    r = [min(r[0], g[0]), min(r[1], g[1]), max(r[2], g[2]), max(r[3], g[3])]
                    merged = True
                    break
        out.append(r)
    return out


res = {}
for name, page in (('ground', 235), ('first', 238), ('second', 241)):
    pg = d[page - 1]
    drs = pg.get_drawings()
    xs, ys = [], []
    for dr in drs:
        if col(dr) != GREY:
            continue
        for it in dr['items']:
            if it[0] == 'l' and abs(it[1].x - it[2].x) + abs(it[1].y - it[2].y) > 60:
                xs += [it[1].x, it[2].x]
                ys += [it[1].y, it[2].y]
    X0, X1, Y0, Y1 = min(xs), max(xs), min(ys), max(ys)
    k = (BX1 - BX0) / (X1 - X0)
    P = lambda x, y: (round(BX0 + (x - X0) * k, 2), round(BY0 + (Y1 - y) * k, 2))
    by = {}
    for dr in drs:
        c = col(dr)
        if c in ((1.0, 0.0, 0.0), (1.0, 0.0, 1.0), (0.0, 1.0, 0.0), (1.0, 1.0, 0.0)):
            r = dr['rect']
            # wall lights are circles with a cross (curves); the green wiring is plain dashes
            if c == (0.0, 1.0, 0.0) and sum(1 for it in dr['items'] if it[0] == 'c') < 2:
                continue
            by.setdefault(c, []).append((r.x0, r.y0, r.x1, r.y1))
    tubes, fans, sbs, bulbs, exh = [], [], [], [], []
    # tube fittings: the red boxes 1.2 x 0.2 m, one by one (a group would join them to the red wiring arcs)
    for g in by.get((1.0, 0.0, 0.0), []):
        w, h = (g[2] - g[0]) * k, (g[3] - g[1]) * k
        if 0.9 < max(w, h) < 1.6 and 0.08 < min(w, h) < 0.35:
            cx, cy = P((g[0] + g[2]) / 2, (g[1] + g[3]) / 2)
            if all(abs(t[0] - cx) + abs(t[1] - cy) > 0.3 for t in tubes):
                tubes.append([cx, cy, 'x' if w > h else 'y'])
    for g in groups(by.get((1.0, 0.0, 1.0), []), 1.0):
        w, h = (g[2] - g[0]) * k, (g[3] - g[1]) * k
        cx, cy = P((g[0] + g[2]) / 2, (g[1] + g[3]) / 2)
        if 0.9 < w < 2.0 and 0.9 < h < 2.0:
            fans.append([cx, cy])
        elif 0.1 < max(w, h) < 0.9:
            sbs.append([cx, cy, (g[0] + g[2]) / 2, (g[1] + g[3]) / 2])
    # switch boards: the small magenta boxes next to an SB / DB label (the rest are cable ends)
    labels = [w for w in pg.get_text('words') if re.match(r'^(SB\d+|DB-\w+)$', w[4])]
    named = []
    for w in labels:
        lx, ly = (w[0] + w[2]) / 2, (w[1] + w[3]) / 2
        best = min(sbs, key=lambda b: (b[2] - lx) ** 2 + (b[3] - ly) ** 2, default=None)
        if best and ((best[2] - lx) ** 2 + (best[3] - ly) ** 2) ** 0.5 < 30:
            named.append([best[0], best[1], w[4]])
        else:  # (the DB boards are blue, some SB boxes are cut by the cables): the label position
            named.append([*P(lx, ly), w[4]])
    sbs = named
    for g in groups(by.get((0.0, 1.0, 0.0), []), 0.5):
        w, h = (g[2] - g[0]) * k, (g[3] - g[1]) * k
        if 0.15 < max(w, h) < 0.7:
            bulbs.append(list(P((g[0] + g[2]) / 2, (g[1] + g[3]) / 2)))
    for g in groups(by.get((1.0, 1.0, 0.0), []), 0.5):
        w, h = (g[2] - g[0]) * k, (g[3] - g[1]) * k
        if 0.2 < max(w, h) < 0.8:
            exh.append(list(P((g[0] + g[2]) / 2, (g[1] + g[3]) / 2)))
    res[name] = dict(tubes=tubes, fans=fans, switches=sbs, lights=bulbs, exhaust=exh)
    print(name, 'scale', round(1 / k, 2), 'pt/m', len(tubes), 'tubes', len(fans), 'fans', len(sbs), 'SB', len(bulbs), 'lights', len(exh), 'exh', file=sys.stderr)
print(json.dumps(res))
