// 스킬 보이스 연결: 소리를 올려 Audio.json 에 이름으로 등록하고, 스킬마다 "언제 이 소리" 를 고르면
// skillData 의 abilityScriptList 에 Modular/TIMING:<때>/playcustomsound(<이름>) 를 써 넣는다.
import { T } from './i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type FileNode } from './api'
import { parseLoose } from './importer'
import { addSound, readSounds, removeSound, safeName, soundUrl, type SoundEntry } from './sounds'
import { useToast } from './ui'

type Obj = Record<string, unknown>
type Row = { timing: string; sound: string; vol: string }
type Skill = { id: string; file: string; name: string; rows: Row[]; orig: string }
type Unit = { id: string; name: string; skills: string[] }

// 스킬에 거는 때 (Modular 타이밍 이름). 앞쪽이 자주 쓰는 것
export const VOICE_TIMINGS: [string, string][] = [
  ['StartVisualSkillUse', T('스킬 연출 시작 (대사 넣기 좋음)')],
  ['WhenUse', T('스킬 사용')],
  ['StartDuel', T('합 시작')],
  ['WinDuel', T('합 승리')],
  ['DefeatDuel', T('합 패배')],
  ['BeforeAttack', T('공격 직전')],
  ['OnSucceedAttack', T('공격 적중 (코인마다)')],
  ['EndSkill', T('스킬 끝')],
]

const VOICE_RE = /^Modular\/TIMING:([A-Za-z]+)\/playcustomsound\(([^,)]+)(?:,(\d+))?\)$/

export function voiceScript(r: Row) {
  return `Modular/TIMING:${r.timing}/playcustomsound(${r.sound}${r.vol ? `,${r.vol}` : ''})`
}

/** skillData 의 abilityScriptList 안 보이스 줄을 rows 로 바꾼다 (첫 단계 + 자기 목록을 가진 뒷 단계) */
export function applyVoice(skill: Obj, rows: Row[]) {
  const levels = (skill.skillData as Obj[] | undefined) ?? []
  levels.forEach((lv, i) => {
    if (i > 0 && !Array.isArray(lv.abilityScriptList)) return // 뒷 단계는 목록이 없으면 앞 단계 것을 이어 쓴다
    const keep = ((lv.abilityScriptList as Obj[] | undefined) ?? []).filter((a) => !VOICE_RE.test(String(a?.scriptName ?? '')))
    lv.abilityScriptList = [...keep, ...rows.filter((r) => r.sound).map((r) => ({ scriptName: voiceScript(r) }))]
  })
}

function readRows(skill: Obj): Row[] {
  const lv = ((skill.skillData as Obj[] | undefined) ?? [])[0]
  const out: Row[] = []
  for (const a of (lv?.abilityScriptList as Obj[] | undefined) ?? []) {
    const m = VOICE_RE.exec(String(a?.scriptName ?? ''))
    if (m) out.push({ timing: m[1], sound: m[2], vol: m[3] ?? '' })
  }
  return out
}

const files = (n: FileNode | null) => (n?.children ?? []).filter((c) => !c.dir && c.name.endsWith('.json')).map((c) => c.path)

async function readList(path: string): Promise<Obj[]> {
  try {
    const v = parseLoose(await api.read(path)) as Obj
    return (Array.isArray(v?.list) ? v.list : []) as Obj[]
  } catch {
    return []
  }
}

async function readNames(mod: string, lf: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const p of files(await api.tree(`${mod}/custom_limbus_locale/KR/${lf}`).catch(() => null))) {
    try {
      const v = parseLoose(await api.read(p)) as Obj
      const list = (Array.isArray(v?.dataList) ? v.dataList : Object.values(v ?? {})) as Obj[]
      for (const e of list) {
        if (!e || typeof e !== 'object' || e.id == null) continue
        const ll = e.levelList as Obj[] | undefined
        out[String(e.id)] = String((ll?.[ll.length - 1]?.name as string) ?? e.title ?? e.name ?? '')
      }
    } catch {
      /* 깨진 파일은 넘어간다 */
    }
  }
  return out
}

export function VoiceStudio({ mod, onChanged }: { mod: string; onChanged: (paths: string[]) => void }) {
  const toast = useToast()
  const [sounds, setSounds] = useState<SoundEntry[]>([])
  const [skills, setSkills] = useState<Skill[]>([])
  const [units, setUnits] = useState<Unit[]>([])
  const [unit, setUnit] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const up = useRef<HTMLInputElement>(null)
  const upFor = useRef<((name: string) => void) | null>(null)

  const load = async () => {
    setLoading(true)
    const [snd, sk, pe, skN, peN] = await Promise.all([
      readSounds(mod),
      api.tree(`${mod}/custom_limbus_data/skill`).catch(() => null),
      api.tree(`${mod}/custom_limbus_data/personality`).catch(() => null),
      readNames(mod, 'skillList'),
      readNames(mod, 'personalityList'),
    ])
    setSounds(snd)
    const list: Skill[] = []
    for (const f of files(sk))
      for (const s of await readList(f)) {
        if (s?.id == null) continue
        const rows = readRows(s)
        list.push({ id: String(s.id), file: f, name: skN[String(s.id)] ?? '', rows, orig: JSON.stringify(rows) })
      }
    setSkills(list)
    const us: Unit[] = []
    for (const f of files(pe))
      for (const p of await readList(f)) {
        if (p?.id == null) continue
        const ids = [...((p.attributeList as Obj[] | undefined) ?? []).map((a) => String(a.skillId)), ...((p.defenseSkillIDList as unknown[] | undefined) ?? []).map(String)]
        us.push({ id: String(p.id), name: peN[String(p.id)] ?? '', skills: [...new Set(ids)] })
      }
    setUnits(us)
    setUnit((u) => (u && (u === '*' || us.some((x) => x.id === u)) ? u : us[0]?.id ?? '*'))
    setLoading(false)
  }
  useEffect(() => {
    load()
  }, [mod])

  const shown = useMemo(() => {
    if (unit === '*') return skills
    const u = units.find((x) => x.id === unit)
    return u ? u.skills.map((id) => skills.find((s) => s.id === id)).filter((s): s is Skill => !!s) : skills
  }, [unit, units, skills])
  const dirty = skills.filter((s) => JSON.stringify(s.rows) !== s.orig)

  const setRows = (id: string, f: (r: Row[]) => Row[]) => setSkills((l) => l.map((s) => (s.id === id ? { ...s, rows: f(s.rows) } : s)))

  const upload = (then?: (name: string) => void) => {
    upFor.current = then ?? null
    up.current?.click()
  }
  const onFiles = async (fl: FileList | null) => {
    if (!fl?.length) return
    setBusy(true)
    let last = ''
    try {
      for (const f of Array.from(fl)) {
        let name = safeName(f.name) || 'voice'
        const taken = new Set(sounds.map((s) => s.name))
        for (let i = 2; taken.has(name); i++) name = `${safeName(f.name)}_${i}`
        await addSound(mod, name, f, 'Voice')
        last = name
      }
      setSounds(await readSounds(mod))
      toast(T('소리 {0}개를 올렸어요', fl.length), 'ok')
      if (last && upFor.current) upFor.current(last)
      onChanged([`${mod}/custom_sounds/Audio.json`])
    } catch (e) {
      toast(T('소리를 읽지 못했어요: {0}', (e as Error).message), 'err')
    } finally {
      setBusy(false)
      if (up.current) up.current.value = ''
    }
  }

  const save = async () => {
    setBusy(true)
    try {
      const byFile = new Map<string, Skill[]>()
      for (const s of dirty) byFile.set(s.file, [...(byFile.get(s.file) ?? []), s])
      for (const [f, ss] of byFile) {
        const doc = parseLoose(await api.read(f)) as Obj
        for (const s of (doc.list as Obj[]) ?? []) {
          const d = ss.find((x) => x.id === String(s?.id))
          if (d) applyVoice(s, d.rows)
        }
        await api.write(f, JSON.stringify(doc, null, 2) + '\n')
      }
      setSkills((l) => l.map((s) => ({ ...s, orig: JSON.stringify(s.rows) })))
      toast(T('보이스를 스킬에 넣었어요 — 게임에서 8 키로 다시 읽으세요'), 'ok')
      onChanged([...byFile.keys()])
    } catch (e) {
      toast(String((e as Error).message ?? e), 'err')
    } finally {
      setBusy(false)
    }
  }

  const used = (name: string) => skills.some((s) => s.rows.some((r) => r.sound === name))

  return (
    <div className="voicestudio">
      <input ref={up} type="file" accept="audio/*,.wav,.mp3,.ogg" multiple hidden onChange={(e) => onFiles(e.target.files)} />
      <div className="panelhead">
        {T('스킬 보이스')} <span className="mono faint">{mod}</span>
        <span className="grow" />
        <select className="field" value={unit} onChange={(e) => setUnit(e.target.value)}>
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.id} {u.name}
            </option>
          ))}
          <option value="*">{T('모든 스킬')}</option>
        </select>
        <button className="btn primary" disabled={busy || !dirty.length} onClick={save}>
          {T('저장')}
          {dirty.length ? ` (${dirty.length})` : ''}
        </button>
      </div>
      <div className="vs-body">
        <div className="vs-lib">
          <div className="vs-h">
            {T('소리')} <span className="faint">custom_sounds/Audio.json</span>
            <span className="grow" />
            <button className="btn small" disabled={busy} onClick={() => upload()}>
              {T('올리기')}
            </button>
          </div>
          {sounds.length === 0 && <div className="p faint">{T('wav · mp3 · ogg 를 올리면 wav 로 바꿔 넣어요.')}</div>}
          {sounds.map((s) => (
            <div key={s.name} className="vs-snd">
              <div className="vs-sn">
                <b className="mono">{s.name}</b>
                <span className="faint">{s.soundType ?? 'Unknown'}</span>
                <span className="grow" />
                <button
                  className="btn small ghost"
                  title={used(s.name) ? T('스킬에서 쓰는 중') : ''}
                  disabled={busy || used(s.name)}
                  onClick={async () => {
                    await removeSound(mod, s.name)
                    setSounds(await readSounds(mod))
                    onChanged([`${mod}/custom_sounds/Audio.json`])
                  }}
                >
                  {T('지우기')}
                </button>
              </div>
              <audio controls preload="none" src={soundUrl(mod, s)} />
            </div>
          ))}
        </div>
        <div className="vs-skills">
          {loading && <div className="p faint">{T('읽는 중…')}</div>}
          {!loading && shown.length === 0 && <div className="p faint">{T('이 모드에 스킬이 없어요. 인격을 먼저 복제하거나 덮어씌우세요.')}</div>}
          {shown.map((s) => (
            <div key={s.id} className="vs-skill">
              <div className="vs-sk">
                <span className="mono">{s.id}</span> <b>{s.name || <span className="faint">{T('(이름 없음)')}</span>}</b>
                <span className="grow" />
                <button className="btn small ghost" onClick={() => setRows(s.id, (r) => [...r, { timing: 'StartVisualSkillUse', sound: sounds[0]?.name ?? '', vol: '' }])}>
                  {T('+ 보이스')}
                </button>
              </div>
              {s.rows.map((r, i) => (
                <div key={i} className="vs-row">
                  <select className="field" value={r.timing} onChange={(e) => setRows(s.id, (rs) => rs.map((x, j) => (j === i ? { ...x, timing: e.target.value } : x)))}>
                    {VOICE_TIMINGS.map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                    {!VOICE_TIMINGS.some(([k]) => k === r.timing) && <option value={r.timing}>{r.timing}</option>}
                  </select>
                  <select className="field mono" value={r.sound} onChange={(e) => setRows(s.id, (rs) => rs.map((x, j) => (j === i ? { ...x, sound: e.target.value } : x)))}>
                    <option value="">{T('— 소리 고르기 —')}</option>
                    {sounds.map((x) => (
                      <option key={x.name} value={x.name}>
                        {x.name}
                      </option>
                    ))}
                    {r.sound && !sounds.some((x) => x.name === r.sound) && <option value={r.sound}>{T('{0} (없음)', r.sound)}</option>}
                  </select>
                  <input
                    className="field mono vs-vol"
                    placeholder={T('음량%')}
                    value={r.vol}
                    onChange={(e) => setRows(s.id, (rs) => rs.map((x, j) => (j === i ? { ...x, vol: e.target.value.replace(/\D/g, '').slice(0, 3) } : x)))}
                  />
                  <button className="btn small ghost" disabled={busy} onClick={() => upload((n) => setRows(s.id, (rs) => rs.map((x, j) => (j === i ? { ...x, sound: n } : x))))}>
                    {T('새 소리')}
                  </button>
                  <button className="btn small ghost" onClick={() => setRows(s.id, (rs) => rs.filter((_, j) => j !== i))}>
                    ×
                  </button>
                </div>
              ))}
            </div>
          ))}
          <div className="p faint small">
            {T('저장하면 스킬의 abilityScriptList 에 Modular/TIMING:<때>/playcustomsound(<이름>) 가 들어가요. ModularSkillScripts 플러그인이 있어야 해요.')}
          </div>
        </div>
      </div>
    </div>
  )
}
