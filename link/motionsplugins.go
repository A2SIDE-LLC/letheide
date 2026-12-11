package main

// Motions 를 쓰는 사람에게 같이 깔아 주는 작은 플러그인 (소스는 plugins/MotionsFacing, plugins/MotionsFlair):
//   MotionsFacing — 그림 모션이 게임의 좌우 뒤집기를 따라가게
//   MotionsFlair  — 캐릭터 폴더의 flair.json 으로 배경 어둡게·번쩍임·타격 정지·외곽광·잔상
// Motions 가 없으면 아무것도 안 깐다 (둘 다 Motions 에 붙어 돈다).

import (
	_ "embed"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"regexp"
)

//go:embed MotionsFacing.dll
var motionsFacingDLL []byte

//go:embed MotionsFlair.dll
var motionsFlairDLL []byte

var motionsAddons = []struct {
	name string
	dll  []byte
}{
	{"MotionsFacing", motionsFacingDLL},
	{"MotionsFlair", motionsFlairDLL},
}

func addonVersion(name string, b []byte) string {
	if m := regexp.MustCompile(regexp.QuoteMeta(name) + `[\x01-\x20](\d+\.\d+\.\d+)`).FindSubmatch(b); m != nil {
		return string(m[1])
	}
	return ""
}

func (l *Link) hasMotions() bool {
	dir := filepath.Dir(l.cfg.LetheDir)
	for _, n := range []string{"motions.dll", "Motions.dll", "Motions/motions.dll", "Motions/Motions.dll"} {
		if _, err := os.Stat(filepath.Join(dir, n)); err == nil {
			return true
		}
	}
	return false
}

// installMotionsAddons 는 Motions 가 깔린 게임에 두 플러그인을 깔거나 새 버전으로 바꾼다. 바꾼 이름들을 돌려준다
func (l *Link) installMotionsAddons() ([]string, error) {
	if !l.hasMotions() {
		return nil, nil
	}
	var done []string
	for _, a := range motionsAddons {
		p := filepath.Join(filepath.Dir(l.cfg.LetheDir), a.name+".dll")
		want := addonVersion(a.name, a.dll)
		have := ""
		if b, err := os.ReadFile(p); err == nil {
			have = addonVersion(a.name, b)
			if have == "" {
				have = "0.0.0"
			}
		}
		if have != "" && !newerVersion(want, have) {
			continue
		}
		tmp := p + ".new"
		if err := os.WriteFile(tmp, a.dll, 0o644); err != nil {
			return done, err
		}
		if err := os.Rename(tmp, p); err != nil {
			os.Remove(tmp)
			return done, fmt.Errorf("%s: 게임이 켜져 있어서 못 바꿨어요 — 게임을 끈 뒤 연결 프로그램을 다시 켜 주세요 (%v)", a.name, err)
		}
		if have == "" {
			log.Printf("Motions 보조 플러그인 %s %s 를 깔았어요 — 게임을 다시 켜면 적용돼요", a.name, want)
		} else {
			log.Printf("Motions 보조 플러그인 %s %s → %s 로 바꿨어요 — 게임을 다시 켜면 적용돼요", a.name, have, want)
		}
		done = append(done, a.name)
	}
	return done, nil
}
