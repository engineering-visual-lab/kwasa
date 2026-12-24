"""Roadside of the three marked roads: shops / houses, trees, electric poles, banners, speed breakers. Rewrites site.json roads,
drops the old traced roads' roadside trees and houses that now stand on a road / roadside strip, and adds the new things.
Usage: place_roadside.py secret/site  (reads /tmp/rv/roads.json from map_roads.py and /tmp/rv/site_old.json)"""
import json, math, random, sys
import numpy as np
OUT = sys.argv[1]
random.seed(42)
roads = json.load(open('/tmp/rv/roads.json'))
site = json.load(open('/tmp/rv/site_old.json'))
wtp = json.load(open(OUT + '/wtp.json')); intake = json.load(open(OUT + '/intake.json'))
meta = json.load(open(OUT + '/terrain.json'))
river = np.fromfile(OUT + '/river.bin', np.uint8).reshape(meta['nz'], meta['nx'])

def seg_dist(px, pz, pts):
    best = 1e9; bs = 0; acc = 0
    for (ax, az), (bx, bz) in zip(pts, pts[1:]):
        dx, dz = bx - ax, bz - az; L2 = dx * dx + dz * dz; L = math.sqrt(L2)
        t = max(0, min(1, ((px - ax) * dx + (pz - az) * dz) / L2)) if L2 else 0
        d = math.hypot(px - ax - t * dx, pz - az - t * dz)
        if d < best: best = d; bs = acc + t * L
        acc += L
    return best, bs
def poly_in(poly, x, z):
    c = False
    for i in range(len(poly)):
        ax, az = poly[i - 1]; bx, bz = poly[i]
        if (bz > z) != (az > z) and x < (ax - bx) * (z - bz) / (az - bz) + bx: c = not c
    return c
def poly_dist(poly, x, z):
    d = min(seg_dist(x, z, [poly[i - 1], poly[i]])[0] for i in range(len(poly)))
    return -d if poly_in(poly, x, z) else d
def wet(x, z, m=6):
    i = int(round((z - meta['z0']) / meta['step'])); j = int(round((x - meta['x0']) / meta['step'])); r = int(m / meta['step'])
    if not (0 <= i < meta['nz'] and 0 <= j < meta['nx']): return True
    return river[max(0, i - r):i + r + 1, max(0, j - r):j + r + 1].any()

class Line:
    def __init__(s, pts):
        s.pts = pts; s.cum = [0]
        for a, b in zip(pts, pts[1:]): s.cum.append(s.cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
        s.len = s.cum[-1]
    def at(s, d):
        d = max(0, min(s.len, d)); i = 1
        while i < len(s.pts) - 1 and s.cum[i] < d: i += 1
        (ax, az), (bx, bz) = s.pts[i - 1], s.pts[i]; L = s.cum[i] - s.cum[i - 1] or 1; t = (d - s.cum[i - 1]) / L
        tx, tz = (bx - ax) / L, (bz - az) / L
        return ax + (bx - ax) * t, az + (bz - az) * t, tx, tz
# --- joints: the side roads start ON the N7 centre line; the WTP gate and the intake gate get a link road to the nearest road
def nearest_on(pts, px, pz):
    best = (1e9, None)
    for (ax, az), (bx, bz) in zip(pts, pts[1:]):
        dx, dz = bx - ax, bz - az; L2 = dx * dx + dz * dz
        t = max(0, min(1, ((px - ax) * dx + (pz - az) * dz) / L2)) if L2 else 0
        q = (ax + t * dx, az + t * dz); d = math.hypot(px - q[0], pz - q[1])
        if d < best[0]: best = (d, q)
    return best[1]
_R = {r['name']: r for r in roads}
for name in ('N709', 'jutemill'):
    p0 = _R[name]['pts'][0]
    q = nearest_on(_R['N7']['pts'], *p0)
    _R[name]['pts'].insert(0, [round(q[0], 2), round(q[1], 2)])
def gate_link(name, gate, target, width):
    gx, gz = gate['x']
    q = nearest_on(_R[target]['pts'], gx, gz)
    # start a little inside the gate so the link meets the plant's own road
    ax, az = gate['a']; bx, bz = gate['b']; L = math.hypot(bx - ax, bz - az) or 1
    nx, nz = -(bz - az) / L, (bx - ax) / L
    if (q[0] - gx) * nx + (q[1] - gz) * nz < 0: nx, nz = -nx, -nz
    roads.append(dict(name=name, kind='link', width=width, pts=[[round(gx - nx * 2, 2), round(gz - nz * 2, 2)], [round(q[0], 2), round(q[1], 2)]]))
gate_link('wtp-link', wtp['gate'], 'N709', 7.3)
gate_link('intake-link', intake['gate'], 'jutemill', 4.0)
R = {r['name']: r for r in roads}
L = {r['name']: Line(r['pts']) for r in roads}
MAIN = [r for r in roads if r['kind'] != 'link']
# junctions on N7 (where N709 and the mill road start)
jx, jz = R['N709']['pts'][1]; J709 = seg_dist(jx, jz, R['N7']['pts'])[1]
mx, mz = R['jutemill']['pts'][1]; JMILL = seg_dist(mx, mz, R['N7']['pts'])[1]
JS = [(jx, jz), (mx, mz)]
print('N7 junctions at s =', round(J709), round(JMILL), 'N7 length', round(L['N7'].len))

# building types: frontage along the road, depth, the model's front is +Z
TYPES = {'tinshop': (4.6, 6.4), 'tinrow': (12.2, 6.8), 'shoprow': (25.6, 11.4), 'brick2': (12.9, 15.9), 'brick3': (12.9, 15.9), 'tin': (9.0, 8.0)}
def zone(name, s):
    """what stands along this stretch: (shop mix or None, setback from the road edge)"""
    if name == 'jutemill':
        return ([('tinrow', 4), ('tinshop', 4), ('brick2', 1.5), ('brick3', 1), ('shoprow', 0.6)], 1.2) if s > 18 else (None, 0)
    if name == 'N7':
        if min(abs(s - J709), abs(s - JMILL)) < 300: return ([('tinrow', 4), ('tinshop', 2), ('shoprow', 1.6), ('brick2', 1.5), ('brick3', 1.2)], 3.0)
        return ([('tin', 1), ('tinshop', 1), ('brick2', 0.5)], 4.0) if random.random() < 0.3 else (None, 0)
    if name not in ('N7', 'N709', 'jutemill'):
        return (None, 0)
    if name == 'N709':
        return ([('tinshop', 2), ('tinrow', 1)], 3.0) if s < 140 else (None, 0)
def choose(mix):
    tot = sum(w for _, w in mix); r = random.random() * tot
    for t, w in mix:
        r -= w
        if r <= 0: return t
    return mix[-1][0]

houses, trees, flats = [], [], []
def clear_of_roads(x, z, own, margin):
    for r in roads:
        d = seg_dist(x, z, r['pts'])[0]
        if d < r['width'] / 2 + (margin if r['name'] != own else 0.5): return False
    return True
def site_ok(x, z, m):
    return poly_dist(wtp['boundary'], x, z) > m and poly_dist(intake['boundary'], x, z) > m and not wet(x, z, m)
for r in MAIN:
    name, w, line = r['name'], r['width'], L[r['name']]
    for side in (1, -1):        # +1 = left of the point order
        s = 6.0
        while s < line.len - 6:
            mix, setback = zone(name, s)
            if not mix: s += 10; continue
            t = choose(mix); fw, dp = TYPES[t]
            sc = s + fw / 2
            x, z, tx, tz = line.at(sc)
            nx, nz = tz * side, -tx * side          # left of travel (x east, z south) for side = +1
            off = w / 2 + setback + dp / 2
            bx, bz = x + nx * off, z + nz * off
            corners = [(bx + tx * u * fw / 2 + nx * v * dp / 2, bz + tz * u * fw / 2 + nz * v * dp / 2) for u in (-1, 1) for v in (-1, 1)]
            near_j = min(math.hypot(bx - a, bz - b) for a, b in JS) < 28
            if (not near_j and all(clear_of_roads(cx, cz, name, 2) for cx, cz in corners) and all(site_ok(cx, cz, 4) for cx, cz in corners)
                    and all(math.hypot(bx - h['x'], bz - h['z']) > (fw + h['fw']) / 2 + 0.3 or abs((bx - h['x']) * tx + (bz - h['z']) * tz) > (fw + h['fw']) / 2 for h in houses if h.get('road') == name and h.get('side') == side)):
                yaw = math.atan2(-nx, -nz)     # model +Z (the shop front) faces the road
                houses.append(dict(x=round(bx, 2), z=round(bz, 2), yaw=round(yaw, 3), v=t, seed=random.randint(0, 999), fw=fw, road=name, side=side))
                flats.append(dict(road=name, s0=round(s, 1), s1=round(s + fw, 1), half=round(w / 2 + setback + dp + 1.5, 1)))
            s += fw + random.uniform(0.4, 2.5 if name == 'jutemill' else 6)
# trees, poles
poles = []
def line_items(name, every, off, jitter=0, cond=lambda s: True):
    out = []; line = L[name]; s = every / 2
    while s < line.len:
        if cond(s):
            x, z, tx, tz = line.at(s); out.append((s, x + tz * off, z - tx * off, tx, tz))
        s += every + random.uniform(-jitter, jitter)
    return out
def free(x, z, own, m=1.2):
    if not clear_of_roads(x, z, own, m) or not site_ok(x, z, 3): return False
    for h in houses:
        fw, dp = TYPES[h['v']]
        dx, dz = x - h['x'], z - h['z']; c, s_ = math.cos(h['yaw']), math.sin(h['yaw'])
        u = dx * c - dz * s_; v = dx * s_ + dz * c
        if abs(u) < fw / 2 + 1 and abs(v) < dp / 2 + 1: return False
    return True
KIND = {'N709': [0, 3, 8, 16, 15, 0, 8], 'N7': [8, 0, 3, 8, 15], 'jutemill': [11, 11, 11, 0]}
for r in MAIN:
    name, w = r['name'], r['width']
    for side in (1, -1):
        dist = {'N709': 16, 'N7': 22, 'jutemill': 26}[name]
        off = {'N709': w / 2 + 4.5, 'N7': w / 2 + 5.5, 'jutemill': w / 2 + 1.2 + 8.5}[name] * side
        for s, x, z, tx, tz in line_items(name, dist, off, jitter=dist * 0.35):
            if not free(x, z, name): continue
            k = random.choice(KIND[name])
            sc = random.uniform(0.75, 1.05) if k in (11, 15, 16) else random.uniform(0.55, 0.85)
            trees.append(dict(x=round(x, 2), z=round(z, 2), k=k, s=round(sc, 2), r=round(random.uniform(0, 6.283), 2)))
    # electric poles (11 kV / LT concrete poles): N709 one side, N7 both sides, mill road one side
    for side in ({'N709': [-1], 'N7': [1, -1], 'jutemill': [1]}[name]):
        off = (w / 2 + {'N709': 2.4, 'N7': 2.0, 'jutemill': 0.7}[name]) * side
        run = []
        for s, x, z, tx, tz in line_items(name, {'N709': 40, 'N7': 38, 'jutemill': 30}[name], off):
            if not site_ok(x, z, 2) or not clear_of_roads(x, z, name, 0.8):
                if len(run) > 1: poles.append(run)
                run = []; continue
            run.append([round(x, 2), round(z, 2)])
        if len(run) > 1: poles.append(run)
# banners by the bus stand (N7), speed breakers either side of it
signs, bumps = [], []
for k, ds in enumerate([-70, -35, 45, 90]):
    s = (J709 + JMILL) / 2 + ds; side = 1 if k % 2 else -1
    x, z, tx, tz = L['N7'].at(s); o = (R['N7']['width'] / 2 + 1.4) * side
    sx, sz = x + tz * o, z - tx * o
    if free(sx, sz, 'N7', 0.8): signs.append(dict(x=round(sx, 2), z=round(sz, 2), yaw=round(math.atan2(-tz * side, tx * side), 3), seed=k))
for ds in (-60, 70):
    x, z, tx, tz = L['N7'].at((J709 + JMILL) / 2 + ds); bumps.append(dict(x=round(x, 2), z=round(z, 2), yaw=round(math.atan2(tx, tz), 3), w=R['N7']['width']))

# the old traced roads' roadside trees and the houses that now stand on a road or its roadside go
old_roads = list(site['roads'].values())
def corridor(x, z, extra):
    for r in roads:
        d, s = seg_dist(x, z, r['pts'])
        mix, setback = zone(r['name'], s)
        half = r['width'] / 2 + (setback + 17 if mix else 4) + extra
        if d < half: return True
    return False
random.seed(7)
oh = [h for h in site['houses'] if not corridor(h['x'], h['z'], 2)]
ot = [t for t in site['trees'] if not corridor(t['x'], t['z'], 0) and min(seg_dist(t['x'], t['z'], p)[0] for p in old_roads) > 12]
print('old houses', len(site['houses']), '->', len(oh), 'old trees', len(site['trees']), '->', len(ot))
for h in houses:
    for k in ('fw', 'road', 'side'): h.pop(k)
site['houses'] = oh + houses
site['trees'] = ot + trees
site['roads'] = {r['name']: r['pts'] for r in roads}
site['roadWidths'] = {r['name']: r['width'] for r in roads}
site['roadKinds'] = {r['name']: r['kind'] for r in roads}
# where the roadside stands at the road level too (shops): [road, s0, s1, half width]
site['roadFlats'] = [[f['road'], f['s0'], f['s1'], f['half']] for f in flats]
site['poles'] = poles
site['signs'] = signs
site['bumps'] = bumps
json.dump(site, open(OUT + '/site.json', 'w'))
print('shops/houses', len(houses), 'trees', len(trees), 'pole runs', len(poles), sum(len(p) for p in poles), 'signs', len(signs))
