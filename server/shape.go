package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"sync"
)

// shapeNode 는 원작 데이터에서 본 값들의 모양을 모은다.
type shapeNode struct {
	types map[string]int
	props map[string]*shapeNode
	items *shapeNode
	seen  int
}

func newShape() *shapeNode { return &shapeNode{types: map[string]int{}} }

func (s *shapeNode) add(v any) {
	s.seen++
	switch t := v.(type) {
	case map[string]any:
		s.types["object"]++
		if s.props == nil {
			s.props = map[string]*shapeNode{}
		}
		for k, c := range t {
			p := s.props[k]
			if p == nil {
				p = newShape()
				s.props[k] = p
			}
			p.add(c)
		}
	case []any:
		s.types["array"]++
		if s.items == nil {
			s.items = newShape()
		}
		for _, c := range t {
			s.items.add(c)
		}
	case string:
		s.types["string"]++
	case float64:
		if t == float64(int64(t)) {
			s.types["integer"]++
		} else {
			s.types["number"]++
		}
	case bool:
		s.types["boolean"]++
	case nil:
		s.types["null"]++
	}
}

func (s *shapeNode) schema(ix *Index, key string, depth int) map[string]any {
	out := map[string]any{}
	types := []string{}
	for t := range s.types {
		types = append(types, t)
	}
	// integer 와 number 가 섞이면 number 로
	has := map[string]bool{}
	for _, t := range types {
		has[t] = true
	}
	if has["integer"] && has["number"] {
		delete(has, "integer")
	}
	types = types[:0]
	for t := range has {
		types = append(types, t)
	}
	sort.Strings(types)
	if len(types) == 1 {
		out["type"] = types[0]
	} else if len(types) > 1 {
		out["type"] = types
	}
	if ix != nil && key != "" {
		if k, ok := ix.KeyKind[key]; ok {
			out["description"] = fmt.Sprintf("%s ID — Ctrl+Space 로 고르기", kindLabel(k))
		}
	}
	if depth > 8 {
		return out
	}
	if s.props != nil {
		props := map[string]any{}
		for k, p := range s.props {
			ps := p.schema(ix, k, depth+1)
			if d, ok := ps["description"].(string); ok {
				ps["description"] = fmt.Sprintf("%s  (원작 %d곳)", d, p.seen)
			} else {
				ps["description"] = fmt.Sprintf("원작 %d곳에서 쓰임", p.seen)
			}
			props[k] = ps
		}
		out["properties"] = props
	}
	if s.items != nil && s.items.seen > 0 {
		out["items"] = s.items.schema(ix, key, depth+1)
	}
	return out
}

var shapeCache sync.Map

func (ws *Workspace) Shape(folder string) (map[string]any, error) {
	if v, ok := shapeCache.Load(ws.DumpDir() + "|" + folder); ok {
		return v.(map[string]any), nil
	}
	p, err := ws.resolveDump(filepath.Join("limbus_data", folder))
	if err != nil {
		return nil, err
	}
	files, _ := filepath.Glob(filepath.Join(p, "*.json"))
	item := newShape()
	n := 0
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			continue
		}
		var top struct {
			List []any `json:"list"`
		}
		if json.Unmarshal(b, &top) != nil {
			continue
		}
		for _, it := range top.List {
			item.add(it)
			n++
			if n > 6000 {
				break
			}
		}
	}
	ix, _ := ws.Index()
	sch := map[string]any{
		"type":  "object",
		"title": folder + " (원작 데이터에서 추론한 모양)",
		"properties": map[string]any{
			"list": map[string]any{
				"type":        "array",
				"description": "항목 목록. id 가 원작과 같으면 덮어쓰고, 새 id 면 추가돼요",
				"items":       item.schema(ix, "", 0),
			},
		},
	}
	if ix != nil {
		shapeCache.Store(ws.DumpDir()+"|"+folder, sch)
	}
	return sch, nil
}

func registerShapeAPI(mux *http.ServeMux, pick pickWS) {
	mux.HandleFunc("GET /api/shape", func(w http.ResponseWriter, r *http.Request) {
		ws, err := pick(r)
		if err != nil {
			writeErr(w, 401, err)
			return
		}
		s, err := ws.Shape(r.URL.Query().Get("folder"))
		if err != nil {
			writeErr(w, 404, err)
			return
		}
		writeJSON(w, s)
	})
}
