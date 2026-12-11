package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"letheide-link/unityfs"
)

const testSDBundle = "sd_p1_assets_all_a634a3f251ec118d611850286c0b0046.bundle"

func TestOfflineBundles(t *testing.T) {
	cat, cache, _ := offlineTestDirs(t)
	start := time.Now()
	var r struct {
		Bundles []struct {
			Name, ID string
			Size     int64
			Have     bool
			Assets   int
		}
	}
	if err := json.Unmarshal(offlineBundles(cat, cache, testStreaming), &r); err != nil {
		t.Fatal(err)
	}
	t.Logf("번들 %d개 (%v)", len(r.Bundles), time.Since(start))
	have, sd, fm := 0, false, false
	for _, b := range r.Bundles {
		if b.Have {
			have++
		}
		if b.ID == testSDBundle && b.Have && b.Size > 0 && b.Assets > 0 {
			sd = true
		}
		if strings.HasPrefix(b.Name, "fmodtitle_s1_0_assets_all_") && b.Have {
			fm = true
		}
	}
	if len(r.Bundles) < 1000 || have < 1000 || !sd || !fm {
		t.Errorf("번들 %d · 있음 %d · sd %v · fmod %v", len(r.Bundles), have, sd, fm)
	}
}

func TestOfflineBundleObject(t *testing.T) {
	cat, cache, out := offlineTestDirs(t)
	start := time.Now()
	var r struct {
		Name    string
		Error   string
		Objects []struct{ PID, File, Type, Name, Path string }
	}
	json.Unmarshal(offlineBundle(cat, cache, testStreaming, testSDBundle), &r)
	t.Logf("객체 %d개 (%v)", len(r.Objects), time.Since(start))
	if r.Error != "" || len(r.Objects) == 0 || r.Objects[0].Path == "" {
		t.Fatalf("%s %d", r.Error, len(r.Objects))
	}
	var prefab, mesh *struct{ PID, File, Type, Name, Path string }
	for i, o := range r.Objects {
		if strings.HasSuffix(o.Path, "10101_YiSang_BaseAppearance.prefab") && o.Type == "GameObject" {
			prefab = &r.Objects[i]
		}
		if o.Type == "Mesh" && mesh == nil {
			mesh = &r.Objects[i]
		}
	}
	if prefab == nil || mesh == nil {
		t.Fatal("프리팹·메시가 목록에 없어요")
	}
	var g map[string]any
	json.Unmarshal(offlineObject(cat, cache, testStreaming, out, "bobj", testSDBundle, prefab.File, prefab.PID), &g)
	if g["error"] != nil || g["png"] == nil || g["glb"] == nil || g["dump"] == nil {
		t.Fatalf("프리팹: %v %v %v %v", g["error"], g["png"], g["glbError"], g["dumpError"])
	}
	var m map[string]any
	json.Unmarshal(offlineObject(cat, cache, testStreaming, out, "bmesh", testSDBundle, mesh.File, mesh.PID), &m)
	if m["glb"] == nil {
		t.Fatalf("메시 %s: %v", mesh.Name, m["glbError"])
	}
	gb, _ := os.ReadFile(filepath.Join(out, m["glb"].(string)))
	if sum, err := unityfs.CheckGLB(gb); err != nil {
		t.Error(err)
	} else {
		t.Logf("메시 %s: %v / %s", mesh.Name, m["glbInfo"], sum)
	}
	json.Unmarshal(offlineObject(cat, cache, testStreaming, out, "bx", testSDBundle, "", "12345"), &m)
	if m["error"] == nil {
		t.Error("없는 객체는 오류여야 해요")
	}
}

func TestOfflineOpenFile(t *testing.T) {
	cat, cache, out := offlineTestDirs(t)
	m, _ := filepath.Glob(filepath.Join(testStreaming, "aa", "*", "scriptableobject_*.bundle"))
	if len(m) == 0 {
		t.Skip("게임 폴더 번들 없음")
	}
	tok, err := offlineOpenFile(m[0])
	if err != nil {
		t.Fatal(err)
	}
	if _, err := offlineOpenFile("offline.go"); err == nil {
		t.Error("UnityFS 가 아닌 파일은 오류여야 해요")
	}
	var r struct {
		Error   string
		Objects []struct{ PID, File, Type, Name, Path string }
	}
	json.Unmarshal(offlineBundle(cat, cache, testStreaming, tok), &r)
	if r.Error != "" || len(r.Objects) == 0 {
		t.Fatalf("%s", r.Error)
	}
	o := r.Objects[0]
	var x map[string]any
	json.Unmarshal(offlineObject(cat, cache, testStreaming, out, "ofile", tok, o.File, o.PID), &x)
	if x["error"] != nil || x["dump"] == nil {
		t.Fatalf("%v %v", x["error"], x["dumpError"])
	}
	t.Logf("%s %s → %v", o.Type, o.Name, x["type"])
}

// 덤프 모양: GameObject 는 components{"경로|형식": 필드}, PPtr 는 {pptr, file, pid}, 큰 바이트는 "<N바이트>"
func TestOfflineDumpAndGLB(t *testing.T) {
	cat, cache, out := offlineTestDirs(t)
	cases := []struct{ key, id string }{
		{"SD_Personality/10101_YiSang_BaseAppearance.prefab", "gyisang"}, // SkinnedMeshRenderer
		{"Map/BattleMapPreset_Ab_AztecCalendar.prefab", "gmap"},          // MeshFilter + 내장 Plane
	}
	for _, c := range cases {
		start := time.Now()
		var r map[string]any
		json.Unmarshal(offlineLoad(cat, cache, testStreaming, out, c.id, map[string]any{"op": "load", "key": c.key, "type": "UnityEngine.GameObject"}), &r)
		took := time.Since(start)
		if r["error"] != nil || r["glb"] == nil || r["dump"] == nil {
			t.Fatalf("%s: %v %v %v", c.key, r["error"], r["glbError"], r["dumpError"])
		}
		gb, _ := os.ReadFile(filepath.Join(out, r["glb"].(string)))
		sum, err := unityfs.CheckGLB(gb)
		t.Logf("%s (%v): %v / %s", c.key, took, r["glbInfo"], sum)
		if err != nil {
			t.Error(err)
		}
		db, _ := os.ReadFile(filepath.Join(out, r["dump"].(string)))
		var d struct {
			Type       string
			Components map[string]map[string]any
		}
		if err := json.Unmarshal(db, &d); err != nil || d.Type != "UnityEngine.GameObject" || len(d.Components) == 0 {
			t.Fatalf("덤프: %v %s", err, db[:min(200, len(db))])
		}
		for k, f := range d.Components {
			if strings.HasSuffix(k, "|Transform") {
				if p, ok := f["m_GameObject"].(map[string]any); !ok || p["pptr"] == nil || p["pid"] == nil {
					t.Errorf("PPtr 모양: %v", f["m_GameObject"])
				}
				break
			}
		}
	}
	if b := os.Getenv("LETHEIDE_BLENDER"); b != "" { // 블렌더로 가져오기만 (창 없이)
		t.Log("블렌더 검사는 손으로: blender --background --python-expr 'import bpy; bpy.ops.import_scene.gltf(filepath=…)'")
	}
}
