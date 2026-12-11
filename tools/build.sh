#!/usr/bin/env bash
# 화면 빌드 → Go 바이너리(리눅스·윈도우) 를 dist/ 에
set -euo pipefail
cd "$(dirname "$0")/.."
(cd web && npm run -s build >/dev/null)
mkdir -p dist
(cd server && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o ../dist/letheide .)
(cd server && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o ../dist/letheide.exe .)
# 게임 플러그인은 연결 프로그램에 들어간다 (dotnet 과 LIMBUS_DIR 필요)
if command -v dotnet >/dev/null; then
  (cd plugin/LetheHotEnums && dotnet build -c Release -o Release >/dev/null) && cp plugin/LetheHotEnums/Release/LetheHotEnums.dll link/
  (cd plugin/LetheOldEvents && dotnet build -c Release -o Release >/dev/null) && cp plugin/LetheOldEvents/Release/LetheOldEvents.dll link/
  # Motions 보조 플러그인
  for p in MotionsFacing MotionsFlair; do (cd plugins/$p && dotnet build -c Release -o Release >/dev/null) && cp plugins/$p/Release/$p.dll link/; done
fi
# 에셋 보기 번역 사전(link/viewer-locales.json)을 locales 에서 다시 만든다
node tools/i18n-keys.cjs >/dev/null
(cd link && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o ../dist/letheide-link .)
(cd link && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o ../dist/letheide-link.exe .)
ls -la dist
