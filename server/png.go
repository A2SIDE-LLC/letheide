package main

import (
	"bytes"
	"image"
	"image/color"
	"image/draw"
	_ "image/gif"
	_ "image/jpeg"
	"image/png"
	"os"
)

// pngTrouble 은 Motions 플러그인이 못 읽는 PNG(팔레트·16비트·인터레이스)인지 본다.
func pngTrouble(b []byte) string {
	if len(b) < 33 || !bytes.Equal(b[:8], []byte("\x89PNG\r\n\x1a\n")) {
		return "PNG 가 아님"
	}
	depth, ctype, interlace := b[24], b[25], b[28]
	switch {
	case ctype == 3:
		return "팔레트(인덱스) PNG"
	case depth == 16:
		return "16비트 PNG"
	case interlace != 0:
		return "인터레이스 PNG"
	}
	return ""
}

// normalizePNG 는 게임이 못 읽는 형식이면 8비트 RGBA 로 다시 저장한다.
// JPEG·GIF 도 받아서 PNG 로 바꾼다. note 는 무엇을 바꿨는지.
func normalizePNG(b []byte) ([]byte, string, error) {
	trouble := pngTrouble(b)
	if trouble == "" {
		return b, "", nil
	}
	img, _, err := image.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, "", err
	}
	rgba := image.NewNRGBA(img.Bounds())
	draw.Draw(rgba, rgba.Bounds(), img, img.Bounds().Min, draw.Src)
	var out bytes.Buffer
	if err := png.Encode(&out, rgba); err != nil {
		return nil, "", err
	}
	return out.Bytes(), trouble + " → 8비트 RGBA 로 변환", nil
}

func pngFileTrouble(p string) string {
	f, err := os.Open(p)
	if err != nil {
		return ""
	}
	defer f.Close()
	head := make([]byte, 33)
	n, _ := f.Read(head)
	return pngTrouble(head[:n])
}

// shrinkPNG 는 가로가 maxW 보다 크면 줄인다 (AI 에게 보낼 화면 크기 줄이기)
func shrinkPNG(b []byte, maxW int) ([]byte, error) {
	src, err := png.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	sb := src.Bounds()
	if sb.Dx() <= maxW {
		return b, nil
	}
	w, h := maxW, sb.Dy()*maxW/sb.Dx()
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	// 상자 평균 축소
	for y := 0; y < h; y++ {
		y0, y1 := sb.Min.Y+y*sb.Dy()/h, sb.Min.Y+(y+1)*sb.Dy()/h
		for x := 0; x < w; x++ {
			x0, x1 := sb.Min.X+x*sb.Dx()/w, sb.Min.X+(x+1)*sb.Dx()/w
			var r, g, bl, a, n uint32
			for yy := y0; yy < y1; yy++ {
				for xx := x0; xx < x1; xx++ {
					cr, cg, cb, ca := src.At(xx, yy).RGBA()
					r, g, bl, a, n = r+cr, g+cg, bl+cb, a+ca, n+1
				}
			}
			if n == 0 {
				n = 1
			}
			dst.SetRGBA(x, y, color.RGBA{uint8(r / n >> 8), uint8(g / n >> 8), uint8(bl / n >> 8), uint8(a / n >> 8)})
		}
	}
	var out bytes.Buffer
	if err := png.Encode(&out, dst); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}
