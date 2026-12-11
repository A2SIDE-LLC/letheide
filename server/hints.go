package main

// 코드 추천용 통계: 원작 데이터에서 "이 자리 다음엔 보통 어떤 키가 오나",
// "이 키엔 보통 어떤 값을 쓰나", "이런 항목은 보통 이렇게 생겼다" 를 뽑는다.
// 경로는 객체 키를 / 로 이은 것이고 배열은 건너뛴다 (예: /list/skillData).

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"sync"
)

type Hints struct {
	Objects  map[string]int                `json:"objects"`  // 경로별 객체 수
	Next     map[string]map[string][]Count `json:"next"`     // 경로 → 앞 키("" = 처음) → 다음 키
	Values   map[string][]Count            `json:"values"`   // 경로/키 → 자주 쓴 값 (JSON 그대로)
	Kinds    map[string]string             `json:"kinds"`    // 경로/키 → object | array | scalar
	Examples map[string][]json.RawMessage  `json:"examples"` // 경로 → 대표 항목
	keyCount map[string]map[string]int
	next     map[string]map[string]map[string]int
	vals     map[string]map[string]int
	kinds    map[string]map[string]int
	sigs     map[string]map[string]*sigExample
}

type Count struct {
	V string `json:"v"`
	N int    `json:"n"`
}

type sigExample struct {
	n   int
	raw []byte
}

func newHints() *Hints {
	return &Hints{
		keyCount: map[string]map[string]int{},
		next:     map[string]map[string]map[string]int{},
		vals:     map[string]map[string]int{},
		kinds:    map[string]map[string]int{},
		sigs:     map[string]map[string]*sigExample{},
		Objects:  map[string]int{},
	}
}

func bump(m map[string]map[string]int, a, b string) {
	x := m[a]
	if x == nil {
		x = map[string]int{}
		m[a] = x
	}
	x[b]++
}

func (h *Hints) walk(raw []byte, path string) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 {
		return
	}
	switch raw[0] {
	case '{':
		h.object(raw, path)
	case '[':
		dec := json.NewDecoder(bytes.NewReader(raw))
		if _, err := dec.Token(); err != nil {
			return
		}
		for dec.More() {
			var v json.RawMessage
			if dec.Decode(&v) != nil {
				return
			}
			h.walk(v, path)
		}
	}
}

func (h *Hints) object(raw []byte, path string) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	if _, err := dec.Token(); err != nil {
		return
	}
	h.Objects[path]++
	prev := ""
	var keys []string
	for dec.More() {
		t, err := dec.Token()
		if err != nil {
			return
		}
		k, _ := t.(string)
		var v json.RawMessage
		if dec.Decode(&v) != nil {
			return
		}
		keys = append(keys, k)
		if h.next[path] == nil {
			h.next[path] = map[string]map[string]int{}
		}
		bump(h.next[path], prev, k)
		prev = k
		kp := path + "/" + k
		v = bytes.TrimSpace(v)
		switch {
		case len(v) > 0 && v[0] == '{':
			bump(h.kinds, kp, "object")
		case len(v) > 0 && v[0] == '[':
			bump(h.kinds, kp, "array")
		default:
			bump(h.kinds, kp, scalarKind(v))
			if len(v) <= 60 {
				bump(h.vals, kp, string(v))
			}
		}
		h.walk(v, kp)
	}
	// 같은 키 묶음끼리 모아 가장 짧은 것을 대표로
	sig := ""
	for _, k := range keys {
		sig += k + ","
	}
	if h.sigs[path] == nil {
		h.sigs[path] = map[string]*sigExample{}
	}
	s := h.sigs[path][sig]
	if s == nil {
		s = &sigExample{}
		h.sigs[path][sig] = s
	}
	s.n++
	if len(raw) <= 6000 && (s.raw == nil || len(raw) < len(s.raw)) {
		s.raw = append([]byte(nil), raw...)
	}
}

func scalarKind(v []byte) string {
	if len(v) == 0 {
		return "null"
	}
	switch v[0] {
	case '"':
		return "string"
	case 't', 'f':
		return "bool"
	case 'n':
		return "null"
	}
	return "number"
}

func top(m map[string]int, n int) []Count {
	out := make([]Count, 0, len(m))
	for v, c := range m {
		out = append(out, Count{v, c})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].N != out[j].N {
			return out[i].N > out[j].N
		}
		return out[i].V < out[j].V
	})
	if len(out) > n {
		out = out[:n]
	}
	return out
}

func (h *Hints) finish() {
	h.Next = map[string]map[string][]Count{}
	for p, m := range h.next {
		h.Next[p] = map[string][]Count{}
		for prev, ks := range m {
			h.Next[p][prev] = top(ks, 6)
		}
	}
	h.Values = map[string][]Count{}
	for kp, m := range h.vals {
		// 거의 다 다른 값(ID·이름 같은 것)은 추천할 의미가 없다
		if len(m) > 40 && len(m)*2 > sum(m) {
			continue
		}
		h.Values[kp] = top(m, 16)
	}
	h.Kinds = map[string]string{}
	for kp, m := range h.kinds {
		h.Kinds[kp] = top(m, 1)[0].V
	}
	h.Examples = map[string][]json.RawMessage{}
	for p, m := range h.sigs {
		if p == "" { // 파일 통째는 추천하지 않는다
			continue
		}
		type ex struct {
			n   int
			raw []byte
		}
		var xs []ex
		for _, s := range m {
			if s.raw != nil && s.n >= 1 {
				xs = append(xs, ex{s.n, s.raw})
			}
		}
		sort.Slice(xs, func(i, j int) bool { return xs[i].n > xs[j].n })
		if len(xs) > 3 {
			xs = xs[:3]
		}
		for _, x := range xs {
			var b bytes.Buffer
			if json.Compact(&b, x.raw) == nil {
				h.Examples[p] = append(h.Examples[p], b.Bytes())
			}
		}
	}
	h.keyCount, h.next, h.vals, h.kinds, h.sigs = nil, nil, nil, nil, nil
}

func sum(m map[string]int) int {
	n := 0
	for _, c := range m {
		n += c
	}
	return n
}

var hintsCache sync.Map

// Hints 는 limbus_data/<folder> 원작 파일 전체에서 통계를 낸다. 덤프마다 한 번만 계산한다.
func (ws *Workspace) Hints(folder string) (*Hints, error) {
	ck := ws.DumpDir() + "|" + folder
	if v, ok := hintsCache.Load(ck); ok {
		return v.(*Hints), nil
	}
	p, err := ws.resolveDump(filepath.Join("limbus_data", folder))
	if err != nil {
		return nil, err
	}
	files, _ := filepath.Glob(filepath.Join(p, "*.json"))
	if len(files) == 0 {
		return nil, fmt.Errorf("원작 데이터에 %s 폴더가 없어요", folder)
	}
	h := newHints()
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			continue
		}
		h.walk(b, "")
	}
	h.finish()
	hintsCache.Store(ck, h)
	return h, nil
}

func registerHintsAPI(mux *http.ServeMux, pick pickWS) {
	mux.HandleFunc("GET /api/hints", func(w http.ResponseWriter, r *http.Request) {
		ws, err := pick(r)
		if err != nil {
			writeErr(w, 401, err)
			return
		}
		h, err := ws.Hints(r.URL.Query().Get("folder"))
		if err != nil {
			writeErr(w, 404, err)
			return
		}
		writeJSON(w, h)
	})
}
