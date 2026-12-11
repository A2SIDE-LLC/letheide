package unityfs

import (
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
)

// 프리팹 트리 · 필드 값을 짧은 글로

type Comp struct {
	Type string
	Obj  *ObjectInfo
	Data map[string]any // 읽기 실패면 nil
}

type GONode struct {
	Name     string
	Path     string // Root/Child
	Comps    []Comp // Transform 은 뺀다
	Children []*GONode
	GO       *ObjectInfo
	Tr       *ObjectInfo    // Transform · RectTransform
	TrData   map[string]any // m_LocalPosition · m_LocalRotation · m_LocalScale
}

// CompType 은 컴포넌트 형식 이름 (MonoBehaviour 면 스크립트 클래스)
func (e *Env) CompType(o *ObjectInfo, m map[string]any) string {
	t := o.TypeName()
	if t == "MonoBehaviour" {
		if n, _ := e.ScriptClass(o, m); n != "" {
			return n
		}
	}
	return t
}

// Hierarchy 는 GameObject 아래 트리를 읽는다 (노드 max 개까지)
func (e *Env) Hierarchy(g *ObjectInfo, max int) (*GONode, error) {
	if g.TypeName() != "GameObject" {
		return nil, errors.New("GameObject 가 아니에요")
	}
	count := 0
	seen := map[*ObjectInfo]bool{}
	var walk func(g *ObjectInfo, parent string) *GONode
	walk = func(g *ObjectInfo, parent string) *GONode {
		count++
		seen[g] = true
		m, _ := g.Read()
		n := &GONode{Name: Str(m["m_Name"]), GO: g}
		n.Path = n.Name
		if parent != "" {
			n.Path = parent + "/" + n.Name
		}
		var tr map[string]any
		var trObj *ObjectInfo
		for _, c := range List(m["m_Component"]) {
			co, err := e.Resolve(g.File, Map(c)["component"])
			if err != nil {
				if !errors.Is(err, ErrNull) {
					n.Comps = append(n.Comps, Comp{Type: "(못 찾음)"})
				}
				continue
			}
			cm, _ := co.Read()
			if t := co.TypeName(); t == "Transform" || t == "RectTransform" {
				if tr == nil {
					tr, trObj = cm, co
				}
				continue
			}
			n.Comps = append(n.Comps, Comp{Type: e.CompType(co, cm), Obj: co, Data: cm})
		}
		if tr == nil {
			return n
		}
		n.Tr, n.TrData = trObj, tr
		for _, ch := range List(tr["m_Children"]) {
			if count >= max {
				break
			}
			to, err := e.Resolve(trObj.File, ch)
			if err != nil {
				continue
			}
			tm, err := to.ReadUntil("m_GameObject")
			if err != nil && tm == nil {
				continue
			}
			cg, err := e.Resolve(to.File, tm["m_GameObject"])
			if err != nil || seen[cg] {
				continue
			}
			n.Children = append(n.Children, walk(cg, n.Path))
		}
		return n
	}
	return walk(g, ""), nil
}

// TreeText 는 게임 플러그인과 같은 모양 ("이름  [컴포넌트, …]", 두 칸 들여쓰기)
func (n *GONode) TreeText(limit int) string {
	var sb strings.Builder
	var rec func(n *GONode, d int)
	rec = func(n *GONode, d int) {
		if sb.Len() > limit {
			return
		}
		sb.WriteString(strings.Repeat(" ", d*2))
		sb.WriteString(n.Name)
		if len(n.Comps) > 0 {
			ts := make([]string, len(n.Comps))
			for i, c := range n.Comps {
				ts[i] = c.Type
			}
			sb.WriteString("  [" + strings.Join(ts, ", ") + "]")
		}
		sb.WriteByte('\n')
		for _, c := range n.Children {
			rec(c, d+1)
		}
	}
	rec(n, 0)
	return sb.String()
}

// Walk 는 앞에서부터(부모 먼저) 노드를 돈다
func (n *GONode) Walk(f func(*GONode) bool) bool {
	if !f(n) {
		return false
	}
	for _, c := range n.Children {
		if !c.Walk(f) {
			return false
		}
	}
	return true
}

// ── 값 글로

// Field 는 맨 위 필드 하나
type Field struct {
	N, T, V string
}

// 보여 줄 필요 없는 필드
var skipFields = map[string]bool{
	"m_GameObject": true, "m_ObjectHideFlags": true, "m_CorrespondingSourceObject": true, "m_PrefabInstance": true,
	"m_PrefabAsset": true, "m_EditorHideFlags": true, "m_EditorClassIdentifier": true, "m_PrefabInternal": true, "m_PrefabParentObject": true,
}

// Fields 는 객체의 맨 위 필드들을 타입트리 순서대로 짧은 글로
func (e *Env) Fields(o *ObjectInfo, m map[string]any, maxFields, maxLen int) []Field {
	t := o.Type()
	if t == nil || t.Root == nil || m == nil {
		return nil
	}
	var out []Field
	for _, c := range t.Root.Children {
		if skipFields[c.Name] {
			continue
		}
		v, ok := m[c.Name]
		if !ok {
			break // ReadUntil · SerializeReference 에서 멈춘 곳
		}
		if len(out) >= maxFields {
			out = append(out, Field{N: "…", V: fmt.Sprintf("필드 %d개 더", len(t.Root.Children)-len(out))})
			break
		}
		out = append(out, Field{N: c.Name, T: cleanType(c.Type), V: e.Format(o.File, c, v, maxLen)})
	}
	return out
}

func cleanType(t string) string { return strings.ReplaceAll(t, "$", "") }

// Format 은 값 하나를 짧은 글로 (PPtr 는 대상 이름 · 형식)
func (e *Env) Format(f *SerializedFile, n *TypeNode, v any, maxLen int) string {
	s := e.format(f, n, v, 0)
	if r := []rune(s); len(r) > maxLen {
		s = string(r[:maxLen]) + "…"
	}
	return s
}

func fnum(v float64) string {
	return strconv.FormatFloat(v, 'g', 6, 32)
}

func (e *Env) format(f *SerializedFile, n *TypeNode, v any, depth int) string {
	if depth > 3 {
		return "…"
	}
	if n != nil && strings.HasPrefix(n.Type, "PPtr<") {
		o, err := e.Resolve(f, v)
		if errors.Is(err, ErrNull) {
			return "없음"
		}
		if err != nil {
			return "(다른 번들 · 못 찾음)"
		}
		name := e.Name(o)
		t := o.TypeName()
		if t == "MonoBehaviour" || t == "MonoScript" {
			if t == "MonoScript" {
				return name + " (스크립트)"
			}
			t = e.CompType(o, nil)
		}
		if name == "" {
			return t
		}
		return name + " (" + t + ")"
	}
	switch x := v.(type) {
	case nil:
		return "?"
	case bool:
		return strconv.FormatBool(x)
	case int64:
		return strconv.FormatInt(x, 10)
	case float64:
		return fnum(x)
	case string:
		return strconv.Quote(x)
	case []byte:
		return fmt.Sprintf("[%d바이트]", len(x))
	case [][2]any:
		return fmt.Sprintf("[%d쌍]", len(x))
	case []any:
		var el *TypeNode
		if n != nil && len(n.Children) > 0 && len(n.Children[0].Children) > 1 {
			el = n.Children[0].Children[1]
		}
		s := fmt.Sprintf("[%d개]", len(x))
		for i, it := range x {
			if i >= 3 {
				s += " …"
				break
			}
			if i == 0 {
				s += " "
			} else {
				s += ", "
			}
			s += e.format(f, el, it, depth+1)
		}
		return s
	case map[string]any:
		// 벡터 · 색은 (1, 2, 3)
		for _, ks := range [][]string{{"r", "g", "b", "a"}, {"x", "y", "z", "w"}, {"x", "y", "z"}, {"x", "y"}} {
			if len(x) == len(ks) {
				ok := true
				var parts []string
				for _, k := range ks {
					fv, isF := x[k].(float64)
					if !isF {
						if iv, isI := x[k].(int64); isI {
							fv, isF = float64(iv), true
						}
					}
					if !isF {
						ok = false
						break
					}
					parts = append(parts, fnum(fv))
				}
				if ok {
					return "(" + strings.Join(parts, ", ") + ")"
				}
			}
		}
		var names []string
		var nodes []*TypeNode
		if n != nil {
			for _, c := range n.Children {
				names = append(names, c.Name)
				nodes = append(nodes, c)
			}
		} else {
			for k := range x {
				names = append(names, k)
			}
			sort.Strings(names)
		}
		var parts []string
		for i, k := range names {
			if len(parts) >= 6 {
				parts = append(parts, "…")
				break
			}
			var cn *TypeNode
			if nodes != nil {
				cn = nodes[i]
			}
			parts = append(parts, k+": "+e.format(f, cn, x[k], depth+1))
		}
		return "{" + strings.Join(parts, ", ") + "}"
	}
	return fmt.Sprint(v)
}
