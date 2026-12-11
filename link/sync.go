package main

// 사이트 → 게임 mods 동기화. 사이트가 원본이고, 이 프로그램이 넣은 파일만 지우거나 덮는다.
// 사용자가 게임 폴더에서 직접 고친 파일은 덮기 전에 백업 폴더로 옮겨 둔다.

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

type remoteFile struct {
	Path string `json:"path"`
	Size int64  `json:"size"`
	Sum  string `json:"sum"`
}

// syncState 는 우리가 마지막으로 넣은 파일과 그 해시 (mods/.letheide-link.json)
type syncState struct {
	Files map[string]string `json:"files"`
	// 이 목록을 만든 사이트 계정 (토큰 해시). 다른 계정의 연결 프로그램이 같은 게임 폴더를 쓰면
	// 남의 목록을 '내가 넣었다가 사이트에서 빠진 파일'로 보고 지우게 된다 — 그래서 주인이 다르면 목록을 넘겨받지 않는다
	Owner string `json:"owner,omitempty"`
}

func (l *Link) modsDir() string { return filepath.Join(l.cfg.LetheDir, "mods") }

func (l *Link) statePath() string { return filepath.Join(l.modsDir(), ".letheide-link.json") }

func (l *Link) loadState() *syncState {
	st := &syncState{Files: map[string]string{}}
	if b, err := os.ReadFile(l.statePath()); err == nil {
		json.Unmarshal(b, st)
	}
	if st.Files == nil {
		st.Files = map[string]string{}
	}
	me := l.owner()
	if st.Owner != "" && st.Owner != me {
		log.Printf("⚠ 이 게임 폴더는 다른 사이트 계정의 연결 프로그램이 관리하던 곳이에요 — 그쪽 파일은 지우지 않고 새로 시작해요")
		st.Files = map[string]string{}
	}
	st.Owner = me
	return st
}

func (l *Link) owner() string {
	h := sha256.Sum256([]byte(l.base + "|" + l.token))
	return hex.EncodeToString(h[:8])
}

func (l *Link) saveState(st *syncState) {
	b, _ := json.MarshalIndent(st, "", " ")
	os.WriteFile(l.statePath(), b, 0o644)
}

func fileSum(p string) string {
	f, err := os.Open(p)
	if err != nil {
		return ""
	}
	defer f.Close()
	h := sha256.New()
	io.Copy(h, f)
	return hex.EncodeToString(h.Sum(nil))
}

func safeRel(rel string) bool {
	if rel == "" || strings.HasPrefix(rel, "/") || strings.Contains(rel, "\\") || strings.Contains(rel, ":") {
		return false
	}
	for _, p := range strings.Split(rel, "/") {
		if p == "" || p == "." || p == ".." {
			return false
		}
	}
	return !strings.HasPrefix(rel, ".letheide")
}

func (l *Link) backupDir() string {
	return filepath.Join(filepath.Dir(l.cfg.LetheDir), "letheide-link-backup", time.Now().Format("20060102-150405"))
}

func (l *Link) backup(rel string) {
	src := filepath.Join(l.modsDir(), filepath.FromSlash(rel))
	dst := filepath.Join(l.backupDir(), filepath.FromSlash(rel))
	os.MkdirAll(filepath.Dir(dst), 0o755)
	if os.Rename(src, dst) == nil {
		log.Printf("게임 폴더에서 바뀐 파일을 백업했어요: %s", dst)
	}
}

func (l *Link) syncOnce() error {
	if err := os.MkdirAll(l.modsDir(), 0o755); err != nil {
		return err
	}
	resp, err := l.http.Get(l.ep("/manifest"))
	if err != nil {
		return err
	}
	var man struct {
		Files []remoteFile `json:"files"`
		Gen   int64        `json:"gen"`
	}
	err = readResp(resp, &man)
	resp.Body.Close()
	if err != nil {
		return err
	}
	st := l.loadState()
	remote := map[string]remoteFile{}
	changed := 0
	newSprites := 0
	for _, f := range man.Files {
		if !safeRel(f.Path) {
			continue
		}
		remote[f.Path] = f
		local := filepath.Join(l.modsDir(), filepath.FromSlash(f.Path))
		cur := ""
		if _, err := os.Stat(local); err == nil {
			cur = fileSum(local)
		}
		if cur == f.Sum {
			st.Files[f.Path] = f.Sum
			continue
		}
		if cur != "" && cur != st.Files[f.Path] {
			l.backup(f.Path)
		}
		if err := l.download(f, local); err != nil {
			return fmt.Errorf("%s: %v", f.Path, err)
		}
		st.Files[f.Path] = f.Sum
		changed++
		if cur == "" && strings.Contains(f.Path, "/custom_sprites/") {
			newSprites++
		}
		log.Printf("받음  %s", f.Path)
	}
	// 사이트에서 없어진 파일: 우리가 넣은 그대로면 지우고, 손댔으면 백업
	var gone []string
	for rel, sum := range st.Files {
		if _, ok := remote[rel]; ok {
			continue
		}
		local := filepath.Join(l.modsDir(), filepath.FromSlash(rel))
		if cur := fileSum(local); cur != "" {
			if cur == sum {
				os.Remove(local)
			} else {
				l.backup(rel)
			}
			log.Printf("지움  %s", rel)
			changed++
		}
		gone = append(gone, rel)
	}
	for _, rel := range gone {
		delete(st.Files, rel)
		l.pruneDirs(filepath.Dir(filepath.Join(l.modsDir(), filepath.FromSlash(rel))))
	}
	l.saveState(st)
	// 바뀐 게 있거나 새 적용 번호를 받았으면 사이트에 알린다 (화면의 '게임에 들어갔어요')
	if changed > 0 || man.Gen != l.gen {
		l.postJSON("/synced", map[string]any{"changed": changed, "gen": man.Gen}, nil)
		l.gen = man.Gen
	}
	if changed > 0 {
		log.Printf("동기화 %d개 — 게임에서 8 키로 다시 읽으세요", changed)
	}
	// 처음 넣은 그림: Lethe 가 "그림 없음"을 기억해 둬서 8 키로는 안 바뀐다. LetheHotEnums 0.2 부터 8 키 때 그 기억을 지운다
	if newSprites > 0 && !versionAtLeast(l.hotEnumsVersion(), 0, 2) {
		log.Printf("새 그림 %d개 — LetheHotEnums 0.2 이상이 없어서 게임을 다시 켜야 보여요", newSprites)
	}
	return nil
}

var semver = regexp.MustCompile(`(\d+)\.(\d+)\.(\d+)`)

// BepInPlugin("…", "Lethe Hot Enums", "0.3.0") 속성 값: 길이 바이트 + 이름, 길이 바이트 + 버전
var hotEnumsAttr = regexp.MustCompile(`Lethe Hot Enums[\x01-\x20](\d+\.\d+\.\d+)`)

// hotEnumsVersion 은 게임 BepInEx/plugins/LetheHotEnums.dll 의 BepInPlugin 버전 (없으면 "")
func (l *Link) hotEnumsVersion() string {
	b, err := os.ReadFile(filepath.Join(filepath.Dir(l.cfg.LetheDir), "LetheHotEnums.dll"))
	if err != nil {
		return ""
	}
	if m := hotEnumsAttr.FindSubmatch(b); m != nil {
		return string(m[1])
	}
	return "0.0.0" // 있긴 한데 버전을 못 읽음 → 옛것으로 친다
}

func versionAtLeast(v string, major, minor int) bool {
	m := semver.FindStringSubmatch(v)
	if m == nil {
		return false
	}
	a, _ := strconv.Atoi(m[1])
	b, _ := strconv.Atoi(m[2])
	return a > major || (a == major && b >= minor)
}

// pruneDirs 는 mods 아래 빈 폴더를 위로 올라가며 지운다
func (l *Link) pruneDirs(d string) {
	root := filepath.Clean(l.modsDir())
	for {
		d = filepath.Clean(d)
		if d == root || !strings.HasPrefix(d, root+string(filepath.Separator)) {
			return
		}
		if os.Remove(d) != nil { // 비어 있지 않으면 실패
			return
		}
		d = filepath.Dir(d)
	}
}

func (l *Link) download(f remoteFile, dst string) error {
	resp, err := l.http.Get(l.ep("/file?path=" + url.QueryEscape(f.Path)))
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return readResp(resp, nil)
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	tmp := dst + ".letheide-tmp"
	out, err := os.Create(tmp)
	if err != nil {
		return err
	}
	h := sha256.New()
	_, err = io.Copy(io.MultiWriter(out, h), resp.Body)
	out.Close()
	if err == nil && hex.EncodeToString(h.Sum(nil)) != f.Sum {
		err = errors.New("받는 중 내용이 바뀌었어요 (다음에 다시 받음)")
	}
	if err != nil {
		os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, dst)
}

// ── dumpedData 올리기

func (l *Link) dumpFiles() ([]string, string) {
	root := filepath.Join(l.cfg.LetheDir, "dumpedData")
	var files []string
	sig := sha256.New()
	for _, sub := range []string{"limbus_data", filepath.Join("limbus_locale", "KR")} {
		filepath.Walk(filepath.Join(root, sub), func(p string, info os.FileInfo, err error) error {
			if err != nil || info.IsDir() || !strings.EqualFold(filepath.Ext(p), ".json") {
				return nil
			}
			files = append(files, p)
			fmt.Fprintf(sig, "%s|%d|%d\n", p, info.Size(), info.ModTime().UnixNano())
			return nil
		})
	}
	sort.Strings(files)
	for _, p := range l.langFiles() {
		if info, err := os.Stat(p); err == nil {
			fmt.Fprintf(sig, "%s|%d|%d\n", p, info.Size(), info.ModTime().UnixNano())
		}
	}
	return files, hex.EncodeToString(sig.Sum(nil))[:24]
}

// 덤프에는 한국어(KR)만 있어서, 영어·일본어 버프 이름은 게임 폴더의 원본 글에서 모아 같이 올린다.
// 게임 폴더: Localize/<en|jp>/<EN|JP>_Bufs*.json → 올리는 쪽: limbus_locale/<EN|JP>/bufList.json (id·이름만)
var otherLangs = []struct{ dir, up string }{{"en", "EN"}, {"jp", "JP"}}

func (l *Link) localizeDir() string {
	return filepath.Join(l.gameDir(), "LimbusCompany_Data", "Assets", "Resources_moved", "Localize")
}

func (l *Link) langFiles() []string {
	var out []string
	for _, g := range otherLangs {
		m, _ := filepath.Glob(filepath.Join(l.localizeDir(), g.dir, g.up+"_Bufs*.json"))
		sort.Strings(m)
		out = append(out, m...)
	}
	return out
}

// langBufs 는 올릴 글 파일들 (zip 안 경로 → 내용). 게임 폴더에 없으면 비어 있다.
func (l *Link) langBufs() map[string][]byte {
	out := map[string][]byte{}
	for _, g := range otherLangs {
		m, _ := filepath.Glob(filepath.Join(l.localizeDir(), g.dir, g.up+"_Bufs*.json"))
		sort.Strings(m)
		type item struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		}
		var list []item
		seen := map[string]bool{}
		for _, p := range m {
			b, err := os.ReadFile(p)
			if err != nil {
				continue
			}
			var f struct {
				DataList []item `json:"dataList"`
			}
			if json.Unmarshal([]byte(strings.TrimPrefix(string(b), "\ufeff")), &f) != nil {
				continue
			}
			for _, e := range f.DataList {
				if e.ID != "" && e.Name != "" && !seen[e.ID] {
					seen[e.ID] = true
					list = append(list, e)
				}
			}
		}
		if len(list) > 0 {
			b, _ := json.Marshal(map[string]any{"dataList": list})
			out["dumpedData/limbus_locale/"+g.up+"/bufList.json"] = b
		}
	}
	return out
}

func (l *Link) dumpOnce() error {
	if l.noDump {
		return nil
	}
	files, sig := l.dumpFiles()
	if len(files) == 0 || sig == l.cfg.DumpSig {
		return nil
	}
	root := filepath.Join(l.cfg.LetheDir, "dumpedData")
	pr, pw := io.Pipe()
	go func() {
		zw := zip.NewWriter(pw)
		for _, p := range files {
			rel, _ := filepath.Rel(root, p)
			w, err := zw.Create("dumpedData/" + filepath.ToSlash(rel))
			if err != nil {
				pw.CloseWithError(err)
				return
			}
			f, err := os.Open(p)
			if err != nil {
				continue
			}
			io.Copy(w, f)
			f.Close()
		}
		for name, b := range l.langBufs() {
			if w, err := zw.Create(name); err == nil {
				w.Write(b)
			}
		}
		pw.CloseWithError(zw.Close())
	}()
	log.Printf("게임 데이터(dumpedData) %d개 파일을 올리는 중…", len(files))
	resp, err := l.http.Post(l.ep("/dump"), "application/zip", pr)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	var r struct{ Files int }
	if err := readResp(resp, &r); err != nil {
		return err
	}
	l.cfg.DumpSig = sig
	l.cfg.save()
	log.Printf("게임 데이터를 올렸어요 (%d개)", r.Files)
	return nil
}
