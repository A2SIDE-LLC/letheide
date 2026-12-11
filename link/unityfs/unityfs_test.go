package unityfs

import (
	"bytes"
	"encoding/hex"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// 원작 자료는 이 컴의 게임 폴더에서 읽기만 한다 (없으면 건너뜀). 그림을 눈으로 보려면 UNITYFS_OUT=폴더
var testCache = filepath.Join(os.Getenv("LIMBUS_LOCALLOW"), "Unity/ProjectMoon_LimbusCompany")

func TestLZ4(t *testing.T) {
	// 글자 4개 + 겹치는 되풀이(거리 1, 길이 8) + 끝 글자
	src := []byte{0x44, 'a', 'b', 'c', 'd', 0x01, 0x00, 0x10, 'z'}
	got, err := lz4Block(src, 13)
	if err != nil || string(got) != "abcdddddddddz" {
		t.Fatalf("%q %v", got, err)
	}
	if _, err := lz4Block(src, 12); err == nil {
		t.Error("크기가 다르면 오류여야 해요")
	}
}

func TestLZMA(t *testing.T) {
	// python lzma(FORMAT_ALONE) 로 만든 것에서 8바이트 크기를 뺀 유니티 블록 모양
	blk, _ := hex.DecodeString("5d000001000036194aef2acf7a22101998103cc4fb4c52fc172499921151f7cd7d1885310eaea0c0359c6a4b9cf32f835d252e85a62a25fbc4838de23540b07d0819ca509e33cce6d04468f2be845627af7786770dacf324b8097d63221119d0e70f1826c2f990ccbe562c10af7599ac45e8319a97411a26b3d096e6249fb1409d64c123d87cb189a45641678eb3d9c476c29fe4055124cb4a001aac15ee92998cb40e70b4712dfdc6a3ea96e05f7abfe2caa79991510b16618834950ee45a920a12660953cb23eb6c17c5c9139199378aba85b5553bf3f5edb840536522ca762c34352e4bae07a8ede0e2a4bb66d6ea2a66a67f099b91bdaf3c8797899fbb30134d4e496ce423f54e7438ffffd9fb0000")
	want := []byte(strings.Repeat("letheide unityfs lzma test ", 20))
	for i := 0; i < 256; i++ {
		want = append(want, byte(i))
	}
	got, err := lzmaBlock(blk, len(want))
	if err != nil || !bytes.Equal(got, want) {
		t.Fatalf("풀린 것이 달라요: %v", err)
	}
}

// BC7 표 확인: 고정 위치(anchor) 픽셀은 그 묶음에 속해야 한다
func TestBC7Tables(t *testing.T) {
	for p := 0; p < 64; p++ {
		if bc7Subset(2, p, 0) != 0 || bc7Subset(2, p, bc7Anchor2[p]) != 1 {
			t.Errorf("2묶음 %d", p)
		}
		if bc7Subset(3, p, 0) != 0 || bc7Subset(3, p, bc7Anchor3a[p]) != 1 || bc7Subset(3, p, bc7Anchor3b[p]) != 2 {
			t.Errorf("3묶음 %d", p)
		}
	}
}

func TestBC1(t *testing.T) {
	// 빨강·파랑 끝점, 선택자 0/1 번갈아
	blk := []byte{0x00, 0xf8, 0x1f, 0x00, 0x44, 0x44, 0x44, 0x44}
	var out [64]byte
	bc1Color(blk, out[:], true)
	if out[0] != 255 || out[2] != 0 || out[4] != 0 || out[6] != 255 {
		t.Errorf("%v", out[:8])
	}
}

func saveOut(t *testing.T, name string, b []byte) {
	if d := os.Getenv("UNITYFS_OUT"); d != "" {
		os.WriteFile(filepath.Join(d, name), b, 0o644)
	}
}

// 실제 번들: 스킬 아이콘 번들 (DXT5 스프라이트) 과 이상 SD 번들 (DXT5Crunched 아틀라스)
func TestRealBundles(t *testing.T) {
	skill, _ := filepath.Glob(filepath.Join(testCache, "c39abf9502d05392e1ae1736e3620840", "*", "__data"))
	sd, _ := filepath.Glob(filepath.Join(testCache, "66375bc17bf6ffee452807b6c42d57b8", "*", "__data"))
	if len(skill) == 0 || len(sd) == 0 {
		t.Skip("게임 번들 캐시 없음")
	}
	e := NewEnv()
	start := time.Now()
	o, err := e.FindAsset(skill[0], "Assets/Resources_moved/Sprite/SkillIcon/1060101.png", "Sprite")
	if err != nil {
		t.Fatal(err)
	}
	img, _, ti, err := e.Sprite(o)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("스킬 아이콘 %s %v (%v)", ti.FormatName(), img.Rect.Size(), time.Since(start))
	if img.Rect.Dx() != 256 || ti.FormatName() != "DXT5" {
		t.Errorf("크기·형식 %v %s", img.Rect, ti.FormatName())
	}
	var buf bytes.Buffer
	png.Encode(&buf, img)
	saveOut(t, "skill.png", buf.Bytes())

	start = time.Now()
	g, err := e.FindAsset(sd[0], "Assets/Resources_moved/Prefab/SD/Personality/10101_YiSang_BaseAppearance.prefab", "GameObject")
	if err != nil {
		t.Fatal(err)
	}
	root, err := e.Hierarchy(g, 2000)
	if err != nil {
		t.Fatal(err)
	}
	var sr *Comp
	root.Walk(func(n *GONode) bool {
		for i := range n.Comps {
			if n.Comps[i].Type == "SpriteRenderer" {
				sr = &n.Comps[i]
				return false
			}
		}
		return true
	})
	if sr == nil {
		t.Fatal("SpriteRenderer 없음")
	}
	sp, err := e.Resolve(sr.Obj.File, sr.Data["m_Sprite"])
	if err != nil {
		t.Fatal(err)
	}
	img, si, ti, err := e.Sprite(sp)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("이상 SD %s %s %v 아틀라스 %s (%v)", si.Name, ti.FormatName(), img.Rect.Size(), si.Atlas, time.Since(start))
	if ti.FormatName() != "DXT5Crunched" || img.Rect.Dx() != 200 || img.Rect.Dy() != 472 {
		t.Errorf("%s %v", ti.FormatName(), img.Rect)
	}
	// 그림 한가운데는 비어 있지 않아야 (crunch 가 제대로 풀렸으면 캐릭터가 있다)
	if c := img.NRGBAAt(100, 236); c.A == 0 {
		t.Errorf("가운데가 비었어요 %v", c)
	}
	buf.Reset()
	png.Encode(&buf, img)
	saveOut(t, "yisang.png", buf.Bytes())
	if !strings.Contains(root.TreeText(1<<20), "SpriteRenderer") {
		t.Error("트리에 SpriteRenderer 없음")
	}
}

// 내장 메시: 모든 삼각형이 cross(v1-v0, v2-v0) = 앞 법선 (유니티 앞면 규칙)
func TestBuiltinWinding(t *testing.T) {
	for _, pid := range []int64{builtinQuad, builtinPlane, builtinCube} {
		md := builtinMesh(pid)
		ix := md.Subs[0].Indices
		for i := 0; i+2 < len(ix); i += 3 {
			a, b, c := md.Pos[ix[i]], md.Pos[ix[i+1]], md.Pos[ix[i+2]]
			u := [3]float32{b[0] - a[0], b[1] - a[1], b[2] - a[2]}
			v := [3]float32{c[0] - a[0], c[1] - a[1], c[2] - a[2]}
			n := [3]float32{u[1]*v[2] - u[2]*v[1], u[2]*v[0] - u[0]*v[2], u[0]*v[1] - u[1]*v[0]}
			want := md.Normal[ix[i]]
			if n[0]*want[0]+n[1]*want[1]+n[2]*want[2] <= 0 {
				t.Fatalf("%s 삼각형 %d 이 뒤집혔어요", md.Name, i/3)
			}
		}
	}
}

// 실제 번들의 피부 메시(이상 SD 의 FX 판) → glb 구조 검사
func TestRealSkinnedGLB(t *testing.T) {
	sd, _ := filepath.Glob(filepath.Join(testCache, "66375bc17bf6ffee452807b6c42d57b8", "*", "__data"))
	if len(sd) == 0 {
		t.Skip("게임 번들 캐시 없음")
	}
	e := NewEnv()
	g, err := e.FindAsset(sd[0], "Assets/Resources_moved/Prefab/SD/Personality/10101_YiSang_BaseAppearance.prefab", "GameObject")
	if err != nil {
		t.Fatal(err)
	}
	root, err := e.Hierarchy(g, 2000)
	if err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	b, st, err := e.ExportGameObject(root)
	if err != nil {
		t.Fatal(err)
	}
	sum, err := CheckGLB(b)
	t.Logf("%s / %s (%v, %d바이트)", st, sum, time.Since(start), len(b))
	if err != nil {
		t.Fatal(err)
	}
	if st.Bones == 0 || st.Meshes == 0 {
		t.Errorf("뼈·메시가 없어요: %s", st)
	}
	saveOut(t, "yisang.glb", b)
}
