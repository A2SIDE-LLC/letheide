// 에셋 보기 — UABEA 대신 쓰는 내 컴 전용 화면.
// 127.0.0.1 에만 열고(주소에 무작위 열쇠), 실제로 여는 건 게임 안 LetheHotEnums 의 AssetBrowser 가 한다:
// <Lethe>/letheide-test/assets/req-<id>.json 을 쓰면 게임이 res-<id>.json (+ <id>.png) 로 답한다.
// 원작 그림은 이 컴 밖으로 안 나간다 — 사이트엔 보기 주소만 알리고, 내보내기도 내 게임 모드 폴더에만 한다.
package main

import (
	"archive/zip"
	"crypto/rand"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

//go:embed viewer.html
var viewerHTML []byte

type assetKey struct {
	K     string `json:"k"`
	T     string `json:"t"`
	ID    string `json:"id"`
	Label string `json:"label,omitempty"` // 한국어 이름으로 찾았을 때 그 이름
}

type assetView struct {
	l     *Link
	addr  string // 127.0.0.1:port
	tok   string
	mu    sync.Mutex
	keys  []assetKey
	kmod  time.Time
	idx   map[string][]int // 숫자 덩어리 · 파일 이름 → 에셋 (한국어 이름 찾기용)
	names []nameEnt
	seq   int
	thmu  sync.Mutex // 미리보기는 한 번에 하나씩 게임에 부탁한다 (게임이 버벅이지 않게)
}

func (l *Link) assetsDir() string { return filepath.Join(l.testDir(), "assets") }

// startAssetView 는 보기 화면을 띄우고 주소를 돌려준다 (실패하면 "")
func (l *Link) startAssetView() string {
	b := make([]byte, 12)
	rand.Read(b)
	v := &assetView{l: l, tok: hex.EncodeToString(b)}
	// 되도록 같은 포트 (즐겨찾기가 계속 맞게) — 열쇠는 켤 때마다 바뀐다
	ln, err := net.Listen("tcp", "127.0.0.1:47390")
	if err != nil {
		ln, err = net.Listen("tcp", "127.0.0.1:0")
	}
	if err != nil {
		log.Printf("⚠ 에셋 보기: %v", err)
		return ""
	}
	v.addr = ln.Addr().String()
	go http.Serve(ln, v)
	return "http://" + v.addr + "/a/" + v.tok + "/"
}

func (v *assetView) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// 다른 사이트가 이름만 바꿔(DNS 리바인딩) 들어오지 못하게 Host 를 확인
	if h := r.Host; h != v.addr && h != strings.Replace(v.addr, "127.0.0.1", "localhost", 1) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	pre := "/a/" + v.tok + "/"
	if !strings.HasPrefix(r.URL.Path, pre) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Frame-Options", "DENY")
	switch p := strings.TrimPrefix(r.URL.Path, pre); {
	case p == "":
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'")
		w.Write(viewerHTML)
	case p == "locale.json":
		serveViewerLocale(w, r)
	case p == "status":
		st :=map[string]any{"game": findGame() != nil, "keys": len(v.keys)}
		// 게임 플러그인이 적은 바꿔치기 결과 (custom_replace)
		if b, err := os.ReadFile(filepath.Join(v.l.testDir(), "replace.json")); err == nil && json.Valid(b) {
			st["replace"] = json.RawMessage(b)
		}
		writeJSON(w, st)
	case p == "keys":
		v.handleKeys(w, r)
	case p == "req" && r.Method == http.MethodPost:
		var q map[string]any
		if json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&q) != nil {
			http.Error(w, "bad", http.StatusBadRequest)
			return
		}
		typ, _ := q["type"].(string)
		op, _ := q["op"].(string)
		qq := map[string]any{}
		for k, x := range q {
			qq[k] = x
		}
		res, err := v.ask(q, 90*time.Second)
		if err != nil {
			writeJSON(w, map[string]any{"error": err.Error()})
			return
		}
		// 스프라이트 목록(애니메이션 클립 속 그림)·JSON 덤프·뼈대 있는 glb 는 게임 안에선 못 만들어서 번들 파일에서 읽어 붙인다
		if op == "load" && typ != "UnityEngine.Sprite" && typ != "UnityEngine.Texture2D" {
			res = v.addSprites(res, qq)
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(res)
	case strings.HasPrefix(p, "file/"):
		// 게임이 꺼낸 그림·소리·모델·원본 바이트. ?n= 을 주면 그 이름으로 내려받게
		name := strings.TrimPrefix(p, "file/")
		m := assetFile.FindStringSubmatch(name)
		if m == nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", map[string]string{"png": "image/png", "wav": "audio/wav", "obj": "text/plain; charset=utf-8", "bin": "application/octet-stream", "json": "application/json", "glb": "model/gltf-binary"}[m[1]])
		if n := r.URL.Query().Get("n"); n != "" {
			w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(n))
		}
		http.ServeFile(w, r, filepath.Join(v.l.assetsDir(), name))
	case p == "obundles": // 게임 없이: 번들 파일 목록 · 번들 안 객체 · 객체 열기 · 아무 번들 파일 열기
		cat, cr, sd := v.l.offlineDirs()
		w.Header().Set("Content-Type", "application/json")
		w.Write(offlineBundles(cat, cr, sd))
	case p == "obundle":
		cat, cr, sd := v.l.offlineDirs()
		w.Header().Set("Content-Type", "application/json")
		w.Write(offlineBundle(cat, cr, sd, r.URL.Query().Get("id")))
	case p == "oobject" && r.Method == http.MethodPost:
		var q struct{ Bundle, File, Pid string }
		if json.NewDecoder(io.LimitReader(r.Body, 1<<12)).Decode(&q) != nil {
			http.Error(w, "bad", http.StatusBadRequest)
			return
		}
		dir := v.l.assetsDir()
		os.MkdirAll(dir, 0o755)
		v.clean(dir)
		v.mu.Lock()
		v.seq++
		id := strconv.FormatInt(time.Now().UnixMilli(), 36) + strconv.Itoa(v.seq) + "b"
		v.mu.Unlock()
		cat, cr, sd := v.l.offlineDirs()
		w.Header().Set("Content-Type", "application/json")
		w.Write(offlineObject(cat, cr, sd, dir, id, q.Bundle, q.File, q.Pid))
	case p == "oopen" && r.Method == http.MethodPost:
		var q struct{ Path string }
		json.NewDecoder(io.LimitReader(r.Body, 1<<12)).Decode(&q)
		tok, err := offlineOpenFile(strings.Trim(strings.TrimSpace(q.Path), `"'`))
		if err != nil {
			writeJSON(w, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, map[string]any{"id": tok})
	case p == "setfield" && r.Method == http.MethodPost:
		v.handleSetField(w, r)
	case p == "spritezip":
		v.handleSpriteZip(w, r)
	case strings.HasPrefix(p, "spine/"):
		v.handleSpineZip(w, r, strings.TrimPrefix(p, "spine/"))
	case p == "thumb":
		v.handleThumb(w, r)
	case p == "mods":
		var mods []string
		ents, _ := os.ReadDir(v.l.modsDir())
		for _, e := range ents {
			if e.IsDir() && !strings.HasPrefix(e.Name(), ".") {
				mods = append(mods, e.Name())
			}
		}
		writeJSON(w, map[string]any{"mods": mods})
	case p == "export" && r.Method == http.MethodPost:
		v.handleExport(w, r)
	default:
		http.NotFound(w, r)
	}
}

func writeJSON(w http.ResponseWriter, x any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(x)
}

// ask 는 게임에 요청을 넣고 답을 기다린다
func (v *assetView) ask(q map[string]any, wait time.Duration) ([]byte, error) {
	dir := v.l.assetsDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	v.clean(dir)
	v.mu.Lock()
	v.seq++
	id := strconv.FormatInt(time.Now().UnixMilli(), 36) + strconv.Itoa(v.seq)
	v.mu.Unlock()
	// 게임이 꺼져 있으면(또는 시험용 offline) 번들 파일을 직접 읽는다 — 그림·글·필드까지, 소리·모델·Spine 꺼내기는 게임에서만
	if off, _ := q["offline"].(bool); off || findGame() == nil {
		if op, _ := q["op"].(string); op != "load" {
			return nil, errors.New("게임이 꺼져 있어요 — 열린 번들 보기는 게임을 켜야 돼요")
		}
		delete(q, "offline")
		cat, cacheRoot, streamingDir := v.l.offlineDirs()
		return offlineLoad(cat, cacheRoot, streamingDir, dir, id, q), nil
	}
	delete(q, "id")
	b, _ := json.Marshal(q)
	tmp := filepath.Join(dir, "tmp-"+id)
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return nil, err
	}
	req := filepath.Join(dir, "req-"+id+".json")
	if err := os.Rename(tmp, req); err != nil { // 반쯤 쓴 파일을 게임이 읽지 않게
		return nil, err
	}
	res := filepath.Join(dir, "res-"+id+".json")
	end := time.Now().Add(wait)
	for time.Now().Before(end) {
		if b, err := os.ReadFile(res); err == nil && len(b) > 0 && json.Valid(b) {
			os.Remove(res)
			return b, nil
		}
		time.Sleep(100 * time.Millisecond)
	}
	os.Remove(req)
	if _, err := os.Stat(req); err == nil {
		return nil, errors.New("게임이 답하지 않아요 (로비까지 들어갔는지, 게임 플러그인이 최신인지 확인)")
	}
	return nil, errors.New("게임이 너무 오래 걸려요")
}

// clean 은 15분 지난 그림·답을 치운다
func (v *assetView) clean(dir string) {
	ents, _ := os.ReadDir(dir)
	for _, e := range ents {
		info, err := e.Info()
		if err != nil || time.Since(info.ModTime()) <= 15*time.Minute {
			continue
		}
		if !e.IsDir() {
			os.Remove(filepath.Join(dir, e.Name()))
		} else if spineDir.MatchString(e.Name()) { // Spine 묶음 폴더 (게임이 만든 것만)
			os.RemoveAll(filepath.Join(dir, e.Name()))
		}
	}
}

var (
	assetFile = regexp.MustCompile(`^[a-z0-9]+\.(png|wav|obj|bin|json|glb)$`)
	spineDir  = regexp.MustCompile(`^[a-z0-9]+\.spine$`)
)

func (v *assetView) addSprites(res []byte, q map[string]any) []byte {
	var m map[string]any
	if json.Unmarshal(res, &m) != nil || m["offline"] == true || m["error"] != nil {
		return res
	}
	v.mu.Lock()
	v.seq++
	id := strconv.FormatInt(time.Now().UnixMilli(), 36) + strconv.Itoa(v.seq) + "x"
	v.mu.Unlock()
	cat, cacheRoot, streamingDir := v.l.offlineDirs()
	var o map[string]any
	if json.Unmarshal(offlineLoad(cat, cacheRoot, streamingDir, v.l.assetsDir(), id, q), &o) != nil {
		return res
	}
	// 게임이 준 것을 우선하고, 게임 안에선 못 만드는 것(스프라이트 목록·JSON 덤프·뼈대 있는 glb)만 붙인다
	for _, k := range []string{"sprites", "dump", "dumpInfo", "glb", "glbInfo"} {
		if m[k] == nil && o[k] != nil {
			m[k] = o[k]
		}
	}
	if b, err := json.Marshal(m); err == nil {
		return b
	}
	return res
}

// 필드 값 하나 고치기 → <모드>/custom_replace/<키>.fields.json 에 합친다. 게임 플러그인이 2초 안에 다시 싣는다.
// comp 가 있으면 프리팹 컴포넌트("경로|형식"), 없으면 에셋 자체. value 가 null 이면 그 필드를 바꿔치기 파일에서 뺀다
func (v *assetView) handleSetField(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Mod, Key, Comp, Field string
		Value                 json.RawMessage
	}
	if json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&q) != nil || q.Field == "" ||
		!safeName.MatchString(q.Mod) || strings.HasPrefix(q.Mod, ".") || !validReplaceKey(q.Key) {
		writeJSON(w, map[string]any{"error": "모드·이름이 올바르지 않아요"})
		return
	}
	modDir := filepath.Join(v.l.modsDir(), q.Mod)
	if st, err := os.Stat(modDir); err != nil || !st.IsDir() {
		writeJSON(w, map[string]any{"error": "그 모드 폴더가 없어요"})
		return
	}
	rel := "custom_replace/" + q.Key + ".fields.json"
	dst := filepath.Join(modDir, filepath.FromSlash(rel))
	doc := map[string]any{}
	if b, err := os.ReadFile(dst); err == nil {
		json.Unmarshal(b, &doc)
	}
	var group map[string]any
	if q.Comp != "" {
		comps, _ := doc["components"].(map[string]any)
		if comps == nil {
			comps = map[string]any{}
			doc["components"] = comps
		}
		group, _ = comps[q.Comp].(map[string]any)
		if group == nil {
			group = map[string]any{}
			comps[q.Comp] = group
		}
	} else {
		group, _ = doc["fields"].(map[string]any)
		if group == nil {
			group = map[string]any{}
			doc["fields"] = group
		}
	}
	var val any
	if json.Unmarshal(q.Value, &val) != nil || val == nil {
		delete(group, q.Field)
	} else {
		group[q.Field] = val
	}
	b, _ := json.MarshalIndent(doc, "", "  ")
	os.MkdirAll(filepath.Dir(dst), 0o755)
	if err := os.WriteFile(dst, b, 0o644); err != nil {
		writeJSON(w, map[string]any{"error": err.Error()})
		return
	}
	log.Printf("에셋 보기: %s/%s 에 %s 바꿈 (이 컴에만)", q.Mod, rel, q.Field)
	writeJSON(w, map[string]any{"ok": true, "path": q.Mod + "/" + rel})
}

// 스프라이트 여러 장을 zip 하나로: ?n=폴더이름&f=<파일>|<이름> …
func (v *assetView) handleSpriteZip(w http.ResponseWriter, r *http.Request) {
	n := safeFile(r.URL.Query().Get("n"))
	if n == "" {
		n = "sprites"
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(n+".zip"))
	zw := zip.NewWriter(w)
	used := map[string]int{}
	for _, f := range r.URL.Query()["f"] {
		file, name, _ := strings.Cut(f, "|")
		if !resPng.MatchString(file) {
			continue
		}
		b, err := os.ReadFile(filepath.Join(v.l.assetsDir(), file))
		if err != nil {
			continue
		}
		name = safeFile(name)
		if name == "" {
			name = strings.TrimSuffix(file, ".png")
		}
		if used[name]++; used[name] > 1 { // 같은 이름 스프라이트
			name += "_" + strconv.Itoa(used[name])
		}
		if zf, err := zw.Create(n + "/" + name + ".png"); err == nil {
			zf.Write(b)
		}
	}
	zw.Close()
}

// safeFile: 파일 이름에 못 쓰는 글자를 _ 로
func safeFile(s string) string {
	return strings.Map(func(c rune) rune {
		if strings.ContainsRune(`\/:*?"<>|`, c) || c < 32 {
			return '_'
		}
		return c
	}, strings.TrimSpace(s))
}

// Spine 묶음 폴더를 zip 으로 묶어 내려받게 한다
func (v *assetView) handleSpineZip(w http.ResponseWriter, r *http.Request, name string) {
	if !spineDir.MatchString(name) {
		http.NotFound(w, r)
		return
	}
	dir := filepath.Join(v.l.assetsDir(), name)
	if _, err := os.Stat(dir); err != nil {
		http.NotFound(w, r)
		return
	}
	n := r.URL.Query().Get("n")
	if n == "" {
		n = "spine"
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(n+".zip"))
	zw := zip.NewWriter(w)
	filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		rel, _ := filepath.Rel(dir, p)
		b, err := os.ReadFile(p)
		if err != nil {
			return nil
		}
		if f, err := zw.Create(n + "/" + filepath.ToSlash(rel)); err == nil {
			f.Write(b)
		}
		return nil
	})
	zw.Close()
}

// loadKeys 는 게임이 받아 둔 주소록 파일(catalog_S1.bin)을 직접 읽는다 — 게임이 꺼져 있어도 목록은 보인다.
// 파일이 바뀌었거나(게임 업데이트) 새로고침이면 다시 읽는다
func (v *assetView) loadKeys(refresh bool) error {
	f := v.l.findCatalog()
	if f == "" {
		return errors.New("게임 주소록 파일(catalog_S1.bin)을 못 찾았어요 — 게임을 한 번 켜서 로비까지 들어가 주세요")
	}
	st, err := os.Stat(f)
	if err != nil {
		return err
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	if !refresh && len(v.keys) > 0 && !st.ModTime().After(v.kmod) {
		return nil
	}
	keys, err := readCatalog(f)
	if err != nil {
		return err
	}
	keys = append(keys, v.l.oldCatalogKeys()...)
	sort.Slice(keys, func(i, j int) bool { return keys[i].K < keys[j].K })
	v.keys, v.kmod = keys, st.ModTime()
	v.idx, v.names = buildKeyIndex(keys), v.l.loadNames()
	return nil
}

// handleKeys: ?q=검색어(띄어쓰기=모두 포함) &t=형식 &refresh=1 → 앞 500개
func (v *assetView) handleKeys(w http.ResponseWriter, r *http.Request) {
	if err := v.loadKeys(r.URL.Query().Get("refresh") == "1"); err != nil {
		writeJSON(w, map[string]any{"error": err.Error()})
		return
	}
	var words, hangul []string
	for _, w := range strings.Fields(strings.ToLower(r.URL.Query().Get("q"))) {
		if hasHangul(w) {
			hangul = append(hangul, w)
		} else {
			words = append(words, w)
		}
	}
	t := r.URL.Query().Get("t")
	v.mu.Lock()
	defer v.mu.Unlock()
	// 한국어가 섞이면 게임 데이터 이름으로 ID 를 찾아 그 에셋만 (나머지 낱말은 에셋 이름에서 거른다)
	var byName map[int]string
	var found []string
	if len(hangul) > 0 {
		// 영어·숫자 낱말도 이름에 먼저 맞춰 본다 ("이상 LCB") — 이름에 없을 때만 에셋 이름에서 거른다
		all := append(append([]string{}, hangul...), words...)
		if byName, found = findByName(v.names, v.idx, all); len(byName) > 0 {
			words = nil
		} else {
			byName, found = findByName(v.names, v.idx, hangul)
		}
	}
	off, _ := strconv.Atoi(r.URL.Query().Get("o"))
	types := map[string]int{}
	out := []assetKey{}
	total := 0
next:
	for i, k := range v.keys {
		if byName != nil {
			lbl, ok := byName[i]
			if !ok {
				continue
			}
			k.Label = lbl
		}
		lk := strings.ToLower(k.K + " " + k.ID)
		for _, wd := range words {
			if !strings.Contains(lk, wd) {
				continue next
			}
		}
		types[k.T]++
		if t != "" && k.T != t && !(t == "-" && k.T == "") {
			continue
		}
		total++
		out = append(out, k)
	}
	if byName != nil { // 이름별로 모아 보이게
		sort.SliceStable(out, func(i, j int) bool { return out[i].Label < out[j].Label })
	}
	if off > len(out) || off < 0 {
		off = len(out)
	}
	out = out[off:min(len(out), off+500)]
	res := map[string]any{"total": total, "all": len(v.keys), "items": out, "types": types, "offset": off}
	if len(hangul) > 0 {
		res["found"] = found
		if len(v.names) == 0 {
			res["warn"] = "게임 데이터(dumpedData)가 없어서 한국어 이름으로 못 찾아요 — 게임을 한 번 켜 주세요"
		}
	}
	writeJSON(w, res)
}

func validReplaceKey(k string) bool {
	return replaceKey.MatchString(k) && !strings.Contains(k, "..") && !strings.HasPrefix(k, "/")
}

var replaceKey = regexp.MustCompile(`^[A-Za-z0-9_\-. ()/]+$`)

var safeName = regexp.MustCompile(`^[A-Za-z0-9_\-.]+$`)

// handleExport: 게임이 만든 그림을 내 게임 모드의 custom_sprites 로 복사 (사이트엔 안 올라감)
func (v *assetView) handleExport(w http.ResponseWriter, r *http.Request) {
	var q struct{ Png, Mod, Name, Replace string } // Replace = 게임 주소록 이름 → custom_replace/<이름>.png
	if json.NewDecoder(io.LimitReader(r.Body, 1<<12)).Decode(&q) != nil ||
		!regexp.MustCompile(`^[a-z0-9]+\.(png|bin)$`).MatchString(q.Png) ||
		!safeName.MatchString(q.Mod) || strings.HasPrefix(q.Mod, ".") ||
		!safeName.MatchString(q.Name) || strings.HasPrefix(q.Name, ".") {
		writeJSON(w, map[string]any{"error": "이름에 영문·숫자·_-. 만 써 주세요"})
		return
	}
	raw := strings.HasSuffix(q.Png, ".bin") // TextAsset 원본 → custom_replace/<키> 그대로
	if raw && q.Replace == "" {
		writeJSON(w, map[string]any{"error": "글 원본은 바꿔치기용으로만 꺼낼 수 있어요"})
		return
	}
	if !raw && !strings.HasSuffix(strings.ToLower(q.Name), ".png") {
		q.Name += ".png"
	}
	modDir := filepath.Join(v.l.modsDir(), q.Mod)
	if st, err := os.Stat(modDir); err != nil || !st.IsDir() {
		writeJSON(w, map[string]any{"error": "그 모드 폴더가 없어요"})
		return
	}
	b, err := os.ReadFile(filepath.Join(v.l.assetsDir(), q.Png))
	if err != nil {
		writeJSON(w, map[string]any{"error": "그림이 지워졌어요 — 다시 열어 주세요"})
		return
	}
	rel := "custom_sprites/" + q.Name
	if q.Replace != "" {
		k := strings.TrimSuffix(q.Replace, ".png")
		if !validReplaceKey(k) {
			writeJSON(w, map[string]any{"error": "이 이름은 바꿔치기 파일 이름으로 못 써요"})
			return
		}
		rel = "custom_replace/" + k + ".png"
		if raw {
			rel = "custom_replace/" + q.Replace
		}
	}
	dst := filepath.Join(modDir, filepath.FromSlash(rel))
	if _, err := os.Stat(dst); err == nil {
		writeJSON(w, map[string]any{"error": "같은 이름 그림이 이미 있어요 — " + q.Mod + "/" + rel})
		return
	}
	os.MkdirAll(filepath.Dir(dst), 0o755)
	if err := os.WriteFile(dst, b, 0o644); err != nil {
		writeJSON(w, map[string]any{"error": err.Error()})
		return
	}
	log.Printf("에셋 보기: %s/%s 로 꺼냄 (이 컴에만)", q.Mod, rel)
	writeJSON(w, map[string]any{"ok": true, "path": q.Mod + "/" + rel})
}
