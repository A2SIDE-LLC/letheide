// 에셋 보기의 한국어 이름 찾기: 게임 데이터(dumpedData/limbus_locale/KR)의 이름 → ID → 그 ID 가 든 에셋.
//
//	인격 10612 → SD/10612_… · SkillIcon/1061201.png …   적 400009 → Unit_Portrait/400009_portrait.png …
//	버프 Laceration → Buf/Laceration.png
//
// 숫자 ID 는 에셋 이름 속 숫자 덩어리가 그 ID 와 같거나 뒤에 두 자리가 더 붙은 것(스킬 = 인격 ID + 두 자리)까지 찾는다.
package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"unicode"
)

type nameEnt struct {
	ID    string
	Kind  string
	Label string // 화면에 보일 이름 (인격 · LCB 수감자 이상)
	text  string // 찾을 때 쓰는 소문자 글
}

func (l *Link) loadNames() []nameEnt {
	dir := filepath.Join(l.cfg.LetheDir, "dumpedData", "limbus_locale", "KR")
	read := func(f string) map[string]map[string]any {
		b, err := os.ReadFile(filepath.Join(dir, f))
		if err != nil {
			return nil
		}
		var m map[string]map[string]any
		if json.Unmarshal(b, &m) != nil {
			var w struct {
				DataList []map[string]any `json:"dataList"`
			}
			if json.Unmarshal(b, &w) != nil {
				return nil
			}
			m = map[string]map[string]any{}
			for _, e := range w.DataList {
				if id, ok := e["id"]; ok {
					m[jsonStr(id)] = e
				}
			}
		}
		return m
	}
	str := func(e map[string]any, k string) string {
		s, _ := e[k].(string)
		return strings.Join(strings.Fields(s), " ")
	}
	var out []nameEnt
	add := func(id, kind, name string) {
		if id == "" || name == "" {
			return
		}
		lbl := kind + " · " + name
		out = append(out, nameEnt{ID: id, Kind: kind, Label: lbl, text: strings.ToLower(name)})
	}
	for id, e := range read("personalityList.json") {
		add(id, "인격", strings.TrimSpace(str(e, "title")+" "+str(e, "name")))
	}
	for id, e := range read("egoList.json") {
		add(id, "E.G.O", str(e, "name"))
	}
	for id, e := range read("enemyList.json") {
		add(id, "적", str(e, "name"))
	}
	for id, e := range read("bufList.json") {
		add(id, "버프", str(e, "name"))
	}
	for id, e := range read("skillList.json") {
		if lv, ok := e["levelList"].([]any); ok && len(lv) > 0 {
			if m, ok := lv[0].(map[string]any); ok {
				add(id, "스킬", str(m, "name"))
			}
		}
	}
	return out
}

func jsonStr(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case float64:
		b, _ := json.Marshal(t)
		return string(b)
	}
	return ""
}

func hasHangul(s string) bool {
	for _, r := range s {
		if unicode.Is(unicode.Hangul, r) {
			return true
		}
	}
	return false
}

// keyIndex: 에셋 이름 속 숫자 덩어리와 그 앞부분(뒤 두 자리 뗀 것), 파일 이름(확장자 뺀 소문자) → 에셋 번호
func buildKeyIndex(keys []assetKey) map[string][]int {
	idx := map[string][]int{}
	addTo := func(k string, i int) {
		if l := idx[k]; len(l) == 0 || l[len(l)-1] != i {
			idx[k] = append(l, i)
		}
	}
	for i, k := range keys {
		s := k.K
		for j := 0; j < len(s); {
			if s[j] < '0' || s[j] > '9' {
				j++
				continue
			}
			e := j
			for e < len(s) && s[e] >= '0' && s[e] <= '9' {
				e++
			}
			run := s[j:e]
			// 그대로, 또는 뒤 두 자리를 뗀 것 (스킬 1060101 → 인격 10601). 한 자리만 떼면 101015(다른 ID) 가 10101 로 잡혀서 안 한다
			addTo("#"+run, i)
			if len(run) >= 6 {
				addTo("#"+run[:len(run)-2], i)
			}
			j = e
		}
		base := strings.ToLower(s[strings.LastIndex(s, "/")+1:])
		if dot := strings.LastIndex(base, "."); dot > 0 {
			base = base[:dot]
		}
		addTo("@"+base, i)
	}
	return idx
}

// findByName: 한국어 낱말이 모두 든 이름 → 그 ID 의 에셋 번호와 붙일 이름표
func findByName(names []nameEnt, idx map[string][]int, words []string) (map[int]string, []string) {
	hit := map[int]string{}
	found := []string{}
	for _, n := range names {
		ok := true
		for _, w := range words {
			if !strings.Contains(n.text, w) {
				ok = false
				break
			}
		}
		if !ok {
			continue
		}
		var list []int
		if isDigits(n.ID) {
			if len(n.ID) >= 4 {
				list = idx["#"+n.ID]
			}
		} else {
			list = idx["@"+strings.ToLower(n.ID)]
		}
		if len(list) == 0 {
			continue
		}
		if len(found) < 30 {
			found = append(found, n.Label+" ("+n.ID+")")
		}
		for _, i := range list {
			if _, dup := hit[i]; !dup {
				hit[i] = n.Label
			}
		}
	}
	sort.Strings(found)
	return hit, found
}

func isDigits(s string) bool {
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return s != ""
}
