package unityfs

import (
	"errors"
	"fmt"
	"image"
	"strings"
)

// 번들 목차(AssetBundle.m_Container) · 텍스처 · 스프라이트

type Entry struct {
	Path string // 에셋 경로 (소문자)
	Obj  *ObjectInfo
}

// Container 는 번들의 에셋 경로 → 객체 목록
func (e *Env) Container(bundlePath string) ([]Entry, error) {
	files, err := e.Files(bundlePath)
	if err != nil {
		return nil, err
	}
	var out []Entry
	for _, f := range files {
		for _, o := range f.Objects {
			if o.ClassID != 142 {
				continue
			}
			m, err := o.Read()
			if err != nil {
				return nil, fmt.Errorf("번들 목차: %w", err)
			}
			pairs, _ := m["m_Container"].([][2]any)
			for _, p := range pairs {
				ai := Map(p[1])
				obj, err := e.Resolve(f, ai["asset"])
				if err != nil {
					continue
				}
				out = append(out, Entry{Path: Str(p[0]), Obj: obj})
			}
		}
	}
	return out, nil
}

// FindAsset 은 번들 목차에서 경로가 맞는 객체를 찾는다. typ("Sprite" 등)가 맞는 걸 먼저
func (e *Env) FindAsset(bundlePath, assetPath, typ string) (*ObjectInfo, error) {
	ents, err := e.Container(bundlePath)
	if err != nil {
		return nil, err
	}
	ap := strings.ToLower(assetPath)
	var first *ObjectInfo
	for _, en := range ents {
		if strings.ToLower(en.Path) != ap {
			continue
		}
		if first == nil {
			first = en.Obj
		}
		if typ == "" || e.TypeMatches(en.Obj, typ) {
			return en.Obj, nil
		}
	}
	if first != nil {
		return first, nil
	}
	return nil, errors.New("번들 목차에 그 에셋이 없어요")
}

// TypeMatches 는 짧은 형식 이름("Sprite", "SpriteAtlas", 스크립트 클래스)이 맞는지
func (e *Env) TypeMatches(o *ObjectInfo, typ string) bool {
	if i := strings.LastIndex(typ, "."); i >= 0 {
		typ = typ[i+1:]
	}
	tn := o.TypeName()
	if tn == typ {
		return true
	}
	if tn == "MonoBehaviour" {
		n, _ := e.ScriptClass(o, nil)
		return n == typ
	}
	return false
}

// TexInfo 는 텍스처 설명
type TexInfo struct {
	Name          string
	Width, Height int
	Format        int
}

func (t TexInfo) FormatName() string { return FormatName(t.Format) }

type texEnt struct {
	o   *ObjectInfo
	img *image.NRGBA
	ti  TexInfo
}

// TextureRaw 는 Texture2D 를 풀어 유니티 행 순서(아래 0행)로 돌려준다.
// 같은 아틀라스에서 스프라이트를 여럿 꺼낼 때 다시 풀지 않게 최근 몇 장은 들고 있다 (돌려준 그림은 고치지 말 것)
func (e *Env) TextureRaw(o *ObjectInfo) (*image.NRGBA, TexInfo, error) {
	e.mu.Lock()
	for _, t := range e.texs {
		if t.o == o {
			e.mu.Unlock()
			return t.img, t.ti, nil
		}
	}
	e.mu.Unlock()
	img, ti, err := e.textureRaw(o)
	if err == nil {
		e.mu.Lock()
		e.texs = append([]texEnt{{o, img, ti}}, e.texs...)
		total := 0
		for i, t := range e.texs {
			total += len(t.img.Pix)
			if i >= 6 || total > 96<<20 {
				e.texs = e.texs[:i]
				break
			}
		}
		e.mu.Unlock()
	}
	return img, ti, err
}

func (e *Env) textureRaw(o *ObjectInfo) (*image.NRGBA, TexInfo, error) {
	var ti TexInfo
	if o.TypeName() != "Texture2D" {
		return nil, ti, fmt.Errorf("%s 은(는) 텍스처가 아니에요", o.TypeName())
	}
	m, err := o.Read()
	if err != nil {
		return nil, ti, err
	}
	ti = TexInfo{Name: Str(m["m_Name"]), Width: int(Int(m["m_Width"])), Height: int(Int(m["m_Height"])), Format: int(Int(m["m_TextureFormat"]))}
	data, _ := m["image data"].([]byte)
	if sd := Map(m["m_StreamData"]); len(data) == 0 && sd != nil && Int(sd["size"]) > 0 {
		size := Int(sd["size"])
		if ti.Format != 28 && ti.Format != 29 {
			if n := level0Size(ti.Format, ti.Width, ti.Height); n > 0 && int64(n) < size {
				size = int64(n) // 첫 밉맵만
			}
		}
		if data, err = e.ReadStream(o.File, Str(sd["path"]), Int(sd["offset"]), size); err != nil {
			return nil, ti, err
		}
	}
	if len(data) == 0 {
		return nil, ti, errors.New("그림 데이터가 비어 있어요")
	}
	img, err := DecodeRaw(ti.Format, ti.Width, ti.Height, data)
	return img, ti, err
}

// Texture 는 보통 그림(위 0행)
func (e *Env) Texture(o *ObjectInfo) (*image.NRGBA, TexInfo, error) {
	raw, ti, err := e.TextureRaw(o)
	if err != nil {
		return nil, ti, err
	}
	return FlipV(raw), ti, nil
}

// SpriteInfo 는 스프라이트가 쓰는 텍스처와 영역
type SpriteInfo struct {
	Name     string
	Tex      *ObjectInfo
	X, Y     int
	W, H     int
	Rotation int // packingRotation (1 좌우, 2 상하, 3 180도, 4 90도)
	Atlas    string
}

// SpriteData 는 m_RD 또는 아틀라스(m_SpriteAtlas → m_RenderDataMap) 에서 텍스처 · 영역을 찾는다
func (e *Env) SpriteData(o *ObjectInfo) (*SpriteInfo, error) {
	if o.TypeName() != "Sprite" {
		return nil, fmt.Errorf("%s 은(는) 스프라이트가 아니에요", o.TypeName())
	}
	m, err := o.Read()
	if err != nil {
		return nil, err
	}
	si := &SpriteInfo{Name: Str(m["m_Name"])}
	rd := Map(m["m_RD"])
	from := o.File
	texPtr, rect, settings := rd["texture"], Map(rd["textureRect"]), Int(rd["settingsRaw"])
	if ao, err := e.Resolve(o.File, m["m_SpriteAtlas"]); err == nil {
		am, err := ao.Read()
		if err == nil {
			si.Atlas = Str(am["m_Name"])
			key := fmt.Sprint(m["m_RenderDataKey"])
			pairs, _ := am["m_RenderDataMap"].([][2]any)
			for _, p := range pairs {
				if fmt.Sprint(p[0]) == key {
					v := Map(p[1])
					texPtr, rect, settings = v["texture"], Map(v["textureRect"]), Int(v["settingsRaw"])
					from = ao.File
					break
				}
			}
		}
	} else if !errors.Is(err, ErrNull) {
		return nil, fmt.Errorf("스프라이트 아틀라스: %w", err)
	}
	tex, err := e.Resolve(from, texPtr)
	if err != nil {
		return nil, fmt.Errorf("스프라이트 텍스처: %w", err)
	}
	si.Tex = tex
	si.X, si.Y = int(Float(rect["x"])), int(Float(rect["y"])) // 게임 플러그인처럼 버림
	si.W, si.H = int(Float(rect["width"])), int(Float(rect["height"]))
	if settings&1 != 0 {
		si.Rotation = int(settings >> 2 & 15)
	}
	return si, nil
}

// Sprite 는 스프라이트를 잘라 보통 그림으로 (아틀라스 회전은 되돌린다)
func (e *Env) Sprite(o *ObjectInfo) (*image.NRGBA, *SpriteInfo, TexInfo, error) {
	si, err := e.SpriteData(o)
	if err != nil {
		return nil, nil, TexInfo{}, err
	}
	raw, ti, err := e.TextureRaw(si.Tex)
	if err != nil {
		return nil, si, ti, err
	}
	img := CropFlip(raw, si.X, si.Y, si.W, si.H)
	switch si.Rotation {
	case 1:
		FlipH(img)
	case 2:
		img = FlipV(img)
	case 3:
		FlipH(img)
		img = FlipV(img)
	case 4:
		img = Rotate90(img, true)
	}
	return img, si, ti, nil
}
