package main

import (
	"bufio"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Entry 는 자동완성·호버·인레이 힌트에 쓰는 한 항목.
type Entry struct {
	ID    string `json:"id"`
	Name  string `json:"name,omitempty"`
	Desc  string `json:"desc,omitempty"`
	Extra string `json:"extra,omitempty"`
	// 다른 언어 이름 (사이트 언어 코드 → 이름). 지금은 버프만 — 연결 프로그램이 게임 폴더에서 모아 올린다
	Names map[string]string `json:"names,omitempty"`
	// 원본 위치: limbus_data 기준 파일과 list 안 순번
	File string `json:"file,omitempty"`
	Pos  int    `json:"pos,omitempty"`
}

type Index struct {
	Built     time.Time           `json:"built"`
	Kinds     map[string][]*Entry `json:"kinds"`
	KeyKind   map[string]string   `json:"keyKind"`   // JSON 키 이름 → 종류
	Enums     map[string][]string `json:"enums"`     // JSON 키 이름 → 값 목록
	Folders   map[string]int      `json:"folders"`   // limbus_data 폴더 → 항목 수
	Locales   []string            `json:"locales"`   // limbus_locale/KR 파일 이름
	Samples   map[string]string   `json:"samples"`   // 스크립트 이름 → 쓰인 예시 하나
	ScriptN   map[string]int      `json:"scriptN"`   // 스크립트 이름 → 원작에서 쓰인 횟수
	AbSamples map[string]string   `json:"abSamples"` // 버프 효과(list[].ability) 이름 → 쓰인 예시 하나
	AbN       map[string]int      `json:"abN"`       // 버프 효과 이름 → 원작에서 쓰인 횟수
}

// 덤프 폴더 → 종류, 그리고 이름을 가져올 로케일 파일
var dataKinds = []struct{ kind, folder, locale string }{
	{"ppassive", "personality-passive", ""},
	{"personality", "personality", "personalityList"},
	{"skill", "skill", "skillList"},
	{"passive", "passive", "passiveList"},
	{"buff", "buff", "bufList"},
	{"ego", "ego", "egoList"},
	{"enemy", "enemy", "enemyList"},
	{"abnormality", "abnormality-unit", "enemyList"},
	{"assistant", "assistant", "enemyList"},
	{"egogift", "ego-gift", "egoGiftData"},
	{"apart", "abnormality-part", ""}, // 환상체·보스 부위: 속도·내성·흐트러짐·부위 패시브가 여기 있다
}

func (w *Workspace) Index() (*Index, string) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return w.index, w.indexErr
}

func dumpFingerprint(dir string) string {
	h := sha1.New()
	fmt.Fprintf(h, "v%d\n", indexVersion)
	filepath.Walk(dir, func(p string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() && strings.HasSuffix(p, ".json") {
			fmt.Fprintf(h, "%s|%d|%d\n", p, info.Size(), info.ModTime().Unix())
		}
		return nil
	})
	return hex.EncodeToString(h.Sum(nil))[:16]
}

func (w *Workspace) BuildIndex() {
	dump := w.DumpDir()
	if _, err := os.Stat(filepath.Join(dump, "limbus_data")); err != nil {
		w.mu.Lock()
		w.index = emptyIndex()
		w.indexErr = "dumpedData 가 없어요 — 게임 메인화면에서 0 키를 눌러 덤프를 만들어 주세요"
		if w.Hosted {
			w.indexErr = "게임 데이터(dumpedData)를 아직 안 올렸어요 — 첫 화면이나 아래 상태줄 '계정 · MCP' 에서 zip 을 올려 주세요"
		}
		w.mu.Unlock()
		return
	}
	t0 := time.Now()
	fp := dumpFingerprint(dump)
	if v, ok := sharedIndex.Load(fp); ok {
		w.mu.Lock()
		w.index, w.indexErr = v.(*Index), ""
		w.mu.Unlock()
		return
	}
	defer func() {
		if ix, _ := w.Index(); ix != nil && len(ix.Kinds["skill"]) > 0 {
			sharedIndex.Store(fp, ix)
		}
	}()
	cache := filepath.Join(configDir(), "index-"+fp+".json")
	if b, err := os.ReadFile(cache); err == nil {
		ix := &Index{}
		if json.Unmarshal(b, ix) == nil && ix.Kinds != nil {
			w.mu.Lock()
			w.index, w.indexErr = ix, ""
			w.mu.Unlock()
			log.Printf("색인 캐시 사용 (%s)", time.Since(t0).Round(time.Millisecond))
			return
		}
	}
	ix, err := buildIndex(dump)
	w.mu.Lock()
	if err != nil {
		w.index, w.indexErr = emptyIndex(), err.Error()
	} else {
		w.index, w.indexErr = ix, ""
	}
	w.mu.Unlock()
	if err == nil {
		if b, e := json.Marshal(ix); e == nil {
			os.WriteFile(cache, b, 0o644)
		}
	}
	log.Printf("색인 완료 (%s)", time.Since(t0).Round(time.Millisecond))
}

// 같은 덤프(게임 버전)를 쓰는 작업공간끼리 색인을 나눠 쓴다
var sharedIndex sync.Map

// 색인 규칙을 바꾸면 올린다 (캐시 무효화)
const indexVersion = 12

// 값이 우연히 ID 와 겹치는 키
var notIDKeys = map[string]bool{"panicType": true, "season": true, "rank": true, "level": true, "number": true}

func emptyIndex() *Index {
	ix := &Index{Kinds: map[string][]*Entry{}, KeyKind: map[string]string{}, Enums: map[string][]string{}, Folders: map[string]int{}, Samples: map[string]string{}, ScriptN: map[string]int{}, AbSamples: map[string]string{}, AbN: map[string]int{}}
	ix.Kinds["script"] = builtinScripts()
	ix.Kinds["motion"] = motionEntries()
	return ix
}

func builtinScripts() []*Entry {
	f, err := dataFS.Open("data/scripts.txt")
	if err != nil {
		return nil
	}
	defer f.Close()
	var out []*Entry
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		if s := strings.TrimSpace(sc.Text()); s != "" {
			out = append(out, &Entry{ID: s})
		}
	}
	return out
}

var motionNames = []string{"Idle", "Default", "Move", "Attack", "Damaged", "Damaged_2", "Damaged_3",
	"Guard", "Evade", "Dead", "Break", "Reload", "Retire", "Retreat", "UnRetreat",
	"S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9", "S10", "S11", "S12",
	"S13", "S14", "S15", "S16", "S17", "S18", "S19", "S20", "S21",
	"Special1", "Special2", "Special3",
	"Parrying", "Parrying_Range", "Parrying_Lose",
	"Duel_Ready", "Duel_Win", "Duel_Lose", "Duel_Ready_Actor", "Duel_Ready_Target",
	"Duel_Compation", "Empty"}

func motionEntries() []*Entry {
	out := make([]*Entry, len(motionNames))
	for i, m := range motionNames {
		out[i] = &Entry{ID: m}
	}
	return out
}

type locEntry struct {
	ID        any    `json:"id"`
	Name      string `json:"name"`
	Title     string `json:"title"`
	Desc      string `json:"desc"`
	LevelList []struct {
		Name string `json:"name"`
		Desc string `json:"desc"`
	} `json:"levelList"`
}

// readLocale 는 limbus_locale/KR/<name>.json 을 id → 항목 으로 읽는다.
// Lethe 덤프는 {id: {...}} 모양이고, 게임 원형은 {dataList:[...]} 모양이라 둘 다 받는다.
func readLocale(dump, name string) map[string]*locEntry { return readLocaleIn(dump, "KR", name) }

// 덤프 폴더 이름 → 사이트 언어 코드
var otherLocales = []struct{ dir, lang string }{{"EN", "en"}, {"JP", "ja"}}

func readLocaleIn(dump, dir, name string) map[string]*locEntry {
	out := map[string]*locEntry{}
	b, err := os.ReadFile(filepath.Join(dump, "limbus_locale", dir, name+".json"))
	if err != nil {
		return out
	}
	var asList struct {
		DataList []*locEntry `json:"dataList"`
	}
	if json.Unmarshal(b, &asList) == nil && asList.DataList != nil {
		for _, e := range asList.DataList {
			out[idString(e.ID)] = e
		}
		return out
	}
	var asMap map[string]*locEntry
	if json.Unmarshal(b, &asMap) == nil {
		for k, e := range asMap {
			if e != nil {
				out[k] = e
			}
		}
	}
	return out
}

func idString(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	case json.Number:
		return t.String()
	}
	return fmt.Sprint(v)
}

func buildIndex(dump string) (*Index, error) {
	ix := emptyIndex()
	data := filepath.Join(dump, "limbus_data")

	keyVals := map[string]map[string]int{} // 키 → 값 → 횟수 (스칼라만)
	keyCount := map[string]int{}
	noteVal := func(k, v string) {
		m := keyVals[k]
		if m == nil {
			m = map[string]int{}
			keyVals[k] = m
		}
		if len(m) < 4000 {
			m[v]++
		}
		keyCount[k]++
	}
	var walk func(key string, v any)
	walk = func(key string, v any) {
		switch t := v.(type) {
		case map[string]any:
			if sn, ok := t["scriptName"].(string); ok {
				ix.ScriptN[sn]++
				if _, seen := ix.Samples[sn]; !seen || (len(t) > 1 && len(ix.Samples[sn]) < 30) {
					if b, err := json.Marshal(t); err == nil && len(b) < 600 {
						ix.Samples[sn] = string(b)
					}
				}
			}
			if ab, ok := t["ability"].(string); ok && key == "list" {
				ix.AbN[ab]++
				if _, seen := ix.AbSamples[ab]; !seen || (len(t) > 1 && len(ix.AbSamples[ab]) < 30) {
					if b, err := json.Marshal(t); err == nil && len(b) < 600 {
						ix.AbSamples[ab] = string(b)
					}
				}
			}
			for k, c := range t {
				walk(k, c)
			}
		case []any:
			for _, c := range t {
				walk(key, c)
			}
		case string:
			if key != "" && len(t) < 80 && !strings.ContainsAny(t, "\n") {
				noteVal(key, t)
			}
		case float64:
			if key != "" && t == float64(int64(t)) {
				noteVal(key, strconv.FormatInt(int64(t), 10))
			}
		}
	}

	folders, err := os.ReadDir(data)
	if err != nil {
		return nil, err
	}
	kindOf := map[string]string{}
	for _, dk := range dataKinds {
		kindOf[dk.folder] = dk.kind
	}
	type raw struct {
		file string
		pos  int
		obj  map[string]any
	}
	byKind := map[string][]raw{}
	for _, fd := range folders {
		if !fd.IsDir() {
			continue
		}
		files, _ := filepath.Glob(filepath.Join(data, fd.Name(), "*.json"))
		n := 0
		for _, f := range files {
			b, err := os.ReadFile(f)
			if err != nil {
				continue
			}
			var top any
			if json.Unmarshal(b, &top) != nil {
				continue
			}
			walk("", top)
			if m, ok := top.(map[string]any); ok {
				if l, ok := m["list"].([]any); ok {
					n += len(l)
					if kind, ok := kindOf[fd.Name()]; ok {
						rel, _ := filepath.Rel(data, f)
						for i, it := range l {
							if o, ok := it.(map[string]any); ok {
								byKind[kind] = append(byKind[kind], raw{filepath.ToSlash(rel), i, o})
							}
						}
					}
				}
			}
		}
		ix.Folders[fd.Name()] = n
	}

	// 종류별 항목 + 로케일 이름
	appearances := map[string]string{}
	for _, dk := range dataKinds {
		loc := readLocale(dump, dk.locale)
		var others []map[string]*locEntry
		if dk.kind == "buff" {
			for _, o := range otherLocales {
				others = append(others, readLocaleIn(dump, o.dir, dk.locale))
			}
		}
		seen := map[string]bool{}
		for _, r := range byKind[dk.kind] {
			id := idString(r.obj["id"])
			if dk.kind == "ppassive" {
				id = idString(r.obj["personalityID"])
			}
			if id == "" || id == "<nil>" || seen[id] {
				continue
			}
			seen[id] = true
			e := &Entry{ID: id, File: r.file, Pos: r.pos}
			l := loc[id]
			if l == nil { // 보스 · 어시스트는 이름을 nameID 로 따로 가리키곤 한다
				l = loc[idString(r.obj["nameID"])]
			}
			if l != nil {
				e.Name, e.Desc = l.Name, l.Desc
				if l.Title != "" {
					e.Name = strings.ReplaceAll(l.Title, "\n", " ") + " " + l.Name
				}
				if len(l.LevelList) > 0 {
					last := l.LevelList[len(l.LevelList)-1]
					e.Name, e.Desc = last.Name, last.Desc
				}
			}
			if a, ok := r.obj["appearance"].(string); ok && a != "" {
				e.Extra = a
				// 이름은 플레이어 쪽(인격 · 어시스트)을 먼저
				if _, has := appearances[a]; !has || ((dk.kind == "personality" || dk.kind == "assistant") && e.Name != "") {
					appearances[a] = e.Name
				}
			}
			if dk.kind == "skill" {
				e.Extra = skillSummary(r.obj)
			}
			for i, m := range others {
				if o := m[id]; o != nil && o.Name != "" {
					if e.Names == nil {
						e.Names = map[string]string{}
					}
					e.Names[otherLocales[i].lang] = o.Name
				}
			}
			if dk.kind == "buff" && e.Name == "" {
				if ic, ok := r.obj["iconId"].(string); ok {
					e.Extra = ic
				}
			}
			ix.Kinds[dk.kind] = append(ix.Kinds[dk.kind], e)
		}
	}
	// 보스: 보스전(includeBoss 또는 Boss 배경음) 스테이지에 나오는 적 · 환상체
	// 같은 웨이브의 잡몹은 빼고 체력이 가장 높은 유닛만
	hp := map[string]float64{}
	unit := map[string]*Entry{}
	for _, k := range []string{"enemy", "abnormality"} {
		for _, r := range byKind[k] {
			if h, ok := r.obj["hp"].(map[string]any); ok {
				if v, ok := h["defaultStat"].(float64); ok && v > hp[idString(r.obj["id"])] {
					hp[idString(r.obj["id"])] = v
				}
			}
		}
		for _, e := range ix.Kinds[k] {
			if _, has := unit[e.ID]; !has {
				unit[e.ID] = e
			}
		}
	}
	bossSeen := map[string]bool{}
	for _, wave := range bossUnits(data) {
		best, top := []string{}, -1.0
		for _, id := range wave {
			switch h := hp[id]; {
			case h > top:
				best, top = []string{id}, h
			case h == top:
				best = append(best, id)
			}
		}
		for _, id := range best {
			if e := unit[id]; e != nil && e.Name != "" && !bossSeen[id] {
				bossSeen[id] = true
				ix.Kinds["boss"] = append(ix.Kinds["boss"], e)
			}
		}
	}
	// 보스의 다음 페이즈(phaseIDList: 간수 1485 → 1486·1487)는 웨이브에 안 나오고 전투 중에 바뀌어 들어온다 — 보스로 같이 넣는다
	phases := map[string][]string{}
	for _, k := range []string{"enemy", "abnormality"} {
		for _, r := range byKind[k] {
			if l, ok := r.obj["phaseIDList"].([]any); ok {
				id := idString(r.obj["id"])
				for _, x := range l {
					phases[id] = append(phases[id], idString(x))
				}
			}
		}
	}
	for _, b := range append([]*Entry(nil), ix.Kinds["boss"]...) {
		step := 2 // 목록이 보스 자신부터면 순번 그대로, 아니면 다음 페이즈부터
		if l := phases[b.ID]; len(l) > 0 && l[0] == b.ID {
			step = 1
		}
		for n, pid := range phases[b.ID] {
			if pid == b.ID || bossSeen[pid] {
				continue
			}
			bossSeen[pid] = true
			e := unit[pid]
			if e == nil {
				continue
			}
			c := *e
			if e.Name == "" || e.Name == b.Name {
				c.Name = fmt.Sprintf("%s · %d페이즈", b.Name, n+step)
			} else {
				c.Name = fmt.Sprintf("%s (%s · %d페이즈)", e.Name, b.Name, n+step)
			}
			e = &c
			ix.Kinds["boss"] = append(ix.Kinds["boss"], e)
		}
	}
	for a, n := range appearances {
		ix.Kinds["appearance"] = append(ix.Kinds["appearance"], &Entry{ID: a, Name: n})
	}
	sort.Slice(ix.Kinds["appearance"], func(i, j int) bool { return ix.Kinds["appearance"][i].ID < ix.Kinds["appearance"][j].ID })

	for id, l := range readLocale(dump, "characterList") {
		ix.Kinds["character"] = append(ix.Kinds["character"], &Entry{ID: id, Name: l.Name})
	}
	for id, l := range readLocale(dump, "keywordList") {
		ix.Kinds["keyword"] = append(ix.Kinds["keyword"], &Entry{ID: id, Name: l.Name, Desc: l.Desc})
	}

	// 스크립트: 문서 목록 + 데이터에서 실제로 쓰인 것
	have := map[string]bool{}
	for _, e := range ix.Kinds["script"] {
		have[e.ID] = true
	}
	for s := range ix.ScriptN {
		if !have[s] {
			ix.Kinds["script"] = append(ix.Kinds["script"], &Entry{ID: s})
		}
	}
	for _, e := range ix.Kinds["script"] {
		if n := ix.ScriptN[e.ID]; n > 0 {
			e.Extra = fmt.Sprintf("원작 %d회", n)
		}
	}

	// 키 → 종류: 값의 대부분이 어떤 종류의 ID 면 그 종류로 본다
	idSets := map[string]map[string]bool{}
	for k, es := range ix.Kinds {
		s := map[string]bool{}
		for _, e := range es {
			s[e.ID] = true
		}
		idSets[k] = s
	}
	order := []string{"skill", "passive", "personality", "ego", "enemy", "abnormality", "buff", "appearance", "egogift", "character", "keyword", "motion"}
	for key, vals := range keyVals {
		if key == "id" || keyCount[key] < 3 || notIDKeys[key] {
			continue
		}
		// 값 대부분이 1000 미만 숫자면 ID 가 아니라 수치다 (sizeX, panicType 등)
		small, tot := 0, 0
		for v, c := range vals {
			tot += c
			if n, err := strconv.Atoi(v); err == nil && n < 1000 {
				small += c
			}
		}
		smallKey := tot > 0 && float64(small)/float64(tot) > 0.5
		best, bestScore := "", 0.0
		for _, k := range order {
			hit, tot := 0, 0
			for v, c := range vals {
				tot += c
				if idSets[k][v] {
					hit += c
				}
			}
			if tot > 0 {
				sc := float64(hit) / float64(tot)
				if sc > bestScore {
					best, bestScore = k, sc
				}
			}
		}
		okKind := bestScore >= 0.6
		if best == "character" {
			okKind = okKind && strings.Contains(strings.ToLower(key), "character")
		} else if smallKey {
			okKind = false
		}
		if okKind {
			ix.KeyKind[key] = best
			continue
		}
		// 종류가 아니면 값이 적은 열거형인지
		// 맵·배경음은 수백 개라도 고를 목록으로 둔다 (인카운터 블록)
		if len(vals) <= 80 && keyCount[key] >= 10 || key == "mapName" || key == "bgmList" {
			allNum := true
			for v := range vals {
				if _, err := strconv.ParseFloat(v, 64); err != nil {
					allNum = false
					break
				}
			}
			if !allNum {
				vs := make([]string, 0, len(vals))
				for v := range vals {
					vs = append(vs, v)
				}
				sort.Slice(vs, func(i, j int) bool { return vals[vs[i]] > vals[vs[j]] })
				ix.Enums[key] = vs
			}
		}
	}
	ix.KeyKind["scriptName"] = "script"
	ix.KeyKind["skillMotion"] = "motion"
	ix.KeyKind["appearance"] = "appearance"

	if ls, err := os.ReadDir(filepath.Join(dump, "limbus_locale", "KR")); err == nil {
		for _, l := range ls {
			ix.Locales = append(ix.Locales, strings.TrimSuffix(l.Name(), ".json"))
		}
	}
	ix.Built = time.Now()
	return ix, nil
}

var koTerm = map[string]string{
	"SLASH": "참격", "PENETRATE": "관통", "HIT": "타격",
	"CRIMSON": "분노", "SCARLET": "색욕", "AMBER": "나태", "SHAMROCK": "탐식", "AZURE": "우울", "INDIGO": "오만", "VIOLET": "질투", "NEUTRAL": "무속성",
	"ATTACK": "공격", "GUARD": "방어", "EVADE": "회피", "COUNTER": "반격",
}

// skillSummary 는 "참격 · 진홍 · 기본위력 5 · 코인 3" 같은 한 줄.
func skillSummary(o map[string]any) string {
	sd, _ := o["skillData"].([]any)
	if len(sd) == 0 {
		return ""
	}
	// 동기화 단계마다 바뀐 칸만 있으니 앞에서부터 덮어 합친다
	d := map[string]any{}
	for _, lv := range sd {
		if m, ok := lv.(map[string]any); ok {
			for k, v := range m {
				d[k] = v
			}
		}
	}
	parts := []string{}
	for _, k := range []string{"atkType", "attributeType", "defType"} {
		if v, ok := d[k].(string); ok {
			if ko, ok := koTerm[v]; ok {
				v = ko
			}
			parts = append(parts, v)
		}
	}
	if v, ok := d["defaultValue"].(float64); ok {
		parts = append(parts, fmt.Sprintf("기본 %g", v))
	}
	if cl, ok := d["coinList"].([]any); ok && len(cl) > 0 {
		parts = append(parts, fmt.Sprintf("코인 %d", len(cl)))
		if c0, ok := cl[0].(map[string]any); ok {
			if sv, ok := c0["scale"].(float64); ok {
				parts = append(parts, fmt.Sprintf("+%g", sv))
			}
		}
	}
	if m, ok := d["skillMotion"].(string); ok {
		parts = append(parts, m)
	}
	return strings.Join(parts, " · ")
}

// VanillaEntry 는 원본 list 항목 하나를 돌려준다.
func (w *Workspace) VanillaEntry(file string, pos int) (json.RawMessage, error) {
	p, err := w.resolveDump(filepath.Join("limbus_data", file))
	if err != nil {
		return nil, err
	}
	b, err := os.ReadFile(p)
	if err != nil {
		return nil, err
	}
	var top struct {
		List []json.RawMessage `json:"list"`
	}
	if err := json.Unmarshal(b, &top); err != nil {
		return nil, err
	}
	if pos < 0 || pos >= len(top.List) {
		return nil, fmt.Errorf("범위 밖")
	}
	return top.List[pos], nil
}

// bossUnits 는 battle-* 폴더에서 보스전 웨이브마다 유닛 ID 를 모은다
func bossUnits(data string) [][]string {
	var out [][]string
	dirs, _ := filepath.Glob(filepath.Join(data, "battle-*"))
	for _, d := range dirs {
		files, _ := filepath.Glob(filepath.Join(d, "*.json"))
		for _, f := range files {
			b, err := os.ReadFile(f)
			if err != nil {
				continue
			}
			var top struct {
				List []struct {
					IncludeBoss int `json:"includeBoss"`
					WaveList    []struct {
						BgmList  []string `json:"bgmList"`
						UnitList []struct {
							UnitID any `json:"unitID"`
						} `json:"unitList"`
					} `json:"waveList"`
				} `json:"list"`
			}
			if json.Unmarshal(b, &top) != nil {
				continue
			}
			for _, st := range top.List {
				for _, w := range st.WaveList {
					boss := st.IncludeBoss == 1
					for _, m := range w.BgmList {
						if strings.Contains(strings.ToLower(m), "boss") {
							boss = true
						}
					}
					if !boss {
						continue
					}
					var ids []string
					for _, u := range w.UnitList {
						ids = append(ids, idString(u.UnitID))
					}
					out = append(out, ids)
				}
			}
		}
	}
	return out
}
