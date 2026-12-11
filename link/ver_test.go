package main

import (
	"os"
	"testing"
)

func TestHotEnumsVersion(t *testing.T) {
	d := t.TempDir()
	os.MkdirAll(d+"/Lethe", 0o755)
	l := &Link{cfg: &Config{LetheDir: d + "/Lethe"}}
	if v := l.hotEnumsVersion(); v != "" {
		t.Fatalf("missing: %q", v)
	}
	os.WriteFile(d+"/LetheHotEnums.dll", []byte("v4.0.30319\x00\x01\x00\rLetheHotEnums\x0fLethe Hot Enums\x050.3.0\x00"), 0o644)
	if v := l.hotEnumsVersion(); v != "0.3.0" || !versionAtLeast(v, 0, 2) {
		t.Fatalf("got %q", v)
	}
	if versionAtLeast("0.1.0", 0, 2) || versionAtLeast("", 0, 2) {
		t.Fatal("0.1 < 0.2")
	}
}

func TestInstallHotEnums(t *testing.T) {
	d := t.TempDir()
	os.MkdirAll(d+"/Lethe", 0o755)
	l := &Link{cfg: &Config{LetheDir: d + "/Lethe"}}
	v, err := l.installHotEnums()
	if err != nil || v == "" || l.hotEnumsVersion() != v {
		t.Fatalf("install: %q %v", v, err)
	}
	if v2, _ := l.installHotEnums(); v2 != "" {
		t.Fatal("same version reinstalled")
	}
	os.WriteFile(d+"/LetheHotEnums.dll", []byte("Lethe Hot Enums\x050.1.0"), 0o644)
	if v3, _ := l.installHotEnums(); v3 != v {
		t.Fatal("old version not upgraded")
	}
	os.WriteFile(d+"/LetheHotEnums.dll", []byte("Lethe Hot Enums\x059.0.0"), 0o644)
	if v4, _ := l.installHotEnums(); v4 != "" {
		t.Fatal("newer version downgraded")
	}
	if !newerVersion("0.10.0", "0.9.1") || newerVersion("0.3.0", "0.3.0") {
		t.Fatal("newerVersion")
	}
}

func TestMotionsAddons(t *testing.T) {
	d := t.TempDir()
	os.MkdirAll(d+"/Lethe", 0o755)
	l := &Link{cfg: &Config{LetheDir: d + "/Lethe"}}
	if done, err := l.installMotionsAddons(); err != nil || len(done) != 0 {
		t.Fatalf("Motions 없으면 안 깔아야 함: %v %v", done, err)
	}
	os.WriteFile(d+"/motions.dll", []byte("x"), 0o644)
	if done, err := l.installMotionsAddons(); err != nil || len(done) != 2 {
		t.Fatalf("install: %v %v", done, err)
	}
	if done, _ := l.installMotionsAddons(); len(done) != 0 {
		t.Fatalf("같은 버전은 그대로: %v", done)
	}
	for _, a := range motionsAddons {
		if addonVersion(a.name, a.dll) == "" {
			t.Fatalf("%s 버전 못 읽음", a.name)
		}
	}
}

// 옛 이벤트 플러그인은 old_catalog · old_subchapters 가 있을 때만 깔리고, 없어지면 빠진다
func TestInstallOldEvents(t *testing.T) {
	d := t.TempDir()
	os.MkdirAll(d+"/Lethe/mods/A", 0o755)
	l := &Link{cfg: &Config{LetheDir: d + "/Lethe"}}
	if dllVersion(oldEventsAttr, oldEventsDLL) == "" {
		t.Fatal("들고 있는 LetheOldEvents.dll 에서 버전을 못 읽음")
	}
	l.installOldEvents()
	if _, err := os.Stat(l.oldEventsPath()); err == nil {
		t.Fatal("자료가 없는데 깔림")
	}
	os.MkdirAll(d+"/Lethe/mods/A/old_subchapters", 0o755)
	l.installOldEvents()
	if b, err := os.ReadFile(l.oldEventsPath()); err != nil || len(b) != len(oldEventsDLL) {
		t.Fatal("자료가 있는데 안 깔림")
	}
	os.RemoveAll(d + "/Lethe/mods/A/old_subchapters")
	l.installOldEvents()
	if _, err := os.Stat(l.oldEventsPath()); err == nil {
		t.Fatal("자료가 없어졌는데 안 빠짐")
	}
}
