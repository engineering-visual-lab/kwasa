"""Raw water pipes of the Afil Gate scheme -> secret/site/pipes.json (read by src/site/SitePipes.ts).

Step 1  Raw water transmission main (RWTM), OD 630 HDPE PN10 SDR17, about 1.34 km, from the intake pump house to the WTP:
        key map KWSP2-KEY-01 (PDF p10), route map KWSP2-G-01 (p260), plan and long sections KWSP2-RWTM-LP-01..03 (p261..263).
        Route (LP-01..03): along the Afil Gate Kheaghat - Afil Gate bazar road (site.json 'intake-link' + 'jutemill') to the bend at
        Afil Gate bazar (CH 0+880), beside the Jashore - Khulna highway ('N7') to Bypass more (CH 1+000), across the highway and
        the rail line (CH 1+005 .. 1+073, 45 deg bend), along the Khulna City bypass ('N709') to the WTP (CH 1+310), into the compound.
        Cover over the crown 2.5 m (HDD), 0.9 .. 1.2 m at the open-cut ends; AV + BFV-4 near CH 0+950, WO + BFV-3 near CH 1+130.
Step 5  WTP yard piping KWSP2-AWTP-YP-M-01 (p156) / PTY-M-01 (p142), DN600 steel: from the tee inside the gate (BFV-1 to the IPR
        inlet box, BFV-2 to the WTP) along the 7.3 m RCC road to the Parshall flume; the DN600 header of the IPR pumping station
        joins it (IPR-M-01..03).
Points of buried lines are [x, z, cover] (cover = ground to pipe crown, m; the game samples the ground). Lines above ground give
[x, y, z] with y = pipe centre level.
"""
import json, math, sys, os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SITE = json.load(open(os.path.join(ROOT, 'secret/site/site.json')))
WTP = json.load(open(os.path.join(ROOT, 'secret/site/wtp.json')))
INT = json.load(open(os.path.join(ROOT, 'secret/site/intake.json')))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'secret/site')

# the G-01 drawing frame of make_wtp.py (drawing metres -> game local), rebuilt from wtp.json: IPR centre and the plan yaw
_ipr = WTP['ipr']['water']
_Y = WTP['yaw']
def g01(p):
    dx, dy = p[0] - 195.62, p[1] - 107.38
    c, s = math.cos(_Y), math.sin(_Y)
    return [round(_ipr['x'] + dx * c + dy * s, 2), round(_ipr['z'] - dx * s + dy * c, 2)]

def r2(p):
    return [round(p[0], 2), round(p[1], 2)]

def length(pts):
    return sum(math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))

def offset(pts, off):
    """Same as offsetLine() in SiteRoads.ts."""
    out = []
    for i, (x, z) in enumerate(pts):
        ax, az = pts[max(0, i - 1)]
        bx, bz = pts[min(len(pts) - 1, i + 1)]
        L = math.hypot(bx - ax, bz - az) or 1
        tx, tz = (bx - ax) / L, (bz - az) / L
        out.append([x + tz * off, z - tx * off])
    return out

def at_s(pts, s):
    acc = 0.0
    for i in range(len(pts) - 1):
        d = math.dist(pts[i], pts[i + 1])
        if acc + d >= s:
            t = (s - acc) / d
            return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t], i
        acc += d
    return list(pts[-1]), len(pts) - 2

def cut(pts, s0, s1):
    """Part of a polyline between arc lengths s0 < s1."""
    a, i = at_s(pts, s0)
    b, j = at_s(pts, s1)
    return [a] + [list(p) for p in pts[i + 1:j + 1]] + [b]

def project(pts, p):
    """Arc length of the point of the polyline nearest p."""
    best, acc, bs = 1e18, 0.0, 0.0
    for i in range(len(pts) - 1):
        ax, az = pts[i]; bx, bz = pts[i + 1]
        dx, dz = bx - ax, bz - az
        L2 = dx * dx + dz * dz or 1
        t = max(0, min(1, ((p[0] - ax) * dx + (p[1] - az) * dz) / L2))
        q = (ax + dx * t, az + dz * t)
        d = math.dist(q, p)
        if d < best:
            best, bs = d, acc + t * math.sqrt(L2)
        acc += math.sqrt(L2)
    return bs

def side_toward(pts, s, p):
    """+1 / -1: which offset side of the polyline at arc length s faces the point p."""
    a, i = at_s(pts, s)
    (ax, az), (bx, bz) = pts[i], pts[i + 1]
    L = math.hypot(bx - ax, bz - az)
    nx, nz = (bz - az) / L, -(bx - ax) / L          # the +offset direction of offset()
    return 1 if (p[0] - a[0]) * nx + (p[1] - a[1]) * nz > 0 else -1

roads = SITE['roads']
widths = SITE.get('roadWidths', {})
N7, N709, MILL, ILINK = roads['N7'], roads['N709'], roads['jutemill'], roads['intake-link']
WLINK = roads['wtp-link']
CLEAR = -0.8  # pipe axis 0.8 m inside the road edge (HDD under the bituminous carpeting, LP-01..03 'installation detail')

# ------------------------------------------------------------------ step 1: RWTM
# intake end: from the pump room (step 4 brings the DN450 header to here) out of the intake gate
pump = next(b for b in INT['civil']['boxes'] if b['id'] == 'reservoir')
gate_i = INT['gate']['x']
c, s = math.cos(pump['yaw']), math.sin(pump['yaw'])
# the DN450 header leaves the pump room through its +Z wall at model x +1.0 and drops to the main 1.2 m out (SiteIntakeMech)
mx, mz = 1.0, pump['W'] / 2 + 1.2
start = [pump['x'] + mx * c + mz * s, pump['z'] - mx * s + mz * c]
# intake-link runs gate -> mill road end; the mill road runs N7 -> intake. Reverse it so the main runs intake -> WTP.
mill = list(reversed(MILL))
s_jn7 = project(N7, MILL[0])               # mill road on N7 (CH 0+880, bend at Afil Gate bazar)
s_jn709 = project(N7, N709[0])             # N709 on N7 (Bypass more, CH 1+000)
down = at_s(N7, s_jn709)[0]
# the main stays on the side of the mill road that faces Bypass more, and on that same (west) side of N7
side_mill = side_toward(mill, length(mill) - 1.0, down)
side_n7 = side_toward(N7, s_jn7, MILL[3])
gate_w = WTP['gate']['x']
side_709 = side_toward(N709, project(N709, gate_w), gate_w)
w_mill, w_link, w7, w709 = widths.get('jutemill', 5) / 2 + CLEAR, widths.get('intake-link', 4) / 2 + CLEAR, widths['N7'] / 2 + CLEAR, widths['N709'] / 2 + CLEAR
seg_link = offset(ILINK, side_mill * w_link)
seg_mill = offset(cut(mill, 2.0, length(mill) - w7 - 1.0), side_mill * w_mill)
seg_n7 = offset(cut(N7, s_jn709 + w709 + 1.0, s_jn7 - w_mill - 1.0)[::-1], -side_n7 * w7)   # runs towards smaller s
# check: the N7 piece must lie on the mill road's side
if math.dist(seg_n7[0], MILL[3]) > math.dist(offset(cut(N7, s_jn709 + w709 + 1.0, s_jn7 - w_mill - 1.0)[::-1], side_n7 * w7)[0], MILL[3]):
    seg_n7 = offset(cut(N7, s_jn709 + w709 + 1.0, s_jn7 - w_mill - 1.0)[::-1], side_n7 * w7)
s_link_on_709 = project(N709, WLINK[1])
w_wlink = widths.get('wtp-link', 7.3) / 2 + CLEAR
seg_709 = offset(cut(N709, w7 + 1.0, s_link_on_709 - w_wlink), side_709 * w709)
seg_wlink = offset(list(reversed(WLINK)), side_toward(list(reversed(WLINK)), 5.0, g01((195.0, 186.0))) * (widths.get('wtp-link', 7.3) / 2 - 1.0))
# inside the gate: under the gate to the tee (G-01 x 116.0, y 191.5) east of the 7.3 m road
tee = g01((116.0, 191.5))
gate_in = g01((113.0, 193.0))
rwtm2 = [start, r2(gate_i)] + seg_link[1:] + seg_mill + seg_n7 + seg_709 + seg_wlink[1:-1] + [gate_in, tee]
# drop points closer than 0.5 m
clean = [rwtm2[0]]
for p in rwtm2[1:]:
    if math.dist(p, clean[-1]) > 0.5:
        clean.append(p)
rwtm2 = clean
# cover over the crown: open cut 1.2 m at the intake (to CH 0+022), 0.9 m at the highway / rail crossing (CH 1+000 .. 1+005),
# 2.5 m HDD everywhere else, 1.2 m open cut at the WTP end (from CH 1+300)
total = length(rwtm2)
acc = 0.0
pts = []
for i, p in enumerate(rwtm2):
    if i:
        acc += math.dist(rwtm2[i - 1], p)
    cover = 2.5
    if acc < 22 or acc > total - 45:
        cover = 1.2
    pts.append([round(p[0], 2), round(p[1], 2), cover])
print('RWTM length %.0f m (drawing: CH 1+340 to the compound + the intake run)' % total)

def chain_pt(line, ch):
    a, _ = at_s([p[:2] for p in line], ch)
    return r2(a)

lines = [dict(id='rwtm', name='Raw water transmission main, OD 630 HDPE PN10 SDR17', dn=630, od=0.63, material='hdpe', buried=True, pts=pts)]
s_cross = project([p[:2] for p in pts], seg_709[0])
valves = [
    dict(id='AV-1', name='Air valve', kind='av', dn=100, line='rwtm', at=chain_pt(pts, s_cross - 50)),
    dict(id='BFV-4', name='Butterfly valve 600', kind='bfv', dn=600, line='rwtm', at=chain_pt(pts, s_cross - 44)),
    dict(id='WO-1', name='Wash out', kind='wo', dn=200, line='rwtm', at=chain_pt(pts, s_cross + 55)),
    dict(id='BFV-3', name='Butterfly valve 600', kind='bfv', dn=600, line='rwtm', at=chain_pt(pts, s_cross + 75)),
]

# ------------------------------------------------------------------ step 5: WTP yard piping (G-01 drawing metres, DN600 steel, 1.2 m cover)
def yard(id, name, dpts, cover=1.2, dn=600):
    return dict(id=id, name=name, dn=dn, od=dn / 1000 + 0.01, material='steel', buried=True, pts=[g01(p) + [cover] for p in dpts])
# 1) to the IPR inlet box along the south edge of the IPR bank (BFV-1)
lines.append(yard('yard-ipr', 'Raw water to the IPR inlet box, DN600 steel', [(116.0, 191.5), (195.0, 191.5), (195.0, 183.6)]))
# 2) to the WTP: along the east side of the 7.3 m road to the Parshall flume (BFV-2), the IPR pump header joins at y 54.4
lines.append(yard('yard-wtp', 'Raw water to the Parshall flume, DN600 steel', [(116.0, 191.5), (116.0, 54.4), (116.0, 48.0), (106.6, 48.0)]))
valves += [
    dict(id='BFV-1', name='Butterfly valve 600 (to IPR)', kind='bfv', dn=600, line='yard-ipr', at=g01((119.0, 191.5))),
    dict(id='BFV-2', name='Butterfly valve 600 (to WTP)', kind='bfv', dn=600, line='yard-wtp', at=g01((116.0, 188.5))),
]
# 3) IPR pumping station: the four DN400 rising mains go down at the deck end (SiteIprPump: model x -15.45, y 5.6) into a buried
#    DN600 header across the bridge (model z -2.5 .. 2.5), which runs west to the tee on the yard main
P = WTP['iprPump']
pc, ps = math.cos(P['yaw']), math.sin(P['yaw'])
def pm(x, z):
    return [round(P['x'] + x * pc + z * ps, 2), round(P['z'] - x * ps + z * pc, 2)]
lines.append(dict(id='ipr-header', name='IPR pumping station header DN600 (to the Parshall flume)', dn=600, od=0.61, material='steel', buried=False,
                  pts=[pm(-15.45, -2.6)[:1] + [5.3] + pm(-15.45, -2.6)[1:], pm(-15.45, 2.6)[:1] + [5.3] + pm(-15.45, 2.6)[1:]]))
j = g01((116.0, 54.4))
lines.append(dict(id='ipr-out', name='IPR pumping station to the yard main, DN600 steel', dn=600, od=0.61, material='steel', buried=False,
                  pts=[pm(-15.45, 0)[:1] + [5.3] + pm(-15.45, 0)[1:], [j[0], 5.0, j[1]]]))

# the Parshall flume inlet: a riser at the east end of the flume, up to its inlet (WTP model)
pf = g01((106.6, 48.0))
lines.append(dict(id='parshall-riser', name='Raw water riser into the Parshall flume, DN600 steel', dn=600, od=0.61, material='steel', buried=False,
                  pts=[[pf[0], 5.0, pf[1]], [pf[0], 10.6, pf[1]]]))

json.dump(dict(source='KWSP2-RWTM-LP-01..03, KWSP2-G-01, KWSP2-AWTP-YP-M-01 / PTY-M-01, KWSP2-AWTP-IPR-M-01..03 (tools/make_pipes.py)',
               lines=lines, valves=valves), open(os.path.join(OUT, 'pipes.json'), 'w'), indent=1)
print('lines', [(l['id'], len(l['pts'])) for l in lines])
print('valves', [(v['id'], v['at']) for v in valves])
