package unityfs

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"sync"
)

// UnityFS 번들: 머리 → 블록 정보(압축) → 블록들. 노드(파일)는 풀린 블록들을 이어 붙인 흐름 위의 구간이다.
// 블록은 필요한 것만 그때그때 푼다 (큰 번들도 통째로 안 읽는다)

type block struct {
	usize, csize uint32
	flags        uint16
	coff, uoff   int64 // 파일 안 위치 · 풀린 흐름 위치
}

// Node 는 번들 안 파일 하나 (CAB-… · CAB-….resS 등)
type Node struct {
	Offset, Size int64
	Flags        uint32
	Path         string
}

type Bundle struct {
	Path      string
	Version   uint32
	UnityVer  string
	UnityRev  string
	Nodes     []Node
	blocks    []block
	total     int64
	mu        sync.Mutex
	lastBlock int
	lastData  []byte
}

var ErrNotBundle = errors.New("UnityFS 번들이 아니에요")

func cstr(r *bytes.Reader) string {
	var b []byte
	for {
		c, err := r.ReadByte()
		if err != nil || c == 0 {
			return string(b)
		}
		b = append(b, c)
	}
}

// OpenBundle 은 머리와 목록만 읽는다
func OpenBundle(path string) (*Bundle, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	head := make([]byte, 512)
	n, _ := io.ReadFull(f, head)
	head = head[:n]
	if !bytes.HasPrefix(head, []byte("UnityFS\x00")) {
		return nil, ErrNotBundle
	}
	r := bytes.NewReader(head[8:])
	b := &Bundle{Path: path, lastBlock: -1}
	be := binary.BigEndian
	var u4 [4]byte
	r.Read(u4[:])
	b.Version = be.Uint32(u4[:])
	b.UnityVer, b.UnityRev = cstr(r), cstr(r)
	var hd struct {
		Size         int64
		CInfo, UInfo uint32
		Flags        uint32
	}
	if err := binary.Read(r, be, &hd); err != nil {
		return nil, ErrNotBundle
	}
	pos := int64(len(head)) - int64(r.Len())
	if b.Version >= 7 {
		pos = (pos + 15) &^ 15
	}
	var infoPos int64
	if hd.Flags&0x80 != 0 { // 목록이 파일 끝에
		infoPos = st.Size() - int64(hd.CInfo)
	} else {
		infoPos = pos
	}
	if hd.CInfo > 64<<20 || hd.UInfo > 64<<20 {
		return nil, errors.New("번들 목록이 너무 커요")
	}
	cinfo := make([]byte, hd.CInfo)
	if _, err := f.ReadAt(cinfo, infoPos); err != nil {
		return nil, err
	}
	info, err := decompress(cinfo, int(hd.UInfo), hd.Flags&0x3f)
	if err != nil {
		return nil, fmt.Errorf("번들 목록 풀기: %w", err)
	}
	dataPos := pos
	if hd.Flags&0x80 == 0 {
		dataPos = pos + int64(hd.CInfo)
	}
	if hd.Flags&0x200 != 0 {
		dataPos = (dataPos + 15) &^ 15
	}
	ir := bytes.NewReader(info)
	ir.Seek(16, io.SeekStart) // 풀린 데이터 해시
	var cnt int32
	if err := binary.Read(ir, be, &cnt); err != nil || cnt < 0 || cnt > 1<<20 {
		return nil, errors.New("번들 블록 목록이 깨졌어요")
	}
	coff, uoff := dataPos, int64(0)
	for i := int32(0); i < cnt; i++ {
		var bl struct {
			U, C uint32
			F    uint16
		}
		if err := binary.Read(ir, be, &bl); err != nil {
			return nil, errors.New("번들 블록 목록이 깨졌어요")
		}
		b.blocks = append(b.blocks, block{usize: bl.U, csize: bl.C, flags: bl.F, coff: coff, uoff: uoff})
		coff += int64(bl.C)
		uoff += int64(bl.U)
	}
	b.total = uoff
	if err := binary.Read(ir, be, &cnt); err != nil || cnt < 0 || cnt > 1<<20 {
		return nil, errors.New("번들 파일 목록이 깨졌어요")
	}
	for i := int32(0); i < cnt; i++ {
		var nd struct {
			Off, Size int64
			Flags     uint32
		}
		if err := binary.Read(ir, be, &nd); err != nil {
			return nil, errors.New("번들 파일 목록이 깨졌어요")
		}
		b.Nodes = append(b.Nodes, Node{Offset: nd.Off, Size: nd.Size, Flags: nd.Flags, Path: cstr(ir)})
	}
	return b, nil
}

func decompress(src []byte, size int, kind uint32) ([]byte, error) {
	switch kind {
	case 0:
		if len(src) < size {
			return nil, io.ErrUnexpectedEOF
		}
		return src[:size], nil
	case 1:
		return lzmaBlock(src, size)
	case 2, 3:
		return lz4Block(src, size)
	}
	return nil, fmt.Errorf("모르는 압축 방식 %d", kind)
}

// readStream 은 풀린 흐름의 [off, off+n) 을 읽는다
func (b *Bundle) readStream(off, n int64) ([]byte, error) {
	if off < 0 || n < 0 || off+n > b.total {
		return nil, errors.New("번들 범위 밖")
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	out := make([]byte, 0, n)
	var f *os.File
	defer func() {
		if f != nil {
			f.Close()
		}
	}()
	// 첫 블록 찾기 (이분)
	lo, hi := 0, len(b.blocks)-1
	for lo < hi {
		mid := (lo + hi + 1) / 2
		if b.blocks[mid].uoff <= off {
			lo = mid
		} else {
			hi = mid - 1
		}
	}
	for i := lo; i < len(b.blocks) && int64(len(out)) < n; i++ {
		bl := b.blocks[i]
		var data []byte
		if i == b.lastBlock {
			data = b.lastData
		} else {
			if f == nil {
				var err error
				if f, err = os.Open(b.Path); err != nil {
					return nil, err
				}
			}
			c := make([]byte, bl.csize)
			if _, err := f.ReadAt(c, bl.coff); err != nil {
				return nil, err
			}
			var err error
			if data, err = decompress(c, int(bl.usize), uint32(bl.flags&0x3f)); err != nil {
				return nil, fmt.Errorf("번들 블록 %d: %w", i, err)
			}
			b.lastBlock, b.lastData = i, data
		}
		s := off + int64(len(out)) - bl.uoff
		e := min(int64(len(data)), s+n-int64(len(out)))
		out = append(out, data[s:e]...)
	}
	return out, nil
}

// ReadNode 는 번들 안 파일 하나를 통째로 읽는다
func (b *Bundle) ReadNode(i int) ([]byte, error) {
	nd := b.Nodes[i]
	return b.readStream(nd.Offset, nd.Size)
}

// ReadNodeRange 는 파일의 일부만 읽는다 (.resS 에서 그림 하나)
func (b *Bundle) ReadNodeRange(i int, off, n int64) ([]byte, error) {
	nd := b.Nodes[i]
	if off < 0 || n < 0 || off+n > nd.Size {
		return nil, errors.New("스트림 범위 밖")
	}
	return b.readStream(nd.Offset+off, n)
}

// FindNode 는 이름(경로 끝 부분)으로 노드를 찾는다
func (b *Bundle) FindNode(name string) int {
	name = strings.ToLower(name)
	for i, nd := range b.Nodes {
		p := strings.ToLower(nd.Path)
		if p == name || strings.HasSuffix(p, "/"+name) {
			return i
		}
	}
	return -1
}
