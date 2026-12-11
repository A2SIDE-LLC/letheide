package unityfs

import "strings"

// 유니티 내장 기본 메시 (unity default resources 는 타입트리가 없어서 모양을 직접 만든다).
// 앞면 규칙: cross(v1-v0, v2-v0) 가 바깥 법선 (유니티 왼손 · 시계 방향)

const (
	builtinCube  = 10202
	builtinPlane = 10209
	builtinQuad  = 10210
)

func isBuiltinFile(f *SerializedFile) bool {
	return strings.HasPrefix(strings.ToLower(f.Name), "unity default resources")
}

// quadFace 는 가운데 c, 축 u · v 인 네모 (법선 = v×u 쪽이 앞)
func (md *MeshData) quadFace(c, u, v, n [3]float32) {
	b := uint32(len(md.Pos))
	for k, st := range [4][2]float32{{-1, -1}, {1, -1}, {-1, 1}, {1, 1}} {
		var p [3]float32
		for i := 0; i < 3; i++ {
			p[i] = c[i] + u[i]*st[0]/2 + v[i]*st[1]/2
		}
		md.Pos = append(md.Pos, p)
		md.Normal = append(md.Normal, n)
		md.UV = append(md.UV, [2]float32{float32(k & 1), float32(k >> 1)})
	}
	if len(md.Subs) == 0 {
		md.Subs = []SubMesh{{}}
	}
	md.Subs[0].Indices = append(md.Subs[0].Indices, b, b+3, b+1, b+3, b, b+2)
}

func builtinMesh(pid int64) *MeshData {
	md := &MeshData{}
	switch pid {
	case builtinQuad:
		md.Name = "Quad"
		md.quadFace([3]float32{}, [3]float32{1, 0, 0}, [3]float32{0, 1, 0}, [3]float32{0, 0, -1})
	case builtinPlane:
		md.Name = "Plane"
		for i := 0; i <= 10; i++ {
			for j := 0; j <= 10; j++ {
				md.Pos = append(md.Pos, [3]float32{float32(j) - 5, 0, float32(i) - 5})
				md.Normal = append(md.Normal, [3]float32{0, 1, 0})
				md.UV = append(md.UV, [2]float32{float32(j) / 10, float32(i) / 10})
			}
		}
		var s SubMesh
		for i := 0; i < 10; i++ {
			for j := 0; j < 10; j++ {
				a := uint32(i*11 + j)
				b, c, d := a+1, a+11, a+12
				s.Indices = append(s.Indices, a, c, b, b, c, d)
			}
		}
		md.Subs = []SubMesh{s}
	case builtinCube:
		md.Name = "Cube"
		for _, n := range [][3]float32{{1, 0, 0}, {-1, 0, 0}, {0, 1, 0}, {0, -1, 0}, {0, 0, 1}, {0, 0, -1}} {
			u := [3]float32{n[1], n[2], n[0]} // n 에 수직
			// v = u × n → 앞면 법선이 n
			v := [3]float32{u[1]*n[2] - u[2]*n[1], u[2]*n[0] - u[0]*n[2], u[0]*n[1] - u[1]*n[0]}
			md.quadFace([3]float32{n[0] / 2, n[1] / 2, n[2] / 2}, u, v, n)
		}
	default:
		return nil
	}
	return md
}
