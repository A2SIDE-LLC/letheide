// 게임 주소록(Addressables 바이너리 카탈로그 catalog_S1.bin)을 게임 밖에서 읽는다.
// 게임 안에서 주소록을 훑으면 게임이 꺼져서(수십만 개 위치를 그 자리에서 만든다) 파일을 직접 푼다.
//
// 형식 (BinaryStorageBuffer, 실측):
//
//	머리: magic 0x0DE38942, version, keysOffset …   배열은 앞 4바이트에 바이트 수
//	keys 배열 = [키 객체, 위치 묶음] 쌍.  키 객체 = {형식, 데이터}, 문자열 데이터 = {문자열 id, 구분자}
//	문자열 id: 0x40000000 = 조각 사슬 {조각, 앞쪽 사슬} (뒤에서부터 이어짐, 구분자로 잇는다), 0x80000000 = UTF-16
//	위치 = {primaryKey, internalId, provider, deps, depHash, extra, 형식 …},  형식 = {어셈블리, 클래스}
package main

import (
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"unicode/utf16"
)

type catReader struct{ d []byte }

const catMask = 0x3fffffff

func (c *catReader) u(o uint32) uint32 {
	if int(o)+4 > len(c.d) {
		panic("범위 밖")
	}
	return binary.LittleEndian.Uint32(c.d[o:])
}

func (c *catReader) arr(id uint32) []uint32 {
	o := id & catMask
	n := c.u(o - 4)
	if int(o)+int(n) > len(c.d) {
		panic("범위 밖")
	}
	out := make([]uint32, n/4)
	for i := range out {
		out[i] = c.u(o + uint32(i)*4)
	}
	return out
}

func (c *catReader) str(id uint32, sep string) string {
	if id == 0xffffffff {
		return ""
	}
	if id&0x40000000 == 0 {
		o := id & catMask
		n := c.u(o - 4)
		b := c.d[o : o+n]
		if id&0x80000000 != 0 {
			w := make([]uint16, len(b)/2)
			for i := range w {
				w[i] = binary.LittleEndian.Uint16(b[i*2:])
			}
			return string(utf16.Decode(w))
		}
		return string(b)
	}
	var parts []string
	o := id & catMask
	for i := 0; i < 256; i++ {
		parts = append(parts, c.str(c.u(o), sep))
		n := c.u(o + 4)
		if n == 0xffffffff {
			break
		}
		o = n & catMask
	}
	for i, j := 0, len(parts)-1; i < j; i, j = i+1, j-1 {
		parts[i], parts[j] = parts[j], parts[i]
	}
	return strings.Join(parts, sep)
}

var hashName = regexp.MustCompile(`^[0-9a-f]{32}$`)

// readCatalog 는 이름 · 형식 · 내부 경로를 돌려준다 (번들·GUID 키는 뺀다)
func readCatalog(path string) (keys []assetKey, err error) {
	d, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	c := &catReader{d}
	defer func() {
		if r := recover(); r != nil {
			err = errors.New("주소록 형식을 못 읽었어요 (게임 업데이트로 바뀌었을 수 있어요)")
		}
	}()
	if len(d) < 32 || c.u(0) != 0x0DE38942 {
		return nil, errors.New("주소록 파일 형식이 달라요")
	}
	ks := c.arr(c.u(8))
	for i := 0; i+1 < len(ks); i += 2 {
		obj := c.u(ks[i] + 4)
		sep := string(rune(c.u(obj + 4)))
		if sep == "\x00" {
			sep = "/"
		}
		name := c.str(c.u(obj), sep)
		if name == "" || hashName.MatchString(name) || strings.HasSuffix(name, ".bundle") || strings.Contains(name, ".bundle_") {
			continue
		}
		locs := c.arr(ks[i+1])
		if len(locs) == 0 {
			continue
		}
		k := assetKey{K: name, ID: c.str(c.u(locs[0]+4), "/")}
		// 같은 그림이 Texture2D·Sprite 둘로 있으면 Sprite 로 (잘린 영역까지 맞게 열림)
		for _, l := range locs {
			t := c.str(c.u(c.u(l+24)+4), ".")
			if k.T == "" || t == "UnityEngine.Sprite" {
				k.T = t
			}
		}
		// "SkillIcon" · "Update" 같은 묶음 이름(라벨)은 여러 에셋을 가리킨다 — 열면 첫 번째만 보인다
		if last := name[strings.LastIndex(name, "/")+1:]; !strings.Contains(last, ".") && len(locs) > 2 {
			k.ID = "묶음 · 에셋 " + strconv.Itoa(len(locs)) + "개 (열면 첫 번째)"
		}
		keys = append(keys, k)
	}
	return keys, nil
}

// findCatalog 는 게임이 내려받아 둔 주소록 파일을 찾는다 (가장 최근 것)
func (l *Link) findCatalog() string {
	const rel = "AppData/LocalLow/ProjectMoon/LimbusCompany/com.unity.addressables/catalog_S1.bin"
	var cands []string
	home, _ := os.UserHomeDir()
	if runtime.GOOS == "windows" {
		cands = append(cands, filepath.Join(home, filepath.FromSlash(rel)))
	} else {
		if g := findGame(); g != nil {
			if p := g.env["STEAM_COMPAT_DATA_PATH"]; p != "" {
				cands = append(cands, filepath.Join(p, "pfx/drive_c/users/steamuser", rel))
			}
			if p := g.env["WINEPREFIX"]; p != "" {
				cands = append(cands, filepath.Join(p, "drive_c/users/steamuser", rel))
			}
		}
		for _, steam := range []string{".local/share/Steam", ".steam/steam", ".var/app/com.valvesoftware.Steam/.local/share/Steam"} {
			m, _ := filepath.Glob(filepath.Join(home, steam, "steamapps/compatdata/*/pfx/drive_c/users/steamuser", rel))
			cands = append(cands, m...)
		}
		// 게임이 다른 Steam 라이브러리에 있으면 그 라이브러리의 compatdata
		if gd := l.gameDir(); gd != "" {
			if i := strings.Index(gd, "/steamapps/"); i > 0 {
				m, _ := filepath.Glob(filepath.Join(gd[:i], "steamapps/compatdata/*/pfx/drive_c/users/steamuser", rel))
				cands = append(cands, m...)
			}
		}
	}
	best, bestT := "", int64(0)
	for _, p := range cands {
		if st, err := os.Stat(p); err == nil && st.ModTime().Unix() > bestT {
			best, bestT = p, st.ModTime().Unix()
		}
	}
	return best
}

// oldCatalogKeys 는 내 모드의 old_catalog(끝난 이벤트 되살리기) 이름도 같이 보여 준다
func (l *Link) oldCatalogKeys() []assetKey {
	var out []assetKey
	files, _ := filepath.Glob(filepath.Join(l.modsDir(), "*", "old_catalog", "*.json"))
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			continue
		}
		var oc struct {
			Assets []struct {
				K  []string `json:"k"`
				ID string   `json:"id"`
				T  string   `json:"t"`
			} `json:"assets"`
		}
		if json.Unmarshal(b, &oc) != nil {
			continue
		}
		for _, a := range oc.Assets {
			for _, k := range a.K {
				if strings.Contains(k, "/") && !hashName.MatchString(k) {
					out = append(out, assetKey{K: k, T: a.T, ID: "옛 이벤트 · " + a.ID})
				}
			}
		}
	}
	return out
}

// ── 게임 없이 열기용: 키 → 위치(내부 경로 · 의존 번들)

type catBundle struct {
	Key  string // 번들 이름 (…bundle)
	ID   string // 내려받는 주소 또는 {RuntimePath}\…
	Hash string // 캐시 폴더 이름 (m_Hash)
	Name string // 캐시 폴더 이름 (m_BundleName)
}

type catLoc struct {
	ID       string // 에셋 경로 (Assets/…)
	Provider string
	Type     string
	Deps     []catBundle
}

type catIndex struct {
	path    string
	mod     int64
	c       *catReader
	keys    map[string][]uint32 // 이름 → 위치 오프셋
	bundles []catBundleEntry
}

var (
	catIdxMu sync.Mutex
	catIdx   *catIndex
)

func loadCatIndex(path string) (*catIndex, error) {
	st, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	catIdxMu.Lock()
	defer catIdxMu.Unlock()
	if catIdx != nil && catIdx.path == path && catIdx.mod == st.ModTime().UnixNano() {
		return catIdx, nil
	}
	d, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	c := &catReader{d}
	if len(d) < 32 || c.u(0) != 0x0DE38942 {
		return nil, errors.New("주소록 파일 형식이 달라요")
	}
	idx := &catIndex{path: path, mod: st.ModTime().UnixNano(), c: c, keys: map[string][]uint32{}}
	err = func() (err error) {
		defer func() {
			if r := recover(); r != nil {
				err = errors.New("주소록 형식을 못 읽었어요 (게임 업데이트로 바뀌었을 수 있어요)")
			}
		}()
		ks := c.arr(c.u(8))
		for i := 0; i+1 < len(ks); i += 2 {
			obj := c.u(ks[i] + 4)
			sep := string(rune(c.u(obj + 4)))
			if sep == "\x00" {
				sep = "/"
			}
			name := c.str(c.u(obj), sep)
			if name == "" {
				continue
			}
			idx.keys[name] = append(idx.keys[name], c.arr(ks[i+1])...)
		}
		return nil
	}()
	if err != nil {
		return nil, err
	}
	catIdx = idx
	return idx, nil
}

// catalogLocate 는 키의 위치들을 돌려준다 (형식이 같은 걸 앞으로)
func catalogLocate(path, key, typ string) (out []catLoc, err error) {
	idx, err := loadCatIndex(path)
	if err != nil {
		return nil, err
	}
	c := idx.c
	defer func() {
		if r := recover(); r != nil {
			err = errors.New("주소록 형식을 못 읽었어요 (게임 업데이트로 바뀌었을 수 있어요)")
		}
	}()
	for _, l := range idx.keys[key] {
		loc := catLoc{ID: c.str(c.u(l+4), "/"), Provider: c.str(c.u(l+8), "."), Type: c.str(c.u(c.u(l+24)+4), ".")}
		if dp := c.u(l + 12); dp != 0xffffffff {
			for _, dl := range c.arr(dp) {
				b := locBundle(c, dl)
				loc.Deps = append(loc.Deps, b)
			}
		}
		out = append(out, loc)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Type == typ && out[j].Type != typ })
	return out, nil
}

// locBundle 은 번들 위치 하나를 읽는다
func locBundle(c *catReader, dl uint32) catBundle {
	b := catBundle{Key: c.str(c.u(dl), "/"), ID: c.str(c.u(dl+4), "/")}
	if e := c.u(dl + 20); e != 0xffffffff {
		// 덧붙은 데이터 = {형식, 값}. AssetBundleRequestOptions 값 = {해시(16바이트), 번들 이름, crc, 크기, …}
		if t := c.str(c.u(c.u(e&catMask)+4), "."); strings.HasSuffix(t, "AssetBundleRequestOptions") {
			v := c.u(e&catMask+4) & catMask
			if h := c.u(v) & catMask; int(h)+16 <= len(c.d) {
				b.Hash = hex.EncodeToString(c.d[h : h+16])
			}
			b.Name = c.str(c.u(v+4), "/")
		}
	}
	return b
}

type catBundleEntry struct {
	catBundle
	Assets int // 이 번들을 첫 의존으로 가진 주소록 이름 수
}

// catalogBundles 는 주소록에 있는 번들 전부 (번들 이름 순)
func catalogBundles(path string) (out []catBundleEntry, err error) {
	idx, err := loadCatIndex(path)
	if err != nil {
		return nil, err
	}
	catIdxMu.Lock()
	defer catIdxMu.Unlock()
	if idx.bundles != nil {
		return idx.bundles, nil
	}
	c := idx.c
	defer func() {
		if r := recover(); r != nil {
			out, err = nil, errors.New("주소록 형식을 못 읽었어요 (게임 업데이트로 바뀌었을 수 있어요)")
		}
	}()
	byOff := map[uint32]int{}
	byKey := map[string]int{}
	counted := map[int]map[string]bool{}
	get := func(dl uint32) int {
		if i, ok := byOff[dl]; ok {
			return i
		}
		b := locBundle(c, dl)
		i, ok := byKey[b.Key]
		if !ok {
			out = append(out, catBundleEntry{catBundle: b})
			i = len(out) - 1
			byKey[b.Key] = i
		}
		byOff[dl] = i
		return i
	}
	for name, locs := range idx.keys {
		for _, l := range locs {
			if strings.HasSuffix(c.str(c.u(l+8), "."), "AssetBundleProvider") {
				get(l)
				continue
			}
			dp := c.u(l + 12)
			if dp == 0xffffffff {
				continue
			}
			ds := c.arr(dp)
			if len(ds) == 0 {
				continue
			}
			bi := get(ds[0])
			if hashName.MatchString(name) {
				continue
			}
			if counted[bi] == nil {
				counted[bi] = map[string]bool{}
			}
			counted[bi][name] = true
		}
	}
	for i := range out {
		out[i].Assets = len(counted[i])
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key < out[j].Key })
	idx.bundles = out
	return out, nil
}
