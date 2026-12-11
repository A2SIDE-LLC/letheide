package main

// LetheHotEnums: 8 키 새로고침 때 새 버프·키워드·그림·망 색까지 다시 읽게 하는 게임 플러그인 (plugin/LetheHotEnums).
// 연결 프로그램에 넣어 두고, 게임에 없거나 옛 버전이면 BepInEx/plugins 에 깔아 준다.

import (
	_ "embed"
	"fmt"
	"log"
	"os"
	"path/filepath"
)

//go:embed LetheHotEnums.dll
var hotEnumsDLL []byte

func (l *Link) hotEnumsPath() string {
	return filepath.Join(filepath.Dir(l.cfg.LetheDir), "LetheHotEnums.dll")
}

// installHotEnums 는 들고 있는 플러그인이 게임 것보다 새것이면 바꿔 넣는다. 바꿨으면 그 버전을 돌려준다
func (l *Link) installHotEnums() (string, error) {
	want := ""
	if m := hotEnumsAttr.FindSubmatch(hotEnumsDLL); m != nil {
		want = string(m[1])
	}
	have := l.hotEnumsVersion()
	if have != "" && !newerVersion(want, have) {
		return "", nil
	}
	p := l.hotEnumsPath()
	tmp := p + ".new"
	if err := os.WriteFile(tmp, hotEnumsDLL, 0o644); err != nil {
		return "", err
	}
	if err := os.Rename(tmp, p); err != nil {
		os.Remove(tmp)
		return "", fmt.Errorf("게임이 켜져 있어서 못 바꿨어요 — 게임을 끈 뒤 연결 프로그램을 다시 켜 주세요 (%v)", err)
	}
	if have == "" {
		log.Printf("게임 플러그인 LetheHotEnums %s 를 깔았어요 — 게임을 다시 켜면 적용돼요", want)
	} else {
		log.Printf("게임 플러그인 LetheHotEnums %s → %s 로 바꿨어요 — 게임을 다시 켜면 적용돼요", have, want)
	}
	return want, nil
}

// newerVersion: a 가 b 보다 새 버전인가 (x.y.z)
func newerVersion(a, b string) bool {
	ma, mb := semver.FindStringSubmatch(a), semver.FindStringSubmatch(b)
	if ma == nil {
		return false
	}
	if mb == nil {
		return true
	}
	for i := 1; i <= 3; i++ {
		x, y := atoi(ma[i]), atoi(mb[i])
		if x != y {
			return x > y
		}
	}
	return false
}

func atoi(s string) int {
	n := 0
	for _, c := range s {
		n = n*10 + int(c-'0')
	}
	return n
}
