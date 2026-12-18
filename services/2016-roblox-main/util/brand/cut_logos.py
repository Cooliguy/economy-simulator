from PIL import Image
import numpy as np, os
# Regenerates public/img/brand/* and public/favicon.ico from the artwork in public/img/brand/source/.
# Usage (from services/2016-roblox-main):  pip install pillow numpy  &&  python3 util/brand/cut_logos.py
# The crop boxes below match the current 1344x756 artwork; adjust them if the source images change.
HERE=os.path.dirname(os.path.abspath(__file__))
ROOT=os.path.normpath(os.path.join(HERE,'..','..'))
A=os.path.join(ROOT,'public/img/brand/source/logo-main.jpg')
B=os.path.join(ROOT,'public/img/brand/source/logo-seasonal.jpg')
OUT=os.path.join(ROOT,'public/img/brand')
os.makedirs(OUT,exist_ok=True)
imA=np.asarray(Image.open(A).convert('RGB')).astype(float)
imB=np.asarray(Image.open(B).convert('RGB')).astype(float)

def cutout(im, box, bg_box=None):
    x0,y0,x1,y1=box
    c=im[y0:y1,x0:x1]
    ref=im[bg_box[1]:bg_box[3],bg_box[0]:bg_box[2]] if bg_box else c
    border=np.concatenate([ref[:3].reshape(-1,3),ref[-3:].reshape(-1,3),ref[:,:3].reshape(-1,3),ref[:,-3:].reshape(-1,3)])
    bg=np.median(border,axis=0)
    d=np.abs(c-bg).max(axis=2)
    a=np.clip((d-9)/50.0,0,1)
    with np.errstate(divide='ignore',invalid='ignore'):
        rgb=bg+(c-bg)/np.maximum(a,1e-3)[...,None]
    rgb=np.clip(np.nan_to_num(rgb),0,255)
    out=np.dstack([rgb,a*255]).astype(np.uint8)
    img=Image.fromarray(out,'RGBA')
    bb=img.getchannel('A').point(lambda v:255 if v>8 else 0).getbbox()
    return img.crop(bb)

def square(img, size):
    w,h=img.size; s=max(w,h)
    canvas=Image.new('RGBA',(s,s),(0,0,0,0)); canvas.paste(img,((s-w)//2,(s-h)//2))
    return canvas.resize((size,size),Image.LANCZOS)

def fit_h(img,h):
    w=round(img.size[0]*h/img.size[1]); return img.resize((w,h),Image.LANCZOS)

# --- main logo
icon=cutout(imA,(190,228,458,530))
line1=cutout(imA,(486,300,1153,378))
line2=cutout(imA,(486,379,784,456))
def wordmark(l1,l2,gap=10):
    w=max(l1.size[0],l2.size[0]); h=l1.size[1]+gap+l2.size[1]
    c=Image.new('RGBA',(w,h),(0,0,0,0)); c.paste(l1,(0,0)); c.paste(l2,(0,l1.size[1]+gap)); return c
def horizontal(ic,wm,gap=40):
    ic=fit_h(ic, round(wm.size[1]*1.9)) if False else ic
    h=max(ic.size[1],wm.size[1]); w=ic.size[0]+gap+wm.size[0]
    c=Image.new('RGBA',(w,h),(0,0,0,0)); c.paste(ic,(0,(h-ic.size[1])//2)); c.paste(wm,(ic.size[0]+gap,(h-wm.size[1])//2)); return c
wm=wordmark(line1,line2)
fit_h(wm,120).save(f'{OUT}/wordmark.png',optimize=True)
square(icon,256).save(f'{OUT}/icon.png',optimize=True)
fit_h(horizontal(icon,wm),240).save(f'{OUT}/logo.png',optimize=True)

# favicons from the main icon
sq=square(icon,512)
sq.save(f'{OUT}/icon-512.png',optimize=True)
sq.resize((180,180),Image.LANCZOS).save(f'{OUT}/apple-touch-icon.png',optimize=True)
sq.resize((32,32),Image.LANCZOS).save(f'{OUT}/favicon-32.png',optimize=True)
sq.save(os.path.join(ROOT,'public/favicon.ico'),sizes=[(16,16),(32,32),(48,48)])

# --- seasonal
seasons={'halloween':((0,0),(100,87,300,300),(299,126,564,267)),
         'winter':((672,0),(779,85,967,299),(971,126,1236,267)),
         'spring':((0,378),(109,472,294,677),(299,504,564,645)),
         'summer':((672,378),(780,472,967,677),(971,504,1236,645))}
accents={}
for name,((qx,qy),ibox,tbox) in seasons.items():
    q=(qx+8,qy+55,qx+664,qy+370)
    sic=cutout(imB,ibox,q)
    stx=cutout(imB,tbox,q)
    square(sic,256).save(f'{OUT}/icon-{name}.png',optimize=True)
    fit_h(horizontal(sic,stx,30),240).save(f'{OUT}/logo-{name}.png',optimize=True)
    # accent = mean colour of opaque pixels in the bottom third of the text (": REDUX")
    arr=np.asarray(stx).astype(float); bottom=arr[int(arr.shape[0]*0.7):]
    px=bottom[...,:3][bottom[...,3]>235]
    sat=px.max(axis=1)-px.min(axis=1)
    acc=px[sat>=np.percentile(sat,70)].mean(axis=0); accents[name]=acc
    # header wordmark: main layout, ": REDUX" line tinted with the season accent
    l2=np.asarray(line2).astype(float).copy()
    lum=l2[...,:3].max(axis=2,keepdims=True)
    lum=lum/np.percentile(lum[l2[...,3:]>235],90)
    l2[...,:3]=np.clip(acc*np.clip(lum,0,1.05),0,255)
    fit_h(wordmark(line1,Image.fromarray(l2.astype(np.uint8),'RGBA')),120).save(f'{OUT}/wordmark-{name}.png',optimize=True)
print({k:v.round().tolist() for k,v in accents.items()})
for f in sorted(os.listdir(OUT)):
    if f.endswith('.png'): print(f, Image.open(os.path.join(OUT,f)).size)
