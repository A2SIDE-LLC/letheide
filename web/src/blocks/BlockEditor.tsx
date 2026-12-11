// 쉬운 모드: 코드 탭의 JSON 을 스크래치식 블록으로 보여 주고 고친다.
// 같은 Doc(모나코 모델)을 고치므로 저장·되돌리기·더러움 표시·전문가 모드와 그대로 이어진다.
// 블록에서 고치면 JSON 을 다시 써서 주석은 사라진다 (위에 알림). 블록이 모르는 키는 손대지 않고 남는다.
import { T } from '../i18n'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { Doc } from '../CodeEditor'
import type { Lookup } from '../lethe'
import { dataFolderOf, shownName } from '../lethe'
import { localeById, parseLoose, stripJsonc } from '../importer'
import { api } from '../api'
import { SkillBlocks } from './SkillBlocks'
import { PersonalityBlocks } from './PersonalityBlocks'
import { PassiveBlocks, PersonalityPassiveBlocks } from './PassiveBlocks'
import { BuffBlocks } from './BuffBlocks'
import { BattleEventBlocks, DanteBlocks, EncounterBlocks, SubchapterBlocks } from './StageBlocks'
import { ChapterBlocks, FlairBlocks, LocaleBlocks, MapBlocks, MetaBlocks, ParticleBlocks, VfxBlocks } from './AssetBlocks'
import './blocks.css'

/** 블록으로 열 수 있는 데이터 폴더 */
export const EASY_FOLDERS = ['skill', 'personality', 'passive', 'personality-passive', 'buff', 'dante-ability']
export const easyKindOf = (path: string) => {
  if (/^[^/]+\/custom_battle_events\/[^/]+\.json$/.test(path)) return 'battle-events'
  if (/^[^/]+\/custom_encounters\/[^/]+\/encounter\.json$/.test(path)) return 'encounter'
  if (/^[^/]+\/custom_encounters\/[^/]+\/subchapterui\.json$/.test(path)) return 'subchapter'
  if (/^[^/]+\/(custom_motions|motion_appearances)\/[^/]+\/CharacterVFX\.json$/.test(path)) return 'vfx'
  if (/^[^/]+\/(custom_motions|motion_appearances)\/[^/]+\/flair\.json$/.test(path)) return 'flair'
  if (/\/vfx\/[^/]+\.particle\.json$/.test(path)) return 'particle'
  if (/^[^/]+\/custom_maps\/[^/]+\/map\.json$/.test(path)) return 'map'
  if (/^[^/]+\/custom_chapters\/[^/]+\/chapter\.json$/.test(path)) return 'chapter'
  if (/^[^/]+\/custom_(chapters|stories)\/[^/]+\/meta\.json$/.test(path)) return 'meta'
  if (/^[^/]+\/custom_limbus_locale\/.+\.json$/.test(path)) return 'locale'
  const f = dataFolderOf(path)
  return f && EASY_FOLDERS.includes(f) && path.includes('/custom_limbus_data/') ? f : undefined
}

const KEY = 'letheide.easy'
export function easyPref(): boolean {
  try {
    return localStorage.getItem(KEY) !== '0'
  } catch {
    return true
  }
}
export function setEasyPref(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    /* 저장소 막힘 */
  }
}

/** [쉬움 | 전문가] 스위치 */
export function EasySwitch({ easy, onChange }: { easy: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="bk-switch" role="tablist">
      <button className={easy ? 'on' : ''} onClick={() => onChange(true)} title={T('블록을 끌어다 놓아 만들기')}>
        {T('쉬움')}
      </button>
      <button className={easy ? '' : 'on'} onClick={() => onChange(false)} title={T('JSON 을 직접 고치기')}>
        {T('전문가')}
      </button>
    </div>
  )
}

type Parsed = { ok: true; value: Record<string, unknown>; comments: boolean } | { ok: false; err: string }

function parse(doc: Doc): Parsed {
  const text = doc.model.getValue()
  try {
    const v = parseLoose(text)
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, err: T('맨 위가 {…} 가 아니에요') }
    let plain = true
    try {
      JSON.parse(text.replace(/^﻿/, ''))
    } catch {
      plain = false
    }
    return { ok: true, value: v as Record<string, unknown>, comments: !plain && stripJsonc(text) !== text }
  } catch (e) {
    return { ok: false, err: String((e as Error).message ?? e) }
  }
}

export interface BlockProps {
  data: Record<string, unknown>
  update: (fn: (d: Record<string, unknown>) => void) => void
  lookup: Lookup | null
  path: string
  onFilesChanged: (paths: string[]) => void
}

export function BlockEditor({ doc, lookup, onFilesChanged }: { doc: Doc; lookup: Lookup | null; onFilesChanged: (paths: string[]) => void }) {
  const [p, setP] = useState<Parsed>(() => parse(doc))
  const own = useRef(false)

  useEffect(() => {
    setP(parse(doc))
    const d = doc.model.onDidChangeContent(() => {
      if (!own.current) setP(parse(doc)) // 전문가 모드·AI 가 고친 것
    })
    return () => d.dispose()
  }, [doc])

  if (!p.ok)
    return (
      <div className="bk-root">
        <div className="bk-broken">
          <b>{T('JSON 형식이 깨져서 블록으로 못 열어요')}</b>
          <div className="mono faint">{p.err}</div>
          <div>{T('위 [전문가] 로 바꿔 고친 뒤 다시 오세요.')}</div>
        </div>
      </div>
    )

  const update = (fn: (d: Record<string, unknown>) => void) => {
    const next = structuredClone(p.value)
    fn(next)
    own.current = true
    try {
      doc.model.pushStackElement() // 블록 하나 고친 것 = 되돌리기 한 번
      doc.model.pushEditOperations([], [{ range: doc.model.getFullModelRange(), text: JSON.stringify(next, null, 2) + '\n' }], () => null)
      doc.model.pushStackElement()
    } finally {
      own.current = false
    }
    setP({ ok: true, value: next, comments: false })
  }

  const kind = easyKindOf(doc.path)
  const props: BlockProps = { data: p.value, update, lookup, path: doc.path, onFilesChanged }
  let body: ReactNode = null
  if (doc.readOnly) body = <div className="bk-note">{T('원작 파일은 읽기만 돼요 — 모드로 가져온 뒤 고치세요.')}</div>
  else if (kind === 'skill') body = <SkillBlocks {...props} />
  else if (kind === 'personality') body = <PersonalityBlocks {...props} />
  else if (kind === 'passive') body = <PassiveBlocks {...props} />
  else if (kind === 'personality-passive') body = <PersonalityPassiveBlocks {...props} />
  else if (kind === 'buff') body = <BuffBlocks {...props} />
  else if (kind === 'dante-ability') body = <DanteBlocks {...props} />
  else if (kind === 'battle-events') body = <BattleEventBlocks {...props} />
  else if (kind === 'encounter') body = <EncounterBlocks {...props} />
  else if (kind === 'subchapter') body = <SubchapterBlocks {...props} />
  else if (kind === 'vfx') body = <VfxBlocks {...props} />
  else if (kind === 'flair') body = <FlairBlocks {...props} />
  else if (kind === 'particle') body = <ParticleBlocks {...props} />
  else if (kind === 'map') body = <MapBlocks {...props} />
  else if (kind === 'chapter') body = <ChapterBlocks {...props} />
  else if (kind === 'meta') body = <MetaBlocks {...props} />
  else if (kind === 'locale') body = <LocaleBlocks {...props} />
  // 블록 화면엔 모나코 포커스가 없으니 되돌리기·다시하기를 여기서 받는다 (칸 안의 글자 되돌리기 대신 파일 단위로)
  const onKey = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || doc.readOnly) return
    const k = e.key.toLowerCase()
    const m = doc.model as unknown as { undo(): void; redo(): void } // 타입 정의엔 없지만 모델에 있다
    if (k === 'z' && !e.shiftKey) m.undo()
    else if (k === 'y' || (k === 'z' && e.shiftKey)) m.redo()
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  return (
    <div className="bk-root" tabIndex={-1} onKeyDown={onKey}>
      {p.comments && <div className="bk-note warn">{T('이 파일엔 주석(//)이 있어요. 블록에서 고치면 주석은 사라져요.')}</div>}
      {body}
    </div>
  )
}

// ── 작은 칸들 (스킬·인격 블록이 같이 씀)

export function Num({ value, onChange, step = 1, min, width = 4, title }: { value: unknown; onChange: (v: number) => void; step?: number; min?: number; width?: number; title?: string }) {
  const [s, setS] = useState(String(value ?? 0))
  useEffect(() => setS(String(value ?? 0)), [value])
  return (
    <input
      className="bk-num"
      style={{ width: `${width + 1.5}ch` }}
      value={s}
      title={title}
      inputMode="decimal"
      onChange={(e) => {
        setS(e.target.value)
        const v = Number(e.target.value)
        if (e.target.value.trim() !== '' && Number.isFinite(v) && (min == null || v >= min)) onChange(v)
      }}
      onBlur={() => setS(String(value ?? 0))}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault()
          const v = Number(value ?? 0) + (e.key === 'ArrowUp' ? step : -step)
          if (min == null || v >= min) onChange(Math.round(v * 1000) / 1000)
        }
      }}
    />
  )
}

export function Pick({ value, options, onChange, title }: { value: unknown; options: { id: string; name: string }[]; onChange: (v: string) => void; title?: string }) {
  const v = String(value ?? '')
  const has = options.some((o) => o.id === v)
  return (
    <select className="bk-pick" value={v} title={title} onChange={(e) => onChange(e.target.value)}>
      {!has && <option value={v}>{v || T('(없음)')}</option>}
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  )
}

export function Seg({ value, options, onChange, color }: { value: unknown; options: { id: string; name: string }[]; onChange: (v: string) => void; color?: (id: string) => string }) {
  return (
    <span className="bk-seg">
      {options.map((o) => (
        <button key={o.id} className={value === o.id ? 'on' : ''} style={color && value === o.id ? { background: color(o.id), borderColor: color(o.id) } : undefined} onClick={() => onChange(o.id)}>
          {o.name}
        </button>
      ))}
    </span>
  )
}

let listSeq = 0
/** 버프 고르기: 원작 버프 이름으로 찾고, 목록에 없는 이름(내 버프)도 그대로 적을 수 있다 */
export function BuffPick({ value, lookup, onChange }: { value: unknown; lookup: Lookup | null; onChange: (v: string) => void }) {
  const [id] = useState(() => `bk-buffs-${++listSeq}`)
  const buffs = lookup?.ix.kinds.buff ?? []
  // 칸에는 사이트 언어 이름(없으면 한국어)을 보이고 ID 는 마우스를 올리면. 이름이 겹치는 버프는 "이름 (ID)" 로 구분
  // 찾기는 어느 언어 이름으로 쳐도 된다 (한국어 · 영어 · 일본어)
  const { dup, names, alias } = useMemo(() => {
    const dup = new Map<string, number>()
    const names = new Map<string, string>()
    const alias = new Map<string, string[]>() // 아무 언어 이름 → ID 들
    for (const x of buffs) {
      const nm = shownName(x)
      if (nm) {
        names.set(x.id, nm)
        dup.set(nm, (dup.get(nm) ?? 0) + 1)
      }
      for (const a of new Set([x.name, ...Object.values(x.names ?? {})].filter(Boolean) as string[])) alias.set(a, [...(alias.get(a) ?? []), x.id])
    }
    return { dup, names, alias }
  }, [buffs])
  const label = (bid: string) => {
    const nm = names.get(bid)
    return !nm ? bid : (dup.get(nm) ?? 0) > 1 ? `${nm} (${bid})` : nm
  }
  const cur = String(value ?? '')
  const [s, setS] = useState(() => label(cur))
  useEffect(() => setS(label(cur)), [cur, buffs]) // eslint-disable-line react-hooks/exhaustive-deps
  const find = (t: string) => {
    const m = /\(([^()]+)\)$/.exec(t)
    if (m && buffs.some((x) => x.id === m[1])) return m[1]
    if (buffs.some((x) => x.id === t)) return t
    const ids = alias.get(t)
    return ids?.length === 1 ? ids[0] : undefined
  }
  return (
    <span className="bk-buff">
      <input
        list={id}
        value={s}
        title={cur ? T('버프 ID: {0}', cur) : T('버프 이름이나 ID 로 찾기')}
        placeholder={T('버프')}
        size={Math.max(6, Math.min(18, s.length + 1))}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setS(e.target.value)
          const hit = find(e.target.value)
          if (hit) onChange(hit)
        }}
        onBlur={() => {
          const t = s.trim()
          if (!t) return setS(label(cur))
          const hit = find(t)
          // 목록에 없는 이름은 내 버프 ID 로 그대로
          if (!hit && t !== cur) onChange(t)
        }}
      />
      <datalist id={id}>
        {buffs.slice(0, 1500).map((x) => (
          <option key={x.id} value={label(x.id)}>
            {[x.id, ...new Set([x.name, ...Object.values(x.names ?? {})].filter((a) => a && a !== names.get(x.id)))].join(' · ')}
          </option>
        ))}
      </datalist>
    </span>
  )
}

export function Prop({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="bk-prop">
      <span className="bk-lbl">{label}</span>
      {children}
    </span>
  )
}

/** 두 번 눌러야 지워지는 버튼 */
export function DeleteButton({ onDelete, label }: { onDelete: () => void; label?: string }) {
  const [sure, setSure] = useState(false)
  useEffect(() => {
    if (!sure) return
    const t = setTimeout(() => setSure(false), 3000)
    return () => clearTimeout(t)
  }, [sure])
  return (
    <button className={`btn small ${sure ? 'danger' : 'ghost'}`} onClick={() => (sure ? onDelete() : setSure(true))}>
      {sure ? T('정말 지우기') : (label ?? T('스킬 지우기'))}
    </button>
  )
}

/** 데이터 파일과 짝인 텍스트 파일(custom_limbus_locale/KR/<종류>/<같은 이름>)을 읽고 쓴다. 더 쓸 곳(keywordList 등)은 also 로 */
export function useLocaleFile(path: string, folder: string, kind: string, also: string[] = []) {
  const locPath = path.replace(`/custom_limbus_data/${folder}/`, `/custom_limbus_locale/KR/${kind}/`)
  const [loc, setLoc] = useState<Record<string, Record<string, unknown>>>({})
  const [edits, setEdits] = useState<Record<string, Record<string, unknown>>>({})
  useEffect(() => {
    api
      .readIf(locPath)
      .then((t) => setLoc(localeById(parseLoose(t)) as Record<string, Record<string, unknown>>))
      .catch(() => setLoc({}))
    setEdits({})
  }, [locPath])
  const get = (id: unknown, k: string) => String(edits[String(id)]?.[k] ?? loc[String(id)]?.[k] ?? '')
  const set = (id: unknown, k: string, v: string) => setEdits((e) => ({ ...e, [String(id)]: { ...e[String(id)], [k]: v } }))
  const dirty = Object.keys(edits).length > 0
  /** ids 순서로 모두 써서 저장. 반환: 쓴 경로들 */
  const save = async (ids: unknown[], base: (id: string) => Record<string, unknown>) => {
    const out: Record<string, Record<string, unknown>> = { ...loc }
    for (const raw of ids) {
      const id = String(raw)
      out[id] = { ...base(id), ...loc[id], ...edits[id], id }
    }
    const paths = [locPath, ...also.map((k) => locPath.replace(`/KR/${kind}/`, `/KR/${k}/`))]
    for (const p of paths) {
      let cur: Record<string, unknown> = {}
      if (p !== locPath) cur = await api.readIf(p).then((t) => localeById(parseLoose(t)) as Record<string, unknown>).catch(() => ({}))
      await api.write(p, JSON.stringify(p === locPath ? out : { ...cur, ...out }, null, 2) + '\n')
    }
    setLoc(out)
    setEdits({})
    return paths
  }
  return { locPath, get, set, save, dirty }
}

/** 이 모드의 데이터 폴더(skill, passive …) 항목 id·이름 목록 (모드 안 다른 파일까지) */
export function useModEntries(path: string, folder: string, locKind: string) {
  const [out, setOut] = useState<{ id: string; name: string }[]>([])
  const mod = path.split('/')[0]
  useEffect(() => {
    let dead = false
    ;(async () => {
      const list: { id: string; name: string }[] = []
      const files = await api
        .treeSoft(`${mod}/custom_limbus_data/${folder}`)
        .then((t) => t.children ?? [])
        .catch(() => [])
      for (const f of files) {
        if (f.dir || !f.name.endsWith('.json')) continue
        const t = await api.readIf(`${mod}/custom_limbus_data/${folder}/${f.name}`).catch(() => '')
        const loc = await api
          .readIf(`${mod}/custom_limbus_locale/KR/${locKind}/${f.name}`)
          .then((x) => localeById(parseLoose(x)) as Record<string, Record<string, unknown>>)
          .catch(() => ({}) as Record<string, Record<string, unknown>>)
        try {
          const d = parseLoose(t) as { list?: { id?: unknown }[] }
          for (const e of d.list ?? []) {
            const id = String(e.id)
            const l = loc[id]
            const name = String(l?.name ?? (l?.levelList as { name?: string }[] | undefined)?.[0]?.name ?? '')
            list.push({ id, name: name ? `${id} ${name}` : id })
          }
        } catch {
          /* 깨진 파일 */
        }
      }
      if (!dead) setOut(list)
    })()
    return () => {
      dead = true
    }
  }, [mod, folder, locKind])
  return out
}

/** 줄 수만큼 자라는 글 칸 — 게임 글엔 줄바꿈이 흔해서 한 줄 input 이면 줄바꿈이 안 보이고 고칠 때 사라진다 */
export function TextBox({ value, onChange, min = 2, max = 12, className = 'bk-desc', placeholder }: { value: unknown; onChange: (v: string) => void; min?: number; max?: number; className?: string; placeholder?: string }) {
  const v = String(value ?? '')
  const rows = Math.min(max, Math.max(min, v.split('\n').length + (min > 1 ? 1 : 0)))
  return <textarea className={className} rows={rows} placeholder={placeholder} value={v} onChange={(e) => onChange(e.target.value)} />
}
