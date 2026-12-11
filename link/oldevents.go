package main

// LetheOldEvents: 끝난 이벤트 되살리기 게임 플러그인 (plugin/LetheOldEvents).
// 모든 사용자에게 깔지 않는다 — 모드 폴더에 old_catalog · old_subchapters 가 있을 때만 깔고, 없어지면 뺀다.

import (
	_ "embed"
	"encoding/json"
	"log"
	"os"
	"path/filepath"
	"regexp"
)

//go:embed LetheOldEvents.dll
var oldEventsDLL []byte

var oldEventsAttr = regexp.MustCompile(`Lethe Old Events[\x01-\x20](\d+\.\d+\.\d+)`)

func (l *Link) oldEventsPath() string {
	return filepath.Join(filepath.Dir(l.cfg.LetheDir), "LetheOldEvents.dll")
}

// wantOldEvents: 되살릴 옛 이벤트 자료가 모드 폴더에 있는가
func (l *Link) wantOldEvents() bool {
	for _, name := range []string{"old_catalog", "old_subchapters"} {
		if m, _ := filepath.Glob(filepath.Join(l.modsDir(), "*", name)); len(m) > 0 {
			return true
		}
	}
	return false
}

func dllVersion(re *regexp.Regexp, b []byte) string {
	if m := re.FindSubmatch(b); m != nil {
		return string(m[1])
	}
	return ""
}

// installOldEvents 는 필요하면 깔거나 새 버전으로 바꾸고, 필요 없어졌으면 뺀다 (게임이 켜져 있으면 다음 기회에)
func (l *Link) installOldEvents() {
	p := l.oldEventsPath()
	cur, _ := os.ReadFile(p)
	if !l.wantOldEvents() {
		if cur != nil {
			if err := os.Remove(p); err == nil {
				log.Printf("옛 이벤트 자료가 없어서 게임 플러그인 LetheOldEvents 를 뺐어요")
			}
		}
		return
	}
	want, have := dllVersion(oldEventsAttr, oldEventsDLL), dllVersion(oldEventsAttr, cur)
	if cur != nil && !newerVersion(want, have) {
		return
	}
	tmp := p + ".new"
	if err := os.WriteFile(tmp, oldEventsDLL, 0o644); err != nil {
		log.Printf("⚠ 옛 이벤트 플러그인: %v", err)
		return
	}
	if err := os.Rename(tmp, p); err != nil {
		os.Remove(tmp)
		log.Printf("⚠ 옛 이벤트 플러그인: 게임이 켜져 있어서 못 바꿨어요 (%v)", err)
		return
	}
	log.Printf("게임 플러그인 LetheOldEvents %s 를 깔았어요 — 게임을 다시 켜면 적용돼요", want)
}

// oldEventsStatus: 플러그인이 남긴 상태 (게임 업데이트로 기능이 꺼졌는지)
func (l *Link) oldEventsStatus() map[string]any {
	b, err := os.ReadFile(filepath.Join(l.testDir(), "oldevents.json"))
	if err != nil {
		return nil
	}
	var st map[string]any
	if json.Unmarshal(b, &st) != nil {
		return nil
	}
	return st
}
