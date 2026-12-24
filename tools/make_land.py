"""KWASA_LANDBASE Centerlines + WaterBodies -> secret/net/land.bin (gzip JSON, local game coordinates).
python3 tools/make_land.py <KWASA_LANDBASE folder>   (pip install pyshp)"""
import gzip, json, math, os, sys, shapefile
G = json.load(open('public/site/terrain.json'))['georef']
S, c, s = G['scale'], math.cos(G['rotRad']), math.sin(G['rotRad'])
def flat(pts):
    out = []
    for p in pts:
        de, dn = p[0] - G['G1'][0], p[1] - G['G1'][1]
        px = (c * de + s * dn) / S + G['P1'][0]; py = G['P1'][1] - (-s * de + c * dn) / S
        out += [round((px - G['imgW'] / 2) * S, 1), round((py - G['imgH'] / 2) * S, 1)]
    return out
def read(name): return shapefile.Reader(os.path.join(sys.argv[1], name), encodingErrors='replace')
def parts(sh):
    ix = list(sh.parts) + [len(sh.points)]
    return [sh.points[a:b] for a, b in zip(ix, ix[1:]) if b - a > 1]
roads, water = [], []
for sr in read('Centerlines').iterShapeRecords():
    name = str(sr.record['StreetName']).strip()
    rail = 'rail' in name.lower()
    for p in parts(sr.shape): roads.append([3 if rail else 8 if name else 4.5, int(rail), flat(p)])
for sh in read('WaterBodies').iterShapes():
    g = sh.__geo_interface__
    for poly in ([g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']):
        water.append([flat(ring[:-1]) for ring in poly])
os.makedirs('secret/net', exist_ok=True)
open('secret/net/land.bin', 'wb').write(gzip.compress(json.dumps({'roads': roads, 'water': water}, separators=(',', ':')).encode(), 9))
print(len(roads), 'roads', len(water), 'water', os.path.getsize('secret/net/land.bin') / 1e6, 'MB')
