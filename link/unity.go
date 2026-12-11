package main

// 유니티 찾기·설치, 그리고 파티클 번들 빌드 작업.

import (
	"bytes"
	"context"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
)

//go:embed all:unity
var unityTemplate embed.FS

func hubEditorRoots() []string {
	home, _ := os.UserHomeDir()
	var roots []string
	// Unity Hub 에서 바꾼 설치 위치
	if d, err := os.UserConfigDir(); err == nil {
		if b, err := os.ReadFile(filepath.Join(d, "UnityHub", "secondaryInstallPath.json")); err == nil {
			var p string
			if json.Unmarshal(b, &p) == nil && p != "" {
				roots = append(roots, p)
			}
		}
	}
	switch runtime.GOOS {
	case "windows":
		for _, pf := range []string{os.Getenv("ProgramFiles"), `C:\Program Files`, `D:\Program Files`} {
			if pf != "" {
				roots = append(roots, filepath.Join(pf, "Unity", "Hub", "Editor"))
			}
		}
	case "darwin":
		roots = append(roots, "/Applications/Unity/Hub/Editor")
	default:
		roots = append(roots, filepath.Join(home, "Unity", "Hub", "Editor"))
	}
	return roots
}

func editorExe(dir string) string {
	switch runtime.GOOS {
	case "windows":
		return filepath.Join(dir, "Editor", "Unity.exe")
	case "darwin":
		return filepath.Join(dir, "Unity.app", "Contents", "MacOS", "Unity")
	}
	return filepath.Join(dir, "Editor", "Unity")
}

// 번들은 윈도우용으로 만든다. 윈도우 에디터는 기본 포함, 다른 OS 는 모듈이 필요하다.
func hasWindowsModule(exe string) bool {
	if runtime.GOOS == "windows" {
		return true
	}
	data := filepath.Join(filepath.Dir(exe), "Data")
	if runtime.GOOS == "darwin" {
		data = filepath.Join(filepath.Dir(filepath.Dir(filepath.Dir(filepath.Dir(exe)))), "PlaybackEngines")
		_, err := os.Stat(filepath.Join(data, "WindowsStandaloneSupport"))
		return err == nil
	}
	_, err := os.Stat(filepath.Join(data, "PlaybackEngines", "WindowsStandaloneSupport"))
	return err == nil
}

func (l *Link) findUnity() {
	l.unity = ""
	if l.uver == "" {
		l.unityMsg = "사이트에서 버전 정보를 못 받았어요"
		return
	}
	cands := []string{}
	if l.cfg.Unity != "" {
		cands = append(cands, l.cfg.Unity)
	}
	for _, r := range hubEditorRoots() {
		cands = append(cands, editorExe(filepath.Join(r, l.uver)))
	}
	for _, c := range cands {
		if _, err := os.Stat(c); err != nil {
			continue
		}
		if !hasWindowsModule(c) {
			l.unityMsg = fmt.Sprintf("유니티 %s 은 있지만 Windows Build Support 모듈이 없어요 — Unity Hub 에서 추가하거나 --install-unity", l.uver)
			continue
		}
		l.unity = c
		l.unityMsg = "유니티 " + l.uver + " 준비됨"
		if v := l.editorVersion(); v != l.uver {
			l.unityMsg = fmt.Sprintf("유니티 %s 사용 중 (게임은 %s — 번들이 게임에서 안 열릴 수 있어요)", v, l.uver)
		}
		return
	}
	if l.unityMsg == "" || !strings.Contains(l.unityMsg, "모듈") {
		l.unityMsg = fmt.Sprintf("유니티 %s 없음 — 파티클 빌드를 쓰려면 letheide-link --install-unity (또는 Unity Hub 에서 그 버전 설치)", l.uver)
	}
}

func findHub() string {
	switch runtime.GOOS {
	case "windows":
		for _, pf := range []string{os.Getenv("ProgramFiles"), `C:\Program Files`} {
			p := filepath.Join(pf, "Unity Hub", "Unity Hub.exe")
			if _, err := os.Stat(p); err == nil {
				return p
			}
		}
	case "darwin":
		return "/Applications/Unity Hub.app/Contents/MacOS/Unity Hub"
	default:
		for _, p := range []string{"unityhub", "unity-hub"} {
			if q, err := exec.LookPath(p); err == nil {
				return q
			}
		}
	}
	return ""
}

func (l *Link) installUnity() error {
	hub := findHub()
	if hub == "" {
		return errors.New("Unity Hub 가 없어요. https://unity.com/download 에서 Unity Hub 를 설치하고 로그인한 뒤 다시 실행하세요")
	}
	args := []string{"--", "--headless", "install", "--version", l.uver, "--changeset", l.uchange}
	if runtime.GOOS != "windows" {
		args = append(args, "--module", "windows-mono")
	}
	log.Printf("유니티 %s 설치를 시작해요 (몇 GB, 시간이 걸려요)…", l.uver)
	cmd := exec.Command(hub, args...)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("설치 실패: %v — Unity Hub 를 열어 로그인했는지 확인하세요", err)
	}
	l.findUnity()
	log.Println(l.unityMsg)
	return nil
}

// ── 작업

type job struct {
	ID   string          `json:"id"`
	Kind string          `json:"kind"`
	Mod  string          `json:"mod"`
	Dir  string          `json:"dir"`
	Out  string          `json:"out"`
	Spec json.RawMessage `json:"spec"`
}

func (l *Link) jobLoop() {
	fails := 0
	for {
		resp, err := l.long.Get(l.ep("/jobs/next"))
		if err != nil {
			fails++
			if fails == 3 {
				log.Printf("사이트 연결이 끊겼어요: %v (계속 다시 시도)", err)
			}
			time.Sleep(5 * time.Second)
			continue
		}
		if fails >= 3 {
			log.Printf("사이트에 다시 연결됐어요")
		}
		fails = 0
		if resp.StatusCode == http.StatusNoContent {
			resp.Body.Close()
			continue
		}
		var j job
		err = readResp(resp, &j)
		resp.Body.Close()
		if err != nil {
			log.Printf("작업을 못 읽었어요: %v", err)
			time.Sleep(5 * time.Second)
			continue
		}
		l.runJob(&j)
	}
}

func (l *Link) jobLog(j *job, s string) {
	log.Print(strings.TrimRight(s, "\n"))
	l.http.Post(l.ep("/jobs/"+j.ID+"/log"), "text/plain", strings.NewReader(s))
}

func (l *Link) jobDone(j *job, ok bool, body []byte) {
	q := ""
	if ok {
		q = "?ok=1"
	}
	resp, err := l.http.Post(l.ep("/jobs/"+j.ID+"/done"+q), "application/octet-stream", bytes.NewReader(body))
	if err == nil {
		resp.Body.Close()
	}
}

func (l *Link) runJob(j *job) {
	log.Printf("작업 %s (%s) 시작: %s", j.ID, j.Kind, j.Dir)
	switch j.Kind {
	case "test":
		go l.runTest(j) // 오래 걸린다 — 그동안 로그 요청 같은 다른 작업도 받게
		return
	case "log":
		l.runLog(j)
		return
	case "game":
		go l.runControl(j)
		return
	case "story":
		go l.runStory(j)
		return
	case "import":
		go l.runImport(j)
		return
	}
	if j.Kind != "vfx" {
		l.jobDone(j, false, []byte("이 연결 프로그램이 모르는 작업이에요 — 새 버전을 받아 주세요"))
		return
	}
	b, err := l.buildVFX(j)
	if err != nil {
		l.jobDone(j, false, []byte(err.Error()))
		log.Printf("작업 %s 실패: %v", j.ID, err)
		return
	}
	l.jobDone(j, true, b)
	log.Printf("작업 %s 완료 (%d KB) — 곧 게임 폴더로 내려받아요", j.ID, len(b)>>10)
}

// editorVersion 은 실제로 쓸 에디터 버전 (직접 고른 에디터면 경로에서 읽음)
func (l *Link) editorVersion() string {
	if m := regexp.MustCompile(`\d{4}\.\d+\.\d+f\d+`).FindString(l.unity); m != "" {
		return m
	}
	return l.uver
}

func (l *Link) projectDir() string {
	return filepath.Join(homeDir("cache"), "unity-"+l.editorVersion())
}

// 유니티 6000.N → URP 17.N
func urpVersion(uver string) string {
	m := regexp.MustCompile(`^6000\.(\d+)\.`).FindStringSubmatch(uver)
	if m == nil {
		return "17.0.0"
	}
	return "17." + m[1] + ".0"
}

// prepareProject 는 내장 유니티 프로젝트를 풀어 둔다 (바뀐 파일만 다시 씀)
func (l *Link) prepareProject() (string, bool, error) {
	dir := l.projectDir()
	_, err := os.Stat(filepath.Join(dir, "Library"))
	first := err != nil
	err = fs.WalkDir(unityTemplate, "unity", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, _ := unityTemplate.ReadFile(p)
		b = bytes.ReplaceAll(b, []byte("{{URP}}"), []byte(urpVersion(l.editorVersion())))
		dst := filepath.Join(dir, filepath.FromSlash(strings.TrimPrefix(p, "unity/")))
		if old, err := os.ReadFile(dst); err == nil && bytes.Equal(old, b) {
			return nil
		}
		os.MkdirAll(filepath.Dir(dst), 0o755)
		return os.WriteFile(dst, b, 0o644)
	})
	return dir, first, err
}

var texName = regexp.MustCompile(`[^A-Za-z0-9_.-]+`)

func (l *Link) buildVFX(j *job) ([]byte, error) {
	if l.unity == "" {
		l.findUnity()
		if l.unity == "" {
			return nil, errors.New(l.unityMsg)
		}
	}
	proj, first, err := l.prepareProject()
	if err != nil {
		return nil, err
	}
	var spec struct {
		Bundle   string            `json:"bundle"`
		Prefabs  []json.RawMessage `json:"prefabs"`
		Textures map[string]string `json:"textures"`
	}
	if err := json.Unmarshal(j.Spec, &spec); err != nil {
		return nil, err
	}
	// 텍스처를 프로젝트 안에 풀고, 경로를 에셋 경로로 바꿔 유니티에 넘긴다
	texDir := filepath.Join(proj, "Assets", "LetheVfx", "In")
	os.RemoveAll(texDir)
	os.MkdirAll(texDir, 0o755)
	texMap := map[string]string{}
	for rel, b64 := range spec.Textures {
		b, err := base64.StdEncoding.DecodeString(b64)
		if err != nil {
			continue
		}
		name := texName.ReplaceAllString(strings.ReplaceAll(rel, "/", "_"), "_")
		if !strings.HasSuffix(strings.ToLower(name), ".png") {
			name += ".png"
		}
		os.WriteFile(filepath.Join(texDir, name), b, 0o644)
		texMap[rel] = "Assets/LetheVfx/In/" + name
	}
	in := map[string]any{"bundle": spec.Bundle, "textures": texMap, "prefabs": spec.Prefabs}
	sb, _ := json.Marshal(in)
	work := filepath.Join(proj, "LetheWork")
	os.RemoveAll(work)
	os.MkdirAll(work, 0o755)
	specPath := filepath.Join(work, "spec.json")
	os.WriteFile(specPath, sb, 0o644)
	outDir := filepath.Join(work, "out")
	logPath := filepath.Join(work, "unity.log")

	if first {
		l.jobLog(j, "처음이라 유니티 프로젝트를 준비해요 (패키지 받기·가져오기, 5~10분)…\n")
	} else {
		l.jobLog(j, "유니티로 빌드하는 중…\n")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, l.unity, "-batchmode", "-nographics", "-quit",
		"-projectPath", proj, "-buildTarget", "Win64",
		"-executeMethod", "LetheVfxBuild.Build", "-lethespec", specPath, "-letheout", outDir,
		"-logFile", logPath)
	var stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stderr, &stderr
	done := make(chan struct{})
	go l.followLog(j, logPath, done)
	runErr := cmd.Run()
	close(done)
	logb, _ := os.ReadFile(logPath)
	if runErr != nil {
		msg := unityErrors(logb)
		if se := strings.TrimSpace(tail(stderr.String(), 2000)); se != "" {
			msg = se + "\n" + msg
		}
		if strings.Contains(stderr.String(), "libxml2.so.2") {
			msg = "이 리눅스에 옛 libxml2(.so.2)가 없어요 — 아치 리눅스면 sudo pacman -S libxml2-legacy\n" + msg
		}
		return nil, fmt.Errorf("유니티 빌드 실패: %v\n%s", runErr, msg)
	}
	b, err := os.ReadFile(filepath.Join(outDir, spec.Bundle+".bundle"))
	if err != nil {
		return nil, fmt.Errorf("번들이 안 나왔어요\n%s", unityErrors(logb))
	}
	return b, nil
}

// followLog 는 유니티 로그에서 우리 줄과 오류만 사이트로 보낸다
func (l *Link) followLog(j *job, p string, done chan struct{}) {
	var off int64
	tick := time.NewTicker(3 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-done:
			return
		case <-tick.C:
		}
		f, err := os.Open(p)
		if err != nil {
			continue
		}
		f.Seek(off, io.SeekStart)
		b, _ := io.ReadAll(f)
		f.Close()
		i := bytes.LastIndexByte(b, '\n')
		if i < 0 {
			continue
		}
		off += int64(i + 1)
		var keep []string
		for _, ln := range strings.Split(string(b[:i]), "\n") {
			if strings.Contains(ln, "[Lethe]") || strings.Contains(ln, "Resolving packages") || strings.Contains(ln, "error CS") {
				keep = append(keep, strings.TrimSpace(ln))
			}
		}
		if len(keep) > 0 {
			l.jobLog(j, strings.Join(keep, "\n")+"\n")
		}
	}
}

func unityErrors(logb []byte) string {
	var out []string
	for _, ln := range strings.Split(string(logb), "\n") {
		t := strings.TrimSpace(ln)
		if strings.Contains(t, "[Lethe]") || strings.Contains(t, "error CS") || strings.HasPrefix(t, "Error") ||
			strings.Contains(t, "Exception") || strings.Contains(t, "No valid Unity Editor license") || strings.Contains(t, "License") && strings.Contains(t, "rror") {
			out = append(out, t)
		}
	}
	if len(out) > 40 {
		out = out[len(out)-40:]
	}
	if bytes.Contains(logb, []byte("No valid Unity Editor license")) {
		out = append([]string{"유니티 라이선스가 없어요 — Unity Hub 를 열어 로그인하고 '라이선스 받기'(무료 Personal)를 한 뒤 다시 빌드하세요"}, out...)
	}
	if len(out) == 0 {
		return "(유니티 로그에 오류 줄이 없어요)"
	}
	return strings.Join(out, "\n")
}

func tail(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[len(s)-n:]
}
