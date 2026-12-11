package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// locale 은 Lethe 가 맨 위 키를 ID 로 읽는다 — dataList 로 쓰면 안 되고, 예전 dataList 파일은 바꿔 써야 한다
func TestAppendByID(t *testing.T) {
	d := t.TempDir()
	ws := &Workspace{Hosted: true, userDir: d}
	rel := "M/custom_limbus_locale/KR/skillList/M.json"
	p := filepath.Join(d, "mods", filepath.FromSlash(rel))
	os.MkdirAll(filepath.Dir(p), 0o755)
	os.WriteFile(p, []byte(`{ "dataList": [ { "id": 1, "name": "a" } ] }`), 0o644)

	added, err := ws.appendByID(rel, []json.RawMessage{json.RawMessage(`{"id": 2, "name": "b"}`), json.RawMessage(`{"id": "1", "name": "dup"}`)})
	if err != nil || len(added) != 1 || added[0] != "2" {
		t.Fatalf("added=%v err=%v", added, err)
	}
	var got map[string]map[string]any
	b, _ := os.ReadFile(p)
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatalf("%v\n%s", err, b)
	}
	if _, ok := got["dataList"]; ok || got["1"]["name"] != "a" || got["2"]["name"] != "b" {
		t.Fatalf("%s", b)
	}
}
