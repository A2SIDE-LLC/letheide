<p align="center"><img src="brand/lockup-dark.svg" alt="Lethe IDE" width="420"></p>

[English](README.md) · 한국어

> 비공식 팬 도구예요. Project Moon, Lethe 개발진과 관계없어요. 원작 리소스는 들어 있지 않아요.

림버스 컴퍼니 모드 프레임워크 **Lethe** 로 모드를 만드는 편집기예요.
인격·스킬·버프 데이터, 번역 글, 움직이는 그림(모션), 이펙트, 전투 맵, 스토리까지 한 화면에서 고칠 수 있어요. 유니티는 없어도 돼요. 파티클 이펙트를 구울 때만 필요해요.

쓰는 방법은 두 가지예요. 내 PC 에서 `letheide` 를 실행하면 브라우저에 편집기가 뜨고, 게임 폴더의 모드를 바로 고쳐요. 사이트에서 쓸 때는 디스코드로 로그인해요. 모드는 서버에 저장되고, PC 에 켜 둔 연결 프로그램이 게임 폴더로 옮겨 줘요. 사람마다 자기 AI 를 붙일 수 있는 MCP 주소도 받아요.

---

## 처음이라면

편집기 첫 화면의 **[처음이에요]** 카드에서 튜토리얼을 시작하세요. `Tutorial` 이라는 연습용 모드를 만들어 처음부터 끝까지 직접 따라 해 봐요.

| 장 | 하는 일 |
|---|---|
| 0장 준비 | 게임 데이터 올리기, 화면 둘러보기 |
| 1장 원작 인격 복제 | 사전에서 인격을 찾아 통째로 가져오고 이름·칭호 바꾸기 |
| 2장 스킬 | 위력·코인·효과·설명 글 고치기 |
| 3장 버프·패시브 | 새 버프 만들기, 패시브 발동 조건 |
| 4장 검사·게임에서 확인 | 오류 검사, 게임에 적용, 실제 전투로 시험 |
| 5장 움직이는 그림 | PNG 프레임으로 대기·스킬 동작, 타임라인 |
| 6장 이펙트 | 소품 그림, 파티클, 빛·잔상 연출 |
| 7장 전투 무대 | 맵, 전투(인카운터), 적 배치 |
| 8장 이야기 | 대사 장면, 전투 중 대사, 챕터 |
| 9장 마무리 | AI 연결, ZIP 내보내기 |

- 단계마다 해야 할 곳이 화면에 반짝여요. 대부분은 직접 해 보면 저절로 [완료] 표시가 붙어요.
- 연습용 그림(마네킹, 벽·바닥, 불꽃)은 버튼 하나로 넣을 수 있어요. 원작 그림은 쓰지 않아요.
- 안내 창은 머리를 끌어서 옮길 수 있어요. 한 번 누르면 접히고, 두 번 누르면 원래 자리로 돌아가요.
- 다 끝낸 뒤 다시 보고 싶으면 목차의 **[처음부터 다시 보기]** 를 누르세요. 아예 새 모드로 해 보려면 **[새 모드로 다시 하기]** 를 누르면 돼요.
- 아래 상태줄의 **[튜토리얼]** 버튼으로 언제든 켜고 끌 수 있어요.

## 쉬움 · 전문가

데이터 파일을 열면 위에 [쉬움]·[전문가] 버튼이 있어요. 한쪽에서 고치면 다른 쪽에도 그대로 보여요.

[쉬움] 은 JSON 을 몰라도 되는 화면이에요. 스킬은 카드 모양, 효과는 블록 모양으로 보여요. 숫자를 바꾸고 목록에서 고르면 돼요.

[전문가] 는 Monaco 편집기로 JSON 을 직접 고치는 화면이에요.

- `Ctrl+Space` 자동완성. 한국어 이름으로도 찾아요.
- ID 옆에 이름이 보이고, 마우스를 올리면 설명과 스크립트 사용 예가 나와요.
- `F12` 는 커서에 있는 값을 사전에서 찾아요.

## 주요 화면

| 화면 | 하는 일 |
|---|---|
| 사전 | 게임 데이터(`dumpedData`)에서 인격·스킬·패시브·버프·E.G.O·적·외형·스크립트를 ID 나 한국어 이름으로 찾아요. **내 모드로 복제** 를 누르면 원작 항목을 모드로 가져와요. 인격이면 딸린 스킬·패시브·한국어 글까지 같이 와요. |
| 검사 | JSON 문법 오류, 어디에도 없는 ID, 겹치는 ID, 게임이 못 읽는 PNG, 폴더 이름 규칙 등을 줄 번호와 함께 알려 줘요. |
| 모션 스튜디오 | PNG 를 끌어다 놓으면 프레임이 돼요. 무대에서 위치를 맞추고, 타임라인에 소리·이동·피해·줌·흔들림을 얹어요. 전투 미리보기로 대충 어떻게 보일지 확인할 수 있어요. |
| 이펙트 | 스킬 중에 띄울 소품 그림, 파티클, 빛·잔상·번쩍임·멈춤 연출. |
| 스토리 | 대사 장면을 만들고 목소리를 붙여요. 전투 시작·끝에 대사를 넣거나 챕터로 엮을 수 있어요. |
| 게임에 적용 · 게임 시험 | 바뀐 파일을 게임 폴더에 넣고, 게임을 켜서 전투와 스킬 사용까지 자동으로 돌려 본 뒤 오류와 화면을 모아 와요. |
| ZIP 내보내기 | 모드 폴더를 통째로 묶어요. |

파일을 덮어쓰거나 지우면 원래 파일이 설정 폴더(`~/.config/letheide`, 윈도우는 `%AppData%\letheide`)의 `history/`, `trash/` 에 남아요. 실수로 지워도 되찾을 수 있어요.

화면 언어는 한국어·영어·일본어·중국어·스페인어·러시아어를 지원해요.

---

## 내 PC 에서 쓰기

```
letheide                  # 브라우저에 편집기가 떠요 (http://127.0.0.1:4380)
letheide --lethe <폴더>    # Lethe 폴더를 직접 지정. 게임 폴더나 BepInEx 폴더를 줘도 알아서 찾아요
letheide --port 4381      # 포트 바꾸기
letheide --no-open        # 브라우저를 띄우지 않기
```

윈도우에서는 `letheide.exe` 를 아무 데나 두고 실행하면 돼요. Steam 기본 경로(C~G 드라이브)에서 Lethe 를 찾고, 못 찾으면 첫 화면에서 폴더를 고르라고 물어봐요.

사전을 쓰려면 게임 데이터가 있어야 해요. Lethe 를 깐 게임을 한 번 실행하면 `BepInEx/plugins/Lethe/dumpedData` 가 생겨요.

## 사이트에서 쓰기 (사용자)

1. 디스코드로 로그인해요. 이름과 프로필 사진만 받아요.
2. 게임 데이터를 올려요. `dumpedData` 폴더를 zip 으로 묶어 올리면 돼요. 같은 게임 버전이면 다른 사람이 올린 색인을 같이 써서 금방 끝나요.
3. 상태줄 **계정 · MCP** 에서 연결 프로그램(`letheide-link`)을 받아 PC 에서 실행해요. 처음 실행할 때 MCP 주소를 붙여 넣으면 그다음부터는 알아서 붙어요.
4. 이제 사이트에서 고친 모드가 게임 폴더(`BepInEx/plugins/Lethe/mods`)로 계속 옮겨져요.

연결 프로그램이 하는 일:

- 사이트의 내 모드를 게임 폴더로 동기화해요. 자기가 넣은 파일만 고치거나 지우고, 게임 폴더에서 직접 손댄 파일은 `letheide-link-backup/` 으로 옮겨 둔 다음 덮어써요.
- 게임 데이터가 바뀌면(게임 업데이트 등) 자동으로 다시 올려요. 끄려면 `--no-dump`.
- 사이트의 [게임 시험] 요청을 받아 PC 의 게임을 켜고 시험해요.
- 파티클을 구울 때 PC 의 유니티를 `-batchmode` 로 돌려요(아래 참고).

### AI 연결 (MCP)

계정마다 비밀 주소 `https://<도메인>/mcp/<토큰>` 이 나와요. Claude 같은 AI 에 이 주소를 MCP 서버로 넣으면, AI 가 내 모드를 직접 읽고 고치고 게임에서 시험까지 해요.

- 주소 자체가 비밀번호예요. 남에게 보여 주지 마세요. 새어 나갔다면 **계정 · MCP** 에서 [새 주소] 를 누르세요. 예전 주소는 바로 막혀요.
- 도구: `guide`, `list_mods`, `create_mod`, `list_files`, `read_file`, `write_file`, `write_files`, `write_file_base64`, `delete_file`, `search_data`, `get_vanilla`, `import_vanilla`, `validate`, `data_shape`, `script_info`, `apply`, `run_test`, `test_result`, `game_log`, `game_control`, `link_status`, `build_particles`, `job_status`
- AI 가 한 일은 편집기 [AI 활동] 에서 볼 수 있어요.

### 파티클 이펙트 굽기

캐릭터 폴더의 `vfx/<이름>.particle.json` 을 만들고 **이 캐릭터 파티클 빌드** 를 누르면, PC 의 유니티가 파티클을 `lvfx_<모드>_<캐릭터>.bundle` 로 구워 사이트에 올리고, 동기화로 게임에 들어가요. `CharacterVFX.json` 에서 `"prefab": "<이름>"` 으로 써요.

- 유니티는 게임과 같은 버전이어야 해요(지금 6000.3.12f1). Windows Build Support 도 같이 깔아야 해요. `letheide-link --install-unity` 가 Unity Hub 로 깔아 줘요.
- 유니티 로그인(무료 라이선스)은 한 번 직접 해야 해요.
- 첫 빌드는 패키지를 받느라 3~10분, 그다음부터는 1분 안팎이에요.
- 편집기 미리보기는 근사치예요. 셰이더 그래프로 만든 특수 셰이더는 아직 안 돼요.

---

## 직접 빌드하기

필요한 것: Go 1.27 이상, Node.js(npm), .NET SDK 6 이상, Lethe 를 깐 게임 폴더.

```
(cd web && npm install)
LIMBUS_DIR="/path/to/Limbus Company" ./tools/build.sh
```

`dist/` 에 이렇게 나와요.

| 파일 | 내용 |
|---|---|
| `letheide`, `letheide.exe` | 편집기 겸 사이트 서버. 화면이 안에 들어 있어요 |
| `letheide-link`, `letheide-link.exe` | 사용자 PC 용 연결 프로그램 |

.NET 이 있으면 게임 플러그인(`plugin/`, `plugins/`)도 빌드해서 연결 프로그램에 넣어요. 게임 DLL 을 참조하므로 Lethe 를 깐 게임 폴더를 `LIMBUS_DIR` 로 알려 주세요. 연결 프로그램(`link/`)은 이 플러그인 DLL 들이 있어야 빌드돼요.

화면만 고칠 때는 `cd web && npm run dev` 로 띄우면 빨라요. 화면은 서버 바이너리에 들어가기 때문에, 바꾼 걸 서버에 반영하려면 다시 빌드하고 서버를 재시작해야 해요.

### 시험

```
./tools/smoke.sh                     # 서버 API + 화면 단위 시험. 성공 여부는 종료 코드로 판단
node tools/i18n-keys.cjs             # 화면 글 목록 갱신
node tools/i18n-check.cjs en         # 언어별 빠진 번역 확인 (ja zh es ru 도 같이)
```

`smoke.sh` 는 4391, 4392 포트를 써요. 게임 데이터가 있으면 그걸 연결해서 더 많이 확인해요(경로는 스크립트 위쪽 `REAL=`). 연결 프로그램의 원작 자료 시험은 `LIMBUS_LOCALLOW`(게임의 AppData/LocalLow), `LIMBUS_STREAMING`(StreamingAssets)이 있을 때만 돌아요.

## 사이트 운영하기

```
DISCORD_CLIENT_ID=… DISCORD_CLIENT_SECRET=… \
  letheide serve --data /srv/letheide --addr 127.0.0.1:4380 --public-url https://<도메인>
```

- 디스코드 개발자 페이지의 OAuth2 Redirect 에 `https://<도메인>/auth/callback` 을 넣어요.
- 앞에 HTTPS 리버스 프록시(nginx, Caddy 등)가 있어야 해요.
- 연결 프로그램을 내려받게 하려면 `dist/letheide-link{,.exe}` 를 `<data>/downloads/` 에 두세요.
- 한 사람당 모드 폴더는 300MB 까지예요.
- `--dev-login` 은 디스코드 없이 `/auth/dev?name=…` 로 들어가는 시험용이에요. 바깥에 연 서버에서는 절대 켜지 마세요.
- 리버스 프록시의 접근 로그에는 MCP 주소(토큰 포함)가 그대로 남아요. 로그를 남과 나누지 마세요.


## 폴더 구조

```
server/   Go 서버. 파일 API(모드 폴더 밖은 막음), 사전 색인, 검사, PNG 변환, 데이터 모양 추론,
          사이트 모드(로그인·사용자·MCP), 게임 시험 중계
web/      React + Monaco 화면
  src/blocks/    쉬움 모드 블록 화면
  src/motion/    모션 스튜디오 (Motions 플러그인 규칙을 옮긴 model.ts)
  src/locales/   번역 (keys.json + 언어별 파일)
  src/Tutorial.tsx  튜토리얼
link/     연결 프로그램 (Go). link/unity/ 는 파티클을 굽는 유니티 프로젝트 틀
plugin/   게임 쪽 보조 플러그인 LetheHotEnums, LetheOldEvents (C#)
plugins/  Motions 보조 플러그인 MotionsFacing, MotionsFlair (C#)
tools/    빌드·시험·번역 도구
brand/    로고
```

## 지켜야 할 것

- 원작 리소스(캐릭터 그림, 배경, UI)는 이 저장소에 넣지 않아요. 편집기도 원작 그림을 뽑아내거나 다시 그리지 않고 이름과 색만 보여 줘요.
- 연습용 그림과 예시 그림은 직접 만든 것이에요.

## 참고한 것

- Lethe 문서: https://docs.lethelc.site
- LEAGUE-OF-NINE/motions (MIT): `Motions/*.cs`, `schema/schema.json` 의 모션 규칙 (`third_party/motions/LICENSE`)

## 라이선스

[GNU AGPL-3.0](LICENSE) 에 [연결 예외](LICENSE-EXCEPTION.md)를 붙였어요.

- 누구나 쓰고, 고치고, 다시 배포할 수 있어요.
- 고친 판을 배포하거나 **웹 서비스로 돌리면** 그 소스 전체를 같은 라이선스로 공개해야 해요.
- 연결 예외: 게임, BepInEx, Lethe, Motions, Unity 와 연결해서 돌리는 건 허락해요. 그쪽 소스까지 공개할 필요는 없어요.
- Lethe IDE 이름과 로고(`brand/`)는 AGPL 대상이 아니에요. A2SIDE LLC 가 모든 권리를 가져요. 고친 판을 배포할 때는 다른 이름과 로고를 써야 해요.
- 원작 상표와 관계는 [NOTICE.md](NOTICE.md) 를 보세요.

---

<p align="center">
  <sub>Developed by</sub><br>
  <a href="https://a2side.com"><img src="brand/a2side.png" alt="A2SIDE" width="200"></a>
</p>
