package unityfs

import (
	"errors"
	"image"
)

// crunch (유니티판 crn_decomp.h) → DXT1/DXT5 블록 → 그림.
// 유니티 2017.3 부터의 crunch: 끝점은 왼쪽·위 참조(2×2 묶음마다 참조 기호), 선택자는 XOR 차분.

var errCrunch = errors.New("crunch 데이터가 깨졌어요")

// ── 비트 읽기 · 정적 허프만

type crnCodec struct {
	b      []byte
	p      int
	buf    uint64
	cnt    uint
	broken bool
}

func (c *crnCodec) fill(n uint) {
	for c.cnt < n {
		var v byte
		if c.p < len(c.b) {
			v = c.b[c.p]
		}
		c.p++
		c.buf |= uint64(v) << (56 - c.cnt)
		c.cnt += 8
	}
}

func (c *crnCodec) bits(n uint) uint32 {
	if n == 0 {
		return 0
	}
	c.fill(n)
	v := uint32(c.buf >> (64 - n))
	c.buf <<= n
	c.cnt -= n
	return v
}

type huff struct {
	syms  []uint16 // 길이 → 기호 순서
	first [18]int  // 길이별 첫 부호
	count [18]int
	start [18]int // syms 안 시작
	total int
}

func newHuff(sizes []uint8) (*huff, bool) {
	h := &huff{total: len(sizes)}
	for _, s := range sizes {
		if s > 16 {
			return nil, false
		}
		h.count[s]++
	}
	h.count[0] = 0
	code, idx := 0, 0
	for l := 1; l <= 16; l++ {
		h.first[l] = code
		h.start[l] = idx
		code = (code + h.count[l]) << 1
		idx += h.count[l]
	}
	h.syms = make([]uint16, idx)
	pos := h.start
	for s, l := range sizes {
		if l > 0 {
			h.syms[pos[l]] = uint16(s)
			pos[l]++
		}
	}
	return h, true
}

func (c *crnCodec) decode(h *huff) uint32 {
	if h == nil || len(h.syms) == 0 {
		c.broken = true
		return 0
	}
	c.fill(16)
	for l := uint(1); l <= 16; l++ {
		code := int(c.buf >> (64 - l))
		if d := code - h.first[l]; d >= 0 && d < h.count[l] {
			c.buf <<= l
			c.cnt -= l
			return uint32(h.syms[h.start[l]+d])
		}
	}
	c.broken = true
	return 0
}

var crnMostProbable = [21]int{17, 18, 19, 20, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15, 16}

func (c *crnCodec) model() (*huff, error) {
	total := int(c.bits(14))
	if total == 0 {
		return &huff{}, nil
	}
	sizes := make([]uint8, total)
	n := int(c.bits(5))
	if n < 1 || n > 21 {
		return nil, errCrunch
	}
	cl := make([]uint8, 21)
	for i := 0; i < n; i++ {
		cl[crnMostProbable[i]] = uint8(c.bits(3))
	}
	dm, ok := newHuff(cl)
	if !ok {
		return nil, errCrunch
	}
	for ofs := 0; ofs < total; {
		rem := total - ofs
		code := c.decode(dm)
		if c.broken {
			return nil, errCrunch
		}
		switch {
		case code <= 16:
			sizes[ofs] = uint8(code)
			ofs++
		case code == 17:
			l := int(c.bits(3)) + 3
			if l > rem {
				return nil, errCrunch
			}
			ofs += l
		case code == 18:
			l := int(c.bits(7)) + 11
			if l > rem {
				return nil, errCrunch
			}
			ofs += l
		case code == 19 || code == 20:
			var l int
			if code == 19 {
				l = int(c.bits(2)) + 3
			} else {
				l = int(c.bits(6)) + 7
			}
			if ofs == 0 || l > rem || sizes[ofs-1] == 0 {
				return nil, errCrunch
			}
			for e := ofs + l; ofs < e; ofs++ {
				sizes[ofs] = sizes[ofs-1]
			}
		default:
			return nil, errCrunch
		}
	}
	h, ok := newHuff(sizes)
	if !ok {
		return nil, errCrunch
	}
	return h, nil
}

// ── 머리

type crnPal struct{ ofs, size, num uint32 }

type crnHeader struct {
	w, h          int
	levels, faces int
	format        int
	colorEP       crnPal
	colorSel      crnPal
	alphaEP       crnPal
	alphaSel      crnPal
	tablesSize    uint32
	tablesOfs     uint32
	levelOfs      []uint32
	dataSize      uint32
}

func be(b []byte, n int) uint32 {
	var v uint32
	for i := 0; i < n; i++ {
		v = v<<8 | uint32(b[i])
	}
	return v
}

func crnParse(d []byte) (*crnHeader, error) {
	if len(d) < 74 || d[0] != 'H' || d[1] != 'x' {
		return nil, errors.New("crunch 머리가 아니에요")
	}
	h := &crnHeader{}
	hs := be(d[2:], 2)
	h.dataSize = be(d[6:], 4)
	h.w, h.h = int(be(d[12:], 2)), int(be(d[14:], 2))
	h.levels, h.faces, h.format = int(d[16]), int(d[17]), int(d[18])
	pal := func(o int) crnPal { return crnPal{be(d[o:], 3), be(d[o+3:], 3), be(d[o+6:], 2)} }
	h.colorEP, h.colorSel, h.alphaEP, h.alphaSel = pal(33), pal(41), pal(49), pal(57)
	h.tablesSize, h.tablesOfs = be(d[65:], 2), be(d[67:], 3)
	if h.levels < 1 || int(hs) < 70+4*h.levels || len(d) < 70+4*h.levels {
		return nil, errCrunch
	}
	for i := 0; i < h.levels; i++ {
		h.levelOfs = append(h.levelOfs, be(d[70+4*i:], 4))
	}
	if int(h.dataSize) > len(d) {
		h.dataSize = uint32(len(d))
	}
	return h, nil
}

func sub(d []byte, ofs, size uint32) ([]byte, error) {
	if uint64(ofs)+uint64(size) > uint64(len(d)) {
		return nil, errCrunch
	}
	return d[ofs : ofs+size], nil
}

var dxt1FromLinear = [4]uint32{0, 2, 3, 1}
var dxt5FromLinear = [8]uint32{0, 2, 3, 4, 5, 6, 7, 1}

// crnUnpackDXT 는 첫 밉맵을 DXT 블록 배열로 푼다 (DXT1=8, DXT5=16 바이트 블록)
func crnUnpackDXT(d []byte) (blocks []uint32, hd *crnHeader, err error) {
	defer func() {
		if recover() != nil {
			blocks, err = nil, errCrunch
		}
	}()
	h, err := crnParse(d)
	if err != nil {
		return nil, nil, err
	}
	if h.format != 0 && h.format != 2 {
		return nil, nil, errors.New("이 crunch 형식은 아직 못 풀어요")
	}
	dxt5 := h.format == 2
	tb, err := sub(d, h.tablesOfs, h.tablesSize)
	if err != nil {
		return nil, nil, err
	}
	tc := &crnCodec{b: tb}
	refDM, err := tc.model()
	if err != nil {
		return nil, nil, err
	}
	var epDM, selDM [2]*huff
	if h.colorEP.num == 0 || (dxt5 && h.alphaEP.num == 0) {
		return nil, nil, errCrunch
	}
	if epDM[0], err = tc.model(); err != nil {
		return nil, nil, err
	}
	if selDM[0], err = tc.model(); err != nil {
		return nil, nil, err
	}
	if h.alphaEP.num > 0 {
		if epDM[1], err = tc.model(); err != nil {
			return nil, nil, err
		}
		if selDM[1], err = tc.model(); err != nil {
			return nil, nil, err
		}
	}
	// 색 끝점
	b, err := sub(d, h.colorEP.ofs, h.colorEP.size)
	if err != nil {
		return nil, nil, err
	}
	c := &crnCodec{b: b}
	dm0, err := c.model()
	if err != nil {
		return nil, nil, err
	}
	dm1, err := c.model()
	if err != nil {
		return nil, nil, err
	}
	colorEP := make([]uint32, h.colorEP.num)
	var a0, b0, c0, d0, e0, f0 uint32
	for i := range colorEP {
		a0 = (a0 + c.decode(dm0)) & 31
		b0 = (b0 + c.decode(dm1)) & 63
		c0 = (c0 + c.decode(dm0)) & 31
		d0 = (d0 + c.decode(dm0)) & 31
		e0 = (e0 + c.decode(dm1)) & 63
		f0 = (f0 + c.decode(dm0)) & 31
		colorEP[i] = c0 | b0<<5 | a0<<11 | f0<<16 | e0<<21 | d0<<27
	}
	// 색 선택자 (4비트 기호 8개를 XOR 로 쌓는다, 선형 순서 → DXT 순서)
	if b, err = sub(d, h.colorSel.ofs, h.colorSel.size); err != nil {
		return nil, nil, err
	}
	c = &crnCodec{b: b}
	sdm, err := c.model()
	if err != nil {
		return nil, nil, err
	}
	colorSel := make([]uint32, h.colorSel.num)
	var s uint32
	for i := range colorSel {
		for j := uint(0); j < 32; j += 4 {
			s ^= c.decode(sdm) << j
		}
		var v uint32
		for k := uint(0); k < 32; k += 2 {
			v |= dxt1FromLinear[s>>k&3] << k
		}
		colorSel[i] = v
	}
	if c.broken {
		return nil, nil, errCrunch
	}
	var alphaEP []uint32
	var alphaSel []uint32 // 선택자 하나 = 48비트 → [2]uint32 (아래 32, 위 16)
	if h.alphaEP.num > 0 {
		if b, err = sub(d, h.alphaEP.ofs, h.alphaEP.size); err != nil {
			return nil, nil, err
		}
		c = &crnCodec{b: b}
		adm, err := c.model()
		if err != nil {
			return nil, nil, err
		}
		alphaEP = make([]uint32, h.alphaEP.num)
		var a, bb uint32
		for i := range alphaEP {
			a = (a + c.decode(adm)) & 255
			bb = (bb + c.decode(adm)) & 255
			alphaEP[i] = a | bb<<8
		}
		if b, err = sub(d, h.alphaSel.ofs, h.alphaSel.size); err != nil {
			return nil, nil, err
		}
		c = &crnCodec{b: b}
		asd, err := c.model()
		if err != nil {
			return nil, nil, err
		}
		alphaSel = make([]uint32, h.alphaSel.num*2)
		var s0l, s1l uint32
		for i := 0; i < int(h.alphaSel.num); i++ {
			var s0, s1 uint32
			for j := uint(0); j < 24; j += 6 {
				s0l ^= c.decode(asd) << j
			}
			for j := uint(0); j < 24; j += 3 {
				s0 |= dxt5FromLinear[s0l>>j&7] << j
			}
			for j := uint(0); j < 24; j += 6 {
				s1l ^= c.decode(asd) << j
			}
			for j := uint(0); j < 24; j += 3 {
				s1 |= dxt5FromLinear[s1l>>j&7] << j
			}
			v := uint64(s0) | uint64(s1)<<24
			alphaSel[i*2], alphaSel[i*2+1] = uint32(v), uint32(v>>32)
		}
		if c.broken {
			return nil, nil, errCrunch
		}
	}
	// 첫 밉맵
	end := h.dataSize
	if h.levels > 1 {
		end = h.levelOfs[1]
	}
	if h.levelOfs[0] > end {
		return nil, nil, errCrunch
	}
	c = &crnCodec{b: d[h.levelOfs[0]:end]}
	bw, bh := (h.w+3)/4, (h.h+3)/4
	W, H := (bw+1)&^1, (bh+1)&^1
	words := 2
	if dxt5 {
		words = 4
	}
	blocks = make([]uint32, bw*bh*words)
	type buf struct{ ref, ci, ai uint32 }
	row := make([]buf, W)
	var ci, ai, group uint32
	nc, na := uint32(len(colorEP)), uint32(len(alphaEP))
	for y := 0; y < H; y++ {
		for x := 0; x < W; x++ {
			if y&1 == 0 && x&1 == 0 {
				group = c.decode(refDM)
			}
			bf := &row[x]
			var ref uint32
			if y&1 != 0 {
				ref = bf.ref
			} else {
				ref = group & 3
				group >>= 2
				bf.ref = group & 3
				group >>= 2
			}
			switch ref {
			case 0:
				ci += c.decode(epDM[0])
				if ci >= nc {
					ci -= nc
				}
				bf.ci = ci
				if dxt5 {
					ai += c.decode(epDM[1])
					if ai >= na {
						ai -= na
					}
					bf.ai = ai
				}
			case 1:
				bf.ci, bf.ai = ci, ai
			default:
				ci, ai = bf.ci, bf.ai
			}
			cs := c.decode(selDM[0])
			var as uint32
			if dxt5 {
				as = c.decode(selDM[1])
			}
			if c.broken || ci >= nc || cs >= uint32(len(colorSel)) || (dxt5 && (ai >= na || int(as)*2 >= len(alphaSel))) {
				return nil, nil, errCrunch
			}
			if x < bw && y < bh {
				o := (y*bw + x) * words
				if dxt5 {
					blocks[o] = alphaEP[ai] | alphaSel[as*2]<<16
					blocks[o+1] = alphaSel[as*2]>>16 | alphaSel[as*2+1]<<16
					o += 2
				}
				blocks[o] = colorEP[ci]
				blocks[o+1] = colorSel[cs]
			}
		}
	}
	return blocks, h, nil
}

func decodeCrunch(d []byte, w, h int) (*image.NRGBA, error) {
	blocks, hd, err := crnUnpackDXT(d)
	if err != nil {
		return nil, err
	}
	if hd.w != w || hd.h != h {
		w, h = hd.w, hd.h
	}
	raw := make([]byte, len(blocks)*4)
	for i, v := range blocks {
		raw[i*4], raw[i*4+1], raw[i*4+2], raw[i*4+3] = byte(v), byte(v>>8), byte(v>>16), byte(v>>24)
	}
	f := 10
	if hd.format == 2 {
		f = 12
	}
	return DecodeRaw(f, w, h, raw)
}
