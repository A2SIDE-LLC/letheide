package main

// 게임 켜기·끄기·창 배치와 자동 테스트.
//   테스트 작업(kind "test")이 오면: 적용본 동기화 → (필요할 때만) 게임 재시작 → encounter.json · cmd.json 쓰기
//   → 게임 안 LetheHotEnums 의 TestRunner 가 전투를 돌리고 letheide-test/out/<id>/ 에 결과를 남김 → 사이트로 올림
//   재시작이 필요한 때: 게임이 꺼져 있음 · 게임이 켜진 뒤 BepInEx/plugins 의 DLL 이 바뀜 (DLL 은 8 키로 안 바뀐다)

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var gameMu sync.Mutex // 게임은 하나 — 테스트는 하나씩

func (l *Link) gameDir() string {
	// …/BepInEx/plugins/Lethe → 게임 폴더
	return filepath.Dir(filepath.Dir(filepath.Dir(l.cfg.LetheDir)))
}
func (l *Link) testDir() string { return filepath.Join(l.cfg.LetheDir, "letheide-test") }
func (l *Link) bepLog() string  { return filepath.Join(l.gameDir(), "BepInEx", "LogOutput.log") }

// ── 게임 프로세스

type gameProc struct {
	pid     int
	started time.Time
	env     map[string]string
}

// findGame 은 실행 중인 LimbusCompany.exe 를 찾는다
func findGame() *gameProc {
	if runtime.GOOS == "windows" {
		out, err := exec.Command("tasklist", "/FI", "IMAGENAME eq LimbusCompany.exe", "/FO", "CSV", "/NH").Output()
		if err != nil || !bytes.Contains(out, []byte("LimbusCompany.exe")) {
			return nil
		}
		f := strings.Split(string(out), ",")
		if len(f) < 2 {
			return nil
		}
		pid, _ := strconv.Atoi(strings.Trim(f[1], `"`))
		return &gameProc{pid: pid}
	}
	ents, _ := os.ReadDir("/proc")
	for _, e := range ents {
		pid, err := strconv.Atoi(e.Name())
		if err != nil {
			continue
		}
		comm, _ := os.ReadFile(fmt.Sprintf("/proc/%d/comm", pid))
		if strings.TrimSpace(string(comm)) != "LimbusCompany.e" {
			continue
		}
		g := &gameProc{pid: pid, env: map[string]string{}}
		if st, err := os.Stat(fmt.Sprintf("/proc/%d", pid)); err == nil {
			g.started = st.ModTime()
		}
		if b, err := os.ReadFile(fmt.Sprintf("/proc/%d/environ", pid)); err == nil {
			for _, kv := range bytes.Split(b, []byte{0}) {
				if k, v, ok := strings.Cut(string(kv), "="); ok && (k == "SteamGameId" || k == "SteamAppId" || k == "STEAM_COMPAT_APP_ID") {
					g.env[k] = v
				}
			}
		}
		return g
	}
	return nil
}

// newestPlugin 은 BepInEx/plugins 아래 DLL 중 가장 최근에 바뀐 것
func (l *Link) newestPlugin() (string, time.Time) {
	var name string
	var at time.Time
	filepath.Walk(filepath.Join(l.gameDir(), "BepInEx", "plugins"), func(p string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() || !strings.EqualFold(filepath.Ext(p), ".dll") {
			return nil
		}
		if info.ModTime().After(at) {
			name, at = filepath.Base(p), info.ModTime()
		}
		return nil
	})
	return name, at
}

// needRestart 는 재시작이 필요한 이유 ("" = 필요 없음)
func (l *Link) needRestart(g *gameProc) string {
	if g == nil {
		return "게임이 꺼져 있어요"
	}
	if g.started.IsZero() {
		return ""
	}
	if name, at := l.newestPlugin(); at.After(g.started.Add(2 * time.Second)) {
		return fmt.Sprintf("게임이 켜진 뒤 플러그인 %s 가 바뀌었어요", name)
	}
	return ""
}

func (l *Link) stopGame(g *gameProc) {
	if g == nil {
		return
	}
	if runtime.GOOS == "windows" {
		exec.Command("taskkill", "/PID", strconv.Itoa(g.pid)).Run()
	} else if p, err := os.FindProcess(g.pid); err == nil {
		p.Signal(os.Interrupt)
		exec.Command("kill", strconv.Itoa(g.pid)).Run()
	}
	for i := 0; i < 40 && findGame() != nil; i++ {
		time.Sleep(time.Second)
	}
}

// killGame 은 멈춘 게임을 끈다: 먼저 점잖게, 10초 안에 안 꺼지면 강제로
func (l *Link) killGame() {
	g := findGame()
	if g == nil {
		return
	}
	if runtime.GOOS == "windows" {
		exec.Command("taskkill", "/PID", strconv.Itoa(g.pid)).Run()
	} else {
		exec.Command("kill", strconv.Itoa(g.pid)).Run()
	}
	for i := 0; i < 10 && findGame() != nil; i++ {
		time.Sleep(time.Second)
	}
	if findGame() == nil {
		return
	}
	if runtime.GOOS == "windows" {
		exec.Command("taskkill", "/F", "/PID", strconv.Itoa(g.pid)).Run()
	} else {
		exec.Command("kill", "-9", strconv.Itoa(g.pid)).Run()
	}
	for i := 0; i < 10 && findGame() != nil; i++ {
		time.Sleep(time.Second)
	}
}

// canceled 는 사이트에서 [강제 중지] 를 눌렀는지 본다 (못 물어보면 false)
func (l *Link) canceled(j *job) (bool, bool) {
	resp, err := l.http.Get(l.ep("/jobs/" + j.ID))
	if err != nil {
		return false, false
	}
	defer resp.Body.Close()
	var st struct {
		Canceled, KillGame bool
	}
	if resp.StatusCode != 200 || json.NewDecoder(resp.Body).Decode(&st) != nil {
		return false, false
	}
	return st.Canceled, st.KillGame
}

// stopTest 는 중지된 시험을 정리한다: 아직 안 읽은 명령은 지우고, 게임 안 테스트에도 그만하라고 알린다
func (l *Link) stopTest(j *job, kill bool) {
	os.Remove(filepath.Join(l.testDir(), "cmd.json"))
	os.WriteFile(filepath.Join(l.testDir(), "cancel.json"), []byte(`{"id":"`+j.ID+`"}`), 0o644)
	if kill {
		log.Printf("시험 %s 강제 중지 — 게임을 꺼요", j.ID)
		l.killGame()
		os.Remove(filepath.Join(l.testDir(), "cancel.json"))
	} else {
		log.Printf("시험 %s 강제 중지", j.ID)
	}
}

// startGame: 설정의 launch 가 있으면 그걸, 없으면 Steam 으로 (게임이 켜져 있을 때 본 Steam 게임 ID 를 기억해 둔다)
func (l *Link) startGame() error {
	if c := strings.TrimSpace(l.cfg.Launch); c != "" {
		cmd := shellCmd(c)
		cmd.Dir = l.gameDir()
		return cmd.Start()
	}
	if runtime.GOOS == "windows" {
		cmd := exec.Command(filepath.Join(l.gameDir(), "LimbusCompany.exe"))
		cmd.Dir = l.gameDir()
		return cmd.Start()
	}
	id := l.cfg.SteamGameID
	if id == "" {
		return errors.New("게임을 켜는 방법을 아직 몰라요 — 게임을 한 번 직접 켜 두면 연결 프로그램이 기억해요 (또는 설정의 launch)")
	}
	n, err := strconv.ParseUint(id, 10, 64)
	if err != nil {
		return err
	}
	// SteamGameId 는 이미 실행용 ID. 앱 ID 만 있으면: 바로가기(비 Steam 게임)는 (앱 ID << 32) | 0x02000000
	gid := id
	if n < 1<<32 && n > 1<<31-1 {
		gid = strconv.FormatUint(n<<32|0x02000000, 10)
	}
	return exec.Command("steam", "steam://rungameid/"+gid).Start()
}

func shellCmd(c string) *exec.Cmd {
	if runtime.GOOS == "windows" {
		return exec.Command("cmd", "/C", c)
	}
	return exec.Command("sh", "-c", c)
}

// restoreEncounter: 시험 전투 전에 남겨 둔 원래 encounter.json 이 있으면 되돌린다 (시험 끝 · 연결 프로그램 시작 때)
func (l *Link) restoreEncounter() {
	if l.cfg.LetheDir == "" {
		return
	}
	enc := filepath.Join(l.cfg.LetheDir, "encounter.json")
	orig, err := os.ReadFile(enc + ".letheide-orig")
	if err != nil {
		return
	}
	if os.WriteFile(enc, orig, 0o644) == nil {
		os.Remove(enc + ".letheide-orig")
	}
}

// rememberGame 은 켜져 있는 게임의 Steam ID 를 기억한다 (다음에 켤 때 쓰려고)
func (l *Link) rememberGame(g *gameProc) {
	if g == nil || g.env == nil {
		return
	}
	id := g.env["SteamGameId"]
	if id == "" {
		id = g.env["STEAM_COMPAT_APP_ID"]
	}
	if id != "" && id != l.cfg.SteamGameID {
		l.cfg.SteamGameID = id
		l.cfg.save()
	}
}

// placeWindows: Hyprland 이면 게임 창·BepInEx 콘솔 창을 설정한 작업공간으로 (설정이 없으면 그대로)
func (l *Link) placeWindows() {
	if os.Getenv("HYPRLAND_INSTANCE_SIGNATURE") == "" || (l.cfg.GameWorkspace == "" && l.cfg.ConsoleWorkspace == "") {
		return
	}
	for i := 0; i < 60; i++ {
		out, err := exec.Command("hyprctl", "clients", "-j").Output()
		if err != nil {
			return
		}
		var cs []struct {
			Address string `json:"address"`
			Class   string `json:"class"`
			Title   string `json:"title"`
		}
		json.Unmarshal(out, &cs)
		var game, console string
		for _, c := range cs {
			if !strings.HasPrefix(c.Class, "steam_app") {
				continue
			}
			if c.Title == "LimbusCompany" {
				game = c.Address
			} else if c.Title != "" {
				console = c.Address
			}
		}
		if game != "" {
			move := func(addr, ws string) {
				if addr == "" || ws == "" {
					return
				}
				// 새 Lua 설정이면 hl.dsp, 옛 설정이면 movetoworkspacesilent
				lua := fmt.Sprintf("hl.dsp.window.move({ workspace = '%s', follow = false, window = 'address:%s' })", ws, addr)
				if out, _ := exec.Command("hyprctl", "dispatch", lua).CombinedOutput(); !bytes.HasPrefix(bytes.TrimSpace(out), []byte("ok")) {
					exec.Command("hyprctl", "dispatch", "movetoworkspacesilent", ws+",address:"+addr).Run()
				}
			}
			move(game, l.cfg.GameWorkspace)
			move(console, l.cfg.ConsoleWorkspace)
			return
		}
		time.Sleep(2 * time.Second)
	}
}

// ── 상태 (사이트 '연결 상태'·MCP link_status 에 보임)

func (l *Link) gameInfo() map[string]any {
	g := findGame()
	info := map[string]any{"running": g != nil}
	if g != nil {
		l.rememberGame(g)
		if !g.started.IsZero() {
			info["started"] = g.started.Unix()
		}
		if why := l.needRestart(g); why != "" {
			info["needRestart"] = why
		}
	}
	info["plugin"] = l.hotEnumsVersion()
	if st := l.oldEventsStatus(); st != nil {
		info["oldEvents"] = st
	}
	if b, err := os.ReadFile(filepath.Join(l.testDir(), "status.json")); err == nil {
		var st map[string]any
		if json.Unmarshal(b, &st) == nil {
			info["test"] = st
		}
	}
	return info
}

// ── 게임 로그

var logLevel = regexp.MustCompile(`^\[(Error|Fatal|Warning|Info|Message|Debug)\s*:\s*([^\]]+)\]`)

// gameLog: 오류(와 그 뒤 몇 줄)만, 또는 마지막 n 줄
func (l *Link) gameLog(spec map[string]any) (string, error) {
	f, err := os.Open(l.bepLog())
	if err != nil {
		return "", fmt.Errorf("게임 로그가 없어요 (%s)", l.bepLog())
	}
	defer f.Close()
	st, _ := f.Stat()
	all := spec["all"] == true
	grep, _ := spec["grep"].(string)
	limit := 200
	if v, ok := spec["lines"].(float64); ok && v > 0 {
		limit = int(v)
	}
	var lines []string
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1<<20), 4<<20)
	inErr := 0
	seen := map[string]int{}
	for sc.Scan() {
		s := sc.Text()
		m := logLevel.FindStringSubmatch(s)
		switch {
		case grep != "":
			if strings.Contains(s, grep) {
				lines = append(lines, s)
			}
		case all:
			lines = append(lines, s)
		case m != nil && (m[1] == "Error" || m[1] == "Fatal"):
			key := s
			if len(key) > 160 {
				key = key[:160]
			}
			seen[key]++
			if seen[key] > 1 {
				inErr = 0
				continue // 같은 오류는 처음 것만
			}
			lines = append(lines, s)
			inErr = 6
		case m == nil && inErr > 0:
			lines = append(lines, "    "+s)
			inErr--
		default:
			inErr = 0
		}
	}
	if len(lines) > limit {
		lines = lines[len(lines)-limit:]
	}
	var rep []string
	for k, n := range seen {
		if n > 1 {
			rep = append(rep, fmt.Sprintf("%d번: %s", n, k))
		}
	}
	sort.Strings(rep)
	head := fmt.Sprintf("게임 로그 %s (%d KB, %s 수정)\n", l.bepLog(), st.Size()>>10, st.ModTime().Format("01-02 15:04:05"))
	if len(rep) > 0 {
		head += "반복된 오류:\n  " + strings.Join(rep, "\n  ") + "\n"
	}
	return head + strings.Join(lines, "\n"), nil
}

// ── 테스트

type testSpec struct {
	Gen       int64           `json:"gen"`       // 이 적용 번호까지 게임에 들어간 뒤 시작
	Encounter json.RawMessage `json:"encounter"` // 있으면 encounter.json 으로 (끝나면 원래 것으로 되돌림)
	Restart   string          `json:"restart"`   // "auto"(기본) · "always" · "never"
	TimeoutS  int             `json:"timeoutSec"`
	Cmd       map[string]any  `json:"cmd"` // 게임 플러그인에 그대로 (party · actions · rounds …)
}

func (l *Link) runTest(j *job) {
	gameMu.Lock()
	defer gameMu.Unlock()
	var sp testSpec
	if err := json.Unmarshal(j.Spec, &sp); err != nil {
		l.jobDone(j, false, []byte("테스트 내용을 못 읽었어요: "+err.Error()))
		return
	}
	say := func(f string, a ...any) { l.jobLog(j, fmt.Sprintf(f, a...)+"\n") }
	fail := func(f string, a ...any) { l.jobDone(j, false, []byte(fmt.Sprintf(f, a...))) }

	// 1) 사이트 적용본을 게임 폴더로
	for i := 0; i < 15 && l.gen < sp.Gen && !l.noSync; i++ {
		if c, kill := l.canceled(j); c {
			l.stopTest(j, kill)
			return
		}
		if err := l.syncOnce(); err != nil {
			say("동기화 오류: %v", err)
		}
		if l.gen < sp.Gen {
			time.Sleep(2 * time.Second)
		}
	}
	if l.gen < sp.Gen && !l.noSync {
		fail("적용본(%d)을 게임 폴더로 못 받았어요 (지금 %d)", sp.Gen, l.gen)
		return
	}
	if _, err := l.installHotEnums(); err != nil {
		say("⚠ 게임 플러그인: %v", err)
	}
	l.installOldEvents()
	if v := l.hotEnumsVersion(); !versionAtLeast(v, 0, 5) {
		fail("게임 플러그인 LetheHotEnums 가 %q 라 자동 테스트를 못 해요 (0.5.0 이상)", v)
		return
	}

	// 2) 게임: 필요할 때만 재시작
	g := findGame()
	l.rememberGame(g)
	why := l.needRestart(g)
	if sp.Restart == "always" && why == "" {
		why = "재시작을 요청함"
	}
	if why != "" && sp.Restart == "never" {
		fail("재시작이 필요하지만(%s) restart=never 라서 멈췄어요", why)
		return
	}

	// 3) 시험 전투와 명령
	os.MkdirAll(l.testDir(), 0o755)
	enc := filepath.Join(l.cfg.LetheDir, "encounter.json")
	if len(sp.Encounter) > 0 && string(sp.Encounter) != "null" {
		// 원래 것을 파일로도 남긴다 — 시험 도중 연결 프로그램이 꺼져도 다음에 켤 때 되돌린다 (restoreEncounter)
		bak := enc + ".letheide-orig"
		if _, err := os.Stat(bak); err != nil {
			if orig, err := os.ReadFile(enc); err == nil {
				os.WriteFile(bak, orig, 0o644)
			}
		}
		defer l.restoreEncounter()
		if err := os.WriteFile(enc, sp.Encounter, 0o644); err != nil {
			fail("encounter.json 을 못 썼어요: %v", err)
			return
		}
		say("시험 전투(encounter.json)를 썼어요 — 끝나면 원래 것으로 되돌려요")
	}
	if sp.Cmd == nil {
		sp.Cmd = map[string]any{}
	}
	sp.Cmd["id"] = j.ID
	if why != "" {
		sp.Cmd["reload"] = false // 막 켠 게임은 이미 새로 읽었다
	}
	out := filepath.Join(l.testDir(), "out", j.ID)
	os.RemoveAll(out)
	cb, _ := json.Marshal(sp.Cmd)
	os.Remove(filepath.Join(l.testDir(), "cmd.json"))

	if why != "" {
		say("게임을 다시 켜요: %s", why)
		l.stopGame(g)
		// cmd 는 끈 뒤에 둔다 — 켜지면 플러그인이 타이틀부터 알아서 진행
		if err := os.WriteFile(filepath.Join(l.testDir(), "cmd.json"), cb, 0o644); err != nil {
			fail("명령 파일을 못 썼어요: %v", err)
			return
		}
		time.Sleep(2 * time.Second)
		if err := l.startGame(); err != nil {
			os.Remove(filepath.Join(l.testDir(), "cmd.json"))
			fail("게임을 못 켰어요: %v", err)
			return
		}
		go l.placeWindows()
	} else {
		say("게임은 그대로 두고 8 키 새로고침 뒤 테스트해요")
		if err := os.WriteFile(filepath.Join(l.testDir(), "cmd.json"), cb, 0o644); err != nil {
			fail("명령 파일을 못 썼어요: %v", err)
			return
		}
	}

	// 4) 기다리기
	limit := time.Duration(sp.TimeoutS) * time.Second
	if limit <= 0 {
		limit = 12 * time.Minute
	}
	deadline := time.Now().Add(limit)
	lastStep := ""
	res := filepath.Join(out, "result.json")
	for {
		if _, err := os.Stat(res); err == nil {
			time.Sleep(1500 * time.Millisecond) // 마지막 스크린샷이 저장될 시간
			break
		}
		if c, kill := l.canceled(j); c {
			l.stopTest(j, kill)
			return
		}
		if time.Now().After(deadline) {
			os.Remove(filepath.Join(l.testDir(), "cmd.json"))
			fail("%s 안에 끝나지 않았어요 (마지막 단계: %s)", limit, lastStep)
			return
		}
		if findGame() == nil && time.Since(deadline.Add(-limit)) > 90*time.Second {
			fail("게임이 꺼졌어요 (마지막 단계: %s) — 게임 로그를 확인하세요", lastStep)
			return
		}
		if b, err := os.ReadFile(filepath.Join(l.testDir(), "status.json")); err == nil {
			var st struct {
				ID, Step, Wait string
				Round          int
			}
			if json.Unmarshal(b, &st) == nil && st.ID == j.ID {
				s := st.Step
				if st.Round > 0 {
					s += fmt.Sprintf(" (%d 라운드)", st.Round)
				}
				if st.Wait != "" {
					s += " — " + st.Wait
				}
				if s != lastStep {
					say("게임: %s", s)
					lastStep = s
				}
			}
		}
		time.Sleep(2 * time.Second)
	}

	// 5) 결과 올리기
	files, _ := os.ReadDir(out)
	n := 0
	for _, f := range files {
		if f.IsDir() || f.Name() == "result.json" {
			continue
		}
		if err := l.uploadTestFile(j, out, f.Name()); err != nil {
			say("⚠ %s 올리기 실패: %v", f.Name(), err)
			continue
		}
		n++
	}
	b, _ := os.ReadFile(res)
	say("결과와 화면 %d장을 올렸어요", n)
	l.jobDone(j, true, b)
}

func (l *Link) uploadTestFile(j *job, dir, name string) error {
	f, err := os.Open(filepath.Join(dir, name))
	if err != nil {
		return err
	}
	defer f.Close()
	resp, err := l.http.Post(l.ep("/jobs/"+j.ID+"/file?name="+name), "application/octet-stream", f)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	return readResp(resp, nil)
}

func (l *Link) runLog(j *job) {
	var spec map[string]any
	json.Unmarshal(j.Spec, &spec)
	txt, err := l.gameLog(spec)
	if err != nil {
		l.jobDone(j, false, []byte(err.Error()))
		return
	}
	l.jobDone(j, true, []byte(txt))
}

// 게임 켜기·끄기만 (MCP game_control)
func (l *Link) runControl(j *job) {
	gameMu.Lock()
	defer gameMu.Unlock()
	var spec struct{ Action string }
	json.Unmarshal(j.Spec, &spec)
	g := findGame()
	switch spec.Action {
	case "stop":
		l.stopGame(g)
		l.jobDone(j, true, []byte("게임을 껐어요"))
	case "start", "restart":
		if g != nil && spec.Action == "start" {
			l.jobDone(j, true, []byte("게임이 이미 켜져 있어요"))
			return
		}
		l.rememberGame(g)
		l.stopGame(g)
		if err := l.startGame(); err != nil {
			l.jobDone(j, false, []byte(err.Error()))
			return
		}
		go l.placeWindows()
		l.jobDone(j, true, []byte("게임을 켰어요 — 타이틀까지 1~2분 걸려요"))
	default:
		l.jobDone(j, false, []byte("action 은 start · stop · restart 중 하나"))
	}
}

var _ = io.Discard
var _ = log.Print
var _ = http.MethodGet
