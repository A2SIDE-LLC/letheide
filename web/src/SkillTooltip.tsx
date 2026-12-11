// 스킬 텍스트(custom_limbus_locale/<언어>/skillList…) 를 게임 툴팁 모양으로 미리 본다.
// [WhenUse] 같은 꼬리표는 원작 skillTagList 로 바꾸고, <color>·<b>·<u>·<sprite> 리치 텍스트를 그린다.
import { T } from './i18n'
import { useEffect, useState, type ReactNode } from 'react'
import { api } from './api'
import type { Doc } from './CodeEditor'
import { parseLoose } from './importer'

type Level = { level?: number; name?: string; desc?: string; abName?: string; coinlist?: { coindescs?: { desc?: string }[] }[] }
type Entry = { id?: string | number; name?: string; levelList?: Level[] }

let tagCache: Promise<Record<string, string>> | null = null
function skillTags(): Promise<Record<string, string>> {
  tagCache ??= api
    .dumpText('limbus_locale/KR/skillTagList.json')
    .then((t) => {
      const v = JSON.parse(t.replace(/^﻿/, ''))
      const list: { id: string; name: string }[] = Array.isArray(v?.dataList) ? v.dataList : Object.values(v ?? {})
      const out: Record<string, string> = {}
      for (const e of list) if (e?.id) out[e.id] = e.name
      return out
    })
    .catch(() => ({}))
  return tagCache
}

export function isSkillLocale(path: string) {
  return /\/custom_limbus_locale\/[^/]+\/skill/i.test(path) && path.endsWith('.json')
}

// 리치 텍스트 → React (태그를 HTML 로 넣지 않고 직접 그린다)
export function rich(s: string, tags: Record<string, string>): ReactNode[] {
  s = s.replace(/\[([A-Za-z]+)\]/g, (m, k) => (tags[k] ? tags[k].replace(/\{n\}/g, 'n') : m))
  const out: ReactNode[] = []
  const stack: { color?: string; b?: boolean; u?: boolean; i?: boolean }[] = [{}]
  const re = /<(\/?)([a-z]+)(?:=("?)([^>"]*)\3)?(?:\s+name="?([^>"]*)"?)?[^>]*>/gi
  let last = 0
  let k = 0
  const push = (text: string) => {
    if (!text) return
    const st = stack[stack.length - 1]
    out.push(
      <span key={k++} style={{ color: st.color, fontWeight: st.b ? 700 : undefined, textDecoration: st.u ? 'underline' : undefined, fontStyle: st.i ? 'italic' : undefined }}>
        {text}
      </span>,
    )
  }
  for (let m: RegExpExecArray | null; (m = re.exec(s)); ) {
    push(s.slice(last, m.index))
    last = re.lastIndex
    const [, close, tag, , val, name] = m
    const t = tag.toLowerCase()
    if (t === 'sprite') {
      out.push(
        <span key={k++} className="tt-kw">
          {name || val}
        </span>,
      )
      continue
    }
    if (!['color', 'b', 'u', 'i'].includes(t)) continue
    if (close) {
      if (stack.length > 1) stack.pop()
    } else {
      const top = { ...stack[stack.length - 1] }
      if (t === 'color') top.color = val
      else (top as Record<string, boolean>)[t] = true
      stack.push(top)
    }
  }
  push(s.slice(last))
  return out
}

export function SkillTooltip({ doc }: { doc: Doc }) {
  const [entries, setEntries] = useState<Entry[]>([])
  const [err, setErr] = useState('')
  const [sel, setSel] = useState('')
  const [lv, setLv] = useState(-1)
  const [tags, setTags] = useState<Record<string, string>>({})

  useEffect(() => {
    skillTags().then(setTags)
  }, [])
  useEffect(() => {
    const read = () => {
      try {
        const v = parseLoose(doc.model.getValue()) as Record<string, unknown>
        const list = (Array.isArray(v?.dataList) ? v.dataList : Object.values(v ?? {})) as Entry[]
        setEntries(list.filter((e) => e && typeof e === 'object' && Array.isArray(e.levelList)))
        setErr('')
      } catch (e) {
        setErr((e as Error).message)
      }
    }
    read()
    let t = 0
    const sub = doc.model.onDidChangeContent(() => {
      clearTimeout(t)
      t = window.setTimeout(read, 250)
    })
    return () => {
      clearTimeout(t)
      sub.dispose()
    }
  }, [doc])

  const cur = entries.find((e) => String(e.id) === sel) ?? entries[0]
  const levels = cur?.levelList ?? []
  const l = levels[lv >= 0 && lv < levels.length ? lv : levels.length - 1]

  return (
    <div className="tt-pane">
      <div className="panelhead">
        {T('툴팁 미리보기')}
        <span className="grow" />
        {entries.length > 0 && (
          <select className="field" value={String(cur?.id ?? '')} onChange={(e) => (setSel(e.target.value), setLv(-1))}>
            {entries.map((e) => (
              <option key={String(e.id)} value={String(e.id)}>
                {e.id} {e.levelList?.[e.levelList.length - 1]?.name ?? ''}
              </option>
            ))}
          </select>
        )}
      </div>
      {err && <div className="p err small">{err}</div>}
      {!err && !cur && <div className="p faint">{T('levelList 가 있는 스킬 항목이 없어요.')}</div>}
      {cur && l && (
        <div className="tt-body">
          {levels.length > 1 && (
            <div className="tt-levels">
              {levels.map((x, i) => (
                <button key={i} className={'btn small' + (x === l ? '' : ' ghost')} onClick={() => setLv(i)}>
                  {T('동조 {0}', x.level ?? i + 1)}
                </button>
              ))}
            </div>
          )}
          <div className="tt-card">
            <div className="tt-name">{l.name || <span className="faint">{T('(이름 없음 — 게임에서 빈칸)')}</span>}</div>
            {l.abName && <div className="tt-ab">{l.abName}</div>}
            {l.desc && <div className="tt-desc">{rich(l.desc, tags)}</div>}
            {(l.coinlist ?? []).map((c, i) => {
              const ds = (c.coindescs ?? []).filter((d) => d.desc)
              return (
                <div key={i} className="tt-coin">
                  <span className="tt-cn">{i + 1}</span>
                  <div>{ds.length ? ds.map((d, j) => <div key={j}>{rich(d.desc!, tags)}</div>) : <span className="faint">—</span>}</div>
                </div>
              )
            })}
          </div>
          <div className="faint small">{T('글자 모양만 미리 보여요. 위력·코인 수 같은 수치는 스킬 데이터(custom_limbus_data/skill)에 있어요.')}</div>
        </div>
      )}
    </div>
  )
}
