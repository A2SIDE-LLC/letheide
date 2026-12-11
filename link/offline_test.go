package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// 실제 게임 자료가 이 컴에 있을 때만 돈다 (원작 파일은 저장소에 넣지 않는다)
var (
	// LIMBUS_LOCALLOW = the game's AppData/LocalLow folder, LIMBUS_STREAMING = LimbusCompany_Data/StreamingAssets
	testLow       = os.Getenv("LIMBUS_LOCALLOW")
	testStreaming = os.Getenv("LIMBUS_STREAMING")
)

func offlineTestDirs(t *testing.T) (cat, cache, out string) {
	cat = filepath.Join(testLow, "ProjectMoon/LimbusCompany/com.unity.addressables/catalog_S1.bin")
	if _, err := os.Stat(cat); err != nil {
		t.Skip("게임 주소록 없음")
	}
	cache = filepath.Join(testLow, "Unity/ProjectMoon_LimbusCompany")
	out = os.Getenv("OFFLINE_OUT") // 그림을 눈으로 볼 때만 (예: 스크래치 폴더)
	if out == "" {
		out = t.TempDir()
	}
	return
}

func offlineTestLoad(t *testing.T, key, typ, id string) map[string]any {
	cat, cache, out := offlineTestDirs(t)
	start := time.Now()
	b := offlineLoad(cat, cache, testStreaming, out, id, map[string]any{"op": "load", "key": key, "type": typ})
	var r map[string]any
	if err := json.Unmarshal(b, &r); err != nil {
		t.Fatalf("%s: JSON 아님: %s", key, b)
	}
	s := string(b)
	if len(s) > 600 {
		s = s[:600] + "…"
	}
	t.Logf("%s (%v): %s", key, time.Since(start).Round(time.Millisecond), s)
	if r["offline"] != true {
		t.Errorf("%s: offline 표시 없음", key)
	}
	if e, ok := r["error"]; ok {
		t.Fatalf("%s: %v", key, e)
	}
	if p, ok := r["png"].(string); ok {
		if _, err := os.Stat(filepath.Join(out, p)); err != nil {
			t.Errorf("%s: 그림 파일 없음", key)
		}
	}
	return r
}

func TestOfflineSprite(t *testing.T) {
	r := offlineTestLoad(t, "SkillIcon/1060101.png", "UnityEngine.Sprite", "skill")
	if r["type"] != "UnityEngine.Sprite" || r["png"] != "skill.png" || r["size"] != "256×256" {
		t.Errorf("모양이 달라요: %v", r)
	}
}

func TestOfflinePortrait(t *testing.T) {
	r := offlineTestLoad(t, "Unit_Portrait/400009_portrait.png", "UnityEngine.Sprite", "portrait")
	if r["png"] == nil {
		t.Error("그림 없음")
	}
}

func TestOfflineBuf(t *testing.T) {
	r := offlineTestLoad(t, "Assets/Resources_moved/Buf/Laceration.png", "UnityEngine.Sprite", "buf")
	if r["png"] == nil {
		t.Error("그림 없음")
	}
}

func TestOfflinePrefab(t *testing.T) {
	r := offlineTestLoad(t, "SD_Personality/10101_YiSang_BaseAppearance.prefab", "UnityEngine.GameObject", "yisang")
	if r["type"] != "UnityEngine.GameObject" {
		t.Errorf("형식: %v", r["type"])
	}
	if r["format"] != "DXT5Crunched" || r["size"] != "200×472" {
		t.Errorf("첫 스프라이트가 달라요: %v %v", r["format"], r["size"])
	}
	if tr, _ := r["tree"].(string); !strings.Contains(tr, "SpriteRenderer") {
		t.Errorf("트리: %.300s", tr)
	}
	if cs, _ := r["comps"].([]any); len(cs) == 0 {
		t.Error("컴포넌트 없음")
	}
}

func TestOfflineBadOp(t *testing.T) {
	cat, cache, out := offlineTestDirs(t)
	var r map[string]any
	json.Unmarshal(offlineLoad(cat, cache, testStreaming, out, "x", map[string]any{"op": "bundle", "name": "a"}), &r)
	if r["error"] == nil {
		t.Error("다른 op 는 오류여야 해요")
	}
	json.Unmarshal(offlineLoad(cat, cache, testStreaming, out, "x", map[string]any{"op": "load", "key": "없는/이름.png"}), &r)
	if r["error"] == nil {
		t.Error("없는 이름은 오류여야 해요")
	}
}

// 형식별로 주소록에서 하나씩 골라 연다. 글 TextAsset · 바이너리 TextAsset · Material · Texture2D · SpriteAtlas 스프라이트 · ScriptableObject.
// AudioClip 은 이 게임이 FMOD 를 써서 주소록·캐시에 하나도 없다 — 있으면 연다
func TestOfflineKinds(t *testing.T) {
	cat, _, _ := offlineTestDirs(t)
	keys, err := readCatalog(cat)
	if err != nil {
		t.Fatal(err)
	}
	pick := map[string]func(assetKey) bool{
		"text":     func(k assetKey) bool { return k.T == "UnityEngine.TextAsset" && strings.HasSuffix(k.ID, ".json") },
		"binary":   func(k assetKey) bool { return k.T == "UnityEngine.TextAsset" && strings.HasSuffix(k.ID, ".bytes") },
		"audio":    func(k assetKey) bool { return k.T == "UnityEngine.AudioClip" },
		"material": func(k assetKey) bool { return k.T == "UnityEngine.Material" },
		"texture":  func(k assetKey) bool { return k.T == "UnityEngine.Texture2D" },
		"atlas":    func(k assetKey) bool { return k.T == "UnityEngine.U2D.SpriteAtlas" },
		"script":   func(k assetKey) bool { return k.T == "SD.Skin.PersonalitySkillDatabase" },
	}
	seen := map[string]bool{}
	for _, k := range keys {
		if strings.HasPrefix(k.ID, "묶음") {
			continue
		}
		for name, f := range pick {
			if seen[name] || !f(k) {
				continue
			}
			seen[name] = true
			r := offlineTestLoad(t, k.K, k.T, "kind"+name)
			switch name {
			case "text":
				if s, _ := r["text"].(string); s == "" {
					t.Errorf("%s: 글이 없어요", k.K)
				}
			case "binary":
				if r["info"] == nil && r["text"] == nil {
					t.Errorf("%s: 정보 없음", k.K)
				}
			case "audio":
				if s, _ := r["info"].(string); !strings.Contains(s, "Hz") {
					t.Errorf("%s: 소리 정보 없음", k.K)
				}
			case "material":
				if s, _ := r["info"].(string); !strings.HasPrefix(s, "셰이더") {
					t.Errorf("%s: 셰이더 없음", k.K)
				}
			case "texture":
				if r["png"] == nil {
					t.Errorf("%s: 그림 없음", k.K)
				}
			case "script":
				if cs, _ := r["comps"].([]any); len(cs) == 0 {
					t.Errorf("%s: 필드 없음", k.K)
				}
			}
		}
	}
	if !seen["audio"] {
		t.Log("주소록에 AudioClip 이 없어서 소리는 못 봤어요")
	}
}
