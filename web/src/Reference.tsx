import { T } from './i18n'
import { useEffect, useMemo, useState } from 'react'
import { api, type Entry } from './api'
import { importVanilla } from './importer'
import { KIND_FOLDER, KIND_LABEL, Lookup, cleanDesc } from './lethe'
import { useToast } from './ui'
import { IdentityClone } from './IdentityClone'
import { UnitToIdentity } from './UnitToIdentity'
import { MangColor } from './MangColor'
import { UNIT_KINDS } from './importer'

const KINDS = ['', 'personality', 'skill', 'passive', 'buff', 'ego', 'boss', 'enemy', 'assistant', 'abnormality', 'appearance', 'script', 'keyword', 'egogift']

interface Props {
  lookup: Lookup | null
  mod: string
  query: { q: string; kind?: string; n: number }
  onInsert: (text: string) => void
  onImported: (paths: string[], open?: string) => void
}

export function Reference({ lookup, mod, query, onInsert, onImported }: Props) {
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('')
  const [sel, setSel] = useState<{ kind: string; entry: Entry } | null>(null)
  const [vanilla, setVanilla] = useState<string>('')
  const [withRefs, setWithRefs] = useState(true)
  const [withLocale, setWithLocale] = useState(true)
  const [busy, setBusy] = useState(false)
  const [whole, setWhole] = useState(false)
  const [toId, setToId] = useState(false)
  const [mang, setMang] = useState(false)
  const toast = useToast()

  useEffect(() => {
    if (query.n) {
      setQ(query.q)
      setKind(query.kind ?? '')
    }
  }, [query.n])

  const results = useMemo(() => (lookup ? lookup.search(q, kind || undefined, 300) : []), [lookup, q, kind])

  useEffect(() => {
    if (results.length && query.n && results[0].entry.id === query.q) setSel(results[0])
  }, [results])

  useEffect(() => {
    setVanilla('')
    if (sel?.entry.file) {
      api
        .vanilla(sel.entry.file, sel.entry.pos ?? 0)
        .then((v) => setVanilla(JSON.stringify(v, null, 2)))
        .catch(() => setVanilla(''))
    }
  }, [sel])

  if (!lookup) return <div className="dim" style={{ padding: 10 }}>{T("데이터 색인을 만드는 중…")}</div>

  const doImport = async () => {
    if (!sel || !mod) return
    setBusy(true)
    try {
      const r = await importVanilla(lookup, mod, sel.kind, sel.entry.id, { withRefs, withLocale, lang: 'KR' })
      const added = r.written.filter((w) => w.added)
      if (!added.length) toast(T('이미 모드에 들어 있어요'))
      else {
        toast(added.map((w) => `${w.path.split('/').slice(-3).join('/')} +${w.added}`).join('  ·  '), 'ok')
        onImported(added.map((w) => w.path))
      }
    } catch (e) {
      toast((e as Error).message, 'err')
    } finally {
      setBusy(false)
    }
  }

  const sample = sel?.kind === 'script' ? lookup.ix.samples[sel.entry.id] : undefined

  return (
    <div className="ref">
      <div className="q">
        <input className="field" placeholder={T('ID · 이름 · 설명 검색')} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setSel(null)} autoFocus />
      </div>
      <div className="kinds">
        {KINDS.map((k) => (
          <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
            {k ? KIND_LABEL[k] : T('전체')}
          </button>
        ))}
      </div>
      <div className="results">
        {results.map((r) => (
          <div
            key={r.kind + r.entry.id}
            className={`r${sel?.entry === r.entry ? ' on' : ''}`}
            onClick={() => setSel(r)}
            onDoubleClick={() => onInsert(r.entry.id)}
            draggable
            onDragStart={(e) => e.dataTransfer.setData('text/plain', r.entry.id)}
          >
            <div className="top">
              <span className="id">{r.entry.id}</span>
              <span className="k">{KIND_LABEL[r.kind]}</span>
            </div>
            {r.entry.name && <div className="nm">{r.entry.name}</div>}
            {r.entry.extra && <div className="ex">{r.entry.extra}</div>}
          </div>
        ))}
        {!results.length && <div className="dim" style={{ padding: 10 }}>{T("없음")}</div>}
      </div>
      {sel && (
        <div className="detail" onKeyDown={(e) => e.key === 'Escape' && setSel(null)}>
          <div className="detail-head">
            <span className="tag">{KIND_LABEL[sel.kind]}</span>
            <span className="mono">{sel.entry.id}</span>
            <span className="grow" />
            <button className="x" onClick={() => setSel(null)} title={T('닫기 (Esc)')} aria-label={T('닫기')}>
              ×
            </button>
          </div>
          <div className="detail-body">
          {sel.entry.name && <div style={{ fontWeight: 600, marginTop: 2 }}>{sel.entry.name}</div>}
          {sel.entry.extra && <div className="dim">{sel.entry.extra}</div>}
          {sel.entry.desc && <div className="desc">{cleanDesc(sel.entry.desc)}</div>}
          {sample && (
            <>
              <div className="dim">{T("원작에서")}{' '}{lookup.ix.scriptN[sel.entry.id]}{T("번 쓰임. 예:")}</div>
              <pre>{JSON.stringify(JSON.parse(sample), null, 2)}</pre>
            </>
          )}
          <div className="acts">
            <button className="btn small" onClick={() => onInsert(sel.entry.id)}>{T("커서에 넣기")}</button>
            <button className="btn small" onClick={() => navigator.clipboard.writeText(sel.entry.id)}>{T("ID 복사")}</button>
            {sel.entry.file && KIND_FOLDER[sel.kind] && mod && (
              <button className="btn small primary" disabled={busy} onClick={doImport}>
                
                {T("내 모드로 복제")}
              </button>
            )}
            {UNIT_KINDS.has(sel.kind) && sel.entry.file && mod && (
              <button className="btn small primary" onClick={() => setToId(true)} title={T('외형 · 스킬 · 패시브를 수감자 인격 하나에')}>
                {T("인격에 덮어씌우기")}
              </button>
            )}
            {(sel.kind === 'personality' || UNIT_KINDS.has(sel.kind)) && mod && (
              <button className="btn small" onClick={() => setMang(true)} title={T('원작 망 고리 색을 이 유닛만 바꾸기')}>
                {T("망 색")}
              </button>
            )}
            {sel.kind === 'personality' && sel.entry.file && mod && (
              <button className="btn small primary" onClick={() => setWhole(true)} title={T('본체 · 스킬 · 패시브 · 텍스트를 한 번에')}>
                {T("인격 통째로")}
              </button>
            )}
          </div>
          {sel.entry.file && KIND_FOLDER[sel.kind] && mod && (
            <div style={{ display: 'flex', gap: 12, marginTop: 6 }}>
              {(sel.kind === 'personality' || sel.kind === 'ego' || sel.kind === 'enemy' || sel.kind === 'abnormality') && (
                <label className="check">
                  <input type="checkbox" checked={withRefs} onChange={(e) => setWithRefs(e.target.checked)} /> {' '}{T("딸린 스킬·패시브도")}
                </label>
              )}
              <label className="check">
                <input type="checkbox" checked={withLocale} onChange={(e) => setWithLocale(e.target.checked)} /> {' '}{T("텍스트(KR)도")}
              </label>
            </div>
          )}
          {whole && <IdentityClone lookup={lookup} mod={mod} id={sel.entry.id} onClose={() => setWhole(false)} onDone={onImported} />}
          {mang && mod && <MangColor mod={mod} unit={sel.entry.id} name={sel.entry.name} onClose={() => setMang(false)} onDone={onImported} />}
          {toId && <UnitToIdentity lookup={lookup} mod={mod} kind={sel.kind} id={sel.entry.id} onClose={() => setToId(false)} onDone={onImported} />}
          {vanilla && <pre>{vanilla}</pre>}
          </div>
        </div>
      )}
    </div>
  )
}
