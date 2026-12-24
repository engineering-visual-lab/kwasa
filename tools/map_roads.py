"""Centre lines of the three roads the user marked on the Google map (N709, N7, Afil Jute Mill road) -> local metres."""
import numpy as np, json, sys
sys.path.insert(0, '/home/user/tools')
from mapgeo import m2local
beige = np.load('/tmp/rv/beige.npy'); grey = np.load('/tmp/rv/grey.npy')
def follow(mask, guess, step=12, win=14):
    out = []
    (x0, y0), (x1, y1) = guess[0], guess[-1]
    pts = np.array(guess, float)
    seg = np.cumsum(np.r_[0, np.hypot(*np.diff(pts, axis=0).T)])
    for s in np.arange(0, seg[-1] + 0.1, step):
        i = min(len(pts) - 2, np.searchsorted(seg, s, side='right') - 1)
        t = (s - seg[i]) / (seg[i + 1] - seg[i]); gx, gy = pts[i] + (pts[i + 1] - pts[i]) * t
        ys, xs = np.nonzero(mask[int(gy) - win:int(gy) + win + 1, int(gx) - win:int(gx) + win + 1])
        if len(xs) > 5: out.append((gx - win + xs.mean(), gy - win + ys.mean()))
        else: out.append((gx, gy))
    return out
def smooth(p, k=2):
    p = np.array(p); q = p.copy()
    for i in range(1, len(p) - 1):
        a, b = max(0, i - k), min(len(p), i + k + 1); q[i] = p[a:b].mean(0)
    return q
roads = {
  'N7': (beige, [(648, 0), (930, 470), (990, 600), (1215, 845)], 10.0, 'n7'),
  'N709': (beige, [(932, 562), (905, 640), (858, 838)], 10.0, 'n709'),
  'jutemill': (grey, [(1000, 612), (1130, 480), (1265, 335), (1395, 180), (1450, 112)], 5.0, 'bazar'),
}
out = []
for name, (mask, guess, w, kind) in roads.items():
    p = smooth(follow(mask, guess))
    loc = [[round(v, 2) for v in m2local(x, y)] for x, y in p[::2]] + ([[round(v, 2) for v in m2local(*p[-1])]] if (len(p) - 1) % 2 else [])
    out.append(dict(name=name, kind=kind, width=w, pts=loc))
    print(name, len(loc), loc[0], loc[-1])
json.dump(out, open(sys.argv[1], 'w'))
