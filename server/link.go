package main

// 연결 프로그램(letheide-link) 쪽 API.
// 사용자 PC 에서 돌며 ① [게임에 적용] 한 모드를 게임 mods 폴더로 내려받고 ② dumpedData 를 올리고
// ③ 유니티로 파티클 번들을 빌드한다. 인증은 개인 MCP 토큰과 같은 비밀값.

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// 연결 프로그램이 맞춰 빌드해야 하는 유니티 (게임 UnityPlayer.dll 기준)
const (
	gameUnityVersion   = "6000.3.12f1"
	gameUnityChangeset = "fca03ac9b0d5"
)

type LinkInfo struct {
	Boot     string         `json:"boot,omitempty"` // 연결 프로그램을 켤 때마다 바뀜 (0.3.6 부터)
	Version  string         `json:"version"`
	OS       string         `json:"os"`
	LetheDir string         `json:"letheDir"`
	Unity    string         `json:"unity"`            // 찾은 유니티 경로 ("" = 없음)
	UnityMsg string         `json:"unityMsg"`         // 사람이 읽을 상태
	Synced   int64          `json:"synced"`           // 마지막 동기화 (unix)
	Gen      int64          `json:"gen"`              // 게임에 맞춰 둔 적용 번호 (0.2 부터)
	Game     map[string]any `json:"game,omitempty"`   // 게임 켜짐·플러그인·테스트 상태 (0.3 부터)
	Viewer   string         `json:"viewer,omitempty"` // 에셋 보기 — 사용자 컴의 127.0.0.1 주소 (0.3.7 부터)
	// 게임 모드 폴더에 있지만 사이트에서 넣은 게 아닌 모드 (디스코드 등에서 받은 것) — 가져오기 후보 (0.3.8 부터)
	LocalMods []LocalMod `json:"localMods,omitempty"`
}

type LocalMod struct {
	Name  string `json:"name"`
	Files int    `json:"files"`
	Bytes int64  `json:"bytes"`
}

// 에셋 보기 주소는 사용자 컴 안(127.0.0.1)만 받는다 — 다른 곳으로 보내는 링크가 화면에 뜨지 않게
var viewerURL = regexp.MustCompile(`^http://127\.0\.0\.1:\d{1,5}/a/[0-9a-f]{16,64}/$`)

type Job struct {
	ID      string          `json:"id"`
	Kind    string          `json:"kind"` // vfx
	Mod     string          `json:"mod"`
	Dir     string          `json:"dir"` // 번들을 둘 캐릭터 폴더 (모드 폴더 기준)
	Status  string          `json:"status"`
	Log     string          `json:"log,omitempty"`
	Out     string          `json:"out,omitempty"`
	Created int64           `json:"created"`
	Updated int64           `json:"updated"`
	Spec    json.RawMessage `json:"spec,omitempty"`
	Result  string          `json:"-"` // 테스트 요약 · 게임 로그 (MCP 가 읽음)
	// 사용자가 [강제 중지] 를 눌렀다 — 연결 프로그램이 보고 기다리기를 그만둔다. KillGame 이면 게임도 끈다
	Canceled bool `json:"canceled,omitempty"`
	KillGame bool `json:"killGame,omitempty"`
}

type linkState struct {
	mu   sync.Mutex
	seen time.Time
	info LinkInfo
	jobs []*Job
	wake chan struct{}
}

func (s *Site) link(u *User) *linkState {
	v, _ := s.links.LoadOrStore(u.ID, &linkState{wake: make(chan struct{}, 1)})
	return v.(*linkState)
}

func (l *linkState) connected() bool { return time.Since(l.seen) < 45*time.Second }

func (l *linkState) find(id string) *Job {
	for _, j := range l.jobs {
		if j.ID == id {
			return j
		}
	}
	return nil
}

func (l *linkState) snapshot() map[string]any {
	l.mu.Lock()
	defer l.mu.Unlock()
	jobs := make([]Job, 0, len(l.jobs))
	for i := len(l.jobs) - 1; i >= 0; i-- {
		j := *l.jobs[i]
		j.Spec = nil
		jobs = append(jobs, j)
	}
	return map[string]any{"connected": l.connected(), "seen": l.seen.Unix(), "info": l.info, "jobs": jobs, "unityVersion": gameUnityVersion}
}

// ── 파티클 빌드 작업

var safeBundle = regexp.MustCompile(`[^a-z0-9_]+`)

// queueVFX 는 dir/vfx/*.particle.json 을 모아 빌드 작업을 만든다.
func (s *Site) queueVFX(u *User, ws *Workspace, dir string) (*Job, error) {
	dir = strings.Trim(filepath.ToSlash(dir), "/")
	parts := strings.Split(dir, "/")
	if len(parts) < 2 {
		return nil, errors.New("캐릭터 폴더를 골라 주세요 (예: MyMod/motion_appearances/Guy)")
	}
	root, err := ws.resolve(dir)
	if err != nil {
		return nil, err
	}
	files, _ := filepath.Glob(filepath.Join(root, "vfx", "*.particle.json"))
	if len(files) == 0 {
		return nil, fmt.Errorf("%s/vfx 에 .particle.json 이 없어요", dir)
	}
	type prefab struct {
		Name string          `json:"name"`
		Spec json.RawMessage `json:"spec"`
	}
	spec := struct {
		Bundle   string            `json:"bundle"`
		Prefabs  []prefab          `json:"prefabs"`
		Textures map[string]string `json:"textures"`
	}{Textures: map[string]string{}}
	spec.Bundle = "lvfx_" + strings.Trim(safeBundle.ReplaceAllString(strings.ToLower(parts[0]+"_"+parts[len(parts)-1]), "_"), "_")
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			return nil, err
		}
		var v map[string]any
		if err := json.Unmarshal(stripJSONC(b), &v); err != nil {
			return nil, fmt.Errorf("%s 가 깨져 있어요", filepath.Base(f))
		}
		// 텍스처는 캐릭터 폴더 기준 경로 → 내용을 같이 보낸다
		var walk func(any)
		walk = func(x any) {
			switch t := x.(type) {
			case map[string]any:
				for k, c := range t {
					if tex, ok := c.(string); ok && k == "texture" && tex != "" {
						if _, done := spec.Textures[tex]; !done {
							if p, err := ws.resolve(dir + "/" + tex); err == nil {
								if tb, err := os.ReadFile(p); err == nil {
									spec.Textures[tex] = base64.StdEncoding.EncodeToString(tb)
								}
							}
						}
					}
					walk(c)
				}
			case []any:
				for _, c := range t {
					walk(c)
				}
			}
		}
		walk(v)
		raw, _ := json.Marshal(v)
		spec.Prefabs = append(spec.Prefabs, prefab{strings.TrimSuffix(filepath.Base(f), ".particle.json"), raw})
	}
	raw, _ := json.Marshal(spec)
	l := s.link(u)
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now().Unix()
	j := &Job{ID: randHex(8), Kind: "vfx", Mod: parts[0], Dir: dir, Status: "queued", Created: now, Updated: now, Spec: raw,
		Out: dir + "/" + spec.Bundle + ".bundle"}
	if !l.connected() {
		j.Log = "연결 프로그램이 꺼져 있어요 — 켜지면 이어서 빌드해요\n"
	}
	l.jobs = append(l.jobs, j)
	if len(l.jobs) > 30 {
		l.jobs = l.jobs[len(l.jobs)-30:]
	}
	select {
	case l.wake <- struct{}{}:
	default:
	}
	return j, nil
}

// ── 동기화용 목록 (해시는 mtime·크기가 같으면 재사용)

type hashEnt struct {
	mt   int64
	size int64
	sum  string
}

var hashCache sync.Map

type ManifestFile struct {
	Path string `json:"path"`
	Size int64  `json:"size"`
	Sum  string `json:"sum"`
}

func (ws *Workspace) manifest() []ManifestFile {
	var out []ManifestFile
	root := ws.ModsDir()
	filepath.Walk(root, func(p string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() || strings.HasSuffix(p, ".letheide-tmp") {
			return nil
		}
		rel, _ := filepath.Rel(root, p)
		var sum string
		if v, ok := hashCache.Load(p); ok && v.(hashEnt).mt == info.ModTime().UnixNano() && v.(hashEnt).size == info.Size() {
			sum = v.(hashEnt).sum
		} else {
			f, err := os.Open(p)
			if err != nil {
				return nil
			}
			h := sha256.New()
			io.Copy(h, f)
			f.Close()
			sum = hex.EncodeToString(h.Sum(nil))
			hashCache.Store(p, hashEnt{info.ModTime().UnixNano(), info.Size(), sum})
		}
		out = append(out, ManifestFile{filepath.ToSlash(rel), info.Size(), sum})
		return nil
	})
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out
}

func (s *Site) registerLink(mux *http.ServeMux) {
	lk := func(pattern string, fn func(u *User, l *linkState, w http.ResponseWriter, r *http.Request)) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			u := s.userByToken(r.PathValue("token"))
			if u == nil {
				writeErr(w, 404, errors.New("알 수 없는 연결 주소예요 (주소를 새로 만들었다면 새 주소를 넣어 주세요)"))
				return
			}
			l := s.link(u)
			l.mu.Lock()
			l.seen = time.Now()
			l.mu.Unlock()
			fn(u, l, w, r)
		})
	}

	lk("POST /link/{token}/hello", func(u *User, l *linkState, w http.ResponseWriter, r *http.Request) {
		var info LinkInfo
		json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&info)
		l.mu.Lock()
		info.Synced, info.Gen = l.info.Synced, l.info.Gen
		if !viewerURL.MatchString(info.Viewer) {
			info.Viewer = ""
		}
		// 연결 프로그램이 다시 켜졌으면 하던 작업은 끝을 못 알린다 — 계속 '진행 중'으로 남지 않게 정리
		restarted := l.info.Boot != "" && info.Boot != "" && info.Boot != l.info.Boot
		now := time.Now().Unix()
		for _, j := range l.jobs {
			if j.Status != "running" {
				continue
			}
			why := ""
			if restarted {
				why = "연결 프로그램이 다시 켜져서 이 작업이 끊겼어요"
			} else if now-j.Updated > 20*60 {
				why = "20분 동안 소식이 없어서 끊긴 것으로 봤어요"
			}
			if why != "" {
				j.Status, j.Log, j.Updated, j.Spec = "failed", tail(j.Log+why+"\n", 32<<10), now, nil
				j.Result = why
			}
		}
		l.info = info
		l.mu.Unlock()
		writeJSON(w, map[string]any{"user": u.Name, "unityVersion": gameUnityVersion, "unityChangeset": gameUnityChangeset, "dumpFP": u.DumpFP})
	})

	lk("GET /link/{token}/manifest", func(u *User, l *linkState, w http.ResponseWriter, r *http.Request) {
		files, gen, err := s.workspace(u).linkManifest()
		if err != nil {
			writeErr(w, 500, err)
			return
		}
		writeJSON(w, map[string]any{"files": files, "gen": gen})
	})

	lk("GET /link/{token}/file", func(u *User, l *linkState, w http.ResponseWriter, r *http.Request) {
		p, err := s.workspace(u).linkFile(r.URL.Query().Get("path"))
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		http.ServeFile(w, r, p)
	})

	lk("POST /link/{token}/synced", func(u *User, l *linkState, w http.ResponseWriter, r *http.Request) {
		var body struct {
			Changed int   `json:"changed"`
			Gen     int64 `json:"gen"`
		}
		json.NewDecoder(r.Body).Decode(&body)
		l.mu.Lock()
		if body.Changed > 0 {
			l.info.Synced = time.Now().Unix()
		}
		if body.Gen > l.info.Gen {
			l.info.Gen = body.Gen
		}
		l.mu.Unlock()
		writeJSON(w, map[string]any{"ok": true})
	})

	lk("POST /link/{token}/dump", func(u *User, l *linkState, w http.ResponseWriter, r *http.Request) {
		fp, n, err := s.ingestDump(r.Body)
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		s.setDump(u, fp)
		writeJSON(w, map[string]any{"ok": true, "files": n, "dumpFP": fp})
	})

	// 다음 작업을 기다린다 (롱폴링)
	lk("GET /link/{token}/jobs/next", func(u *User, l *linkState, w http.ResponseWriter, r *http.Request) {
		deadline := time.After(25 * time.Second)
		for {
			l.mu.Lock()
			for _, j := range l.jobs {
				if j.Status == "queued" {
					j.Status = "running"
					j.Updated = time.Now().Unix()
					l.mu.Unlock()
					writeJSON(w, j)
					return
				}
			}
			l.mu.Unlock()
			select {
			case <-l.wake:
			case <-deadline:
				w.WriteHeader(http.StatusNoContent)
				return
			case <-r.Context().Done():
				return
			}
		}
	})

	// 작업 상태 (연결 프로그램이 기다리는 동안 중지됐는지 본다)
	lk("GET /link/{token}/jobs/{id}", func(u *User, l *linkState, w http.ResponseWriter, r *http.Request) {
		l.mu.Lock()
		defer l.mu.Unlock()
		j := l.find(r.PathValue("id"))
		if j == nil {
			writeErr(w, 404, errors.New("없는 작업"))
			return
		}
		writeJSON(w, map[string]any{"status": j.Status, "canceled": j.Canceled, "killGame": j.KillGame})
	})

	lk("POST /link/{token}/jobs/{id}/log", func(u *User, l *linkState, w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(io.LimitReader(r.Body, 64<<10))
		l.mu.Lock()
		defer l.mu.Unlock()
		j := l.find(r.PathValue("id"))
		if j == nil {
			writeErr(w, 404, errors.New("없는 작업"))
			return
		}
		j.Log = tail(j.Log+string(b), 32<<10)
		j.Updated = time.Now().Unix()
		writeJSON(w, map[string]any{"ok": true})
	})

	// 끝: ok=1 이면 몸통이 번들, 아니면 실패 사유
	lk("POST /link/{token}/jobs/{id}/done", func(u *User, l *linkState, w http.ResponseWriter, r *http.Request) {
		l.mu.Lock()
		j := l.find(r.PathValue("id"))
		l.mu.Unlock()
		if j == nil {
			writeErr(w, 404, errors.New("없는 작업"))
			return
		}
		l.mu.Lock()
		canceled := j.Canceled
		l.mu.Unlock()
		if canceled { // 이미 중지로 끝낸 작업 — 늦게 온 결과는 버린다
			writeJSON(w, map[string]any{"ok": true, "canceled": true})
			return
		}
		b, err := io.ReadAll(io.LimitReader(r.Body, 100<<20))
		status, msg := "done", ""
		if err != nil {
			status, msg = "failed", err.Error()
		} else if j.Kind == "test" || j.Kind == "log" || j.Kind == "game" || j.Kind == "story" {
			ok := r.URL.Query().Get("ok") == "1"
			if !ok {
				status = "failed"
			}
			msg = s.finishTest(u, j, ok, b)
		} else if r.URL.Query().Get("ok") != "1" {
			status, msg = "failed", string(b)
		} else if j.Kind == "import" {
			mods, err := importModZip(s.workspace(u), bytes.NewReader(b), int64(len(b)), j.Mod, true)
			if err != nil {
				status, msg = "failed", err.Error()
			} else if len(mods) > 0 {
				msg = mods[0].summary()
				if len(mods[0].Skipped) > 0 {
					msg += "\n" + strings.Join(mods[0].Skipped, "\n")
				}
			}
		} else if _, err := writeModFile(s.workspace(u), j.Out, b, "build"); err != nil {
			status, msg = "failed", "번들 저장 실패: "+err.Error()
		} else {
			msg = fmt.Sprintf("번들 %s (%d KB)", j.Out, len(b)>>10)
		}
		l.mu.Lock()
		if j.Kind == "test" || j.Kind == "log" || j.Kind == "game" || j.Kind == "story" {
			j.Result = tail(msg, 256<<10)
			msg = strings.SplitN(msg, "\n", 2)[0]
		}
		j.Status, j.Log, j.Updated, j.Spec = status, tail(j.Log+msg+"\n", 32<<10), time.Now().Unix(), nil
		l.mu.Unlock()
		writeJSON(w, map[string]any{"ok": true})
	})

	// 연결 프로그램 받기 (<data>/downloads 에 둔 실행 파일)
	mux.HandleFunc("GET /download/{name}", func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("name")
		if name != "letheide-link" && name != "letheide-link.exe" {
			http.NotFound(w, r)
			return
		}
		p := filepath.Join(s.dataDir, "downloads", name)
		if _, err := os.Stat(p); err != nil {
			http.Error(w, "아직 올려 둔 연결 프로그램이 없어요", 404)
			return
		}
		w.Header().Set("Content-Disposition", `attachment; filename="`+name+`"`)
		w.Header().Set("Content-Type", "application/octet-stream")
		http.ServeFile(w, r, p)
	})

	// ── 화면용
	mux.HandleFunc("GET /api/link", func(w http.ResponseWriter, r *http.Request) {
		u := s.sessionUser(r)
		if u == nil {
			writeErr(w, 401, errors.New("로그인이 필요해요"))
			return
		}
		writeJSON(w, s.link(u).snapshot())
	})

	// 내 게임에 깔린 다른 모드를 연결 프로그램이 묶어 보내게 한다
	mux.HandleFunc("POST /api/mods/import-local", func(w http.ResponseWriter, r *http.Request) {
		u := s.sessionUser(r)
		if u == nil {
			writeErr(w, 401, errors.New("로그인이 필요해요"))
			return
		}
		var body struct{ Name string }
		json.NewDecoder(r.Body).Decode(&body)
		if err := validModName(body.Name); err != nil {
			writeErr(w, 400, err)
			return
		}
		if _, err := os.Stat(filepath.Join(s.workspace(u).ModsDir(), body.Name)); err == nil {
			writeErr(w, 409, fmt.Errorf("내 모드에 \"%s\" 가 이미 있어요", body.Name))
			return
		}
		j, err := s.queueJob(u, "import", body.Name, map[string]any{})
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		writeJSON(w, map[string]any{"id": j.ID})
	})

	mux.HandleFunc("POST /api/vfx/build", func(w http.ResponseWriter, r *http.Request) {
		u := s.sessionUser(r)
		if u == nil {
			writeErr(w, 401, errors.New("로그인이 필요해요"))
			return
		}
		var body struct{ Dir string }
		json.NewDecoder(r.Body).Decode(&body)
		j, err := s.queueVFX(u, s.workspace(u), body.Dir)
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		writeJSON(w, map[string]any{"id": j.ID, "out": j.Out})
	})
}

func tail(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[len(s)-n:]
}
