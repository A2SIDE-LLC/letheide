package unityfs

import (
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Env 는 번들 여러 개를 묶어 다른 파일을 가리키는 PPtr 를 푼다.
// 번들 목록(머리)은 계속 들고 있고, 풀어 둔 에셋 파일(큰 데이터)은 최근 몇 개 번들만 남긴다

type loaded struct {
	b     *Bundle
	files []*SerializedFile // 풀었으면
	size  int64
	used  time.Time
}

type Env struct {
	mu      sync.Mutex
	bundles map[string]*loaded        // 번들 경로 → …
	cabs    map[string]string         // cab 이름(소문자) → 번들 경로
	texs    []texEnt                  // 최근 푼 텍스처
	scripts map[*ObjectInfo][2]string // MonoScript → 클래스 · 이름공간
	// MaxBytes 를 넘으면 오래 안 쓴 번들의 풀린 데이터를 버린다
	MaxBytes int64
}

func NewEnv() *Env {
	return &Env{bundles: map[string]*loaded{}, cabs: map[string]string{}, scripts: map[*ObjectInfo][2]string{}, MaxBytes: 512 << 20}
}

// AddBundle 은 번들 머리만 읽어 안에 든 파일 이름을 등록한다 (싸다)
func (e *Env) AddBundle(p string) (*Bundle, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.addLocked(p)
}

func (e *Env) addLocked(p string) (*Bundle, error) {
	if l, ok := e.bundles[p]; ok {
		return l.b, nil
	}
	b, err := OpenBundle(p)
	if err != nil {
		return nil, err
	}
	e.bundles[p] = &loaded{b: b}
	for _, n := range b.Nodes {
		e.cabs[strings.ToLower(path.Base(n.Path))] = p
	}
	return b, nil
}

// AddLoose 는 번들이 아닌 낱개 에셋 파일(게임의 "unity default resources" 등)을 등록한다
func (e *Env) AddLoose(p string) error {
	e.mu.Lock()
	defer e.mu.Unlock()
	if _, ok := e.bundles[p]; ok {
		return nil
	}
	data, err := os.ReadFile(p)
	if err != nil {
		return err
	}
	sf, err := ParseSerialized(filepath.Base(p), data)
	if err != nil {
		return err
	}
	sf.Dir = filepath.Dir(p)
	e.bundles[p] = &loaded{files: []*SerializedFile{sf}, size: 0, used: time.Now()}
	e.cabs[strings.ToLower(sf.Name)] = p
	return nil
}

// Files 는 번들 안 에셋 파일들을 풀어 읽는다 (.resS 같은 데이터 파일은 뺀다)
func (e *Env) Files(p string) ([]*SerializedFile, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.filesLocked(p)
}

func (e *Env) filesLocked(p string) ([]*SerializedFile, error) {
	if _, err := e.addLocked(p); err != nil {
		return nil, err
	}
	l := e.bundles[p]
	l.used = time.Now()
	if l.files != nil {
		return l.files, nil
	}
	var files []*SerializedFile
	var size int64
	for i, n := range l.b.Nodes {
		if isResource(n.Path) {
			continue
		}
		data, err := l.b.ReadNode(i)
		if err != nil {
			return nil, err
		}
		sf, err := ParseSerialized(path.Base(n.Path), data)
		if err != nil {
			if n.Flags&4 != 0 {
				return nil, fmt.Errorf("%s: %w", n.Path, err)
			}
			continue
		}
		sf.Bundle = l.b
		files = append(files, sf)
		size += int64(len(data))
	}
	l.files, l.size = files, size
	e.trimLocked(p)
	return files, nil
}

func isResource(p string) bool {
	p = strings.ToLower(p)
	return strings.HasSuffix(p, ".ress") || strings.HasSuffix(p, ".resource")
}

// trimLocked 는 쓰는 중인 번들(keep) 말고 오래된 것부터 풀린 데이터를 버린다
func (e *Env) trimLocked(keep string) {
	for {
		var total int64
		var old *loaded
		for p, l := range e.bundles {
			total += l.size
			if p != keep && l.b != nil && l.files != nil && (old == nil || l.used.Before(old.used)) {
				old = l
			}
		}
		if total <= e.MaxBytes || old == nil {
			return
		}
		old.files, old.size = nil, 0
	}
}

// fileByName 은 cab 이름으로 에셋 파일을 찾는다 (그 번들을 풀어서)
func (e *Env) fileByName(name string) (*SerializedFile, error) {
	name = strings.ToLower(path.Base(name))
	e.mu.Lock()
	defer e.mu.Unlock()
	p, ok := e.cabs[name]
	if !ok {
		return nil, fmt.Errorf("%s 이(가) 든 번들을 못 찾았어요", name)
	}
	files, err := e.filesLocked(p)
	if err != nil {
		return nil, err
	}
	for _, f := range files {
		if strings.ToLower(f.Name) == name {
			return f, nil
		}
	}
	return nil, fmt.Errorf("%s 을(를) 못 읽었어요", name)
}

var ErrNull = errors.New("비어 있는 참조")

// Resolve 는 PPtr({m_FileID, m_PathID}) 가 가리키는 객체를 찾는다
func (e *Env) Resolve(from *SerializedFile, pptr any) (*ObjectInfo, error) {
	m := Map(pptr)
	if m == nil {
		return nil, errors.New("참조가 아니에요")
	}
	fid, pid := Int(m["m_FileID"]), Int(m["m_PathID"])
	if pid == 0 {
		return nil, ErrNull
	}
	f := from
	if fid != 0 {
		if fid < 0 || int(fid) > len(from.Externals) {
			return nil, errors.New("참조 파일 번호가 이상해요")
		}
		var err error
		if f, err = e.fileByName(from.Externals[fid-1].PathName); err != nil {
			return nil, err
		}
	}
	o := f.ByID[pid]
	if o == nil {
		return nil, fmt.Errorf("%s 안에 객체 %d 이(가) 없어요", f.Name, pid)
	}
	return o, nil
}

// ReadStream 은 "archive:/CAB-x/CAB-x.resS" 같은 데이터 파일의 일부를 읽는다
func (e *Env) ReadStream(from *SerializedFile, p string, off, size int64) ([]byte, error) {
	base := strings.ToLower(path.Base(p))
	try := func(b *Bundle) ([]byte, bool, error) {
		if b == nil {
			return nil, false, nil
		}
		if i := b.FindNode(base); i >= 0 {
			d, err := b.ReadNodeRange(i, off, size)
			return d, true, err
		}
		return nil, false, nil
	}
	if d, ok, err := try(from.Bundle); ok {
		return d, err
	}
	e.mu.Lock()
	bp, ok := e.cabs[base]
	var b *Bundle
	if ok {
		b = e.bundles[bp].b
	}
	e.mu.Unlock()
	if d, ok, err := try(b); ok {
		return d, err
	}
	if from.Dir != "" { // 낱개 파일 옆의 데이터 파일
		f, err := os.Open(filepath.Join(from.Dir, path.Base(p)))
		if err == nil {
			defer f.Close()
			d := make([]byte, size)
			if _, err := f.ReadAt(d, off); err == nil {
				return d, nil
			}
		}
	}
	return nil, fmt.Errorf("데이터 파일 %s 을(를) 못 찾았어요", base)
}

// Name 은 객체의 m_Name (없으면 붙은 GameObject 이름)
func (e *Env) Name(o *ObjectInfo) string {
	m, err := o.ReadUntil("m_Name")
	if err != nil && m == nil {
		return ""
	}
	if s, ok := m["m_Name"].(string); ok {
		return s
	}
	if g, ok := m["m_GameObject"]; ok {
		if go_, err := e.Resolve(o.File, g); err == nil && go_ != o {
			if gm, err := go_.ReadUntil("m_Name"); err == nil {
				return Str(gm["m_Name"])
			}
		}
	}
	return ""
}

// ScriptClass 는 MonoBehaviour 의 스크립트 클래스 이름 (모르면 "")
func (e *Env) ScriptClass(o *ObjectInfo, m map[string]any) (name, ns string) {
	if m == nil {
		var err error
		if m, err = o.ReadUntil("m_Script"); m == nil && err != nil {
			return "", ""
		}
	}
	so, err := e.Resolve(o.File, m["m_Script"])
	if err != nil {
		return "", ""
	}
	e.mu.Lock()
	c, ok := e.scripts[so]
	e.mu.Unlock()
	if !ok {
		if sm, _ := so.Read(); sm != nil {
			c = [2]string{Str(sm["m_ClassName"]), Str(sm["m_Namespace"])}
		}
		e.mu.Lock()
		e.scripts[so] = c
		e.mu.Unlock()
	}
	return c[0], c[1]
}
