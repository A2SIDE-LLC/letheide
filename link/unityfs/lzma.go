package unityfs

import "errors"

// LZMA 풀기 (LzmaSpec 그대로). 유니티 블록 = 속성 5바이트 + 범위 부호, 풀린 크기는 미리 안다

var errLZMA = errors.New("lzma: 깨진 데이터")

type rangeDec struct {
	b         []byte
	p         int
	rng, code uint32
}

func (r *rangeDec) next() uint32 {
	if r.p >= len(r.b) {
		r.p++
		return 0
	}
	c := r.b[r.p]
	r.p++
	return uint32(c)
}

func (r *rangeDec) norm() {
	if r.rng < 1<<24 {
		r.rng <<= 8
		r.code = r.code<<8 | r.next()
	}
}

func (r *rangeDec) bit(p *uint16) uint32 {
	bound := (r.rng >> 11) * uint32(*p)
	var b uint32
	if r.code < bound {
		r.rng = bound
		*p += (2048 - *p) >> 5
	} else {
		r.rng -= bound
		r.code -= bound
		*p -= *p >> 5
		b = 1
	}
	r.norm()
	return b
}

func (r *rangeDec) direct(n int) uint32 {
	var res uint32
	for ; n > 0; n-- {
		r.rng >>= 1
		r.code -= r.rng
		t := 0 - (r.code >> 31)
		r.code += r.rng & t
		res = res<<1 + t + 1
		r.norm()
	}
	return res
}

func probs(n int) []uint16 {
	p := make([]uint16, n)
	for i := range p {
		p[i] = 1024
	}
	return p
}

func (r *rangeDec) tree(p []uint16, bits int) uint32 {
	m := uint32(1)
	for i := 0; i < bits; i++ {
		m = m<<1 + r.bit(&p[m])
	}
	return m - (1 << bits)
}

func (r *rangeDec) treeRev(p []uint16, bits int) uint32 {
	m, sym := uint32(1), uint32(0)
	for i := 0; i < bits; i++ {
		b := r.bit(&p[m])
		m = m<<1 + b
		sym |= b << i
	}
	return sym
}

type lenDec struct {
	choice, choice2 uint16
	low, mid        [16][]uint16
	high            []uint16
}

func newLenDec() *lenDec {
	l := &lenDec{choice: 1024, choice2: 1024, high: probs(256)}
	for i := range l.low {
		l.low[i], l.mid[i] = probs(8), probs(8)
	}
	return l
}

func (l *lenDec) dec(r *rangeDec, pos uint32) uint32 {
	if r.bit(&l.choice) == 0 {
		return r.tree(l.low[pos], 3)
	}
	if r.bit(&l.choice2) == 0 {
		return 8 + r.tree(l.mid[pos], 3)
	}
	return 16 + r.tree(l.high, 8)
}

// lzmaBlock 은 유니티 LZMA 블록을 푼다
func lzmaBlock(src []byte, size int) (out []byte, err error) {
	if len(src) < 5 {
		return nil, errLZMA
	}
	defer func() {
		if recover() != nil {
			out, err = nil, errLZMA
		}
	}()
	d := int(src[0])
	if d >= 9*5*5 {
		return nil, errLZMA
	}
	lc, lp, pb := d%9, (d/9)%5, d/45
	r := &rangeDec{b: src[5:], rng: 0xffffffff}
	if r.next() != 0 {
		return nil, errLZMA
	}
	for i := 0; i < 4; i++ {
		r.code = r.code<<8 | r.next()
	}
	lit := probs(0x300 << (lc + lp))
	var isMatch, isRep0Long [12 << 4]uint16
	var isRep, isRepG0, isRepG1, isRepG2 [12]uint16
	for i := range isMatch {
		isMatch[i], isRep0Long[i] = 1024, 1024
	}
	for i := 0; i < 12; i++ {
		isRep[i], isRepG0[i], isRepG1[i], isRepG2[i] = 1024, 1024, 1024, 1024
	}
	var posSlot [4][]uint16
	for i := range posSlot {
		posSlot[i] = probs(64)
	}
	posDec := probs(115)
	align := probs(16)
	lenD, repD := newLenDec(), newLenDec()
	out = make([]byte, 0, size)
	var state, rep0, rep1, rep2, rep3 uint32
	pbMask, lpMask := uint32(1)<<pb-1, uint32(1)<<lp-1
	for len(out) < size {
		pos := uint32(len(out))
		ps := pos & pbMask
		if r.bit(&isMatch[state<<4+ps]) == 0 {
			var prev uint32
			if len(out) > 0 {
				prev = uint32(out[len(out)-1])
			}
			base := 0x300 * ((pos&lpMask)<<lc + prev>>(8-lc))
			p := lit[base : base+0x300]
			sym := uint32(1)
			if state >= 7 {
				mb := uint32(out[len(out)-int(rep0)-1])
				for sym < 0x100 {
					mbit := (mb >> 7) & 1
					mb <<= 1
					b := r.bit(&p[((1+mbit)<<8)+sym])
					sym = sym<<1 | b
					if mbit != b {
						break
					}
				}
			}
			for sym < 0x100 {
				sym = sym<<1 | r.bit(&p[sym])
			}
			out = append(out, byte(sym))
			switch {
			case state < 4:
				state = 0
			case state < 10:
				state -= 3
			default:
				state -= 6
			}
			continue
		}
		var n uint32
		if r.bit(&isRep[state]) != 0 {
			if len(out) == 0 {
				return nil, errLZMA
			}
			if r.bit(&isRepG0[state]) == 0 {
				if r.bit(&isRep0Long[state<<4+ps]) == 0 {
					if state < 7 {
						state = 9
					} else {
						state = 11
					}
					out = append(out, out[len(out)-int(rep0)-1])
					continue
				}
			} else {
				var dist uint32
				if r.bit(&isRepG1[state]) == 0 {
					dist = rep1
				} else {
					if r.bit(&isRepG2[state]) == 0 {
						dist = rep2
					} else {
						dist = rep3
						rep3 = rep2
					}
					rep2 = rep1
				}
				rep1 = rep0
				rep0 = dist
			}
			n = repD.dec(r, ps)
			if state < 7 {
				state = 8
			} else {
				state = 11
			}
		} else {
			rep3, rep2, rep1 = rep2, rep1, rep0
			n = lenD.dec(r, ps)
			if state < 7 {
				state = 7
			} else {
				state = 10
			}
			ls := n
			if ls > 3 {
				ls = 3
			}
			slot := r.tree(posSlot[ls], 6)
			if slot < 4 {
				rep0 = slot
			} else {
				nb := int(slot>>1) - 1
				dist := (2 | slot&1) << nb
				if slot < 14 {
					dist += r.treeRev(posDec[dist-slot:], nb)
				} else {
					dist += r.direct(nb-4) << 4
					dist += r.treeRev(align, 4)
				}
				if dist == 0xffffffff {
					break // 끝 표시
				}
				rep0 = dist
			}
		}
		n += 2
		if int(rep0) >= len(out) {
			return nil, errLZMA
		}
		for ; n > 0 && len(out) < size; n-- {
			out = append(out, out[len(out)-int(rep0)-1])
		}
	}
	if len(out) != size {
		return nil, errLZMA
	}
	return out, nil
}
