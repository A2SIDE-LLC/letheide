# 생성 반복으로 색이 번진 그림을 승인 원본 그림의 캐릭터 색 분포로 되돌림 (채널별 히스토그램 맞춤)
# 사용: python colorfix.py <승인원본.png> <고칠.png>...  → <고칠>_cf.png  (초록 #00FF00 배경 기준)
import numpy as np
from PIL import Image
def fg(a):
    g=a[...,1]; return ~((g-np.maximum(a[...,0],a[...,2]))>40)
REF=None
def set_ref(path):
    global REF
    _ref=np.array(Image.open(path).convert("RGB")).astype(np.float32)
    REF=[np.sort(_ref[...,c][fg(_ref)]) for c in range(3)]
def fix(path,out):
    a=np.array(Image.open(path).convert("RGB")).astype(np.float32); m=fg(a); o=a.copy()
    for c in range(3):
        src=a[...,c][m]; q=np.linspace(0,1,257)
        sq=np.quantile(src,q); rq=np.quantile(REF[c],q)
        o[...,c][m]=np.interp(src,sq,rq)
    Image.fromarray(o.clip(0,255).astype(np.uint8)).save(out)
if __name__=="__main__":
    import sys
    set_ref(sys.argv[1])
    for p in sys.argv[2:]: fix(p,p.replace(".png","_cf.png"))

def unred(path):
    """어두운 붉은 기(머리·바지·부츠 갈색 번짐)만 빼서 검정 쪽으로"""
    a=np.array(Image.open(path).convert("RGB")).astype(np.float32); m=fg(a)
    r,g,b=a[...,0],a[...,1],a[...,2]; mx=a.max(-1)
    red=m&(mx<150)&(r>g+6)&(r>b+2)
    w=np.clip((150-mx)/60,0,1)*red           # 밝을수록 덜 손댐(눈·피부 보호)
    gray=(r*0.25+g*0.45+b*0.30)
    tgt=np.dstack([gray+3,gray-1,gray+2])     # 원본 머리색 비율(약간 보랏빛 검정)
    a=a*(1-w[...,None]*0.85)+tgt*(w[...,None]*0.85)
    Image.fromarray(a.clip(0,255).astype(np.uint8)).save(path)
