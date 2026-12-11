// 게임 없이 번들 훑기 · 객체 열기 · 타입트리 JSON 덤프 · glb 내보내기.
// 번들 토큰(id)은 주소록 번들 이름(…bundle) 또는 직접 연 파일의 "file:…" 토큰이다.
package main

import (
	"bytes"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"letheide-link/unityfs"
)

var (
	offFilesMu sync.Mutex
	offFiles   = map[string]string{} // "file:…" 토큰 → 경로
	offAllCat  string                // 모든 번들 머리를 등록한 주소록 (다른 번들 참조용)
	offAllMod  time.Time
)

// 번들 사람 이름: 내려받는 주소(internalId)의 마지막 조각
func bundleDisplayName(b catBundle) string {
	s := b.ID
	if i := strings.LastIndexAny(s, `/\`); i >= 0 {
		s = s[i+1:]
	}
	if s == "" {
		s = b.Key
	}
	return s
}

func streamingAA(streamingDir string) string {
	if st, err := os.Stat(filepath.Join(streamingDir, "aa")); err == nil && st.IsDir() {
		return filepath.Join(streamingDir, "aa")
	}
	return streamingDir
}

// offlineBundles 는 주소록 번들 전부 + StreamingAssets 번들 + 직접 연 파일 (파일은 열지 않고 stat 만)
func offlineBundles(cat, cacheRoot, streamingDir string) []byte {
	type ent struct {
		Name   string `json:"name"`
		ID     string `json:"id"`
		Size   int64  `json:"size"`
		Have   bool   `json:"have"`
		Assets int    `json:"assets"`
	}
	out := []ent{}
	seen := map[string]bool{}
	var warn string
	if cat != "" {
		bs, err := catalogBundles(cat)
		if err != nil {
			warn = err.Error()
		}
		for _, b := range bs {
			e := ent{Name: bundleDisplayName(b.catBundle), ID: b.Key, Assets: b.Assets}
			if p := bundleFile(b.catBundle, cacheRoot, streamingDir); p != "" {
				if st, err := os.Stat(p); err == nil {
					e.Size, e.Have = st.Size(), true
				}
			}
			seen[e.Name] = true
			out = append(out, e)
		}
	} else {
		warn = "게임 주소록 파일(catalog_S1.bin)을 못 찾았어요 — 게임 폴더 번들만 보여요"
	}
	if streamingDir != "" {
		m, _ := filepath.Glob(filepath.Join(streamingAA(streamingDir), "*", "*.bundle"))
		for _, p := range m {
			if n := filepath.Base(p); !seen[n] {
				st, _ := os.Stat(p)
				e := ent{Name: n, ID: n, Have: st != nil}
				if st != nil {
					e.Size = st.Size()
				}
				seen[n] = true
				out = append(out, e)
			}
		}
	}
	offFilesMu.Lock()
	for tok, p := range offFiles {
		e := ent{Name: filepath.Base(p), ID: tok}
		if st, err := os.Stat(p); err == nil {
			e.Size, e.Have = st.Size(), true
		}
		out = append(out, e)
	}
	offFilesMu.Unlock()
	res := map[string]any{"bundles": out, "offline": true}
	if warn != "" {
		res["warn"] = warn
	}
	b, _ := json.Marshal(res)
	return b
}

// offlineOpenFile 은 아무 UnityFS 파일을 등록한다 (offlineBundle · offlineObject 에 토큰으로)
func offlineOpenFile(path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	f, err := os.Open(abs)
	if err != nil {
		return "", fmt.Errorf("파일을 못 열었어요: %v", err)
	}
	head := make([]byte, 8)
	_, err = f.Read(head)
	f.Close()
	if err != nil || string(head) != "UnityFS\x00" {
		return "", errors.New("유니티 번들(UnityFS) 파일이 아니에요")
	}
	h := sha1.Sum([]byte(abs))
	tok := "file:" + hex.EncodeToString(h[:8])
	offFilesMu.Lock()
	offFiles[tok] = abs
	offFilesMu.Unlock()
	return tok, nil
}

// resolveBundle 은 토큰 → 파일 경로 · 이름
func resolveBundle(cat, cacheRoot, streamingDir, id string) (string, string, error) {
	offFilesMu.Lock()
	p, ok := offFiles[id]
	offFilesMu.Unlock()
	if ok {
		return p, filepath.Base(p), nil
	}
	if strings.HasPrefix(id, "file:") {
		return "", "", errors.New("직접 연 파일 목록이 지워졌어요 — 다시 열어 주세요")
	}
	if cat != "" {
		bs, _ := catalogBundles(cat)
		i := sort.Search(len(bs), func(i int) bool { return bs[i].Key >= id })
		if i < len(bs) && bs[i].Key == id {
			if p := bundleFile(bs[i].catBundle, cacheRoot, streamingDir); p != "" {
				return p, bundleDisplayName(bs[i].catBundle), nil
			}
			return "", "", errors.New("이 번들을 아직 내려받지 않았어요 — 게임에서 한 번 보면 생겨요")
		}
	}
	if streamingDir != "" && !strings.ContainsAny(id, `/\`) && !strings.Contains(id, "..") {
		if m, _ := filepath.Glob(filepath.Join(streamingAA(streamingDir), "*", id)); len(m) > 0 {
			return m[0], id, nil
		}
	}
	return "", "", errors.New("그런 번들이 없어요")
}

// registerAll 은 주소록 번들 머리를 전부 등록한다 (다른 번들을 가리키는 참조 · 스크립트 이름용, 머리만이라 가볍다)
func registerAll(cat, cacheRoot, streamingDir string) {
	// 유니티 내장 자원 (Quad · Plane 같은 기본 메시, 기본 셰이더)
	if streamingDir != "" {
		res := filepath.Join(filepath.Dir(streamingDir), "Resources")
		for _, n := range []string{"unity default resources", "unity_builtin_extra"} {
			if p := filepath.Join(res, n); fileExists(p) {
				offEnv.AddLoose(p)
			}
		}
	}
	if cat == "" {
		return
	}
	st, err := os.Stat(cat)
	if err != nil || (offAllCat == cat && !st.ModTime().After(offAllMod)) {
		return
	}
	bs, _ := catalogBundles(cat)
	for _, b := range bs {
		if p := bundleFile(b.catBundle, cacheRoot, streamingDir); p != "" {
			offEnv.AddBundle(p)
		}
	}
	offAllCat, offAllMod = cat, st.ModTime()
}

func offErr(msg string) []byte {
	b, _ := json.Marshal(map[string]any{"error": msg, "offline": true})
	return b
}

// offlineBundle 은 번들 안 객체 목록 (경로 있는 것 먼저, 20000개까지)
func offlineBundle(cat, cacheRoot, streamingDir, bundleID string) []byte {
	p, name, err := resolveBundle(cat, cacheRoot, streamingDir, bundleID)
	if err != nil {
		return offErr(err.Error())
	}
	offMu.Lock()
	defer offMu.Unlock()
	registerAll(cat, cacheRoot, streamingDir)
	if _, err := offEnv.AddBundle(p); err != nil {
		return offErr("번들을 못 읽었어요: " + err.Error())
	}
	files, err := offEnv.Files(p)
	if err != nil {
		return offErr("번들을 못 읽었어요: " + err.Error())
	}
	paths := map[*unityfs.ObjectInfo]string{}
	if ents, err := offEnv.Container(p); err == nil {
		for _, en := range ents {
			if _, ok := paths[en.Obj]; !ok {
				paths[en.Obj] = en.Path
			}
		}
	}
	type ent struct {
		PID  string `json:"pid"`
		File string `json:"file"`
		Type string `json:"type"`
		Name string `json:"name"`
		Path string `json:"path,omitempty"`
	}
	var out []ent
	total := 0
	for _, f := range files {
		total += len(f.Objects)
	}
	// 경로 있는 것부터 채워서 제한에 걸려도 목차 에셋은 남게
	order := make([]*unityfs.ObjectInfo, 0, total)
	for _, f := range files {
		for _, o := range f.Objects {
			if paths[o] != "" {
				order = append(order, o)
			}
		}
	}
	for _, f := range files {
		for _, o := range f.Objects {
			if paths[o] == "" {
				order = append(order, o)
			}
		}
	}
	for _, o := range order {
		if len(out) >= 20000 {
			break
		}
		t := o.TypeName()
		if t == "MonoBehaviour" {
			if n, _ := offEnv.ScriptClass(o, nil); n != "" {
				t = n
			}
		}
		out = append(out, ent{PID: strconv.FormatInt(o.PathID, 10), File: o.File.Name, Type: t, Name: offEnv.Name(o), Path: paths[o]})
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if (a.Path != "") != (b.Path != "") {
			return a.Path != ""
		}
		if a.Path != b.Path {
			return a.Path < b.Path
		}
		if a.Type != b.Type {
			return a.Type < b.Type
		}
		return a.Name < b.Name
	})
	res := map[string]any{"name": name, "objects": out, "total": total, "offline": true}
	if total > len(out) {
		res["warn"] = fmt.Sprintf("객체가 %d개라 앞 %d개만 보여요", total, len(out))
	}
	b, _ := json.Marshal(res)
	return b
}

// offlineObject 는 번들 안 객체 하나를 연다 (offlineLoad 와 같은 모양)
func offlineObject(cat, cacheRoot, streamingDir, dir, id, bundleID, file, pid string) []byte {
	res := map[string]any{"id": id, "offline": true}
	func() {
		defer func() {
			if r := recover(); r != nil {
				res["error"] = fmt.Sprintf("게임 없이 여는 중에 문제가 생겼어요 (%v)", r)
			}
		}()
		p, _, err := resolveBundle(cat, cacheRoot, streamingDir, bundleID)
		if err != nil {
			res["error"] = err.Error()
			return
		}
		n, err := strconv.ParseInt(pid, 10, 64)
		if err != nil {
			res["error"] = "객체 번호가 이상해요"
			return
		}
		offMu.Lock()
		defer offMu.Unlock()
		registerAll(cat, cacheRoot, streamingDir)
		files, err := offEnv.Files(p)
		if err != nil {
			res["error"] = "번들을 못 읽었어요: " + err.Error()
			return
		}
		var o *unityfs.ObjectInfo
		for _, f := range files {
			if file == "" || strings.EqualFold(f.Name, file) {
				if o = f.ByID[n]; o != nil {
					break
				}
			}
		}
		if o == nil {
			res["error"] = "번들 안에 그 객체가 없어요"
			return
		}
		if err := describeOffline(o, dir, id, res); err != nil {
			for _, k := range []string{"png", "size", "format", "pv"} {
				delete(res, k)
			}
			res["error"] = err.Error()
		}
		offlineExtras(o, dir, id, res)
	}()
	b, _ := json.Marshal(res)
	return b
}

// offlineExtras 는 타입트리 JSON 덤프와 (메시가 있으면) glb 를 dir 에 쓴다
func offlineExtras(o *unityfs.ObjectInfo, dir, id string, res map[string]any) {
	if err := writeDump(o, dir, id, res); err != nil {
		res["dumpError"] = err.Error()
	}
	t := o.TypeName()
	if t != "Mesh" && t != "GameObject" {
		return
	}
	var b []byte
	var st unityfs.GLBStats
	var err error
	if t == "Mesh" {
		b, st, err = offEnv.ExportMesh(o)
	} else {
		root, herr := offEnv.Hierarchy(o, 2000)
		if herr != nil {
			return
		}
		has := false
		root.Walk(func(n *unityfs.GONode) bool {
			for _, c := range n.Comps {
				if c.Type == "MeshFilter" || c.Type == "SkinnedMeshRenderer" {
					has = true
				}
			}
			return !has
		})
		if !has {
			return
		}
		b, st, err = offEnv.ExportGameObject(root)
	}
	if err != nil {
		res["glbError"] = "glb 를 못 만들었어요: " + err.Error()
		return
	}
	if err := writeFileAtomic(dir, id+".glb", b); err != nil {
		res["glbError"] = err.Error()
		return
	}
	res["glb"] = id + ".glb"
	res["glbInfo"] = st.String()
}

func writeFileAtomic(dir, name string, b []byte) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp := filepath.Join(dir, "tmp-"+name)
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmp, filepath.Join(dir, name)); err != nil {
		os.Remove(tmp)
		return err
	}
	return nil
}

// ── 타입트리 JSON 덤프 (필드 순서 그대로)

const dumpLimit = 20 << 20

type dumper struct {
	e      *unityfs.Env
	b      bytes.Buffer
	arrCap int // 0 = 다
	over   bool
}

func (d *dumper) str(s string) {
	j, _ := json.Marshal(s)
	d.b.Write(j)
}

func (d *dumper) value(f *unityfs.SerializedFile, n *unityfs.TypeNode, v any) {
	if d.b.Len() > dumpLimit {
		d.over = true
		return
	}
	if n != nil && strings.HasPrefix(n.Type, "PPtr<") {
		m := unityfs.Map(v)
		d.b.WriteString(`{"pptr":`)
		d.str(d.e.Format(f, n, v, 200))
		fmt.Fprintf(&d.b, `,"file":%d,"pid":"%d"}`, unityfs.Int(m["m_FileID"]), unityfs.Int(m["m_PathID"]))
		return
	}
	switch x := v.(type) {
	case nil:
		d.b.WriteString("null")
	case bool:
		d.b.WriteString(strconv.FormatBool(x))
	case int64:
		d.b.WriteString(strconv.FormatInt(x, 10))
	case float64:
		if math.IsNaN(x) || math.IsInf(x, 0) {
			d.str(strconv.FormatFloat(x, 'g', -1, 64))
			return
		}
		bits := 32
		if n != nil && n.Type == "double" {
			bits = 64
		}
		d.b.WriteString(strconv.FormatFloat(x, 'g', -1, bits))
	case string:
		if len(x) > 65536 {
			d.str(fmt.Sprintf("<%d바이트 글>", len(x)))
			return
		}
		d.str(x)
	case []byte:
		if len(x) > 256 {
			d.str(fmt.Sprintf("<%d바이트>", len(x)))
			return
		}
		d.b.WriteByte('[')
		for i, c := range x {
			if i > 0 {
				d.b.WriteByte(',')
			}
			d.b.WriteString(strconv.Itoa(int(c)))
		}
		d.b.WriteByte(']')
	case [][2]any:
		var kn, vn *unityfs.TypeNode
		if n != nil && len(n.Children) > 0 && len(n.Children[0].Children) > 1 {
			if p := n.Children[0].Children[1]; len(p.Children) > 1 {
				kn, vn = p.Children[0], p.Children[1]
			}
		}
		d.b.WriteByte('[')
		for i, p := range x {
			if d.arrCap > 0 && i >= d.arrCap {
				d.b.WriteByte(',')
				d.str(fmt.Sprintf("<%d쌍 중 앞 %d쌍>", len(x), d.arrCap))
				break
			}
			if i > 0 {
				d.b.WriteByte(',')
			}
			d.b.WriteByte('[')
			d.value(f, kn, p[0])
			d.b.WriteByte(',')
			d.value(f, vn, p[1])
			d.b.WriteByte(']')
		}
		d.b.WriteByte(']')
	case []any:
		var el *unityfs.TypeNode
		if n != nil && len(n.Children) > 0 && len(n.Children[0].Children) > 1 {
			el = n.Children[0].Children[1]
		}
		d.b.WriteByte('[')
		for i, it := range x {
			if d.arrCap > 0 && i >= d.arrCap {
				d.b.WriteByte(',')
				d.str(fmt.Sprintf("<%d개 중 앞 %d개>", len(x), d.arrCap))
				break
			}
			if i > 0 {
				d.b.WriteByte(',')
			}
			d.value(f, el, it)
		}
		d.b.WriteByte(']')
	case map[string]any:
		var names []string
		var nodes []*unityfs.TypeNode
		if n != nil && len(n.Children) > 0 {
			for _, c := range n.Children {
				if _, ok := x[c.Name]; ok {
					names = append(names, c.Name)
					nodes = append(nodes, c)
				}
			}
		} else {
			for k := range x {
				names = append(names, k)
			}
			sort.Strings(names)
		}
		d.b.WriteByte('{')
		for i, k := range names {
			if i > 0 {
				d.b.WriteByte(',')
			}
			d.str(k)
			d.b.WriteByte(':')
			var cn *unityfs.TypeNode
			if nodes != nil {
				cn = nodes[i]
			}
			d.value(f, cn, x[k])
		}
		d.b.WriteByte('}')
	default:
		d.str(fmt.Sprint(v))
	}
}

// fields 는 객체 맨 위 필드들 (타입트리 순서)
func (d *dumper) fields(o *unityfs.ObjectInfo, m map[string]any) {
	var root *unityfs.TypeNode
	if t := o.Type(); t != nil {
		root = t.Root
	}
	d.value(o.File, root, m)
}

func (d *dumper) dump(o *unityfs.ObjectInfo) error {
	t := o.TypeName()
	d.b.WriteString(`{"type":`)
	if t == "GameObject" {
		root, err := d.e.Hierarchy(o, 2000)
		if err != nil {
			return err
		}
		d.str("UnityEngine.GameObject")
		d.b.WriteString(`,"name":`)
		d.str(root.Name)
		d.b.WriteString(`,"components":{`)
		first := true
		used := map[string]int{}
		root.Walk(func(n *unityfs.GONode) bool {
			list := n.Comps
			if n.Tr != nil {
				list = append([]unityfs.Comp{{Type: n.Tr.TypeName(), Obj: n.Tr, Data: n.TrData}}, list...)
			}
			for _, c := range list {
				if c.Obj == nil || c.Data == nil {
					continue
				}
				key := n.Path + "|" + c.Type
				if used[key]++; used[key] > 1 {
					key += "#" + strconv.Itoa(used[key])
				}
				if !first {
					d.b.WriteByte(',')
				}
				first = false
				d.str(key)
				d.b.WriteByte(':')
				d.fields(c.Obj, c.Data)
				if d.over {
					return false
				}
			}
			return true
		})
		d.b.WriteString("}}")
		return nil
	}
	m, err := o.Read()
	if m == nil && err != nil {
		return err
	}
	d.str(fullType(d.e, o, m))
	d.b.WriteString(`,"name":`)
	d.str(unityfs.Str(m["m_Name"]))
	d.b.WriteString(`,"fields":`)
	d.fields(o, m)
	d.b.WriteByte('}')
	return nil
}

// writeDump 는 객체 타입트리 전체를 <id>.json 으로 (20MB 넘으면 배열을 줄여 다시)
func writeDump(o *unityfs.ObjectInfo, dir, id string, res map[string]any) error {
	for _, cap := range []int{0, 200, 20} {
		d := &dumper{e: offEnv, arrCap: cap}
		if err := d.dump(o); err != nil {
			return fmt.Errorf("덤프를 못 만들었어요: %v", err)
		}
		if d.over || d.b.Len() > dumpLimit {
			continue
		}
		if !json.Valid(d.b.Bytes()) {
			return errors.New("덤프 JSON 이 깨졌어요")
		}
		if err := writeFileAtomic(dir, id+".json", d.b.Bytes()); err != nil {
			return err
		}
		res["dump"] = id + ".json"
		if cap > 0 {
			res["dumpInfo"] = fmt.Sprintf("너무 커서 배열은 앞 %d개씩만 넣었어요", cap)
		}
		return nil
	}
	return errors.New("덤프가 20MB 를 넘어요")
}

func fileExists(p string) bool {
	st, err := os.Stat(p)
	return err == nil && !st.IsDir()
}
