package main

import (
	"os"
	"path/filepath"
	"runtime"
)

// 서버 workspace.go 와 같은 규칙으로 Lethe 폴더를 찾는다.

func isLetheDir(p string) bool {
	for _, n := range []string{"mods", "dumpedData", "ModTemplate"} {
		if st, err := os.Stat(filepath.Join(p, n)); err == nil && st.IsDir() {
			return true
		}
	}
	return false
}

func normalizeLetheDir(p string) string {
	if p == "" {
		return ""
	}
	p = filepath.Clean(p)
	for _, c := range []string{p, filepath.Join(p, "Lethe"), filepath.Join(p, "plugins", "Lethe"), filepath.Join(p, "BepInEx", "plugins", "Lethe")} {
		if isLetheDir(c) {
			return c
		}
	}
	// Lethe 는 깔렸지만 아직 mods 가 없을 때
	for _, c := range []string{filepath.Join(p, "BepInEx", "plugins", "Lethe"), filepath.Join(p, "plugins", "Lethe")} {
		if st, err := os.Stat(c); err == nil && st.IsDir() {
			return c
		}
	}
	return ""
}

func detectLetheDir() string {
	var roots []string
	if exe, err := os.Executable(); err == nil {
		d := filepath.Dir(exe)
		roots = append(roots, d, filepath.Dir(d), filepath.Dir(filepath.Dir(d)))
	}
	home, _ := os.UserHomeDir()
	games := []string{"Limbus Company (Lethe)", "Limbus Company", "LimbusCompany"}
	if runtime.GOOS == "windows" {
		for _, drv := range []string{"C", "D", "E", "F", "G"} {
			for _, s := range []string{`:\Program Files (x86)\Steam\steamapps\common\`, `:\Program Files\Steam\steamapps\common\`, `:\SteamLibrary\steamapps\common\`, `:\Steam\steamapps\common\`, `:\Games\`, `:\`} {
				for _, g := range games {
					roots = append(roots, drv+s+g)
				}
			}
		}
		roots = append(roots, filepath.Join(home, "Desktop"), filepath.Join(home, "Downloads"))
	} else {
		for _, base := range []string{filepath.Join(home, ".local/share/Steam/steamapps/common"), filepath.Join(home, ".steam/steam/steamapps/common"), filepath.Join(home, "Games")} {
			for _, g := range games {
				roots = append(roots, filepath.Join(base, g))
			}
		}
	}
	for _, r := range roots {
		if d := normalizeLetheDir(r); d != "" && isLetheDir(d) {
			return d
		}
	}
	return ""
}
