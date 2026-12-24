"""Whole game area from the river image (afilwtp 1.jpg): terrain grid over its extent, the Bhairab traced from it, and the
playable boundary = its non-white area. The local frame stays the one of the first site image (tools/georef.py)."""
import sys, json, math
import numpy as np, rasterio
from PIL import Image
from scipy import ndimage as nd
from pyproj import Transformer
sys.path.insert(0, '/home/user/tools')
import georef as g0, rivergeo as gr
Image.MAX_IMAGE_PIXELS = None
OUT = sys.argv[1]
STEP = 2.0
RIMG = '/mnt/project-files/uploads/hearth/006ca80d-7d64-4b54-ab2d-9e809704752a'

def local_to_utm(x, z):
    px = x / g0.S + g0.W / 2; py = z / g0.S + g0.H / 2
    ux, uy = px - g0.P1[0], -(py - g0.P1[1]); c, s = math.cos(g0.TH), math.sin(g0.TH)
    return g0.G1[0] + g0.S * (c * ux - s * uy), g0.G1[1] + g0.S * (s * ux + c * uy)
def utm_to_local(E, N):
    px, py = g0.utm_to_pix(E, N); return g0.pix_to_local(px, py)
def utm_to_rpix(E, N):
    dx, dy = (E - gr.G1[0]) / gr.S, (N - gr.G1[1]) / gr.S; c, s = math.cos(-gr.TH), math.sin(-gr.TH)
    ux, uy = c * dx - s * dy, s * dx + c * dy
    return gr.P1[0] + ux, gr.P1[1] - uy
def rpix_to_local(px, py):
    return utm_to_local(*gr.pix_to_utm(px, py))

# ---- grid: covers the river image, on the same 2 m lattice as before (so the WTP / intake shaping is unchanged)
OLD = json.load(open('/tmp/rv/terrain_old.json'))   # the first site image's grid (kept in /tmp/rv)
ox0, oz0 = OLD['x0'], OLD['z0']
corners = [rpix_to_local(px, py) for px, py in [(0, 0), (gr.W, 0), (0, gr.H), (gr.W, gr.H)]]
lx0 = min(c[0] for c in corners); lx1 = max(c[0] for c in corners)
lz0 = min(c[1] for c in corners); lz1 = max(c[1] for c in corners)
kx0 = math.floor((lx0 - ox0) / STEP); kx1 = math.ceil((lx1 - ox0) / STEP)
kz0 = math.floor((lz0 - oz0) / STEP); kz1 = math.ceil((lz1 - oz0) / STEP)
x0 = ox0 + kx0 * STEP; z0 = oz0 + kz0 * STEP
nx = kx1 - kx0 + 1; nz = kz1 - kz0 + 1
print('grid', nx, nz, 'x', x0, x0 + (nx - 1) * STEP, 'z', z0, z0 + (nz - 1) * STEP)
xs = x0 + np.arange(nx) * STEP; zs = z0 + np.arange(nz) * STEP
X, Z = np.meshgrid(xs, zs)
E, N = local_to_utm(X, Z)
RPX, RPY = utm_to_rpix(E, N)

# ---- DEM (COP90), as before
lon, lat = Transformer.from_crs(32645, 4326, always_xy=True).transform(E, N)
d = rasterio.open('/tmp/in/dem/output_hh.tif'); a = d.read(1).astype(np.float64)
col, row = ~d.transform * (lon, lat)
h = nd.map_coordinates(a, [row - 0.5, col - 0.5], order=3, mode='nearest')
del lon, lat, col, row

# ---- river: traced from the river image (rv_river.py -> /tmp/rv/river4.npy, 1 px = 4 image px), banks smoothed ~5 m
riv4 = nd.gaussian_filter(np.load('/tmp/rv/river4.npy').astype(np.float32), 1.5)
river = nd.map_coordinates(riv4, [RPY / 4 - 0.5, RPX / 4 - 0.5], order=1, mode='nearest') > 0.5
# inside the first site image keep its own (finer, 1 m/px) river trace that the WTP / intake were built against; the two agree within ~3 m
oldr = np.fromfile('/tmp/rv/river_old.bin', np.uint8).reshape(OLD['nz'], OLD['nx']) > 0
ix0 = int(round((OLD['x0'] - x0) / STEP)); iz0 = int(round((OLD['z0'] - z0) / STEP))
M = 10   # 20 m in from the first image's edge (its own edge rows were filled straight out)
river[iz0 + M:iz0 + OLD['nz'] - M, ix0 + M:ix0 + OLD['nx'] - M] = oldr[M:-M, M:-M]
# the image edges: let the river run straight out to the grid edge
K = 8
for k in range(K):
    river[k, :] |= river[K, :]; river[-1 - k, :] |= river[-1 - K, :]
    river[:, k] |= river[:, K]; river[:, -1 - k] |= river[:, -1 - K]
# smooth banks: drop small bumps / notches (< ~20 m), then round the line off (Gaussian ~10 m)
def disk(r):
    y, x = np.ogrid[-r:r + 1, -r:r + 1]; return x * x + y * y <= r * r
Q = 12
rp = np.pad(river, Q, mode='edge')
rp = nd.binary_closing(nd.binary_opening(rp, disk(5)), disk(5))
river = nd.gaussian_filter(rp.astype(np.float32), 5.0)[Q:-Q, Q:-Q] > 0.5

WATER, MAXD, BANK = 1.0, 8.0, 1.2
land = nd.gaussian_filter(h, 2)
land = np.maximum(land, WATER + BANK)
P = 80
rp = np.pad(river, P, mode='edge')
din = nd.distance_transform_edt(rp)[P:-P, P:-P] * STEP
dout = nd.distance_transform_edt(~rp)[P:-P, P:-P] * STEP
# signed distance to the bank (m, < 0 in the river), smoothed so the water line is a smooth curve, not the 2 m grid steps
sd = nd.gaussian_filter(np.where(river, -din + STEP / 2, dout - STEP / 2), 1.5)
inn = np.maximum(-sd, 0); out = np.maximum(sd, 0)
bed = WATER - np.minimum(MAXD, 0.6 * np.minimum(1, inn / 2) + inn / 4.5)
t = np.clip(out / 15.0, 0, 1); t = t * t * (3 - 2 * t)
bank = WATER + 0.4 * np.minimum(1, out / 2)
height = np.where(sd < 0, bed, bank * (1 - t) + land * t)
print('height min %.2f max %.2f' % (height.min(), height.max()))
hcm = np.round(height * 100).astype(np.int16)
hcm.tofile(OUT + '/height.bin')
(river.astype(np.uint8) * 255).tofile(OUT + '/river.bin')

# ---- playable boundary: the whole river image (the non-white trace below is kept for reference only) (rv_mask.py -> /tmp/rv/play10.npy, cells of 10 image px)
play = np.load('/tmp/rv/play10.npy')
C = 10
ny_, nx_ = play.shape
pad = np.pad(play, 1)
edges = {}
for i in range(ny_ + 1):          # horizontal edges between rows i-1 and i
    for j in range(nx_):
        a_, b_ = pad[i, j + 1], pad[i + 1, j + 1]
        if a_ != b_:
            p, q = ((j, i), (j + 1, i)) if b_ else ((j + 1, i), (j, i))   # inside on the left (image y down)
            edges.setdefault(p, []).append(q)
for j in range(nx_ + 1):
    for i in range(ny_):
        a_, b_ = pad[i + 1, j], pad[i + 1, j + 1]
        if a_ != b_:
            p, q = ((j, i + 1), (j, i)) if b_ else ((j, i), (j, i + 1))
            edges.setdefault(p, []).append(q)
loops = []
while edges:
    s = next(iter(edges)); loop = [s]; cur = s
    while True:
        nxt = edges[cur].pop()
        if not edges[cur]: del edges[cur]
        if nxt == s: break
        loop.append(nxt); cur = nxt
    loops.append(loop)
def area(l): return 0.5 * sum(l[k][0] * l[k - 1][1] - l[k - 1][0] * l[k][1] for k in range(len(l)))
loop = max(loops, key=lambda l: abs(area(l)))
simp = [p for k, p in enumerate(loop) if not ((loop[k - 1][0] == p[0] == loop[(k + 1) % len(loop)][0]) or (loop[k - 1][1] == p[1] == loop[(k + 1) % len(loop)][1]))]
# cell corners -> image px (the image edge stays the image edge) -> local m
def cpx(v, n, full): return min(full, v * C) if v < n else full
# the user: the boundary is the whole image (its full rectangle), the white parts are inside too
playpoly = [[round(c, 2) for c in rpix_to_local(px, py)] for px, py in [(0, 0), (gr.W, 0), (gr.W, gr.H), (0, gr.H)]]
print('play polygon', len(playpoly), 'vertices')

meta = dict(nx=nx, nz=nz, step=STEP, x0=float(x0), z0=float(z0), sizeX=(nx - 1) * STEP, sizeZ=(nz - 1) * STEP, water=WATER, maxDepth=MAXD,
            heightFormat='int16cm', play=playpoly, georef=OLD['georef'])
json.dump(meta, open(OUT + '/terrain.json', 'w'))

# ---- map for the HUD: the river image over the grid extent
MW = 1600; MH = round(MW * meta['sizeZ'] / meta['sizeX'])
mx = x0 + (np.arange(MW) + 0.5) / MW * meta['sizeX']; mz = z0 + (np.arange(MH) + 0.5) / MH * meta['sizeZ']
MX, MZ = np.meshgrid(mx, mz)
mpx, mpy = utm_to_rpix(*local_to_utm(MX, MZ))
src = np.asarray(Image.open(RIMG).convert('RGB'))
ii = np.clip(mpy.astype(int), 0, gr.H - 1); jj = np.clip(mpx.astype(int), 0, gr.W - 1)
Image.fromarray(src[ii, jj]).save(OUT + '/sat_map.jpg', quality=82)

# ---- houses / trees of the first image that now fall in the river
site = json.load(open('/tmp/rv/site_old.json'))
def wet(x, z, m):
    i0 = int(round((z - z0) / STEP)); j0 = int(round((x - x0) / STEP)); r = int(m / STEP)
    return river[max(0, i0 - r):i0 + r + 1, max(0, j0 - r):j0 + r + 1].any()
nh, nt = len(site['houses']), len(site['trees'])
site['houses'] = [q for q in site['houses'] if not wet(q['x'], q['z'], 6)]
site['trees'] = [q for q in site['trees'] if not wet(q['x'], q['z'], 3)]
print('houses', nh, '->', len(site['houses']), 'trees', nt, '->', len(site['trees']))
json.dump(site, open(OUT + '/site.json', 'w'))
