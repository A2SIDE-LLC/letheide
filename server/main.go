// letheide — Lethe 모드 제작용 IDE. Go 서버가 파일·데이터 색인·검증을 맡고
// 내장된 웹 화면(web/)이 편집기 역할을 한다.
package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

//go:embed all:webdist
var webFS embed.FS

//go:embed data
var dataFS embed.FS

func main() {
	if len(os.Args) > 1 && os.Args[1] == "serve" {
		serveSite(os.Args[2:])
		return
	}
	letheFlag := flag.String("lethe", "", "Lethe 폴더 (…/BepInEx/plugins/Lethe)")
	port := flag.Int("port", 4380, "포트")
	noOpen := flag.Bool("no-open", false, "창을 띄우지 않음")
	flag.Parse()

	cfg := loadConfig()
	if *letheFlag != "" {
		cfg.LetheDir = *letheFlag
	}
	if cfg.LetheDir == "" || !isLetheDir(cfg.LetheDir) {
		cfg.LetheDir = detectLetheDir()
	}
	saveConfig(cfg)

	ws := newWorkspace(cfg)
	if ws.Ready() {
		log.Printf("Lethe 폴더: %s", ws.LetheDir)
		go ws.BuildIndex()
	} else {
		log.Printf("Lethe 폴더를 못 찾음 — 화면에서 지정하세요")
	}

	mux := http.NewServeMux()
	local := func(*http.Request) (*Workspace, error) { return ws, nil }
	registerAPI(mux, local)
	registerShapeAPI(mux, local)
	registerHintsAPI(mux, local)
	sub, _ := fs.Sub(webFS, "webdist")
	mux.Handle("/", spaHandler(http.FS(sub)))

	addr := fmt.Sprintf("127.0.0.1:%d", *port)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		log.Fatalf("포트 %d 를 열 수 없음: %v", *port, err)
	}
	url := "http://" + addr + "/"
	log.Printf("열림: %s", url)
	if !*noOpen {
		go openWindow(url)
	}
	log.Fatal(http.Serve(ln, mux))
}

func init() {
	mime.AddExtensionType(".webmanifest", "application/manifest+json")
}

// spaHandler 는 없는 경로를 index.html 로 돌린다.
// 글 파일(js·css·html…)은 gzip 을 한 번만 만들어 두고 ETag 로 304 를 준다. /assets/ 는 이름에 해시가 있어 1년 캐시.
func spaHandler(root http.FileSystem) http.Handler {
	fsrv := http.FileServer(root)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		if f, err := root.Open(p); err == nil {
			st, _ := f.Stat()
			f.Close()
			if st != nil && st.IsDir() && p != "/" {
				p = "/"
			}
		} else {
			p = "/"
		}
		if p == "/" {
			p = "/index.html"
		}
		switch {
		case strings.HasPrefix(p, "/assets/"):
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		default:
			// 서비스 워커·페이지 등은 늘 새로 확인해야 업데이트가 바로 퍼진다 (ETag 로 바뀐 게 없으면 304)
			w.Header().Set("Cache-Control", "no-cache")
		}
		if a := staticAsset(root, p); a != nil {
			w.Header().Set("ETag", a.etag)
			w.Header().Set("Vary", "Accept-Encoding")
			if a.ctype != "" {
				w.Header().Set("Content-Type", a.ctype)
			}
			if match := r.Header.Get("If-None-Match"); match != "" && strings.Contains(match, a.etag) {
				w.WriteHeader(http.StatusNotModified)
				return
			}
			body := a.raw
			if a.gz != nil && strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
				w.Header().Set("Content-Encoding", "gzip")
				body = a.gz
			}
			w.Header().Set("Content-Length", strconv.Itoa(len(body)))
			if r.Method != http.MethodHead {
				w.Write(body)
			}
			return
		}
		r.URL.Path = p
		fsrv.ServeHTTP(w, r)
	})
}

type cachedAsset struct {
	raw, gz []byte
	etag    string
	ctype   string
}

var assetCache sync.Map // path → *cachedAsset (없음 = nil 도 저장)

var compressible = map[string]bool{".js": true, ".css": true, ".html": true, ".json": true, ".svg": true, ".webmanifest": true, ".txt": true, ".map": true, ".wasm": true, ".ttf": true, ".mjs": true}

// staticAsset 은 압축할 만한 파일만 메모리에 들고 있는다 (그림·소리는 FileServer 가 Range 와 함께 처리)
func staticAsset(root http.FileSystem, p string) *cachedAsset {
	if v, ok := assetCache.Load(p); ok {
		return v.(*cachedAsset)
	}
	ext := strings.ToLower(path.Ext(p))
	var a *cachedAsset
	if compressible[ext] {
		if f, err := root.Open(p); err == nil {
			raw, err := io.ReadAll(f)
			f.Close()
			if err == nil {
				sum := sha256.Sum256(raw)
				a = &cachedAsset{raw: raw, etag: `"` + hex.EncodeToString(sum[:8]) + `"`, ctype: mime.TypeByExtension(ext)}
				var buf bytes.Buffer
				zw, _ := gzip.NewWriterLevel(&buf, gzip.BestCompression)
				zw.Write(raw)
				zw.Close()
				if buf.Len() < len(raw)*9/10 {
					a.gz = buf.Bytes()
				}
			}
		}
	}
	assetCache.Store(p, a)
	return a
}

// openWindow 는 크로미움 계열이 있으면 주소창 없는 앱 창으로, 없으면 기본 브라우저로 연다.
func openWindow(url string) {
	if os.Getenv("LETHEIDE_NO_APP") == "" {
		for _, b := range chromiumCandidates() {
			if p, err := exec.LookPath(b); err == nil {
				if exec.Command(p, "--app="+url, "--new-window").Start() == nil {
					return
				}
			}
		}
	}
	switch runtime.GOOS {
	case "windows":
		exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	case "darwin":
		exec.Command("open", url).Start()
	default:
		exec.Command("xdg-open", url).Start()
	}
}

func chromiumCandidates() []string {
	if runtime.GOOS == "windows" {
		pf := os.Getenv("ProgramFiles(x86)")
		pf2 := os.Getenv("ProgramFiles")
		return []string{
			pf + `\Microsoft\Edge\Application\msedge.exe`,
			pf2 + `\Microsoft\Edge\Application\msedge.exe`,
			pf2 + `\Google\Chrome\Application\chrome.exe`,
			pf + `\Google\Chrome\Application\chrome.exe`,
		}
	}
	return []string{"thorium-browser", "chromium", "google-chrome-stable", "google-chrome", "microsoft-edge", "brave"}
}

// serveSite 는 여러 사용자가 쓰는 사이트로 띄운다 (리버스 프록시 뒤 HTTPS 전제)
func serveSite(args []string) {
	fl := flag.NewFlagSet("serve", flag.ExitOnError)
	data := fl.String("data", "./letheide-data", "사용자·덤프 저장 폴더")
	addr := fl.String("addr", "127.0.0.1:4380", "듣는 주소")
	public := fl.String("public-url", "http://127.0.0.1:4380", "바깥 주소 (디스코드 콜백·MCP 주소에 쓰임)")
	dev := fl.Bool("dev-login", false, "시험용: /auth/dev?name=x 로 로그인 (운영에서 켜지 말 것)")
	fl.Parse(args)

	site, err := newSite(*data, *public, *dev)
	if err != nil {
		log.Fatal(err)
	}
	mux := http.NewServeMux()
	registerAPI(mux, site.pick)
	registerShapeAPI(mux, site.pick)
	registerHintsAPI(mux, site.pick)
	site.register(mux)
	sub, _ := fs.Sub(webFS, "webdist")
	mux.Handle("/", spaHandler(http.FS(sub)))
	log.Printf("사이트 모드: %s (바깥 주소 %s, 데이터 %s)", *addr, *public, *data)
	srv := &http.Server{Addr: *addr, Handler: guard(mux), ReadHeaderTimeout: 15 * time.Second}
	log.Fatal(srv.ListenAndServe())
}
