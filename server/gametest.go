package main

// 게임 자동 테스트 · 게임 로그 · 게임 켜기/끄기 — 연결 프로그램 작업(kind test · log · game)으로 사용자 PC 에서 돈다.
// 결과(result.json · 스크린샷)는 <사용자>/tests/<작업 ID>/ 에 둔다 (모드 폴더 밖이라 게임으로 안 내려감).

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

func (ws *Workspace) testsDir() string { return filepath.Join(ws.userDir, "tests") }

var safeTestFile = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(png|json)$`)
var safeJobID = regexp.MustCompile(`^[a-f0-9]{8,32}$`)

// queueJob 은 연결 프로그램에 작업을 넘긴다
func (s *Site) queueJob(u *User, kind, mod string, spec any) (*Job, error) {
	raw, err := json.Marshal(spec)
	if err != nil {
		return nil, err
	}
	l := s.link(u)
	l.mu.Lock()
	defer l.mu.Unlock()
	if !l.connected() {
		return nil, errors.New("연결 프로그램이 꺼져 있어요 — 내 PC 에서 letheide-link 를 켜 주세요")
	}
	now := time.Now().Unix()
	j := &Job{ID: randHex(8), Kind: kind, Mod: mod, Status: "queued", Created: now, Updated: now, Spec: raw}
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

// cancelJob 은 대기·진행 중인 작업을 사용자가 멈춘 것으로 끝낸다
func (s *Site) cancelJob(u *User, id string, killGame bool) error {
	l := s.link(u)
	l.mu.Lock()
	defer l.mu.Unlock()
	j := l.find(id)
	if j == nil {
		return errors.New("없는 작업이에요")
	}
	if j.Status != "queued" && j.Status != "running" {
		return errors.New("이미 끝난 작업이에요")
	}
	why := "사용자가 강제로 멈췄어요"
	if killGame {
		why += " (게임도 끔)"
	}
	j.Status, j.Canceled, j.KillGame = "failed", true, killGame
	j.Log, j.Result, j.Updated = tail(j.Log+why+"\n", 32<<10), why, time.Now().Unix()
	return nil
}

// waitJob 은 작업이 끝날 때까지(또는 시간이 다 될 때까지) 기다린다. 끝났으면 사본을 돌려준다
func (s *Site) waitJob(u *User, id string, limit time.Duration) (Job, bool) {
	l := s.link(u)
	deadline := time.Now().Add(limit)
	for {
		l.mu.Lock()
		j := l.find(id)
		var c Job
		if j != nil {
			c = *j
		}
		l.mu.Unlock()
		if j == nil {
			return c, false
		}
		if c.Status == "done" || c.Status == "failed" {
			return c, true
		}
		if time.Now().After(deadline) {
			return c, false
		}
		time.Sleep(time.Second)
	}
}

// ── 결과 읽기

type TestResult struct {
	ID     string `json:"id"`
	Status string `json:"status"` // ok · fail · stall · timeout · error
	Reason string `json:"reason"`
	Rounds int    `json:"rounds"`
	Used   []struct {
		Round int `json:"round"`
		Unit  int `json:"unit"`
		Skill int `json:"skill"`
	} `json:"used"`
	Errors []struct {
		Round  int    `json:"round"`
		Step   string `json:"step"`
		Source string `json:"source"`
		Msg    string `json:"msg"`
	} `json:"errors"`
	Repeated []struct {
		Key   string `json:"key"`
		Count int    `json:"count"`
	} `json:"repeated"`
	Noise int      `json:"ignoredNoise"`
	Shots []string `json:"shots"`
	// 3일 지나 지운 스크린샷 수 (결과 글은 남긴다)
	ShotsGone int `json:"shotsGone,omitempty"`
	Events    []struct {
		Kind string `json:"kind"`
		Msg  string `json:"msg"`
	} `json:"events"`
}

func (ws *Workspace) testResult(id string) (*TestResult, error) {
	if !safeJobID.MatchString(id) {
		return nil, errors.New("테스트 ID 가 이상해요")
	}
	b, err := os.ReadFile(filepath.Join(ws.testsDir(), id, "result.json"))
	if err != nil {
		return nil, errors.New("아직 결과가 없어요")
	}
	var r TestResult
	if err := json.Unmarshal(b, &r); err != nil {
		return nil, err
	}
	kept := r.Shots[:0]
	for _, n := range r.Shots {
		if _, err := os.Stat(filepath.Join(ws.testsDir(), id, n)); err == nil {
			kept = append(kept, n)
		}
	}
	r.ShotsGone, r.Shots = len(r.Shots)-len(kept), kept
	return &r, nil
}

// summary 는 AI·사람이 읽을 요약
func (r *TestResult) summary() string {
	var b strings.Builder
	label := map[string]string{"ok": "통과", "fail": "실패(전투 중 오류)", "stall": "멈춤", "timeout": "시간 초과", "error": "테스트 실행기 오류"}[r.Status]
	if label == "" {
		label = r.Status
	}
	if r.Status == "fail" && r.Reason != "" {
		label = "실패" // 전투 전에 막힌 경우 — 이유가 따로 붙는다
	}
	fmt.Fprintf(&b, "테스트 %s: %s", r.ID, label)
	if r.Reason != "" {
		fmt.Fprintf(&b, " — %s", r.Reason)
	}
	fmt.Fprintf(&b, "\n라운드 %d\n", r.Rounds)
	if len(r.Used) > 0 {
		b.WriteString("실제로 쓴 스킬 (라운드: 유닛 스킬):\n")
		last := -1
		for _, u := range r.Used {
			if u.Round != last {
				if last >= 0 {
					b.WriteString("\n")
				}
				fmt.Fprintf(&b, "  %d:", u.Round)
				last = u.Round
			}
			fmt.Fprintf(&b, " %d·%d", u.Unit, u.Skill)
		}
		b.WriteString("\n")
	}
	var battle, load []string
	loadN, dumps := 0, 0
	loadSeen := map[string]int{}
	for _, e := range r.Errors {
		if e.Step != "battle" {
			// 읽기 단계 오류는 첫 줄만, 같은 것은 묶는다 (Lethe 가 로캘 실패 때 JSON 을 통째로 찍는 것도 셈만)
			loadN++
			first := strings.TrimSpace(strings.SplitN(e.Msg, "\n", 2)[0])
			if strings.HasPrefix(first, "[") || strings.HasPrefix(first, "{") {
				dumps++
				continue
			}
			if len(first) > 200 {
				first = first[:200] + "…"
			}
			key := "[" + e.Source + "] " + first
			if i, ok := loadSeen[key]; ok {
				load[i] = strings.TrimSuffix(load[i], fmt.Sprintf(" (×%d)", loadCount(load[i]))) + fmt.Sprintf(" (×%d)", loadCount(load[i])+1)
				continue
			}
			loadSeen[key] = len(load)
			load = append(load, "  "+key)
			continue
		}
		msg := e.Msg
		if len(msg) > 700 {
			msg = msg[:700] + "…"
		}
		battle = append(battle, fmt.Sprintf("  %d라운드 [%s] %s", e.Round, e.Source, strings.ReplaceAll(msg, "\n", "\n      ")))
	}
	if dumps > 0 {
		load = append(load, fmt.Sprintf("  [Lethe] 로캘 JSON 출력 %d개 (위 'Cannot load custom locale' 와 같이 나옴)", dumps))
	}
	if len(battle) > 0 {
		fmt.Fprintf(&b, "전투 중 오류 %d개:\n%s\n", len(battle), strings.Join(battle, "\n"))
	}
	if len(load) > 0 {
		if len(load) > 10 {
			load = append(load[:10], fmt.Sprintf("  … 그 밖에 %d가지 (game_log 로 전체 보기)", len(load)-10))
		}
		fmt.Fprintf(&b, "읽기·준비 중 오류 %d개 (다른 모드 것일 수 있음 · 첫 줄만):\n%s\n", loadN, strings.Join(load, "\n"))
	}
	if len(r.Repeated) > 0 {
		b.WriteString("반복된 오류:\n")
		for i, x := range r.Repeated {
			if i == 8 {
				break
			}
			k := x.Key
			if len(k) > 200 {
				k = k[:200] + "…"
			}
			fmt.Fprintf(&b, "  %d번 %s\n", x.Count, strings.ReplaceAll(k, "\n", " | "))
		}
	}
	if r.Noise > 0 {
		fmt.Fprintf(&b, "(원작 게임이 늘 내는 오류 %d개는 뺐어요)\n", r.Noise)
	}
	if len(r.Shots) > 0 {
		fmt.Fprintf(&b, "화면 %d장: %s\n", len(r.Shots), strings.Join(r.Shots, ", "))
	}
	return b.String()
}

// loadCount 는 "… (×3)" 꼬리의 숫자 (없으면 1)
func loadCount(s string) int {
	var n int
	if i := strings.LastIndex(s, " (×"); i >= 0 && strings.HasSuffix(s, ")") {
		fmt.Sscanf(s[i+len(" (×"):], "%d", &n)
	}
	if n < 1 {
		n = 1
	}
	return n
}

// pickShots 는 AI 에게 보여 줄 화면 몇 장 (멈춤·실패 화면 + 마지막 몇 장)
func (r *TestResult) pickShots(n int) []string {
	var out []string
	add := func(s string) {
		for _, o := range out {
			if o == s {
				return
			}
		}
		out = append(out, s)
	}
	for _, s := range r.Shots {
		if strings.Contains(s, "stall") || strings.Contains(s, "nostart") {
			add(s)
		}
	}
	for i := len(r.Shots) - 1; i >= 0 && len(out) < n; i-- {
		add(r.Shots[i])
	}
	sort.Strings(out)
	return out
}

func (ws *Workspace) imageBlock(id, name string) (map[string]any, error) {
	if !safeJobID.MatchString(id) || !safeTestFile.MatchString(name) || !strings.HasSuffix(name, ".png") {
		return nil, errors.New("화면 이름이 이상해요")
	}
	b, err := os.ReadFile(filepath.Join(ws.testsDir(), id, name))
	if err != nil {
		return nil, fmt.Errorf("화면 %s 가 없어요", name)
	}
	if small, err := shrinkPNG(b, 960); err == nil {
		b = small
	}
	return map[string]any{"type": "image", "data": base64.StdEncoding.EncodeToString(b), "mimeType": "image/png"}, nil
}

type testListItem struct {
	ID      string `json:"id"`
	Status  string `json:"status"`
	Reason  string `json:"reason"`
	Rounds  int    `json:"rounds"`
	Shots   int    `json:"shots"`
	Created int64  `json:"created"`
}

func (ws *Workspace) listTests() []testListItem {
	ents, _ := os.ReadDir(ws.testsDir())
	var out []testListItem
	for _, e := range ents {
		if !e.IsDir() {
			continue
		}
		it := testListItem{ID: e.Name()}
		if info, err := e.Info(); err == nil {
			it.Created = info.ModTime().Unix()
		}
		if r, err := ws.testResult(e.Name()); err == nil {
			it.Status, it.Reason, it.Rounds, it.Shots = r.Status, r.Reason, r.Rounds, len(r.Shots)
		}
		out = append(out, it)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Created > out[j].Created })
	return out
}

// pruneTests 는 오래된 테스트 결과를 지운다 (최근 40개만)
// 테스트 스크린샷은 3일만 둔다 (디스크를 가장 많이 먹는 것). result.json 은 남겨 기록은 보인다
const shotKeep = 72 * time.Hour

// sweepShots 는 모든 사용자의 오래된 스크린샷을 지운다. 사이트가 켜져 있는 동안 1시간마다
func (s *Site) sweepShots() {
	for {
		cut := time.Now().Add(-shotKeep)
		n := 0
		users, _ := os.ReadDir(filepath.Join(s.dataDir, "users"))
		for _, u := range users {
			tests := filepath.Join(s.dataDir, "users", u.Name(), "tests")
			runs, _ := os.ReadDir(tests)
			for _, r := range runs {
				files, _ := os.ReadDir(filepath.Join(tests, r.Name()))
				for _, f := range files {
					if f.IsDir() || !strings.HasSuffix(f.Name(), ".png") {
						continue
					}
					if info, err := f.Info(); err == nil && info.ModTime().Before(cut) {
						if os.Remove(filepath.Join(tests, r.Name(), f.Name())) == nil {
							n++
						}
					}
				}
			}
		}
		if n > 0 {
			log.Printf("3일 지난 테스트 스크린샷 %d장을 지웠어요", n)
		}
		time.Sleep(time.Hour)
	}
}

func (ws *Workspace) pruneTests() {
	list := ws.listTests()
	for i := 40; i < len(list); i++ {
		os.RemoveAll(filepath.Join(ws.testsDir(), list[i].ID))
	}
}

// ── 시험 전투 만들기 (Playground encounter.json)

type testEnemy struct {
	ID    int `json:"id"`
	Level int `json:"level"`
	Count int `json:"count"`
	Sync  int `json:"sync"`
}

func buildEncounter(enemies []testEnemy, mapName string, turns int) map[string]any {
	units := []any{}
	for _, e := range enemies {
		if e.Level <= 0 {
			e.Level = 60
		}
		if e.Count <= 0 {
			e.Count = 1
		}
		if e.Sync <= 0 {
			e.Sync = 4
		}
		units = append(units, map[string]any{"unitID": e.ID, "unitLevel": e.Level, "unitCount": e.Count, "unitSyncLevel": e.Sync, "isHide": false})
	}
	if turns <= 0 {
		turns = 99
	}
	cam := map[string]any{"defaultPosX": 0.0, "defaultPosY": 0.0, "defaultPosZ": 50.0, "isWaveInfo": false}
	mapInfo := map[string]any{"mapName": mapName, "mapSize": -1.0}
	return map[string]any{
		"id": 1, "stageLevel": 60, "stageType": "Normal", "isBatonPassOn": false, "stageEnemyType": "",
		"battleCameraInfo": cam, "includeBoss": 1, "staminaType": "", "staminaCost": 0, "recommendedLevel": 60,
		"story":     map[string]any{"enter": []any{}, "exit": []any{}, "others": []any{}},
		"questlist": []any{}, "dangerLevel": 0, "attributeType": "NONE", "attackType": "", "abnormalityEventList": []any{},
		"stageScriptList": []any{"Normal"}, "eventScriptName": "",
		"participantInfo": map[string]any{"min": 1, "max": 12, "mustIncludeIdList": []any{}},
		"waveList": []any{map[string]any{
			"battleMapInfo": mapInfo, "unitList": units, "subUnitList": []any{}, "supportUnitList": []any{}, "assistantUnitList": []any{},
			"isBatonPassOn": false, "isOverrideMapChange": false, "bgmList": []any{"Battle_Cp1_Ally_2", "Battle_Cp1_Enemy_2"},
			"allyPositionID": 1, "enemyPositionID": 18, "useUserSelection": false, "battleCameraWaveInfo": cam,
		}},
		"turnLimit":      turns,
		"rewardList":     []any{map[string]any{"type": "EXP", "rewardId": 1, "num": 1, "prob": 1.0}},
		"blockEnemyInfo": false, "forceAllyFormation": false, "hasGoldenBough": false, "hasGoldenBoughGray": false,
		"unlockDanteAbility": false, "abstainSupporterCharacterIds": []any{}, "lobotomyStageType": 0, "libraryOfRuinaStageType": 0,
		"isPilgrimageStage": false, "allowMaxEnemyViewCount": 0, "stageClearTypeSurvived": false,
		"stageContinueInfo": map[string]any{"continueDataId": -1, "isContinueEnabled": false, "isContinueAssist": false, "ver": 0},
		"controlValueList":  []any{}, "excludedWhenEnterBattleCharacterIds": []any{}, "effectiveResistCondition": 1.25,
		"bossRaidId": 0, "sprName": "", "uiConfigs": map[string]any{"recommendSyncLevel": 0, "enemyList": []any{}},
	}
}

// applyMod 은 [게임에 적용] 과 같다 — 모드 지금 상태를 적용본으로
func (ws *Workspace) applyMod(mod string) (int64, error) {
	if mod == "" || strings.ContainsAny(mod, `/\`) || strings.HasPrefix(mod, ".") {
		return 0, errors.New("모드 이름이 이상해요")
	}
	if st, err := os.Stat(filepath.Join(ws.ModsDir(), mod)); err != nil || !st.IsDir() {
		return 0, fmt.Errorf("모드 %s 가 없어요", mod)
	}
	applyMu.Lock()
	defer applyMu.Unlock()
	a, err := ws.applied()
	if err != nil {
		return 0, err
	}
	if err := ws.snapshotMod(a, mod); err != nil {
		return 0, err
	}
	a.Gen++
	ws.pruneBlobs(a)
	return a.Gen, ws.saveApplied(a)
}

func (ws *Workspace) appliedGen() int64 {
	applyMu.Lock()
	defer applyMu.Unlock()
	if a, err := ws.applied(); err == nil {
		return a.Gen
	}
	return 0
}

// ── 테스트 시작 (MCP · 화면 공용)

type TestRequest struct {
	Mod       string           `json:"mod"`       // 이 모드를 먼저 적용 (비우면 적용본 그대로)
	Apply     *bool            `json:"apply"`     // 기본 true
	Party     []map[string]any `json:"party"`     // [{personality, level, sync}]
	Actions   any              `json:"actions"`   // 라운드별 [[{unit, skill}]] · "auto"
	Rounds    int              `json:"rounds"`    // 기본 3
	Enemies   []testEnemy      `json:"enemies"`   // 주면 시험 전투를 새로 만든다
	Map       string           `json:"map"`       // enemies 와 함께: 맵 이름 (!custom_… 또는 원작)
	Encounter map[string]any   `json:"encounter"` // encounter.json 통째로 (enemies 대신)
	Stage     int              `json:"stage"`     // Playground(6006583) 말고 다른 스테이지
	Expect    map[string]any   `json:"expect"`    // 게임에 들어갔는지 볼 ID {personality:[…], skill:[…], enemy:[…], passive:[…]}
	Battle    *bool            `json:"battle"`    // false = 전투 없이 데이터 확인만
	Reload    *bool            `json:"reload"`    // 시작 전 8 키 새로고침 (기본 true)
	Restart   string           `json:"restart"`   // auto · always · never
	StallSec  int              `json:"stallSec"`
	Shots     string           `json:"shots"` // skill(기본) · round · none
	MaxShots  int              `json:"maxShots"`
	Ignore    []string         `json:"ignore"`
	Dante     []map[string]any `json:"dante"`     // 빛의 묘목 쓰기 [{round, id, target?, ui?}] (LetheHotEnums 0.8+)
	ShotEvery float64          `json:"shotEvery"` // 초 — 전투 내내 이 간격으로 찍기
}

func (s *Site) startTest(u *User, ws *Workspace, req TestRequest) (*Job, error) {
	gen := ws.appliedGen()
	if req.Mod != "" && (req.Apply == nil || *req.Apply) {
		g, err := ws.applyMod(req.Mod)
		if err != nil {
			return nil, err
		}
		gen = g
	}
	cmd := map[string]any{"rounds": 3, "stallSec": 75, "shots": "skill", "maxShots": 40}
	if req.Rounds > 0 {
		cmd["rounds"] = req.Rounds
	}
	if req.StallSec > 0 {
		cmd["stallSec"] = req.StallSec
	}
	if req.Shots != "" {
		cmd["shots"] = req.Shots
	}
	if req.MaxShots > 0 {
		cmd["maxShots"] = req.MaxShots
	}
	if len(req.Dante) > 0 {
		cmd["dante"] = req.Dante
	}
	if req.ShotEvery > 0 {
		cmd["shotEvery"] = req.ShotEvery
	}
	if len(req.Party) > 0 {
		cmd["party"] = req.Party
	}
	if req.Actions != nil {
		cmd["actions"] = req.Actions
	}
	if req.Stage > 0 {
		cmd["stage"] = req.Stage
	}
	if req.Expect != nil {
		cmd["expect"] = req.Expect
	}
	if req.Battle != nil {
		cmd["battle"] = *req.Battle
	}
	if req.Reload != nil {
		cmd["reload"] = *req.Reload
	}
	if len(req.Ignore) > 0 {
		cmd["ignore"] = req.Ignore
	}
	spec := map[string]any{"gen": gen, "cmd": cmd, "restart": req.Restart}
	switch {
	case req.Encounter != nil:
		spec["encounter"] = req.Encounter
	case len(req.Enemies) > 0:
		spec["encounter"] = buildEncounter(req.Enemies, req.Map, 0)
	}
	return s.queueJob(u, "test", req.Mod, spec)
}

// ── 연결 프로그램·화면 쪽 HTTP

func (s *Site) registerGameTest(mux *http.ServeMux) {
	// 연결 프로그램이 테스트 결과 파일을 올린다
	mux.HandleFunc("POST /link/{token}/jobs/{id}/file", func(w http.ResponseWriter, r *http.Request) {
		u := s.userByToken(r.PathValue("token"))
		if u == nil {
			writeErr(w, 404, errors.New("알 수 없는 연결 주소예요"))
			return
		}
		id, name := r.PathValue("id"), r.URL.Query().Get("name")
		l := s.link(u)
		l.mu.Lock()
		j := l.find(id)
		l.mu.Unlock()
		if j == nil || j.Kind != "test" || !safeTestFile.MatchString(name) {
			writeErr(w, 400, errors.New("올릴 수 없는 파일이에요"))
			return
		}
		ws := s.workspace(u)
		dir := filepath.Join(ws.testsDir(), id)
		os.MkdirAll(dir, 0o700)
		b, err := io.ReadAll(io.LimitReader(r.Body, 15<<20))
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		if err := os.WriteFile(filepath.Join(dir, name), b, 0o600); err != nil {
			writeErr(w, 500, err)
			return
		}
		writeJSON(w, map[string]any{"ok": true})
	})

	auth := func(fn func(u *User, ws *Workspace, w http.ResponseWriter, r *http.Request)) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			u := s.sessionUser(r)
			if u == nil {
				writeErr(w, 401, errors.New("로그인이 필요해요"))
				return
			}
			fn(u, s.workspace(u), w, r)
		}
	}
	mux.HandleFunc("GET /api/tests", auth(func(u *User, ws *Workspace, w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]any{"tests": ws.listTests()})
	}))
	mux.HandleFunc("GET /api/tests/{id}", auth(func(u *User, ws *Workspace, w http.ResponseWriter, r *http.Request) {
		res, err := ws.testResult(r.PathValue("id"))
		if err != nil {
			writeErr(w, 404, err)
			return
		}
		writeJSON(w, map[string]any{"result": res, "summary": res.summary()})
	}))
	mux.HandleFunc("GET /api/tests/{id}/{name}", auth(func(u *User, ws *Workspace, w http.ResponseWriter, r *http.Request) {
		id, name := r.PathValue("id"), r.PathValue("name")
		if !safeJobID.MatchString(id) || !safeTestFile.MatchString(name) {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "private, max-age=86400")
		http.ServeFile(w, r, filepath.Join(ws.testsDir(), id, name))
	}))
	// 강제 중지: 게임이 이상한 상태로 멈춰 '진행 중' 이 안 풀릴 때. 연결 프로그램이 꺼져 있어도 사이트 쪽은 바로 풀린다
	mux.HandleFunc("POST /api/tests/{id}/cancel", auth(func(u *User, ws *Workspace, w http.ResponseWriter, r *http.Request) {
		kill := r.URL.Query().Get("game") == "1"
		if err := s.cancelJob(u, r.PathValue("id"), kill); err != nil {
			writeErr(w, 400, err)
			return
		}
		writeJSON(w, map[string]any{"ok": true})
	}))

	mux.HandleFunc("POST /api/tests", auth(func(u *User, ws *Workspace, w http.ResponseWriter, r *http.Request) {
		var req TestRequest
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
			writeErr(w, 400, err)
			return
		}
		j, err := s.startTest(u, ws, req)
		if err != nil {
			writeErr(w, 400, err)
			return
		}
		writeJSON(w, map[string]any{"id": j.ID})
	}))
}

// finishTest 는 테스트 작업이 끝났을 때 결과를 저장한다 (link.go 의 done 에서)
func (s *Site) finishTest(u *User, j *Job, ok bool, body []byte) string {
	ws := s.workspace(u)
	if j.Kind != "test" {
		return string(body)
	}
	if !ok {
		return string(body)
	}
	dir := filepath.Join(ws.testsDir(), j.ID)
	os.MkdirAll(dir, 0o700)
	os.WriteFile(filepath.Join(dir, "result.json"), body, 0o600)
	ws.pruneTests()
	if r, err := ws.testResult(j.ID); err == nil {
		ws.events.publish(Event{Kind: "test", Text: strings.SplitN(r.summary(), "\n", 2)[0], OK: r.Status == "ok"})
		return r.summary()
	}
	return "결과를 읽지 못했어요"
}
