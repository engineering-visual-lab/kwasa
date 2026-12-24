"""public/site (or secret/site) pipes/wtp/intake JSON -> secret/db/*.geojson, coordinates in UTM 45N.
Run from the repo root: python3 tools/make_db.py . One-time import: afterwards secret/db is the master copy; running again overwrites it."""
import json, math, os
SRC = 'secret/site' if os.path.exists('secret/site/pipes.json') else 'public/site'
load = lambda n: json.load(open(f'{SRC}/{n}.json', encoding='utf-8'))
G, P, W, I = load('terrain')['georef'], load('pipes'), load('wtp'), load('intake')

def utm(x, z):
    S = G['scale']; c, s = math.cos(G['rotRad']), math.sin(G['rotRad'])
    ux = x / S + G['imgW'] / 2 - G['P1'][0]; uy = -(z / S + G['imgH'] / 2 - G['P1'][1])
    return [round(G['G1'][0] + S * (c * ux - s * uy), 2), round(G['G1'][1] + S * (s * ux + c * uy), 2)]

layers = {k: [] for k in ('pipe', 'valve', 'structure', 'boundary')}
def add(layer, prefix, gtype, coords, **attr):
    fid = f'{prefix}-{len(layers[layer]) + 1:04d}'
    layers[layer].append({'type': 'Feature', 'properties': {'ID': fid, **attr},
                          'geometry': {'type': gtype, 'coordinates': coords}})
    return fid

pipe_id = {}
for l in P['lines']:
    pts = [(p[0], p[1]) if l['buried'] else (p[0], p[2]) for p in l['pts']]
    xy = [utm(*p) for p in pts]
    pipe_id[l['id']] = add('pipe', 'PIPE', 'LineString', xy, NAME=l['name'], DN_MM=l['dn'], OD_M=l['od'],
        MATERIAL=l['material'].upper(), BURIED=l['buried'],
        LENGTH_M=round(sum(math.dist(a, b) for a, b in zip(xy if l['buried'] else l['pts'], (xy if l['buried'] else l['pts'])[1:])), 1), SOURCE=P['source'])
for v in P['valves']:
    add('valve', 'VLV', 'Point', utm(*v['at']), NAME=v['name'], TAG=v['id'], TYPE=v['kind'].upper(),
        DN_MM=v['dn'], PIPE_ID=pipe_id[v['line']])

def rect(o):
    c, s = math.cos(o['yaw']), math.sin(o['yaw']); w, d = o['w'] / 2, o['d'] / 2
    r = [utm(o['x'] + a * c + b * s, o['z'] - a * s + b * c) for a, b in ((-w, -d), (w, -d), (w, d), (-w, d))]
    return [r + r[:1]]
for site, data in (('WTP', W), ('INTAKE', I)):
    items = list(data['structures'])
    if site == 'WTP': items.append(data['ipr']['water'])
    for o in items:
        add('structure', 'STR', 'Polygon', rect(o), NAME=o['name'], TYPE=o['kind'], SITE=site,
            WIDTH_M=round(o['w'], 2), DEPTH_M=round(o['d'], 2), HEIGHT_M=round(o['h'], 2) if 'h' in o else None,
            SOURCE=data['source'])
    ring = [utm(*p) for p in data['boundary']]
    add('boundary', 'BND', 'Polygon', [ring + ring[:1]], NAME=f'{site} boundary', SITE=site, SOURCE=data['source'])
o = W['oht']
add('structure', 'STR', 'Point', utm(o['x'], o['z']), NAME='Overhead tank', TYPE='oht', SITE='WTP',
    WIDTH_M=2 * o['r'], DEPTH_M=2 * o['r'], HEIGHT_M=o['h'], CAPACITY=o['capacity'], SOURCE=W['source'])

os.makedirs('secret/db', exist_ok=True)
for name, f in layers.items():
    json.dump({'type': 'FeatureCollection', 'crs': {'type': 'name', 'properties': {'name': 'urn:ogc:def:crs:EPSG::32645'}},
               'features': f}, open(f'secret/db/{name}.geojson', 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    print(name, len(f))
