# 림버스 게임 다운로드 캐시에서 인격 외형 묶음 찾기 (참고용 — 꺼낸 원작 그림은 재배포 금지)
# 사용: python scan.py <캐시폴더> <찾을 이름, 예: 10315>
#   캐시폴더 예) 윈도우: %USERPROFILE%\AppData\LocalLow\Unity\ProjectMoon_LimbusCompany
#               리눅스(Proton): <compatdata>/pfx/drive_c/users/steamuser/AppData/LocalLow/Unity/ProjectMoon_LimbusCompany
# 필요: pip install UnityPy   (전체 스캔 약 10분)
import UnityPy, os, sys, glob, warnings
warnings.filterwarnings("ignore")
UnityPy.config.FALLBACK_UNITY_VERSION="2022.3.0f1"
C,key=sys.argv[1],sys.argv[2].lower()
fs=glob.glob(os.path.join(C,"*","*","__data"))
for i,f in enumerate(fs):
    try:
        for o in UnityPy.load(f).objects:
            if o.type.name=="AssetBundle":
                hit=[k for k,_ in o.read().m_Container if key in k.lower()]
                if hit: print(f, hit[:5], flush=True)
                break
    except Exception: pass
    if i%500==0: print("진행",i,"/",len(fs),file=sys.stderr,flush=True)
