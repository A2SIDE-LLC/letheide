package main

// 게임에 적용: 연결 프로그램이 게임 Lethe/mods 로 내려받는 것은 사이트의 '지금' 파일이 아니라
// 사용자가 [게임에 적용] 을 누른 순간의 모드별 사본이다. 고치는 중인 파일이 게임에 섞여 들어가지 않는다.
// 자동 반영을 켜면 예전처럼 저장하는 대로 바로 내려간다.

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

type Applied struct {
	Auto bool                      `json:"auto"`
	Gen  int64                     `json:"gen"` // 적용할 때마다 늘어난다 — 연결 프로그램이 이 번호까지 받았다고 알려 준다
	Mods map[string][]ManifestFile `json:"mods"`
	At   map[string]int64          `json:"at"` // 모드별 마지막 적용 (unix)
}

var applyMu sync.Mutex

func (ws *Workspace) appliedPath() string { return filepath.Join(ws.userDir, "applied.json") }
func (ws *Workspace) blobDir() string     { return filepath.Join(ws.userDir, "applied-blobs") }

// applied 는 적용 기록을 읽는다. 처음이면 지금 모드 전부를 적용한 것으로 시작한다 — 게임에 있던 것을 지우지 않도록.
func (ws *Workspace) applied() (*Applied, error) {
	a := &Applied{}
	if b, err := os.ReadFile(ws.appliedPath()); err == nil {
		if json.Unmarshal(b, a) == nil {
			if a.Mods == nil {
				a.Mods = map[string][]ManifestFile{}
			}
			if a.At == nil {
				a.At = map[string]int64{}
			}
			return a, nil
		}
	}
	a.Mods = map[string][]ManifestFile{}
	a.At = map[string]int64{}
	for mod := range groupByMod(ws.manifest()) {
		if err := ws.snapshotMod(a, mod); err != nil {
			return nil, err
		}
	}
	return a, ws.saveApplied(a)
}

func (ws *Workspace) saveApplied(a *Applied) error {
	b, _ := json.MarshalIndent(a, "", " ")
	tmp := ws.appliedPath() + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, ws.appliedPath())
}

func groupByMod(files []ManifestFile) map[string][]ManifestFile {
	out := map[string][]ManifestFile{}
	for _, f := range files {
		mod, _, ok := strings.Cut(f.Path, "/")
		if ok {
			out[mod] = append(out[mod], f)
		}
	}
	return out
}

// snapshotMod 는 모드 하나의 지금 파일을 사본(내용 해시 이름)으로 떠 둔다
func (ws *Workspace) snapshotMod(a *Applied, mod string) error {
	files := groupByMod(ws.manifest())[mod]
	if err := os.MkdirAll(ws.blobDir(), 0o700); err != nil {
		return err
	}
	for _, f := range files {
		dst := filepath.Join(ws.blobDir(), f.Sum)
		if _, err := os.Stat(dst); err == nil {
			continue
		}
		if err := copyFile(filepath.Join(ws.ModsDir(), filepath.FromSlash(f.Path)), dst); err != nil {
			return err
		}
	}
	if len(files) == 0 {
		delete(a.Mods, mod)
		delete(a.At, mod)
	} else {
		a.Mods[mod] = files
		a.At[mod] = time.Now().Unix()
	}
	return nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := dst + ".tmp"
	out, err := os.Create(tmp)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	out.Close()
	if err != nil {
		os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, dst)
}

// pruneBlobs 는 어느 모드도 안 쓰는 사본을 지운다
func (ws *Workspace) pruneBlobs(a *Applied) {
	used := map[string]bool{}
	for _, fs := range a.Mods {
		for _, f := range fs {
			used[f.Sum] = true
		}
	}
	ents, _ := os.ReadDir(ws.blobDir())
	for _, e := range ents {
		if !used[e.Name()] {
			os.Remove(filepath.Join(ws.blobDir(), e.Name()))
		}
	}
}

// linkManifest 는 연결 프로그램이 게임에 맞춰 둘 파일 목록
func (ws *Workspace) linkManifest() ([]ManifestFile, int64, error) {
	applyMu.Lock()
	defer applyMu.Unlock()
	a, err := ws.applied()
	if err != nil {
		return nil, 0, err
	}
	if a.Auto {
		return ws.manifest(), a.Gen, nil
	}
	var out []ManifestFile
	for _, fs := range a.Mods {
		out = append(out, fs...)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out, a.Gen, nil
}

// linkFile 은 내려받을 파일 위치: 적용 사본이 있으면 그것, 자동 반영이면 지금 파일
func (ws *Workspace) linkFile(path string) (string, error) {
	applyMu.Lock()
	a, err := ws.applied()
	applyMu.Unlock()
	if err != nil {
		return "", err
	}
	if !a.Auto {
		mod, _, _ := strings.Cut(path, "/")
		for _, f := range a.Mods[mod] {
			if f.Path == path {
				return filepath.Join(ws.blobDir(), f.Sum), nil
			}
		}
		return "", errors.New("적용하지 않은 파일이에요")
	}
	return ws.resolve(path)
}

// ApplyStatus 는 모드 하나가 게임에 들어간 버전과 지금이 얼마나 다른지
type ApplyStatus struct {
	Auto    bool  `json:"auto"`
	Gen     int64 `json:"gen"`
	Applied bool  `json:"applied"`
	At      int64 `json:"at"`
	Changed int   `json:"changed"` // 적용 뒤에 바뀌거나 생기거나 없어진 파일 수
}

func (ws *Workspace) applyStatus(mod string) (*ApplyStatus, error) {
	applyMu.Lock()
	defer applyMu.Unlock()
	a, err := ws.applied()
	if err != nil {
		return nil, err
	}
	st := &ApplyStatus{Auto: a.Auto, Gen: a.Gen, At: a.At[mod]}
	old := map[string]string{}
	for _, f := range a.Mods[mod] {
		old[f.Path] = f.Sum
	}
	st.Applied = len(old) > 0
	if a.Auto {
		return st, nil
	}
	cur := groupByMod(ws.manifest())[mod]
	for _, f := range cur {
		if old[f.Path] != f.Sum {
			st.Changed++
		}
		delete(old, f.Path)
	}
	st.Changed += len(old)
	return st, nil
}

func registerApplyAPI(mux *http.ServeMux, s *Site) {
	h := func(pattern string, fn func(ws *Workspace, a *Applied, body map[string]any) error) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			u := s.sessionUser(r)
			if u == nil {
				writeErr(w, 401, errors.New("로그인이 필요해요"))
				return
			}
			ws := s.workspace(u)
			body := map[string]any{}
			json.NewDecoder(r.Body).Decode(&body)
			applyMu.Lock()
			a, err := ws.applied()
			if err == nil {
				err = fn(ws, a, body)
			}
			if err == nil {
				a.Gen++
				ws.pruneBlobs(a)
				err = ws.saveApplied(a)
			}
			applyMu.Unlock()
			if err != nil {
				writeErr(w, 400, err)
				return
			}
			l := s.link(u)
			writeJSON(w, map[string]any{"ok": true, "gen": a.Gen, "connected": l.connected()})
		})
	}
	modOf := func(ws *Workspace, body map[string]any) (string, error) {
		mod, _ := body["mod"].(string)
		if mod == "" || strings.ContainsAny(mod, `/\`) || strings.HasPrefix(mod, ".") {
			return "", errors.New("모드 이름이 이상해요")
		}
		return mod, nil
	}
	h("POST /api/apply", func(ws *Workspace, a *Applied, body map[string]any) error {
		mod, err := modOf(ws, body)
		if err != nil {
			return err
		}
		return ws.snapshotMod(a, mod)
	})
	h("POST /api/apply/remove", func(ws *Workspace, a *Applied, body map[string]any) error {
		mod, err := modOf(ws, body)
		if err != nil {
			return err
		}
		delete(a.Mods, mod)
		delete(a.At, mod)
		return nil
	})
	h("POST /api/apply/auto", func(ws *Workspace, a *Applied, body map[string]any) error {
		on, _ := body["auto"].(bool)
		if a.Auto && !on { // 수동으로 돌아갈 땐 지금 상태를 그대로 적용해 둔다
			for mod := range groupByMod(ws.manifest()) {
				if err := ws.snapshotMod(a, mod); err != nil {
					return err
				}
			}
		}
		a.Auto = on
		return nil
	})
	mux.HandleFunc("GET /api/apply", func(w http.ResponseWriter, r *http.Request) {
		u := s.sessionUser(r)
		if u == nil {
			writeErr(w, 401, errors.New("로그인이 필요해요"))
			return
		}
		st, err := s.workspace(u).applyStatus(r.URL.Query().Get("mod"))
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		writeJSON(w, st)
	})
}
