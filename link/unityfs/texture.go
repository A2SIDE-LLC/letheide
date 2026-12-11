package unityfs

import (
	"encoding/binary"
	"errors"
	"fmt"
	"image"
	"math"
)

// 유니티 TextureFormat 번호 → 이름
var FormatNames = map[int]string{
	1: "Alpha8", 2: "ARGB4444", 3: "RGB24", 4: "RGBA32", 5: "ARGB32", 6: "ARGBFloat", 7: "RGB565", 8: "BGR24", 9: "R16",
	10: "DXT1", 11: "DXT3", 12: "DXT5", 13: "RGBA4444", 14: "BGRA32", 15: "RHalf", 16: "RGHalf", 17: "RGBAHalf",
	18: "RFloat", 19: "RGFloat", 20: "RGBAFloat", 21: "YUY2", 22: "RGB9e5Float", 23: "RGBFloat", 24: "BC6H", 25: "BC7",
	26: "BC4", 27: "BC5", 28: "DXT1Crunched", 29: "DXT5Crunched", 30: "PVRTC_RGB2", 31: "PVRTC_RGBA2", 32: "PVRTC_RGB4",
	33: "PVRTC_RGBA4", 34: "ETC_RGB4", 35: "ATC_RGB4", 36: "ATC_RGBA8", 41: "EAC_R", 42: "EAC_R_SIGNED", 43: "EAC_RG",
	44: "EAC_RG_SIGNED", 45: "ETC2_RGB", 46: "ETC2_RGBA1", 47: "ETC2_RGBA8", 48: "ASTC_RGB_4x4", 49: "ASTC_RGB_5x5",
	50: "ASTC_RGB_6x6", 51: "ASTC_RGB_8x8", 52: "ASTC_RGB_10x10", 53: "ASTC_RGB_12x12", 54: "ASTC_RGBA_4x4",
	55: "ASTC_RGBA_5x5", 56: "ASTC_RGBA_6x6", 57: "ASTC_RGBA_8x8", 58: "ASTC_RGBA_10x10", 59: "ASTC_RGBA_12x12",
	60: "ETC_RGB4_3DS", 61: "ETC_RGBA8_3DS", 62: "RG16", 63: "R8", 64: "ETC_RGB4Crunched", 65: "ETC2_RGBA8Crunched",
	66: "ASTC_HDR_4x4", 67: "ASTC_HDR_5x5", 68: "ASTC_HDR_6x6", 69: "ASTC_HDR_8x8", 70: "ASTC_HDR_10x10",
	71: "ASTC_HDR_12x12", 72: "RG32", 73: "RGB48", 74: "RGBA64", 75: "R8_SIGNED", 76: "RG16_SIGNED", 77: "RGB24_SIGNED",
	78: "RGBA32_SIGNED", 79: "R16_SIGNED", 80: "RG32_SIGNED", 81: "RGB48_SIGNED", 82: "RGBA64_SIGNED",
}

func FormatName(f int) string {
	if s, ok := FormatNames[f]; ok {
		return s
	}
	return fmt.Sprintf("형식%d", f)
}

// ErrUnsupported 는 아직 못 푸는 형식
type ErrUnsupported struct{ Format string }

func (e ErrUnsupported) Error() string { return "아직 못 푸는 텍스처 형식 " + e.Format }

// 픽셀당 바이트 (블록 압축이면 0)
var bpp = map[int]int{1: 1, 2: 2, 3: 3, 4: 4, 5: 4, 7: 2, 9: 2, 13: 2, 14: 4, 15: 2, 16: 4, 17: 8, 18: 4, 19: 8, 20: 16, 62: 2, 63: 1, 72: 4, 73: 6, 74: 8}

// level0Size 는 첫 밉맵의 바이트 수
func level0Size(f, w, h int) int {
	switch f {
	case 10, 26:
		return ((w + 3) / 4) * ((h + 3) / 4) * 8
	case 12, 25, 27:
		return ((w + 3) / 4) * ((h + 3) / 4) * 16
	}
	return w * h * bpp[f]
}

// DecodeRaw 는 텍스처 데이터를 풀어 유니티 행 순서(0행 = 아래) 그대로 돌려준다
func DecodeRaw(f, w, h int, data []byte) (*image.NRGBA, error) {
	if w <= 0 || h <= 0 || w > 16384 || h > 16384 {
		return nil, errors.New("그림 크기가 이상해요")
	}
	switch f {
	case 28, 29:
		return decodeCrunch(data, w, h)
	}
	need := level0Size(f, w, h)
	if need == 0 {
		return nil, ErrUnsupported{FormatName(f)}
	}
	if len(data) < need {
		return nil, fmt.Errorf("그림 데이터가 모자라요 (%d/%d)", len(data), need)
	}
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	px := img.Pix
	le := binary.LittleEndian
	n := w * h
	switch f {
	case 1: // Alpha8
		for i := 0; i < n; i++ {
			px[i*4], px[i*4+1], px[i*4+2], px[i*4+3] = 255, 255, 255, data[i]
		}
	case 63: // R8
		for i := 0; i < n; i++ {
			px[i*4], px[i*4+3] = data[i], 255
		}
	case 62: // RG16
		for i := 0; i < n; i++ {
			px[i*4], px[i*4+1], px[i*4+3] = data[i*2], data[i*2+1], 255
		}
	case 9: // R16
		for i := 0; i < n; i++ {
			px[i*4], px[i*4+3] = byte(le.Uint16(data[i*2:])>>8), 255
		}
	case 72: // RG32
		for i := 0; i < n; i++ {
			px[i*4], px[i*4+1], px[i*4+3] = byte(le.Uint16(data[i*4:])>>8), byte(le.Uint16(data[i*4+2:])>>8), 255
		}
	case 73, 74: // RGB48 · RGBA64
		c := 3
		if f == 74 {
			c = 4
		}
		for i := 0; i < n; i++ {
			for k := 0; k < c; k++ {
				px[i*4+k] = byte(le.Uint16(data[(i*c+k)*2:]) >> 8)
			}
			if c == 3 {
				px[i*4+3] = 255
			}
		}
	case 3: // RGB24
		for i := 0; i < n; i++ {
			px[i*4], px[i*4+1], px[i*4+2], px[i*4+3] = data[i*3], data[i*3+1], data[i*3+2], 255
		}
	case 4: // RGBA32
		copy(px, data[:n*4])
	case 5: // ARGB32
		for i := 0; i < n; i++ {
			px[i*4], px[i*4+1], px[i*4+2], px[i*4+3] = data[i*4+1], data[i*4+2], data[i*4+3], data[i*4]
		}
	case 14: // BGRA32
		for i := 0; i < n; i++ {
			px[i*4], px[i*4+1], px[i*4+2], px[i*4+3] = data[i*4+2], data[i*4+1], data[i*4], data[i*4+3]
		}
	case 2, 13: // ARGB4444 · RGBA4444
		for i := 0; i < n; i++ {
			v := le.Uint16(data[i*2:])
			a, r, g, b := v>>12, v>>8&15, v>>4&15, v&15
			if f == 13 {
				r, g, b, a = v>>12, v>>8&15, v>>4&15, v&15
			}
			px[i*4], px[i*4+1], px[i*4+2], px[i*4+3] = byte(r*17), byte(g*17), byte(b*17), byte(a*17)
		}
	case 7: // RGB565
		for i := 0; i < n; i++ {
			r, g, b := rgb565(le.Uint16(data[i*2:]))
			px[i*4], px[i*4+1], px[i*4+2], px[i*4+3] = byte(r), byte(g), byte(b), 255
		}
	case 15, 16, 17: // 반정밀도
		c := map[int]int{15: 1, 16: 2, 17: 4}[f]
		for i := 0; i < n; i++ {
			for k := 0; k < c; k++ {
				px[i*4+k] = unit(half(le.Uint16(data[(i*c+k)*2:])))
			}
			if c < 4 {
				px[i*4+3] = 255
			}
		}
	case 18, 19, 20: // 실수
		c := map[int]int{18: 1, 19: 2, 20: 4}[f]
		for i := 0; i < n; i++ {
			for k := 0; k < c; k++ {
				px[i*4+k] = unit(float64(math.Float32frombits(le.Uint32(data[(i*c+k)*4:]))))
			}
			if c < 4 {
				px[i*4+3] = 255
			}
		}
	case 10, 12, 26, 27, 25:
		bs := 16
		if f == 10 || f == 26 {
			bs = 8
		}
		var blk [64]byte
		bw := (w + 3) / 4
		for by := 0; by < (h+3)/4; by++ {
			for bx := 0; bx < bw; bx++ {
				b := data[(by*bw+bx)*bs:]
				switch f {
				case 10:
					bc1Color(b, blk[:], true)
				case 12:
					bc1Color(b[8:], blk[:], false)
					bc4(b, blk[:], 3, false)
				case 26:
					for i := 0; i < 16; i++ {
						blk[i*4+1], blk[i*4+2], blk[i*4+3] = 0, 0, 255
					}
					bc4(b, blk[:], 0, false)
				case 27:
					for i := 0; i < 16; i++ {
						blk[i*4+2], blk[i*4+3] = 0, 255
					}
					bc4(b, blk[:], 0, false)
					bc4(b[8:], blk[:], 1, false)
				case 25:
					bc7(b, blk[:])
				}
				putBlock(img, bx*4, by*4, blk[:])
			}
		}
	default:
		return nil, ErrUnsupported{FormatName(f)}
	}
	return img, nil
}

func putBlock(img *image.NRGBA, x0, y0 int, blk []byte) {
	w, h := img.Rect.Dx(), img.Rect.Dy()
	for y := 0; y < 4 && y0+y < h; y++ {
		for x := 0; x < 4 && x0+x < w; x++ {
			o := (y0+y)*img.Stride + (x0+x)*4
			copy(img.Pix[o:o+4], blk[(y*4+x)*4:(y*4+x)*4+4])
		}
	}
}

func half(h uint16) float64 {
	s := h >> 15
	e := int(h >> 10 & 31)
	m := float64(h & 1023)
	var v float64
	switch e {
	case 0:
		v = m / 1024 * math.Pow(2, -14)
	case 31:
		v = math.Inf(1)
	default:
		v = (1 + m/1024) * math.Pow(2, float64(e-15))
	}
	if s != 0 {
		v = -v
	}
	return v
}

func unit(v float64) byte {
	if v != v || v < 0 {
		return 0
	}
	if v > 1 {
		return 255
	}
	return byte(v*255 + 0.5)
}

// FlipV 는 위아래를 뒤집은 새 그림 (유니티 0행=아래 → 보통 그림)
func FlipV(src *image.NRGBA) *image.NRGBA {
	w, h := src.Rect.Dx(), src.Rect.Dy()
	dst := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		copy(dst.Pix[y*dst.Stride:y*dst.Stride+w*4], src.Pix[(h-1-y)*src.Stride:][:w*4])
	}
	return dst
}

// FlipH 는 좌우를 뒤집는다 (제자리)
func FlipH(img *image.NRGBA) {
	w, h := img.Rect.Dx(), img.Rect.Dy()
	for y := 0; y < h; y++ {
		row := img.Pix[y*img.Stride:]
		for x := 0; x < w/2; x++ {
			a, b := x*4, (w-1-x)*4
			for k := 0; k < 4; k++ {
				row[a+k], row[b+k] = row[b+k], row[a+k]
			}
		}
	}
}

// Rotate90 은 시계 반대 방향 90도 돌린 새 그림
func Rotate90(src *image.NRGBA, cw bool) *image.NRGBA {
	w, h := src.Rect.Dx(), src.Rect.Dy()
	dst := image.NewNRGBA(image.Rect(0, 0, h, w))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			var nx, ny int
			if cw {
				nx, ny = h-1-y, x
			} else {
				nx, ny = y, w-1-x
			}
			copy(dst.Pix[ny*dst.Stride+nx*4:][:4], src.Pix[y*src.Stride+x*4:][:4])
		}
	}
	return dst
}

// CropFlip 은 유니티 좌표(아래 0) 사각형을 잘라 보통 그림(위 0)으로 돌려준다
func CropFlip(raw *image.NRGBA, x, y, w, h int) *image.NRGBA {
	W, H := raw.Rect.Dx(), raw.Rect.Dy()
	x, y = clamp(x, 0, W), clamp(y, 0, H)
	w, h = clamp(w, 0, W-x), clamp(h, 0, H-y)
	dst := image.NewNRGBA(image.Rect(0, 0, w, h))
	for r := 0; r < h; r++ {
		sy := y + h - 1 - r
		copy(dst.Pix[r*dst.Stride:][:w*4], raw.Pix[sy*raw.Stride+x*4:][:w*4])
	}
	return dst
}
