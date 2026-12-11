package main

import (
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

// 원작 덤프에서 뽑은 모양: 종류별로 쓰는 필드, 적이 쓰는 patternID, 스킬 텍스트가 있는 레벨
type vanillaShape struct {
	fields     map[string]map[string]bool // enemy|assistant|abnormality-unit → 필드
	enemyPat   map[string]bool
	skillLevel map[string][]int // 스킬 ID → locale levelList 의 level
}

var vanillaShapeCache struct {
	sync.Mutex
	dump string
	at   time.Time
	v    *vanillaShape
}

var unitFolders = []string{"enemy", "assistant", "abnormality-unit"}

func loadVanillaShape(dump string) *vanillaShape {
	c := &vanillaShapeCache
	c.Lock()
	defer c.Unlock()
	data := filepath.Join(dump, "limbus_data")
	st, err := os.Stat(data)
	if err != nil {
		return nil
	}
	if c.dump == dump && c.at.Equal(st.ModTime()) {
		return c.v
	}
	v := &vanillaShape{fields: map[string]map[string]bool{}, enemyPat: map[string]bool{}, skillLevel: map[string][]int{}}
	for _, folder := range unitFolders {
		v.fields[folder] = map[string]bool{}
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
				for k := range u {
					v.fields[folder][k] = true
				}
				if folder == "enemy" && u["patternID"] != nil {
					v.enemyPat[idString(u["patternID"])] = true
				}
			}
		}
	}
	for _, lang := range []string{"KR", "EN", "JP"} {
		b, err := os.ReadFile(filepath.Join(dump, "limbus_locale", lang, "skillList.json"))
		if err != nil {
			continue
		}
		for id, lv := range localeLevels(b) {
			if _, ok := v.skillLevel[id]; !ok {
				v.skillLevel[id] = lv
			}
		}
	}
	c.dump, c.at, c.v = dump, st.ModTime(), v
	return v
}

// localeLevels: {"<ID>": {"levelList": [{"level": 1}, …]}} → ID → 레벨들 (dataList 모양도 읽어 준다)
func localeLevels(b []byte) map[string][]int {
	out := map[string][]int{}
	var m map[string]json.RawMessage
	if json.Unmarshal(b, &m) != nil {
		return out
	}
	var items []json.RawMessage
	if dl, ok := m["dataList"]; ok {
		json.Unmarshal(dl, &items)
	} else {
		for _, r := range m {
			items = append(items, r)
		}
	}
	for _, r := range items {
		var e struct {
			ID        any `json:"id"`
			LevelList []struct {
				Level int `json:"level"`
			} `json:"levelList"`
		}
		if json.Unmarshal(r, &e) != nil || e.ID == nil || e.LevelList == nil {
			continue
		}
		var lv []int
		for _, l := range e.LevelList {
			lv = append(lv, l.Level)
		}
		out[idString(e.ID)] = lv
	}
	return out
}

var slotReplace = regexp.MustCompile(`(?i)skillslotreplace\(\s*[^,()]*,\s*(\d+)\s*,\s*(\d+)\s*\)`)

var unitKindLabel = map[string]string{"enemy": "적", "assistant": "조력자(어시스턴트)", "abnormality-unit": "환상체"}

// unitProblems: 종류에 안 맞는 필드, 텍스트 없는 스킬·동조 레벨, skillslotreplace 대상이 attributeList 에 없는 인격
func unitProblems(dump string, files []parsedFile, known map[string]map[string]bool, bundles []string) []Problem {
	probs := []Problem{}
	van := loadVanillaShape(dump)
	list := func(f parsedFile) []map[string]any {
		m, _ := f.data.(map[string]any)
		l, _ := m["list"].([]any)
		var out []map[string]any
		for _, x := range l {
			if o, ok := x.(map[string]any); ok {
				out = append(out, o)
			}
		}
		return out
	}

	// 1. 적·조력자·환상체: 원작의 그 종류에는 없고 다른 종류에만 있는 필드 (조력자를 적으로 옮기다 남은 patternList 등)
	if van != nil {
		for _, f := range files {
			folder := dataFolderOf(f.rel)
			own := van.fields[folder]
			if own == nil {
				continue
			}
			for _, o := range list(f) {
				var extra []string
				from := ""
				for k := range o {
					if own[k] {
						continue
					}
					for _, other := range unitFolders {
						if other != folder && van.fields[other][k] {
							extra = append(extra, k)
							from = other
							break
						}
					}
				}
				if len(extra) > 0 {
					sort.Strings(extra)
					l, c := findKey(f.raw, extra[0])
					probs = append(probs, Problem{Path: f.rel, Line: l, Col: c, Severity: "warning", Message: fmt.Sprintf("%s %s 에 %s 데이터에만 있는 필드 %s — 원작 %s 데이터는 이 필드를 안 써요. 남아 있으면 턴마다 오류가 나 화면이 깨질 수 있어요", unitKindLabel[folder], idString(o["id"]), unitKindLabel[from], strings.Join(extra, ", "), unitKindLabel[folder])})
				}
				// 적의 patternID 는 원작에서 이름("ReturnedEnemy" 등)만 쓴다. 조력자·환상체식 숫자 패턴은 적에서 못 찾는다
				if folder == "enemy" && o["patternID"] != nil {
					if p := idString(o["patternID"]); p != "" && !van.enemyPat[p] {
						l, c := findValue(f.raw, "patternID", p)
						probs = append(probs, Problem{Path: f.rel, Line: l, Col: c, Severity: "warning", Message: fmt.Sprintf("적 %s 의 patternID %q 는 원작 적에 없는 패턴이에요 — 조력자·환상체에서 옮겨 온 거면 지우세요 (원작 적: %s)", idString(o["id"]), p, sampleKeys(van.enemyPat, 3))})
					}
				}
			}
		}
	}

	// 2. 스킬 텍스트: 모드 locale(언어별)의 스킬 levelList. Lethe 는 언어 폴더마다 따로 읽는다
	modLevel := map[string]map[string][]int{} // 언어 → 스킬 ID → 레벨들
	for _, f := range files {
		if i := strings.Index(f.rel, "/custom_limbus_locale/"); i >= 0 {
			lang := strings.SplitN(f.rel[i+len("/custom_limbus_locale/"):], "/", 2)[0]
			if modLevel[lang] == nil {
				modLevel[lang] = map[string][]int{}
			}
			for id, lv := range localeLevels(f.raw) {
				modLevel[lang][id] = lv
			}
		}
	}
	langs := []string{}
	for l := range modLevel {
		langs = append(langs, l)
	}
	sort.Strings(langs)
	if len(langs) == 0 {
		langs = []string{"KR"}
	}
	personalitySkill := map[string]bool{}
	for _, f := range files {
		if dataFolderOf(f.rel) != "personality" {
			continue
		}
		for _, o := range list(f) {
			al, _ := o["attributeList"].([]any)
			for _, a := range al {
				am, _ := a.(map[string]any)
				personalitySkill[idString(am["skillId"])] = true
			}
		}
	}
	noText := map[string][]string{} // 언어 → 스킬
	for _, f := range files {
		if dataFolderOf(f.rel) != "skill" {
			continue
		}
		for _, o := range list(f) {
			id := idString(o["id"])
			if known["skill"][id] {
				continue // 원작 스킬을 고친 것: 원작 텍스트가 있다
			}
			var lv []int
			for _, lang := range langs {
				l, ok := modLevel[lang][id]
				if !ok {
					noText[lang] = append(noText[lang], id)
				} else if lv == nil {
					lv = l
				}
			}
			if lv == nil {
				continue
			}
			// 게임은 동조 단계 이하의 가장 높은 텍스트 레벨을 쓴다 — 데이터의 가장 낮은 단계보다 텍스트가 늦게 시작하면 그 단계에선 이름·설명이 빈칸
			sd, _ := o["skillData"].([]any)
			minData := 0
			for _, x := range sd {
				xm, _ := x.(map[string]any)
				if g, ok := xm["gaksungLevel"].(float64); ok && (minData == 0 || int(g) < minData) {
					minData = int(g)
				}
			}
			minText := 0
			for _, l := range lv {
				if minText == 0 || l < minText {
					minText = l
				}
			}
			if minData > 0 && minText > minData {
				l, c := findValue(f.raw, "id", id)
				probs = append(probs, Problem{Path: f.rel, Line: l, Col: c, Severity: "warning", Message: fmt.Sprintf("스킬 %s 데이터는 동조 %d 부터 있는데 텍스트(levelList)는 level %d 부터예요 — 동조 %d~%d 에서 이름·설명이 빈칸이에요", id, minData, minText, minData, minText-1)})
			}
		}
	}
	for _, lang := range langs {
		ids := noText[lang]
		if len(ids) == 0 {
			continue
		}
		sort.Strings(ids)
		sev := "info"
		for _, id := range ids {
			if personalitySkill[id] {
				sev = "warning"
			}
		}
		probs = append(probs, Problem{Path: modOf(files) + "/custom_limbus_locale/" + lang, Severity: sev, Message: fmt.Sprintf("%s 텍스트가 없는 스킬 %d개: %s — 그 언어에서 이름·설명이 빈칸으로 나와요. custom_limbus_locale/%s/<종류>/<이름>.json 에 {\"<ID>\": {\"levelList\": [...]}} 로 넣으세요", lang, len(ids), strings.Join(firstN(ids, 6), ", "), lang)})
	}

	// 3. skillslotreplace(대상, 원래, 바꿀): 원작은 바꿔 넣는 스킬도 인격 attributeList 에 number 0 으로 넣어 둔다 (예: 10913 의 1091305~07)
	repl := map[string][]string{} // 원래 스킬 → 바꿀 스킬
	for _, f := range files {
		for _, m := range slotReplace.FindAllSubmatch(f.raw, -1) {
			repl[string(m[1])] = append(repl[string(m[1])], string(m[2]))
		}
	}
	if len(repl) > 0 {
		for _, f := range files {
			if dataFolderOf(f.rel) != "personality" {
				continue
			}
			for _, o := range list(f) {
				al, _ := o["attributeList"].([]any)
				has := map[string]bool{}
				for _, a := range al {
					am, _ := a.(map[string]any)
					has[idString(am["skillId"])] = true
				}
				var miss []string
				seen := map[string]bool{}
				for from := range has {
					for _, to := range repl[from] {
						if !has[to] && !seen[to] {
							seen[to] = true
							miss = append(miss, to)
						}
					}
				}
				if len(miss) > 0 {
					sort.Strings(miss)
					l, c := findKey(f.raw, "attributeList")
					probs = append(probs, Problem{Path: f.rel, Line: l, Col: c, Severity: "warning", Message: fmt.Sprintf("인격 %s: skillslotreplace 로 바꿔 넣는 스킬 %s 가 attributeList 에 없어요 — 원작처럼 {\"skillId\": %s, \"number\": 0} 으로 넣어 두세요 (안 넣으면 스킬 정보창 등이 그 스킬을 못 찾아요)", idString(o["id"]), strings.Join(miss, ", "), miss[0])})
				}
			}
		}
	}
	probs = append(probs, scriptSkillProblems(files, known)...)
	probs = append(probs, customAppearanceProblems(files, bundles)...)
	return probs
}

// Modular 스크립트가 꺼내 쓰는 스킬: changeskill(<ID>) · insertskill(<ID>, 위치, …) · skillsend(…, <ID>, …)
var (
	changeSkillRe = regexp.MustCompile(`(?i)(?:changeskill|insertskill)\(\s*(\d{4,})\s*[,)]`)
	skillSendRe   = regexp.MustCompile(`(?i)skillsend\(([^()]*)\)`)
	customAppRe   = regexp.MustCompile(`!custom_[A-Za-z0-9_\-]+`)
)

func scriptSkillRefs(raw string) []string {
	var out []string
	for _, m := range changeSkillRe.FindAllStringSubmatch(raw, -1) {
		out = append(out, m[1])
	}
	for _, m := range skillSendRe.FindAllStringSubmatch(raw, -1) {
		// skillsend(누가, 누구에게, 스킬, …) — 세 번째 칸이 숫자 ID 일 때만 (S1 같은 슬롯 이름·VALUE 는 건너뜀)
		parts := strings.Split(m[1], ",")
		if len(parts) >= 3 {
			if id := strings.TrimSpace(parts[2]); regexp.MustCompile(`^\d{4,}$`).MatchString(id) {
				out = append(out, id)
			}
		}
	}
	return out
}

// scriptSkillProblems: 인격의 스킬·패시브가 changeskill/skillsend 로 꺼내는 스킬이 그 인격 attributeList(또는 수비)에 없거나 아예 없는 스킬이면 경고.
// 원작과 잘 만든 모드는 꺼내 쓰는 스킬을 attributeList 에 number 0 으로 넣어 둔다.
func scriptSkillProblems(files []parsedFile, known map[string]map[string]bool) []Problem {
	probs := []Problem{}
	raw := map[string]map[string]string{"skill": {}, "passive": {}} // 종류 → ID → 항목 JSON
	modSkill := map[string]bool{}
	type pers struct {
		f   parsedFile
		id  string
		has map[string]bool
	}
	var ps []pers
	passivesOf := map[string][]string{}
	for _, f := range files {
		folder := dataFolderOf(f.rel)
		m, _ := f.data.(map[string]any)
		l, _ := m["list"].([]any)
		for _, x := range l {
			o, _ := x.(map[string]any)
			if o == nil {
				continue
			}
			switch folder {
			case "skill", "passive":
				b, _ := json.Marshal(o)
				raw[folder][idString(o["id"])] = string(b)
				if folder == "skill" {
					modSkill[idString(o["id"])] = true
				}
			case "personality":
				p := pers{f, idString(o["id"]), map[string]bool{}}
				al, _ := o["attributeList"].([]any)
				for _, a := range al {
					am, _ := a.(map[string]any)
					p.has[idString(am["skillId"])] = true
				}
				dl, _ := o["defenseSkillIDList"].([]any)
				for _, d := range dl {
					p.has[idString(d)] = true
				}
				ps = append(ps, p)
			case "personality-passive":
				pid := idString(o["personalityID"])
				for _, k := range []string{"battlePassiveList", "supporterPassiveList"} {
					bl, _ := o[k].([]any)
					for _, e := range bl {
						em, _ := e.(map[string]any)
						ids, _ := em["passiveIDList"].([]any)
						for _, x := range ids {
							passivesOf[pid] = append(passivesOf[pid], idString(x))
						}
					}
				}
			}
		}
	}
	for _, p := range ps {
		var text strings.Builder
		for id := range p.has {
			text.WriteString(raw["skill"][id])
		}
		for _, id := range passivesOf[p.id] {
			text.WriteString(raw["passive"][id])
		}
		var miss, unknown []string
		seen := map[string]bool{}
		for _, id := range scriptSkillRefs(text.String()) {
			if seen[id] || p.has[id] {
				continue
			}
			seen[id] = true
			if !modSkill[id] && !known["skill"][id] {
				unknown = append(unknown, id)
			} else {
				miss = append(miss, id)
			}
		}
		if len(unknown) > 0 {
			sort.Strings(unknown)
			l, c := findKey(p.f.raw, "attributeList")
			probs = append(probs, Problem{Path: p.f.rel, Line: l, Col: c, Severity: "warning", Message: fmt.Sprintf("인격 %s: 스크립트(changeskill·skillsend)가 부르는 스킬 %s 가 원작에도 이 모드에도 없어요", p.id, strings.Join(unknown, ", "))})
		}
		if len(miss) > 0 {
			sort.Strings(miss)
			l, c := findKey(p.f.raw, "attributeList")
			probs = append(probs, Problem{Path: p.f.rel, Line: l, Col: c, Severity: "warning", Message: fmt.Sprintf("인격 %s: 스크립트(changeskill·skillsend)가 꺼내 쓰는 스킬 %s 가 attributeList 에 없어요 — {\"skillId\": %s, \"number\": 0} 으로 넣어 두세요 (덱엔 안 들어가요)", p.id, strings.Join(miss, ", "), miss[0])})
		}
	}
	return probs
}

// customAppearanceProblems: "!custom_<이름>" 외형(유니티 번들 프리팹)을 쓰는데 모드에 custom_appearance 번들이 하나도 없으면 경고.
// 번들은 압축돼 있어 안의 프리팹 이름까지는 못 본다. 맵 이름(custom_maps 의 "!custom_…")은 따로라 데이터 파일 안 외형 자리만 본다.
func customAppearanceProblems(files []parsedFile, bundles []string) []Problem {
	probs := []Problem{}
	if len(bundles) > 0 {
		return probs
	}
	for _, f := range files {
		if dataFolderOf(f.rel) == "" {
			continue
		}
		s := string(f.raw)
		var names []string
		seen := map[string]bool{}
		for _, m := range customAppRe.FindAllStringIndex(s, -1) {
			ctx := strings.ToLower(s[max(0, m[0]-40):m[0]])
			if !strings.Contains(ctx, "appearance") {
				continue
			}
			n := s[m[0]:m[1]]
			if !seen[n] {
				seen[n] = true
				names = append(names, n)
			}
		}
		if len(names) > 0 {
			l, c := findValue(f.raw, "", names[0])
			probs = append(probs, Problem{Path: f.rel, Line: l, Col: c, Severity: "warning", Message: fmt.Sprintf("%s 외형을 쓰는데 이 모드에 custom_appearance/ 번들이 없어요 — 유니티로 만든 프리팹 번들(.bundle)을 넣어야 보여요 (다른 모드에 있으면 괜찮아요)", strings.Join(names, ", "))})
		}
	}
	return probs
}

func modOf(files []parsedFile) string {
	if len(files) == 0 {
		return ""
	}
	return strings.SplitN(files[0].rel, "/", 2)[0]
}

func firstN(s []string, n int) []string {
	if len(s) > n {
		return append(s[:n:n], "…")
	}
	return s
}

func sampleKeys(m map[string]bool, n int) string {
	var ks []string
	for k := range m {
		ks = append(ks, k)
	}
	sort.Strings(ks)
	return strings.Join(firstN(ks, n), ", ")
}
