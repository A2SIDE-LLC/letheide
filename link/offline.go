// 게임 없이 에셋 보기 — 게임이 꺼져 있으면 주소록(catalog_S1.bin)과 번들 캐시를 직접 읽어 연다.
// 답 모양은 게임 플러그인(AssetBrowser)과 같고 "offline":true 가 붙는다. 그림은 이 컴(dir) 안에만 쓴다.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"

	"letheide-link/unityfs"
)

var (
	offMu  sync.Mutex // 한 번에 하나씩 (메모리를 번들 몇 개 분량으로)
	offEnv = unityfs.NewEnv()
)

// offlineDirs 는 offlineLoad 에 넘길 주소록 · 번들 캐시 · StreamingAssets 경로
func (l *Link) offlineDirs() (cat, cacheRoot, streamingDir string) {
	cat = l.findCatalog()
	if cat != "" {
		// …/AppData/LocalLow/ProjectMoon/LimbusCompany/com.unity.addressables/catalog_S1.bin → …/AppData/LocalLow/Unity/ProjectMoon_LimbusCompany
		low := filepath.Dir(filepath.Dir(filepath.Dir(filepath.Dir(cat))))
		cacheRoot = filepath.Join(low, "Unity", "ProjectMoon_LimbusCompany")
	} else if runtime.GOOS == "windows" {
		home, _ := os.UserHomeDir()
		cacheRoot = filepath.Join(home, "AppData", "LocalLow", "Unity", "ProjectMoon_LimbusCompany")
	}
	if gd := l.gameDir(); gd != "" {
		streamingDir = filepath.Join(gd, "LimbusCompany_Data", "StreamingAssets")
	}
	return
}

// 게임이 꺼져 있을 때 에셋 보기 요청을 직접 처리. q 는 {"op":"load","key":..,"type":..} (다른 op 면 error).
// 반환은 게임 플러그인과 같은 모양의 JSON: {"id","name","type","size","format","info","png","text","tree","comps","offline":true} 또는 {"error":"한국어 메시지"}
// png 는 dir 안에 id+".png" 로 쓰고 파일 이름만 넣는다.
func offlineLoad(cat string, cacheRoot string, streamingDir string, dir string, id string, q map[string]any) []byte {
	res := map[string]any{"id": id, "offline": true}
	func() {
		defer func() {
			if r := recover(); r != nil {
				res["error"] = fmt.Sprintf("게임 없이 여는 중에 문제가 생겼어요 (%v)", r)
			}
		}()
		if err := offlineDo(cat, cacheRoot, streamingDir, dir, id, q, res); err != nil {
			for _, k := range []string{"png", "size", "format", "pv"} {
				delete(res, k)
			}
			res["error"] = err.Error()
		}
	}()
	b, _ := json.Marshal(res)
	return b
}

func offlineDo(cat, cacheRoot, streamingDir, dir, id string, q map[string]any, res map[string]any) error {
	if op, _ := q["op"].(string); op != "load" {
		return errors.New("게임 없이는 에셋 하나 열기만 돼요 — 번들 목록은 게임을 켜면 보여요")
	}
	key, _ := q["key"].(string)
	typ, _ := q["type"].(string)
	if key == "" {
		return errors.New("열 이름이 비었어요")
	}
	if cat == "" {
		return errors.New("게임 주소록 파일(catalog_S1.bin)을 못 찾았어요 — 게임을 한 번 켜서 로비까지 들어가 주세요")
	}
	locs, err := catalogLocate(cat, key, typ)
	if err != nil {
		return err
	}
	if len(locs) == 0 {
		return errors.New("게임 주소록에 없는 이름이에요")
	}
	offMu.Lock()
	defer offMu.Unlock()
	registerAll(cat, cacheRoot, streamingDir) // 의존 목록에 없는 번들을 가리켜도 찾게
	loc := locs[0]
	assetPath, sub := loc.ID, ""
	if i := strings.LastIndex(assetPath, "["); i > 0 && strings.HasSuffix(assetPath, "]") {
		assetPath, sub = assetPath[:i], assetPath[i+1:len(assetPath)-1] // 아틀라스[스프라이트]
	}
	if len(loc.Deps) == 0 {
		return errors.New("이 에셋은 번들에 든 게 아니라서 게임 없이 못 열어요")
	}
	// 의존 번들은 머리만 등록 (다른 번들을 가리키는 참조용), 필요할 때만 푼다
	var bundles []string
	for _, d := range loc.Deps {
		p := bundleFile(d, cacheRoot, streamingDir)
		if p == "" {
			if len(bundles) == 0 {
				return errors.New("이 에셋 번들을 아직 내려받지 않았어요 — 게임에서 한 번 보면 생겨요")
			}
			continue
		}
		if _, err := offEnv.AddBundle(p); err != nil {
			if len(bundles) == 0 {
				return fmt.Errorf("번들을 못 읽었어요: %v", err)
			}
			continue
		}
		bundles = append(bundles, p)
	}
	short := typ
	if i := strings.LastIndex(short, "."); i >= 0 {
		short = short[i+1:]
	}
	if sub != "" {
		short = "SpriteAtlas"
	}
	var obj *unityfs.ObjectInfo
	for _, b := range bundles {
		if obj, err = offEnv.FindAsset(b, assetPath, short); err == nil {
			break
		}
	}
	if obj == nil {
		return fmt.Errorf("번들 안에서 에셋을 못 찾았어요 (%v)", err)
	}
	if sub != "" {
		if obj, err = atlasSprite(obj, sub); err != nil {
			return err
		}
	}
	if err := describeOffline(obj, dir, id, res); err != nil {
		return err
	}
	offlineExtras(obj, dir, id, res)
	return nil
}

// bundleFile 은 번들 파일 위치: 게임 폴더(StreamingAssets/aa) 또는 내려받은 캐시(<이름>/<해시>/__data)
func bundleFile(b catBundle, cacheRoot, streamingDir string) string {
	exists := func(p string) bool { st, err := os.Stat(p); return err == nil && !st.IsDir() }
	aa := streamingDir
	if st, err := os.Stat(filepath.Join(streamingDir, "aa")); err == nil && st.IsDir() {
		aa = filepath.Join(streamingDir, "aa")
	}
	if i := strings.Index(b.ID, "}"); strings.HasPrefix(b.ID, "{") && i > 0 && aa != "" {
		rel := strings.TrimLeft(strings.ReplaceAll(b.ID[i+1:], "\\", "/"), "/")
		if p := filepath.Join(aa, filepath.FromSlash(rel)); exists(p) {
			return p
		}
	}
	// 캐시 폴더 이름은 번들 이름의 / 를 _ 로 바꾼 것
	name := strings.ReplaceAll(b.Name, "/", "_")
	if cacheRoot != "" && name != "" && !strings.ContainsAny(name, `\.`) {
		if b.Hash != "" {
			if p := filepath.Join(cacheRoot, name, b.Hash, "__data"); exists(p) {
				return p
			}
		}
		// 해시가 다르면(게임이 아직 새 판을 안 받음) 있는 것 중 가장 최근 것
		m, _ := filepath.Glob(filepath.Join(cacheRoot, name, "*", "__data"))
		best, bt := "", int64(0)
		for _, p := range m {
			if st, err := os.Stat(p); err == nil && st.ModTime().UnixNano() > bt {
				best, bt = p, st.ModTime().UnixNano()
			}
		}
		if best != "" {
			return best
		}
	}
	if aa != "" && b.Key != "" && !strings.ContainsAny(b.Key, `/\`) {
		m, _ := filepath.Glob(filepath.Join(aa, "*", b.Key))
		if len(m) > 0 {
			return m[0]
		}
	}
	return ""
}

// atlasSprite 는 SpriteAtlas 안 이름이 sub 인 스프라이트
func atlasSprite(atlas *unityfs.ObjectInfo, sub string) (*unityfs.ObjectInfo, error) {
	if atlas.TypeName() != "SpriteAtlas" {
		return atlas, nil
	}
	m, err := atlas.Read()
	if err != nil {
		return nil, err
	}
	names := unityfs.List(m["m_PackedSpriteNamesToIndex"])
	for i, sp := range unityfs.List(m["m_PackedSprites"]) {
		if i < len(names) && unityfs.Str(names[i]) == sub {
			return offEnv.Resolve(atlas.File, sp)
		}
	}
	return nil, errors.New("아틀라스 안에 그 스프라이트가 없어요")
}

func fullType(e *unityfs.Env, o *unityfs.ObjectInfo, m map[string]any) string {
	t := o.TypeName()
	if t == "MonoBehaviour" {
		if n, ns := e.ScriptClass(o, m); n != "" {
			if ns != "" {
				return ns + "." + n
			}
			return n
		}
	}
	return "UnityEngine." + t
}

func writePNG(dir, id string, img *image.NRGBA, res map[string]any) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp := filepath.Join(dir, "tmp-"+id+".png")
	f, err := os.Create(tmp)
	if err != nil {
		return err
	}
	err = (&png.Encoder{CompressionLevel: png.BestSpeed}).Encode(f, img)
	f.Close()
	if err == nil {
		err = os.Rename(tmp, filepath.Join(dir, id+".png"))
	}
	if err != nil {
		os.Remove(tmp)
		return err
	}
	res["png"] = id + ".png"
	res["pv"] = 2
	res["size"] = fmt.Sprintf("%d×%d", img.Rect.Dx(), img.Rect.Dy())
	return nil
}

// 그림을 못 풀면 그 까닭을 사용자 말로
func texErr(err error) error {
	var u unityfs.ErrUnsupported
	if errors.As(err, &u) {
		return fmt.Errorf("이 형식(%s)은 아직 게임 없이 못 열어요 — 게임을 켜면 열려요", u.Format)
	}
	return fmt.Errorf("그림을 못 풀었어요 (%v) — 게임을 켜면 열려요", err)
}

func writeSprite(o *unityfs.ObjectInfo, dir, id string, res map[string]any) error {
	img, si, ti, err := offEnv.Sprite(o)
	if err != nil {
		return texErr(err)
	}
	if si.Atlas != "" {
		res["info"] = "아틀라스 " + si.Atlas
	}
	res["format"] = ti.FormatName()
	return writePNG(dir, id, img, res)
}

func describeOffline(o *unityfs.ObjectInfo, dir, id string, res map[string]any) error {
	e := offEnv
	t := o.TypeName()
	var m map[string]any
	var err error
	switch t {
	case "Texture2D", "Sprite", "Shader":
		m, err = o.ReadUntil("m_Name") // 큰 데이터는 그림 풀 때만
	default:
		m, err = o.Read()
	}
	if m == nil && err != nil {
		return fmt.Errorf("에셋을 못 읽었어요: %v", err)
	}
	res["name"] = unityfs.Str(m["m_Name"])
	res["type"] = fullType(e, o, m)
	switch t {
	case "Sprite":
		return writeSprite(o, dir, id, res)
	case "Texture2D":
		img, ti, err := e.Texture(o)
		if err != nil {
			return texErr(err)
		}
		res["format"] = ti.FormatName()
		return writePNG(dir, id, img, res)
	case "TextAsset":
		var b []byte
		switch s := m["m_Script"].(type) {
		case string:
			b = []byte(s)
		case []byte:
			b = s
		}
		if utf8.Valid(b) && !strings.ContainsRune(string(b[:min(len(b), 4096)]), 0) {
			s := string(b)
			if len(s) > 400_000 {
				s = s[:400_000]
				for !utf8.ValidString(s) {
					s = s[:len(s)-1]
				}
			}
			res["text"] = s
		} else {
			res["info"] = fmt.Sprintf("글이 아닌 데이터 %s", byteSize(len(b)))
		}
	case "AudioClip":
		res["info"] = fmt.Sprintf("소리 %.2f초 · %dHz · %d채널", unityfs.Float(m["m_Length"]), unityfs.Int(m["m_Frequency"]), unityfs.Int(m["m_Channels"]))
	case "Material":
		shader := "내장 셰이더"
		if so, err := e.Resolve(o.File, m["m_Shader"]); err == nil {
			if sm, _ := so.ReadUntil("m_ParsedForm"); sm != nil {
				if n := unityfs.Str(unityfs.Get(sm, "m_ParsedForm.m_Name")); n != "" {
					shader = n
				} else if n := unityfs.Str(sm["m_Name"]); n != "" {
					shader = n
				}
			}
		} else if errors.Is(err, unityfs.ErrNull) {
			shader = "없음"
		}
		res["info"] = "셰이더 " + shader
		if tex := mainTexture(o, m); tex != nil {
			if img, ti, err := e.Texture(tex); err == nil {
				res["format"] = ti.FormatName()
				return writePNG(dir, id, img, res)
			}
		}
	case "GameObject":
		root, err := e.Hierarchy(o, 2000)
		if err != nil {
			return err
		}
		res["tree"] = root.TreeText(300_000)
		var comps []map[string]any
		var first *unityfs.ObjectInfo
		total := 0
		root.Walk(func(n *unityfs.GONode) bool {
			for _, c := range n.Comps {
				if first == nil && c.Type == "SpriteRenderer" && c.Data != nil {
					if sp, err := e.Resolve(c.Obj.File, c.Data["m_Sprite"]); err == nil {
						first = sp
					}
				}
				if c.Obj == nil || total >= 300 {
					continue
				}
				total++
				comps = append(comps, map[string]any{"path": n.Path, "type": c.Type, "fields": fieldsJSON(e.Fields(c.Obj, c.Data, 40, 160))})
			}
			return true
		})
		res["comps"] = comps
		// 부품 스프라이트 전부 (SpriteRenderer · 그 밖에 스프라이트를 가리키는 필드)
		var sps []*unityfs.ObjectInfo
		seen := map[string]bool{}
		root.Walk(func(n *unityfs.GONode) bool {
			for _, c := range n.Comps {
				if c.Data == nil {
					continue
				}
				for _, k := range []string{"m_Sprite", "sprite"} {
					if sp, err := e.Resolve(c.Obj.File, c.Data[k]); err == nil && sp.TypeName() == "Sprite" {
						if key := sp.File.Name + "#" + strconv.FormatInt(sp.PathID, 10); !seen[key] {
							seen[key] = true
							sps = append(sps, sp)
						}
					}
				}
			}
			return true
		})
		// 애니메이션(Animator → 컨트롤러 → 클립)이 바꿔 끼우는 그림
		addSp := func(f *unityfs.SerializedFile, pp any) {
			if o2, err := e.Resolve(f, pp); err == nil && o2.TypeName() == "Sprite" {
				if key := o2.File.Name + "#" + strconv.FormatInt(o2.PathID, 10); !seen[key] {
					seen[key] = true
					sps = append(sps, o2)
				}
			}
		}
		var clipsOf func(ctl *unityfs.ObjectInfo, depth int)
		clipsOf = func(ctl *unityfs.ObjectInfo, depth int) {
			cm, _ := ctl.Read()
			if cm == nil || depth > 2 {
				return
			}
			var clips []any
			if l, ok := cm["m_AnimationClips"].([]any); ok {
				clips = l
			}
			if l, ok := cm["m_Clips"].([]any); ok { // AnimatorOverrideController
				for _, c := range l {
					if mm, ok := c.(map[string]any); ok {
						clips = append(clips, mm["m_OverrideClip"], mm["m_OriginalClip"])
					}
				}
				if base, err := e.Resolve(ctl.File, cm["m_Controller"]); err == nil {
					clipsOf(base, depth+1)
				}
			}
			for _, c := range clips {
				co, err := e.Resolve(ctl.File, c)
				if err != nil {
					continue
				}
				clm, _ := co.Read()
				l, _ := unityfs.Get(clm, "m_ClipBindingConstant.pptrCurveMapping").([]any)
				for _, pp := range l {
					addSp(co.File, pp)
				}
			}
		}
		root.Walk(func(n *unityfs.GONode) bool {
			for _, c := range n.Comps {
				if c.Type == "Animator" && c.Data != nil {
					if ctl, err := e.Resolve(c.Obj.File, c.Data["m_Controller"]); err == nil {
						clipsOf(ctl, 0)
					}
				}
			}
			return true
		})
		// 같은 아틀라스에 든 나머지 그림도 함께
		for _, sp := range append([]*unityfs.ObjectInfo(nil), sps...) {
			m, _ := sp.Read()
			if m == nil {
				continue
			}
			at, err := e.Resolve(sp.File, m["m_SpriteAtlas"])
			if err != nil {
				continue
			}
			am, _ := at.Read()
			l, _ := am["m_PackedSprites"].([]any)
			for _, pp := range l {
				if o2, err := e.Resolve(at.File, pp); err == nil {
					if key := o2.File.Name + "#" + strconv.FormatInt(o2.PathID, 10); !seen[key] {
						seen[key] = true
						sps = append(sps, o2)
					}
				}
			}
		}
		writeSprites(sps, dir, id, res)
		if first != nil {
			if err := writeSprite(first, dir, id, res); err != nil {
				res["info"] = "미리보기 그림: " + err.Error()
			}
		}
	case "SpriteAtlas":
		var sps []*unityfs.ObjectInfo
		if l, ok := m["m_PackedSprites"].([]any); ok {
			for _, pp := range l {
				if sp, err := e.Resolve(o.File, pp); err == nil {
					sps = append(sps, sp)
				}
			}
		}
		writeSprites(sps, dir, id, res)
		res["info"] = fmt.Sprintf("아틀라스 · 스프라이트 %d개", len(sps))
	default:
		// MonoBehaviour(ScriptableObject) 등 — 필드만
		res["comps"] = []map[string]any{{"path": unityfs.Str(m["m_Name"]), "type": strings.TrimPrefix(fullType(e, o, m), "UnityEngine."), "fields": fieldsJSON(e.Fields(o, m, 80, 160))}}
		if t == "MonoBehaviour" {
			res["info"] = "스크립트 데이터 — 필드는 아래에"
		}
	}
	return nil
}

// writeSprites: 스프라이트마다 <id>s<번호>.png 로 쓰고 res["sprites"] 에 이름·파일·크기
func writeSprites(sps []*unityfs.ObjectInfo, dir, id string, res map[string]any) {
	var out []map[string]any
	for i, sp := range sps {
		if i >= 400 {
			break
		}
		img, _, _, err := offEnv.Sprite(sp)
		if err != nil {
			continue
		}
		name := fmt.Sprintf("sprite%d", i)
		if m, _ := sp.ReadUntil("m_Name"); m != nil && unityfs.Str(m["m_Name"]) != "" {
			name = unityfs.Str(m["m_Name"])
		}
		sid := fmt.Sprintf("%ss%d", id, i)
		r := map[string]any{}
		if writePNG(dir, sid, img, r) != nil {
			continue
		}
		out = append(out, map[string]any{"n": name, "png": r["png"], "size": r["size"]})
	}
	if len(out) > 0 {
		res["sprites"] = out
	}
}

func fieldsJSON(fs []unityfs.Field) []map[string]string {
	out := make([]map[string]string, 0, len(fs))
	for _, f := range fs {
		out = append(out, map[string]string{"n": f.N, "t": f.T, "v": f.V})
	}
	return out
}

// mainTexture 는 머티리얼의 주 텍스처 (_MainTex · _BaseMap, 없으면 처음 것)
func mainTexture(o *unityfs.ObjectInfo, m map[string]any) *unityfs.ObjectInfo {
	envs, _ := unityfs.Get(m, "m_SavedProperties.m_TexEnvs").([][2]any)
	var first *unityfs.ObjectInfo
	for _, p := range envs {
		to, err := offEnv.Resolve(o.File, unityfs.Map(p[1])["m_Texture"])
		if err != nil || to.TypeName() != "Texture2D" {
			continue
		}
		if n := unityfs.Str(p[0]); n == "_MainTex" || n == "_BaseMap" {
			return to
		}
		if first == nil {
			first = to
		}
	}
	return first
}

func byteSize(n int) string {
	switch {
	case n >= 1<<20:
		return fmt.Sprintf("%.1fMB", float64(n)/(1<<20))
	case n >= 1<<10:
		return fmt.Sprintf("%.1fKB", float64(n)/(1<<10))
	}
	return fmt.Sprintf("%d바이트", n)
}
