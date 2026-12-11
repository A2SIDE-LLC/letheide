package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// 스크립트 이름 → 그 스크립트를 쓰는 원작 스킬·패시브·버프 (script_info 가 한국어 설명과 같이 보여 준다)
var scriptUserCache struct {
	sync.Mutex
	dump  string
	at    time.Time
	users map[string][]scriptUser
}

type scriptUser struct{ kind, id string }

var scriptUserKinds = []struct{ kind, folder, locale string }{
	{"skill", "skill", "skillList"},
	{"passive", "passive", "passiveList"},
	{"buff", "buff", "bufList"},
}

func scriptUsers(dump string) map[string][]scriptUser {
	c := &scriptUserCache
	c.Lock()
	defer c.Unlock()
	data := filepath.Join(dump, "limbus_data")
	st, err := os.Stat(data)
	if err != nil {
		return nil
	}
	if c.dump == dump && c.at.Equal(st.ModTime()) {
		return c.users
	}
	users := map[string][]scriptUser{}
	for _, k := range scriptUserKinds {
		files, _ := filepath.Glob(filepath.Join(data, k.folder, "*.json"))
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
			for _, o := range doc.List {
				id := idString(o["id"])
				seen := map[string]bool{}
				var walk func(v any)
				walk = func(v any) {
					switch t := v.(type) {
					case map[string]any:
						if sn, ok := t["scriptName"].(string); ok && !seen[sn] {
							seen[sn] = true
							users[sn] = append(users[sn], scriptUser{k.kind, id})
						}
						for _, c := range t {
							walk(c)
						}
					case []any:
						for _, c := range t {
							walk(c)
						}
					}
				}
				walk(o)
				// 버프는 id 자체가 스크립트 이름과 같은 경우가 많다
				if k.kind == "buff" && !seen[id] {
					users[id] = append(users[id], scriptUser{k.kind, id})
				}
			}
		}
	}
	c.dump, c.at, c.users = dump, st.ModTime(), users
	return users
}

var richTag = regexp.MustCompile(`<[^>]*>`)

var localeTextCache struct {
	sync.Mutex
	dump string
	at   time.Time
	text map[string]string // "skill:1060101" → 이름 — 설명
}

// localeTexts: 원작 KR 스킬·패시브·버프 텍스트를 한 줄씩 (이름 — 설명 / 코인 효과)
func localeTexts(dump string) map[string]string {
	c := &localeTextCache
	c.Lock()
	defer c.Unlock()
	dir := filepath.Join(dump, "limbus_locale", "KR")
	st, err := os.Stat(dir)
	if err != nil {
		return nil
	}
	if c.dump == dump && c.at.Equal(st.ModTime()) {
		return c.text
	}
	text := map[string]string{}
	for _, k := range scriptUserKinds {
		b, err := os.ReadFile(filepath.Join(dir, k.locale+".json"))
		if err != nil {
			continue
		}
		var items []json.RawMessage
		var m map[string]json.RawMessage
		if json.Unmarshal(b, &m) == nil {
			if dl, ok := m["dataList"]; ok {
				json.Unmarshal(dl, &items)
			} else {
				for _, r := range m {
					items = append(items, r)
				}
			}
		}
		for _, r := range items {
			if id := rawID(r); id != "" {
				if t := oneLineText(r); t != "" {
					text[k.kind+":"+id] = t
				}
			}
		}
	}
	c.dump, c.at, c.text = dump, st.ModTime(), text
	return text
}

func oneLineText(raw json.RawMessage) string {
	var e struct {
		Name      string `json:"name"`
		Desc      string `json:"desc"`
		LevelList []struct {
			Name     string `json:"name"`
			Desc     string `json:"desc"`
			Coinlist []struct {
				Coindescs []struct {
					Desc string `json:"desc"`
				} `json:"coindescs"`
			} `json:"coinlist"`
		} `json:"levelList"`
	}
	if json.Unmarshal(raw, &e) != nil {
		return ""
	}
	name, parts := e.Name, []string{}
	if e.Desc != "" {
		parts = append(parts, e.Desc)
	}
	if n := len(e.LevelList); n > 0 {
		l := e.LevelList[n-1]
		if name == "" {
			name = l.Name
		}
		if l.Desc != "" {
			parts = append(parts, l.Desc)
		}
		for i, c := range l.Coinlist {
			for _, d := range c.Coindescs {
				if d.Desc != "" {
					parts = append(parts, fmt.Sprintf("코인%d %s", i+1, d.Desc))
				}
			}
		}
	}
	s := richTag.ReplaceAllString(strings.ReplaceAll(strings.Join(parts, " / "), "\n", " "), "")
	if r := []rune(s); len(r) > 220 {
		s = string(r[:220]) + "…"
	}
	if name != "" {
		return name + " — " + s
	}
	return s
}

// scriptsByDesc: 원작 설명에 q 가 들어 있는 항목이 쓰는 스크립트 → 그런 항목 하나
func scriptsByDesc(dump, q string) map[string]scriptUser {
	text := localeTexts(dump)
	out := map[string]scriptUser{}
	for sn, us := range scriptUsers(dump) {
		for _, u := range us {
			if strings.Contains(strings.ToLower(text[u.kind+":"+u.id]), q) {
				out[sn] = u
				break
			}
		}
	}
	return out
}
