// 다른 모드 가져오기: 받은 모드 zip (또는 연결 프로그램이 내 게임 모드 폴더를 묶어 보낸 zip) 을 내 모드로 푼다.
//   - zip 안 경로가 BepInEx/plugins/Lethe/mods/<이름>/… 처럼 깊어도 모드 폴더를 찾아 그 아래만 쓴다
//   - 모드가 여럿이면 각각 가져온다
//   - 실행 파일(dll·exe 등)과, 내 모드 폴더(custom_*) 밖의 번들은 뺀다 — 원작 번들을 통째 담은 모드가 많아서
//     (사이트 저장 공간 · 원작 자료 재배포). 뺀 파일은 목록으로 알려 준다
package main

import (
	"archive/zip"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

const (
	maxImportZip  = 400 << 20
	maxImportFile = 60 << 20
)

type ImportedMod struct {
	Name    string   `json:"name"`
	From    string   `json:"from"` // zip 안 원래 폴더 이름
	Files   int      `json:"files"`
	Bytes   int64    `json:"bytes"`
	Skipped []string `json:"skipped,omitempty"`
}

var importSkipExt = map[string]bool{".dll": true, ".exe": true, ".pdb": true, ".so": true, ".dylib": true, ".bat": true, ".cmd": true, ".ps1": true, ".sh": true, ".msi": true}

// importRoot 는 zip 안 파일 경로에서 모드 폴더(앞부분)와 그 아래 경로를 가른다
func importRoot(p string) (root, rel string, ok bool) {
	segs := strings.Split(p, "/")
	for i := 0; i+2 < len(segs); i++ {
		if strings.EqualFold(segs[i], "mods") {
			return strings.Join(segs[:i+2], "/"), strings.Join(segs[i+2:], "/"), true
		}
	}
	for i, s := range segs[:len(segs)-1] {
		if strings.HasPrefix(strings.ToLower(s), "custom_") {
			return strings.Join(segs[:i], "/"), strings.Join(segs[i:], "/"), true
		}
	}
	return "", "", false
}

// 모드가 직접 만든 번들이 들어가는 곳: Lethe 의 custom_… 와 모션 플러그인의 motion_… 폴더
func modBundleDir(rel string) bool {
	l := strings.ToLower(rel)
	return strings.HasPrefix(l, "custom_") || strings.HasPrefix(l, "motion_")
}

func skipReason(rel string, size uint64) string {
	ext := strings.ToLower(path.Ext(rel))
	switch {
	case importSkipExt[ext]:
		return "실행 파일"
	case ext == ".bundle" && !modBundleDir(rel):
		return "원작 번들로 보임"
	case size > maxImportFile:
		return fmt.Sprintf("%dMB 넘음", maxImportFile>>20)
	}
	return ""
}

// importModZip: exact 면 이름을 바꾸지 않고(이미 있으면 실패), 아니면 겹칠 때 -2, -3 … 을 붙인다.
// name 은 zip 안에 모드 폴더 이름이 없을 때 쓴다
func importModZip(ws *Workspace, ra io.ReaderAt, size int64, name string, exact bool) ([]ImportedMod, error) {
	zr, err := zip.NewReader(ra, size)
	if err != nil {
		return nil, errors.New("zip 을 열 수 없어요")
	}
	type ent struct {
		f   *zip.File
		rel string
	}
	groups := map[string][]ent{}
	files := map[string]*zip.File{}
	var loose []string
	for _, f := range zr.File {
		p := strings.ReplaceAll(f.Name, `\`, "/")
		if f.FileInfo().IsDir() || strings.HasPrefix(p, "__MACOSX/") || strings.HasSuffix(p, ".DS_Store") {
			continue
		}
		p = path.Clean("/" + p)[1:]
		root, rel, ok := importRoot(p)
		if !ok {
			loose = append(loose, p)
			files[p] = f
			continue
		}
		groups[root] = append(groups[root], ent{f, rel})
	}
	// custom_… 이 아닌 폴더(motion_appearances 등)나 모드 폴더 바로 아래 파일도 그 모드 것으로
	var still []string
	for _, p := range loose {
		placed := false
		for root := range groups {
			if root != "" && strings.HasPrefix(p, root+"/") {
				groups[root] = append(groups[root], ent{files[p], p[len(root)+1:]})
				placed = true
				break
			}
		}
		if !placed {
			still = append(still, p)
		}
	}
	loose = still
	if len(groups) == 0 {
		return nil, errors.New("zip 안에서 Lethe 모드 폴더(custom_… 폴더가 든 곳)를 못 찾았어요")
	}
	roots := make([]string, 0, len(groups))
	for r := range groups {
		roots = append(roots, r)
	}
	sort.Strings(roots)

	var total int64
	for _, r := range roots {
		for _, e := range groups[r] {
			if skipReason(e.rel, e.f.UncompressedSize64) == "" {
				total += int64(e.f.UncompressedSize64)
			}
		}
	}
	if err := ws.checkQuota(int(total)); err != nil {
		return nil, err
	}

	var out []ImportedMod
	for _, r := range roots {
		from := path.Base(r)
		if r == "" || r == "." {
			from = ""
		}
		want := from
		// zip 안에 모드 폴더 이름이 없을 때만(파일이 custom_… 부터 시작) 주어진 이름(zip 파일 이름)을 쓴다
		if name != "" && len(roots) == 1 && from == "" {
			want = name
		}
		if want == "" {
			want = "Imported"
		}
		if err := validModName(want); err != nil {
			return out, fmt.Errorf("%s: %v", want, err)
		}
		final := want
		if _, err := os.Stat(filepath.Join(ws.ModsDir(), final)); err == nil {
			if exact {
				return out, fmt.Errorf("내 모드에 \"%s\" 가 이미 있어요 — 그 모드를 지우거나 이름을 바꾼 뒤 다시 가져와 주세요", want)
			}
			for n := 2; ; n++ {
				final = want + "-" + strconv.Itoa(n)
				if _, err := os.Stat(filepath.Join(ws.ModsDir(), final)); err != nil {
					break
				}
			}
		}
		m := ImportedMod{Name: final, From: from}
		for _, e := range groups[r] {
			if why := skipReason(e.rel, e.f.UncompressedSize64); why != "" {
				m.Skipped = append(m.Skipped, e.rel+" ("+why+")")
				continue
			}
			dst, err := ws.resolve(final + "/" + e.rel)
			if err != nil {
				m.Skipped = append(m.Skipped, e.rel+" (경로가 이상함)")
				continue
			}
			rc, err := e.f.Open()
			if err != nil {
				m.Skipped = append(m.Skipped, e.rel+" (깨짐)")
				continue
			}
			b, err := io.ReadAll(io.LimitReader(rc, maxImportFile+1))
			rc.Close()
			if err != nil || len(b) > maxImportFile {
				m.Skipped = append(m.Skipped, e.rel+" (못 읽음)")
				continue
			}
			if strings.EqualFold(path.Ext(e.rel), ".png") {
				if nb, _, err := normalizePNG(b); err == nil {
					b = nb
				}
			}
			if err := writeFileAtomic(dst, b); err != nil {
				return out, err
			}
			m.Files++
			m.Bytes += int64(len(b))
		}
		if m.Files == 0 {
			os.RemoveAll(filepath.Join(ws.ModsDir(), final))
			return out, fmt.Errorf("%s: 가져올 수 있는 파일이 없어요", want)
		}
		out = append(out, m)
	}
	if len(loose) > 0 && len(out) > 0 {
		out[0].Skipped = append(out[0].Skipped, fmt.Sprintf("모드 폴더 밖 파일 %d개 (예: %s)", len(loose), loose[0]))
	}
	return out, nil
}

func (m ImportedMod) summary() string {
	s := fmt.Sprintf("모드 \"%s\" 를 가져왔어요 — 파일 %d개 (%d KB)", m.Name, m.Files, m.Bytes>>10)
	if len(m.Skipped) > 0 {
		s += fmt.Sprintf(", 뺀 파일 %d개", len(m.Skipped))
	}
	return s
}
