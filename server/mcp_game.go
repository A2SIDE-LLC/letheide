package main

// MCP: 게임에 적용 · 연결 상태 · 게임 로그 · 게임 켜기/끄기 · 자동 테스트
// 모두 사용자 PC 의 연결 프로그램(letheide-link 0.3+)이 실제로 한다.

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

func needSite(ws *Workspace) (*Site, error) {
	if ws.site == nil || ws.User == nil {
		return nil, errors.New("사이트(letheide.xyz)에서만 쓸 수 있는 도구예요")
	}
	return ws.site, nil
}

func textBlock(s string) map[string]any { return map[string]any{"type": "text", "text": s} }

// 연결 프로그램 최신판 (link/main.go 의 version, 사이트 Account.tsx 의 LINK_LATEST 와 같이 올린다)
const linkLatest = "0.3.6"

func linkStatusText(ws *Workspace) string {
	l := ws.site.link(ws.User)
	snap := l.snapshot()
	info := snap["info"].(LinkInfo)
	var b strings.Builder
	if !snap["connected"].(bool) {
		seen := snap["seen"].(int64)
		if seen > 0 {
			fmt.Fprintf(&b, "연결 프로그램: 꺼짐 (마지막 연결 %s)\n", time.Unix(seen, 0).Format("01-02 15:04:05"))
		} else {
			b.WriteString("연결 프로그램: 한 번도 연결된 적 없음 — 사용자가 PC 에서 letheide-link 를 켜야 해요\n")
		}
	} else {
		fmt.Fprintf(&b, "연결 프로그램: 켜짐 (버전 %s, %s)\n", info.Version, info.OS)
		if info.Version < linkLatest {
			fmt.Fprintf(&b, "  ⚠ 새 버전 %s 이 있어요 — 사용자에게 사이트 '계정 · MCP' 에서 다시 받아 켜 달라고 하세요 (게임 테스트·Motions 보조 플러그인 자동 설치)\n", linkLatest)
		}
	}
	gen := ws.appliedGen()
	if info.Gen >= gen {
		fmt.Fprintf(&b, "게임 폴더: 최신 적용본(%d) 받음", gen)
	} else {
		fmt.Fprintf(&b, "게임 폴더: 적용본 %d 중 %d 까지만 받음 (동기화 중이거나 연결 프로그램 꺼짐)", gen, info.Gen)
	}
	if info.Synced > 0 {
		fmt.Fprintf(&b, ", 마지막으로 바뀐 때 %s", time.Unix(info.Synced, 0).Format("01-02 15:04:05"))
	}
	b.WriteString("\n")
	if g := info.Game; g != nil {
		if g["running"] == true {
			b.WriteString("게임: 켜져 있음")
			if why, _ := g["needRestart"].(string); why != "" {
				fmt.Fprintf(&b, " — 재시작 필요: %s", why)
			}
		} else {
			b.WriteString("게임: 꺼져 있음")
		}
		if v, _ := g["plugin"].(string); v != "" {
			fmt.Fprintf(&b, "\n게임 플러그인 LetheHotEnums %s", v)
			if !versionGE(v, "0.5.0") {
				b.WriteString(" (자동 테스트는 0.5.0 이상 — 연결 프로그램을 새로 받으면 깔아 줌)")
			}
		}
		if t, ok := g["test"].(map[string]any); ok && t["status"] == "" {
			fmt.Fprintf(&b, "\n지금 도는 테스트: %v (%v)", t["id"], t["step"])
		}
		b.WriteString("\n")
	} else if snap["connected"].(bool) {
		b.WriteString("게임 상태: 이 연결 프로그램은 게임 상태를 안 알려 줘요 (0.3 이상 필요)\n")
	}
	if list := ws.listTests(); len(list) > 0 {
		t := list[0]
		fmt.Fprintf(&b, "마지막 테스트: %s %s %s\n", t.ID, t.Status, t.Reason)
	}
	return b.String()
}

func versionGE(v, want string) bool {
	var a, b [3]int
	fmt.Sscanf(v, "%d.%d.%d", &a[0], &a[1], &a[2])
	fmt.Sscanf(want, "%d.%d.%d", &b[0], &b[1], &b[2])
	for i := range a {
		if a[i] != b[i] {
			return a[i] > b[i]
		}
	}
	return true
}

// mcpWait 는 MCP 도구 하나가 응답을 붙잡고 있는 최대 시간. Cloudflare 프록시는 100초에 끊는다
const mcpWait = 80 * time.Second

// runSync 는 짧은 연결 프로그램 작업(로그·켜기/끄기)을 보내고 결과를 기다린다
func runSync(ws *Workspace, kind string, spec any, limit time.Duration) (string, error) {
	s, err := needSite(ws)
	if err != nil {
		return "", err
	}
	j, err := s.queueJob(ws.User, kind, "", spec)
	if err != nil {
		return "", err
	}
	done, ok := s.waitJob(ws.User, j.ID, limit)
	if !ok {
		if done.Status == "running" {
			return "", fmt.Errorf("아직 진행 중이에요 (작업 %s, %s 지남) — 조금 뒤 link_status 로 확인하세요\n%s", j.ID, limit, tail(done.Log, 1000))
		}
		return "", fmt.Errorf("연결 프로그램이 %s 안에 답하지 않았어요 (작업 %s)", limit, j.ID)
	}
	if done.Status == "failed" {
		return "", errors.New(done.Result)
	}
	return done.Result, nil
}

func testBlocks(ws *Workspace, id string, shots []string, n int) ([]any, error) {
	r, err := ws.testResult(id)
	if err != nil {
		return nil, err
	}
	out := []any{textBlock(r.summary())}
	if len(shots) == 0 {
		shots = r.pickShots(n)
	}
	for _, name := range shots {
		img, err := ws.imageBlock(id, name)
		if err != nil {
			out = append(out, textBlock(err.Error()))
			continue
		}
		out = append(out, textBlock("화면 "+name), img)
	}
	return out, nil
}

func gameTools() []mcpTool {
	return []mcpTool{
		{
			name:   "link_status",
			desc:   "연결 프로그램(사용자 PC)이 켜져 있는지, 게임 폴더가 최신 적용본을 받았는지, 게임이 켜져 있는지·재시작이 필요한지, 마지막 테스트 결과. '왜 게임에 안 바뀌지?' 일 때 먼저 보세요.",
			schema: obj(map[string]any{}),
			run: func(ws *Workspace, a args) (string, error) {
				if _, err := needSite(ws); err != nil {
					return "", err
				}
				return linkStatusText(ws), nil
			},
		},
		{
			name:   "apply",
			desc:   "모드의 지금 상태를 게임에 적용 (사이트의 [게임에 적용] 버튼과 같음). 연결 프로그램이 몇 초 안에 게임 폴더로 받는다. 게임 안에서는 8 키 새로고침이 필요 — run_test 는 적용·새로고침까지 알아서 한다.",
			schema: obj(map[string]any{"mod": prop("string", "모드 이름")}, "mod"),
			run: func(ws *Workspace, a args) (string, error) {
				if _, err := needSite(ws); err != nil {
					return "", err
				}
				gen, err := ws.applyMod(a.str("mod"))
				if err != nil {
					return "", err
				}
				msg := fmt.Sprintf("적용했어요 (적용 번호 %d).", gen)
				if !ws.site.link(ws.User).connected() {
					msg += " 단, 연결 프로그램이 꺼져 있어서 켜질 때 게임 폴더로 들어가요."
				}
				return msg, nil
			},
		},
		{
			name: "game_log",
			desc: "사용자 PC 의 게임 로그(BepInEx/LogOutput.log). 기본은 오류만(뒤따르는 스택 몇 줄 포함, 같은 오류는 한 번 + 횟수). grep 으로 특정 문자열 줄만, all=true 면 전체의 마지막 lines 줄.",
			schema: obj(map[string]any{
				"grep":  prop("string", "이 문자열이 든 줄만"),
				"all":   prop("boolean", "오류만이 아니라 전체"),
				"lines": prop("number", "최대 줄 수 (기본 200)"),
			}),
			run: func(ws *Workspace, a args) (string, error) {
				spec := map[string]any{"grep": a.str("grep"), "all": a["all"] == true, "lines": float64(a.intOr("lines", 200))}
				return runSync(ws, "log", spec, 30*time.Second)
			},
		},
		{
			name:   "game_control",
			desc:   "사용자 PC 의 게임 켜기·끄기·재시작. 보통은 필요 없음 — run_test 가 필요할 때만(플러그인 DLL 이 바뀌었거나 게임이 꺼졌을 때) 알아서 재시작한다.",
			schema: obj(map[string]any{"action": map[string]any{"type": "string", "enum": []string{"start", "stop", "restart"}}}, "action"),
			run: func(ws *Workspace, a args) (string, error) {
				return runSync(ws, "game", map[string]any{"action": a.str("action")}, mcpWait)
			},
		},
		{
			name: "run_test",
			desc: `사용자 PC 의 게임에서 실제로 전투를 돌려 확인한다 (사람 손 없이: 적용 → 게임 폴더 동기화 → 필요하면 게임 재시작 → 8 키 새로고침 → Playground 시험 전투 → 지정한 스킬 사용 → 오류·멈춤·화면 수집).
결과: 통과/실패/멈춤, 라운드별로 실제 쓴 스킬, 전투 중 오류(Unity·BepInEx), 멈췄으면 그 라운드의 행동 목록, 화면 몇 장.
- party: [{personality: 10150, level: 60, sync: 4}] — 같은 수감자 자리의 인격을 바꿔 넣고 참여시킨다
- actions: 라운드별 목록. [[{unit:10150, skill:"S1"}], [{unit:10150, skill:"S3"},{unit:10150, skill:"defense"}], "auto"] — 슬롯 순서대로. skill = S1·S2·S3(스킬 ID 순)·스킬 ID·"defense"·"ego:<EGO ID>"·"auto". 지정 안 한 슬롯은 게임의 승률 자동
- enemies: [{id, level, count}] + map 을 주면 시험 전투를 새로 만들어 쓰고 끝나면 원래 encounter.json 으로 돌린다 (안 주면 사용자의 지금 Playground 그대로)
- 편성 인격·적의 모습(Appearance) 파일이 게임에 없으면 전투에 들어가지 않고 "게임에 없는 모습 파일" 로 실패한다 (그대로 들어가면 전투가 멈춤). 모드가 만든 모습(!motions_…, custom_appearance)은 검사에서 뺀다
- battle:false + expect:{personality:[…], skill:[…], enemy:[…], passive:[…]} 이면 전투 없이 데이터가 게임에 들어갔는지만 본다
- 몇 분 걸린다. 한 번 부르면 최대 80초만 기다리고(앞단 프록시가 100초에 끊음), 그 안에 안 끝나면 ID 를 돌려준다 → test_result(id) 를 부르면 다시 80초까지 기다려 결과를 준다. wait=false 면 바로 ID 만.`,
			schema: obj(map[string]any{
				"mod":       prop("string", "먼저 적용할 모드 (비우면 지금 적용본 그대로)"),
				"party":     map[string]any{"type": "array", "items": map[string]any{"type": "object"}},
				"actions":   map[string]any{"description": "라운드별 스킬 지정 (위 설명)"},
				"rounds":    prop("number", "몇 라운드까지 (기본 3)"),
				"enemies":   map[string]any{"type": "array", "items": map[string]any{"type": "object"}},
				"map":       prop("string", "enemies 와 함께 쓸 맵 이름 (예: !custom_tsukiyume)"),
				"encounter": map[string]any{"type": "object", "description": "encounter.json 통째로 (enemies 대신)"},
				"stage":     prop("number", "Playground 말고 다른 스테이지 ID"),
				"expect":    map[string]any{"type": "object"},
				"battle":    prop("boolean", "false 면 전투 없이 데이터 확인만"),
				"reload":    prop("boolean", "시작 전 8 키 새로고침 (기본 true)"),
				"restart":   map[string]any{"type": "string", "enum": []string{"auto", "always", "never"}},
				"stallSec":  prop("number", "전투 단계가 이만큼(초) 안 끝나면 멈춤으로 판정 (기본 75 — 라운드 연출은 보통 20~45초)"),
				"shots":     map[string]any{"type": "string", "enum": []string{"skill", "round", "none"}},
				"maxShots":  prop("number", "화면 최대 몇 장 (기본 40)"),
				"apply":     prop("boolean", "mod 를 먼저 적용할지 (기본 true)"),
				"ignore":    map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "무시할 오류 문자열"},
				"dante":     map[string]any{"type": "array", "items": map[string]any{"type": "object"}, "description": "빛의 묘목 쓰기 [{round, id, target(고르는 능력이면 인격 ID), ui(true 면 쓰지 않고 창만 열어 찍기)}]"},
				"shotEvery": prop("number", "초 — 전투 내내 이 간격으로 화면 찍기 (모션 중간 확인, maxShots 까지)"),
				"wait":      prop("boolean", "끝날 때까지 기다림 (기본 true, 한 번에 최대 80초)"),
			}),
			rich: func(ws *Workspace, a args) ([]any, error) {
				s, err := needSite(ws)
				if err != nil {
					return nil, err
				}
				raw, _ := json.Marshal(a)
				var req TestRequest
				if err := json.Unmarshal(raw, &req); err != nil {
					return nil, fmt.Errorf("인자를 못 읽었어요: %v", err)
				}
				j, err := s.startTest(ws.User, ws, req)
				if err != nil {
					return nil, err
				}
				if a["wait"] == false {
					return []any{textBlock(fmt.Sprintf("테스트 %s 를 시작했어요. test_result 로 결과를 보세요.", j.ID))}, nil
				}
				done, ok := s.waitJob(ws.User, j.ID, mcpWait)
				if !ok {
					return []any{textBlock(fmt.Sprintf("테스트 %s 가 아직 도는 중이에요 (지금: %s). test_result 에 id=%[1]s 로 부르면 이어서 기다려요.\n%[3]s", j.ID, done.Status, tail(done.Log, 2000)))}, nil
				}
				if done.Status == "failed" {
					return nil, fmt.Errorf("테스트 %s 를 못 돌렸어요: %s\n%s", j.ID, done.Result, tail(done.Log, 2000))
				}
				return testBlocks(ws, j.ID, nil, 3)
			},
		},
		{
			name: "test_result",
			desc: "자동 테스트 결과. id 를 비우면 최근 테스트 목록. shots 로 특정 화면 이름들을 받아 볼 수 있다 (결과 요약의 '화면 …' 목록).",
			schema: obj(map[string]any{
				"id":    prop("string", "테스트 ID"),
				"shots": map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
			}),
			rich: func(ws *Workspace, a args) ([]any, error) {
				if _, err := needSite(ws); err != nil {
					return nil, err
				}
				id := a.str("id")
				if id == "" {
					var b strings.Builder
					for i, t := range ws.listTests() {
						if i == 20 {
							break
						}
						fmt.Fprintf(&b, "%s  %s  %s  %s\n", t.ID, time.Unix(t.Created, 0).Format("01-02 15:04"), t.Status, t.Reason)
					}
					if b.Len() == 0 {
						return []any{textBlock("아직 테스트가 없어요")}, nil
					}
					return []any{textBlock(b.String())}, nil
				}
				var shots []string
				if v, ok := a["shots"].([]any); ok {
					for _, x := range v {
						if s, ok := x.(string); ok {
							shots = append(shots, s)
						}
					}
				}
				// 아직 도는 중이면 진행 상황
				s := ws.site
				l := s.link(ws.User)
				l.mu.Lock()
				j := l.find(id)
				var st, logTail string
				if j != nil {
					st, logTail = j.Status, tail(j.Log, 2000)
				}
				l.mu.Unlock()
				if st == "queued" || st == "running" {
					// 끝날 때까지 조금 기다려 준다 (한 번에 mcpWait 까지 — 앞단 프록시 시간 제한 안쪽)
					done, ok := s.waitJob(ws.User, id, mcpWait)
					if !ok {
						return []any{textBlock(fmt.Sprintf("테스트 %s 아직 진행 중 (%s) — 다시 부르면 이어서 기다려요\n%s", id, done.Status, tail(done.Log, 2000)))}, nil
					}
					st, logTail = done.Status, tail(done.Log, 2000)
				}
				if st == "failed" {
					return nil, fmt.Errorf("테스트 %s 를 못 돌렸어요\n%s", id, logTail)
				}
				return testBlocks(ws, id, shots, 3)
			},
		},
	}
}
