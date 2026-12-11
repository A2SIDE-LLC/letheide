# 림버스 인격 그림 가이드 (이미지 생성)

> 받기: 예시 그림 {SITE}/guides/limbus/examples/ · 스크립트 묶음 {SITE}/guides/limbus/limbus-guide-scripts.zip · 연출은 guide topic=direction

그림은 참조 이미지를 넣을 수 있는 이미지 생성 도구(GPT 이미지 등)로 그린다. 결과는 매번 직접 열어 확인한다.
**한 장을 비틀거나(warp) 늘려서 프레임을 만들지 않는다** — 칼이 늘어나고 몸이 휜다. 모든 프레임은 그린다.

## 0. 먼저 예시를 본다

`{SITE}/guides/limbus/examples/` (월몽 이상 TsukiYume 제작 때 직접 생성한 그림 — 원작 그림 아님)

| 파일 | 무엇을 보라는 건가 |
|---|---|
| [tsukiyume_character_ref]({SITE}/guides/limbus/examples/tsukiyume_character_ref.webp) | 캐릭터 기준 그림. 매번 참조로 넣는 그림의 예 |
| [tsukiyume_attack_sheet_APPROVED]({SITE}/guides/limbus/examples/tsukiyume_attack_sheet_APPROVED.webp) | 승인된 공격 자세 시트(초록 배경, 칸 간격 넉넉) |
| [tsukiyume_s3_swing_sheet]({SITE}/guides/limbus/examples/tsukiyume_s3_swing_sheet.webp) | 8칸 베기 시트 — 너무 많다. 이 중 4~5장이면 충분 |
| [tsukiyume_card_APPROVED]({SITE}/guides/limbus/examples/tsukiyume_card_APPROVED.webp) | 승인된 카드 그림 |
| [tsukiyume_card_REJECTED_painterly]({SITE}/guides/limbus/examples/tsukiyume_card_REJECTED_painterly.webp) | **반려**: 부드러운 페인팅풍 가챠 일러스트. 원작 카드와 다름 |

원작 그림체 참고는 **자기 게임 캐시에서 직접 꺼내 본다** ([scan.py]({SITE}/guides/limbus/scripts/scan.py) → [export.py]({SITE}/guides/limbus/scripts/export.py), 아래 "원작 참고"). 원작 그림은 참고용이고 재배포·모드에 그대로 넣기는 하지 않는다.
원작 르누아르 돈키호테(10315)를 꺼내 보면: 기본 동작(대기·이동·맞기·가드·회피) 각 1장, 스킬 그림 5~12장, 카드는 굵은 선·딱 끊긴 그림자·거친 질감·강한 림라이트·꽉 찬 구도.

## 1. 원칙 (원작에서 배운 것)

- **기본 동작(Default·Move·Damaged·Guard·Evade)은 1장씩.** 대기 숨쉬기를 24프레임으로 그리지 않는다.
- **스킬은 핵심 자세 4~6장**: 준비(Anticipation) → 타격(Impact) → 마무리(Follow-through) (+ 필요하면 이동/돌진 1장). 사이 프레임은 그리지 않는다 — 이펙트가 덮는다.
- **자세는 과장한다.** 무기는 크게, 실루엣만 보고도 동작이 읽히게. 타격 그림은 팔·무기를 끝까지 뻗는다.
- **속도감은 그림 안에서**: 타격·돌진 그림은 머리카락·코트 자락·술이 진행 반대쪽으로 길게 날리게 그린다. 반투명 잔상·블러는 GPT 에 그리게 하지 말고(초록 배경 크로마키가 깨짐) 나중에 PIL 로 덧붙이거나 이펙트로.
- 이펙트(베기 궤적·섬광·충격파)는 그림에 넣지 않는다 → 별도 파티클 (연출 가이드 참고).

## 2. 매번 지킬 것

1. **참조 그림을 매번 같이 넣는다** (`-i`): 캐릭터 기준 그림 1장 + 무기가 보이는 승인 그림 1장 (+ 자세 참고). 안 넣으면 GPT 가 무기·옷을 매번 다르게 그린다.
2. **무기·옷을 글로도 못박는다.** 모양을 구체적으로("long thin crescent-curved silver blade, small crescent guard, grey tassel at the hilt, ONE navy scabbard at the left hip"). 한 번 정한 무기는 바꾸자고 제안하지 않는다.
3. 시트 공통 문구: `3/4 view facing RIGHT, same size every frame, feet on the same baseline, each figure inside its own cell with wide margins, figures must NOT touch each other, plain solid pure green #00FF00 background, no shadow, no effects, no text`.
4. 칸 배치는 `N columns x M rows grid, read left to right then next row` 로 명시. 프레임 순서를 번호로 하나하나 적는다.
5. 동작 방향을 문장으로 확인시킨다: "swing travels from BEHIND (left) to FRONT (right) and finishes in FRONT". (안 적으면 뒤로 휘두르는 것처럼 읽히는 순서가 나옴)
6. 영어로 쓴다 (승인된 요청은 전부 영어).

## 3. 요청 틀

### 스킬 핵심 자세 시트
```
Sprite sheet: 5 KEY POSES of ONE <skill description> of EXACTLY the character in references 1-2 — copy the outfit precisely: <옷 묘사>. Weapon exactly as in references: <무기 묘사>. Limbus Company battle chibi ~3.3 heads, thick dark outline, flat colors, bold exaggerated poses, big readable silhouette, weapon drawn large. 3/4 view facing RIGHT, same size every frame, feet on the same baseline. Each figure inside its own cell with wide margins, figures must NOT touch each other, plain solid pure green #00FF00 background, no shadow, no effects, no motion lines, no text. 5 columns x 1 row, read left to right.
Pose 1 ANTICIPATION: ...
Pose 2 ...: ...
Pose 3 IMPACT: arm and blade fully extended to the right, hair, coat tails and tassel streaming far back to the left from the speed.
Pose 4 FOLLOW-THROUGH: ...
Pose 5 RECOVER: ...
```
### 기본 동작 1장
```
Single battle sprite of EXACTLY the character in reference 1, <state> pose (e.g. DAMAGED: knocked back, torso bent backward, one eye shut, coat flying forward), same chibi style, 3/4 view facing RIGHT, full body, plain solid pure green #00FF00 background, no shadow, no effects, no text.
```
### 인격 카드 / 정보 화면
자기 게임에서 꺼낸 원작 카드 그림 2~3장 + 캐릭터 기준 그림을 `-i` 로 넣고:
```
NEW identity card illustration matching EXACTLY the art style of the Limbus Company identity cards in references 1-3: crisp Korean webtoon cel-shading, bold confident black ink lines, hard-edged shadow shapes, high contrast, strong colored rim light, gritty halftone / scratchy grunge texture, slightly desaturated colors with one strong accent, intense close-up crop where the character fills the frame, dynamic tilted angle. NOT soft painterly, NOT generic gacha splash art. Character: the same person as reference 4 ...
```

## 4. 뽑은 뒤

- 모션 스튜디오에 프레임 PNG 를 넣고 사이트에서 미리 본 뒤, 연출(이펙트·소리·카메라)은 guide topic=direction 순서대로.

- 결과를 Read 로 열어 본다: 무기 모양 같나, 칸끼리 닿았나, 방향 맞나, 칼집이 두 개 생기지 않았나.
- 시트 → 프레임: [`sheet2frames.py`]({SITE}/guides/limbus/scripts/sheet2frames.py) `<시트> <행수> <출력폴더> <기준프레임>` — 초록 크로마키·분리·발 기준 정렬. 캐릭터끼리 닿았으면 사이에 초록 띠를 칠하고 다시 나눈다.
- 재생성을 거듭하면 색이 붉게 번진다 → [`colorfix.py`]({SITE}/guides/limbus/scripts/colorfix.py) `<승인원본> <고칠그림…>`.
- 같은 시트를 `-c` 로 여러 번 고치는 것보다, 참조를 다시 넣고 새로 그리는 게 무기 일관성이 낫다.
- 스크립트 필요 패키지: pillow numpy scipy (원작 꺼내기는 UnityPy)

## 원작 참고

`python scripts/scan.py <캐시폴더> <인격ID>` 로 묶음을 찾고 `python scripts/export.py <__data> <출력폴더>` 로 atlas 별 스프라이트와 클립 길이를 본다. 같은 묶음에 공용 atlas 가 섞여 있으니 폴더별로 구분해서 볼 것. **꺼낸 원작 그림은 자기 PC 에서 참고만 하고 모드에 넣거나 재배포하지 않는다.**
