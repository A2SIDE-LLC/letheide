// Package unityfs 는 유니티 에셋 번들(UnityFS)을 게임 없이 직접 읽는다.
// 번들 → SerializedFile → 타입트리로 객체를 map 으로 읽고, 텍스처·스프라이트를 그림으로 푼다.
package unityfs

import "errors"

var errLZ4 = errors.New("lz4: 깨진 데이터")

// lz4Block 은 LZ4 블록 하나를 푼다 (LZ4HC 도 같은 형식). 크기는 미리 안다
func lz4Block(src []byte, size int) ([]byte, error) {
	dst := make([]byte, 0, size)
	i := 0
	for i < len(src) {
		tok := src[i]
		i++
		n := int(tok >> 4)
		if n == 15 {
			for {
				if i >= len(src) {
					return nil, errLZ4
				}
				b := src[i]
				i++
				n += int(b)
				if b != 255 {
					break
				}
			}
		}
		if i+n > len(src) {
			return nil, errLZ4
		}
		dst = append(dst, src[i:i+n]...)
		i += n
		if i >= len(src) {
			break
		}
		if i+2 > len(src) {
			return nil, errLZ4
		}
		off := int(src[i]) | int(src[i+1])<<8
		i += 2
		m := int(tok & 15)
		if m == 15 {
			for {
				if i >= len(src) {
					return nil, errLZ4
				}
				b := src[i]
				i++
				m += int(b)
				if b != 255 {
					break
				}
			}
		}
		m += 4
		p := len(dst) - off
		if off == 0 || p < 0 {
			return nil, errLZ4
		}
		if off >= m {
			dst = append(dst, dst[p:p+m]...)
		} else {
			for k := 0; k < m; k++ {
				dst = append(dst, dst[p+k])
			}
		}
		if len(dst) > size {
			return nil, errLZ4
		}
	}
	if len(dst) != size {
		return nil, errLZ4
	}
	return dst, nil
}
