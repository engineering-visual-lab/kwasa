import math
# Two control points in the river image (afilwtp 1.jpg, full-res px, y down) -> UTM 45N (ring centres of the markers)
P1 = (819.91, 2657.69); G1 = (755024.05, 2538200.64)
P2 = (4753.67, 393.03); G2 = (757941.78, 2539936.70)
W, H = 8000, 4787
pu = (P2[0]-P1[0], -(P2[1]-P1[1])); gu = (G2[0]-G1[0], G2[1]-G1[1])
S = math.hypot(*gu)/math.hypot(*pu)
TH = math.atan2(gu[1], gu[0]) - math.atan2(pu[1], pu[0])
def pix_to_utm(px, py):
    ux, uy = px-P1[0], -(py-P1[1]); c, s = math.cos(TH), math.sin(TH)
    return (G1[0] + S*(c*ux - s*uy), G1[1] + S*(s*ux + c*uy))
def utm_to_pix(E, N):
    dx, dy = (E-G1[0])/S, (N-G1[1])/S; c, s = math.cos(-TH), math.sin(-TH)
    ux, uy = c*dx - s*dy, s*dx + c*dy
    return (P1[0]+ux, P1[1]-uy)
if __name__ == '__main__':
    print('scale', S, 'rot deg', math.degrees(TH))
