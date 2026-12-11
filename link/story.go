package main

// 스토리 편집기의 [게임에서 보기] (작업 kind "story"):
// 사이트가 보낸 text · effect 를 <Lethe>/letheide-test/story/ 에 쓰고 story.json 으로 알린다.
// 게임 안 LetheHotEnums(0.7 이상)의 StoryPlay 가 로비에서 바로 튼다. 저장 안 한 내용도 그대로 볼 수 있다.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

func (l *Link) runStory(j *job) {
	var sp struct {
		Title  string          `json:"title"`
		Text   json.RawMessage `json:"text"`
		Effect json.RawMessage `json:"effect"`
	}
	if err := json.Unmarshal(j.Spec, &sp); err != nil || len(sp.Text) == 0 {
		l.jobDone(j, false, []byte("스토리 내용을 못 읽었어요"))
		return
	}
	if _, err := l.installHotEnums(); err != nil {
		l.jobLog(j, fmt.Sprintf("⚠ 게임 플러그인: %v", err)+"\n")
	}
	if v := l.hotEnumsVersion(); !versionAtLeast(v, 0, 7) {
		l.jobDone(j, false, []byte(fmt.Sprintf("게임 플러그인 LetheHotEnums 가 %q 라 게임에서 스토리를 못 틀어요 (0.7.0 이상, 게임 재시작 필요)", v)))
		return
	}
	g := findGame()
	if g == nil {
		l.jobDone(j, false, []byte("게임이 꺼져 있어요 — 게임을 켜고 로비까지 들어간 뒤 다시 눌러 주세요"))
		return
	}
	if why := l.needRestart(g); why != "" {
		l.jobDone(j, false, []byte("게임을 다시 켜야 해요: "+why))
		return
	}
	dir := filepath.Join(l.testDir(), "story")
	os.MkdirAll(dir, 0o755)
	cmd := filepath.Join(l.testDir(), "story.json")
	write := func(name string, b []byte) error { return os.WriteFile(filepath.Join(dir, name), b, 0o644) }
	effect := sp.Effect
	if len(effect) == 0 || string(effect) == "null" {
		effect = []byte(`{"dataList":[]}`)
	}
	if err := write("text.json", sp.Text); err != nil {
		l.jobDone(j, false, []byte("스토리 파일을 못 썼어요: "+err.Error()))
		return
	}
	write("effect.json", effect)
	cb, _ := json.Marshal(map[string]any{"title": sp.Title, "t": time.Now().Unix()})
	if err := os.WriteFile(cmd, cb, 0o644); err != nil {
		l.jobDone(j, false, []byte("명령 파일을 못 썼어요: "+err.Error()))
		return
	}
	// 게임이 받아 가면 story.json 이 사라진다
	for i := 0; i < 20; i++ {
		time.Sleep(500 * time.Millisecond)
		if _, err := os.Stat(cmd); os.IsNotExist(err) {
			l.jobDone(j, true, []byte("게임에 보냈어요 — 로비에 있으면 바로, 전투 중이면 끝난 뒤 틀어요"))
			return
		}
	}
	os.Remove(cmd)
	l.jobDone(j, false, []byte("게임이 명령을 받지 않았어요 — 게임 플러그인이 안 읽혔을 수 있어요 (BepInEx 로그 확인)"))
}
