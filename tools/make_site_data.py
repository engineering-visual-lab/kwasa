import sys, json, math, random
import numpy as np
from PIL import Image
from scipy import ndimage as nd
sys.path.insert(0, '/home/user/tools')
from georef import S, W, H
Image.MAX_IMAGE_PIXELS = None
OUT = sys.argv[1]
random.seed(7)
full = Image.open('/mnt/user-data/uploads/2be0d66e-afilwtp.jpg').convert('RGB')
# --- satellite drape: 2 x 2 tiles of a 6000 px wide copy ---
TW = 6000; TH_ = round(H * TW / W)
small = full.resize((TW, TH_), Image.LANCZOS)
tiles = []
for j in range(2):
    for i in range(2):
        x0, x1 = i * TW // 2, (i + 1) * TW // 2
        y0, y1 = j * TH_ // 2, (j + 1) * TH_ // 2
        name = f'sat_{i}{j}.jpg'
        small.crop((x0, y0, x1, y1)).save(f'{OUT}/{name}', quality=84, optimize=True, progressive=True)
        tiles.append(dict(file=name, u0=x0 / TW, u1=x1 / TW, v0=y0 / TH_, v1=y1 / TH_))
small.resize((1024, round(1024 * H / W)), Image.LANCZOS).save(f'{OUT}/sat_map.jpg', quality=80)
thumb = np.asarray(full.resize((1600, 957))).astype(float)   # 1 thumb px ~ 1.0046 m
T = W / 1600.0
def t2l(tx, ty):  # thumb px -> local metres
    return ((tx * T - W / 2) * S, (ty * T - H / 2) * S)
river = np.load('/tmp/work/river1600.npy')
ROADS = {
  'highway': [(185,0),(215,100),(255,190),(300,280),(350,370),(400,440),(450,520),(480,585),(520,650),(560,715),(610,780),(680,850),(740,920),(770,957)],
  'leftroad': [(115,0),(150,120),(190,230),(215,330),(225,450),(225,560),(215,680),(190,800),(150,957)],
  'millroad': [(560,640),(600,600),(650,560),(700,510),(750,460),(800,425),(850,385),(880,345)],
  'southroad': [(465,565),(440,620),(415,690),(400,760),(392,850),(385,957)],
}
RAIL = [(130,0),(180,100),(235,215),(290,330),(345,430),(410,560),(470,690),(530,800),(610,957)]
def seg_dist(px, py, poly):
    best = 1e9
    for (ax, ay), (bx, by) in zip(poly, poly[1:]):
        dx, dy = bx - ax, by - ay; L2 = dx*dx + dy*dy
        t = max(0, min(1, ((px-ax)*dx + (py-ay)*dy) / L2)) if L2 else 0
        best = min(best, math.hypot(px - ax - t*dx, py - ay - t*dy))
    return best
LABELS = [(175,460,52,78),(185,465,220,245),(700,940,238,260),(880,1075,258,280),(555,725,608,632),(735,915,598,622),(545,675,702,725),
          (790,910,776,800),(1340,1445,812,835),(350,665,912,945),(1265,1575,390,418),(1530,1600,0,45),(0,55,0,18),(1165,1295,35,62),(1280,1380,40,120),(1305,1330,895,920)]
def in_label(x, y, pad=4):
    return any(a-pad <= x <= b+pad and c-pad <= y <= d+pad for a, b, c, d in LABELS)
def veg(x, y, r=3):
    x, y = int(x), int(y)
    p = thumb[max(0,y-r):y+r+1, max(0,x-r):x+r+1].reshape(-1, 3)
    if len(p) == 0: return False
    R, G, B = p.mean(0)
    return G >= R - 2 and (R + G + B) / 3 < 125
# --- houses ---
raw = json.load(open('/tmp/work/houses_raw.json'))
houses = []
for (fx, fy, L, Wd, ang, kind, area) in raw:
    tx, ty = fx / 5, fy / 5
    if in_label(tx, ty): continue
    if min(seg_dist(tx, ty, p) for p in ROADS.values()) < 8 or seg_dist(tx, ty, RAIL) < 7: continue
    if river[min(956, int(ty)), min(1599, int(tx))]: continue
    x, z = t2l(tx, ty)
    dx, dy = math.cos(ang), math.sin(ang)
    yaw = math.atan2(dx, dy)
    if area < 60: v = 'tin' if kind == 'red' or random.random() < 0.5 else 'semi'
    elif area < 140: v = 'brick2'
    else: v = 'brick3'
    houses.append(dict(x=round(x, 2), z=round(z, 2), yaw=round(yaw, 3), v=v, seed=random.randint(0, 999)))
# --- roadside trees ---
KINDS = [8, 0, 3, 15, 16, 11, 4, 8, 0, 3]   # koroi, broadleaf, oak, krishnachura, debdaru, coconut, vase
trees = []
def far_from_houses(tx, ty):
    x, z = t2l(tx, ty)
    return all(math.hypot(h['x'] - x, h['z'] - z) > 7 for h in houses)
for name, poly in ROADS.items():
    for (ax, ay), (bx, by) in zip(poly, poly[1:]):
        L = math.hypot(bx - ax, by - ay); ux, uy = (bx - ax) / L, (by - ay) / L
        nx_, ny_ = -uy, ux
        s = random.uniform(0, 6)
        while s < L:
            for side in (-1, 1):
                off = side * random.uniform(7, 10)
                tx = ax + ux * s + nx_ * off; ty = ay + uy * s + ny_ * off
                if not (2 < tx < 1598 and 2 < ty < 955): continue
                if in_label(tx, ty, 0) or river[int(ty), int(tx)]: continue
                if min(seg_dist(tx, ty, p) for p in ROADS.values()) < 6 or seg_dist(tx, ty, RAIL) < 6: continue
                if not veg(tx, ty) or not far_from_houses(tx, ty): continue
                x, z = t2l(tx, ty)
                k = random.choice(KINDS)
                sc = random.uniform(0.75, 1.05) if k in (11, 15, 16) else random.uniform(0.45, 0.7)
                trees.append(dict(x=round(x, 2), z=round(z, 2), k=k, s=round(sc, 2), r=round(random.uniform(0, 6.283), 2)))
            s += random.uniform(11, 17)
roads_local = {k: [list(map(lambda v: round(v, 2), t2l(*p))) for p in v] for k, v in ROADS.items()}
json.dump(dict(tiles=tiles, houses=houses, trees=trees, roads=roads_local), open(f'{OUT}/site.json', 'w'))
print('houses', len(houses), 'trees', len(trees))
