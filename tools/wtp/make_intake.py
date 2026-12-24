"""Afil Gate intake (drawing KWSP2-AFIL-INT-G-01 'General layout plan of Afil Gate intake', PDF page 11, scale 1:200) -> intake.json.
Only the site works: boundary wall, gate and roads (no pre-settling tank, channel or buildings: user, step by step).
Anchor: the bottom-right (south) corner of the boundary wall (circled by the user) = 755810.59 E, 2539071.10 N (UTM 45N).
Rotation: the drawing's north arrow (page direction (-0.669, -0.743), y down). Ground level GL (+)7.00 m (sections 1-1 / 2-2)."""
import json, math, sys
sys.path.insert(0, '/home/user/tools')
from georef import utm_to_pix, pix_to_local
OUT = sys.argv[1]
S = 0.0705556                          # m per PDF point at 1:200
A = (809.0, 642.6)                     # anchor corner, PDF points
E0, N0 = 755810.59, 2539071.10
tip, b1, b2 = (145.1, 121.6), (158.9, 155.5), (177.4, 138.9)   # north arrow triangle
nx, ny = tip[0] - (b1[0] + b2[0]) / 2, tip[1] - (b1[1] + b2[1]) / 2
L = math.hypot(nx, ny)
NU = (nx / L, ny / L)                  # north in page coords
EU = (-NU[1], NU[0])                   # east = north turned 90 deg clockwise on the page (y down)
def utm(p):
    dx, dy = (p[0] - A[0]) * S, (p[1] - A[1]) * S
    return (E0 + dx * EU[0] + dy * EU[1], N0 + dx * NU[0] + dy * NU[1])
def loc(p):
    x, z = pix_to_local(*utm_to_pix(*utm(p)))
    return [round(x, 2), round(z, 2)]
o, ux, uz = loc((0, 0)), loc((1 / S, 0)), loc((0, 1 / S))
vx = (ux[0] - o[0], ux[1] - o[1])
YAW = math.atan2(-vx[1], vx[0])
X0, X1, Y0, Y1 = 349.7, 809.0, 334.6, 642.6   # boundary wall rectangle (32.4 m x 21.75 m)
boundary = [loc(p) for p in [(X1, Y1), (X0, Y1), (X0, Y0), (X1, Y0)]]
gate = dict(a=loc((X0, 557.5)), b=loc((X0, 642.6)), x=loc((X0, 600.05)), name='Intake gate')
mid = lambda a, b: (a + b) / 2
roads = [
    # 4.00 m wide internal road from the gate along the south wall, turning north on the east side
    dict(name='4.00 m internal road', width=4.0, pts=[loc((X0 - 3.0 / S, mid(566.1, 622.8))), loc((mid(566.6 - 4 / S, 566.6), mid(566.1, 622.8))), loc((mid(566.6 - 4 / S, 566.6), 507.6))]),
    # paved forecourt in front of the pump-room block (road edge goes up at x 432.8 to y 514.6)
    dict(name='Paved forecourt', width=(566.1 - 514.6) * S, pts=[loc((X0, mid(514.6, 566.1))), loc((432.8, mid(514.6, 566.1)))]),
    # existing BC road outside the west property boundary (2 m)
    dict(name='Existing BC road', width=(264.0 - 236.3) * S, pts=[loc((250.2, 719.8)), loc((250.2, 335.0))]),
]

# ---------------------------------------------------------------- civil structures (step 2)
# Positions from layout plan-2 (KWSP2-AFIL-INT-C-02, PDF page 17, same 1:200 scale; its boundary corner is at (865.2, 635.6) pt),
# levels and sizes from sections 1-1 / 2-2 (C-04), 3-3 / 4-4 (C-05), 5-5 / 6-6 (C-06).
A16 = (865.2, 635.6)
def loc16(p):
    return loc((p[0] - A16[0] + A[0], p[1] - A16[1] + A[1]))
def frame(p0, p1):
    """Segment p0 -> p1 on page 17: centre (local), yaw (model +X along p0 -> p1), length (m)."""
    c = loc16(((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2))
    th = math.atan2(p1[1] - p0[1], p1[0] - p0[0])
    return c, round(YAW - th, 4), round(math.hypot(p1[0] - p0[0], p1[1] - p0[1]) * S, 3)
GL = 7.0
boxes = []
# main intake channel: inner end (outer face y 376.9) -> river end (outer face y 75.7), x 751.45; 1.5 m inside, 500 walls
c, yaw, Lm = frame((751.45, 376.9), (751.45, 75.7))
uy = lambda y: round((226.3 - y) * S, 3)        # page y -> u along the channel (+ towards the river)
boxes.append(dict(id='channel', name='Intake channel 1.5 m (floor -2.00, top +7.50)', x=c[0], z=c[1], yaw=yaw, L=Lm, W=2.5, wall=0.5,
    floor=[[-Lm / 2, Lm / 2, -2.0, -2.0]], bottom=-2.5, proj=0.0, wallTop=7.0, ends=[True, True],
    roof=dict(top=7.5, t=0.5, over=0.5, gratings=[[uy(91.0), uy(82.8)], [uy(276.4), uy(251.5)], [uy(341.0), uy(318.4)], [uy(369.8), uy(361.0)]]),
    openings=[dict(face='z-', a0=uy(362.8), a1=uy(341.5), y0=-2.0, y1=6.5), dict(face='x+', a0=-0.75, a1=0.75, y0=-2.0, y1=0.0)],
    railing=True, labels=[['Coarse screen', uy(263.9)], ['Fine screen', uy(329.7)], ['Intake channel', 0.0]]))
# branch channel to the pump-room reservoir (1.5 m, hidden lines on the plan: top flush with the ground)
for i, (p0, p1) in enumerate([((734.5, 352.15), (662.4, 352.15)), ((666.6, 349.7), (615.8, 380.3))]):
    c, yaw, Lm = frame(p0, p1)
    boxes.append(dict(id='branch%d' % i, name='_branch', x=c[0], z=c[1], yaw=yaw, L=Lm, W=2.5, wall=0.5, floor=[[-Lm / 2, Lm / 2, -2.0, -2.0]],
        bottom=-2.5, proj=0.0, wallTop=6.5, ends=[False, False], roof=dict(top=7.0, t=0.5, over=0.0, gratings=[]), openings=[], railing=False, labels=[]))
# pump-room reservoir 8.00 x 9.00 x 9.00 m (inside 8.2 x 9.2, walls 400), deep part on the west (section 5-5), roof = pump-room floor
c, yaw, Lm = frame((488.2, 429.25), (615.8, 429.25))
boxes.append(dict(id='reservoir', name='_reservoir', x=c[0], z=c[1], yaw=yaw, L=9.0, W=10.0, wall=0.4,
    floor=[[-4.1, -0.6, -3.0, -3.0], [-0.6, 0.4, -3.0, -2.0], [0.4, 4.1, -2.0, -2.0]], bottom=-3.5, proj=0.5, wallTop=7.0, ends=[True, True],
    roof=dict(top=7.0, t=0.3, over=0.0, gratings=[]), openings=[dict(face='x+', a0=round((380.3 - 429.25) * S - 0.75, 3), a1=round((380.3 - 429.25) * S + 0.75, 3), y0=-2.0, y1=6.5)],
    railing=False, labels=[]))
# sludge pit 2.6 x 2.6 m (inside 2.0), floor -9.00, MS grating on top, turned like the plan (towards the tank)
pc = (825.7, 364.1)
th = math.radians(24.9)
c, yaw, _ = frame((pc[0] - math.cos(th), pc[1] - math.sin(th)), (pc[0] + math.cos(th), pc[1] + math.sin(th)))
boxes.append(dict(id='sludge', name='Sludge pit (floor -9.00)', x=c[0], z=c[1], yaw=yaw, L=2.6, W=2.6, wall=0.3, floor=[[-1.0, 1.0, -9.0, -9.0]],
    bottom=-9.5, proj=0.5, wallTop=7.0, ends=[True, True], roof=dict(top=7.05, t=0.05, over=0.0, gratings=[[-1.3, 1.3]]), openings=[], railing=False, labels=[]))
# pre-settling tank: centre (752.0, 522.0); the deeper hopper half faces the sludge pit
tc = loc16((752.0, 522.0))
tank = dict(x=tc[0], z=tc[1], yaw=round(YAW, 4), deepPhi=round(math.atan2(pc[0] - 752.0, pc[1] - 522.0), 4), name='Pre-settling tank (dia 13.2 m, sump -8.66)')
# piles under the channel outside the boundary: 400 x 400, two rows 2.0 m apart, 2.0 m c/c (pile plan S-03)
piles = []
for k in range(9):
    y = 75.7 + (0.75 + 2.0 * k) / S
    for dx in (-1.0, 1.0):
        piles.append(loc16((751.45 + dx / S, y)))
sheet = dict(a=loc16((405.9, 327.3)), b=loc16((865.2, 327.3)), top=6.9, bottom=-9.0, t=0.25)
civil = dict(gl=GL, water=1.0, boxes=boxes, tank=tank, piles=dict(pts=piles, top=-2.5, bottom=-18.0, size=0.4), sheetPile=sheet)
# buildings (125 mm brick walls, PL +7.45): pump room over the reservoir, sub station + control panel block, office on top, toilet
def bld(id, name, x0, y0p, x1, y1p, h, base, floors=1, color=0xe3dccb):
    c = loc16(((x0 + x1) / 2, (y0p + y1p) / 2))
    return dict(id=id, name=name, kind='building', x=c[0], z=c[1], yaw=round(YAW, 4), w=round((x1 - x0) * S, 2), d=round((y1p - y0p) * S, 2), h=h, y0=base, floors=floors, color=color)
buildings = [
    bld('pumproom', 'Pump room & reservoir', 488.2, 358.4, 615.8, 500.1, 0.45 + 4.65, GL, color=0xe6dfcf),
    bld('control', 'Sub station & control panel room', 413.5, 358.4, 488.2, 500.1, 0.45 + 3.0, GL, color=0xdcd6c6),
    bld('office', 'Office room (1st floor)', 413.5, 358.4, 488.2, 358.4 + 4.7 / S, 0.45 + 3.0, GL + 3.0, color=0xe9e3d3),
    bld('toilet', 'Toilet', 413.5, 500.1, 450.5, 523.0, 0.45 + 2.6, GL, color=0xdcd6c6),
]
out = dict(civil=civil, source='KWSP2-AFIL-INT-G-01 General layout plan of Afil Gate intake (scale 1:200)', anchorUtm=[E0, N0],
           northPage=[round(NU[0], 4), round(NU[1], 4)], pad=7.0, blend=8, yaw=round(YAW, 4), boundary=boundary, gate=gate,
           structures=buildings, trees=[], roads=roads, drains=[])
json.dump(out, open(OUT + '/intake.json', 'w'), indent=1)
print('yaw deg', round(math.degrees(YAW), 2), 'anchor', loc(A), 'boundary', boundary)
