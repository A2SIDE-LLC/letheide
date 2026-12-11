# scan.py 로 찾은 묶음(__data)에서 SD 스프라이트를 atlas 별로 꺼내기 (참고용 — 재배포 금지)
# 사용: python export.py <__data 경로> <출력폴더>
# 같은 묶음에 공용 atlas(예: 10301_Donquixote_Base_Common)가 섞여 있으니 atlas 이름별 폴더로 나눈다.
import UnityPy, os, sys, warnings
warnings.filterwarnings("ignore")
UnityPy.config.FALLBACK_UNITY_VERSION="2022.3.0f1"
env=UnityPy.load(sys.argv[1]); out=sys.argv[2]
atlas={o.path_id:o.read().m_Name for o in env.objects if o.type.name=="SpriteAtlas"}
for o in env.objects:
    if o.type.name=="Sprite":
        d=o.read(); a=atlas.get(d.m_SpriteAtlas.m_PathID) if d.m_SpriteAtlas else None
        if not a: continue
        dst=os.path.join(out,a); os.makedirs(dst,exist_ok=True)
        d.image.save(os.path.join(dst,d.m_Name.replace(",","_")+".png"))
for o in env.objects:
    if o.type.name=="AnimationClip":
        d=o.read(); print("클립",d.m_Name,round(d.m_MuscleClip.m_StopTime,3),"초")
