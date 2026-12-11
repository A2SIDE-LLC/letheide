package unityfs

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"math"
	"strings"
)

// glTF 2.0 바이너리(.glb) 내보내기. 유니티 왼손 좌표 → glTF 오른손: x 뒤집기 + 삼각형 감는 순서 뒤집기.
// Transform 계층은 노드로, SkinnedMeshRenderer 는 skin(뼈 · 역바인드 행렬 · 가중치)까지.

type GLBStats struct {
	Meshes, Verts, Tris, Bones, Materials int
}

func (s GLBStats) String() string {
	return fmt.Sprintf("메시 %d개 · 점 %d개 · 삼각형 %d개 · 뼈 %d개 · 재질 %d개", s.Meshes, s.Verts, s.Tris, s.Bones, s.Materials)
}

type obj = map[string]any

type glb struct {
	e         *Env
	nodes     []obj
	meshes    []obj
	materials []obj
	textures  []obj
	images    []obj
	skins     []obj
	accessors []obj
	views     []obj
	bin       []byte
	vcache    map[*ObjectInfo]*meshAcc
	mcache    map[string]int // 메시+재질 → glTF 메시
	matCache  map[*ObjectInfo]int
	texCache  map[*ObjectInfo]int
	stats     GLBStats
	maxVerts  int
	boneLimit map[*ObjectInfo]int // 메시 → m_Bones 수 (뼈 번호가 넘으면 0)
}

type meshAcc struct {
	md    *MeshData
	attrs obj
	subs  []int // 서브메시 인덱스 접근자 (-1 = 비었음)
}

func newGLB(e *Env) *glb {
	return &glb{e: e, vcache: map[*ObjectInfo]*meshAcc{}, mcache: map[string]int{}, matCache: map[*ObjectInfo]int{}, texCache: map[*ObjectInfo]int{}, boneLimit: map[*ObjectInfo]int{}, maxVerts: 4_000_000}
}

func (g *glb) view(data []byte, target int) int {
	for len(g.bin)%4 != 0 {
		g.bin = append(g.bin, 0)
	}
	v := obj{"buffer": 0, "byteOffset": len(g.bin), "byteLength": len(data)}
	if target != 0 {
		v["target"] = target
	}
	g.bin = append(g.bin, data...)
	g.views = append(g.views, v)
	return len(g.views) - 1
}

func (g *glb) accessor(data []byte, comp, count int, typ string, target int, mn, mx []float32) int {
	a := obj{"bufferView": g.view(data, target), "componentType": comp, "count": count, "type": typ}
	if mn != nil {
		a["min"], a["max"] = mn, mx
	}
	g.accessors = append(g.accessors, a)
	return len(g.accessors) - 1
}

func f32s(vals ...[]float32) []byte {
	n := 0
	for _, v := range vals {
		n += len(v)
	}
	b := make([]byte, 0, n*4)
	for _, v := range vals {
		for _, f := range v {
			b = binary.LittleEndian.AppendUint32(b, math.Float32bits(f))
		}
	}
	return b
}

// vertex 는 메시 점 데이터를 한 번만 넣는다
func (g *glb) vertex(mo *ObjectInfo) (*meshAcc, error) {
	if ma, ok := g.vcache[mo]; ok {
		return ma, nil
	}
	md, err := g.e.ReadMesh(mo)
	if err != nil {
		return nil, err
	}
	nv := len(md.Pos)
	if g.stats.Verts+nv > g.maxVerts {
		return nil, errors.New("점이 너무 많아요")
	}
	ma := &meshAcc{md: md, attrs: obj{}}
	pos := make([]float32, 0, nv*3)
	mn := []float32{float32(math.Inf(1)), float32(math.Inf(1)), float32(math.Inf(1))}
	mx := []float32{float32(math.Inf(-1)), float32(math.Inf(-1)), float32(math.Inf(-1))}
	for _, p := range md.Pos {
		q := [3]float32{-p[0], p[1], p[2]}
		for k := 0; k < 3; k++ {
			if q[k] != q[k] || math.IsInf(float64(q[k]), 0) {
				q[k] = 0
			}
			mn[k], mx[k] = min(mn[k], q[k]), max(mx[k], q[k])
		}
		pos = append(pos, q[:]...)
	}
	ma.attrs["POSITION"] = g.accessor(f32s(pos), 5126, nv, "VEC3", 34962, mn, mx)
	if md.Normal != nil {
		ns := make([]float32, 0, nv*3)
		for _, n := range md.Normal {
			x, y, z := -n[0], n[1], n[2]
			l := float32(math.Sqrt(float64(x*x + y*y + z*z)))
			if l < 1e-6 || l != l {
				x, y, z, l = 0, 1, 0, 1
			}
			ns = append(ns, x/l, y/l, z/l)
		}
		ma.attrs["NORMAL"] = g.accessor(f32s(ns), 5126, nv, "VEC3", 34962, nil, nil)
	}
	if md.UV != nil {
		uv := make([]float32, 0, nv*2)
		for _, t := range md.UV {
			uv = append(uv, t[0], 1-t[1])
		}
		ma.attrs["TEXCOORD_0"] = g.accessor(f32s(uv), 5126, nv, "VEC2", 34962, nil, nil)
	}
	if lim := g.boneLimit[mo]; lim > 0 && md.Joints != nil {
		for v := range md.Joints {
			for k := 0; k < 4; k++ {
				if int(md.Joints[v][k]) >= lim {
					md.Joints[v][k], md.Weights[v][k] = 0, 0
				}
			}
		}
	}
	if md.Joints != nil && md.Weights != nil {
		jb := make([]byte, 0, nv*8)
		ws := make([]float32, 0, nv*4)
		for v := range md.Joints {
			for k := 0; k < 4; k++ {
				jb = binary.LittleEndian.AppendUint16(jb, md.Joints[v][k])
			}
			ws = append(ws, md.Weights[v][:]...)
		}
		ma.attrs["JOINTS_0"] = g.accessor(jb, 5123, nv, "VEC4", 34962, nil, nil)
		ma.attrs["WEIGHTS_0"] = g.accessor(f32s(ws), 5126, nv, "VEC4", 34962, nil, nil)
	}
	for _, s := range md.Subs {
		if len(s.Indices) == 0 {
			ma.subs = append(ma.subs, -1)
			continue
		}
		ib := make([]byte, 0, len(s.Indices)*4)
		mxi := uint32(0)
		for i := 0; i+2 < len(s.Indices); i += 3 {
			for _, x := range []uint32{s.Indices[i], s.Indices[i+2], s.Indices[i+1]} { // 감는 순서 뒤집기
				ib = binary.LittleEndian.AppendUint32(ib, x)
				mxi = max(mxi, x)
			}
		}
		g.stats.Tris += len(s.Indices) / 3
		ma.subs = append(ma.subs, g.accessor(ib, 5125, len(s.Indices), "SCALAR", 34963, nil, nil))
	}
	g.stats.Verts += nv
	g.vcache[mo] = ma
	return ma, nil
}

// texture 는 텍스처를 PNG 로 glb 안에 넣는다
func (g *glb) texture(to *ObjectInfo) (int, bool) {
	if i, ok := g.texCache[to]; ok {
		return i, i >= 0
	}
	g.texCache[to] = -1
	if len(g.images) >= 64 {
		return -1, false
	}
	img, ti, err := g.e.Texture(to)
	if err != nil {
		return -1, false
	}
	var buf bytes.Buffer
	if (&png.Encoder{CompressionLevel: png.BestSpeed}).Encode(&buf, img) != nil {
		return -1, false
	}
	g.images = append(g.images, obj{"bufferView": g.view(buf.Bytes(), 0), "mimeType": "image/png", "name": ti.Name})
	g.textures = append(g.textures, obj{"source": len(g.images) - 1, "sampler": 0})
	g.texCache[to] = len(g.textures) - 1
	return len(g.textures) - 1, true
}

func hasAlpha(img *image.NRGBA) bool {
	for i := 3; i < len(img.Pix); i += 4 {
		if img.Pix[i] < 250 {
			return true
		}
	}
	return false
}

// material 은 유니티 머티리얼 → 기본색 + 기본색 텍스처
func (g *glb) material(mo *ObjectInfo) int {
	if i, ok := g.matCache[mo]; ok {
		return i
	}
	mat := obj{"doubleSided": true, "pbrMetallicRoughness": obj{"metallicFactor": 0, "roughnessFactor": 1}}
	if mo != nil {
		m, _ := mo.Read()
		mat["name"] = Str(m["m_Name"])
		pbr := mat["pbrMetallicRoughness"].(obj)
		for _, p := range anyPairs(Get(m, "m_SavedProperties.m_Colors")) {
			if n := Str(p[0]); n == "_Color" || n == "_BaseColor" {
				c := Map(p[1])
				pbr["baseColorFactor"] = []float64{clamp01(Float(c["r"])), clamp01(Float(c["g"])), clamp01(Float(c["b"])), clamp01(Float(c["a"]))}
			}
		}
		if to := MainTexture(g.e, mo, m); to != nil {
			if ti, ok := g.texture(to); ok {
				pbr["baseColorTexture"] = obj{"index": ti}
				if img, _, err := g.e.Texture(to); err == nil && hasAlpha(img) {
					mat["alphaMode"] = "BLEND"
				}
			}
		}
	} else {
		mat["name"] = "기본"
	}
	g.materials = append(g.materials, mat)
	g.matCache[mo] = len(g.materials) - 1
	g.stats.Materials = len(g.materials)
	return len(g.materials) - 1
}

func clamp01(v float64) float64 { return math.Max(0, math.Min(1, v)) }

func anyPairs(v any) [][2]any { p, _ := v.([][2]any); return p }

// MainTexture 는 머티리얼의 주 텍스처 (_MainTex · _BaseMap, 없으면 처음 것)
func MainTexture(e *Env, o *ObjectInfo, m map[string]any) *ObjectInfo {
	var first *ObjectInfo
	for _, p := range anyPairs(Get(m, "m_SavedProperties.m_TexEnvs")) {
		to, err := e.Resolve(o.File, Map(p[1])["m_Texture"])
		if err != nil || to.TypeName() != "Texture2D" {
			continue
		}
		if n := Str(p[0]); n == "_MainTex" || n == "_BaseMap" {
			return to
		}
		if first == nil {
			first = to
		}
	}
	return first
}

// mesh 는 메시 + 재질 목록 → glTF 메시 번호
func (g *glb) mesh(mo *ObjectInfo, mats []*ObjectInfo) (int, *meshAcc, error) {
	key := fmt.Sprintf("%p", mo)
	for _, m := range mats {
		key += fmt.Sprintf(",%p", m)
	}
	ma, err := g.vertex(mo)
	if err != nil {
		return -1, nil, err
	}
	if i, ok := g.mcache[key]; ok {
		return i, ma, nil
	}
	var prims []obj
	for si, acc := range ma.subs {
		if acc < 0 {
			continue
		}
		var mat *ObjectInfo
		if len(mats) > 0 {
			mat = mats[min(si, len(mats)-1)]
		}
		prims = append(prims, obj{"attributes": ma.attrs, "indices": acc, "material": g.material(mat), "mode": 4})
	}
	if len(prims) == 0 {
		return -1, nil, errors.New("메시에 삼각형이 없어요")
	}
	g.meshes = append(g.meshes, obj{"name": ma.md.Name, "primitives": prims})
	g.stats.Meshes++
	g.mcache[key] = len(g.meshes) - 1
	return len(g.meshes) - 1, ma, nil
}

// trs 는 유니티 지역 변환 → glTF (x 뒤집기)
func trs(n obj, tr map[string]any) {
	p, r, s := Map(tr["m_LocalPosition"]), Map(tr["m_LocalRotation"]), Map(tr["m_LocalScale"])
	if p != nil {
		n["translation"] = []float64{-Float(p["x"]), Float(p["y"]), Float(p["z"])}
	}
	if r != nil {
		q := []float64{Float(r["x"]), -Float(r["y"]), -Float(r["z"]), Float(r["w"])}
		l := math.Sqrt(q[0]*q[0] + q[1]*q[1] + q[2]*q[2] + q[3]*q[3])
		if l > 1e-6 {
			for i := range q {
				q[i] /= l
			}
			n["rotation"] = q
		}
	}
	if s != nil {
		n["scale"] = []float64{Float(s["x"]), Float(s["y"]), Float(s["z"])}
	}
}

// 유니티 행렬(행 우선) → x 뒤집은 glTF 행렬(열 우선)
func flipMatrix(m [16]float32) []float32 {
	out := make([]float32, 16)
	for r := 0; r < 4; r++ {
		for c := 0; c < 4; c++ {
			v := m[r*4+c]
			if (r == 0) != (c == 0) {
				v = -v
			}
			out[c*4+r] = v
		}
	}
	return out
}

func (g *glb) bytes() ([]byte, error) {
	if len(g.meshes) == 0 {
		return nil, errors.New("안에 메시가 없어요")
	}
	doc := obj{
		"asset":       obj{"version": "2.0", "generator": "letheide-link"},
		"scene":       0,
		"scenes":      []obj{{"nodes": []int{0}}},
		"nodes":       g.nodes,
		"meshes":      g.meshes,
		"materials":   g.materials,
		"accessors":   g.accessors,
		"bufferViews": g.views,
		"buffers":     []obj{{"byteLength": len(g.bin)}},
	}
	if len(g.skins) > 0 {
		doc["skins"] = g.skins
	}
	if len(g.images) > 0 {
		doc["images"], doc["textures"] = g.images, g.textures
		doc["samplers"] = []obj{{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}}
	}
	js, err := json.Marshal(doc)
	if err != nil {
		return nil, err
	}
	for len(js)%4 != 0 {
		js = append(js, ' ')
	}
	for len(g.bin)%4 != 0 {
		g.bin = append(g.bin, 0)
	}
	out := make([]byte, 0, 28+len(js)+len(g.bin))
	le := binary.LittleEndian
	out = le.AppendUint32(out, 0x46546C67)
	out = le.AppendUint32(out, 2)
	out = le.AppendUint32(out, uint32(28+len(js)+len(g.bin)))
	out = le.AppendUint32(out, uint32(len(js)))
	out = le.AppendUint32(out, 0x4E4F534A)
	out = append(out, js...)
	out = le.AppendUint32(out, uint32(len(g.bin)))
	out = le.AppendUint32(out, 0x004E4942)
	out = append(out, g.bin...)
	return out, nil
}

// ExportMesh 는 Mesh 에셋 하나를 glb 로
func (e *Env) ExportMesh(mo *ObjectInfo) ([]byte, GLBStats, error) {
	g := newGLB(e)
	mi, _, err := g.mesh(mo, nil)
	if err != nil {
		return nil, g.stats, err
	}
	g.nodes = append(g.nodes, obj{"name": Str(g.meshes[mi]["name"]), "mesh": mi})
	b, err := g.bytes()
	return b, g.stats, err
}

func (e *Env) materialsOf(c Comp) []*ObjectInfo {
	var out []*ObjectInfo
	for _, p := range List(c.Data["m_Materials"]) {
		mo, err := e.Resolve(c.Obj.File, p)
		if err != nil || mo.TypeName() != "Material" {
			mo = nil
		}
		out = append(out, mo)
	}
	return out
}

// ExportGameObject 는 트리 안 MeshFilter+MeshRenderer · SkinnedMeshRenderer 전부를 한 glb 로
func (e *Env) ExportGameObject(root *GONode) ([]byte, GLBStats, error) {
	g := newGLB(e)
	nodeOf := map[*ObjectInfo]int{} // Transform → 노드
	var errs []string
	type skinJob struct {
		node int
		c    Comp
		ma   *meshAcc
	}
	var jobs []skinJob
	var add func(n *GONode) int
	add = func(n *GONode) int {
		idx := len(g.nodes)
		nd := obj{"name": n.Name}
		g.nodes = append(g.nodes, nd)
		if n.TrData != nil {
			trs(nd, n.TrData)
		}
		if n.Tr != nil {
			nodeOf[n.Tr] = idx
		}
		var filterMesh *ObjectInfo
		var renderer *Comp
		for i, c := range n.Comps {
			switch c.Type {
			case "MeshFilter":
				if mo, err := e.Resolve(c.Obj.File, c.Data["m_Mesh"]); err == nil {
					filterMesh = mo
				} else if !errors.Is(err, ErrNull) {
					errs = append(errs, n.Name+": "+err.Error())
				}
			case "MeshRenderer":
				renderer = &n.Comps[i]
			case "SkinnedMeshRenderer":
				mo, err := e.Resolve(c.Obj.File, c.Data["m_Mesh"])
				if err != nil {
					continue
				}
				if _, done := g.vcache[mo]; !done {
					g.boneLimit[mo] = len(List(c.Data["m_Bones"]))
				}
				mi, ma, err := g.mesh(mo, e.materialsOf(c))
				if err != nil {
					errs = append(errs, n.Name+": "+err.Error())
					continue
				}
				// 피부 메시는 자기 노드 변환을 안 쓰므로 자식 노드로 따로
				sn := len(g.nodes)
				g.nodes = append(g.nodes, obj{"name": n.Name + "_skin", "mesh": mi})
				ch, _ := nd["children"].([]int)
				nd["children"] = append(ch, sn)
				jobs = append(jobs, skinJob{sn, c, ma})
			}
		}
		if filterMesh != nil && renderer != nil {
			if mi, _, err := g.mesh(filterMesh, e.materialsOf(*renderer)); err == nil {
				nd["mesh"] = mi
			} else {
				errs = append(errs, n.Name+": "+err.Error())
			}
		}
		for _, c := range n.Children {
			ci := add(c)
			ch, _ := nd["children"].([]int)
			nd["children"] = append(ch, ci)
		}
		return idx
	}
	add(root)
	// 뼈대: m_Bones 의 Transform 노드, m_BindPose → 역바인드 행렬
	bones := map[int]bool{}
	for _, j := range jobs {
		md := j.ma.md
		if md.Joints == nil {
			continue
		}
		var joints []int
		var ibm [][]float32
		for i, bp := range List(j.c.Data["m_Bones"]) {
			bt, err := e.Resolve(j.c.Obj.File, bp)
			ni, ok := nodeOf[bt]
			if err != nil || !ok { // 트리 밖 뼈 — 빈 노드를 맨 위에
				ni = len(g.nodes)
				g.nodes = append(g.nodes, obj{"name": fmt.Sprintf("bone%d", i)})
				ch, _ := g.nodes[0]["children"].([]int)
				g.nodes[0]["children"] = append(ch, ni)
			}
			joints = append(joints, ni)
			bones[ni] = true
			if i < len(md.BindPose) {
				ibm = append(ibm, flipMatrix(md.BindPose[i]))
			} else {
				ibm = append(ibm, []float32{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1})
			}
		}
		if len(joints) == 0 {
			continue
		}
		skin := obj{"joints": joints, "inverseBindMatrices": g.accessor(f32s(ibm...), 5126, len(ibm), "MAT4", 0, nil, nil)}
		if rb, err := e.Resolve(j.c.Obj.File, j.c.Data["m_RootBone"]); err == nil {
			if ni, ok := nodeOf[rb]; ok {
				skin["skeleton"] = ni
			}
		}
		g.skins = append(g.skins, skin)
		g.nodes[j.node]["skin"] = len(g.skins) - 1
	}
	g.stats.Bones = len(bones)
	b, err := g.bytes()
	if err != nil && len(errs) > 0 {
		err = fmt.Errorf("%v (%s)", err, strings.Join(errs[:min(3, len(errs))], "; "))
	}
	return b, g.stats, err
}
