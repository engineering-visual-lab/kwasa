"""WTP details on the SketchUp treatment block (secret/site/wtp_model.glb, model coordinates, y = 0 at RL +6.80):
handrail lines (KWSP2-AWTP-C-05 typical hand rail, KWSP2-AWTP-C-02 top plan), the filter bays (KWSP2-AWTP-FIL-C-02/03)
and the open basins with their water levels. Run after make_wtp.py:  python3 make_wtp_detail.py ../../secret/site"""
import json, struct, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

OUT = sys.argv[1]
plan = json.load(open(OUT + '/wtp.json'))
f = open(OUT + '/' + plan['model']['file'], 'rb').read()
L = struct.unpack('<I', f[12:16])[0]
J = json.loads(f[20:20 + L])
B = f[20 + L + 8:]


def acc(i):
    a = J['accessors'][i]
    bv = J['bufferViews'][a['bufferView']]
    n = {'SCALAR': 1, 'VEC3': 3}[a['type']]
    dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}[a['componentType']]
    o = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    v = np.frombuffer(B, dt, a['count'] * n, o)
    return v.reshape(-1, n) if n > 1 else v


tris = {}
for n in J['nodes']:
    if 'mesh' not in n:
        continue
    assert 'matrix' not in n and 'rotation' not in n
    for p in J['meshes'][n['mesh']]['primitives']:
        v = acc(p['attributes']['POSITION']) + np.array(n.get('translation', [0, 0, 0]))
        t = v[acc(p['indices']).reshape(-1, 3)]
        tris.setdefault(J['materials'][p['material']]['name'], []).append(t)
tris = {k: np.concatenate(v) for k, v in tris.items()}

TOP = 7.12            # wall tops / walkway, RL +13.92 (drawing +13.91)
S = 20                # raster cells per metre
X0, Z0 = -3.0, -33.0
W, H = int(58 * S), int(34 * S)


def raster(y0, y1):
    im = Image.new('L', (W, H), 0)
    g = ImageDraw.Draw(im)
    t = tris['cc_color']
    n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    up = np.abs(n[:, 1]) > 0.9 * np.linalg.norm(n, axis=1)
    for tt, u in zip(t, up):
        y = tt[:, 1].mean()
        if u and y0 <= y <= y1:
            g.polygon([((q[0] - X0) * S, (q[2] - Z0) * S) for q in tt], fill=255)
    return np.asarray(im) > 0


def rect_mask(x0, z0, x1, z1):
    m = np.zeros((H, W), bool)
    m[int(round((z0 - Z0) * S)):int(round((z1 - Z0) * S)), int(round((x0 - X0) * S)):int(round((x1 - X0) * S))] = True
    return m


top = raster(TOP - 0.1, TOP + 0.1)
for c in plan['model'].get('cut', []):   # the deck clipped away in the game (SiteWtp.placeModel)
    top &= ~rect_mask(c['min'][0], c['min'][2], c['max'][0], c['max'][2])
high = raster(TOP + 0.1, 30)              # the overhead tank, stair room: no edge to fall from
# the slots (about 1 m, where the wash-water troughs meet the inlet channel wall): the rail runs straight past them
top = nd.binary_closing(np.pad(top, 20), np.ones((int(1.2 * S), int(1.2 * S))))[20:-20, 20:-20]
walk = nd.binary_opening(top, np.ones((5, 5)))
wide = nd.binary_opening(top, np.ones((int(0.9 * S), int(0.9 * S))))   # walkways (not the 300 wall tops)
drop = ~(top | high)
lab, nlab = nd.label(drop)
ext = set(np.unique(np.r_[lab[0], lab[-1], lab[:, 0], lab[:, -1]])) - {0}
# small slots in the walkway (the V-notch openings of the filter inlet channel, pipe holes): the rail runs straight past them
for i, n in enumerate(np.bincount(lab.ravel())):
    if i and i not in ext and n < 2.0 * S * S:
        drop[lab == i] = False
exterior = np.isin(lab, list(ext))

# a railing along every edge of a walkway where it drops into a basin, and along the outside of the block
rails = []
for axis in (0, 1):
    for sgn in (1, -1):
        e = walk & np.roll(drop, -sgn, axis=axis)
        ok = (e & np.roll(exterior, -sgn, axis=axis)) | (e & wide)
        lines = ok if axis == 0 else ok.T
        for r in range(lines.shape[0]):
            idx = np.nonzero(lines[r])[0]
            if not len(idx):
                continue
            for b in np.split(idx, np.nonzero(np.diff(idx) > 1)[0] + 1):
                if len(b) < 0.6 * S:
                    continue
                edge = (r + 0.5 + sgn * 0.5) / S - sgn * 0.08   # 80 mm in from the edge (post centre)
                a0, a1 = b[0] / S, (b[-1] + 1) / S
                if axis == 0:
                    rails.append([round(X0 + a0, 2), round(Z0 + edge, 2), round(X0 + a1, 2), round(Z0 + edge, 2)])
                else:
                    rails.append([round(X0 + edge, 2), round(Z0 + a0, 2), round(X0 + edge, 2), round(Z0 + a1, 2)])

# filter bays: the sand surfaces of the model (8 x 4.50 x 5.50 m), gallery side towards the middle
t = tris['SAND']
filters = []
up = t[np.all(np.abs(t[:, :, 1] - t[:, :, 1].max()) < 0.01, axis=1)]
for tt in up:
    bb = [tt[:, 0].min(), tt[:, 2].min(), tt[:, 0].max(), tt[:, 2].max()]
    for fb in filters:
        if bb[0] <= fb[2] + 0.01 and bb[2] >= fb[0] - 0.01 and bb[1] <= fb[3] + 0.01 and bb[3] >= fb[1] - 0.01:
            fb[:] = [min(fb[0], bb[0]), min(fb[1], bb[1]), max(fb[2], bb[2]), max(fb[3], bb[3])]
            break
    else:
        filters.append(list(bb))
filters.sort(key=lambda b: (b[1] > -16, -b[0] if b[1] < -16 else b[0]))
names = ['Filter-1', 'Filter-2', 'Filter-3', 'Filter-4', 'Filter-8', 'Filter-7', 'Filter-6', 'Filter-5']
filters = [dict(name=nm, x0=round(float(b[0]), 2), z0=round(float(b[1]), 2), x1=round(float(b[2]), 2), z1=round(float(b[3]), 2),
                gallery=1 if b[1] < -16 else -1) for nm, b in zip(names, filters)]

# ---------------------------------------------------------------- flocculation baffle walls, walkways (user, KWSP2-AWTP-WTP-S-40/41)
# The deck clip over the floc units also took the 7.12 tops off the 125 mm baffle walls (they looked hollow / cut from above):
# a cap for every wall, found as two parallel faces of cc_color 100..160 mm apart that both reach the top.
def wall_caps(r):
    t = tris['cc_color']
    c = t.mean(1)
    m = (c[:, 0] > r[0]) & (c[:, 0] < r[2]) & (c[:, 2] > r[1]) & (c[:, 2] < r[3])
    t = t[m]
    n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    n /= np.linalg.norm(n, axis=1)[:, None] + 1e-12
    vert = (np.abs(n[:, 1]) < 0.1) & (t[:, :, 1].max(1) > TOP - 0.05)
    caps = []
    for ax, ot in ((0, 2), (2, 0)):
        sel = vert & (np.abs(n[:, ax]) > 0.9)
        planes = {}
        for tt in t[sel]:
            k = round(float(tt[:, ax].mean()), 3)
            q = planes.setdefault(k, [1e9, -1e9])
            q[0] = min(q[0], float(tt[:, ot].min()))
            q[1] = max(q[1], float(tt[:, ot].max()))
        ks = sorted(planes)
        used = set()
        for i, a in enumerate(ks):
            if a in used:
                continue
            for b in ks[i + 1:]:
                if b - a > 0.165:
                    break
                if b - a < 0.09 or b in used:
                    continue
                lo = max(planes[a][0], planes[b][0])
                hi = min(planes[a][1], planes[b][1])
                if hi - lo > 0.3:
                    used.update((a, b))
                    caps.append([a, lo, b, hi] if ax == 0 else [lo, a, hi, b])
                    break
    return [[round(v, 3) for v in cp] for cp in caps]

FLOC = [[33.80, -29.21, 46.85, -16.55], [33.80, -16.25, 46.85, -3.58]]
caps = [cp for r in FLOC for cp in wall_caps(r)]
# 700 walkway between the two floc units (S-40 / S-41), on the 300 common wall, from the sed / floc walkway to the Parshall box;
# 1200 walkways each side of the Parshall flume box on the chemical / chlorine building (its wall top +14.14 = model 7.34)
PW = 7.34
slabs = [[33.80, -16.75, 47.20, -16.05, TOP, 0.15],
         [47.20, -19.55, 52.00, -18.35, PW, 0.15], [47.20, -14.45, 52.00, -13.25, PW, 0.15]]
posts = [[51.75, -19.30, PW - 0.15], [51.75, -13.50, PW - 0.15], [47.45, -19.30, PW - 0.15], [47.45, -13.50, PW - 0.15]]
# rails: the walkway edges; the outer block rail at x 47.12 now opens onto the Parshall walkways; the rail along the floc edge
# at x 33.72 opens for the 700 walkway
def split(rr, keep):
    out = []
    for r in rr:
        if r[0] == r[2] and abs(r[0] - keep[0]) < 0.05:
            a, b = sorted((r[1], r[3]))
            g0, g1 = keep[1], keep[2]
            if b > g0 and a < g1:
                if a < g0:
                    out.append([r[0], a, r[0], g0])
                if b > g1:
                    out.append([r[0], g1, r[0], b])
                continue
        out.append(r)
    return out
rails = split(rails, (33.72, -16.75, -16.05))
rails = split(rails, (47.12, -19.55, -13.25))
rails += [[33.80, -16.67, 47.20, -16.67], [33.80, -16.13, 47.20, -16.13],
          [47.12, -19.47, 51.92, -19.47, PW], [47.12, -13.33, 51.92, -13.33, PW],          # outer edges
          [47.30, -18.43, 51.92, -18.43, PW], [47.30, -14.37, 51.92, -14.37, PW],          # along the flume box
          [51.92, -19.47, 51.92, -18.43, PW], [51.92, -14.37, 51.92, -13.33, PW]]         # ends

out = dict(
    source='KWSP2-AWTP-C-02/05/06, KWSP2-AWTP-FLO-C-02, KWSP2-AWTP-FIL-C-02/03',
    top=TOP, rails=rails, filters=filters, caps=caps, slabs=slabs, posts=posts,
    # open water (model x0, z0, x1, z1, level): floc +13.80, sedimentation +13.78, launders / common channel +13.76
    basins=[dict(name='Flocculation unit-1', kind='floc', r=[33.80, -29.21, 46.85, -16.55], y=7.00),
            dict(name='Flocculation unit-2', kind='floc', r=[33.80, -16.25, 46.85, -3.58], y=7.00),
            dict(name='Sedimentation basin-1', kind='sed', r=[20.47, -29.55, 32.07, -19.20], y=6.98),
            dict(name='Sedimentation basin-2', kind='sed', r=[20.47, -13.60, 32.07, -3.25], y=6.98),
            dict(name='Launder', kind='clear', r=[20.47, -18.90, 32.07, -17.70], y=6.96),
            dict(name='Launder', kind='clear', r=[20.47, -15.10, 32.07, -13.90], y=6.96)],
)
json.dump(out, open(OUT + '/wtp_detail.json', 'w'), indent=1)
print(len(rails), 'rail lines,', len(filters), 'filters')
for fb in filters:
    print(fb)
a = np.zeros((H, W, 3), np.uint8) + 255
a[top] = (190, 190, 190); a[wide] = (150, 150, 220); a[high] = (220, 180, 180)
im = Image.fromarray(a); g = ImageDraw.Draw(im)
for r in rails:
    g.line([((r[0] - X0) * S, (r[1] - Z0) * S), ((r[2] - X0) * S, (r[3] - Z0) * S)], fill=(255, 0, 0), width=2)
im.save('/tmp/wtp_rails.png')
