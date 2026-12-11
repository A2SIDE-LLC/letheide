package main

// 사이트 모드: 디스코드 로그인 · 사용자별 작업공간 · 덤프 업로드 · 개인 MCP 주소

import (
	"archive/zip"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var siteHost = "localhost"

// 사이트 모드일 때만 설정 (MCP 도구가 연결 프로그램 작업을 만들 때 씀)
var theSite *Site

type User struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Avatar  string `json:"avatar,omitempty"`
	Token   string `json:"token"` // 개인 MCP 토큰
	DumpFP  string `json:"dumpFP,omitempty"`
	Created int64  `json:"created"`
}

type Site struct {
	dataDir   string
	publicURL string
	secret    []byte
	discordID string
	discordSc string
	devLogin  bool

	mu    sync.Mutex
	users map[string]*User
	wss   map[string]*Workspace

	links sync.Map // 사용자 ID → *linkState (연결 프로그램)
}

func newSite(dataDir, publicURL string, devLogin bool) (*Site, error) {
	s := &Site{
		dataDir:   dataDir,
		publicURL: strings.TrimRight(publicURL, "/"),
		discordID: os.Getenv("DISCORD_CLIENT_ID"),
		discordSc: os.Getenv("DISCORD_CLIENT_SECRET"),
		devLogin:  devLogin,
		users:     map[string]*User{},
		wss:       map[string]*Workspace{},
	}
	if u, err := url.Parse(s.publicURL); err == nil && u.Host != "" {
		siteHost = u.Host
	}
	for _, d := range []string{"users", "dumps", "tmp"} {
		if err := os.MkdirAll(filepath.Join(dataDir, d), 0o700); err != nil {
			return nil, err
		}
	}
	// 세션 서명 키: 처음 한 번 만들어 저장
	kp := filepath.Join(dataDir, "secret.key")
	if b, err := os.ReadFile(kp); err == nil && len(b) >= 32 {
		s.secret = b
	} else {
		s.secret = make([]byte, 32)
		rand.Read(s.secret)
		os.WriteFile(kp, s.secret, 0o600)
	}
	if b, err := os.ReadFile(filepath.Join(dataDir, "users.json")); err == nil {
		json.Unmarshal(b, &s.users)
	}
	if s.discordID == "" && !devLogin {
		log.Printf("⚠ DISCORD_CLIENT_ID 가 없어서 로그인이 안 됩니다")
	}
	go s.sweepShots()
	return s, nil
}

func (s *Site) saveUsers() {
	b, _ := json.MarshalIndent(s.users, "", "  ")
	tmp := filepath.Join(s.dataDir, "users.json.tmp")
	os.WriteFile(tmp, b, 0o600)
	os.Rename(tmp, filepath.Join(s.dataDir, "users.json"))
}

func randHex(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// ── 세션 쿠키: base64(uid|만료) . hmac ──

const cookieName = "letheide_session"

func (s *Site) sign(v string) string {
	m := hmac.New(sha256.New, s.secret)
	m.Write([]byte(v))
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil))
}

func (s *Site) setSession(w http.ResponseWriter, uid string) {
	exp := time.Now().Add(30 * 24 * time.Hour)
	v := base64.RawURLEncoding.EncodeToString([]byte(uid + "|" + strconv.FormatInt(exp.Unix(), 10)))
	http.SetCookie(w, &http.Cookie{
		Name: cookieName, Value: v + "." + s.sign(v), Path: "/", Expires: exp,
		HttpOnly: true, Secure: strings.HasPrefix(s.publicURL, "https://"), SameSite: http.SameSiteLaxMode,
	})
}

func (s *Site) sessionUser(r *http.Request) *User {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return nil
	}
	v, sig, ok := strings.Cut(c.Value, ".")
	if !ok || subtle.ConstantTimeCompare([]byte(sig), []byte(s.sign(v))) != 1 {
		return nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(v)
	if err != nil {
		return nil
	}
	uid, expS, _ := strings.Cut(string(raw), "|")
	exp, _ := strconv.ParseInt(expS, 10, 64)
	if time.Now().Unix() > exp {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.users[uid]
}

func (s *Site) userByToken(tok string) *User {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, u := range s.users {
		if len(tok) == len(u.Token) && subtle.ConstantTimeCompare([]byte(tok), []byte(u.Token)) == 1 {
			return u
		}
	}
	return nil
}

// workspace 는 사용자 작업공간을 (처음이면 만들어서) 돌려준다
func (s *Site) workspace(u *User) *Workspace {
	s.mu.Lock()
	defer s.mu.Unlock()
	if ws, ok := s.wss[u.ID]; ok {
		return ws
	}
	dir := filepath.Join(s.dataDir, "users", safeName(u.ID))
	os.MkdirAll(filepath.Join(dir, "mods"), 0o700)
	cfg := &Config{Lang: "ko"}
	if b, err := os.ReadFile(filepath.Join(dir, "config.json")); err == nil {
		json.Unmarshal(b, cfg)
	}
	ws := &Workspace{cfg: cfg, Hosted: true, User: u, userDir: dir, site: s}
	if u.DumpFP != "" {
		ws.dumpDir = filepath.Join(s.dataDir, "dumps", u.DumpFP, "dumpedData")
	}
	s.wss[u.ID] = ws
	go ws.BuildIndex()
	return ws
}

func safeName(s string) string {
	return strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' || r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r == '-' || r == '_' {
			return r
		}
		return '_'
	}, s)
}

func (s *Site) pick(r *http.Request) (*Workspace, error) {
	u := s.sessionUser(r)
	if u == nil {
		return nil, errors.New("로그인이 필요해요")
	}
	return s.workspace(u), nil
}

func (s *Site) loginUser(w http.ResponseWriter, r *http.Request, id, name, avatar string) {
	s.mu.Lock()
	u := s.users[id]
	if u == nil {
		u = &User{ID: id, Token: randHex(24), Created: time.Now().Unix()}
		s.users[id] = u
	}
	u.Name, u.Avatar = name, avatar
	s.saveUsers()
	s.mu.Unlock()
	s.setSession(w, id)
	http.Redirect(w, r, "/", http.StatusFound)
}

// guard 는 사이트 모드 /api 의 상태 변경 요청에 우리 화면이 붙이는 헤더를 요구한다 (CSRF 막기)
func guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Header.Get("X-Lethe") != "1" {
				writeErr(w, 403, errors.New("잘못된 요청"))
				return
			}
			// 사용자가 올린 파일이 우리 주소에서 스크립트로 돌지 않게
			if strings.HasPrefix(r.URL.Path, "/api/file") || strings.HasPrefix(r.URL.Path, "/api/dump") {
				w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self'; media-src 'self'")
				w.Header().Set("X-Content-Type-Options", "nosniff")
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Site) register(mux *http.ServeMux) {
	theSite = s
	s.registerLink(mux)
	s.registerGameTest(mux)
	registerApplyAPI(mux, s)
	mux.HandleFunc("GET /auth/discord", func(w http.ResponseWriter, r *http.Request) {
		if s.discordID == "" {
			http.Error(w, "디스코드 로그인이 설정되지 않았어요", 503)
			return
		}
		state := randHex(16)
		http.SetCookie(w, &http.Cookie{Name: "letheide_state", Value: state, Path: "/auth", MaxAge: 600, HttpOnly: true, Secure: strings.HasPrefix(s.publicURL, "https://"), SameSite: http.SameSiteLaxMode})
		q := url.Values{
			"client_id": {s.discordID}, "redirect_uri": {s.publicURL + "/auth/callback"},
			"response_type": {"code"}, "scope": {"identify"}, "state": {state}, "prompt": {"none"},
		}
		http.Redirect(w, r, "https://discord.com/oauth2/authorize?"+q.Encode(), http.StatusFound)
	})

	mux.HandleFunc("GET /auth/callback", func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie("letheide_state")
		if err != nil || c.Value == "" || c.Value != r.URL.Query().Get("state") {
			http.Error(w, "로그인 상태가 맞지 않아요. 다시 시도해 주세요", 400)
			return
		}
		form := url.Values{
			"client_id": {s.discordID}, "client_secret": {s.discordSc}, "grant_type": {"authorization_code"},
			"code": {r.URL.Query().Get("code")}, "redirect_uri": {s.publicURL + "/auth/callback"},
		}
		resp, err := http.PostForm("https://discord.com/api/oauth2/token", form)
		if err != nil {
			http.Error(w, "디스코드에 연결할 수 없어요", 502)
			return
		}
		var tok struct {
			AccessToken string `json:"access_token"`
			Error       string `json:"error"`
			Desc        string `json:"error_description"`
		}
		json.NewDecoder(resp.Body).Decode(&tok)
		resp.Body.Close()
		if tok.AccessToken == "" {
			// invalid_client = Client ID/Secret 이 틀림, invalid_grant = Redirect 주소가 앱 설정과 다름
			log.Printf("디스코드 토큰 교환 실패: %d %s %s", resp.StatusCode, tok.Error, tok.Desc)
			http.Error(w, "디스코드 로그인 실패 ("+tok.Error+") — 다시 시도하거나 관리자에게 알려 주세요", 401)
			return
		}
		req, _ := http.NewRequest("GET", "https://discord.com/api/users/@me", nil)
		req.Header.Set("Authorization", "Bearer "+tok.AccessToken)
		resp, err = http.DefaultClient.Do(req)
		if err != nil {
			http.Error(w, "디스코드에 연결할 수 없어요", 502)
			return
		}
		var me struct {
			ID         string `json:"id"`
			Username   string `json:"username"`
			GlobalName string `json:"global_name"`
			Avatar     string `json:"avatar"`
		}
		json.NewDecoder(resp.Body).Decode(&me)
		resp.Body.Close()
		if me.ID == "" {
			http.Error(w, "디스코드 사용자 정보를 못 받았어요", 401)
			return
		}
		name := me.GlobalName
		if name == "" {
			name = me.Username
		}
		av := ""
		if me.Avatar != "" {
			av = fmt.Sprintf("https://cdn.discordapp.com/avatars/%s/%s.png?size=64", me.ID, me.Avatar)
		}
		s.loginUser(w, r, "d"+me.ID, name, av)
	})

	if s.devLogin {
		mux.HandleFunc("GET /auth/dev", func(w http.ResponseWriter, r *http.Request) {
			n := safeName(r.URL.Query().Get("name"))
			if n == "" {
				n = "dev"
			}
			s.loginUser(w, r, "dev-"+n, n, "")
		})
	}

	mux.HandleFunc("POST /auth/logout", func(w http.ResponseWriter, r *http.Request) {
		http.SetCookie(w, &http.Cookie{Name: cookieName, Value: "", Path: "/", MaxAge: -1})
		writeJSON(w, map[string]any{"ok": true})
	})

	mux.HandleFunc("GET /api/site", func(w http.ResponseWriter, r *http.Request) {
		u := s.sessionUser(r)
		out := map[string]any{"hosted": true, "discord": s.discordID != "", "devLogin": s.devLogin}
		if u != nil {
			out["user"] = map[string]any{"name": u.Name, "avatar": u.Avatar, "mcpUrl": s.publicURL + "/mcp/" + u.Token, "hasDump": u.DumpFP != ""}
		}
		writeJSON(w, out)
	})

	mux.HandleFunc("POST /api/me/token", func(w http.ResponseWriter, r *http.Request) {
		u := s.sessionUser(r)
		if u == nil {
			writeErr(w, 401, errors.New("로그인이 필요해요"))
			return
		}
		s.mu.Lock()
		u.Token = randHex(24)
		s.saveUsers()
		s.mu.Unlock()
		writeJSON(w, map[string]any{"mcpUrl": s.publicURL + "/mcp/" + u.Token})
	})

	mux.HandleFunc("POST /api/dump-upload", func(w http.ResponseWriter, r *http.Request) {
		u := s.sessionUser(r)
		if u == nil {
			writeErr(w, 401, errors.New("로그인이 필요해요"))
			return
		}
		fp, n, err := s.ingestDump(r.Body)
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		s.setDump(u, fp)
		writeJSON(w, map[string]any{"ok": true, "files": n})
	})

	mux.HandleFunc("/mcp/{token}", func(w http.ResponseWriter, r *http.Request) {
		u := s.userByToken(r.PathValue("token"))
		if u == nil {
			http.Error(w, "알 수 없는 MCP 주소예요 (토큰을 재발급했다면 새 주소를 쓰세요)", 404)
			return
		}
		serveMCP(w, r, s.workspace(u))
	})
}

// setDump 는 사용자 덤프를 바꾸고 색인을 다시 만든다
func (s *Site) setDump(u *User, fp string) {
	s.mu.Lock()
	u.DumpFP = fp
	s.saveUsers()
	ws := s.wss[u.ID]
	s.mu.Unlock()
	if ws != nil {
		ws.mu.Lock()
		ws.dumpDir = filepath.Join(s.dataDir, "dumps", fp, "dumpedData")
		ws.index, ws.indexErr = nil, ""
		ws.mu.Unlock()
		go ws.BuildIndex()
	}
}

const (
	maxDumpZip   = 400 << 20
	maxDumpTotal = 800 << 20
	maxDumpFile  = 60 << 20
)

// ingestDump 는 dumpedData zip 에서 limbus_data·limbus_locale 의 .json 만 꺼내
// 내용 해시 폴더(dumps/<해시>) 에 둔다. 같은 게임 버전을 올린 사람끼리 한 벌을 쓴다.
func (s *Site) ingestDump(body io.Reader) (string, int, error) {
	tmpZip, err := os.CreateTemp(filepath.Join(s.dataDir, "tmp"), "up-*.zip")
	if err != nil {
		return "", 0, err
	}
	defer os.Remove(tmpZip.Name())
	defer tmpZip.Close()
	n, err := io.Copy(tmpZip, io.LimitReader(body, maxDumpZip+1))
	if err != nil {
		return "", 0, err
	}
	if n > maxDumpZip {
		return "", 0, fmt.Errorf("zip 이 너무 커요 (최대 %dMB)", maxDumpZip>>20)
	}
	zr, err := zip.NewReader(tmpZip, n)
	if err != nil {
		return "", 0, errors.New("zip 파일이 아니에요")
	}
	type ent struct {
		rel string
		f   *zip.File
	}
	var ents []ent
	for _, f := range zr.File {
		name := strings.ReplaceAll(f.Name, "\\", "/")
		if f.FileInfo().IsDir() || !strings.HasSuffix(strings.ToLower(name), ".json") {
			continue
		}
		// limbus_data/… 또는 limbus_locale/… 부터 잘라 쓴다 (zip 안 위쪽 폴더는 무시)
		parts := strings.Split(name, "/")
		start := -1
		for i, p := range parts {
			if p == "limbus_data" || p == "limbus_locale" {
				start = i
				break
			}
		}
		if start < 0 {
			continue
		}
		rel := path.Clean(strings.Join(parts[start:], "/"))
		if strings.HasPrefix(rel, "..") || strings.Contains(rel, "/../") {
			continue
		}
		ents = append(ents, ent{rel, f})
	}
	if len(ents) == 0 {
		return "", 0, errors.New("zip 안에 limbus_data / limbus_locale 폴더가 없어요 — dumpedData 폴더를 통째로 압축해 주세요")
	}
	sort.Slice(ents, func(i, j int) bool { return ents[i].rel < ents[j].rel })
	stage, err := os.MkdirTemp(filepath.Join(s.dataDir, "tmp"), "dump-")
	if err != nil {
		return "", 0, err
	}
	defer os.RemoveAll(stage)
	h := sha256.New()
	var total int64
	for _, e := range ents {
		if e.f.UncompressedSize64 > maxDumpFile {
			return "", 0, fmt.Errorf("%s 가 너무 커요", e.rel)
		}
		rc, err := e.f.Open()
		if err != nil {
			return "", 0, err
		}
		b, err := io.ReadAll(io.LimitReader(rc, maxDumpFile+1))
		rc.Close()
		if err != nil {
			return "", 0, err
		}
		total += int64(len(b))
		if total > maxDumpTotal {
			return "", 0, errors.New("압축을 푼 크기가 너무 커요")
		}
		dst := filepath.Join(stage, "dumpedData", filepath.FromSlash(e.rel))
		os.MkdirAll(filepath.Dir(dst), 0o700)
		if err := os.WriteFile(dst, b, 0o600); err != nil {
			return "", 0, err
		}
		fmt.Fprintf(h, "%s\x00%d\x00", e.rel, len(b))
		h.Write(b)
	}
	if _, err := os.Stat(filepath.Join(stage, "dumpedData", "limbus_data")); err != nil {
		return "", 0, errors.New("limbus_data 가 없어요 — 게임에서 0 키로 만든 dumpedData 를 올려 주세요")
	}
	fp := hex.EncodeToString(h.Sum(nil))[:24]
	final := filepath.Join(s.dataDir, "dumps", fp)
	if _, err := os.Stat(final); err != nil {
		if err := os.Rename(stage, final); err != nil {
			return "", 0, err
		}
		os.MkdirAll(stage, 0o700) // defer RemoveAll 용
	}
	return fp, len(ents), nil
}
