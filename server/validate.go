package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

type Problem struct {
	Path     string `json:"path"`
	Line     int    `json:"line,omitempty"`
	Col      int    `json:"col,omitempty"`
	Severity string `json:"severity"` // error | warning | info
	Message  string `json:"message"`
	Fix      string `json:"fix,omitempty"` // 사이트가 바로 고칠 수 있는 것: "locale-by-id"
}

type parsedFile struct {
	rel  string
	raw  []byte
	data any
}

// stripJSONC 는 주석과 끝 쉼표를 공백으로 바꾼다(위치는 그대로 유지).
func stripJSONC(b []byte) []byte {
	out := make([]byte, len(b))
	copy(out, b)
	inStr, esc := false, false
	for i := 0; i < len(out); i++ {
		c := out[i]
		if inStr {
			if esc {
				esc = false
			} else if c == '\\' {
				esc = true
			} else if c == '"' {
				inStr = false
			}
			continue
		}
		switch {
		case c == '"':
			inStr = true
		case c == '/' && i+1 < len(out) && out[i+1] == '/':
			for i < len(out) && out[i] != '\n' {
				out[i] = ' '
				i++
			}
		case c == '/' && i+1 < len(out) && out[i+1] == '*':
			for i < len(out) && !(out[i] == '*' && i+1 < len(out) && out[i+1] == '/') {
				if out[i] != '\n' {
					out[i] = ' '
				}
				i++
			}
			if i+1 < len(out) {
				out[i], out[i+1] = ' ', ' '
				i++
			}
		case c == ',':
			j := i + 1
			for j < len(out) && (out[j] == ' ' || out[j] == '\t' || out[j] == '\r' || out[j] == '\n') {
				j++
			}
			if j < len(out) && (out[j] == '}' || out[j] == ']') {
				out[i] = ' '
			}
		}
	}
	return out
}

func lineCol(b []byte, off int64) (int, int) {
	if off > int64(len(b)) {
		off = int64(len(b))
	}
	line := 1 + bytes.Count(b[:off], []byte("\n"))
	last := bytes.LastIndexByte(b[:off], '\n')
	return line, int(off) - last
}

func jsonError(b []byte, err error) (int, int, string) {
	var se *json.SyntaxError
	var te *json.UnmarshalTypeError
	switch {
	case asErr(err, &se):
		l, c := lineCol(b, se.Offset)
		return l, c, koSyntax(se.Error())
	case asErr(err, &te):
		l, c := lineCol(b, te.Offset)
		return l, c, err.Error()
	}
	return 1, 1, err.Error()
}

func asErr[T error](err error, t *T) bool {
	if e, ok := err.(T); ok {
		*t = e
		return true
	}
	return false
}

func koSyntax(s string) string {
	switch {
	case strings.Contains(s, "after object key:value pair"):
		return "쉼표(,)가 빠졌어요 — 항목과 항목 사이에 , 가 필요해요"
	case strings.Contains(s, "after array element"):
		return "배열 안 쉼표(,)가 빠졌어요"
	case strings.Contains(s, "looking for beginning of object key string"):
		return "키는 \"따옴표\" 로 감싸야 해요 (또는 마지막 항목 뒤에 쉼표가 남았어요)"
	case strings.Contains(s, "unexpected end of JSON input"):
		return "파일이 중간에 끝났어요 — 닫는 } 나 ] 가 모자라요"
	case strings.Contains(s, "looking for beginning of value"):
		return "값이 올 자리에 엉뚱한 글자가 있어요 (끝 쉼표·빈 값·따옴표 없는 글자)"
	}
	return "JSON 문법 오류: " + s
}

var appearanceWord = regexp.MustCompile(`(?i)appearance`)

func (ws *Workspace) Validate(mod string) []Problem {
	probs := []Problem{}
	root, err := ws.resolve(mod)
	if err != nil || mod == "" {
		return probs
	}
	ix, _ := ws.Index()
	known := map[string]map[string]bool{}
	if ix != nil {
		for k, es := range ix.Kinds {
			m := map[string]bool{}
			for _, e := range es {
				m[e.ID] = true
			}
			known[k] = m
		}
	}
	// 모드 안에서 새로 정의한 ID 도 "알려진" 것으로 친다
	type parsed = parsedFile
	var files []parsed
	type spriteFile struct{ rel, name string }
	var sprites []spriteFile
	var bundles []string                  // custom_appearance 안 파일 (유니티 번들 외형)
	var soundFiles []string               // custom_sounds 안 파일
	skillIcon := map[string]string{}      // 스킬 id → iconID
	modIDs := map[string]map[string]int{} // 폴더 → id → 횟수
	filepath.Walk(root, func(p string, info os.FileInfo, err error) error {
		if err != nil {
			return nil
		}
		rel, _ := filepath.Rel(ws.ModsDir(), p)
		rel = filepath.ToSlash(rel)
		if info.IsDir() {
			if strings.Contains(rel, "/motion_appearances/") && filepath.Base(filepath.Dir(p)) == "motion_appearances" && appearanceWord.MatchString(info.Name()) {
				probs = append(probs, Problem{Path: rel, Severity: "error", Message: "motion_appearances 폴더 이름에 'Appearance' 가 들어가면 플러그인이 거부해요"})
			}
			return nil
		}
		ext := strings.ToLower(filepath.Ext(p))
		if strings.Contains(rel, "/custom_appearance/") {
			bundles = append(bundles, rel)
		}
		if strings.Contains(rel, "/custom_sounds/") || strings.Contains(rel, "/custom_story_media/") {
			soundFiles = append(soundFiles, rel) // 스토리 그림·영상도 같이 본다 (validate_sounds.go)
		}
		if strings.Contains(rel, "/custom_sprites/") {
			sprites = append(sprites, spriteFile{rel, strings.TrimSuffix(info.Name(), filepath.Ext(info.Name()))})
		}
		if ext == ".png" && (strings.Contains(rel, "/motions/") || strings.Contains(rel, "custom_sprites")) {
			if t := pngFileTrouble(p); t != "" {
				probs = append(probs, Problem{Path: rel, Severity: "error", Message: t + " — 게임이 못 읽어요. 이미지 탭의 '변환' 으로 고칠 수 있어요"})
			}
		}
		if ext != ".json" {
			return nil
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return nil
		}
		b = bytes.TrimPrefix(b, []byte("\xef\xbb\xbf"))
		var v any
		strictErr := json.Unmarshal(b, &v)
		if strictErr != nil {
			if e2 := json.Unmarshal(stripJSONC(b), &v); e2 != nil {
				l, c, m := jsonError(b, e2)
				probs = append(probs, Problem{Path: rel, Line: l, Col: c, Severity: "error", Message: m})
				return nil
			}
			// 주석·끝쉼표: 모션 JSON 은 괜찮고 데이터 파일은 위험
			if !strings.Contains(rel, "custom_motions") && !strings.Contains(rel, "motion_appearances") {
				l, c, _ := jsonError(b, strictErr)
				probs = append(probs, Problem{Path: rel, Line: l, Col: c, Severity: "warning", Message: "주석이나 끝 쉼표가 있어요 — 모션 JSON 외에는 게임이 못 읽을 수 있어요"})
			}
		}
		files = append(files, parsed{rel, b, v})
		// Lethe 는 locale 파일의 맨 위 키를 ID 로 읽는다 (Lethe.Patches.Data.LoadCustomLocale) — 원작 덤프의 dataList 모양은 못 읽음
		if strings.Contains(rel, "/custom_limbus_locale/") {
			if m, ok := v.(map[string]any); ok {
				if _, ok := m["dataList"]; ok {
					l, c := findKey(b, "dataList")
					probs = append(probs, Problem{Path: rel, Line: l, Col: c, Severity: "error", Fix: "locale-by-id", Message: "{\"dataList\": [...]} 모양은 Lethe 가 못 읽어요 (이름 빈칸·Unknown) — {\"<ID>\": {...}} 모양이어야 해요"})
				}
			}
		}
		if folder := dataFolderOf(rel); folder != "" {
			if m, ok := v.(map[string]any); ok {
				if l, ok := m["list"].([]any); ok {
					for _, it := range l {
						if o, ok := it.(map[string]any); ok {
							id := idString(o["id"])
							if folder == "personality-passive" {
								id = idString(o["personalityID"])
							}
							if folder == "skill" {
								// iconID 는 skillData 단계마다 있다 (원작: "iconID": "835004")
								if o["iconID"] != nil {
									skillIcon[id] = idString(o["iconID"])
								}
								sd, _ := o["skillData"].([]any)
								for _, x := range sd {
									if xm, ok := x.(map[string]any); ok && xm["iconID"] != nil {
										skillIcon[id] = idString(xm["iconID"])
									}
								}
							}
							if modIDs[folder] == nil {
								modIDs[folder] = map[string]int{}
							}
							modIDs[folder][id]++
						}
					}
				}
			}
		}
		return nil
	})
	kindFolder := map[string]string{}
	for _, dk := range dataKinds {
		kindFolder[dk.kind] = dk.folder
	}
	for folder, ids := range modIDs {
		for id, n := range ids {
			if n > 1 {
				probs = append(probs, Problem{Path: mod + "/custom_limbus_data/" + folder, Severity: "warning", Message: fmt.Sprintf("ID %s 가 이 모드 안에서 %d 번 정의돼 있어요", id, n)})
			}
		}
	}

	if ix != nil {
		for _, f := range files {
			if dataFolderOf(f.rel) == "" {
				continue
			}
			seen := map[string]bool{}
			var walk func(key string, v any)
			walk = func(key string, v any) {
				switch t := v.(type) {
				case map[string]any:
					for k, c := range t {
						walk(k, c)
					}
				case []any:
					for _, c := range t {
						walk(key, c)
					}
				case string, float64:
					kind, ok := ix.KeyKind[key]
					if !ok || kind == "script" || kind == "keyword" || kind == "character" || noCheckKeys[key] {
						return
					}
					id := idString(t)
					// PNG 모션 외형: 이 모드의 motion_appearances/<이름>/ 이 있으면 정상
					if kind == "appearance" && strings.HasPrefix(id, "!motions_") {
						name := strings.TrimPrefix(id, "!motions_")
						if st, err := os.Stat(filepath.Join(root, "motion_appearances", name)); err == nil && st.IsDir() {
							return
						}
						if seen[key+id] {
							return
						}
						seen[key+id] = true
						l, c := findValue(f.raw, key, id)
						probs = append(probs, Problem{Path: f.rel, Line: l, Col: c, Severity: "warning", Message: fmt.Sprintf("%s — 이 모드에 motion_appearances/%s 폴더가 없어요 (다른 모드에 있으면 괜찮아요)", id, name)})
						return
					}
					if id == "-1" || known[kind][id] || modIDs[kindFolder[kind]][id] > 0 || seen[key+id] {
						return
					}
					seen[key+id] = true
					l, c := findValue(f.raw, key, id)
					probs = append(probs, Problem{Path: f.rel, Line: l, Col: c, Severity: "warning", Message: fmt.Sprintf("%s 의 값 %s — 원작에도 이 모드에도 없는 %s 예요", key, id, kindLabel(kind))})
				}
			}
			walk("", f.data)
		}
	}

	// 그림: Lethe 는 custom_sprites 안 파일 경로에 이름이 "들어 있는" 첫 파일을 쓴다 (Lethe.Patches.Texture.LoadSpriteFromFile, x.Contains(name)).
	// 그래서 profile_1015 를 찾다가 profile_10150.png 가 먼저 걸릴 수 있다.
	hasSprite := func(name string) bool {
		for _, sp := range sprites {
			if strings.Contains(sp.rel, name) {
				return true
			}
		}
		return false
	}
	for _, a := range sprites {
		for _, b := range sprites {
			if a.rel != b.rel && strings.Contains(b.rel, a.name) {
				probs = append(probs, Problem{Path: a.rel, Severity: "warning", Message: fmt.Sprintf("%s 를 찾을 때 %s 가 대신 걸릴 수 있어요 — Lethe 는 이름이 들어 있는 첫 파일을 써요. 숫자 뒤에 다른 글자가 붙지 않게 ID 를 바꾸는 게 안전해요", a.name, filepath.Base(b.rel))})
				break
			}
		}
	}
	isNew := func(kind, id string) bool { return id != "" && id != "0" && !known[kind][id] }
	for id := range modIDs["personality"] {
		if !isNew("personality", id) {
			continue
		}
		var miss []string
		for _, n := range []string{"profile_" + id, "info_" + id} {
			if !hasSprite(n) {
				miss = append(miss, n+".png")
			}
		}
		if len(miss) > 0 {
			probs = append(probs, Problem{Path: mod + "/custom_sprites", Severity: "info", Message: fmt.Sprintf("새 인격 %s 그림 없음: %s (편성 카드 = profile_, 정보 화면 = info_, 선택: cg_%s.png)", id, strings.Join(miss, ", "), id)})
		}
	}
	var noIcon []string
	for id := range modIDs["skill"] {
		if !isNew("skill", id) {
			continue
		}
		if ic := skillIcon[id]; ic != "" && (hasSprite("skill_"+ic) || known["skill"][ic]) {
			continue
		}
		if !hasSprite("skill_" + id) {
			noIcon = append(noIcon, id)
		}
	}
	if len(noIcon) > 0 {
		sort.Strings(noIcon)
		probs = append(probs, Problem{Path: mod + "/custom_sprites", Severity: "info", Message: fmt.Sprintf("새 스킬 %d개에 아이콘이 없어 흰 칸으로 보여요: skill_%s.png … (또는 스킬의 iconID 를 원작 스킬 ID 로)", len(noIcon), noIcon[0])})
	}

	// 적에게 아군 전용 패시브: 원작에서 어시스턴트·인격만 쓰는 패시브는 아군 쪽에서 돌도록 만든 내장 스크립트라
	// 적에 붙이면 턴 시작(행동 슬롯·스킬 고르기)에서 NullReference 로 전투가 망가진다 (어시스턴트 베르길리우스 999901~ 사례)
	if ally := allyOnlyPassives(ws.DumpDir()); len(ally) > 0 {
		for _, f := range files {
			folder := dataFolderOf(f.rel)
			if folder != "enemy" && folder != "abnormality-unit" {
				continue
			}
			m, _ := f.data.(map[string]any)
			l, _ := m["list"].([]any)
			for _, it := range l {
				o, _ := it.(map[string]any)
				ps, _ := o["passiveSet"].(map[string]any)
				ids, _ := ps["passiveIdList"].([]any)
				var bad []string
				for _, x := range ids {
					if id := idString(x); ally[id] {
						bad = append(bad, id)
					}
				}
				if len(bad) > 0 {
					ln, c := findValue(f.raw, "passiveIdList", bad[0])
					probs = append(probs, Problem{Path: f.rel, Line: ln, Col: c, Severity: "warning", Message: fmt.Sprintf("적 %s 에 아군(어시스턴트·인격) 전용 패시브 %s — 적에 붙이면 턴 시작에서 오류가 나 전투가 망가질 수 있어요", idString(o["id"]), strings.Join(bad, ", "))})
				}
			}
		}
	}

	probs = append(probs, unitProblems(ws.DumpDir(), files, known, bundles)...)
	probs = append(probs, soundStoryProblems(files, soundFiles)...)

	// 그림 모션: Idle 말고는 끝나면 멈추고 첫 프레임으로 돌아간다 (Motions MotionInjector: Idle 만 DirectorWrapMode.Loop).
	// 맞는 모션은 게임이 더 오래 붙잡고 있어서 짧으면 움찔→처음 자세로 튀는 게 반복처럼 보인다
	for _, f := range files {
		if filepath.Base(f.rel) != "animation.json" || !strings.Contains(f.rel, "/motions/") {
			continue
		}
		name := filepath.Base(filepath.Dir(f.rel))
		if !strings.HasPrefix(name, "Damaged") {
			continue
		}
		m, _ := f.data.(map[string]any)
		if d, ok := m["duration"].(float64); ok && d < 3 {
			l, c := findKey(f.raw, "duration")
			probs = append(probs, Problem{Path: f.rel, Line: l, Col: c, Severity: "info", Message: fmt.Sprintf("%s 길이가 %.2f초예요 — 그림 모션은 끝나면 첫 프레임으로 돌아가서 맞는 동안 반복처럼 보여요. 마지막 자세를 유지하려면 duration 을 길게(예: 30) 두세요", name, d)})
		}
	}

	// 모션 JSON: hitCheckers 빠진 코인
	for _, f := range files {
		if !(strings.Contains(f.rel, "custom_motions/") || strings.Contains(f.rel, "motion_appearances/")) {
			continue
		}
		base := strings.TrimSuffix(filepath.Base(f.rel), ".json")
		if !isMotionName(base) {
			continue
		}
		m, _ := f.data.(map[string]any)
		coins, _ := m["coins"].([]any)
		for i, c := range coins {
			co, _ := c.(map[string]any)
			if hc, ok := co["hitCheckers"].([]any); !ok || len(hc) == 0 {
				probs = append(probs, Problem{Path: f.rel, Severity: "warning", Message: fmt.Sprintf("%d번째 코인에 hitCheckers 가 없어요 — 코인의 15%% 지점에서 끊겨요", i+1)})
			}
		}
	}
	return probs
}

// 아이콘·텍스트 ID 는 스킬 ID 와 모양만 같고 따로 놀 수 있다
var noCheckKeys = map[string]bool{"iconID": true, "iconId": true, "textID": true}

func isMotionName(s string) bool {
	for _, m := range motionNames {
		if m == s {
			return true
		}
	}
	return false
}

// dataFolderOf: "Mod/custom_limbus_data/skill/x.json" → "skill"
func dataFolderOf(rel string) string {
	parts := strings.Split(rel, "/")
	for i, p := range parts {
		if p == "custom_limbus_data" && i+2 < len(parts) {
			return parts[i+1]
		}
	}
	return ""
}

func findKey(b []byte, key string) (int, int) {
	i := bytes.Index(b, []byte(`"`+key+`"`))
	if i < 0 {
		return 0, 0
	}
	return lineCol(b, int64(i))
}

func findValue(b []byte, key, val string) (int, int) {
	re, err := regexp.Compile(`"` + regexp.QuoteMeta(key) + `"\s*:\s*\[?[^\]]*?` + `"?` + regexp.QuoteMeta(val) + `\b`)
	if err == nil {
		if loc := re.FindIndex(b); loc != nil {
			return lineCol(b, int64(loc[0]))
		}
	}
	if i := bytes.Index(b, []byte(val)); i >= 0 {
		return lineCol(b, int64(i))
	}
	return 1, 1
}

func kindLabel(k string) string {
	switch k {
	case "skill":
		return "스킬"
	case "passive":
		return "패시브"
	case "personality":
		return "인격"
	case "buff":
		return "버프"
	case "ego":
		return "E.G.O"
	case "enemy":
		return "적"
	case "abnormality":
		return "환상체"
	case "appearance":
		return "외형"
	case "egogift":
		return "에고기프트"
	case "motion":
		return "모션"
	case "assistant":
		return "조력자"
	case "script":
		return "스크립트"
	}
	return k
}

var allyPassiveCache struct {
	sync.Mutex
	dump string
	at   time.Time
	ids  map[string]bool
}

// allyOnlyPassives 는 원작에서 어시스턴트·인격만 쓰고 적·환상체는 한 번도 안 쓰는 패시브 ID
func allyOnlyPassives(dump string) map[string]bool {
	c := &allyPassiveCache
	c.Lock()
	defer c.Unlock()
	data := filepath.Join(dump, "limbus_data")
	st, err := os.Stat(data)
	if err != nil {
		return nil
	}
	if c.dump == dump && c.at.Equal(st.ModTime()) {
		return c.ids
	}
	ally, enemy := map[string]bool{}, map[string]bool{}
	add := func(set map[string]bool, v any) {
		l, _ := v.([]any)
		for _, x := range l {
			set[idString(x)] = true
		}
	}
	for _, folder := range []string{"assistant", "personality-passive", "enemy", "abnormality-unit"} {
		files, _ := filepath.Glob(filepath.Join(data, folder, "*.json"))
		for _, fp := range files {
			b, err := os.ReadFile(fp)
			if err != nil {
				continue
			}
			var doc struct {
				List []map[string]any `json:"list"`
			}
			if json.Unmarshal(b, &doc) != nil {
				continue
			}
			for _, u := range doc.List {
				switch folder {
				case "personality-passive":
					for _, k := range []string{"battlePassiveList", "supporterPassiveList"} {
						l, _ := u[k].([]any)
						for _, e := range l {
							m, _ := e.(map[string]any)
							add(ally, m["passiveIDList"])
						}
					}
				default:
					ps, _ := u["passiveSet"].(map[string]any)
					if folder == "assistant" {
						add(ally, ps["passiveIdList"])
					} else {
						add(enemy, ps["passiveIdList"])
					}
				}
			}
		}
	}
	out := map[string]bool{}
	for id := range ally {
		if !enemy[id] && id != "" {
			out[id] = true
		}
	}
	c.dump, c.at, c.ids = dump, st.ModTime(), out
	return out
}
