# 림버스식 인격 연출 만들기

> 받기: 스크립트 묶음 {SITE}/guides/limbus/limbus-guide-scripts.zip · 그림 가이드는 guide topic=sprite-art

## 핵심: 그림은 적게, 나머지는 이펙트·소리·카메라

원작 르누아르 돈키호테(10315) 묶음을 뜯어 본 결과:

| 항목 | 원작 |
|---|---|
| 기본 동작(대기·이동·맞기·가드·회피) | **각 그림 1장** (대기 숨쉬기만 Spine 별도) |
| 스킬 그림 | S1 5장 · S2 11장 · S3 12장 · S4 5장 |
| 스킬 클립 길이 | S1 0.35초 · S2 0.68초 · S3 0.82초 · S4 0.28초 |
| 같은 묶음의 파티클 시스템 | **349개** (Slash·Hit·Smoke·Wave·SpotLight·Ground 텍스처) |

월몽 이상(TsukiYume)을 만들며 프레임을 24장까지 늘려도 "밋밋하다"가 안 없어졌고, 히트스톱·카메라·화면 어둡게·섬광·잔상·효과음을 넣은 뒤에야 림버스 느낌이 났다. **프레임 추가 노가다를 먼저 제안하지 않는다.**

## 스킬 하나 만드는 순서

1. **핵심 자세 4~6장 그리기** — 그림 가이드. 준비 → (돌진) → 타격 → 마무리. 타격 그림은 머리·옷이 날리게.
2. **모션 넣기** (사이트 모드 폴더 `<Mod>/motion_appearances/<Name>/`)
   - `<Motion>/` 폴더에 PNG + `animation.json` (`frames:[{sprite,t,offset,scale}]`, `duration`, `sfx`). `duration` 이 모션 길이 — 짧으면 맞기 모션이 반복처럼 보인다. 반복 재생은 Idle 만.
   - 핵심 자세는 **오래 멈춰 있고 빨리 바뀐다**: 준비 자세를 길게(0.2~0.4초) 잡고, 타격 그림으로는 한 번에 넘어간다.
   - `S#.json` coins[]: `totalDuration`, `phases`(GiveDamage `time` 은 비율), `hitCheckers:[{"time":1.0}]` (없으면 코인 15% 지점에서 넘어감), `shakes`, `zooms`, `rotates`. 넉백(`sturn.forcePower`)은 0.3 정도로 — 크면 적이 멀리 날아가서 이펙트가 어긋난다.
   - 그림 모션이 좌우 뒤집기를 안 따라가는 문제 → `MotionsFacing` 플러그인(연결 프로그램이 Motions 깔린 게임에 자동 설치).
3. **이펙트(파티클)** — 프레임을 줄인 만큼 여기에 시간을 쓴다.
   - 정의: `vfx/<name>.particle.json` (children[]에 texture·blend·bursts·shape·speed·lifetime·size·colorOverLifetime·order). 텍스처는 이미지 생성 도구로 그린 PNG(`vfx/tex/`).
   - 종류 기준: 준비 때 기 모으기(charge) · 돌진 속도선(speed) · 베기 궤적(arc) · 타격 섬광(hit) · 바닥 착지/충격파(land) · 마무리(finale).
   - 빌드: MCP `build_particles` (연결 프로그램이 켜져 있어야 함, 자기 PC 에 Unity 6000.3.12f1) → `lvfx_<mod>_<appearance>.bundle`.
   - 붙이기: `CharacterVFX.json` props — `prefab`, `do`, `motion`("S3"), `coin`(0부터), `at`(비율), `to`(self/enemy/center), `anchor`, `scale`, `world`, `layer`, `order`. `pos` 는 좌우 뒤집기를 안 따르니 x 는 0 으로 두고 적 기준으로.
4. **효과음** — ElevenLabs 효과음 (각자 키, `ELEVENLABS_API_KEY`). [`sfx_elevenlabs.py`]({SITE}/guides/limbus/scripts/sfx_elevenlabs.py) `<N> [종류…]` → 다듬기(silenceremove, mono 44.1k, peak 0.8) → `animation.json` `sfx:[{t,file,clipIn,duration}]`.
5. **카메라·히트스톱·화면 연출** — `MotionsFlair` 플러그인, `motion_appearances/<Name>/flair.json`:
   - `glow`(외곽 빛 색·두께), `afterimage`(속도 넘으면 잔상), `cues:[{motion,coin,at,dim,dur,flash,hitstop}]`
   - 기준값(TsukiYume S3): 준비에 dim .55, 타격마다 flash .35 + hitstop .06, 마무리 타격 flash .8 + hitstop .14, 끝나면 dim 1.
   - flair.json 은 게임을 켤 때 읽는다 → 고치면 게임 재시작.
   - 카메라 줌·흔들림은 `S#.json` zooms/shakes. 체공 기술은 체공 시간을 충분히(0.35초는 짧았음).
   - 대사·기합 소리는 사이트의 [스킬 보이스] 탭 (guide topic=voice) — 스킬 연출 시작·합 승리 등에 걸 수 있다.
6. **망·칼끝 섬광·베기 궤적처럼 무기를 따라가는 것** — 원작처럼 이펙트를 무기에 붙인다. 모션 스튜디오에서 핵심 자세마다 `weapon.json`(손잡이 a·끝 b 좌표)을 찍고, `flair.json` 의 `"attach"` 에 소품(PNG 폴더·PNG 한 장·파티클 프리팹)과 위치(`along` 0=손잡이 1=끝)를 적는다 (MotionsFlair 1.1 이상, 좌우 뒤집기도 따라감). 플러그인 없이 쓰려면 [무기 감기]로 PNG 프레임에 굽는다. 원작 망(望) 고리는 색만 바꿀 수 있다 (사전의 [망 색], `custom_mang/`).

## 게임에서 확인

- MCP `link_status` → `apply` → `run_test` (`party:[{personality:<ID>,level:60,sync:4}]`, `actions` 로 라운드별 스킬, `shots:"skill"`). 결과 화면·오류를 직접 본다. "올렸어요"로 끝내지 않는다.
- `game_log grep:"Motions"` 로 `[Props] Placed`·`Fired FMOD sound cue` 가 찍히는지, `grep:"Flair"` 로 flair.json 이 읽혔는지.
- `did not contain the name …` 경고 줄줄이는 Motions 가 프리팹을 묶음마다 찾아보며 남기는 것 — 실제 배치 로그가 있으면 무시.
- 인격 ID 가 다른 모드와 겹치면 0라운드에 `UnitDataModel..ctor` 널 오류. 모드 전체에서 ID 중복부터 확인.
- 플러그인 DLL·flair.json 은 게임 재시작, 데이터·번역·custom_sprites 그림은 8 키 (LetheHotEnums 기준, guide topic=reload). run_test 의 restart:"auto" 가 알아서 고른다.

## 원작 참고 자료 꺼내기

[`scan.py`]({SITE}/guides/limbus/scripts/scan.py) `<캐시폴더> <ID>` (게임 캐시 전체 스캔, ~10분) → [`export.py`]({SITE}/guides/limbus/scripts/export.py) 로 스프라이트·클립 길이를 본다. 파티클 텍스처(Fx_T_*)도 같은 묶음에 있으니 이펙트 구성 참고용으로 본다. **원작 리소스는 자기 PC 에서 참고만 하고, 모드에 넣거나 재배포하지 않는다.** (이 사이트도 원작 그림은 올리지 않는다.)
