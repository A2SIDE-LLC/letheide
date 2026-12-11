package unityfs

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"math"
)

// CheckGLB 는 glb 구조를 검사한다 (블렌더 없이): 머리 · 조각 · 접근자 범위 · 인덱스 · 뼈 번호 · 점 범위
func CheckGLB(b []byte) (string, error) {
	le := binary.LittleEndian
	if len(b) < 28 || le.Uint32(b) != 0x46546C67 || le.Uint32(b[4:]) != 2 || int(le.Uint32(b[8:])) != len(b) {
		return "", errors.New("glb 머리가 이상해요")
	}
	jl := int(le.Uint32(b[12:]))
	if le.Uint32(b[16:]) != 0x4E4F534A || 20+jl+8 > len(b) || jl%4 != 0 {
		return "", errors.New("JSON 조각이 이상해요")
	}
	var doc struct {
		Accessors []struct {
			BufferView, ComponentType, Count int
			Type                             string
			Min, Max                         []float64
		}
		BufferViews []struct{ ByteOffset, ByteLength int }
		Meshes      []struct {
			Primitives []struct {
				Attributes map[string]int
				Indices    *int
				Material   *int
			}
		}
		Nodes []struct {
			Mesh, Skin *int
			Children   []int
		}
		Skins []struct {
			Joints              []int
			InverseBindMatrices int
		}
		Materials []any
		Images    []struct{ BufferView int }
	}
	if err := json.Unmarshal(b[20:20+jl], &doc); err != nil {
		return "", fmt.Errorf("JSON: %v", err)
	}
	bo := 20 + jl
	bl := int(le.Uint32(b[bo:]))
	if le.Uint32(b[bo+4:]) != 0x004E4942 || bo+8+bl > len(b) {
		return "", errors.New("BIN 조각이 이상해요")
	}
	bin := b[bo+8 : bo+8+bl]
	for i, v := range doc.BufferViews {
		if v.ByteOffset < 0 || v.ByteOffset+v.ByteLength > len(bin) {
			return "", fmt.Errorf("bufferView %d 범위 밖", i)
		}
	}
	csize := map[int]int{5121: 1, 5123: 2, 5125: 4, 5126: 4}
	ncomp := map[string]int{"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
	data := func(ai int) ([]byte, error) {
		if ai < 0 || ai >= len(doc.Accessors) {
			return nil, fmt.Errorf("접근자 %d 없음", ai)
		}
		a := doc.Accessors[ai]
		if a.BufferView < 0 || a.BufferView >= len(doc.BufferViews) {
			return nil, fmt.Errorf("접근자 %d 의 bufferView 없음", ai)
		}
		v := doc.BufferViews[a.BufferView]
		n := a.Count * csize[a.ComponentType] * ncomp[a.Type]
		if n == 0 || n > v.ByteLength {
			return nil, fmt.Errorf("접근자 %d 크기가 bufferView 보다 커요", ai)
		}
		return bin[v.ByteOffset : v.ByteOffset+n], nil
	}
	verts, tris := 0, 0
	lo, hi := [3]float64{math.Inf(1), math.Inf(1), math.Inf(1)}, [3]float64{math.Inf(-1), math.Inf(-1), math.Inf(-1)}
	jointMax := map[int]int{} // 메시 → 쓰인 가장 큰 뼈 번호
	for mi, m := range doc.Meshes {
		for _, p := range m.Primitives {
			pa, ok := p.Attributes["POSITION"]
			if !ok {
				return "", fmt.Errorf("메시 %d 에 POSITION 없음", mi)
			}
			pd, err := data(pa)
			if err != nil {
				return "", err
			}
			nv := doc.Accessors[pa].Count
			for i := 0; i < nv*3; i++ {
				f := float64(math.Float32frombits(le.Uint32(pd[i*4:])))
				if math.IsNaN(f) || math.IsInf(f, 0) {
					return "", fmt.Errorf("메시 %d 점이 숫자가 아니에요", mi)
				}
				lo[i%3], hi[i%3] = math.Min(lo[i%3], f), math.Max(hi[i%3], f)
			}
			if a := doc.Accessors[pa]; len(a.Min) == 3 {
				for k := 0; k < 3; k++ {
					if math.Abs(a.Min[k]-lo[k]) > 1e-3*(1+math.Abs(lo[k])) && lo[k] < a.Min[k] {
						return "", fmt.Errorf("메시 %d POSITION min 이 틀려요", mi)
					}
				}
			}
			for name, ai := range p.Attributes {
				if _, err := data(ai); err != nil {
					return "", err
				}
				if doc.Accessors[ai].Count != nv {
					return "", fmt.Errorf("메시 %d %s 수가 점 수와 달라요", mi, name)
				}
			}
			if ja, ok := p.Attributes["JOINTS_0"]; ok {
				jd, _ := data(ja)
				for i := 0; i < nv*4; i++ {
					jointMax[mi] = max(jointMax[mi], int(le.Uint16(jd[i*2:])))
				}
			}
			if p.Indices == nil {
				return "", fmt.Errorf("메시 %d 인덱스 없음", mi)
			}
			id, err := data(*p.Indices)
			if err != nil {
				return "", err
			}
			ni := doc.Accessors[*p.Indices].Count
			if ni%3 != 0 {
				return "", fmt.Errorf("메시 %d 인덱스가 3의 배수가 아니에요", mi)
			}
			for i := 0; i < ni; i++ {
				if int(le.Uint32(id[i*4:])) >= nv {
					return "", fmt.Errorf("메시 %d 인덱스가 점 수를 넘어요", mi)
				}
			}
			if p.Material != nil && *p.Material >= len(doc.Materials) {
				return "", fmt.Errorf("메시 %d 재질 번호가 없어요", mi)
			}
			verts += nv
			tris += ni / 3
		}
	}
	bones := 0
	for ni, n := range doc.Nodes {
		for _, c := range n.Children {
			if c < 0 || c >= len(doc.Nodes) {
				return "", fmt.Errorf("노드 %d 자식 번호가 없어요", ni)
			}
		}
		if n.Mesh != nil && *n.Mesh >= len(doc.Meshes) {
			return "", fmt.Errorf("노드 %d 메시 번호가 없어요", ni)
		}
		if n.Skin != nil {
			if *n.Skin >= len(doc.Skins) || n.Mesh == nil {
				return "", fmt.Errorf("노드 %d 스킨이 이상해요", ni)
			}
			s := doc.Skins[*n.Skin]
			if jointMax[*n.Mesh] >= len(s.Joints) {
				return "", fmt.Errorf("노드 %d 뼈 번호가 뼈 수를 넘어요", ni)
			}
			if a := s.InverseBindMatrices; a >= len(doc.Accessors) || doc.Accessors[a].Count != len(s.Joints) {
				return "", fmt.Errorf("노드 %d 역바인드 행렬 수가 달라요", ni)
			}
		}
	}
	for _, s := range doc.Skins {
		bones += len(s.Joints)
		for _, j := range s.Joints {
			if j < 0 || j >= len(doc.Nodes) {
				return "", errors.New("뼈 노드 번호가 없어요")
			}
		}
	}
	for _, im := range doc.Images {
		if im.BufferView >= len(doc.BufferViews) {
			return "", errors.New("그림 bufferView 없음")
		}
	}
	return fmt.Sprintf("노드 %d · 메시 %d · 점 %d · 삼각형 %d · 뼈(스킨 합) %d · 재질 %d · 그림 %d · 범위 x[%.3g,%.3g] y[%.3g,%.3g] z[%.3g,%.3g]",
		len(doc.Nodes), len(doc.Meshes), verts, tris, bones, len(doc.Materials), len(doc.Images), lo[0], hi[0], lo[1], hi[1], lo[2], hi[2]), nil
}
