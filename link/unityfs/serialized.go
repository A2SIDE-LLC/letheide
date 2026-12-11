package unityfs

import (
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"strings"
)

// SerializedFile (에셋 파일, 판 22 이상 기준. 17~21 도 대체로 읽힘)

type TypeNode struct {
	Type, Name string
	Level      int
	ByteSize   int32
	MetaFlag   int32
	Children   []*TypeNode
}

func (n *TypeNode) align() bool { return n.MetaFlag&0x4000 != 0 }

// Child 는 이름으로 자식 노드를 찾는다
func (n *TypeNode) Child(name string) *TypeNode {
	for _, c := range n.Children {
		if c.Name == name {
			return c
		}
	}
	return nil
}

type SerializedType struct {
	ClassID     int32
	ScriptIndex int16
	ScriptID    [16]byte
	Root        *TypeNode
	ClassName   string // 참조 형식(SerializeReference)만
	Namespace   string
	AsmName     string
}

type External struct {
	GUID     [16]byte
	Type     int32
	PathName string
}

type ObjectInfo struct {
	PathID  int64
	Start   int64
	Size    uint32
	TypeIdx int32
	ClassID int32
	File    *SerializedFile
}

type SerializedFile struct {
	Name         string // 번들 안 이름 (CAB-…)
	Version      uint32
	UnityVersion string
	Platform     int32
	TypeTree     bool
	Types        []*SerializedType
	Objects      []*ObjectInfo
	ByID         map[int64]*ObjectInfo
	Externals    []External
	RefTypes     []*SerializedType
	Bundle       *Bundle
	Dir          string // 번들이 아닌 낱개 파일이면 그 폴더
	order        binary.ByteOrder
	dataOffset   int64
	data         []byte
}

type rd struct {
	b   []byte
	p   int
	o   binary.ByteOrder
	err error
}

var errShort = errors.New("파일이 짧아요")

func (r *rd) need(n int) bool {
	if r.err != nil {
		return false
	}
	if n < 0 || r.p+n > len(r.b) {
		r.err = errShort
		return false
	}
	return true
}
func (r *rd) u8() byte {
	if !r.need(1) {
		return 0
	}
	r.p++
	return r.b[r.p-1]
}
func (r *rd) u16() uint16 {
	if !r.need(2) {
		return 0
	}
	r.p += 2
	return r.o.Uint16(r.b[r.p-2:])
}
func (r *rd) u32() uint32 {
	if !r.need(4) {
		return 0
	}
	r.p += 4
	return r.o.Uint32(r.b[r.p-4:])
}
func (r *rd) u64() uint64 {
	if !r.need(8) {
		return 0
	}
	r.p += 8
	return r.o.Uint64(r.b[r.p-8:])
}
func (r *rd) i32() int32 { return int32(r.u32()) }
func (r *rd) bytes(n int) []byte {
	if !r.need(n) {
		return nil
	}
	r.p += n
	return r.b[r.p-n : r.p]
}
func (r *rd) cstr() string {
	if r.err != nil {
		return ""
	}
	i := r.p
	for i < len(r.b) && r.b[i] != 0 {
		i++
	}
	if i >= len(r.b) {
		r.err = errShort
		return ""
	}
	s := string(r.b[r.p:i])
	r.p = i + 1
	return s
}
func (r *rd) align(n int) { r.p = (r.p + n - 1) / n * n }

// ParseSerialized 는 SerializedFile 머리·목록을 읽는다 (data 는 파일 전체)
func ParseSerialized(name string, data []byte) (*SerializedFile, error) {
	r := &rd{b: data, o: binary.BigEndian}
	sf := &SerializedFile{Name: name, data: data, ByID: map[int64]*ObjectInfo{}}
	r.u32() // metadata size
	fsize := int64(r.u32())
	sf.Version = r.u32()
	sf.dataOffset = int64(r.u32())
	if sf.Version < 17 || sf.Version > 100 {
		return nil, fmt.Errorf("에셋 파일 판 %d 은 못 읽어요", sf.Version)
	}
	big := r.u8()
	r.bytes(3)
	if sf.Version >= 22 {
		r.u32()
		fsize = int64(r.u64())
		sf.dataOffset = int64(r.u64())
		r.u64()
	}
	_ = fsize
	if big == 0 {
		r.o = binary.LittleEndian
	}
	sf.order = r.o
	sf.UnityVersion = r.cstr()
	sf.Platform = r.i32()
	sf.TypeTree = r.u8() != 0
	n := r.i32()
	if n < 0 || n > 1<<16 {
		return nil, errors.New("형식 목록이 깨졌어요")
	}
	for i := int32(0); i < n && r.err == nil; i++ {
		sf.Types = append(sf.Types, sf.readType(r, false))
	}
	n = r.i32()
	if n < 0 || n > 1<<24 {
		return nil, errors.New("객체 목록이 깨졌어요")
	}
	for i := int32(0); i < n && r.err == nil; i++ {
		r.align(4)
		o := &ObjectInfo{File: sf}
		o.PathID = int64(r.u64())
		if sf.Version >= 22 {
			o.Start = int64(r.u64())
		} else {
			o.Start = int64(r.u32())
		}
		o.Size = r.u32()
		o.TypeIdx = r.i32()
		if o.TypeIdx >= 0 && int(o.TypeIdx) < len(sf.Types) {
			o.ClassID = sf.Types[o.TypeIdx].ClassID
		}
		sf.Objects = append(sf.Objects, o)
		sf.ByID[o.PathID] = o
	}
	n = r.i32() // 스크립트 목록
	for i := int32(0); i < n && r.err == nil; i++ {
		r.i32()
		r.align(4)
		r.u64()
	}
	n = r.i32()
	for i := int32(0); i < n && r.err == nil; i++ {
		var e External
		r.cstr()
		copy(e.GUID[:], r.bytes(16))
		e.Type = r.i32()
		e.PathName = r.cstr()
		sf.Externals = append(sf.Externals, e)
	}
	if sf.Version >= 20 {
		n = r.i32()
		for i := int32(0); i < n && r.err == nil; i++ {
			sf.RefTypes = append(sf.RefTypes, sf.readType(r, true))
		}
	}
	if r.err != nil {
		return nil, fmt.Errorf("에셋 파일 목록 읽기: %w", r.err)
	}
	return sf, nil
}

func (sf *SerializedFile) readType(r *rd, isRef bool) *SerializedType {
	t := &SerializedType{ScriptIndex: -1}
	t.ClassID = r.i32()
	r.u8() // stripped
	t.ScriptIndex = int16(r.u16())
	if (isRef && t.ScriptIndex >= 0) || t.ClassID == 114 {
		copy(t.ScriptID[:], r.bytes(16))
	}
	r.bytes(16) // old type hash
	if !sf.TypeTree {
		return t
	}
	nn := int(r.i32())
	sb := int(r.i32())
	if nn < 0 || nn > 1<<20 || sb < 0 {
		r.err = errors.New("타입트리가 깨졌어요")
		return t
	}
	nsz := 24
	if sf.Version >= 19 {
		nsz = 32
	}
	raw := r.bytes(nn * nsz)
	strs := r.bytes(sb)
	if r.err != nil {
		return t
	}
	str := func(off uint32) string {
		if off&0x80000000 != 0 {
			if s, ok := commonByOff[off&0x7fffffff]; ok {
				return s
			}
			return fmt.Sprintf("?%d", off&0x7fffffff)
		}
		if int(off) >= len(strs) {
			return "?"
		}
		e := int(off)
		for e < len(strs) && strs[e] != 0 {
			e++
		}
		return string(strs[off:e])
	}
	var stack []*TypeNode
	for i := 0; i < nn; i++ {
		b := raw[i*nsz:]
		nd := &TypeNode{
			Level:    int(b[2]),
			Type:     str(r.o.Uint32(b[4:])),
			Name:     str(r.o.Uint32(b[8:])),
			ByteSize: int32(r.o.Uint32(b[12:])),
			MetaFlag: int32(r.o.Uint32(b[20:])),
		}
		if i == 0 {
			t.Root = nd
			stack = []*TypeNode{nd}
			continue
		}
		for len(stack) > 0 && stack[len(stack)-1].Level >= nd.Level {
			stack = stack[:len(stack)-1]
		}
		if len(stack) == 0 {
			r.err = errors.New("타입트리가 깨졌어요")
			return t
		}
		p := stack[len(stack)-1]
		p.Children = append(p.Children, nd)
		stack = append(stack, nd)
	}
	if sf.Version >= 21 {
		if isRef {
			t.ClassName, t.Namespace, t.AsmName = r.cstr(), r.cstr(), r.cstr()
		} else {
			k := int(r.i32())
			r.bytes(k * 4)
		}
	}
	return t
}

// Type 은 객체의 형식 정보
func (o *ObjectInfo) Type() *SerializedType {
	if o.TypeIdx < 0 || int(o.TypeIdx) >= len(o.File.Types) {
		return nil
	}
	return o.File.Types[o.TypeIdx]
}

// TypeName 은 "Sprite" · "GameObject" 같은 유니티 형식 이름
func (o *ObjectInfo) TypeName() string {
	if t := o.Type(); t != nil && t.Root != nil {
		return t.Root.Type
	}
	if s, ok := classNames[o.ClassID]; ok {
		return s
	}
	return fmt.Sprintf("Class%d", o.ClassID)
}

func (o *ObjectInfo) raw() ([]byte, error) {
	s := o.File.dataOffset + o.Start
	if s < 0 || s+int64(o.Size) > int64(len(o.File.data)) {
		return nil, errors.New("객체가 파일 밖에 있어요")
	}
	return o.File.data[s : s+int64(o.Size)], nil
}

// Read 는 타입트리로 객체 전체를 읽는다
func (o *ObjectInfo) Read() (map[string]any, error) {
	return o.read(nil)
}

// ReadUntil 은 이름이 stop 인 맨 위 필드까지만 읽는다 (이름만 알고 싶을 때 — 큰 그림 데이터를 안 읽는다)
func (o *ObjectInfo) ReadUntil(stop string) (map[string]any, error) {
	return o.read(&stop)
}

func (o *ObjectInfo) read(stop *string) (m map[string]any, err error) {
	t := o.Type()
	if t == nil || t.Root == nil {
		return nil, errors.New("타입트리가 없는 객체예요")
	}
	b, err := o.raw()
	if err != nil {
		return nil, err
	}
	tr := &treeReader{rd: rd{b: b, o: o.File.order}}
	defer func() {
		if x := recover(); x != nil {
			if m == nil {
				err = fmt.Errorf("객체 읽기 실패: %v", x)
			}
		}
	}()
	m = map[string]any{}
	for _, c := range t.Root.Children {
		m[c.Name] = tr.node(c)
		if tr.err != nil {
			return m, fmt.Errorf("객체 읽기: %w", tr.err)
		}
		if stop != nil && c.Name == *stop {
			break
		}
	}
	return m, nil
}

type treeReader struct {
	rd
	stopped bool
}

// ByteArray 는 UInt8 배열 등 바이트 배열 값
func isByteType(t string) bool { return t == "UInt8" || t == "SInt8" || t == "char" }

func (r *treeReader) prim(t string) (any, bool) {
	switch t {
	case "SInt8":
		return int64(int8(r.u8())), true
	case "UInt8", "char":
		return int64(r.u8()), true
	case "short", "SInt16":
		return int64(int16(r.u16())), true
	case "UInt16", "unsigned short":
		return int64(r.u16()), true
	case "int", "SInt32":
		return int64(int32(r.u32())), true
	case "UInt32", "unsigned int", "Type*":
		return int64(r.u32()), true
	case "long long", "SInt64":
		return int64(r.u64()), true
	case "UInt64", "unsigned long long", "FileSize":
		return int64(r.u64()), true
	case "float":
		return float64(math.Float32frombits(r.u32())), true
	case "double":
		return math.Float64frombits(r.u64()), true
	case "bool":
		return r.u8() != 0, true
	}
	return nil, false
}

func (r *treeReader) node(n *TypeNode) any {
	if r.stopped || r.err != nil {
		return nil
	}
	align := n.align()
	var v any
	if pv, ok := r.prim(n.Type); ok {
		v = pv
	} else {
		switch n.Type {
		case "string":
			k := int(r.i32())
			v = string(r.bytes(k))
			align = true
		case "TypelessData":
			k := int(r.i32())
			v = r.bytes(k)
		case "ManagedReferencesRegistry":
			// SerializeReference 는 여기서 멈춘다 (보통 맨 끝 필드)
			r.stopped = true
			return "(SerializeReference)"
		case "map":
			arr := n.Children[0]
			if arr.align() {
				align = true
			}
			k := int(r.i32())
			if k < 0 || k > len(r.b) {
				r.err = errShort
				return nil
			}
			pair := arr.Children[1]
			out := make([][2]any, 0, min(k, 4096))
			for i := 0; i < k && r.err == nil && !r.stopped; i++ {
				out = append(out, [2]any{r.node(pair.Children[0]), r.node(pair.Children[1])})
			}
			v = out
		default:
			if len(n.Children) > 0 && n.Children[0].Type == "Array" {
				arr := n.Children[0]
				if arr.align() {
					align = true
				}
				k := int(r.i32())
				if k < 0 || k > len(r.b) {
					r.err = errShort
					return nil
				}
				el := arr.Children[1]
				if isByteType(el.Type) && len(el.Children) == 0 {
					v = r.bytes(k)
				} else {
					out := make([]any, 0, min(k, 4096))
					for i := 0; i < k && r.err == nil && !r.stopped; i++ {
						out = append(out, r.node(el))
					}
					v = out
				}
			} else if n.Type == "Array" { // 드물게 배열이 바로 오는 경우
				k := int(r.i32())
				if k < 0 || k > len(r.b) {
					r.err = errShort
					return nil
				}
				out := make([]any, 0, min(k, 4096))
				for i := 0; i < k && r.err == nil && !r.stopped; i++ {
					out = append(out, r.node(n.Children[1]))
				}
				v = out
			} else {
				m := make(map[string]any, len(n.Children))
				for _, c := range n.Children {
					m[c.Name] = r.node(c)
				}
				v = m
			}
		}
	}
	if align {
		r.align(4)
	}
	return v
}

// 타입트리가 없을 때 쓰는 이름 (흔한 것만)
var classNames = map[int32]string{
	1: "GameObject", 4: "Transform", 21: "Material", 28: "Texture2D", 43: "Mesh", 48: "Shader",
	49: "TextAsset", 74: "AnimationClip", 83: "AudioClip", 91: "AnimatorController", 114: "MonoBehaviour",
	115: "MonoScript", 128: "Font", 142: "AssetBundle", 212: "SpriteRenderer", 213: "Sprite",
	224: "RectTransform", 687078895: "SpriteAtlas",
}

// 값 꺼내기 도우미

// Get 은 "m_RD.texture" 같은 점 경로로 값을 꺼낸다
func Get(m map[string]any, path string) any {
	var cur any = m
	for _, k := range strings.Split(path, ".") {
		mm, ok := cur.(map[string]any)
		if !ok {
			return nil
		}
		cur = mm[k]
	}
	return cur
}

func Int(v any) int64 {
	switch x := v.(type) {
	case int64:
		return x
	case float64:
		return int64(x)
	case bool:
		if x {
			return 1
		}
	}
	return 0
}

func Float(v any) float64 {
	switch x := v.(type) {
	case int64:
		return float64(x)
	case float64:
		return x
	}
	return 0
}

func Str(v any) string {
	s, _ := v.(string)
	return s
}

func Map(v any) map[string]any {
	m, _ := v.(map[string]any)
	return m
}

func List(v any) []any {
	l, _ := v.([]any)
	return l
}
