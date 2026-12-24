"""Street light poles of the WTP and the IPR (electrical general layout KWSP2-AWTP-E-01, PDF p158; pole detail p159).
The pole marks (magenta squares) are read off the vector drawing; the sheet is registered on the IPR (centre of the reservoir,
5.267 px per m at 110 dpi, the sheet's x along the IPR width, y along the WTP strip). Each pole has two LED heads on a double
arm; the arm directions are taken from the sheet (diagonal at the corners, along the side elsewhere).
    python3 make_streetlights.py <drawings.pdf> ../../secret/site"""
import json, math, sys
import pymupdf

d = pymupdf.open(sys.argv[1])
pg = d[157]
M = pg.rotation_matrix
S = 110 / 72
PLAN = json.load(open(sys.argv[2] + '/wtp.json'))
ipr = PLAN['iprWater'] if isinstance(PLAN.get('iprWater'), dict) and 'x' in PLAN['iprWater'] else PLAN['ipr']['water']
X0, Z0, YAW = ipr['x'], ipr['z'], ipr['yaw']
c, s = math.cos(YAW), math.sin(YAW)
K = 5.267
# arm directions (sheet px) of the diagonal poles, by the pole mark (sheet px)
DIAG = {(374, 100): (43, -36), (370, 240): (43, -36), (363, 390): (25, 49), (365, 619): (27, 48), (521, 611): (42, -33),
        (603, 138): (35, -44), (1404, 137): (42, 37), (608, 976): (25, 47), (1402, 983): (-26, 49)}
poles = []
for dr in pg.get_drawings():
    col = tuple(round(x, 2) for x in dr['color']) if dr.get('color') else None
    r = dr['rect']
    if col != (1.0, 0.0, 1.0) or not (7 < r.width < 14 and 7 < r.height < 14):
        continue
    p = pymupdf.Point((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2) * M
    px, py = p.x * S, p.y * S
    arm = next((v for k, v in DIAG.items() if abs(k[0] - px) < 6 and abs(k[1] - py) < 6), None)
    if arm is None:  # along the IPR side: top / bottom sides run across the sheet, left / right down it
        arm = (1, 0) if py < 200 or py > 900 else (0, 1)
    lx, lz = (px - 995) / K, (py - 552.5) / K
    ax, az = arm[0] * c + arm[1] * s, -arm[0] * s + arm[1] * c
    poles.append([round(X0 + lx * c + lz * s, 2), round(Z0 - lx * s + lz * c, 2), round(math.atan2(az, ax), 3)])
json.dump(dict(source='KWSP2-AWTP-E-01 (p158), pole p159', height=9.24, poles=poles), open(sys.argv[2] + '/streetlights.json', 'w'))
print(len(poles), 'poles')
