package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
)

type Config struct {
	LetheDir string `json:"letheDir"`
	Lang     string `json:"lang"`
	LastMod  string `json:"lastMod"`
	// 모드별 마지막으로 연 시각 (유닉스 초) — 시작 화면 · 빠른 전환을 최근 순으로
	Opened map[string]int64 `json:"opened,omitempty"`
}

func configDir() string {
	d, err := os.UserConfigDir()
	if err != nil {
		d = "."
	}
	return filepath.Join(d, "letheide")
}

func loadConfig() *Config {
	c := &Config{Lang: "ko"}
	b, err := os.ReadFile(filepath.Join(configDir(), "config.json"))
	if err == nil {
		json.Unmarshal(b, c)
	}
	return c
}

func saveConfig(c *Config) {
	os.MkdirAll(configDir(), 0o755)
	b, _ := json.MarshalIndent(c, "", "  ")
	os.WriteFile(filepath.Join(configDir(), "config.json"), b, 0o644)
}

// isLetheDir 는 BepInEx/plugins/Lethe 처럼 mods 나 dumpedData 가 있는 폴더인지 본다.
func isLetheDir(p string) bool {
	for _, n := range []string{"mods", "dumpedData", "ModTemplate"} {
		if st, err := os.Stat(filepath.Join(p, n)); err == nil && st.IsDir() {
			return true
		}
	}
	return false
}

// normalizeLetheDir 는 게임 폴더·BepInEx 폴더를 줘도 Lethe 폴더를 찾아 준다.
func normalizeLetheDir(p string) string {
	p = filepath.Clean(p)
	for _, c := range []string{p, filepath.Join(p, "Lethe"), filepath.Join(p, "plugins", "Lethe"), filepath.Join(p, "BepInEx", "plugins", "Lethe")} {
		if isLetheDir(c) {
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
	steam := []string{"Limbus Company (Lethe)", "Limbus Company", "LimbusCompany"}
	if runtime.GOOS == "windows" {
		for _, drv := range []string{"C", "D", "E", "F"} {
			for _, s := range []string{`:\Program Files (x86)\Steam\steamapps\common\`, `:\SteamLibrary\steamapps\common\`, `:\Games\`, `:\`} {
				for _, g := range steam {
					roots = append(roots, drv+s+g)
				}
			}
		}
		roots = append(roots, filepath.Join(home, "Desktop"), filepath.Join(home, "Downloads"))
	} else {
		for _, base := range []string{filepath.Join(home, ".local/share/Steam/steamapps/common"), filepath.Join(home, ".steam/steam/steamapps/common"), filepath.Join(home, "Games")} {
			for _, g := range steam {
				roots = append(roots, filepath.Join(base, g))
			}
		}
	}
	for _, r := range roots {
		if d := normalizeLetheDir(r); d != "" {
			return d
		}
	}
	return ""
}

type Workspace struct {
	mu       sync.RWMutex
	cfg      *Config
	LetheDir string
	index    *Index
	indexErr string

	// 사이트 모드: 사용자 한 명의 작업공간
	Hosted  bool
	User    *User
	userDir string // 모드·기록·설정
	site    *Site  // 사이트 모드일 때 (연결 프로그램 작업용)
	dumpDir string // 공유 덤프 (내용 해시 폴더)

	events eventHub // AI·연결 프로그램이 한 일을 화면에 알림
}

func newWorkspace(cfg *Config) *Workspace {
	return &Workspace{cfg: cfg, LetheDir: cfg.LetheDir}
}

func (w *Workspace) Ready() bool {
	if w.Hosted {
		return true
	}
	return w.LetheDir != "" && isLetheDir(w.LetheDir)
}

func (w *Workspace) ModsDir() string {
	if w.Hosted {
		return filepath.Join(w.userDir, "mods")
	}
	return filepath.Join(w.LetheDir, "mods")
}

func (w *Workspace) DumpDir() string {
	if w.Hosted {
		w.mu.RLock()
		defer w.mu.RUnlock()
		return w.dumpDir
	}
	return filepath.Join(w.LetheDir, "dumpedData")
}

func (w *Workspace) Template() string {
	if w.Hosted {
		return ""
	}
	return filepath.Join(w.LetheDir, "ModTemplate")
}

// StateDir 는 덮어쓰기 기록(history)·휴지통(trash) 을 두는 곳
func (w *Workspace) StateDir() string {
	if w.Hosted {
		return filepath.Join(w.userDir, "state")
	}
	return configDir()
}

func (w *Workspace) DisplayDir() string {
	if w.Hosted {
		return siteHost + " · " + w.User.Name
	}
	return w.LetheDir
}

func (w *Workspace) SaveConfig() {
	if w.Hosted {
		b, _ := json.MarshalIndent(w.cfg, "", "  ")
		os.WriteFile(filepath.Join(w.userDir, "config.json"), b, 0o644)
		return
	}
	saveConfig(w.cfg)
}

func (w *Workspace) SetLetheDir(p string) error {
	d := normalizeLetheDir(p)
	if d == "" {
		return errors.New("그 폴더에서 Lethe(mods·dumpedData) 를 찾지 못했어요")
	}
	w.mu.Lock()
	w.LetheDir = d
	w.cfg.LetheDir = d
	w.index = nil
	w.mu.Unlock()
	saveConfig(w.cfg)
	go w.BuildIndex()
	return nil
}

// resolve 는 mods 기준 상대경로를 실제 경로로 바꾸고, 밖으로 나가는 경로는 막는다.
func (w *Workspace) resolve(rel string) (string, error) {
	rel = filepath.FromSlash(strings.TrimPrefix(rel, "/"))
	root := w.ModsDir()
	p := filepath.Join(root, rel)
	r, err := filepath.Rel(root, p)
	if err != nil || r == ".." || strings.HasPrefix(r, ".."+string(filepath.Separator)) {
		return "", errors.New("모드 폴더 밖 경로")
	}
	return p, nil
}

// resolveDump 는 dumpedData 기준 상대경로(읽기 전용).
func (w *Workspace) resolveDump(rel string) (string, error) {
	rel = filepath.FromSlash(strings.TrimPrefix(rel, "/"))
	root := w.DumpDir()
	p := filepath.Join(root, rel)
	r, err := filepath.Rel(root, p)
	if err != nil || r == ".." || strings.HasPrefix(r, ".."+string(filepath.Separator)) {
		return "", errors.New("덤프 폴더 밖 경로")
	}
	return p, nil
}
