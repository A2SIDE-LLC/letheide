package main

// 스토리 편집기의 [게임에서 보기]: 편집 중인 text · effect 를 게임으로 보내 로비에서 바로 튼다 (게임 플러그인 StoryPlay).
// 사이트 모드는 연결 프로그램 작업(kind "story"), 내 PC 모드는 Lethe 폴더에 직접 쓴다.

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

type storyPlayReq struct {
	Title  string          `json:"title"`
	Text   json.RawMessage `json:"text"`
	Effect json.RawMessage `json:"effect"`
}

func registerStoryPlay(h func(string, func(ws *Workspace, w http.ResponseWriter, r *http.Request))) {
	h("POST /api/story/play", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		var req storyPlayReq
		if err := json.NewDecoder(io.LimitReader(r.Body, 8<<20)).Decode(&req); err != nil || len(req.Text) == 0 {
			writeErr(w, 400, errors.New("스토리 내용이 없어요"))
			return
		}
		if ws.Hosted {
			if ws.site == nil || ws.User == nil {
				writeErr(w, 400, errors.New("연결 프로그램을 쓸 수 없어요"))
				return
			}
			j, err := ws.site.queueJob(ws.User, "story", "", req)
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			job, done := ws.site.waitJob(ws.User, j.ID, 25*time.Second)
			if !done {
				writeJSON(w, map[string]any{"ok": true, "msg": "연결 프로그램에 보냈어요 — 아직 답이 없어요"})
				return
			}
			if job.Status != "done" {
				writeErr(w, 400, errors.New(lastLine(job.Log)))
				return
			}
			writeJSON(w, map[string]any{"ok": true, "msg": lastLine(job.Log)})
			return
		}
		if !ws.Ready() {
			writeErr(w, 400, errors.New("Lethe 폴더가 정해지지 않았어요"))
			return
		}
		msg, err := playStoryLocal(ws.LetheDir, req)
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		writeJSON(w, map[string]any{"ok": true, "msg": msg})
	})
}

func playStoryLocal(letheDir string, req storyPlayReq) (string, error) {
	base := filepath.Join(letheDir, "letheide-test")
	dir := filepath.Join(base, "story")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	effect := req.Effect
	if len(effect) == 0 || string(effect) == "null" {
		effect = []byte(`{"dataList":[]}`)
	}
	if err := os.WriteFile(filepath.Join(dir, "text.json"), req.Text, 0o644); err != nil {
		return "", err
	}
	os.WriteFile(filepath.Join(dir, "effect.json"), effect, 0o644)
	cmd := filepath.Join(base, "story.json")
	cb, _ := json.Marshal(map[string]any{"title": req.Title, "t": time.Now().Unix()})
	if err := os.WriteFile(cmd, cb, 0o644); err != nil {
		return "", err
	}
	for i := 0; i < 16; i++ {
		time.Sleep(500 * time.Millisecond)
		if _, err := os.Stat(cmd); os.IsNotExist(err) {
			return "게임에 보냈어요 — 로비에 있으면 바로, 전투 중이면 끝난 뒤 틀어요", nil
		}
	}
	os.Remove(cmd)
	return "", errors.New("게임이 받지 않았어요 — 게임이 켜져 있고 LetheHotEnums 0.7 이상인지 확인해 주세요 (플러그인을 바꿨으면 게임 재시작)")
}

func lastLine(s string) string {
	for len(s) > 0 && (s[len(s)-1] == '\n' || s[len(s)-1] == ' ') {
		s = s[:len(s)-1]
	}
	for i := len(s) - 1; i >= 0; i-- {
		if s[i] == '\n' {
			return s[i+1:]
		}
	}
	return s
}
