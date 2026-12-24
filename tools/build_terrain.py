import sys, json, math
import numpy as np, rasterio
from scipy import ndimage as nd
from pyproj import Transformer
sys.path.insert(0, '/home/user/tools')
from georef import S, W, H, pix_to_utm, local_to_pix, TH
OUT = sys.argv[1]
STEP = 2.0
LX, LZ = W*S, H*S
nx = int(math.ceil(LX/STEP))+1; nz = int(math.ceil(LZ/STEP))+1
xs = -LX/2 + np.arange(nx)*STEP; zs = -LZ/2 + np.arange(nz)*STEP
X, Z = np.meshgrid(xs, zs)            # [nz, nx]
PX = X/S + W/2; PY = Z/S + H/2
c, s_ = math.cos(TH), math.sin(TH)
from georef import P1, G1
ux, uy = PX-P1[0], -(PY-P1[1])
E = G1[0] + S*(c*ux - s_*uy); N = G1[1] + S*(s_*ux + c*uy)
lon, lat = Transformer.from_crs(32645, 4326, always_xy=True).transform(E, N)
d = rasterio.open('/tmp/in/dem/output_hh.tif'); a = d.read(1).astype(np.float64)
inv = ~d.transform
col, row = inv * (lon, lat)
# pixel-is-area: centre of pixel (i,j) at (j+0.5, i+0.5)
h = nd.map_coordinates(a, [row-0.5, col-0.5], order=3, mode='nearest')
print('DEM in extent: min %.2f max %.2f mean %.2f' % (h.min(), h.max(), h.mean()))
# river mask (from the 1600 px analysis, 1 px = 5 full px)
rm = np.load('/tmp/work/river1600.npy')
ri = np.clip((PY/5).astype(int), 0, rm.shape[0]-1); rj = np.clip((PX/5).astype(int), 0, rm.shape[1]-1)
river = rm[ri, rj]
# the mask loses a few pixels at the image border (filters): let the river run straight out to the edge
K = 8
for k in range(K):
    river[k, :] |= river[K, :]; river[-1-k, :] |= river[-1-K, :]
    river[:, k] |= river[:, K]; river[:, -1-k] |= river[:, -1-K]
# DSM over the river: water level = low percentile of the DEM on the river cells
lvl_dem = np.percentile(h[river], 20) if river.any() else 0
print('DEM over river: p20 %.2f median %.2f' % (lvl_dem, np.median(h[river])))
# Land: COP90 is a surface model (tree canopy), smooth it a little and keep land above the water by >= 1.2 m.
WATER = 1.0   # m, water surface (approx mean tide, Bhairab at Noapara/Afil)
MAXD = 8.0    # m, deepest channel depth below the water surface
BANK = 1.2    # m, bank top above water right at the river edge
land = nd.gaussian_filter(h, 2)
land = np.maximum(land, WATER + BANK)
# distance (m) from the bank, inside and outside the river
P = 80
rp = np.pad(river, P, mode='edge')
din = nd.distance_transform_edt(rp)[P:-P, P:-P] * STEP
dout = nd.distance_transform_edt(~rp)[P:-P, P:-P] * STEP
# river bed: slope ~1:4 off the bank then flat at MAXD (section estimate)
bed = WATER - np.minimum(MAXD, 0.6 + din / 4.5)
# smooth bank ramp outside the river over 15 m up to the land surface
t = np.clip(dout / 15.0, 0, 1); t = t*t*(3-2*t)
height = np.where(river, bed, (WATER + 0.3) * (1-t) + land * t)
height = height.astype(np.float32)
water = np.where(river | (dout < 3), WATER, np.nan).astype(np.float32)
print('final min %.2f max %.2f' % (height.min(), height.max()))
height.tofile(OUT + '/height.bin')
riverbytes = (river.astype(np.uint8)*255)
riverbytes.tofile(OUT + '/river.bin')
meta = dict(nx=nx, nz=nz, step=STEP, x0=float(xs[0]), z0=float(zs[0]), sizeX=LX, sizeZ=LZ, water=WATER, maxDepth=MAXD,
            georef=dict(scale=S, rotRad=TH, P1=list(P1), G1=list(G1), imgW=W, imgH=H, epsg=32645))
json.dump(meta, open(OUT + '/terrain.json', 'w'), indent=1)
print(meta)
