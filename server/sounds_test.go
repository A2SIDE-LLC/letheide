package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func pf(rel, src string) parsedFile {
	var v any
	json.Unmarshal([]byte(src), &v)
	return parsedFile{rel, []byte(src), v}
}

func TestSoundStoryProblems(t *testing.T) {
	files := []parsedFile{
		pf("M/custom_sounds/Audio.json", `{"sounds":[{"name":"hi","file":"Sounds/hi.wav"},{"name":"gone","file":"Sounds/gone.wav"},{"name":"mp","file":"Sounds/a.mp3"}]}`),
		pf("M/custom_limbus_data/skill/M.json", `{"list":[{"id":1,"skillData":[{"abilityScriptList":[{"scriptName":"Modular/TIMING:WinDuel/playcustomsound(hi)"},{"scriptName":"Modular/TIMING:WhenUse/playcustomsound(nope,50)"}]}]}]}`),
		pf("M/custom_stories/A/meta.json", `{"id":"A"}`),
		pf("M/custom_stories/A/effect.json", `{"dataList":[{"id":0,"voice":"custom:hi"},{"id":1,"voice":"custom:who"},{"id":2,"voice":"6SV-1"}]}`),
		pf("M/custom_stories/B/text.json", `{"dataList":[]}`),
	}
	got := soundStoryProblems(files, []string{"M/custom_sounds/Audio.json", "M/custom_sounds/Sounds/hi.wav", "M/custom_sounds/Sounds/a.mp3"})
	var msgs []string
	for _, p := range got {
		msgs = append(msgs, p.Severity+" "+p.Message)
	}
	all := strings.Join(msgs, "\n")
	for _, want := range []string{"'gone' 의 파일", "wav 가 아니에요", "playcustomsound(nope)", "'who'", "6SV-1 는 원작 음성", "meta.json 이 없어요"} {
		if !strings.Contains(all, want) {
			t.Errorf("빠짐: %s\n%s", want, all)
		}
	}
	if strings.Contains(all, "playcustomsound(hi)") || strings.Contains(all, "'hi' 가") {
		t.Errorf("있는 소리를 잡음:\n%s", all)
	}
}

func TestStoryMediaProblems(t *testing.T) {
	files := []parsedFile{
		pf("M/custom_stories/A/meta.json", `{"id":"A"}`),
		pf("M/custom_stories/A/effect.json", `{"dataList":[{"id":0,"bg":"!custom_room"},{"id":1,"cg":"!custom_hug:FadeIn"},{"id":2,"video":"!custom_op"},{"id":3,"cg":"S613:FadeIn"}]}`),
	}
	probs := soundStoryProblems(files, []string{"M/custom_story_media/room.png", "M/custom_story_media/hug.jpg", "M/custom_story_media/op.webm"})
	if len(probs) != 1 || !strings.Contains(probs[0].Message, "hug") || !strings.Contains(probs[0].Message, ".jpg") {
		t.Fatalf("hug.jpg 만 문제여야 함: %+v", probs)
	}
}
