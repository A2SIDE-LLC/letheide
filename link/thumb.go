// 에셋 보기의 그림 미리보기: 게임에게 한 번 열어 달라고 한 뒤 작게 줄여 이 컴의 캐시에 둔다.
// 캐시는 이 컴 안(사용자 캐시 폴더)에만 있고 어디에도 올라가지 않는다.
package main

import (
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"time"
)

const thumbMax = 192

func thumbDir() string {
	d, err := os.UserCacheDir()
	if err != nil {
		d = os.TempDir()
	}
	return filepath.Join(d, "letheide-link", "thumbs")
}

var resPng = regexp.MustCompile(`^[a-z0-9]+\.png$`)

func (v *assetView) handleThumb(w http.ResponseWriter, r *http.Request) {
	k, t := r.URL.Query().Get("k"), r.URL.Query().Get("t")
	if k == "" || len(k) > 512 {
		http.Error(w, "bad", http.StatusBadRequest)
		return
	}
	sum := sha1.Sum([]byte(k + "\x00" + t))
	name := hex.EncodeToString(sum[:])
	dir := thumbDir()
	file, none := filepath.Join(dir, name+".png"), filepath.Join(dir, name+".none")
	serve := func() bool {
		if _, err := os.Stat(file); err == nil {
			w.Header().Set("Content-Type", "image/png")
			w.Header().Set("Cache-Control", "private, max-age=86400")
			http.ServeFile(w, r, file)
			return true
		}
		if _, err := os.Stat(none); err == nil {
			w.WriteHeader(http.StatusNoContent) // 그림이 아닌 에셋
			return true
		}
		return false
	}
	if serve() {
		return
	}
	v.thmu.Lock()
	defer v.thmu.Unlock()
	if r.Context().Err() != nil { // 기다리는 동안 화면에서 사라진 칸
		return
	}
	if serve() {
		return
	}
	b, err := v.ask(map[string]any{"op": "load", "key": k, "type": t}, 30*time.Second)
	if err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	var res struct {
		Png   string `json:"png"`
		Error string `json:"error"`
		PV    int    `json:"pv"` // 2 부터: 아틀라스에 뒤집혀 든 그림을 바로잡아 꺼내는 플러그인 — 그 전 판 결과는 캐시하지 않는다
	}
	json.Unmarshal(b, &res)
	os.MkdirAll(dir, 0o755)
	if res.Png == "" || !resPng.MatchString(res.Png) {
		if res.Error == "" && res.PV >= 2 {
			os.WriteFile(none, nil, 0o644)
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	f, err := os.Open(filepath.Join(v.l.assetsDir(), res.Png))
	if err != nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	img, err := png.Decode(f)
	f.Close()
	if err != nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	out, err := os.CreateTemp(dir, "tmp-*")
	if err != nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	png.Encode(out, shrink(img, thumbMax))
	out.Close()
	if res.PV < 2 {
		w.Header().Set("Content-Type", "image/png")
		http.ServeFile(w, r, out.Name())
		os.Remove(out.Name())
		return
	}
	os.Rename(out.Name(), file)
	serve()
}

// shrink: 긴 변이 lim 이 되게 상자 평균으로 줄인다 (작으면 그대로)
func shrink(src image.Image, lim int) image.Image {
	b := src.Bounds()
	sw, sh := b.Dx(), b.Dy()
	if sw <= lim && sh <= lim {
		return src
	}
	dw, dh := lim, lim
	if sw > sh {
		dh = (sh*lim + sw/2) / sw
	} else {
		dw = (sw*lim + sh/2) / sh
	}
	dw, dh = max(dw, 1), max(dh, 1)
	dst := image.NewNRGBA(image.Rect(0, 0, dw, dh))
	for y := 0; y < dh; y++ {
		y0, y1 := b.Min.Y+y*sh/dh, b.Min.Y+max((y+1)*sh/dh, y*sh/dh+1)
		for x := 0; x < dw; x++ {
			x0, x1 := b.Min.X+x*sw/dw, b.Min.X+max((x+1)*sw/dw, x*sw/dw+1)
			var r, g, bl, a, n uint64
			for yy := y0; yy < y1; yy++ {
				for xx := x0; xx < x1; xx++ {
					c := color.NRGBAModel.Convert(src.At(xx, yy)).(color.NRGBA)
					// 투명한 칸의 색이 섞여 테두리가 검게 번지지 않게 알파로 가중
					r += uint64(c.R) * uint64(c.A)
					g += uint64(c.G) * uint64(c.A)
					bl += uint64(c.B) * uint64(c.A)
					a += uint64(c.A)
					n++
				}
			}
			if a > 0 {
				dst.SetNRGBA(x, y, color.NRGBA{uint8(r / a), uint8(g / a), uint8(bl / a), uint8(a / n)})
			}
		}
	}
	return dst
}
