package unityfs

import (
	"encoding/binary"
	"errors"
	"fmt"
	"math"
)

// Mesh 풀기: VertexData(여러 스트림 · .resS) 또는 압축 메시(m_CompressedMesh) → 점 · 법선 · UV · 뼈 가중치 · 서브메시

type SubMesh struct {
	Indices []uint32 // 삼각형만, baseVertex 더한 값
}

type MeshData struct {
	Name     string
	Pos      [][3]float32
	Normal   [][3]float32 // 없으면 nil
	UV       [][2]float32 // UV0, 없으면 nil
	Joints   [][4]uint16  // 뼈 번호 (m_Bones 순서), 없으면 nil
	Weights  [][4]float32
	BindPose [][16]float32 // 유니티 행렬 (행 우선 e00 e01 …)
	Subs     []SubMesh
}

var vfSize = [...]int{4, 2, 1, 1, 2, 2, 1, 1, 2, 2, 4, 4}

// 정수 · 정규화 형식 하나 읽기
func vfRead(b []byte, f int) float64 {
	le := binary.LittleEndian
	switch f {
	case 0:
		return float64(math.Float32frombits(le.Uint32(b)))
	case 1:
		return half(le.Uint16(b))
	case 2:
		return float64(b[0]) / 255
	case 3:
		return math.Max(float64(int8(b[0]))/127, -1)
	case 4:
		return float64(le.Uint16(b)) / 65535
	case 5:
		return math.Max(float64(int16(le.Uint16(b)))/32767, -1)
	case 6:
		return float64(b[0])
	case 7:
		return float64(int8(b[0]))
	case 8:
		return float64(le.Uint16(b))
	case 9:
		return float64(int16(le.Uint16(b)))
	case 10:
		return float64(le.Uint32(b))
	case 11:
		return float64(int32(le.Uint32(b)))
	}
	return 0
}

// ReadMesh 는 Mesh 객체를 푼다
func (e *Env) ReadMesh(o *ObjectInfo) (*MeshData, error) {
	if o.TypeName() != "Mesh" {
		return nil, fmt.Errorf("%s 은(는) 메시가 아니에요", o.TypeName())
	}
	if t := o.Type(); (t == nil || t.Root == nil) && isBuiltinFile(o.File) {
		if md := builtinMesh(o.PathID); md != nil {
			return md, nil
		}
		return nil, fmt.Errorf("유니티 내장 메시 %d 는 아직 못 만들어요", o.PathID)
	}
	m, err := o.Read()
	if err != nil {
		return nil, err
	}
	md := &MeshData{Name: Str(m["m_Name"])}
	for _, bp := range List(m["m_BindPose"]) {
		bm := Map(bp)
		var mat [16]float32
		for r := 0; r < 4; r++ {
			for c := 0; c < 4; c++ {
				mat[r*4+c] = float32(Float(bm[fmt.Sprintf("e%d%d", r, c)]))
			}
		}
		md.BindPose = append(md.BindPose, mat)
	}
	var nv int
	var idx []uint32
	if Int(m["m_MeshCompression"]) != 0 {
		if nv, idx, err = md.compressed(Map(m["m_CompressedMesh"])); err != nil {
			return nil, err
		}
	} else {
		vd := Map(m["m_VertexData"])
		nv = int(Int(vd["m_VertexCount"]))
		data, _ := vd["m_DataSize"].([]byte)
		if sd := Map(m["m_StreamData"]); len(data) == 0 && Int(sd["size"]) > 0 {
			if data, err = e.ReadStream(o.File, Str(sd["path"]), Int(sd["offset"]), Int(sd["size"])); err != nil {
				return nil, err
			}
		}
		if err := md.vertexData(vd, nv, data); err != nil {
			return nil, err
		}
	}
	// 서브메시 · 인덱스
	ib, _ := m["m_IndexBuffer"].([]byte)
	{
		if idx != nil {
			// 압축 메시는 m_Triangles 가 인덱스
		} else if Int(m["m_IndexFormat"]) == 1 {
			for i := 0; i+4 <= len(ib); i += 4 {
				idx = append(idx, binary.LittleEndian.Uint32(ib[i:]))
			}
		} else {
			for i := 0; i+2 <= len(ib); i += 2 {
				idx = append(idx, uint32(binary.LittleEndian.Uint16(ib[i:])))
			}
		}
		isz := 2
		if Int(m["m_IndexFormat"]) == 1 {
			isz = 4
		}
		for _, s := range List(m["m_SubMeshes"]) {
			sm := Map(s)
			if Int(sm["topology"]) != 0 { // 삼각형만
				md.Subs = append(md.Subs, SubMesh{})
				continue
			}
			first, cnt, base := int(Int(sm["firstByte"]))/isz, int(Int(sm["indexCount"])), uint32(Int(sm["baseVertex"]))
			var sub SubMesh
			for i := first; i+2 < first+cnt && i+2 < len(idx); i += 3 {
				a, b, c := idx[i]+base, idx[i+1]+base, idx[i+2]+base
				if int(a) < nv && int(b) < nv && int(c) < nv {
					sub.Indices = append(sub.Indices, a, b, c)
				}
			}
			md.Subs = append(md.Subs, sub)
		}
	}
	if len(md.Pos) == 0 {
		return nil, errors.New("메시에 점이 없어요")
	}
	return md, nil
}

func (md *MeshData) vertexData(vd map[string]any, nv int, data []byte) error {
	type ch struct{ stream, off, f, dim int }
	var chans []ch
	nstream := 0
	for _, c := range List(vd["m_Channels"]) {
		cm := Map(c)
		x := ch{int(Int(cm["stream"])), int(Int(cm["offset"])), int(Int(cm["format"])), int(Int(cm["dimension"])) & 15}
		chans = append(chans, x)
		if x.dim > 0 && x.stream+1 > nstream {
			nstream = x.stream + 1
		}
	}
	// 스트림마다 보폭 · 시작 (16바이트 맞춤)
	stride := make([]int, nstream)
	start := make([]int, nstream)
	for _, c := range chans {
		if c.dim > 0 && c.f < len(vfSize) {
			stride[c.stream] += c.dim * vfSize[c.f]
		}
	}
	off := 0
	for s := 0; s < nstream; s++ {
		start[s] = off
		off += nv * stride[s]
		off = (off + 15) &^ 15
	}
	if nv <= 0 {
		return errors.New("메시에 점이 없어요")
	}
	if off > len(data)+15 || nv*stride[0] > len(data) {
		return fmt.Errorf("메시 점 데이터가 모자라요 (%d/%d)", len(data), off)
	}
	get := func(c ch, v, k int) float64 {
		p := start[c.stream] + v*stride[c.stream] + c.off + k*vfSize[c.f]
		if p+vfSize[c.f] > len(data) {
			return 0
		}
		return vfRead(data[p:], c.f)
	}
	for i, c := range chans {
		if c.dim == 0 || c.f >= len(vfSize) {
			continue
		}
		switch i {
		case 0:
			md.Pos = make([][3]float32, nv)
			for v := 0; v < nv; v++ {
				for k := 0; k < 3 && k < c.dim; k++ {
					md.Pos[v][k] = float32(get(c, v, k))
				}
			}
		case 1:
			md.Normal = make([][3]float32, nv)
			for v := 0; v < nv; v++ {
				for k := 0; k < 3 && k < c.dim; k++ {
					md.Normal[v][k] = float32(get(c, v, k))
				}
			}
		case 4:
			md.UV = make([][2]float32, nv)
			for v := 0; v < nv; v++ {
				for k := 0; k < 2 && k < c.dim; k++ {
					md.UV[v][k] = float32(get(c, v, k))
				}
			}
		case 12:
			md.Weights = make([][4]float32, nv)
			for v := 0; v < nv; v++ {
				for k := 0; k < 4 && k < c.dim; k++ {
					md.Weights[v][k] = float32(get(c, v, k))
				}
			}
		case 13:
			md.Joints = make([][4]uint16, nv)
			for v := 0; v < nv; v++ {
				for k := 0; k < 4 && k < c.dim; k++ {
					md.Joints[v][k] = uint16(get(c, v, k))
				}
			}
		}
	}
	md.fixWeights()
	return nil
}

// fixWeights: 가중치가 없으면(뼈 하나) 1, 합은 1 로
func (md *MeshData) fixWeights() {
	if md.Joints == nil {
		md.Weights = nil
		return
	}
	if md.Weights == nil {
		md.Weights = make([][4]float32, len(md.Joints))
	}
	for v := range md.Weights {
		w := &md.Weights[v]
		s := w[0] + w[1] + w[2] + w[3]
		if s <= 0 {
			*w = [4]float32{1, 0, 0, 0}
			md.Joints[v] = [4]uint16{md.Joints[v][0], 0, 0, 0}
			continue
		}
		for k := range w {
			w[k] /= s
			if w[k] == 0 {
				md.Joints[v][k] = 0
			}
		}
	}
}

// ── 압축 메시

type bitsLE struct {
	b   []byte
	pos int
}

func (r *bitsLE) get(n int) uint32 {
	var v uint32
	for i := 0; i < n; i++ {
		bi := r.pos >> 3
		if bi < len(r.b) && r.b[bi]>>(r.pos&7)&1 != 0 {
			v |= 1 << i
		}
		r.pos++
	}
	return v
}

func unpackFloats(pv map[string]any) []float32 {
	n, bits := int(Int(pv["m_NumItems"])), int(Int(pv["m_BitSize"]))
	data, _ := pv["m_Data"].([]byte)
	rng, st := float32(Float(pv["m_Range"])), float32(Float(pv["m_Start"]))
	out := make([]float32, n)
	if bits == 0 || bits > 32 {
		for i := range out {
			out[i] = st
		}
		return out
	}
	r := &bitsLE{b: data}
	scale := 1 / float32(uint64(1)<<bits-1)
	for i := range out {
		out[i] = st + rng*float32(r.get(bits))*scale
	}
	return out
}

func unpackInts(pv map[string]any) []uint32 {
	n, bits := int(Int(pv["m_NumItems"])), int(Int(pv["m_BitSize"]))
	data, _ := pv["m_Data"].([]byte)
	out := make([]uint32, n)
	r := &bitsLE{b: data}
	for i := range out {
		out[i] = r.get(bits)
	}
	return out
}

func (md *MeshData) compressed(cm map[string]any) (int, []uint32, error) {
	vs := unpackFloats(Map(cm["m_Vertices"]))
	nv := len(vs) / 3
	if nv == 0 {
		return 0, nil, errors.New("압축 메시에 점이 없어요")
	}
	md.Pos = make([][3]float32, nv)
	for v := range md.Pos {
		md.Pos[v] = [3]float32{vs[v*3], vs[v*3+1], vs[v*3+2]}
	}
	if uv := unpackFloats(Map(cm["m_UV"])); len(uv) >= nv*2 {
		md.UV = make([][2]float32, nv)
		for v := range md.UV {
			md.UV[v] = [2]float32{uv[v*2], uv[v*2+1]}
		}
	}
	if ns := unpackFloats(Map(cm["m_Normals"])); len(ns) >= nv*2 {
		signs := unpackInts(Map(cm["m_NormalSigns"]))
		md.Normal = make([][3]float32, nv)
		for v := range md.Normal {
			x, y := ns[v*2], ns[v*2+1]
			z := float32(math.Sqrt(math.Max(0, float64(1-x*x-y*y))))
			if v < len(signs) && signs[v] == 0 {
				z = -z
			}
			md.Normal[v] = [3]float32{x, y, z}
		}
	}
	if ws := unpackInts(Map(cm["m_Weights"])); len(ws) > 0 {
		bi := unpackInts(Map(cm["m_BoneIndices"]))
		md.Joints = make([][4]uint16, nv)
		md.Weights = make([][4]float32, nv)
		v, j, sum, bp := 0, 0, uint32(0), 0
		next := func() uint16 {
			var x uint32
			if bp < len(bi) {
				x = bi[bp]
			}
			bp++
			return uint16(x)
		}
		for i := 0; i < len(ws) && v < nv; i++ {
			md.Weights[v][j] = float32(ws[i]) / 31
			md.Joints[v][j] = next()
			j++
			sum += ws[i]
			if sum >= 31 {
				v, j, sum = v+1, 0, 0
			} else if j == 3 {
				md.Weights[v][j] = float32(31-sum) / 31
				md.Joints[v][j] = next()
				v, j, sum = v+1, 0, 0
			}
		}
		md.fixWeights()
	}
	return nv, unpackInts(Map(cm["m_Triangles"])), nil
}
