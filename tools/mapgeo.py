import numpy as np, sys
sys.path.insert(0,'/home/user/tools')
import georef as g0
# landmarks: Google map screenshot px  ->  first site image (afilwtp.jpg) 1600-px thumb px
L = [((703,100),(183,62)), ((1272,262),(890,265)), ((1155,543),(746,610)), ((1200,688),(803,788)), ((1500,93),(1175,52)), ((1127,248),(713,248))]
A=[];b=[]
for (mx,my),(tx,ty) in L:
    A.append([mx,-my,1,0]); b.append(tx)
    A.append([my,mx,0,1]); b.append(ty)
sol,res,_,_=np.linalg.lstsq(np.array(A,float),np.array(b,float),rcond=None)
a,bb,c,d=sol
def m2t(mx,my): return (a*mx-bb*my+c, bb*mx+a*my+d)
def m2local(mx,my):
    tx,ty=m2t(mx,my); return g0.pix_to_local(tx*5,ty*5)
if __name__=='__main__':
    print('scale m/mappx', np.hypot(a,bb)*5*g0.S, 'rot deg', np.degrees(np.arctan2(bb,a)))
    for (m,t) in L:
        p=m2t(*m); print(m, t, 'resid m', round(np.hypot(p[0]-t[0],p[1]-t[1])*5*g0.S,1))
