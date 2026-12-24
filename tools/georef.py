import math
# Two control points in afilwtp.jpg (full-res pixel, y down) -> UTM 45N
P1 = (1802.0, 4630.0); G1 = (755024.05, 2538200.64)
P2 = (6375.0, 2005.0); G2 = (755935.03, 2538741.40)
W, H = 8000, 4787
pu = (P2[0]-P1[0], -(P2[1]-P1[1]))
gu = (G2[0]-G1[0], G2[1]-G1[1])
S = math.hypot(*gu)/math.hypot(*pu)
TH = math.atan2(gu[1], gu[0]) - math.atan2(pu[1], pu[0])
def pix_to_utm(px, py):
    ux, uy = px-P1[0], -(py-P1[1])
    c, s = math.cos(TH), math.sin(TH)
    return (G1[0] + S*(c*ux - s*uy), G1[1] + S*(s*ux + c*uy))
def utm_to_pix(E, N):
    dx, dy = (E-G1[0])/S, (N-G1[1])/S
    c, s = math.cos(-TH), math.sin(-TH)
    ux, uy = c*dx - s*dy, s*dx + c*dy
    return (P1[0]+ux, P1[1]-uy)
# local game frame: x = right (east-ish), z = down (south-ish), origin = image centre, metres
def pix_to_local(px, py): return ((px-W/2)*S, (py-H/2)*S)
def local_to_pix(x, z): return (x/S+W/2, z/S+H/2)
if __name__ == '__main__':
    print('scale m/px', S, 'rot deg', math.degrees(TH))
    print('size m', W*S, H*S)
    for p in [(0,0),(W,0),(0,H),(W,H),(W/2,H/2)]: print(p, pix_to_utm(*p))
