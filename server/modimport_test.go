package main

import (
	"archive/zip"
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func zipOf(t *testing.T, files map[string]string) *bytes.Reader {
	var b bytes.Buffer
	zw := zip.NewWriter(&b)
	for n, c := range files {
		w, _ := zw.Create(n)
		w.Write([]byte(c))
	}
	zw.Close()
	return bytes.NewReader(b.Bytes())
}

// 깊은 경로(BepInEx/plugins/Lethe/mods/X)에서 모드 폴더를 찾고, dll · 원작 번들은 빼고, 이름이 겹치면 -2
func TestImportModZip(t *testing.T) {
	d := t.TempDir()
	ws := &Workspace{Hosted: true, userDir: d}
	os.MkdirAll(ws.ModsDir(), 0o755)
	z := zipOf(t, map[string]string{
		"BepInEx/plugins/X.dll": "MZ",
		"BepInEx/plugins/Lethe/mods/Pil/custom_stories/A/text.json":  "{}",
		"BepInEx/plugins/Lethe/mods/Pil/archived_bundles/a.bundle":   "UnityFS",
		"BepInEx/plugins/Lethe/mods/Pil/custom_appearance/me.bundle": "UnityFS",
		"BepInEx/plugins/Lethe/mods/Pil/archive_locations.tsv":       "x",
	})
	mods, err := importModZip(ws, z, z.Size(), "", false)
	if err != nil || len(mods) != 1 || mods[0].Name != "Pil" || mods[0].Files != 3 || len(mods[0].Skipped) != 2 {
		t.Fatalf("%v %+v", err, mods)
	}
	if _, err := os.Stat(filepath.Join(ws.ModsDir(), "Pil/custom_appearance/me.bundle")); err != nil {
		t.Fatal("내 번들은 들어와야 함")
	}
	if _, err := os.Stat(filepath.Join(ws.ModsDir(), "Pil/archived_bundles/a.bundle")); err == nil {
		t.Fatal("원작 번들은 빠져야 함")
	}
	z = zipOf(t, map[string]string{"Pil/custom_limbus_data/a.json": "{}"})
	if mods, _ := importModZip(ws, z, z.Size(), "", false); len(mods) != 1 || mods[0].Name != "Pil-2" {
		t.Fatalf("이름 겹침: %+v", mods)
	}
	z = zipOf(t, map[string]string{"Pil/custom_limbus_data/a.json": "{}"})
	if _, err := importModZip(ws, z, z.Size(), "", true); err == nil {
		t.Fatal("exact 면 겹칠 때 실패해야 함")
	}
	// 모드 폴더 없이 custom_ 가 맨 위 → 주어진 이름
	z = zipOf(t, map[string]string{"custom_limbus_data/a.json": "{}"})
	if mods, err := importModZip(ws, z, z.Size(), "FromZip", false); err != nil || mods[0].Name != "FromZip" {
		t.Fatalf("%v %+v", err, mods)
	}
	z = zipOf(t, map[string]string{"readme.txt": "hi"})
	if _, err := importModZip(ws, z, z.Size(), "", false); err == nil {
		t.Fatal("모드 폴더가 없으면 실패해야 함")
	}
}
