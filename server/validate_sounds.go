package main

import (
	"bytes"
	"fmt"
	"path"
	"regexp"
	"sort"
	"strings"
)

// 소리 · 스토리 검사:
//   - custom_sounds/Audio.json 이 가리키는 파일이 없거나 wav 가 아님
//   - Modular playcustomsound(<이름>) · 스토리 "voice": "custom:<이름>" 이 Audio.json 에 없음
//   - 스토리 원작 음성 바꿔치기 파일(custom_sounds/Voice/<코드>.wav)이 없음 (정보)
//   - custom_stories/<폴더> 에 meta.json 이 없음 (Lethe 가 건너뜀)
//   - 스토리 bg · cg · video 의 "!custom_<이름>" 이 custom_story_media 에 없음 (그림은 PNG 만, 영상은 mp4·webm)

var playSoundRe = regexp.MustCompile(`(?i)playcustomsound\(\s*([^,)\s]+)`)

func soundStoryProblems(files []parsedFile, soundFiles []string) []Problem {
	probs := []Problem{}
	modOf := func(rel string) string { return strings.SplitN(rel, "/", 2)[0] }
	have := map[string]bool{}
	for _, r := range soundFiles {
		have[strings.ToLower(r)] = true
	}

	// 모드별 등록 이름
	names := map[string]map[string]bool{}
	for _, f := range files {
		if path.Base(f.rel) != "Audio.json" || !strings.Contains(f.rel, "/custom_sounds/") {
			continue
		}
		mod := modOf(f.rel)
		if names[mod] == nil {
			names[mod] = map[string]bool{}
		}
		m, _ := f.data.(map[string]any)
		list, _ := m["sounds"].([]any)
		for _, x := range list {
			o, _ := x.(map[string]any)
			n, _ := o["name"].(string)
			file, _ := o["file"].(string)
			if n == "" {
				continue
			}
			names[mod][n] = true
			l, c := findValue(f.raw, "name", n)
			rel := path.Join(path.Dir(f.rel), strings.ReplaceAll(file, "\\", "/"))
			switch {
			case file == "":
				probs = append(probs, Problem{Path: f.rel, Line: l, Col: c, Severity: "error", Message: fmt.Sprintf("소리 '%s' 에 file 이 없어요", n)})
			case !strings.EqualFold(path.Ext(file), ".wav"):
				probs = append(probs, Problem{Path: f.rel, Line: l, Col: c, Severity: "error", Message: fmt.Sprintf("소리 '%s' 가 wav 가 아니에요 (%s) — Lethe 는 wav 만 읽어요", n, file)})
			case !have[strings.ToLower(rel)]:
				probs = append(probs, Problem{Path: f.rel, Line: l, Col: c, Severity: "error", Message: fmt.Sprintf("소리 '%s' 의 파일 %s 이 없어요", n, file)})
			}
		}
	}
	missing := func(mod, n string) bool { return !names[mod][n] }

	// 스토리 그림·영상: 게임 플러그인은 모든 모드의 custom_story_media/<이름>.png|mp4|webm 을 찾는다
	media := map[string]string{} // 이름 → 확장자들 (".png.mp4" 처럼)
	for _, r := range soundFiles {
		if i := strings.Index(r, "/custom_story_media/"); i >= 0 {
			b := path.Base(r)
			ext := strings.ToLower(path.Ext(b))
			media[strings.TrimSuffix(b, path.Ext(b))] += ext
		}
	}

	stories := map[string]bool{} // 모드/custom_stories/폴더 → meta 있음
	for _, f := range files {
		mod := modOf(f.rel)
		if strings.Contains(f.rel, "/custom_stories/") {
			dir := path.Dir(f.rel)
			if path.Base(path.Dir(dir)) == "custom_stories" {
				stories[dir] = stories[dir] || path.Base(f.rel) == "meta.json"
			}
			if path.Base(f.rel) == "effect.json" {
				m, _ := f.data.(map[string]any)
				list, _ := m["dataList"].([]any)
				for _, x := range list {
					o, _ := x.(map[string]any)
					v, _ := o["voice"].(string)
					if v == "" {
						continue
					}
					l, c := findValue(f.raw, "voice", v)
					if strings.HasPrefix(v, "custom:") {
						if n := strings.TrimPrefix(v, "custom:"); missing(mod, n) {
							probs = append(probs, Problem{Path: f.rel, Line: l, Col: c, Severity: "warning", Message: fmt.Sprintf("목소리 '%s' 가 %s/custom_sounds/Audio.json 에 없어요 — 소리 없이 넘어가요", n, mod)})
						}
					} else if !have[strings.ToLower(mod+"/custom_sounds/Voice/"+v+".wav")] {
						probs = append(probs, Problem{Path: f.rel, Line: l, Col: c, Severity: "info", Message: fmt.Sprintf("목소리 %s 는 원작 음성이에요 (바꿔 넣은 custom_sounds/Voice/%s.wav 없음)", v, v)})
					}
				}
			}
			if path.Base(f.rel) == "effect.json" {
				probs = append(probs, storyMediaProblems(f, media)...)
			}
			continue
		}
		// 스킬 · 패시브 · 버프 스크립트의 playcustomsound
		if !strings.Contains(f.rel, "/custom_limbus_data/") {
			continue
		}
		seen := map[string]bool{}
		for _, m := range playSoundRe.FindAllSubmatch(f.raw, -1) {
			n := string(m[1])
			if seen[n] || !missing(mod, n) {
				continue
			}
			seen[n] = true
			l, c := lineCol(f.raw, int64(bytes.Index(f.raw, m[0])))
			probs = append(probs, Problem{Path: f.rel, Line: l, Col: c, Severity: "warning", Message: fmt.Sprintf("playcustomsound(%s) — '%s' 가 %s/custom_sounds/Audio.json 에 없어요", n, n, mod)})
		}
	}
	var dirs []string
	for d, ok := range stories {
		if !ok {
			dirs = append(dirs, d)
		}
	}
	sort.Strings(dirs)
	for _, d := range dirs {
		probs = append(probs, Problem{Path: d, Severity: "error", Message: "스토리 폴더에 meta.json 이 없어요 — Lethe 가 이 스토리를 건너뛰어요"})
	}
	return probs
}

// storyMediaProblems: effect.json 의 bg · cg · video 에 쓴 "!custom_<이름>" 이 실제로 있는지
func storyMediaProblems(f parsedFile, media map[string]string) []Problem {
	var probs []Problem
	m, _ := f.data.(map[string]any)
	list, _ := m["dataList"].([]any)
	for _, x := range list {
		o, _ := x.(map[string]any)
		for _, k := range []string{"bg", "cg", "video"} {
			v, _ := o[k].(string)
			n := strings.TrimSpace(strings.Split(strings.Split(v, ",")[0], ":")[0])
			if !strings.HasPrefix(n, "!custom_") {
				continue
			}
			name := strings.TrimPrefix(n, "!custom_")
			have := media[name]
			l, c := findValue(f.raw, k, v)
			want, label := ".png", "그림(.png)"
			if k == "video" {
				want, label = ".mp4", "영상(.mp4·.webm)"
			}
			ok := strings.Contains(have, want) || (k == "video" && strings.Contains(have, ".webm"))
			if !ok {
				msg := fmt.Sprintf("%s '%s' — custom_story_media 에 %s %s 이 없어요", k, n, name, label)
				if have != "" {
					msg += fmt.Sprintf(" (있는 것: %s — 게임은 그림은 PNG, 영상은 mp4·webm 만 읽어요)", have)
				}
				probs = append(probs, Problem{Path: f.rel, Line: l, Col: c, Severity: "warning", Message: msg})
			}
		}
	}
	return probs
}
