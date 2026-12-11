package main

// 원작 항목을 모드로 복제. 인격이면 딸린 스킬·패시브·패시브 배치·텍스트까지.
// 원본 키 순서를 지키려고 json.RawMessage 로만 다룬다.

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

var localeFileOf = map[string]string{
	"personality": "personalityList",
	"skill":       "skillList",
	"passive":     "passiveList",
	"buff":        "bufList",
	"ego":         "egoList",
	"enemy":       "enemyList",
	"abnormality": "enemyList",
}

func folderOfKind(kind string) string {
	for _, dk := range dataKinds {
		if dk.kind == kind {
			return dk.folder
		}
	}
	return ""
}

type ImportResult struct {
	Written []ImportedFile `json:"written"`
}
type ImportedFile struct {
	Path  string   `json:"path"`
	Added []string `json:"added"`
}

func (ix *Index) find(kind, id string) *Entry {
	for _, e := range ix.Kinds[kind] {
		if e.ID == id {
			return e
		}
	}
	return nil
}

func (ws *Workspace) ImportEntry(mod, kind, id string, withRefs, withLocale bool, lang string) (*ImportResult, error) {
	ix, _ := ws.Index()
	if ix == nil {
		return nil, errors.New("색인이 아직 준비되지 않았어요")
	}
	if err := validModName(mod); err != nil {
		return nil, err
	}
	if st, err := os.Stat(filepath.Join(ws.ModsDir(), mod)); err != nil || !st.IsDir() {
		return nil, fmt.Errorf("모드 %q 가 없어요", mod)
	}
	if lang == "" {
		lang = "KR"
	}
	root := ix.find(kind, id)
	if root == nil || root.File == "" {
		return nil, fmt.Errorf("원작에 %s %s 가 없어요", kindLabel(kind), id)
	}
	type item struct {
		kind, id string
		raw      json.RawMessage
	}
	rootRaw, err := ws.VanillaEntry(root.File, root.Pos)
	if err != nil {
		return nil, err
	}
	todo := []item{{kind, id, rootRaw}}
	if withRefs {
		sources := []json.RawMessage{rootRaw}
		if kind == "personality" {
			if pp := ix.find("ppassive", id); pp != nil {
				if raw, err := ws.VanillaEntry(pp.File, pp.Pos); err == nil {
					todo = append(todo, item{"ppassive", id, raw})
					sources = append(sources, raw)
				}
			}
		}
		seen := map[string]bool{}
		for _, src := range sources {
			var v any
			json.Unmarshal(src, &v)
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
				case float64, string:
					if key == "id" {
						return
					}
					k := ix.KeyKind[key]
					if k != "skill" && k != "passive" {
						return
					}
					rid := idString(t)
					if seen[k+rid] {
						return
					}
					seen[k+rid] = true
					if e := ix.find(k, rid); e != nil && e.File != "" {
						if raw, err := ws.VanillaEntry(e.File, e.Pos); err == nil {
							todo = append(todo, item{k, rid, raw})
						}
					}
				}
			}
			walk("", v)
		}
	}

	byFolder := map[string][]json.RawMessage{}
	var folderOrder []string
	byLocale := map[string][]json.RawMessage{}
	var localeOrder []string
	for _, it := range todo {
		f := folderOfKind(it.kind)
		if _, ok := byFolder[f]; !ok {
			folderOrder = append(folderOrder, f)
		}
		byFolder[f] = append(byFolder[f], it.raw)
		if withLocale {
			if lf := localeFileOf[it.kind]; lf != "" {
				if raw := ws.localeEntry(lf, it.id); raw != nil {
					if _, ok := byLocale[lf]; !ok {
						localeOrder = append(localeOrder, lf)
					}
					byLocale[lf] = append(byLocale[lf], raw)
				}
			}
		}
	}
	res := &ImportResult{}
	for _, f := range folderOrder {
		rel := filepath.ToSlash(filepath.Join(mod, "custom_limbus_data", f, mod+".json"))
		added, err := ws.appendList(rel, "list", byFolder[f])
		if err != nil {
			return res, err
		}
		res.Written = append(res.Written, ImportedFile{rel, added})
	}
	for _, lf := range localeOrder {
		rel := filepath.ToSlash(filepath.Join(mod, "custom_limbus_locale", lang, lf, mod+".json"))
		added, err := ws.appendByID(rel, byLocale[lf])
		if err != nil {
			return res, err
		}
		res.Written = append(res.Written, ImportedFile{rel, added})
	}
	return res, nil
}

func rawID(raw json.RawMessage) string {
	var o struct {
		ID            any `json:"id"`
		PersonalityID any `json:"personalityID"`
	}
	json.Unmarshal(raw, &o)
	if o.ID != nil {
		return idString(o.ID)
	}
	return idString(o.PersonalityID)
}

// appendList 는 {"<key>": [...]} 파일 끝에 없는 id 만 붙인다. 다른 최상위 키는 지킨다.
func (ws *Workspace) appendList(rel, key string, items []json.RawMessage) ([]string, error) {
	p, err := ws.resolve(rel)
	if err != nil {
		return nil, err
	}
	top := map[string]json.RawMessage{}
	var keys []string
	if b, err := os.ReadFile(p); err == nil {
		b = bytes.TrimPrefix(b, []byte("\xef\xbb\xbf"))
		if json.Unmarshal(stripJSONC(b), &top) != nil {
			return nil, fmt.Errorf("%s 가 깨져 있어서 덧붙일 수 없어요 — 먼저 고쳐 주세요", rel)
		}
		keys = orderedKeys(stripJSONC(b))
	}
	var list []json.RawMessage
	if raw, ok := top[key]; ok {
		json.Unmarshal(raw, &list)
	}
	have := map[string]bool{}
	for _, it := range list {
		have[rawID(it)] = true
	}
	var added []string
	for _, it := range items {
		id := rawID(it)
		if have[id] {
			continue
		}
		have[id] = true
		list = append(list, it)
		added = append(added, id)
	}
	if len(added) == 0 {
		return nil, nil
	}
	var buf bytes.Buffer
	buf.WriteString("{\n")
	if len(keys) == 0 {
		keys = []string{key}
	}
	found := false
	for _, k := range keys {
		if k == key {
			found = true
		}
	}
	if !found {
		keys = append(keys, key)
	}
	for i, k := range keys {
		kb, _ := json.Marshal(k)
		buf.WriteString("  ")
		buf.Write(kb)
		buf.WriteString(": ")
		if k == key {
			buf.WriteString("[\n")
			for j, it := range list {
				var ind bytes.Buffer
				if json.Indent(&ind, it, "    ", "  ") != nil {
					ind.Reset()
					ind.Write(it)
				}
				buf.WriteString("    ")
				buf.Write(ind.Bytes())
				if j < len(list)-1 {
					buf.WriteString(",")
				}
				buf.WriteString("\n")
			}
			buf.WriteString("  ]")
		} else {
			var ind bytes.Buffer
			json.Indent(&ind, top[k], "  ", "  ")
			buf.Write(ind.Bytes())
		}
		if i < len(keys)-1 {
			buf.WriteString(",")
		}
		buf.WriteString("\n")
	}
	buf.WriteString("}\n")
	if _, err := os.Stat(p); err == nil {
		ws.backup(p)
	}
	return added, writeFileAtomic(p, buf.Bytes())
}

// appendByID 는 custom_limbus_locale 파일에 덧붙인다. Lethe 는 {"<ID>": {...}} 처럼 맨 위 키를 ID 로 읽고
// {"dataList": [...]} 는 못 읽는다 (Lethe.Patches.Data.LoadCustomLocale). 예전에 dataList 로 쓴 파일은 이 모양으로 바꿔 쓴다.
func (ws *Workspace) appendByID(rel string, items []json.RawMessage) ([]string, error) {
	p, err := ws.resolve(rel)
	if err != nil {
		return nil, err
	}
	top := map[string]json.RawMessage{}
	var keys []string
	migrated := false
	if b, err := os.ReadFile(p); err == nil {
		b = bytes.TrimPrefix(b, []byte("\xef\xbb\xbf"))
		if json.Unmarshal(stripJSONC(b), &top) != nil {
			return nil, fmt.Errorf("%s 가 깨져 있어서 덧붙일 수 없어요 — 먼저 고쳐 주세요", rel)
		}
		keys = orderedKeys(stripJSONC(b))
		if raw, ok := top["dataList"]; ok {
			var list []json.RawMessage
			json.Unmarshal(raw, &list)
			delete(top, "dataList")
			var ks []string
			for _, k := range keys {
				if k != "dataList" {
					ks = append(ks, k)
				}
			}
			keys = ks
			for _, it := range list {
				if id := rawID(it); id != "" {
					if _, ok := top[id]; !ok {
						keys = append(keys, id)
					}
					top[id] = it
				}
			}
			migrated = true
		}
	}
	var added []string
	for _, it := range items {
		id := rawID(it)
		if id == "" {
			continue
		}
		if _, ok := top[id]; ok {
			continue
		}
		top[id] = it
		keys = append(keys, id)
		added = append(added, id)
	}
	if len(added) == 0 && !migrated {
		return nil, nil
	}
	var buf bytes.Buffer
	buf.WriteString("{\n")
	for i, k := range keys {
		kb, _ := json.Marshal(k)
		buf.WriteString("  ")
		buf.Write(kb)
		buf.WriteString(": ")
		var ind bytes.Buffer
		if json.Indent(&ind, top[k], "  ", "  ") != nil {
			ind.Reset()
			ind.Write(top[k])
		}
		buf.Write(ind.Bytes())
		if i < len(keys)-1 {
			buf.WriteString(",")
		}
		buf.WriteString("\n")
	}
	buf.WriteString("}\n")
	if _, err := os.Stat(p); err == nil {
		ws.backup(p)
	}
	return added, writeFileAtomic(p, buf.Bytes())
}

// orderedKeys 는 최상위 객체의 키 순서
func orderedKeys(b []byte) []string {
	dec := json.NewDecoder(bytes.NewReader(b))
	if t, err := dec.Token(); err != nil || t != json.Delim('{') {
		return nil
	}
	var keys []string
	for dec.More() {
		t, err := dec.Token()
		if err != nil {
			return keys
		}
		k, _ := t.(string)
		keys = append(keys, k)
		var skip json.RawMessage
		if dec.Decode(&skip) != nil {
			return keys
		}
	}
	return keys
}

// localeEntry 는 덤프 KR 로케일에서 id 항목 원문
func (ws *Workspace) localeEntry(file, id string) json.RawMessage {
	b, err := os.ReadFile(filepath.Join(ws.DumpDir(), "limbus_locale", "KR", file+".json"))
	if err != nil {
		return nil
	}
	var asList struct {
		DataList []json.RawMessage `json:"dataList"`
	}
	if json.Unmarshal(b, &asList) == nil && asList.DataList != nil {
		for _, e := range asList.DataList {
			if rawID(e) == id {
				return e
			}
		}
		return nil
	}
	var asMap map[string]json.RawMessage
	if json.Unmarshal(b, &asMap) == nil {
		return asMap[id]
	}
	return nil
}
