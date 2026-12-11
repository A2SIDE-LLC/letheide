#!/usr/bin/env bash
# 서버를 시험용 Lethe 폴더로 띄워 API 를 확인한다. 판정은 종료코드.
set -uo pipefail
cd "$(dirname "$0")/.."
BIN=${BIN:-dist/letheide}
PORT=${PORT:-4391}
REAL="${LETHE_DIR:-${LIMBUS_DIR:-/nonexistent}/BepInEx/plugins/Lethe}"
T=$(mktemp -d "${TMPDIR:-/tmp}/letheide-smoke.XXXX")
trap 'kill $PID ${SPID:-} 2>/dev/null; [ -n "${KEEP:-}" ] && echo "남김: $T" || rm -rf "$T"' EXIT
mkdir -p "$T/mods"
[ -d "$REAL/dumpedData" ] && ln -s "$REAL/dumpedData" "$T/dumpedData"
[ -d "$REAL/ModTemplate" ] && ln -s "$REAL/ModTemplate" "$T/ModTemplate"
XDG_CONFIG_HOME="$T/cfg" "$BIN" --no-open --lethe "$T" --port $PORT >"$T/log" 2>&1 &
PID=$!
fail=0
ok() { echo "PASS $1"; }
no() { echo "FAIL $1"; fail=1; }
U="http://127.0.0.1:$PORT"
for i in $(seq 1 40); do curl -sf "$U/api/state" >/dev/null && break; sleep 0.25; done
curl -sf "$U/api/state" | grep -q '"ready":true' && ok state || no state
curl -sf -X POST "$U/api/mods" -d '{"Name":"Smoke","Template":true}' | grep -q ok && ok newmod || no newmod
# 깨진 JSON → 한국어 오류와 줄 번호
printf '{\n  "list": [\n    { "id": 1 }\n    { "id": 2 }\n  ]\n}\n' | curl -sf -X PUT --data-binary @- "$U/api/file?path=Smoke/custom_limbus_data/skill/x.json" >/dev/null
curl -sf "$U/api/validate?mod=Smoke" | grep -q '"line":4' && ok validate-syntax || no validate-syntax
# 다른 모드 zip 가져오기: 깊은 경로에서 모드 폴더를 찾고 dll · 원작 번들은 뺀다
python3 -I - "$T/imp.zip" <<'PY'
import sys, zipfile
z = zipfile.ZipFile(sys.argv[1], 'w')
z.writestr('BepInEx/plugins/X.dll', 'MZ')
z.writestr('BepInEx/plugins/Lethe/mods/Imp/custom_stories/A/text.json', '{}')
z.writestr('BepInEx/plugins/Lethe/mods/Imp/archived_bundles/a.bundle', 'UnityFS')
z.close()
PY
R=$(curl -sf -X POST --data-binary @"$T/imp.zip" "$U/api/mods/import?name=imp")
echo "$R" | grep -q '"name":"Imp"' && [ -f "$T/mods/Imp/custom_stories/A/text.json" ] && [ ! -e "$T/mods/Imp/archived_bundles" ] && ok import-zip || no import-zip
# 팔레트 PNG → 변환
python3 -I -c "
from PIL import Image; Image.new('RGBA',(8,8),(255,0,0,255)).convert('P').save('$T/p.png')" 2>/dev/null
if [ -f "$T/p.png" ]; then
  curl -sf -X PUT --data-binary @"$T/p.png" "$U/api/file?path=Smoke/motion_appearances/Guy/motions/Idle/a.png" | grep -q converted && ok png-convert || no png-convert
fi
# 모션 이름 규칙
curl -sf -X POST "$U/api/mkdir?path=Smoke/motion_appearances/BadAppearance" >/dev/null
curl -sf "$U/api/validate?mod=Smoke" | grep -q "Appearance" && ok appearance-name || no appearance-name
# 경로 탈출 막기
code=$(curl -s -o /dev/null -w '%{http_code}' -X PUT --data-binary x "$U/api/file?path=../escape.txt")
[ "$code" = 400 ] && [ ! -e "$T/escape.txt" ] && ok traversal || no traversal
if [ -L "$T/dumpedData" ]; then
  for i in $(seq 1 60); do curl -sf --compressed "$U/api/index" -o "$T/ix.json" && break; sleep 0.5; done
  python3 -I -c "
import json,sys; d=json.load(open('$T/ix.json'))['index']
assert len(d['kinds']['skill'])>1000 and len(d['kinds']['personality'])>50
assert d['keyKind'].get('defenseSkillIDList')=='skill' and d['keyKind'].get('scriptName')=='script'
assert 'panicType' not in d['keyKind']
" && ok index || no index
  curl -sf "$U/api/shape?folder=personality" | grep -q attributeList && ok shape || no shape
  curl -sf "$U/api/hints?folder=skill" | grep -q "\"/list/skillData/defType\"" && ok hints || no hints
else
  echo "SKIP index (dumpedData 없음)"
fi

# ── 사이트 모드: 로그인·CSRF·격리·덤프 올리기·MCP
SP=$((PORT+1)); S="http://127.0.0.1:$SP"
"$BIN" serve --data "$T/site" --addr 127.0.0.1:$SP --public-url "$S" --dev-login >"$T/slog" 2>&1 &
SPID=$!
for i in $(seq 1 40); do curl -sf "$S/api/site" >/dev/null && break; sleep 0.25; done
curl -s -c "$T/a" -o /dev/null "$S/auth/dev?name=a"; curl -s -c "$T/b" -o /dev/null "$S/auth/dev?name=b"
code=$(curl -s -o /dev/null -w '%{http_code}' "$S/api/state"); [ "$code" = 401 ] && ok site-auth || no site-auth
code=$(curl -s -b "$T/a" -o /dev/null -w '%{http_code}' -X POST "$S/api/mods" -d '{"Name":"A"}'); [ "$code" = 403 ] && ok site-csrf || no site-csrf
curl -sf -b "$T/a" -H 'X-Lethe: 1' -X POST "$S/api/mods" -d '{"Name":"A"}' | grep -q ok && ok site-newmod || no site-newmod
curl -s -b "$T/b" "$S/api/state" | grep -q '"mods":\[\]' && ok site-isolation || no site-isolation
curl -s -b "$T/a" "$S/api/state" | grep -q token && no site-token-leak || ok site-token-leak
MCP=$(curl -s -b "$T/a" "$S/api/site" | python3 -I -c 'import sys,json;print(json.load(sys.stdin)["user"]["mcpUrl"])')
mc() { curl -s -X POST "$MCP" -H 'Content-Type: application/json' -d "$1"; }
mc '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}' | grep -q '"protocolVersion":"2025-06-18"' && ok mcp-init || no mcp-init
mc '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | grep -q import_vanilla && ok mcp-tools || no mcp-tools
mc '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"write_file","arguments":{"path":"A/custom_limbus_data/skill/x.json","content":"{\"list\":["}}}' | grep -q '"isError":true' && ok mcp-reject-broken || no mcp-reject-broken
mc '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"read_file","arguments":{"path":"../b/mods"}}}' | grep -q '"isError":true' && ok mcp-traversal || no mcp-traversal
# 인자 이름을 틀리면 조용히 넘어가지 않고 알려 준다 / 여러 파일 한 번에
mc '{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"read_file","arguments":{"file":"A/x.json"}}}' | grep -q '없는 인자' && ok mcp-bad-arg || no mcp-bad-arg
mc '{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"write_files","arguments":{"files":[{"path":"A/notes/a.txt","content":"a"},{"path":"A/notes/b.png","data":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg=="}]}}}' | grep -q 'A/notes/b.png' && ok mcp-write-files || no mcp-write-files
# 공개 가이드: 연출·그림 (예시 그림·스크립트는 사이트에서 받기, 링크는 사이트 주소로)
mc '{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"guide","arguments":{"topic":"sprite-art"}}}' | grep -q "$S/guides/limbus/examples/tsukiyume_card_APPROVED.webp" && ok mcp-guide-art || no mcp-guide-art
curl -s -o /dev/null -w '%{http_code}' "$S/guides/limbus/limbus-guide-scripts.zip" | grep -q 200 && ok guide-download || no guide-download
if [ -d "$REAL/dumpedData/limbus_data" ]; then
  (cd "$REAL" && zip -qr "$T/dump.zip" dumpedData/limbus_data dumpedData/limbus_locale/KR)
  curl -sf -b "$T/a" -H 'X-Lethe: 1' --data-binary @"$T/dump.zip" "$S/api/dump-upload" | grep -q ok && ok site-dump || no site-dump
  r=""
  for i in $(seq 1 40); do
    r=$(mc '{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"import_vanilla","arguments":{"mod":"A","kind":"personality","id":"10101"}}}')
    echo "$r" | grep -q '색인' || break; sleep 0.5
  done
  echo "$r" | grep -q "skill/A.json: .*1010101" && ok mcp-import || { no mcp-import; echo "$r" | head -c 400; }
  mc '{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"validate","arguments":{"mod":"A"}}}' | grep -q '문제 없음' && ok mcp-validate || no mcp-validate
fi
# ── 연결 프로그램: 동기화(내 파일은 안 건드림)·사이트 삭제 반영·빌드 작업 왕복
LBIN=${LBIN:-dist/letheide-link}
if [ -x "$LBIN" ]; then
  mkdir -p "$T/game/mods" && echo mine > "$T/game/mods/mine.txt"
  curl -sf -b "$T/a" -H 'X-Lethe: 1' -X PUT --data-binary '{"duration":1}' "$S/api/file?path=A/motion_appearances/G/vfx/p.particle.json" >/dev/null
  LETHEIDE_LINK_HOME="$T/lh" timeout 30 "$LBIN" --once --no-dump --lethe "$T/game" "$MCP" >"$T/llog" 2>&1
  [ -f "$T/game/mods/A/motion_appearances/G/vfx/p.particle.json" ] && [ -f "$T/game/mods/mine.txt" ] && ok link-sync || no link-sync
  curl -sf -b "$T/a" -H 'X-Lethe: 1' -X POST "$S/api/trash?path=A/motion_appearances/G/vfx/p.particle.json" >/dev/null
  # [게임에 적용] 전에는 게임 쪽이 그대로여야 한다
  LETHEIDE_LINK_HOME="$T/lh" timeout 30 "$LBIN" --once --no-dump --lethe "$T/game" "$MCP" >>"$T/llog" 2>&1
  [ -f "$T/game/mods/A/motion_appearances/G/vfx/p.particle.json" ] && ok link-hold || no link-hold
  curl -sf -b "$T/a" -H 'X-Lethe: 1' -X POST "$S/api/apply" -d '{"mod":"A"}' | grep -q '"ok":true' && ok site-apply || no site-apply
  LETHEIDE_LINK_HOME="$T/lh" timeout 30 "$LBIN" --once --no-dump --lethe "$T/game" "$MCP" >>"$T/llog" 2>&1
  [ ! -e "$T/game/mods/A/motion_appearances/G/vfx/p.particle.json" ] && [ -f "$T/game/mods/mine.txt" ] && ok link-delete || no link-delete
  curl -sf -b "$T/a" -H 'X-Lethe: 1' -X PUT --data-binary '{"duration":1}' "$S/api/file?path=A/motion_appearances/G/vfx/p.particle.json" >/dev/null
  TOK=${MCP##*/}
  jid=$(curl -sf -b "$T/a" -H 'X-Lethe: 1' -X POST "$S/api/vfx/build" -d '{"dir":"A/motion_appearances/G"}' | python3 -I -c 'import sys,json;print(json.load(sys.stdin)["id"])')
  got=$(curl -sf "$S/link/$TOK/jobs/next" | python3 -I -c 'import sys,json;j=json.load(sys.stdin);print(j["id"], len(j["spec"]["prefabs"]))')
  printf 'BUNDLE' | curl -sf -X POST --data-binary @- "$S/link/$TOK/jobs/$jid/done?ok=1" >/dev/null
  [ "$got" = "$jid 1" ] && curl -sf -b "$T/a" "$S/api/link" | grep -q '"status":"done"' && \
    [ "$(curl -sf -b "$T/a" "$S/api/file?path=A/motion_appearances/G/lvfx_a_g.bundle")" = BUNDLE ] && ok link-job || no link-job
else
  echo "SKIP link ($LBIN 없음)"
fi
(cd web && npx -s vitest run >/dev/null 2>&1) && ok web-unit || no web-unit
# 번역: 새 한국어 문구가 생기면 node tools/i18n-keys.cjs 후 locales/<언어>.json 에 채운다
(node tools/i18n-keys.cjs >/dev/null && for l in en ja zh es ru; do node tools/i18n-check.cjs $l >/dev/null || exit 1; done) && ok i18n || no i18n
exit $fail
