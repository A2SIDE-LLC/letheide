package main

// 다른 모드 가져오기: 게임 모드 폴더에 있지만 사이트에서 넣은 게 아닌 모드(디스코드 등에서 받은 것)를 알리고,
// 사이트에서 [가져오기] 를 누르면 그 폴더를 zip 으로 묶어 올린다 (실행 파일 · 원작 번들은 빼고).
// 올린 뒤에는 사이트 모드가 되어, 다음 동기화부터 사이트에서 고친 내용이 게임으로 내려온다.

import (
	"archive/zip"
	"bytes"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

type localMod struct {
	Name  string `json:"name"`
	Files int    `json:"files"`
	Bytes int64  `json:"bytes"`
}

// localMods: 우리가 동기화로 넣은 파일이 하나도 없는 모드 폴더
func (l *Link) localMods() []localMod {
	ents, err := os.ReadDir(l.modsDir())
	if err != nil {
		return nil
	}
	st := l.loadState()
	owned := map[string]bool{}
	for rel := range st.Files {
		owned[strings.SplitN(rel, "/", 2)[0]] = true
	}
	var out []localMod
	for _, e := range ents {
		n := e.Name()
		if !e.IsDir() || strings.HasPrefix(n, ".") || owned[n] {
			continue
		}
		// 이 컴에서만 쓰는 모드(원작 자료로 만든 것 등)는 사이트로 올리지 않게 목록에서 뺀다
		if _, err := os.Stat(filepath.Join(l.modsDir(), n, ".letheide-local-only")); err == nil {
			continue
		}
		m := localMod{Name: n}
		filepath.WalkDir(filepath.Join(l.modsDir(), n), func(p string, d fs.DirEntry, err error) error {
			if err == nil && !d.IsDir() {
				if info, err := d.Info(); err == nil {
					m.Files++
					m.Bytes += info.Size()
				}
			}
			return nil
		})
		if m.Files > 0 {
			out = append(out, m)
		}
	}
	return out
}

const maxImportUpload = 95 << 20 // 사이트가 받는 한도(100MB) 안쪽

var importSkipExt = map[string]bool{".dll": true, ".exe": true, ".pdb": true, ".so": true, ".dylib": true, ".bat": true, ".cmd": true, ".ps1": true, ".sh": true, ".msi": true}

// zipLocalMod: 사이트가 어차피 빼는 파일(실행 파일, custom_* · motion_* 밖 번들, 60MB 넘는 파일)은 처음부터 안 담는다
func (l *Link) zipLocalMod(name string) ([]byte, int, error) {
	root := filepath.Join(l.modsDir(), name)
	if _, err := os.Stat(filepath.Join(root, ".letheide-local-only")); err == nil {
		return nil, 0, fmt.Errorf("\"%s\" 는 이 컴 전용으로 표시된 모드예요 (.letheide-local-only)", name)
	}
	if st, err := os.Stat(root); err != nil || !st.IsDir() || strings.ContainsAny(name, `/\`) || name == ".." {
		return nil, 0, fmt.Errorf("게임에 \"%s\" 모드 폴더가 없어요", name)
	}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	skipped := 0
	err := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		rel, _ := filepath.Rel(root, p)
		rel = filepath.ToSlash(rel)
		ext := strings.ToLower(filepath.Ext(rel))
		info, err := d.Info()
		if err != nil || importSkipExt[ext] || (ext == ".bundle" && !strings.HasPrefix(strings.ToLower(rel), "custom_") && !strings.HasPrefix(strings.ToLower(rel), "motion_")) || info.Size() > 60<<20 {
			skipped++
			return nil
		}
		b, err := os.ReadFile(p)
		if err != nil {
			skipped++
			return nil
		}
		w, err := zw.Create(name + "/" + rel)
		if err != nil {
			return err
		}
		w.Write(b)
		if buf.Len() > maxImportUpload {
			return fmt.Errorf("모드가 너무 커요 (번들을 빼고도 %dMB 넘음)", maxImportUpload>>20)
		}
		return nil
	})
	if err != nil {
		return nil, 0, err
	}
	if err := zw.Close(); err != nil {
		return nil, 0, err
	}
	return buf.Bytes(), skipped, nil
}

func (l *Link) runImport(j *job) {
	b, skipped, err := l.zipLocalMod(j.Mod)
	if err != nil {
		l.jobDone(j, false, []byte(err.Error()))
		return
	}
	l.jobLog(j, fmt.Sprintf("%s 를 묶었어요 (%d KB, 미리 뺀 파일 %d개)\n", j.Mod, len(b)>>10, skipped))
	l.jobDone(j, true, b)
}
