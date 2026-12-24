import json, numpy as np, math
from PIL import Image, ImageDraw
from scipy import ndimage as nd
D = json.load(open('draw.json'))
S = 4.0; X0, Y0 = 70.0, 5.0; W, H = int(230 * S), int(195 * S)
cols = {}
for d in D:
    if d['fill'] and len(d['pts']) >= 3:
        cols.setdefault(tuple(d['fill']), []).append(d['pts'])
def mrect(ys, xs):
    pts = np.c_[xs, ys].astype(float) / S + [X0, Y0]
    best = None
    for a in np.radians(np.arange(0, 90, 0.5)):
        c, s = math.cos(a), math.sin(a)
        u = pts @ [c, s]; v = pts @ [-s, c]
        A = (u.ptp() if hasattr(u,'ptp') else np.ptp(u)) * np.ptp(v)
        if best is None or A < best[0]:
            uc, vc = (u.max() + u.min()) / 2, (v.max() + v.min()) / 2
            best = (A, a, uc * c - vc * s, uc * s + vc * c, np.ptp(u) + 1 / S, np.ptp(v) + 1 / S)
    return best
res = []
for col, polys in cols.items():
    im = Image.new('L', (W, H), 0); g = ImageDraw.Draw(im)
    for pts in polys:
        g.polygon([((x - X0) * S, (y - Y0) * S) for x, y in pts], fill=255)
    m = np.asarray(im) > 0
    m = nd.binary_closing(m, iterations=2)
    lab, n = nd.label(m)
    for i in range(1, n + 1):
        ys, xs = np.nonzero(lab == i)
        area = len(xs) / S / S
        if area < 4: continue
        A, a, cx, cy, L1, L2 = mrect(ys, xs)
        res.append(dict(fill=col, area=round(area, 1), cx=round(cx, 2), cy=round(cy, 2), ang=round(math.degrees(a), 1), a=round(L1, 2), b=round(L2, 2), fillratio=round(area / (L1 * L2), 2)))
for r in sorted(res, key=lambda r: (r['fill'], r['cy'])): print(r)
json.dump(res, open('comps.json', 'w'))
