# 이미지 생성 시트 → 프레임: 초록(#00FF00) 크로마키·분리·크기 맞춤·발 중심 정렬
# 사용: python sheet2frames.py <시트.png> <행수> <출력폴더> <기준프레임.png> [frame|row]
#   기준프레임 = 이미 쓰고 있는 프레임 한 장(캔버스 크기·캐릭터 키를 맞출 기준)
# 필요: pillow numpy scipy
from PIL import Image
import numpy as np, os
from scipy import ndimage
RH=W=H=FX=None
def set_ref(path):
    global RH,W,H,FX
    REF=Image.open(path); RB=REF.getbbox(); RH=RB[3]-RB[1]; W,H=REF.size; FX=W//2
def split(path,rows):
    im=np.array(Image.open(path).convert("RGB")).astype(np.float32)
    r,g,b=im[...,0],im[...,1],im[...,2]
    alpha=np.clip(1-((g-np.maximum(r,b))-40)/80,0,1); g2=np.minimum(g,np.maximum(r,b)+10)
    rgba=np.dstack([r,g2,b,alpha*255]).clip(0,255).astype(np.uint8); mask=alpha>0.1
    lab,n=ndimage.label(ndimage.binary_dilation(mask,iterations=2)); s=ndimage.sum(mask,lab,range(1,n+1))
    objs=[(ndimage.find_objects((lab==k).astype(int))[0],k) for k in [i+1 for i,v in enumerate(s) if v>3000]]
    rh=im.shape[0]/rows; objs.sort(key=lambda t:(int(t[0][0].stop/rh-0.01),t[0][1].start))
    out=[]
    for sl,k in objs:
        a=rgba[sl].copy(); a[...,3]=np.where(lab[sl]==k,a[...,3],0); out.append((int(sl[0].stop/rh-0.01),Image.fromarray(a,"RGBA")))
    return out
def feet(im):
    a=np.array(im)[...,3]>128; h=a.shape[0]; xs=np.where(a[int(h*0.9):].any(0))[0]; return (xs[0]+xs[-1])/2
def build(path,rows,outdir,mode="row",refidx=None):
    """mode=frame: 프레임마다 키 맞춤 / row: 행마다 최대키 기준 / ref: 행마다 refidx 프레임 키 기준"""
    fr=split(path,rows); os.makedirs(outdir,exist_ok=True); res=[]
    for i,(row,c) in enumerate(fr):
        if mode=="frame": sc=RH/c.height
        elif mode=="row": sc=RH/max(x.height for rr,x in fr if rr==row)
        else: sc=RH/fr[refidx[row]][1].height
        c=c.resize((round(c.width*sc),round(c.height*sc)),Image.LANCZOS)
        cv=Image.new("RGBA",(W,H),(0,0,0,0)); cv.alpha_composite(c,(int(round(FX-feet(c))),H-c.height))
        cv.save(f"{outdir}/f_{i+1:02d}.png"); res.append(cv)
    return res
def gif(frames,times,dur,path):
    bb=[f.getbbox() for f in frames]; bb=(min(b[0] for b in bb)-30,min(b[1] for b in bb)-20,max(b[2] for b in bb)+30,H)
    g=[Image.alpha_composite(Image.new("RGBA",(bb[2]-bb[0],bb[3]-bb[1]),(38,30,30,255)),f.crop(bb)) for f in frames]
    g[0].save(path,save_all=True,append_images=g[1:],duration=[int((b-a)*1000) for a,b in zip(times,times[1:]+[dur])],loop=0)

if __name__=="__main__":
    import sys
    set_ref(sys.argv[4]); fr=build(sys.argv[1],int(sys.argv[2]),sys.argv[3],sys.argv[5] if len(sys.argv)>5 else "row")
    print(len(fr),"프레임 →",sys.argv[3])
