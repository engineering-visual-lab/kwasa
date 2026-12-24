import numpy as np, json, sys
from PIL import Image
from scipy import ndimage as nd
Image.MAX_IMAGE_PIXELS=None
im=Image.open('/mnt/project-files/uploads/hearth/006ca80d-7d64-4b54-ab2d-9e809704752a').convert('RGB')
a=np.asarray(im)
white=(a.min(2)>246)
C=10
h,w=white.shape
wc=white[:h//C*C,:w//C*C].reshape(h//C,C,w//C,C).mean((1,3))>0.9
lab,n=nd.label(wc); sz=nd.sum(wc,lab,range(1,n+1))
keep=np.isin(lab, 1+np.nonzero(sz>=400)[0])
play=~keep
lab2,n2=nd.label(play); sz2=nd.sum(play,lab2,range(1,n2+1)); play=lab2==(1+np.argmax(sz2))
# small white labels inside the imagery were already dropped (size < 400 cells)
np.save('/tmp/rv/play10.npy',play)
print(play.shape, play.mean(), n, sorted(sz)[-12:])
Image.fromarray((play*255).astype(np.uint8)).save('/tmp/rv/play10.png')
