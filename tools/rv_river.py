import numpy as np
from PIL import Image
from scipy import ndimage as nd
Image.MAX_IMAGE_PIXELS=None
im=Image.open('/mnt/project-files/uploads/hearth/006ca80d-7d64-4b54-ab2d-9e809704752a').convert('RGB')
F=4
sm=np.asarray(im.resize((8000//F, round(4787/F)), Image.BOX)).astype(float)
sm=nd.uniform_filter(sm,(5,5,1))
R,G,B=sm[...,0],sm[...,1],sm[...,2]
I=(R+G+B)/3
cand=(I>70)&(I<175)&(G>=R-4)&(G-B>-7)&(G-B<35)&(R-B<30)&(sm.max(2)-sm.min(2)<40)&(sm.min(2)<235)
np.save('/tmp/rv/cand.npy',cand)
out=np.zeros(cand.shape+(3,),np.uint8); out[...,:]=(sm*0.5).astype(np.uint8); out[cand]=[255,60,60]
Image.fromarray(out).resize((1600,957)).save('/tmp/rv/cand.png')
# keep the river: open with a 24 m disk (drops ponds / fields), the biggest piece, then close small gaps (boats, the label)
def disk(r):
    y,x=np.ogrid[-r:r+1,-r:r+1]; return x*x+y*y<=r*r
op=nd.binary_opening(cand, disk(8))
lab,n=nd.label(op); sz=nd.sum(op,lab,range(1,n+1)); riv=lab==(1+np.argmax(sz))
riv=nd.binary_dilation(riv, disk(8)) & cand   # back to the bank line
riv=nd.binary_closing(riv, disk(4))
riv=nd.binary_fill_holes(riv)
lab,n=nd.label(riv); sz=nd.sum(riv,lab,range(1,n+1)); riv=lab==(1+np.argmax(sz))
np.save('/tmp/rv/river4.npy',riv)
out=np.zeros(riv.shape+(3,),np.uint8); out[...,:]=(sm*0.6).astype(np.uint8); out[riv]=(out[riv]*0.4+np.array([255,60,60])*0.6).astype(np.uint8)
Image.fromarray(out).resize((1600,957)).save('/tmp/rv/river.png')
print(riv.mean())
