package unityfs

import "encoding/binary"

// BC1~BC5 · BC7 블록 풀기. out 은 4×4 RGBA (64바이트)

func rgb565(c uint16) (r, g, b int) {
	r = int(c>>11&31) * 255 / 31
	g = int(c>>5&63) * 255 / 63
	b = int(c&31) * 255 / 31
	return
}

// bc1Color 는 색 블록(8바이트)을 푼다. dxt1=false 면 BC3 안의 색 (언제나 4색)
func bc1Color(b []byte, out []byte, dxt1 bool) {
	c0, c1 := binary.LittleEndian.Uint16(b), binary.LittleEndian.Uint16(b[2:])
	var pal [4][4]int
	r0, g0, b0 := rgb565(c0)
	r1, g1, b1 := rgb565(c1)
	pal[0] = [4]int{r0, g0, b0, 255}
	pal[1] = [4]int{r1, g1, b1, 255}
	if c0 > c1 || !dxt1 {
		pal[2] = [4]int{(2*r0 + r1) / 3, (2*g0 + g1) / 3, (2*b0 + b1) / 3, 255}
		pal[3] = [4]int{(r0 + 2*r1) / 3, (g0 + 2*g1) / 3, (b0 + 2*b1) / 3, 255}
	} else {
		pal[2] = [4]int{(r0 + r1) / 2, (g0 + g1) / 2, (b0 + b1) / 2, 255}
		pal[3] = [4]int{0, 0, 0, 0}
	}
	sel := binary.LittleEndian.Uint32(b[4:])
	for i := 0; i < 16; i++ {
		p := pal[sel>>(2*i)&3]
		out[i*4], out[i*4+1], out[i*4+2], out[i*4+3] = byte(p[0]), byte(p[1]), byte(p[2]), byte(p[3])
	}
}

// bc4 는 한 채널 블록(8바이트)을 풀어 out[i*4+ch] 에 넣는다
func bc4(b []byte, out []byte, ch int, signed bool) {
	var a [8]int
	if signed {
		a[0], a[1] = int(int8(b[0])), int(int8(b[1]))
	} else {
		a[0], a[1] = int(b[0]), int(b[1])
	}
	if a[0] > a[1] {
		for i := 1; i < 7; i++ {
			a[i+1] = ((7-i)*a[0] + i*a[1]) / 7
		}
	} else {
		for i := 1; i < 5; i++ {
			a[i+1] = ((5-i)*a[0] + i*a[1]) / 5
		}
		if signed {
			a[6], a[7] = -127, 127
		} else {
			a[6], a[7] = 0, 255
		}
	}
	var bits uint64
	for i := 0; i < 6; i++ {
		bits |= uint64(b[2+i]) << (8 * i)
	}
	for i := 0; i < 16; i++ {
		v := a[bits>>(3*i)&7]
		if signed {
			v = (v + 127) * 255 / 254
		}
		out[i*4+ch] = byte(clamp(v, 0, 255))
	}
}

func clamp(v, lo, hi int) int {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

// ── BC7

var bc7Modes = [8]struct{ ns, pb, rb, isb, cb, ab, epb, spb, ib, ib2 int }{
	{3, 4, 0, 0, 4, 0, 1, 0, 3, 0},
	{2, 6, 0, 0, 6, 0, 0, 1, 3, 0},
	{3, 6, 0, 0, 5, 0, 0, 0, 2, 0},
	{2, 6, 0, 0, 7, 0, 1, 0, 2, 0},
	{1, 0, 2, 1, 5, 6, 0, 0, 2, 3},
	{1, 0, 2, 0, 7, 8, 0, 0, 2, 2},
	{1, 0, 0, 0, 7, 7, 1, 0, 4, 0},
	{2, 6, 0, 0, 5, 5, 1, 0, 2, 0},
}

var bc7Part2 = [64]uint16{
	0xCCCC, 0x8888, 0xEEEE, 0xECC8, 0xC880, 0xFEEC, 0xFEC8, 0xEC80, 0xC800, 0xFFEC, 0xFE80, 0xE800, 0xFFE8, 0xFF00, 0xFFF0, 0xF000,
	0xF710, 0x008E, 0x7100, 0x08CE, 0x008C, 0x7310, 0x3100, 0x8CCE, 0x088C, 0x3110, 0x6666, 0x366C, 0x17E8, 0x0FF0, 0x718E, 0x399C,
	0xAAAA, 0xF0F0, 0x5A5A, 0x33CC, 0x3C3C, 0x55AA, 0x9696, 0xA55A, 0x73CE, 0x13C8, 0x324C, 0x3BDC, 0x6996, 0xC33C, 0x9966, 0x0660,
	0x0272, 0x04E4, 0x4E40, 0x2720, 0xC936, 0x936C, 0x39C6, 0x639C, 0x9336, 0x9CC6, 0x817E, 0xE718, 0xCCF0, 0x0FCC, 0x7744, 0xEE22,
}

var bc7Part3 = [64]string{
	"0011001102212222", "0001001122112221", "0000200122112211", "0222002200110111", "0000000011221122", "0011001100220022", "0022002211111111", "0011001122112211",
	"0000000011112222", "0000111111112222", "0000111122222222", "0012001200120012", "0112011201120112", "0122012201220122", "0011011211221222", "0011200122002220",
	"0001001101121122", "0111001120012200", "0000112211221122", "0022002200221111", "0111011102220222", "0001000122212221", "0000001101220122", "0000110022102210",
	"0122012200110000", "0012001211222222", "0110122112210110", "0000011012211221", "0022110211020022", "0110011020022222", "0011012201220011", "0000200022112221",
	"0000000211221222", "0222002200120011", "0011001200220222", "0120012001200120", "0000111122220000", "0120120120120120", "0120201212010120", "0011220011220011",
	"0011112222000011", "0101010122222222", "0000000021212121", "0022112200221122", "0022001100220011", "0220122102201221", "0101222222220101", "0000212121212121",
	"0101010101012222", "0222011102220111", "0002111200021112", "0000211221122112", "0222011101110222", "0002111211120002", "0110011001102222", "0000000021122112",
	"0110011022222222", "0022001100110022", "0022112211220022", "0000000000002112", "0002000100020001", "0222122202221222", "0101222222222222", "0111201122012220",
}

var bc7Anchor2 = [64]int{
	15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15,
	15, 2, 8, 2, 2, 8, 8, 15, 2, 8, 2, 2, 8, 8, 2, 2,
	15, 15, 6, 8, 2, 8, 15, 15, 2, 8, 2, 2, 2, 15, 15, 6,
	6, 2, 6, 8, 15, 15, 2, 2, 15, 15, 15, 15, 15, 2, 2, 15,
}

var bc7Anchor3a = [64]int{
	3, 3, 15, 15, 8, 3, 15, 15, 8, 8, 6, 6, 6, 5, 3, 3,
	3, 3, 8, 15, 3, 3, 6, 10, 5, 8, 8, 6, 8, 5, 15, 15,
	8, 15, 3, 5, 6, 10, 8, 15, 15, 3, 15, 5, 15, 15, 15, 15,
	3, 15, 5, 5, 5, 8, 5, 10, 5, 10, 8, 13, 15, 12, 3, 3,
}

var bc7Anchor3b = [64]int{
	15, 8, 8, 3, 15, 15, 3, 8, 15, 15, 15, 15, 15, 15, 15, 8,
	15, 8, 15, 3, 15, 8, 15, 8, 3, 15, 6, 10, 15, 15, 10, 8,
	15, 3, 15, 10, 10, 8, 9, 10, 6, 15, 8, 15, 3, 6, 6, 8,
	15, 3, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 3, 15, 15, 8,
}

var bcWeights = [5][]int{
	nil, nil,
	{0, 21, 43, 64},
	{0, 9, 18, 27, 37, 46, 55, 64},
	{0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64},
}

type bitReader128 struct {
	lo, hi uint64
	pos    uint
}

func (b *bitReader128) get(n int) int {
	if n == 0 {
		return 0
	}
	var v uint64
	p := b.pos
	if p < 64 {
		v = b.lo >> p
		if p+uint(n) > 64 && p > 0 {
			v |= b.hi << (64 - p)
		}
	} else {
		v = b.hi >> (p - 64)
	}
	b.pos += uint(n)
	return int(v & (1<<uint(n) - 1))
}

func bc7Subset(ns, part, i int) int {
	switch ns {
	case 2:
		return int(bc7Part2[part] >> i & 1)
	case 3:
		return int(bc7Part3[part][i] - '0')
	}
	return 0
}

func bc7Anchor(ns, part, s int) int {
	if s == 0 {
		return 0
	}
	if ns == 2 {
		return bc7Anchor2[part]
	}
	if s == 1 {
		return bc7Anchor3a[part]
	}
	return bc7Anchor3b[part]
}

func bc7(blk []byte, out []byte) {
	br := &bitReader128{lo: binary.LittleEndian.Uint64(blk), hi: binary.LittleEndian.Uint64(blk[8:])}
	mode := 0
	for mode < 8 && br.get(1) == 0 {
		mode++
	}
	if mode >= 8 {
		for i := range out[:64] {
			out[i] = 0
		}
		return
	}
	md := bc7Modes[mode]
	part := br.get(md.pb)
	rot := br.get(md.rb)
	isb := br.get(md.isb)
	ns := md.ns
	var ep [3][2][4]int
	for c := 0; c < 3; c++ {
		for s := 0; s < ns; s++ {
			for k := 0; k < 2; k++ {
				ep[s][k][c] = br.get(md.cb)
			}
		}
	}
	for s := 0; s < ns; s++ {
		for k := 0; k < 2; k++ {
			if md.ab > 0 {
				ep[s][k][3] = br.get(md.ab)
			} else {
				ep[s][k][3] = 255
			}
		}
	}
	cb, ab := md.cb, md.ab
	if md.epb > 0 {
		for s := 0; s < ns; s++ {
			for k := 0; k < 2; k++ {
				p := br.get(1)
				for c := 0; c < 4; c++ {
					if c == 3 && md.ab == 0 {
						continue
					}
					ep[s][k][c] = ep[s][k][c]<<1 | p
				}
			}
		}
		cb++
		if ab > 0 {
			ab++
		}
	} else if md.spb > 0 {
		for s := 0; s < ns; s++ {
			p := br.get(1)
			for k := 0; k < 2; k++ {
				for c := 0; c < 3; c++ {
					ep[s][k][c] = ep[s][k][c]<<1 | p
				}
			}
		}
		cb++
	}
	for s := 0; s < ns; s++ {
		for k := 0; k < 2; k++ {
			for c := 0; c < 4; c++ {
				bits := cb
				if c == 3 {
					if md.ab == 0 {
						continue
					}
					bits = ab
				}
				v := ep[s][k][c] << (8 - bits)
				ep[s][k][c] = v | v>>bits
			}
		}
	}
	var idx1, idx2 [16]int
	for i := 0; i < 16; i++ {
		s := bc7Subset(ns, part, i)
		n := md.ib
		if i == bc7Anchor(ns, part, s) {
			n--
		}
		idx1[i] = br.get(n)
	}
	if md.ib2 > 0 {
		for i := 0; i < 16; i++ {
			n := md.ib2
			if i == 0 {
				n--
			}
			idx2[i] = br.get(n)
		}
	}
	for i := 0; i < 16; i++ {
		s := bc7Subset(ns, part, i)
		var px [4]int
		cw := bcWeights[md.ib][idx1[i]]
		aw := cw
		if md.ib2 > 0 {
			aw = bcWeights[md.ib2][idx2[i]]
			if isb != 0 {
				cw, aw = aw, cw
			}
		}
		for c := 0; c < 4; c++ {
			w := cw
			if c == 3 {
				w = aw
			}
			px[c] = (ep[s][0][c]*(64-w) + ep[s][1][c]*w + 32) >> 6
		}
		switch rot {
		case 1:
			px[0], px[3] = px[3], px[0]
		case 2:
			px[1], px[3] = px[3], px[1]
		case 3:
			px[2], px[3] = px[3], px[2]
		}
		for c := 0; c < 4; c++ {
			out[i*4+c] = byte(px[c])
		}
	}
}
