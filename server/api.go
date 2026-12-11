package main

import (
	"archive/zip"
	"compress/gzip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, code int, err error) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
}

type FileNode struct {
	Name     string      `json:"name"`
	Path     string      `json:"path"`
	Dir      bool        `json:"dir"`
	Size     int64       `json:"size,omitempty"`
	Mtime    int64       `json:"mtime,omitempty"`
	Children []*FileNode `json:"children,omitempty"`
}

func (ws *Workspace) tree(rel string) (*FileNode, error) {
	root, err := ws.resolve(rel)
	if err != nil {
		return nil, err
	}
	var build func(p, r string, depth int) (*FileNode, error)
	build = func(p, r string, depth int) (*FileNode, error) {
		st, err := os.Stat(p)
		if err != nil {
			return nil, err
		}
		n := &FileNode{Name: st.Name(), Path: filepath.ToSlash(r), Dir: st.IsDir()}
		if !st.IsDir() {
			n.Size, n.Mtime = st.Size(), st.ModTime().UnixMilli()
			return n, nil
		}
		if depth > 12 {
			return n, nil
		}
		es, _ := os.ReadDir(p)
		sort.Slice(es, func(i, j int) bool {
			if es[i].IsDir() != es[j].IsDir() {
				return es[i].IsDir()
			}
			return naturalLess(es[i].Name(), es[j].Name())
		})
		for _, e := range es {
			if strings.HasPrefix(e.Name(), ".letheide") {
				continue
			}
			c, err := build(filepath.Join(p, e.Name()), filepath.Join(r, e.Name()), depth+1)
			if err == nil {
				n.Children = append(n.Children, c)
			}
		}
		return n, nil
	}
	return build(root, rel, 0)
}

// naturalLess: stand_2 < stand_10
func naturalLess(a, b string) bool {
	al, bl := strings.ToLower(a), strings.ToLower(b)
	i, j := 0, 0
	for i < len(al) && j < len(bl) {
		ca, cb := al[i], bl[j]
		if isDigit(ca) && isDigit(cb) {
			si := i
			for i < len(al) && isDigit(al[i]) {
				i++
			}
			sj := j
			for j < len(bl) && isDigit(bl[j]) {
				j++
			}
			na, _ := strconv.ParseInt(al[si:i], 10, 64)
			nb, _ := strconv.ParseInt(bl[sj:j], 10, 64)
			if na != nb {
				return na < nb
			}
			continue
		}
		if ca != cb {
			return ca < cb
		}
		i++
		j++
	}
	return len(al)-i < len(bl)-j
}

func isDigit(c byte) bool { return c >= '0' && c <= '9' }

// backup 은 덮어쓰기·삭제 전에 설정 폴더 history 에 복사본을 남긴다.
func (ws *Workspace) backup(p string) {
	b, err := os.ReadFile(p)
	if err != nil {
		return
	}
	rel, _ := filepath.Rel(ws.ModsDir(), p)
	dst := filepath.Join(ws.StateDir(), "history", time.Now().Format("20060102"), rel+"."+time.Now().Format("150405.000"))
	os.MkdirAll(filepath.Dir(dst), 0o755)
	os.WriteFile(dst, b, 0o644)
}

// trash 는 파일·폴더를 StateDir/trash 로 옮긴다 (되살릴 수 있게)
func (ws *Workspace) trash(rel string) (string, error) {
	p, err := ws.resolve(rel)
	if err != nil || filepath.Clean(p) == filepath.Clean(ws.ModsDir()) {
		return "", errors.New("지울 수 없는 경로")
	}
	if _, err := os.Stat(p); err != nil {
		return "", errors.New("그런 파일이 없어요")
	}
	dst := filepath.Join(ws.StateDir(), "trash", time.Now().Format("20060102-150405"), filepath.FromSlash(rel))
	os.MkdirAll(filepath.Dir(dst), 0o755)
	if err := os.Rename(p, dst); err != nil {
		// 다른 디스크면 복사 후 삭제
		if st, e := os.Stat(p); e == nil && st.IsDir() {
			err = copyDir(p, dst)
		} else if b, e := os.ReadFile(p); e == nil {
			err = os.WriteFile(dst, b, 0o644)
		}
		if err != nil {
			return "", err
		}
		os.RemoveAll(p)
	}
	return dst, nil
}

// 사이트 모드에서 한 사람이 쓸 수 있는 모드 폴더 크기
const userQuota = 300 << 20

func (ws *Workspace) checkQuota(adding int) error {
	if !ws.Hosted {
		return nil
	}
	var total int64
	filepath.Walk(ws.ModsDir(), func(_ string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() {
			total += info.Size()
		}
		return nil
	})
	if total+int64(adding) > userQuota {
		return fmt.Errorf("저장 공간(%dMB)을 넘어요 — 안 쓰는 모드를 지워 주세요", userQuota>>20)
	}
	return nil
}

var tmpSeq atomic.Int64

func writeFileAtomic(p string, b []byte) error {
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	// 같은 파일을 동시에 두 번 저장해도 임시 파일이 겹치지 않게 번호를 붙인다
	tmp := fmt.Sprintf("%s.%d.letheide-tmp", p, tmpSeq.Add(1))
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmp, p); err != nil {
		os.Remove(tmp)
		return err
	}
	return nil
}

func copyDir(src, dst string) error {
	if r, err := filepath.EvalSymlinks(src); err == nil {
		src = r
	}
	return filepath.Walk(src, func(p string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		r, _ := filepath.Rel(src, p)
		t := filepath.Join(dst, r)
		if info.IsDir() {
			return os.MkdirAll(t, 0o755)
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		return os.WriteFile(t, b, 0o644)
	})
}

func validModName(n string) error {
	if n == "" || strings.ContainsAny(n, `/\:*?"<>|`) || n == "." || n == ".." {
		return errors.New("모드 이름에 쓸 수 없는 글자가 있어요")
	}
	if strings.HasPrefix(n, "DISABLED_") || strings.HasPrefix(n, "FULLDISABLED_") {
		return errors.New("DISABLED_ 로 시작하면 Lethe 가 읽지 않아요")
	}
	return nil
}

// pickWS 는 요청이 어느 작업공간인지 정한다 (로컬=하나, 사이트=로그인한 사용자)
type pickWS func(r *http.Request) (*Workspace, error)

func registerAPI(mux *http.ServeMux, pick pickWS) {
	h := func(pattern string, fn func(ws *Workspace, w http.ResponseWriter, r *http.Request)) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			ws, err := pick(r)
			if err != nil {
				writeErr(w, 401, err)
				return
			}
			fn(ws, w, r)
		})
	}

	registerStoryPlay(h)

	h("GET /api/state", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		ix, ierr := ws.Index()
		mods := []map[string]any{}
		if ws.Ready() {
			es, _ := os.ReadDir(ws.ModsDir())
			for _, e := range es {
				if e.IsDir() {
					files, mtime, thumb := modSummary(filepath.Join(ws.ModsDir(), e.Name()))
					mods = append(mods, map[string]any{"name": e.Name(), "disabled": strings.HasPrefix(e.Name(), "DISABLED_") || strings.HasPrefix(e.Name(), "FULLDISABLED_"),
						"files": files, "mtime": mtime, "opened": ws.cfg.Opened[e.Name()], "thumb": thumb})
				}
			}
		}
		_, dumpErr := os.Stat(filepath.Join(ws.DumpDir(), "limbus_data"))
		var user any
		if ws.User != nil {
			user = map[string]string{"name": ws.User.Name, "avatar": ws.User.Avatar} // 토큰은 /api/site 에서만
		}
		writeJSON(w, map[string]any{
			"letheDir": ws.DisplayDir(), "ready": ws.Ready(), "mods": mods,
			"hasDump": dumpErr == nil, "indexReady": ix != nil, "indexError": ierr,
			"lastMod": ws.cfg.LastMod, "lang": ws.cfg.Lang,
			"hosted": ws.Hosted, "user": user,
		})
	})

	h("POST /api/lethe-dir", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		if ws.Hosted {
			writeErr(w, 403, errors.New("사이트에서는 바꿀 수 없어요"))
			return
		}
		var body struct{ Path string }
		json.NewDecoder(r.Body).Decode(&body)
		if err := ws.SetLetheDir(body.Path); err != nil {
			writeErr(w, 400, err)
			return
		}
		writeJSON(w, map[string]any{"ok": true, "letheDir": ws.LetheDir})
	})

	h("POST /api/prefs", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		var body map[string]string
		json.NewDecoder(r.Body).Decode(&body)
		if v, ok := body["lastMod"]; ok {
			ws.cfg.LastMod = v
			if v != "" {
				if ws.cfg.Opened == nil {
					ws.cfg.Opened = map[string]int64{}
				}
				ws.cfg.Opened[v] = time.Now().Unix()
			}
		}
		if v, ok := body["lang"]; ok {
			ws.cfg.Lang = v
		}
		ws.SaveConfig()
		writeJSON(w, map[string]any{"ok": true})
	})

	h("GET /api/index", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		ix, ierr := ws.Index()
		if ix == nil {
			writeErr(w, 503, errors.New("색인 만드는 중"))
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Content-Encoding", "gzip")
		gz := gzip.NewWriter(w)
		defer gz.Close()
		json.NewEncoder(gz).Encode(map[string]any{"index": ix, "error": ierr})
	})

	h("GET /api/vanilla", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		pos, _ := strconv.Atoi(r.URL.Query().Get("pos"))
		raw, err := ws.VanillaEntry(r.URL.Query().Get("file"), pos)
		if err != nil {
			writeErr(w, 404, err)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Write(raw)
	})

	// 덤프 파일 원문 (읽기 전용)
	h("GET /api/dump", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		p, err := ws.resolveDump(r.URL.Query().Get("path"))
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		st, err := os.Stat(p)
		if err != nil {
			writeErr(w, 404, err)
			return
		}
		if st.IsDir() {
			es, _ := os.ReadDir(p)
			names := []map[string]any{}
			for _, e := range es {
				names = append(names, map[string]any{"name": e.Name(), "dir": e.IsDir()})
			}
			sort.Slice(names, func(i, j int) bool { return naturalLess(names[i]["name"].(string), names[j]["name"].(string)) })
			writeJSON(w, names)
			return
		}
		http.ServeFile(w, r, p)
	})

	h("POST /api/mods", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		var body struct {
			Name     string
			Template bool
		}
		json.NewDecoder(r.Body).Decode(&body)
		if err := validModName(body.Name); err != nil {
			writeErr(w, 400, err)
			return
		}
		p := filepath.Join(ws.ModsDir(), body.Name)
		if _, err := os.Stat(p); err == nil {
			writeErr(w, 409, errors.New("같은 이름의 모드가 이미 있어요"))
			return
		}
		var err error
		if body.Template {
			if _, e := os.Stat(ws.Template()); e == nil {
				err = copyDir(ws.Template(), p)
			} else {
				err = os.MkdirAll(p, 0o755)
			}
		} else {
			err = os.MkdirAll(p, 0o755)
		}
		if err != nil {
			writeErr(w, 500, err)
			return
		}
		writeJSON(w, map[string]any{"ok": true})
	})

	// 다른 모드 가져오기 (zip) — 본문이 zip. ?name= 은 모드 이름을 정할 때(zip 파일 이름 등)
	h("POST /api/mods/import", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		// 큰 zip 이라 메모리(/tmp 가 램일 수 있음) 말고 작업공간 상태 폴더에 잠깐 둔다
		os.MkdirAll(ws.StateDir(), 0o755)
		tmp, err := os.CreateTemp(ws.StateDir(), "import-*.zip")
		if err != nil {
			writeErr(w, 500, err)
			return
		}
		defer os.Remove(tmp.Name())
		defer tmp.Close()
		n, err := io.Copy(tmp, io.LimitReader(r.Body, maxImportZip+1))
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		if n > maxImportZip {
			writeErr(w, 413, fmt.Errorf("zip 이 너무 커요 (최대 %dMB) — 번들이 많이 든 모드면 게임에 먼저 깔고 '내 게임에 깔린 모드' 에서 가져오세요 (번들은 빼고 올라와요)", maxImportZip>>20))
			return
		}
		name := strings.TrimSpace(r.URL.Query().Get("name"))
		mods, err := importModZip(ws, tmp, n, name, false)
		if err != nil && len(mods) == 0 {
			writeErr(w, 400, err)
			return
		}
		res := map[string]any{"mods": mods}
		if err != nil {
			res["error"] = err.Error()
		}
		writeJSON(w, res)
	})

	// 모드 지우기: 폴더는 휴지통으로, 사이트면 게임 적용본에서도 뺀다 (연결 프로그램이 게임에서 지움)
	h("POST /api/mods/delete", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		var body struct{ Name string }
		json.NewDecoder(r.Body).Decode(&body)
		if body.Name == "" || strings.ContainsAny(body.Name, `/\`) || strings.HasPrefix(body.Name, ".") {
			writeErr(w, 400, errors.New("모드 이름이 이상해요"))
			return
		}
		if st, err := os.Stat(filepath.Join(ws.ModsDir(), body.Name)); err != nil || !st.IsDir() {
			writeErr(w, 404, errors.New("그런 모드가 없어요"))
			return
		}
		dst, err := ws.trash(body.Name)
		if err != nil {
			writeErr(w, 500, err)
			return
		}
		if ws.Hosted {
			applyMu.Lock()
			if a, err := ws.applied(); err == nil {
				if _, ok := a.Mods[body.Name]; ok {
					delete(a.Mods, body.Name)
					delete(a.At, body.Name)
					a.Gen++
					ws.pruneBlobs(a)
					ws.saveApplied(a)
				}
			}
			applyMu.Unlock()
		}
		writeJSON(w, map[string]any{"ok": true, "trash": dst})
	})

	h("GET /api/tree", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		n, err := ws.tree(r.URL.Query().Get("path"))
		if err != nil && r.URL.Query().Get("soft") == "1" {
			// 쉬운 모드가 "있으면 읽기" 로 묻는 폴더 — 없으면 빈 폴더로 답해 브라우저 콘솔에 404 가 안 쌓이게
			writeJSON(w, &FileNode{Name: filepath.Base(r.URL.Query().Get("path")), Path: r.URL.Query().Get("path"), Dir: true})
			return
		}
		if err != nil {
			writeErr(w, 404, err)
			return
		}
		writeJSON(w, n)
	})

	h("GET /api/file", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		p, err := ws.resolve(r.URL.Query().Get("path"))
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		if r.URL.Query().Get("soft") == "1" {
			if st, err := os.Stat(p); err != nil || st.IsDir() {
				w.WriteHeader(http.StatusNoContent) // 없음 — 쉬운 모드의 있으면 읽기
				return
			}
		}
		http.ServeFile(w, r, p)
	})

	h("PUT /api/file", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		p, err := ws.resolve(r.URL.Query().Get("path"))
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		b, err := io.ReadAll(io.LimitReader(r.Body, 64<<20))
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		res := map[string]any{"ok": true}
		if strings.EqualFold(filepath.Ext(p), ".png") {
			nb, note, err := normalizePNG(b)
			if err != nil {
				writeErr(w, 400, fmt.Errorf("PNG 를 읽을 수 없어요: %v", err))
				return
			}
			if note != "" {
				res["converted"] = note
			}
			b = nb
		}
		if err := ws.checkQuota(len(b)); err != nil {
			writeErr(w, 413, err)
			return
		}
		if _, err := os.Stat(p); err == nil {
			ws.backup(p)
			res["replaced"] = true
		}
		if err := writeFileAtomic(p, b); err != nil {
			writeErr(w, 500, err)
			return
		}
		writeJSON(w, res)
	})

	h("POST /api/mkdir", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		p, err := ws.resolve(r.URL.Query().Get("path"))
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		if err := os.MkdirAll(p, 0o755); err != nil {
			writeErr(w, 500, err)
			return
		}
		writeJSON(w, map[string]any{"ok": true})
	})

	h("POST /api/rename", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		var body struct{ From, To string }
		json.NewDecoder(r.Body).Decode(&body)
		a, err := ws.resolve(body.From)
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		b, err := ws.resolve(body.To)
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		if _, err := os.Stat(b); err == nil {
			writeErr(w, 409, errors.New("그 이름은 이미 있어요"))
			return
		}
		os.MkdirAll(filepath.Dir(b), 0o755)
		if err := os.Rename(a, b); err != nil {
			writeErr(w, 500, err)
			return
		}
		writeJSON(w, map[string]any{"ok": true})
	})

	// 삭제는 실제로 지우지 않고 trash 로 옮긴다.
	h("POST /api/trash", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		dst, err := ws.trash(r.URL.Query().Get("path"))
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		writeJSON(w, map[string]any{"ok": true, "trash": dst})
	})

	h("GET /api/events", serveEvents)

	h("GET /api/validate", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		writeJSON(w, ws.Validate(r.URL.Query().Get("mod")))
	})

	h("GET /api/export", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		mod := r.URL.Query().Get("mod")
		root, err := ws.resolve(mod)
		if err != nil || mod == "" {
			writeErr(w, 400, errors.New("모드를 고르세요"))
			return
		}
		w.Header().Set("Content-Type", "application/zip")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.zip"`, mod))
		zw := zip.NewWriter(w)
		defer zw.Close()
		filepath.Walk(root, func(p string, info os.FileInfo, err error) error {
			if err != nil || info.IsDir() || strings.HasSuffix(p, ".letheide-tmp") {
				return nil
			}
			rel, _ := filepath.Rel(filepath.Dir(root), p)
			f, err := zw.Create(filepath.ToSlash(rel))
			if err != nil {
				return err
			}
			b, _ := os.ReadFile(p)
			f.Write(b)
			return nil
		})
	})

	h("POST /api/toggle-mod", func(ws *Workspace, w http.ResponseWriter, r *http.Request) {
		var body struct{ Name string }
		json.NewDecoder(r.Body).Decode(&body)
		a, err := ws.resolve(body.Name)
		if err != nil || body.Name == "" {
			writeErr(w, 400, errors.New("모드 이름"))
			return
		}
		to := "DISABLED_" + body.Name
		if strings.HasPrefix(body.Name, "DISABLED_") {
			to = strings.TrimPrefix(body.Name, "DISABLED_")
		}
		if err := os.Rename(a, filepath.Join(ws.ModsDir(), to)); err != nil {
			writeErr(w, 500, err)
			return
		}
		writeJSON(w, map[string]any{"ok": true, "name": to})
	})
}

// modSummary: 모드 폴더의 파일 수, 가장 최근에 고친 시각, 대표 그림 (아주 큰 폴더는 앞 5000개까지만 센다)
// 대표 그림 = 인격 선택 그림(cg_) > 정보 화면(info_) > 편성 카드(profile_) > custom_sprites 의 아무 그림 > 아무 PNG
func modSummary(dir string) (files int, mtime int64, thumb string) {
	best := 9
	filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || files >= 5000 {
			return filepath.SkipDir
		}
		if d.IsDir() {
			if n := d.Name(); n == "_src" || strings.HasPrefix(n, ".") {
				return filepath.SkipDir
			}
			return nil
		}
		files++
		if fi, err := d.Info(); err == nil && fi.ModTime().Unix() > mtime {
			mtime = fi.ModTime().Unix()
		}
		n := strings.ToLower(d.Name())
		if !strings.HasSuffix(n, ".png") && !strings.HasSuffix(n, ".jpg") && !strings.HasSuffix(n, ".webp") {
			return nil
		}
		rank := 5
		switch {
		case strings.HasPrefix(n, "cg_"):
			rank = 1
		case strings.HasPrefix(n, "info_"):
			rank = 2
		case strings.HasPrefix(n, "profile_"):
			rank = 3
		case strings.Contains(filepath.ToSlash(p), "/custom_sprites/") && !strings.HasPrefix(n, "skill_") && !strings.HasPrefix(n, "bufficon_"):
			rank = 4
		}
		if rank < best {
			if rel, err := filepath.Rel(filepath.Dir(dir), p); err == nil {
				best, thumb = rank, filepath.ToSlash(rel)
			}
		}
		return nil
	})
	return
}
