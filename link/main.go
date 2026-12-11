// letheide-link — Lethe IDE 사이트와 내 PC 를 잇는 작은 프로그램.
//
//  1. 사이트에서 [게임에 적용] 한 모드를 게임 BepInEx/plugins/Lethe/mods 로 내려받는다
//  2. 게임이 만든 dumpedData 가 바뀌면 사이트에 올린다
//  3. 사이트에서 '파티클 빌드' 를 누르면 내 PC 의 유니티로 번들을 만들어 올린다
//  4. 자동 테스트 · 게임 로그 · 게임 켜기/끄기 (game.go)
package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"strconv"
	"time"
)

const version = "0.3.8"

// boot: 이번에 켠 연결 프로그램 표시 — 사이트가 바뀐 걸 보면 하다 만 작업을 끊긴 것으로 정리한다
var boot = strconv.FormatInt(time.Now().UnixNano(), 36)

type Config struct {
	URL      string `json:"url"` // 사이트 MCP 주소 (https://…/mcp/<토큰>)
	LetheDir string `json:"letheDir"`
	Unity    string `json:"unity,omitempty"` // 직접 고른 Unity 실행 파일
	DumpSig  string `json:"dumpSig,omitempty"`

	// 게임 켜기 (자동 테스트가 재시작이 필요할 때). 비우면 Steam 으로 — 게임을 한 번 켜 두면 SteamGameID 를 기억함
	Launch      string `json:"launch,omitempty"`
	SteamGameID string `json:"steamGameId,omitempty"`
	// Hyprland 에서 게임 창·BepInEx 콘솔 창을 둘 작업공간 (비우면 안 옮김)
	GameWorkspace    string `json:"gameWorkspace,omitempty"`
	ConsoleWorkspace string `json:"consoleWorkspace,omitempty"`
}

// homeDir 는 설정·유니티 프로젝트를 두는 곳. LETHEIDE_LINK_HOME 으로 바꿀 수 있다
// (XDG 변수를 바꾸면 유니티가 라이선스를 못 찾으니 그건 건드리지 않는다)
func homeDir(kind string) string {
	if h := os.Getenv("LETHEIDE_LINK_HOME"); h != "" {
		return h
	}
	var d string
	var err error
	if kind == "cache" {
		d, err = os.UserCacheDir()
	} else {
		d, err = os.UserConfigDir()
	}
	if err != nil {
		d = os.TempDir()
	}
	return filepath.Join(d, "letheide-link")
}

func configPath() string { return filepath.Join(homeDir("config"), "config.json") }

func loadConfig() *Config {
	c := &Config{}
	if b, err := os.ReadFile(configPath()); err == nil {
		json.Unmarshal(b, c)
	}
	return c
}

func (c *Config) save() {
	os.MkdirAll(filepath.Dir(configPath()), 0o700)
	b, _ := json.MarshalIndent(c, "", "  ")
	os.WriteFile(configPath(), b, 0o600)
}

type Link struct {
	cfg      *Config
	base     string // https://host
	token    string
	http     *http.Client
	long     *http.Client
	unity    string // 찾은 유니티
	unityMsg string
	uver     string // 게임과 같은 유니티 버전
	uchange  string
	noDump   bool
	noSync   bool  // 모드 폴더를 건드리지 않음 (시험용)
	gen      int64 // 마지막으로 맞춘 적용 번호
	viewer   string // 에셋 보기 (127.0.0.1) 주소
}

func parseURL(s string) (base, token string, err error) {
	u, err := url.Parse(strings.TrimSpace(s))
	if err != nil || u.Host == "" {
		return "", "", errors.New("주소 형식이 아니에요")
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts) < 2 || (parts[len(parts)-2] != "mcp" && parts[len(parts)-2] != "link") {
		return "", "", errors.New("사이트 '계정 · MCP' 에 있는 주소(…/mcp/…)를 넣어 주세요")
	}
	return u.Scheme + "://" + u.Host, parts[len(parts)-1], nil
}

func (l *Link) ep(p string) string { return l.base + "/link/" + l.token + p }

func (l *Link) postJSON(p string, v any, out any) error {
	b, _ := json.Marshal(v)
	resp, err := l.http.Post(l.ep(p), "application/json", bytes.NewReader(b))
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	return readResp(resp, out)
}

func readResp(resp *http.Response, out any) error {
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<20))
	if resp.StatusCode >= 300 {
		var e struct{ Error string }
		json.Unmarshal(b, &e)
		if e.Error == "" {
			e.Error = resp.Status
		}
		return errors.New(e.Error)
	}
	if out != nil && len(b) > 0 {
		return json.Unmarshal(b, out)
	}
	return nil
}

func (l *Link) hello() error {
	var r struct {
		User           string `json:"user"`
		UnityVersion   string `json:"unityVersion"`
		UnityChangeset string `json:"unityChangeset"`
		DumpFP         string `json:"dumpFP"`
	}
	info := map[string]any{"boot": boot, "version": version, "os": runtime.GOOS + "/" + runtime.GOARCH, "letheDir": l.cfg.LetheDir, "unity": l.unity, "unityMsg": l.unityMsg, "viewer": l.viewer, "localMods": l.localMods(), "game": l.gameInfo()}
	if err := l.postJSON("/hello", info, &r); err != nil {
		return err
	}
	if r.UnityVersion != "" && (r.UnityVersion != l.uver || l.unity == "") {
		l.uver, l.uchange = r.UnityVersion, r.UnityChangeset
		l.findUnity()
	}
	if r.DumpFP == "" {
		l.cfg.DumpSig = "" // 사이트에 덤프가 없으면 다시 올린다
	}
	return nil
}

func main() {
	letheFlag := flag.String("lethe", "", "Lethe 폴더 (…/BepInEx/plugins/Lethe). 비우면 자동으로 찾음")
	unityFlag := flag.String("unity", "", "Unity 실행 파일 경로 (자동으로 못 찾을 때)")
	once := flag.Bool("once", false, "한 번만 동기화하고 끝내기")
	noDump := flag.Bool("no-dump", false, "dumpedData 를 올리지 않기")
	noSync := flag.Bool("no-sync", false, "모드 폴더를 건드리지 않기 (테스트·로그만 — 다른 계정으로 시험할 때)")
	installUnity := flag.Bool("install-unity", false, "Unity Hub 로 게임과 같은 버전의 유니티 설치")
	flag.Usage = func() {
		fmt.Fprint(os.Stderr, "letheide-link [사이트의 내 MCP 주소]\n\n")
		flag.PrintDefaults()
	}
	flag.Parse()
	log.SetFlags(log.Ltime)

	cfg := loadConfig()
	if a := flag.Arg(0); a != "" {
		cfg.URL = a
	}
	in := bufio.NewReader(os.Stdin)
	for {
		if _, _, err := parseURL(cfg.URL); err == nil {
			break
		} else if cfg.URL != "" {
			fmt.Println("⚠", err)
		}
		fmt.Print("사이트 '계정 · MCP' 에서 복사한 내 주소를 붙여넣고 Enter: ")
		line, err := in.ReadString('\n')
		if err != nil {
			os.Exit(1)
		}
		cfg.URL = strings.TrimSpace(line)
	}
	if *letheFlag != "" {
		cfg.LetheDir = *letheFlag
	}
	if *unityFlag != "" {
		cfg.Unity = *unityFlag
	}
	if d := normalizeLetheDir(cfg.LetheDir); d != "" {
		cfg.LetheDir = d
	} else if d := detectLetheDir(); d != "" {
		cfg.LetheDir = d
	} else {
		for cfg.LetheDir == "" {
			fmt.Print("Lethe 폴더를 못 찾았어요. 게임 폴더 경로를 붙여넣고 Enter: ")
			line, err := in.ReadString('\n')
			if err != nil {
				os.Exit(1)
			}
			cfg.LetheDir = normalizeLetheDir(strings.Trim(strings.TrimSpace(line), `"`))
		}
	}
	if !*noSync {
		cfg.save()
	}

	base, token, _ := parseURL(cfg.URL)
	l := &Link{cfg: cfg, base: base, token: token, noDump: *noDump, noSync: *noSync,
		http: &http.Client{Timeout: 2 * time.Minute},
		long: &http.Client{Timeout: 40 * time.Second}}
	if !*noSync {
		l.restoreEncounter() // 지난번 시험 도중 꺼졌으면 원래 시험 전투로
	}
	l.viewer = l.startAssetView()
	if err := l.hello(); err != nil {
		log.Fatalf("사이트에 연결할 수 없어요: %v", err)
	}
	if *installUnity {
		if err := l.installUnity(); err != nil {
			log.Fatal(err)
		}
		return
	}
	if _, err := l.installHotEnums(); err != nil {
		log.Printf("⚠ 게임 플러그인: %v", err)
	}
	l.installOldEvents()
	if _, err := l.installMotionsAddons(); err != nil {
		log.Printf("⚠ Motions 보조 플러그인: %v", err)
	}
	fmt.Printf("\n  LETHE IDE 연결 프로그램 %s\n  사이트   %s\n  Lethe    %s\n  유니티   %s\n  에셋보기 %s\n\n", version, base, cfg.LetheDir, l.unityMsg, l.viewer)

	if *once {
		if err := l.syncOnce(); err != nil {
			log.Fatal(err)
		}
		return
	}
	if *noSync {
		log.Printf("모드 폴더는 건드리지 않아요 (-no-sync)")
	} else {
		go l.loop("동기화", 4*time.Second, l.syncOnce)
	}
	go l.loop("덤프", time.Minute, l.dumpOnce)
	go l.loop("연결", 10*time.Second, l.hello)
	l.jobLoop()
}

// loop 는 같은 오류를 반복해서 찍지 않는다
func (l *Link) loop(name string, every time.Duration, fn func() error) {
	last := ""
	for {
		err := fn()
		msg := ""
		if err != nil {
			msg = err.Error()
		}
		if msg != last {
			if msg != "" {
				log.Printf("%s: %s", name, msg)
			} else if last != "" {
				log.Printf("%s: 다시 됨", name)
			}
			last = msg
		}
		time.Sleep(every)
	}
}
