"""DEM GeoTIFF -> secret/net/dem.bin (gzip JSON, 90 m grid in local game coordinates).
python3 tools/make_dem.py output_hh.tif   (needs rasterio, pyproj, scipy)"""
import base64, gzip, json, math, os, sys, numpy as np, rasterio
from pyproj import Transformer
from scipy import ndimage as nd
G = json.load(open('public/site/terrain.json'))['georef']
S, c, s = G['scale'], math.cos(G['rotRad']), math.sin(G['rotRad'])
ds = rasterio.open(sys.argv[1])
a = nd.gaussian_filter(nd.median_filter(ds.read(1).astype(float), 5), 0.8)  # drop tree / roof bumps
T = Transformer.from_crs(32645, 4326, always_xy=True); F = Transformer.from_crs(4326, 32645, always_xy=True)
def local(E, N):
    de, dn = E - G['G1'][0], N - G['G1'][1]
    px = (c * de + s * dn) / S + G['P1'][0]; py = G['P1'][1] - (-s * de + c * dn) / S
    return (px - G['imgW'] / 2) * S, (py - G['imgH'] / 2) * S
b = ds.bounds; e = 0.002
play = [local(*F.transform(lon, lat)) for lon, lat in ((b.left+e, b.top-e), (b.right-e, b.top-e), (b.right-e, b.bottom+e), (b.left+e, b.bottom+e))]
x0, z0 = min(p[0] for p in play), min(p[1] for p in play)
step = 90
nx = int((max(p[0] for p in play) - x0) / step) + 2; nz = int((max(p[1] for p in play) - z0) / step) + 2
X, Z = np.meshgrid(x0 + step * np.arange(nx), z0 + step * np.arange(nz))
ux = X / S + G['imgW'] / 2 - G['P1'][0]; uy = -(Z / S + G['imgH'] / 2 - G['P1'][1])
lon, lat = T.transform(G['G1'][0] + S * (c * ux - s * uy), G['G1'][1] + S * (s * ux + c * uy))
col, row = (lon - b.left) / ds.res[0] - 0.5, (b.top - lat) / ds.res[1] - 0.5
h = nd.map_coordinates(a, [row, col], order=1, mode='nearest')
data = {'nx': nx, 'nz': nz, 'step': step, 'x0': x0, 'z0': z0, 'play': play,
        'h': base64.b64encode(np.round(h * 10).astype('<i2').tobytes()).decode()}
os.makedirs('secret/net', exist_ok=True)
open('secret/net/dem.bin', 'wb').write(gzip.compress(json.dumps(data).encode(), 9))
print(nx, nz, 'MB', os.path.getsize('secret/net/dem.bin') / 1e6, 'play', np.round(play).tolist())
