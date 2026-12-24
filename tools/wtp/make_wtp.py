"""Afilgate WTP general layout (drawing KWSP2-AWTP-G-01, PDF page 12, scale 1:800) -> game-local site plan (wtp.json).
Anchor: the south-east corner of the boundary (circled by the user) = 755024.05 E, 2538200.64 N (UTM 45N).
Rotation: the drawing's north arrow (9.96 deg from the page's right-hand direction)."""
import json, math, sys
sys.path.insert(0, '/home/user/tools')
from georef import utm_to_pix, pix_to_local
OUT = sys.argv[1]
A = (81.4, 194.1)                     # anchor in drawing metres (display frame, x right, y down)
E0, N0 = 755024.05, 2538200.64
TH = math.radians(9.96)
NU = (math.cos(TH), -math.sin(TH))    # north in the drawing frame
EU = (math.sin(TH), math.cos(TH))     # east in the drawing frame
def utm(p):
    dx, dy = p[0] - A[0], p[1] - A[1]
    return (E0 + dx * EU[0] + dy * EU[1], N0 + dx * NU[0] + dy * NU[1])
def loc(p):
    x, z = pix_to_local(*utm_to_pix(*utm(p)))
    return [round(x, 2), round(z, 2)]
o = loc((0, 0)); ux = loc((1, 0)); uz = loc((0, 1))
vx = (ux[0] - o[0], ux[1] - o[1]); vz = (uz[0] - o[0], uz[1] - o[1])
YAW = math.atan2(-vx[1], vx[0])        # three.js: +X -> (cos, -sin)
# handedness check: +Z of the model should follow the drawing's +y
assert abs(math.sin(YAW) - vz[0]) < 0.05 and abs(math.cos(YAW) - vz[1]) < 0.05, (vx, vz, YAW)
PAD = 6.5   # finished ground level (+6.50 m on the drawing)

def rect(id, name, kind, cx, cy, w, d, **kw):
    c = loc((cx, cy))
    return dict(id=id, name=name, kind=kind, x=c[0], z=c[1], yaw=round(YAW, 4), w=w, d=d, **kw)

S = []
# --- package P-6: treatment train (open RCC tanks, top at about +11.2 m) ---
S.append(rect('warehouse', 'Warehouse', 'building', 88.25, 29.9, 21.0, 16.4, h=7.0, floors=1, color=0xd9c9d4))
S.append(rect('warehouse-shade', 'Warehouse shade', 'shed', 102.6, 29.9, 7.8, 9.8, h=4.5))
S.append(rect('chemical', 'Chemical building', 'building', 87.0, 46.6, 9.5, 5.8, h=7.0, floors=2, color=0xe9e1c8))
S.append(rect('chlorine', 'Chlorine building', 'building', 92.3, 46.6, 4.2, 5.8, h=7.0, floors=2, color=0x9cc08a))
S.append(rect('parshall', 'Parshall flume', 'channel', 101.5, 48.0, 9.2, 1.3, h=4.9))
S.append(rect('flocculation', 'Flocculation basin', 'floc', 92.25, 55.9, 28.7, 12.6, h=4.7))
S.append(rect('sedimentation', 'Sedimentation basin with plate settler', 'sed', 92.25, 69.4, 28.7, 12.7, h=4.7))
S.append(rect('filter', 'Rapid sand filter', 'filter', 92.25, 86.2, 28.7, 19.6, h=4.7))
S.append(rect('cw-channel', 'Clear water channel', 'channel', 100.4, 97.5, 11.0, 3.2, h=1.5))
S.append(rect('admin', 'Admin building', 'building', 84.75, 108.0, 12.2, 18.7, h=7.0, floors=2, color=0xd8d2e6))
# --- package P-7: storage and distribution ---
S.append(rect('generator', 'Generator room', 'building', 82.0, 123.2, 7.5, 8.4, h=4.5, floors=1, color=0xcfd8c8))
S.append(rect('electrical', 'Electrical control room', 'building', 94.1, 124.3, 13.3, 5.6, h=4.5, floors=1, color=0xcfd8c8))
S.append(rect('cwr', 'Clear water reservoir', 'cwr', 91.8, 138.2, 25.5, 25.0, h=1.2))
S.append(rect('pumphouse', 'Pump house', 'building', 93.5, 161.7, 25.5, 23.0, h=7.5, floors=1, color=0xe3dccb))
S.append(rect('fm-chamber', 'Flow meter chamber', 'chamber', 94.2, 183.6, 3.2, 3.5, h=0.8))  # latest layout W-06 p59
S.append(rect('valve-chamber', 'Gate valve chamber', 'chamber', 104.6, 186.1, 3.5, 3.5, h=0.8))
S.append(rect('chlorination', 'Portable chlorination room', 'building', 88.9, 186.5, 2.6, 2.8, h=2.8, floors=1, color=0xeeeeb0))
S.append(rect('water-atm', 'Water ATM', 'building', 97.5, 190.0, 5.2, 5.2, h=3.2, floors=1, color=0xc9a6c6))
S.append(rect('guard', 'Guard room', 'building', 117.3, 190.6, 3.5, 3.5, h=3.0, floors=1, color=0xeeeeb0))
S.append(rect('inlet-box', 'IPR inlet box', 'chamber', 195.0, 183.6, 5.2, 5.5, h=1.0))
oht = loc((86.9, 188.2))

boundary = [loc(p) for p in [(81.4, 194.1), (74.8, 91.0), (76.4, 20.4), (277.2, 20.6), (277.0, 194.6)]]
gate = dict(a=loc((106.6, 194.5)), b=loc((114.8, 194.5)), x=loc((110.7, 194.5)))
trees = [loc(p) for p in [[121.8, 186.6], [136.8, 186.6], [151.8, 186.6], [166.8, 186.6], [181.8, 186.6], [196.8, 186.6], [211.8, 186.6], [226.8, 186.6], [241.8, 186.6], [256.8, 186.6], [269.7, 184.5], [269.7, 169.5], [269.8, 154.5], [269.8, 139.5], [269.8, 124.5], [269.8, 109.5], [269.8, 94.4], [269.8, 79.4], [269.8, 64.5], [269.8, 49.5], [269.8, 34.5], [260.6, 28.5], [245.6, 28.5], [230.6, 28.5], [215.6, 28.5], [200.6, 28.5], [185.6, 28.5], [170.6, 28.4], [155.6, 28.4], [140.6, 28.4], [125.6, 28.4], [121.7, 39.6], [121.7, 77.6], [121.6, 92.6], [121.6, 107.6], [121.6, 122.6], [121.6, 137.6], [121.6, 152.6], [121.6, 167.6]]]
roads = [
    dict(name='7.3 m RCC road', width=7.3, pts=[loc((110.7, 21.5)), loc((110.7, 196.5))]),
    dict(name='3.5 m RCC road', width=3.5, pts=[loc((76.5, 41.5)), loc((107.0, 41.5))]),
    dict(name='Parking', width=10.0, pts=[loc((101.0, 101.0)), loc((101.0, 116.0))]),
    dict(name='Yard', width=4.0, pts=[loc((78.0, 117.0)), loc((107.0, 117.0))]),
    dict(name='Yard', width=4.0, pts=[loc((78.0, 178.5)), loc((107.0, 178.5))]),
]
drains = [
    dict(name='Drain', width=0.6, pts=[loc(p) for p in [(83.0, 192.6), (76.6, 91.0), (78.0, 22.0), (275.6, 22.2), (275.5, 193.0), (83.0, 192.6)]]),
    dict(name='Drain', width=0.6, pts=[loc((106.6, 22.5)), loc((106.6, 192.0))]),
    dict(name='Drain', width=0.6, pts=[loc((114.8, 22.5)), loc((114.8, 192.0))]),
]
ipr = dict(water=rect('ipr', 'Impounding reservoir (IPR) 140 m x 150 m, bottom -7.00 m, max WL +5.50 m', 'ipr', 195.62, 107.38, 140.5, 150.5),
           bank=rect('ipr-bank', 'IPR bank', 'bank', 195.62, 107.38, 160.5, 170.5))
# IPR pumping station (KWSP2-AFIL-IPR-PUM-C-01..04, KWSP2-AWTP-IPR-M-01..03), placed from the IPR layout KWSP2-AWTP-IPR-S-01:
# tower centre 11.5 m inside the west sheet-pile line and 22.25 m south of the north one, bridge to the west bank (src/site/SiteIprPump.ts)
pc = loc((195.62 - 140.5 / 2 + 11.5, 107.38 - 150.5 / 2 + 22.25))
ipr_pump = dict(x=pc[0], z=pc[1], yaw=round(YAW, 4))
# SketchUp model of the treatment block (wtp.skp -> COLLADA -> tools/wtp/convert: secret/site/wtp_model.glb), metres, Y up.
# Its +X runs from the filter end (drawing y 96.0) to the chemical-building end (y 44.0), its Z across the block (drawing x = z + 108.65).
# The slab top is the model's y = 0 and sits at +6.80 m (user).
mo = loc((108.65, 96.0))
model = dict(file='wtp_model.glb', x=mo[0], z=mo[1], y=6.8, yaw=round(YAW + math.pi / 2, 4),
             replaces=['chemical', 'chlorine', 'parshall', 'flocculation', 'sedimentation', 'filter', 'cw-channel'],
             # the duplicate floc baffles, and the filter media / water of the model (SiteWtpDetail draws the real bed and the water)
             hide=['Polished_Concrete_New', 'SAND', 'Groundcover_River_Rock_4_inch', 'Water_Dark_Blue'],
             # the cover slab over the open basins is clipped away (user: remove the deck); the wall tops, the 1.1 m walkway round
             # the block, the walkway over the common channel (KWSP2-AWTP-C-02 top plan) and the one between sed and floc stay
             cut=[dict(mat='cc_color', min=[x0, 6.8, z0], max=[x1, 7.2, z1]) for x0, z0, x1, z1 in [
                 (20.47, -29.55, 32.07, -19.20), (20.47, -13.60, 32.07, -3.25),   # sedimentation basins
                 (20.47, -18.90, 32.07, -17.70), (20.47, -15.10, 32.07, -13.90),  # launders
                 (33.80, -29.21, 46.85, -16.55), (33.80, -16.25, 46.85, -3.58)]]  # flocculation units
             # the flat sand / water faces the model draws in each filter box (SiteWtpDetail draws the bed and the water)
             + [dict(mat='cc_color', min=[x0, 1.5, z0], max=[x0 + 4.5, 3.0, z0 + 5.5]) for x0 in (-0.04, 4.76, 9.56, 14.36) for z0 in (-29.05, -9.25)])
out = dict(source='KWSP2-AWTP-G-01 General layout plan, Afil Gate SWTP (scale 1:800)', anchorUtm=[E0, N0], northDeg=9.96, pad=PAD,
           iprWater=5.5, iprBottom=-7.0, iprSection=[[0, -0.5], [3.0, -0.5], [19.25, -7.0]], boundary=boundary, gate=gate, structures=S, detailed=['admin', 'warehouse', 'water-atm'], oht=dict(x=oht[0], z=oht[1], r=5.1, h=22.0, capacity='400 m3'),
           trees=trees, model=model, roads=roads, drains=drains, ipr=ipr, iprPump=ipr_pump, yaw=round(YAW, 4))
json.dump(out, open(OUT + '/wtp.json', 'w'), indent=1)
print('yaw deg', math.degrees(YAW), 'boundary', boundary)
