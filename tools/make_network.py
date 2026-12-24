"""KWASA W-* shapefiles -> secret/net/network.bin (gzip JSON, local game coordinates).
pip install pyshp ; python3 tools/make_network.py <folder with W-01, W-04, ...>"""
import glob, gzip, json, math, os, re, sys, shapefile
G = json.load(open(('secret/site' if os.path.exists('secret/site/terrain.json') else 'public/site') + '/terrain.json'))['georef']
S, c, s = G['scale'], math.cos(G['rotRad']), math.sin(G['rotRad'])
def local(p):
    de, dn = p[0] - G['G1'][0], p[1] - G['G1'][1]
    px = (c * de + s * dn) / S + G['P1'][0]; py = G['P1'][1] - (-s * de + c * dn) / S
    return [round((px - G['imgW'] / 2) * S, 1), round((py - G['imgH'] / 2) * S, 1)]
# layer id, label, colour, words matched in the file name (first match wins)
LAYERS = [('zone', 'Zone boundary', '#ffffff', 'zone_boundary'), ('dma', 'DMA boundary', '#ffd166', 'dma_boundary'),
  ('dist_ex', 'Distribution (existing)', '#4ea8ff', 'existing_water_distribution'), ('dist_pr', 'Distribution (proposed)', '#3ddc84', 'proposed_water_distribution|proposed_distribution'),
  ('main_ex', 'Dedicated main (existing)', '#2b3bff', 'existing_dedicated'), ('main_pr', 'Dedicated main (proposed)', '#ff3b3b', 'proposed_dedicated|dedicated_main_proposed'),
  ('ptw', 'PTW to CWR pipe', '#d060ff', 'connection_pipe'), ('valve', 'Gate valve', '#00e5c0', 'gate valve'), ('washout', 'Washout', '#ff9f1c', 'washout'),
  ('wip', 'WIP chamber', '#ff66b3', 'wip_chamber'), ('inter', 'Inter DMA point', '#c8ff00', 'inter_d')]
out = {i: {'id': i, 'label': l, 'color': col, 'features': []} for i, l, col, _ in LAYERS}
for path in sorted(glob.glob(sys.argv[1] + '/**/*.shp', recursive=True)):
    name = os.path.basename(path)[:-4].lower()
    hit = next((l for l in LAYERS if re.search(l[3], name)), None)
    if not hit: print('skipped', path); continue
    r = shapefile.Reader(path[:-4], encodingErrors='replace')
    pkg = os.path.basename(os.path.dirname(path))
    kind = {1: 'point', 3: 'line', 5: 'poly'}[r.shapeType % 10]
    for sr in r.iterShapeRecords():
        pts, parts = sr.shape.points, (list(getattr(sr.shape, 'parts', [])) or [0]) + [len(sr.shape.points)]
        for a, b in zip(parts, parts[1:]):
            if a >= b: continue
            fs = out[hit[0]]['features']
            attr = {'ID': f'{hit[0].upper()}-{len(fs) + 1:05d}', 'PACKAGE': pkg}
            if kind == 'line': attr['MAP_LENGTH_M'] = round(sum(math.dist(pts[i], pts[i + 1]) for i in range(a, b - 1)), 1)
            for k, v in sr.record.as_dict().items():
                if v not in ('', None, 0) and k.upper() != 'OBJECTID':
                    attr['SRC_ID' if k.upper() == 'ID' else k] = v if isinstance(v, (int, float, str)) else str(v)
            fs.append({'k': kind, 'p': [local(q) for q in pts[a:b]], 'a': attr})
os.makedirs('secret/net', exist_ok=True)
data = json.dumps({'layers': [l for l in out.values() if l['features']]}, ensure_ascii=False, separators=(',', ':')).encode()
open('secret/net/network.bin', 'wb').write(gzip.compress(data, 9))
for l in out.values(): print(l['id'], len(l['features']))
print('MB', round(len(data) / 1e6, 2), '->', round(os.path.getsize('secret/net/network.bin') / 1e6, 2))
