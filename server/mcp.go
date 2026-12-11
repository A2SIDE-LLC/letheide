package main

// 사용자별 MCP 서버 (Streamable HTTP, JSON 응답만).
// claude.ai 커넥터·Claude Code·Cursor 가 https://<주소>/mcp/<토큰> 으로 붙는다.

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"unicode/utf8"
)

type rpcReq struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcErr struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type rpcResp struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcErr         `json:"error,omitempty"`
}

var mcpVersions = []string{"2025-06-18", "2025-03-26", "2024-11-05"}

const mcpInstructions = `Lethe(림버스 컴퍼니 모드 프레임워크) 모드를 만드는 작업공간입니다.
처음이면 guide 도구로 규칙을 읽으세요. 원작 항목을 고칠 땐 search_data → import_vanilla 로 모드에 복제한 뒤 write_file 로 고치고, 끝나면 validate 로 확인하세요.
경로는 모두 모드 폴더 기준 상대경로(예: MyMod/custom_limbus_data/skill/MyMod.json)입니다.
고친 뒤 게임에서 실제로 되는지는 run_test 로 확인하세요 (사용자 PC 의 게임에서 적용·재시작·전투·스킬 사용·오류와 화면 수집까지 자동). 게임에 안 바뀌면 link_status, 게임 오류는 game_log.`

func serveMCP(w http.ResponseWriter, r *http.Request, ws *Workspace) {
	switch r.Method {
	case http.MethodPost:
	case http.MethodDelete:
		w.WriteHeader(http.StatusNoContent)
		return
	default:
		w.Header().Set("Allow", "POST")
		http.Error(w, "이 MCP 서버는 POST(JSON 응답)만 받아요", http.StatusMethodNotAllowed)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 32<<20))
	if err != nil {
		http.Error(w, err.Error(), 400)
		return
	}
	trim := strings.TrimSpace(string(body))
	if strings.HasPrefix(trim, "[") {
		var reqs []rpcReq
		if json.Unmarshal(body, &reqs) != nil {
			writeRPC(w, rpcResp{JSONRPC: "2.0", ID: json.RawMessage("null"), Error: &rpcErr{-32700, "JSON 을 읽을 수 없어요"}})
			return
		}
		var out []rpcResp
		for _, q := range reqs {
			if resp := handleRPC(ws, q); resp != nil {
				out = append(out, *resp)
			}
		}
		if len(out) == 0 {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		writeRPC(w, out)
		return
	}
	var q rpcReq
	if json.Unmarshal(body, &q) != nil {
		writeRPC(w, rpcResp{JSONRPC: "2.0", ID: json.RawMessage("null"), Error: &rpcErr{-32700, "JSON 을 읽을 수 없어요"}})
		return
	}
	resp := handleRPC(ws, q)
	if resp == nil {
		w.WriteHeader(http.StatusAccepted)
		return
	}
	writeRPC(w, resp)
}

func writeRPC(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

func handleRPC(ws *Workspace, q rpcReq) *rpcResp {
	if len(q.ID) == 0 || string(q.ID) == "null" {
		return nil // 알림
	}
	resp := &rpcResp{JSONRPC: "2.0", ID: q.ID}
	switch q.Method {
	case "initialize":
		var p struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		json.Unmarshal(q.Params, &p)
		ver := mcpVersions[0]
		for _, v := range mcpVersions {
			if v == p.ProtocolVersion {
				ver = v
			}
		}
		resp.Result = map[string]any{
			"protocolVersion": ver,
			"capabilities":    map[string]any{"tools": map[string]any{}},
			"serverInfo":      map[string]any{"name": "letheide", "version": "0.2"},
			"instructions":    mcpInstructions,
		}
	case "ping":
		resp.Result = map[string]any{}
	case "tools/list":
		list := make([]map[string]any, 0, len(mcpTools))
		for _, t := range mcpTools {
			list = append(list, map[string]any{"name": t.name, "description": t.desc, "inputSchema": t.schema})
		}
		resp.Result = map[string]any{"tools": list}
	case "tools/call":
		var p struct {
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		}
		if json.Unmarshal(q.Params, &p) != nil {
			resp.Error = &rpcErr{-32602, "params 가 이상해요"}
			break
		}
		var tool *mcpTool
		for i := range mcpTools {
			if mcpTools[i].name == p.Name {
				tool = &mcpTools[i]
			}
		}
		if tool == nil {
			resp.Error = &rpcErr{-32602, "없는 도구: " + p.Name}
			break
		}
		if p.Arguments == nil {
			p.Arguments = map[string]any{}
		}
		// 인자 이름을 틀리면 조용히 빈 값으로 돌지 말고 바로 알린다
		if bad := unknownArgs(tool, p.Arguments); bad != "" {
			resp.Result = map[string]any{"content": []any{map[string]any{"type": "text", "text": bad}}, "isError": true}
			break
		}
		var content []any
		var err error
		if tool.rich != nil {
			content, err = tool.rich(ws, args(p.Arguments))
		} else {
			var text string
			text, err = tool.run(ws, args(p.Arguments))
			content = []any{map[string]any{"type": "text", "text": text}}
		}
		ev := Event{Kind: "tool", Tool: p.Name, Text: toolSummary(args(p.Arguments)), OK: err == nil}
		if err != nil {
			ev.Text += " — " + strings.SplitN(err.Error(), "\n", 2)[0]
		}
		ws.events.publish(ev)
		if err != nil {
			resp.Result = map[string]any{"content": []any{map[string]any{"type": "text", "text": err.Error()}}, "isError": true}
		} else {
			resp.Result = map[string]any{"content": content}
		}
	default:
		resp.Error = &rpcErr{-32601, "모르는 메서드: " + q.Method}
	}
	return resp
}

type args map[string]any

func (a args) str(k string) string {
	switch v := a[k].(type) {
	case string:
		return v
	case float64:
		return idString(v)
	}
	return ""
}

func (a args) need(k string) (string, error) {
	if s := a.str(k); s != "" {
		return s, nil
	}
	return "", fmt.Errorf("%s 가 필요해요", k)
}

func (a args) boolOr(k string, def bool) bool {
	if v, ok := a[k].(bool); ok {
		return v
	}
	return def
}

func (a args) intOr(k string, def int) int {
	if v, ok := a[k].(float64); ok {
		return int(v)
	}
	return def
}

type mcpTool struct {
	name, desc string
	schema     map[string]any
	run        func(ws *Workspace, a args) (string, error)
	rich       func(ws *Workspace, a args) ([]any, error) // 글 말고 그림도 돌려줄 때 (run 대신)
}

// 예전부터 받아 주던 다른 이름 (write_file_base64 의 data 대신 base64 등)
var argAliases = map[string]bool{"base64": true, "b64": true, "content_base64": true}

func unknownArgs(t *mcpTool, a map[string]any) string {
	props, _ := t.schema["properties"].(map[string]any)
	var bad, ok []string
	for k := range a {
		if _, has := props[k]; !has && !(t.name == "write_file_base64" && (argAliases[k] || k == "content")) {
			bad = append(bad, k)
		}
	}
	if len(bad) == 0 {
		return ""
	}
	for k := range props {
		ok = append(ok, k)
	}
	sort.Strings(bad)
	sort.Strings(ok)
	return fmt.Sprintf("%s 에 없는 인자: %s — 쓸 수 있는 인자: %s", t.name, strings.Join(bad, ", "), strings.Join(ok, ", "))
}

func obj(props map[string]any, required ...string) map[string]any {
	s := map[string]any{"type": "object", "properties": props}
	if len(required) > 0 {
		s["required"] = required
	}
	return s
}

func prop(typ, desc string) map[string]any { return map[string]any{"type": typ, "description": desc} }

func asJSON(v any) string {
	b, _ := json.MarshalIndent(v, "", "  ")
	return string(b)
}

func needIndex(ws *Workspace) (*Index, error) {
	ix, msg := ws.Index()
	if ix == nil {
		return nil, errors.New("게임 데이터 색인을 만드는 중이에요 — 잠시 뒤 다시 해 주세요")
	}
	if len(ix.Kinds["skill"]) == 0 {
		if msg != "" {
			return ix, errors.New(msg)
		}
		return ix, errors.New("게임 데이터(dumpedData)가 아직 없어요 — 사이트에서 먼저 올려 주세요")
	}
	return ix, nil
}

var kindEnum = []string{"personality", "skill", "passive", "buff", "ego", "enemy", "abnormality", "egogift", "ppassive"}

var mcpTools []mcpTool

func init() {
	mcpTools = []mcpTool{
		{
			name:   "guide",
			desc:   "Lethe 모드 규칙 요약. topic: overview(폴더 구조·덮어쓰기), data(데이터 JSON), locale(텍스트), motion(유니티 없는 PNG 모션), vfx(이펙트: PNG 프레임 props·유니티 파티클), sprites(카드·스킬 아이콘·버프 아이콘 그림 이름), reload(8 키로 되는 것·재시작이 필요한 것), maps(커스텀 맵·시험 전투 encounter.json), test(게임에서 자동 확인), story(커스텀 스토리·목소리), voice(소리·스킬 보이스), direction(림버스식 인격 연출 만드는 순서 — 그림 적게·이펙트·소리·카메라·히트스톱), sprite-art(이미지 생성으로 SD 핵심 자세·기본 동작·카드 그리기, 예시 그림·스크립트 링크)",
			schema: obj(map[string]any{"topic": map[string]any{"type": "string", "enum": []string{"overview", "data", "locale", "motion", "vfx", "sprites", "reload", "maps", "test", "story", "voice", "direction", "sprite-art"}}}),
			run: func(ws *Workspace, a args) (string, error) {
				t := a.str("topic")
				if t == "" {
					t = "overview"
				}
				if f, ok := guideFiles[t]; ok {
					// 사이트 공개 가이드 (web/public/guides/limbus) — 예시 그림·스크립트 링크는 이 사이트 주소로
					b, err := webFS.ReadFile("webdist/guides/limbus/" + f)
					if err != nil {
						return "", fmt.Errorf("가이드 %s 를 못 읽었어요: %v", f, err)
					}
					base := ""
					if ws.site != nil {
						base = ws.site.publicURL
					}
					return strings.ReplaceAll(string(b), "{SITE}", base), nil
				}
				g, ok := guideText[t]
				if !ok {
					return "", errors.New("topic 은 overview·data·locale·motion·vfx·sprites·reload·maps·test·story·voice·direction·sprite-art 중 하나")
				}
				return g, nil
			},
		},
		{
			name:   "list_mods",
			desc:   "내 모드 목록 (꺼진 모드는 DISABLED_ 로 시작)",
			schema: obj(map[string]any{}),
			run: func(ws *Workspace, a args) (string, error) {
				ents, _ := os.ReadDir(ws.ModsDir())
				var out []string
				for _, e := range ents {
					if e.IsDir() {
						out = append(out, e.Name())
					}
				}
				if len(out) == 0 {
					return "모드가 아직 없어요. create_mod 로 만드세요.", nil
				}
				return strings.Join(out, "\n"), nil
			},
		},
		{
			name:   "create_mod",
			desc:   "빈 모드 폴더를 만든다",
			schema: obj(map[string]any{"name": prop("string", "모드 이름 (폴더명)")}, "name"),
			run: func(ws *Workspace, a args) (string, error) {
				n, err := a.need("name")
				if err != nil {
					return "", err
				}
				if err := validModName(n); err != nil {
					return "", err
				}
				p := filepath.Join(ws.ModsDir(), n)
				if _, err := os.Stat(p); err == nil {
					return "", errors.New("같은 이름의 모드가 이미 있어요")
				}
				defer ws.events.publish(Event{Kind: "mods", OK: true})
				if tpl := ws.Template(); tpl != "" {
					if _, err := os.Stat(tpl); err == nil {
						return "템플릿으로 만들었어요: " + n, copyDir(tpl, p)
					}
				}
				return "만들었어요: " + n, os.MkdirAll(p, 0o755)
			},
		},
		{
			name:   "list_files",
			desc:   "모드 폴더 안 파일 목록 (path 생략 시 전체)",
			schema: obj(map[string]any{"path": prop("string", "모드 폴더 기준 상대경로, 예: MyMod")}),
			run: func(ws *Workspace, a args) (string, error) {
				root, err := ws.resolve(a.str("path"))
				if err != nil {
					return "", err
				}
				var out []string
				filepath.Walk(root, func(p string, info os.FileInfo, err error) error {
					if err != nil || len(out) >= 2000 {
						return nil
					}
					rel, _ := filepath.Rel(ws.ModsDir(), p)
					if rel == "." {
						return nil
					}
					rel = filepath.ToSlash(rel)
					if info.IsDir() {
						out = append(out, rel+"/")
					} else {
						out = append(out, fmt.Sprintf("%s  (%d B)", rel, info.Size()))
					}
					return nil
				})
				if len(out) == 0 {
					return "(비어 있음)", nil
				}
				return strings.Join(out, "\n"), nil
			},
		},
		{
			name:   "read_file",
			desc:   "모드 파일 읽기. 텍스트는 그대로, PNG 는 크기·문제만 알려 준다. 큰 파일은 offset 으로 이어 읽기",
			schema: obj(map[string]any{"path": prop("string", "모드 폴더 기준 상대경로"), "offset": prop("integer", "바이트 위치 (기본 0)")}, "path"),
			run: func(ws *Workspace, a args) (string, error) {
				rel, err := a.need("path")
				if err != nil {
					return "", err
				}
				p, err := ws.resolve(rel)
				if err != nil {
					return "", err
				}
				b, err := os.ReadFile(p)
				if err != nil {
					return "", errors.New("그런 파일이 없어요")
				}
				if strings.EqualFold(filepath.Ext(p), ".png") {
					msg := fmt.Sprintf("PNG %d B", len(b))
					if t := pngTrouble(b); t != "" {
						msg += " — 문제: " + t
					} else {
						msg += " — Lethe 에서 읽을 수 있는 형식"
					}
					return msg, nil
				}
				if !utf8.Valid(b) {
					return fmt.Sprintf("텍스트가 아닌 파일 (%d B)", len(b)), nil
				}
				off := a.intOr("offset", 0)
				if off < 0 || off > len(b) {
					off = 0
				}
				const chunk = 120 << 10
				end := min(off+chunk, len(b))
				for end < len(b) && !utf8.RuneStart(b[end]) {
					end++
				}
				s := string(b[off:end])
				if end < len(b) {
					s += fmt.Sprintf("\n\n… (전체 %d B 중 %d 까지. offset=%d 로 이어 읽기)", len(b), end, end)
				}
				return s, nil
			},
		},
		{
			name: "write_file",
			desc: "모드 안 텍스트 파일 쓰기(없으면 만들고, 있으면 덮어씀·이전 판은 기록에 남음). JSON 이 깨져 있으면 쓰지 않는다. 쓴 뒤 그 모드 검사 결과를 돌려준다",
			schema: obj(map[string]any{
				"path":    prop("string", "모드 폴더 기준 상대경로, 예: MyMod/custom_limbus_data/skill/MyMod.json"),
				"content": prop("string", "파일 전체 내용"),
			}, "path", "content"),
			run: func(ws *Workspace, a args) (string, error) {
				rel, err := a.need("path")
				if err != nil {
					return "", err
				}
				content, ok := a["content"].(string)
				if !ok {
					return "", errors.New("content 가 필요해요")
				}
				b, err := textFileBytes(rel, content)
				if err != nil {
					return "", err
				}
				return writeModFile(ws, rel, b, "ai")
			},
		},
		{
			name: "write_file_base64",
			desc: "그림(PNG) 같은 바이너리 쓰기. PNG 는 Lethe 가 읽는 8비트 RGBA 로 자동 변환",
			schema: obj(map[string]any{
				"path": prop("string", "모드 폴더 기준 상대경로"),
				"data": prop("string", "base64 내용 (인자 이름은 data)"),
			}, "path", "data"),
			run: func(ws *Workspace, a args) (string, error) {
				rel, err := a.need("path")
				if err != nil {
					return "", err
				}
				// 다른 이름으로 보내는 일이 잦아서 같이 받는다
				d := a.str("data")
				for _, k := range []string{"base64", "b64", "content", "content_base64"} {
					if d == "" {
						d = a.str(k)
					}
				}
				if d == "" {
					return "", errors.New(`data 가 필요해요 — 인자 이름은 "data" (base64 문자열)`)
				}
				b, note, err := binFileBytes(rel, d)
				if err != nil {
					return "", err
				}
				msg, err := writeModFile(ws, rel, b, "ai")
				if note != "" {
					msg = "변환: " + note + "\n" + msg
				}
				return msg, err
			},
		},
		{
			name: "write_files",
			desc: "여러 파일을 한 번에 쓰기 (최대 100개, 그림 여러 장 올릴 때). 각 항목은 {path, content} (텍스트) 또는 {path, data} (base64, PNG 자동 변환). 하나라도 형식이 틀리면 아무것도 안 쓴다. 끝나면 그 파일들 검사 결과",
			schema: obj(map[string]any{
				"files": map[string]any{"type": "array", "items": map[string]any{"type": "object", "properties": map[string]any{
					"path":    prop("string", "모드 폴더 기준 상대경로"),
					"content": prop("string", "텍스트 내용"),
					"data":    prop("string", "base64 내용"),
				}, "required": []string{"path"}}},
			}, "files"),
			run: func(ws *Workspace, a args) (string, error) {
				list, _ := a["files"].([]any)
				if len(list) == 0 {
					return "", errors.New(`files 가 비었어요 — [{"path": "...", "content": "..."} 또는 {"path": "...", "data": "<base64>"}]`)
				}
				if len(list) > 100 {
					return "", fmt.Errorf("한 번에 100개까지예요 (%d개)", len(list))
				}
				type item struct {
					rel  string
					b    []byte
					note string
				}
				var items []item
				for i, x := range list {
					m, _ := x.(map[string]any)
					rel, _ := m["path"].(string)
					if rel == "" {
						return "", fmt.Errorf("%d번째에 path 가 없어요", i+1)
					}
					for k := range m {
						if k != "path" && k != "content" && k != "data" {
							return "", fmt.Errorf("%d번째(%s)에 없는 인자 %q — path, content(텍스트) 또는 data(base64)", i+1, rel, k)
						}
					}
					var it item
					var err error
					if d, ok := m["data"].(string); ok {
						it.b, it.note, err = binFileBytes(rel, d)
					} else if c, ok := m["content"].(string); ok {
						it.b, err = textFileBytes(rel, c)
					} else {
						err = errors.New("content 나 data 가 필요해요")
					}
					if err != nil {
						return "", fmt.Errorf("%d번째(%s): %v — 아무것도 안 썼어요", i+1, rel, err)
					}
					it.rel = rel
					items = append(items, it)
				}
				var out []string
				var rels []string
				for _, it := range items {
					msg, err := writeModFileOnly(ws, it.rel, it.b, "ai")
					if err != nil {
						out = append(out, fmt.Sprintf("실패: %s — %v", it.rel, err))
						continue
					}
					if it.note != "" {
						msg += " · 변환: " + it.note
					}
					out = append(out, msg)
					rels = append(rels, it.rel)
				}
				if len(rels) > 0 {
					out = append(out, problemsFor(ws, rels))
				}
				return strings.Join(out, "\n"), nil
			},
		},
		{
			name:   "delete_file",
			desc:   "파일·폴더 삭제 (휴지통으로 옮김, 사이트에서 되살릴 수 있음)",
			schema: obj(map[string]any{"path": prop("string", "모드 폴더 기준 상대경로")}, "path"),
			run: func(ws *Workspace, a args) (string, error) {
				rel, err := a.need("path")
				if err != nil {
					return "", err
				}
				if _, err := ws.trash(rel); err != nil {
					return "", err
				}
				ws.fileEvent(rel, "delete", "ai")
				return "휴지통으로 옮겼어요: " + rel, nil
			},
		},
		{
			name: "search_data",
			desc: "원작 데이터에서 찾기 (한국어 이름·ID). kind 로 종류 제한. 적·환상체·조력자(assistant)는 서로 같이 찾아 준다. 스크립트는 kind=script — 이름뿐 아니라 그 스크립트를 쓰는 원작 스킬·패시브의 한국어 설명으로도 찾는다(예: \"출혈\", \"위력 증가\")",
			schema: obj(map[string]any{
				"query": prop("string", "이름 일부나 ID, 스크립트면 효과 설명 일부도"),
				"kind":  map[string]any{"type": "string", "enum": append(append([]string{}, kindEnum...), "assistant", "script", "keyword", "appearance", "character")},
				"limit": prop("integer", "최대 개수 (기본 30)"),
			}, "query"),
			run: func(ws *Workspace, a args) (string, error) {
				ix, err := needIndex(ws)
				if err != nil {
					return "", err
				}
				q := strings.ToLower(strings.TrimSpace(a.str("query")))
				limit := a.intOr("limit", 30)
				kinds := []string{a.str("kind")}
				switch kinds[0] {
				case "":
					kinds = append(kindEnum[:len(kindEnum)-1:len(kindEnum)-1], "assistant", "keyword", "script")
				case "enemy", "abnormality", "assistant":
					// 같은 보스가 적·환상체·조력자 어디에 있는지 모르는 일이 많다 (베르길리우스는 조력자에만)
					kinds = []string{kinds[0]}
					for _, k := range []string{"enemy", "abnormality", "assistant"} {
						if k != kinds[0] {
							kinds = append(kinds, k)
						}
					}
				}
				var out []string
				hit := map[string]bool{}
				for _, k := range kinds {
					for _, e := range ix.Kinds[k] {
						if len(out) >= limit {
							break
						}
						if strings.HasPrefix(strings.ToLower(e.ID), q) || (e.Name != "" && strings.Contains(strings.ToLower(e.Name), q)) {
							line := fmt.Sprintf("[%s] %s", kindLabel(k), e.ID)
							if e.Name != "" {
								line += "  " + e.Name
							}
							if e.Extra != "" {
								line += "  · " + e.Extra
							}
							out = append(out, line)
							if k == "script" {
								hit[e.ID] = true
							}
						}
					}
				}
				// 스크립트: 그 스크립트를 쓰는 원작 항목의 설명으로도
				if (kinds[0] == "script" || a.str("kind") == "") && len(out) < limit && len([]rune(q)) >= 2 {
					by := scriptsByDesc(ws.DumpDir(), q)
					names := make([]string, 0, len(by))
					for sn := range by {
						if !hit[sn] {
							names = append(names, sn)
						}
					}
					sort.Slice(names, func(i, j int) bool { return ix.ScriptN[names[i]] > ix.ScriptN[names[j]] })
					text := localeTexts(ws.DumpDir())
					for _, sn := range names {
						if len(out) >= limit {
							break
						}
						u := by[sn]
						out = append(out, fmt.Sprintf("[스크립트] %s  · 원작 %d번 · 예: [%s] %s %s", sn, ix.ScriptN[sn], kindLabel(u.kind), u.id, text[u.kind+":"+u.id]))
					}
				}
				if len(out) == 0 {
					return "못 찾았어요", nil
				}
				return strings.Join(out, "\n"), nil
			},
		},
		{
			name: "get_vanilla",
			desc: "원작 항목 하나의 JSON 원문 + 한국어 텍스트",
			schema: obj(map[string]any{
				"kind": map[string]any{"type": "string", "enum": kindEnum},
				"id":   prop("string", "ID"),
			}, "kind", "id"),
			run: func(ws *Workspace, a args) (string, error) {
				ix, err := needIndex(ws)
				if err != nil {
					return "", err
				}
				kind, id := a.str("kind"), a.str("id")
				e := ix.find(kind, id)
				if e == nil || e.File == "" {
					return "", fmt.Errorf("원작에 %s %s 가 없어요", kindLabel(kind), id)
				}
				raw, err := ws.VanillaEntry(e.File, e.Pos)
				if err != nil {
					return "", err
				}
				s := fmt.Sprintf("// limbus_data/%s\n%s", e.File, indentRaw(raw))
				if lf := localeFileOf[kind]; lf != "" {
					if loc := ws.localeEntry(lf, id); loc != nil {
						s += fmt.Sprintf("\n\n// limbus_locale/KR/%s.json\n%s", lf, indentRaw(loc))
					}
				}
				return s, nil
			},
		},
		{
			name: "import_vanilla",
			desc: "원작 항목을 내 모드로 복제 (custom_limbus_data/<폴더>/<모드>.json 에 덧붙임). 인격이면 딸린 스킬·패시브·패시브 배치와 한국어 텍스트까지 같이",
			schema: obj(map[string]any{
				"mod":         prop("string", "모드 이름"),
				"kind":        map[string]any{"type": "string", "enum": kindEnum},
				"id":          prop("string", "ID"),
				"with_refs":   prop("boolean", "딸린 스킬·패시브도 (기본 true)"),
				"with_locale": prop("boolean", "한국어 텍스트도 (기본 true)"),
			}, "mod", "kind", "id"),
			run: func(ws *Workspace, a args) (string, error) {
				if _, err := needIndex(ws); err != nil {
					return "", err
				}
				if err := ws.checkQuota(0); err != nil {
					return "", err
				}
				res, err := ws.ImportEntry(a.str("mod"), a.str("kind"), a.str("id"), a.boolOr("with_refs", true), a.boolOr("with_locale", true), "KR")
				var lines []string
				if res != nil {
					for _, f := range res.Written {
						if len(f.Added) > 0 {
							ws.fileEvent(f.Path, "write", "ai")
						}
						if len(f.Added) == 0 {
							lines = append(lines, f.Path+": 이미 있음")
						} else {
							lines = append(lines, fmt.Sprintf("%s: %s 추가", f.Path, strings.Join(f.Added, ", ")))
						}
					}
				}
				if err != nil {
					return "", fmt.Errorf("%v\n%s", err, strings.Join(lines, "\n"))
				}
				return strings.Join(lines, "\n"), nil
			},
		},
		{
			name:   "validate",
			desc:   "모드 검사: JSON 문법, 없는 ID 참조, 중복 ID, PNG 형식, 모션 규칙, locale 모양, 적·조력자 필드, 스킬 텍스트·동조 레벨, skillslotreplace. path 를 주면 그 파일(폴더)에서 나온 것만",
			schema: obj(map[string]any{"mod": prop("string", "모드 이름 (생략 시 전체)"), "path": prop("string", "이 파일·폴더에서 나온 문제만, 예: MyMod/custom_limbus_data/enemy")}),
			run: func(ws *Workspace, a args) (string, error) {
				mod, path := a.str("mod"), strings.Trim(filepath.ToSlash(a.str("path")), "/")
				if mod == "" && path != "" {
					mod = strings.SplitN(path, "/", 2)[0]
				}
				ps := ws.Validate(mod)
				if path != "" {
					var mine []Problem
					for _, p := range ps {
						if p.Path == path || strings.HasPrefix(p.Path, path+"/") {
							mine = append(mine, p)
						}
					}
					return fmt.Sprintf("%s 만: ", path) + problemsText(mine) + fmt.Sprintf("\n(모드 전체: %d건)", len(ps)), nil
				}
				return problemsText(ps), nil
			},
		},
		{
			name:   "data_shape",
			desc:   "limbus_data 폴더(예: skill, passive, personality, buff) 항목에 쓰이는 키와 값 종류. 새 항목을 처음부터 쓸 때 참고",
			schema: obj(map[string]any{"folder": prop("string", "limbus_data 아래 폴더 이름")}, "folder"),
			run: func(ws *Workspace, a args) (string, error) {
				if _, err := needIndex(ws); err != nil {
					return "", err
				}
				f, err := a.need("folder")
				if err != nil {
					return "", err
				}
				sch, err := ws.Shape(f)
				if err != nil {
					return "", err
				}
				var b strings.Builder
				items := sch["properties"].(map[string]any)["list"].(map[string]any)["items"]
				shapeLines(&b, items, "", 0)
				if b.Len() == 0 {
					return "", fmt.Errorf("limbus_data/%s 에 항목이 없어요", f)
				}
				return fmt.Sprintf("limbus_data/%s 의 list 항목 (원작에서 추론):\n%s", f, b.String()), nil
			},
		},
		{
			name:   "build_particles",
			desc:   "캐릭터 폴더의 vfx/*.particle.json 을 사용자 PC 의 연결 프로그램(유니티)으로 번들 빌드. 결과 번들은 그 폴더에 저장되고 CharacterVFX.json 의 props 에서 prefab 이름으로 쓴다. guide topic=vfx 참고",
			schema: obj(map[string]any{"dir": prop("string", "캐릭터 폴더, 예: MyMod/motion_appearances/Guy")}, "dir"),
			run: func(ws *Workspace, a args) (string, error) {
				if theSite == nil || ws.User == nil {
					return "", errors.New("사이트 모드에서만 돼요")
				}
				d, err := a.need("dir")
				if err != nil {
					return "", err
				}
				j, err := theSite.queueVFX(ws.User, ws, d)
				if err != nil {
					return "", err
				}
				msg := fmt.Sprintf("빌드 작업 %s 를 넣었어요 → %s\njob_status 로 결과를 확인하세요.", j.ID, j.Out)
				if !theSite.link(ws.User).connected() {
					msg += "\n⚠ 연결 프로그램이 꺼져 있어요. 사용자가 PC 에서 letheide-link 를 켜야 빌드돼요."
				}
				return msg, nil
			},
		},
		{
			name:   "job_status",
			desc:   "연결 프로그램 상태와 최근 빌드 작업(대기·진행·완료·실패, 로그)",
			schema: obj(map[string]any{}),
			run: func(ws *Workspace, a args) (string, error) {
				if theSite == nil || ws.User == nil {
					return "", errors.New("사이트 모드에서만 돼요")
				}
				return asJSON(theSite.link(ws.User).snapshot()), nil
			},
		},
		{
			name:   "script_info",
			desc:   "스크립트(버프·패시브·코인 효과 이름)가 원작에서 몇 번, 어떻게 쓰였는지 + 그 스크립트를 쓰는 원작 스킬·패시브·버프의 한국어 설명",
			schema: obj(map[string]any{"name": prop("string", "스크립트 이름")}, "name"),
			run: func(ws *Workspace, a args) (string, error) {
				ix, err := needIndex(ws)
				if err != nil {
					return "", err
				}
				n, _ := a.need("name")
				known := false
				for _, e := range ix.Kinds["script"] {
					if e.ID == n {
						known = true
						break
					}
				}
				if !known {
					return "", fmt.Errorf("모르는 스크립트예요: %s (search_data kind=script 로 찾아 보세요)", n)
				}
				s := fmt.Sprintf("%s — 원작에서 %d번 쓰임", n, ix.ScriptN[n])
				if ex := ix.Samples[n]; ex != "" {
					s += "\n예: " + ex
				}
				// 이 스크립트를 쓰는 원작 항목의 한국어 설명: 실제로 무슨 효과인지 여기서 짐작한다
				us := scriptUsers(ws.DumpDir())[n]
				shown := 0
				for _, u := range us {
					if shown >= 8 {
						break
					}
					if t := localeTexts(ws.DumpDir())[u.kind+":"+u.id]; t != "" {
						if shown == 0 {
							s += fmt.Sprintf("\n\n쓰는 원작 항목 %d개 중 설명이 있는 것:", len(us))
						}
						s += fmt.Sprintf("\n[%s] %s  %s", kindLabel(u.kind), u.id, t)
						shown++
					}
				}
				return s, nil
			},
		},
	}
	mcpTools = append(mcpTools, gameTools()...)
}

func textFileBytes(rel, content string) ([]byte, error) {
	if strings.EqualFold(filepath.Ext(rel), ".png") {
		return nil, errors.New("PNG 는 data(base64) 로 올리세요")
	}
	b := []byte(content)
	if strings.EqualFold(filepath.Ext(rel), ".json") {
		var v any
		if err := json.Unmarshal(stripJSONC(b), &v); err != nil {
			line, col, msg := jsonError(b, err)
			return nil, fmt.Errorf("JSON 이 깨져서 쓰지 않았어요: %d줄 %d칸 — %s", line, col, msg)
		}
	}
	return b, nil
}

// binFileBytes: base64(data: URL 도 됨) → 바이트. PNG 는 Lethe 가 읽는 8비트로 바꾼다
func binFileBytes(rel, d string) ([]byte, string, error) {
	if i := strings.Index(d, ","); strings.HasPrefix(d, "data:") && i > 0 {
		d = d[i+1:]
	}
	b, err := base64.StdEncoding.DecodeString(d)
	if err != nil {
		return nil, "", errors.New("base64 를 풀 수 없어요")
	}
	if strings.EqualFold(filepath.Ext(rel), ".png") {
		nb, n, err := normalizePNG(b)
		if err != nil {
			return nil, "", fmt.Errorf("그림을 읽을 수 없어요: %v", err)
		}
		return nb, n, nil
	}
	return b, "", nil
}

// writeModFileOnly 는 용량 확인·백업 후 쓴다 (검사는 안 함).
func writeModFileOnly(ws *Workspace, rel string, b []byte, by string) (string, error) {
	p, err := ws.resolve(rel)
	if err != nil {
		return "", err
	}
	if filepath.Clean(p) == filepath.Clean(ws.ModsDir()) || !strings.Contains(strings.Trim(filepath.ToSlash(rel), "/"), "/") {
		return "", errors.New("모드 폴더 안에 써 주세요 (예: MyMod/...)")
	}
	if err := ws.checkQuota(len(b)); err != nil {
		return "", err
	}
	verb := "만들었어요"
	if _, err := os.Stat(p); err == nil {
		ws.backup(p)
		verb = "덮어썼어요"
	}
	if err := writeFileAtomic(p, b); err != nil {
		return "", err
	}
	ws.fileEvent(filepath.ToSlash(rel), "write", by)
	return fmt.Sprintf("%s: %s (%d B)", verb, rel, len(b)), nil
}

// writeModFile 은 쓰고 나서 그 파일에서 나온 문제와 모드 전체 오류를 붙인다.
func writeModFile(ws *Workspace, rel string, b []byte, by string) (string, error) {
	msg, err := writeModFileOnly(ws, rel, b, by)
	if err != nil {
		return "", err
	}
	return msg + "\n" + problemsFor(ws, []string{rel}), nil
}

func problemsFor(ws *Workspace, rels []string) string {
	want := map[string]bool{}
	mod := ""
	for _, r := range rels {
		r = filepath.ToSlash(strings.Trim(r, "/"))
		want[r] = true
		mod = strings.SplitN(r, "/", 2)[0]
	}
	var mine []Problem
	for _, pr := range ws.Validate(mod) {
		if want[pr.Path] || pr.Severity == "error" {
			mine = append(mine, pr)
		}
	}
	return problemsText(mine)
}

func problemsText(ps []Problem) string {
	if len(ps) == 0 {
		return "검사: 문제 없음"
	}
	sort.SliceStable(ps, func(i, j int) bool { return sevRank(ps[i].Severity) < sevRank(ps[j].Severity) })
	var b strings.Builder
	fmt.Fprintf(&b, "검사: %d건\n", len(ps))
	for i, p := range ps {
		if i >= 80 {
			fmt.Fprintf(&b, "… %d건 더\n", len(ps)-i)
			break
		}
		loc := p.Path
		if p.Line > 0 {
			loc += fmt.Sprintf(":%d:%d", p.Line, p.Col)
		}
		fmt.Fprintf(&b, "[%s] %s — %s\n", p.Severity, loc, p.Message)
	}
	return b.String()
}

func sevRank(s string) int {
	switch s {
	case "error":
		return 0
	case "warning":
		return 1
	}
	return 2
}

func indentRaw(raw json.RawMessage) string {
	var v any
	if json.Unmarshal(raw, &v) != nil {
		return string(raw)
	}
	b, _ := json.MarshalIndent(v, "", "  ")
	return string(b)
}

// shapeLines 는 추론 스키마를 "키: 종류" 줄로 줄인다.
func shapeLines(b *strings.Builder, node any, indent string, depth int) {
	m, ok := node.(map[string]any)
	if !ok || depth > 5 {
		return
	}
	props, _ := m["properties"].(map[string]any)
	keys := make([]string, 0, len(props))
	for k := range props {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		c, _ := props[k].(map[string]any)
		desc := typeOf(c)
		if d, _ := c["description"].(string); d != "" {
			desc += " — " + strings.ReplaceAll(strings.SplitN(d, "\n", 2)[0], " — Ctrl+Space 로 고르기", "")
		}
		if en, ok := c["enum"].([]any); ok && len(en) > 0 {
			var vs []string
			for i, e := range en {
				if i >= 12 {
					vs = append(vs, "…")
					break
				}
				vs = append(vs, fmt.Sprint(e))
			}
			desc += " [" + strings.Join(vs, ", ") + "]"
		}
		fmt.Fprintf(b, "%s%s: %s\n", indent, k, desc)
		if _, ok := c["properties"]; ok {
			shapeLines(b, c, indent+"  ", depth+1)
		} else if it, ok := c["items"].(map[string]any); ok {
			if _, ok := it["properties"]; ok {
				shapeLines(b, it, indent+"  ", depth+1)
			}
		}
	}
}

func typeOf(c map[string]any) string {
	switch t := c["type"].(type) {
	case string:
		if t == "array" {
			if it, ok := c["items"].(map[string]any); ok {
				return typeOf(it) + "[]"
			}
		}
		return t
	case []any:
		var s []string
		for _, x := range t {
			s = append(s, fmt.Sprint(x))
		}
		return strings.Join(s, "|")
	}
	return "any"
}

// 사이트에서 그대로 받을 수 있는 가이드 (예시 그림·스크립트와 함께 web/public/guides/limbus 에)
var guideFiles = map[string]string{"direction": "direction.md", "sprite-art": "sprite-art.md"}

var guideText = map[string]string{
	"overview": `# Lethe 모드 개요 (letheide 정리)
- 모드 = mods/<모드이름>/ 폴더 하나. 이름이 DISABLED_ 로 시작하면 꺼짐.
- 모드 안 주요 폴더:
  custom_limbus_data/<폴더>/*.json   게임 데이터 (원작 dumpedData/limbus_data/<폴더> 와 같은 구조)
  custom_limbus_locale/<언어>/<파일종류>/*.json   텍스트 (KR, EN, JP …)
  custom_motions/, motion_appearances/   유니티 없이 PNG 로 만드는 모션 (guide topic=motion)
  custom_sprites/ 등 그림 폴더   PNG 는 8비트 RGB/RGBA 여야 함 (write_file_base64 가 자동 변환)
  custom_sounds/   소리 · 스킬 보이스 (guide topic=voice)
  custom_stories/, custom_chapters/   대사 장면 · 챕터 (guide topic=story)
- 덮어쓰기 규칙: 원작과 같은 id 를 넣으면 원작 항목을 대체, 새 id 면 추가.
- 순서: search_data 로 찾기 → import_vanilla 로 복제 → read_file/write_file 로 수정 → validate.
- 새 ID 는 원작과 겹치지 않게 큰 수(예: 9로 시작하는 7~8자리)를 쓰는 게 안전.`,
	"data": `# 데이터 JSON
- 파일 모양: {"list": [ 항목, 항목 … ]}. 파일 이름은 자유(보통 <모드이름>.json), 폴더 이름이 종류를 정함.
- 자주 쓰는 폴더: personality(인격), skill(스킬), passive(패시브), personality-passive(인격별 패시브 배치, personalityID 로 묶음), buff(버프), ego, enemy, abnormality-unit, ego-gift.
- 인격 하나를 새로 만들면 보통 personality + skill(여러 개) + passive + personality-passive + 텍스트(locale) 가 함께 필요. import_vanilla 로 비슷한 원작 인격을 통째로 복제한 뒤 id 와 수치를 바꾸는 게 가장 빠름.
- 스킬 효과·코인 효과는 abilityScriptList / scriptName 등에 스크립트 이름으로 적음. 이름이 맞는지는 search_data kind=script, 쓰임새는 script_info.
- ★인격 덱은 원작 전부 스킬 1·2·3(attributeList number 3·2·1) + 수비(defenseSkillIDList). 그 밖의 스킬은 attributeList 에 number 0 으로 넣어 두고 스크립트로 꺼내 씀:
  ModularSkillScripts 의 "Modular/TIMING:<때>/…" 문자열 (scriptName 자리). 자주 쓰는 것:
    changeskill(<스킬ID>)                 이번에 쓰는 스킬을 다른 스킬로 바꾸기
    skillsend(Self, Target, <스킬ID>[,atk,first])   추가 공격 한 번 더
    skillslotreplace(대상, 원래ID, 바꿀ID)   슬롯의 스킬을 바꿔 두기 (패시브, 보통 TIMING:AfterSlots)
    insertskill(<스킬ID>, bottom, 0)       이번 라운드 슬롯에 스킬 끼워 넣기
    setdata(Self,<번호>,<값>) / getdata(Self,<번호>)   유닛에 숫자 기억 (이번 전투에 썼는지 등)
    VALUE_0:bufcheck(Self,<버프>,stack) / IF(VALUE_0>0):… / random(1,5) / getresource(AMBER)   조건·계산
    appearance(Self,!custom_<프리팹>)    이 스킬 동안만 외형 바꾸기 (TIMING:OnVisualUse, custom_appearance/ 유니티 번들)
  때(TIMING): EncounterStart(전투 시작 1번), RoundStart, AfterSlots(슬롯 정해진 뒤), WhenUse, BeforeAttack, OSA(적중 시), WinDuel, FakePower(합 위력), EndSkill, EndBattle, OnVisualUse …
  예: 보스식 형태 전환 = 버프 두 개(형태1·2)를 EndBattle 에 번갈아 주고, AfterSlots 에서 그 버프를 보고 skillslotreplace 로 스킬 세트를 바꿈.
  꺼내 쓰는 스킬이 attributeList 에 없으면 validate 가 알려 줌.
- 새 버프 등록: custom_buffs/<버프ID>.txt (빈 파일이어도 됨, 이름이 곧 ID) + custom_limbus_data/buff + 텍스트 bufList·keywordList.
- 빛의 묘목(단테 능력) 새로 만들기 (LetheHotEnums 0.8+): custom_limbus_data/dante-ability/<이름>.json
  {"list":[{"id":99001,"sepira":"GEBURA","name":"IRA","limit":1,"deactivateList":[],"unlockCondition":{"unlockCode":107},
    "abilityList":[{"scriptName":"LetheBuff","buffData":{"buffKeyword":"Protection","target":"select","stack":3,"turn":0,"activeRound":0}},
                   {"scriptName":"LetheHp","value":30,"buffData":{"target":"select"}}]}]}
  효과(scriptName): LetheBuff(buffData 의 버프를 줌 — 내 커스텀 버프도 됨) · LetheHp(value 만큼 체력 회복) · LetheSp(정신력 회복). 원작 효과 5종(ReduceEnemySpeed·CanEquipEgoSkillWithoutResource·SkillLevelFromUnitAverageSetter·ReinforceOnePersonality·ForceCoinResult)도 섞어 쓸 수 있음.
  target: ally(아군 전부, 기본) · enemy · all · select(고른 인격 하나 — 고르기 창은 GEBURA 세피라에서 뜸).
  ★창의 세피라 나무엔 원작 칸(HOKMA·BINAH·CHESED·GEBURA·TIPHERETH)만 있고 칸마다 능력 하나 → 새 능력은 고른 세피라의 원작 능력 자리를 대신함(이름 그림·아이콘도 그 원작 것). NETZACH 처럼 칸이 없는 세피라는 창에 안 보임.
  설명 글: custom_limbus_locale/KR/danteAbilityList/<이름>.json  {"99001":{"id":"99001","rawDesc":"한 줄 설명","desc":"- 자세한 효과"}}
  능력 쓰기는 하루 횟수(limit)가 Lethe 서버에 기록되므로 Lethe 로그인이 되어 있어야 함. run_test 의 dante:[{round, id, target}] 로 시험.
- 키 목록이 궁금하면 data_shape folder=<폴더>.
- 주석(//)과 끝 쉼표는 허용되지만, 다른 문법 오류가 있으면 write_file 이 거절함.`,
	"locale": `# 텍스트 (locale)
- 위치: custom_limbus_locale/<언어>/<파일종류>/<아무이름>.json, 모양: { "<ID>": { …항목… }, "<ID>": { … } } — 맨 위 키가 ID. ★{"dataList": [...]} 모양은 Lethe 가 못 읽어서 이름이 빈칸/Unknown 이 됨 (원작 덤프만 dataList 모양)
- 파일종류는 원작 limbus_locale/KR/ 파일 이름과 같음: personalityList(인격 이름), skillList(스킬 이름·설명·코인 설명), passiveList, bufList, egoList, enemyList …
- 항목 모양은 get_vanilla 로 원작 텍스트를 보면 바로 알 수 있음 (skillList 는 levelList 안에 단계별 name/desc/coinlist).
- 한국어만 넣으면 다른 언어 사용자에게는 원문/빈칸이 보일 수 있음.`,
	"motion": `# 유니티 없는 모션 (Motions 플러그인)
- 그림: custom_motions/<외형ID>/motions/<모션이름>/ 에 PNG 프레임(이름 순 재생) + animation.json
  또는 motion_appearances/<이름>/ 에 새 외형 (외형 ID 는 !motions_<이름>, 이름에 "Appearance" 가 들어가면 안 됨, appearance.json 의 "base" 로 기본 외형 지정)
- 모션 이름: Idle, Move, Damaged, Guard, Evade, Dead, S1~S21(스킬), Parrying 등. S1_1 폴더 = S1 의 2번째 코인, 없으면 S1 을 씀.
- 스킬 연출 JSON: 같은 폴더의 <모션이름>.json, coins[] 마다
  totalDuration(초; 0 이면 애니 길이 사용), phases[](type: Relative/ToTargetWide/ToTarget/MoveEnemy/GiveDamage, start·end 는 0~1 비율, move, easingType, damage 비율 등),
  hitCheckers(없으면 타격 판정이 15% 지점으로 잘림 — 꼭 넣기), zooms/rotates/shakes(start 비율, duration 초), vfx(번호 배열).
- PNG 는 8비트 RGB/RGBA, 팔레트·16비트·인터레이스 금지 (write_file_base64 가 자동 변환).
- 커스텀 파티클 VFX 만 유니티가 필요하고 나머지는 전부 이 방식으로 가능.
- 사이트의 모션 스튜디오에서 미리보기·타임라인 편집도 됨.
- ★길이: animation.json 의 duration(초)이 곧 그 모션 길이. 반복 재생은 Idle 만 — 나머지는 끝나면 첫 프레임으로 돌아감.
  Damaged 처럼 게임이 오래 붙잡는 모션이 짧으면 움찔→처음 자세가 반복처럼 보이니 duration 을 길게(예: 30) 두고 마지막 프레임에서 멈추게.
- 보조 플러그인 (연결 프로그램이 Motions 가 깔린 게임에 자동으로 깔아 줌):
  MotionsFacing  그림 모션이 게임의 좌우 뒤집기를 따라감 (없으면 적이 반대편일 때 앞을 보고 뒤를 때림)
  MotionsFlair   캐릭터 폴더(motion_appearances/<이름>/ 또는 custom_motions/<외형ID>/)의 flair.json 으로 연출:
    { "glow": {"color": "#8c99ff", "alpha": 0.6, "width": 0.035},                       스킬 중 외곽 빛
      "afterimage": {"speed": 7, "color": "#7380ff", "alpha": 0.55, "every": 0.025, "fade": 0.38},   잔상
      "cues": [ {"motion": "S3", "coin": 0, "at": 0.0, "dim": 0.55, "dur": 0.12},          배경 밝기(1=원래), at=코인 길이 비율
                {"motion": "S3", "coin": 0, "at": 0.31, "flash": 0.35, "hitstop": 0.06} ] } 번쩍임·타격 정지(초)
    flair.json 은 게임을 켤 때 읽음 → 바꾸면 게임 재시작.
- 무기를 따라가는 이펙트 (MotionsFlair 1.1+, 원작처럼 칼날 고리·칼끝 섬광·베기 궤적이 무기를 따라감):
  1) 무기 위치: 모션 폴더마다 weapon.json — {"keys": {"<그림 파일>": {"a": [x,y] 손잡이, "b": [x,y] 끝}}, "off": [숨길 그림]}
     그림 픽셀(왼쪽 위 0,0). 핵심 자세마다 찍으면 됨, 사이 프레임은 앞뒤 점 사이(fx.gap 프레임 이하, 기본 3)만 채움. 모션 스튜디오 [무기 감기]에서 찍는 파일과 같음.
  2) flair.json "attach": [ {"folder": "props/ring" | "sprite": "vfx/tex/ring.png" | "prefab": "<번들 프리팹>",
       "motion": "S7"(S7·S7_1·S7_2 모두, "S7_2" 면 그것만), "coin": -1, "at": 0(코인 비율부터), "dur": 0(초, 0=코인 끝까지),
       "along": 0.5(손잡이0→끝1), "align": true(무기 각도로 돌림), "rotate": 0, "offset": [무기 방향, 수직](유닛),
       "scale": 1, "layer"·"order"(안 주면 캐릭터 그림 바로 앞), "ppu"(sprite 한 장일 때, 안 주면 캐릭터 그림과 같은 픽셀 크기)} ]
     좌우 뒤집기도 따라감. CharacterVFX props 에 넣지 말 것 (Motions 가 고정 위치로 또 띄움).
  PNG 에 직접 굽는 [무기 감기]는 플러그인 없이 쓰는 대안.`,
	"sprites": `# 그림 (custom_sprites/) — Lethe.Patches.Texture 기준
- 모드의 custom_sprites/ 아래(하위 폴더 가능) PNG. 이름이 곧 규칙:
  profile_<인격ID>.png   편성 카드 그림
  info_<인격ID>.png      정보 화면 그림 (동기화 4 그림은 info_gacksung_<인격ID>.png, 없으면 info_)
  cg_<인격ID>.png        CG (선택)
  skill_<iconID>.png     스킬 아이콘 — 스킬의 iconID 로 먼저 찾고 없으면 skill_<스킬ID>. 새 스킬 ID 에 그림이 없으면 흰 칸
  skill_awakening_<id>.png / skill_corrosion_<id>.png   E.G.O 각성·침식 아이콘
  buffIcon_<버프 iconID>.png   버프 아이콘 (128x128 로 맞춰짐)
  themePack_<id>.png, egocg_<cgId>.png
- 같은 이름의 .mp4/.webm 을 두면 스킬 아이콘·CG 를 영상으로 바꿈.
- ★함정: 파일 경로에 이름이 "들어 있는" 첫 파일을 씀. profile_1015 를 찾다가 profile_10150.png 가 걸릴 수 있으니 ID 끝이 다른 ID 의 앞부분이 되지 않게.
- ★처음 넣은 그림: Lethe 가 "그림 없음"을 기억해 둬서, LetheHotEnums 0.2 미만이면 게임을 다시 켜야 보임 (0.2 이상은 8 키 새로고침).
- validate 가 새 인격·스킬의 빠진 그림을 알려 줌.
- custom_maps(맵 "!custom_<이름>"): Lethe 는 맵 목록을 로비가 처음 열릴 때만 만듦 → LetheHotEnums 0.4 이상이면 8 키 새로고침으로 다시 읽음, 그 미만은 게임 재시작.`,
	"reload": `# 무엇이 8 키로 되고 무엇이 재시작이 필요한가 (LetheHotEnums 0.5 기준)
- 사이트에서 고친 건 [게임에 적용](MCP apply) → 연결 프로그램이 게임 폴더로 동기화 → 게임에서 8 키. 연결 프로그램이 꺼져 있으면 아무것도 안 들어감 (link_status 로 확인).
- 8 키로 됨: custom_limbus_data(인격·스킬·패시브·버프 수치·적 …), custom_limbus_locale(텍스트), custom_buffs·custom_unit_keywords(새 버프·키워드 등록), custom_sprites(처음 넣는 그림 포함), custom_mang(망 색), custom_maps(맵 목록).
- 모션 PNG·JSON 은 Motions 플러그인이 읽는 때에 달려 있어 확인 안 됨 — 8 키 뒤에도 그대로면 게임 재시작.
  LetheHotEnums 가 없으면: 새 버프·키워드 등록, 처음 넣는 그림(Lethe 가 "그림 없음"을 기억함), 맵 목록(로비가 처음 열릴 때만 만듦)은 재시작이 필요.
- 재시작이 필요: BepInEx/plugins 의 DLL(플러그인)을 넣거나 바꿨을 때, MotionsFlair 의 flair.json, Lethe 설정 자체.
- 전투 중에 8 키를 누르면 전투에서 나간 뒤 로비에서 다시 읽음. 다시 읽은 직후 편성이 잠깐 비어 보일 수 있음(곧 채워짐).
- run_test 의 restart:"auto" 는 위 규칙대로 플러그인이 바뀌었을 때만 게임을 다시 켬.`,
	"maps": `# 커스텀 맵 (custom_maps) 과 시험 전투
- 위치: custom_maps/<폴더>/map.json + 같은 폴더의 PNG. 맵 이름은 "!custom_<이름>" (map.json 의 "Name").
  {
    "Name": "!custom_tsukiyume",
    "Walls":  [ { "Image": "background.png", "Position": [0, 7, 10], "Rotation": [0, 0, 0],  "Scale": [6, 6, 1] } ],
    "Floors": [ { "Image": "floor.png",      "Position": [0, 0, 0],  "Rotation": [90, 0, 0], "Scale": [4, 7, 1] } ]
  }
  Position·Rotation(도)·Scale 은 게임 월드 좌표계 [x, y, z]. 위 값은 실제로 맞춰 본 예 — 캐릭터가 서는 바닥이 y=0, 카메라 쪽이 z 음수, 벽은 z 양수로 뒤에.
  바닥은 Rotation [90,0,0] 으로 눕힘. 그림이 늘어나 보이면 Scale 의 가로세로 비를 PNG 비율에 맞추기. 바닥 반복 무늬는 PNG 를 미리 타일로 이어 붙여 넣기.
- 맵 목록은 로비가 처음 열릴 때 만듦 → LetheHotEnums 0.4 이상이면 8 키, 아니면 재시작.
- 시험 전투: Lethe 폴더(BepInEx/plugins/Lethe)의 encounter.json = Playground 전투. waveList[].battleMapInfo.mapName 에 맵 이름, unitList 에 {unitID, unitLevel, unitCount, unitSyncLevel}.
  run_test 에 enemies·map 을 주면 이 파일을 잠깐 바꿨다가 끝나면 되돌림.`,
	"voice": "# 소리 · 스킬 보이스 (custom_sounds)\n" +
		"- 등록: <모드>/custom_sounds/Audio.json — {\"sounds\": [{\"name\": \"greg_win\", \"file\": \"Sounds/greg_win.wav\", \"stream\": false, \"volume\": 1, \"soundType\": \"Voice\"}]}.\n" +
		"  파일 이름은 정확히 Audio.json. 소리는 wav 만 (write_file_base64 로 올리기). soundType: Voice · Effect · Music · Unknown(주 음량만) — 게임 음량 슬라이더가 이걸 따름.\n" +
		"- 스킬에서 틀기: skillData[0].abilityScriptList 에 {\"scriptName\": \"Modular/TIMING:<때>/playcustomsound(<이름>[,<음량%>])\"} (ModularSkillScripts 필요).\n" +
		"  때: StartVisualSkillUse(스킬 연출 시작 — 대사 넣기 좋음) · WhenUse · StartDuel · WinDuel · DefeatDuel · BeforeAttack · OnSucceedAttack(코인마다 여러 번) · EndSkill.\n" +
		"  뒷 동기화 단계(skillData[1..])가 자기 abilityScriptList 를 가지면 앞 단계 것을 덮어쓰므로 거기에도 같은 줄을 넣어야 함.\n" +
		"- Lethe 는 Audio.json 을 전투에 들어갈 때 읽고 로비에서 내림 → 고치고 다음 전투부터 반영(8 키 불필요).\n" +
		"- 옛 방식(바꿔치기): custom_sounds/<게임 소리 경로>.wav 를 두면 그 게임 소리가 통째로 바뀜. 예) custom_sounds/Voice/6SV-019-003.wav. 게임 전체에 적용되니 주의. 게임 소리 경로는 game_log 에서 'Created event instance for event:/…' 로 찾기. 게임 시작 때 등록(LetheHotEnums 가 있으면 8 키).\n" +
		"- 사이트의 [스킬 보이스] 탭이 위를 대신 써 줌.",
	"story": "# 커스텀 스토리 (custom_stories)\n" +
		"- <모드>/custom_stories/<폴더>/meta.json {\"id\": \"MY_STORY\", \"title\": \"제목\"} (id 는 모든 모드에서 하나뿐이어야 함, meta 없으면 건너뜀) + text.json + effect.json(선택).\n" +
		"- text.json {\"dataList\": [{\"id\": 0, \"model\": \"그레고르\", \"teller\": \"이름표\", \"content\": \"대사\", \"place\": \"장소 자막\"}]} — model 비우면 지문. id 순서로 재생.\n" +
		"- effect.json {\"dataList\": [{\"id\": 0, \"bg\": …, \"bgm\": …, \"characterlist\": \"그레고르:5,이스마엘:9\", \"feeling\": …, \"soundeffect\": …, \"voice\": …, \"cg\": \"black:FadeIn\", \"effect\": \"CustomCamShake:[30][12][0.6]\", \"waittime\": 3, \"isautonextbywaittime\": true}]} — 같은 id 의 줄에 붙음, 바뀌는 줄만 쓰면 됨(배경·음악·무대는 이어짐).\n" +
		"  characterlist: 이름:자리, 자리 -1 = 퇴장, ALL:-1 = 모두 퇴장. 이름은 덤프 limbus_data/scenario-asset/0.json 의 assetData[].name (한국어 모델 이름).\n" +
		"  원작 배경·음악·표정·효과음·CG 이름은 덤프에 없음 — 원작 스토리에서 베끼거나 AssetStudio. 내 그림·영상은 아래.\n" +
		"- 목소리(voice): \"custom:<이름>\" = Audio.json 의 내 음성 (LetheHotEnums 0.7.4+ 필요, topic voice). 그 밖의 값은 원작 음성 코드(event:/Voice/<코드>) — custom_sounds/Voice/<코드>.wav 를 두면 바꿔치기(게임 전체에 적용).\n" +
		"- 내 그림·영상 (LetheHotEnums 0.7.7+): <모드>/custom_story_media/<이름>.png | .mp4 | .webm 을 두고 effect 에 \"bg\": \"!custom_<이름>\" · \"cg\": \"!custom_<이름>:FadeIn\" (끄기 \"ALL:FadeOut\") · \"video\": \"!custom_<이름>\". 그림은 PNG 만(1920x1080 권장), 영상은 끝나거나 클릭·Esc 로 건너뛰면 다음 줄. 원작 CG 예: \"S613:FadeIn\", 원작 배경 예: \"Bus_cloudy_R\".\n" +
		"- 무대 규칙(게임 실측): 안 적은 사람은 남음, 같은 자리에 다른 사람이 서면 원래 사람 퇴장, 무대에 없는 사람이 말하면 이름표만. 자리 x ≈ 24+5.6×자리 % (1≈27%, 5≈50%, 10≈80%, 11+ 화면 밖).\n" +
		"- 재생: 게임 로비 왼쪽 위 LETHE ▸ → STORIES. 고친 뒤 8 키면 바로 반영(재시작 불필요).\n" +
		"- 챕터: custom_chapters/<폴더>/meta.json + chapter.json {\"nodes\": [{\"type\": \"story\"|\"battle\", \"id\": …, \"title\": …}]} — 스토리와 전투를 차례로 묶고 진행도를 저장.\n" +
		"- 전투 중 연출 (LetheHotEnums 0.9+): 체력이 떨어지면 스토리 → 보스 변신(페이즈) → 다음 웨이브·승리. 원작은 스테이지마다 전용 코드라 모드가 못 쓰던 것.\n" +
		"  <모드>/custom_battle_events/<이름>.json {\"stage\": 스테이지 ID(배열 가능, 시험 전투 Playground = 6006583), \"events\": [ … ]}\n" +
		"  이벤트: {\"when\": {…}, \"story\": \"스토리 ID\", \"transform\": 유닛 ID, \"immortal\": true, \"end\": \"win\"|\"nextWave\", \"wave\": N}\n" +
		"  when: {\"hpBelow\": 50, \"unit\": 적 ID}(그 적 체력 50% 이하, unit 없으면 아무 적) · {\"round\": 3} · {\"dead\": 적 ID} · {\"waveEnd\": 1}(1웨이브 적 전멸) · {\"waveStart\": 2}(2웨이브 들어가기 전). 전부 라운드 끝에 보고 한 전투에 한 번씩.\n" +
		"  story = custom_stories 의 id (원작 ID 도 됨) — 라운드 끝에 틀고 끝날 때까지 전투가 기다림. transform = 그 적을 이 유닛으로 바꿈(같은 자리·레벨, 체력은 새로) = 같은 보스의 2페이즈.\n" +
		"  immortal = 그 이벤트가 나기 전엔 그 적이 안 죽음(체력 1에서 버팀 — 한 방에 넘겨도 페이즈 연출이 나옴). end: win = 스토리 뒤 승리, nextWave = 지금 웨이브 적을 다 쓰러뜨려 다음 웨이브로.\n" +
		"  웨이브식 페이즈(1페이즈 보스를 잡으면 다음 웨이브에 2페이즈 보스)는 이벤트 없이 encounter.json waveList 만으로도 됨. 첫 웨이브 앞·전투 뒤 스토리는 원작 데이터 story.enter / story.exit.\n" +
		"  예: {\"stage\": 6006583, \"events\": [{\"when\": {\"hpBelow\": 50, \"unit\": 8001}, \"immortal\": true, \"story\": \"BOSS_P2\", \"transform\": 8002}, {\"when\": {\"hpBelow\": 20, \"unit\": 8002}, \"immortal\": true, \"story\": \"BOSS_END\", \"end\": \"win\"}]}\n" +
		"  run_test 는 전투 중 스토리 대사를 1초마다 자동으로 넘기고 화면(r<라운드>-story)을 찍음.\n" +
		"- 사이트의 [스토리] 탭이 미리보기와 함께 위를 써 줌.",
	"test": `# 게임에서 자동 확인 (run_test)
- 연결 프로그램 0.3 이상 + 게임 플러그인 LetheHotEnums 0.5 이상 필요 (연결 프로그램이 깔아 줌). link_status 로 확인.
- 순서: mod 적용 → 게임 폴더 동기화 → (플러그인이 바뀌었으면) 게임 재시작 → 8 키 → Playground 전투 → 라운드별 지정 스킬 → 결과.
- 결과: 통과/실패/멈춤/시간 초과, 라운드별 실제 쓴 스킬, 전투 중 오류, 멈췄으면 그 라운드 행동 목록, 화면.
- 멈춤 판정은 "한 전투 단계가 stallSec(기본 75)초 넘게 안 끝남". 림버스는 라운드 계산을 시작할 때 다 끝내고 연출만 다시 보여 주므로, 행동 시작 신호만 보고 멈췄다고 하면 틀림.
- 원인 좁히기: 의심 가는 스킬만 바꿔 가며 actions 로 여러 번 돌리기. 데이터만 보려면 battle:false + expect.
- 게임 로그는 game_log (grep 으로 거르기).`,
	"vfx": `# 이펙트
두 가지가 있고, 둘 다 캐릭터 폴더(custom_motions/<외형ID>/ 또는 motion_appearances/<이름>/)의 CharacterVFX.json "props" 로 띄운다.

1) PNG 프레임 이펙트 (유니티 불필요)
  props: [{ "folder": "fx/slash", "anchor": "world", "actions": [{ "do": "plant", "motion": "S1", "at": 0.4, "to": "enemy" }] }]
  folder 안 PNG 들이 초당 약 12장으로 재생. do: plant(그 자리에 띄우기, at=비율) / strike(날아가기: start·arrive·returnAt 비율, arc, spin, face)
  anchor: unit(캐릭터 주위 링: count·radius·speed) / world / target(keyword 붙은 적 주위). scale, layer, order, keyword(버프가 있을 때만) 등.

2) 유니티 파티클 (연결 프로그램 필요)
  캐릭터 폴더/vfx/<이름>.particle.json 에 파티클 설정 → build_particles 로 사용자 PC 유니티가 번들을 만들어 그 폴더에 넣음.
  쓰는 법: props 에 { "prefab": "<이름>", "anchor": "world", "actions": [ ...plant... ] }
  particle.json 키(전부 선택):
    duration, loop, prewarm, lifetime [최소,최대], speed [최소,최대], size [최소,최대], rotation [최소,최대](도),
    color "#ffcc88", gravity, maxParticles, space "local"|"world",
    rate(초당), bursts [{time, count}],
    shape {type: cone|sphere|hemisphere|circle|edge|box, angle, radius, arc, rotation [x,y,z], scale [x,y,z]},
    colorOverLifetime [{t, color, alpha}], sizeOverLifetime [{t, v}], spinSpeed [최소,최대](도/초), drag, noise {strength, frequency},
    texture "vfx/tex/spark.png"(캐릭터 폴더 기준), sheet [가로칸, 세로칸], blend "alpha"|"additive",
    render "billboard"|"stretched", stretch {length, speed}, order(정렬 순서), position [x,y,z], scale(전체 배율),
    children [ 같은 형식 … ] (한 프리팹에 여러 파티클)
  ⚠ 게임과 같은 유니티 ` + gameUnityVersion + ` 이 사용자 PC 에 있어야 함. job_status 로 진행 확인.`,
}
