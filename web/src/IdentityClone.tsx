import { T } from './i18n'
import { useEffect, useState } from 'react'
import { cloneIdentity, planIdentity, suggestNewId, type IdentityPlan } from './importer'
import type { Lookup } from './lethe'
import { Modal, useToast } from './ui'

// 인격 하나를 통째로: 본체 · 패시브 배치 · 스킬 · 패시브 · (버프) · 텍스트를 한 번에 내 모드로
const GROUP_LABEL: Record<string, string> = {
  core: T('인격 본체'),
  skill: T('스킬'),
  passive: T('패시브'),
  buff: T('쓰는 버프 (보통은 필요 없음)'),
}

export function IdentityClone({ lookup, mod, id, onClose, onDone }: { lookup: Lookup; mod: string; id: string; onClose: () => void; onDone: (paths: string[], main?: string) => void }) {
  const [plan, setPlan] = useState<IdentityPlan | null>(null)
  const [err, setErr] = useState('')
  const [groups, setGroups] = useState(new Set(['core', 'skill', 'passive']))
  const [withLocale, setWithLocale] = useState(true)
  const [asNew, setAsNew] = useState(true)
  const [newId, setNewId] = useState(() => suggestNewId(lookup, id))
  const [busy, setBusy] = useState(false)
  const toast = useToast()

  useEffect(() => {
    planIdentity(lookup, id).then((p) => {
      setPlan(p)
      if (p.charId) setNewId(suggestNewId(lookup, id, p.charId))
    }, (e) => setErr((e as Error).message))
  }, [lookup, id])

  const idErr = !asNew ? '' : !/^1\d{4}$/.test(newId) ? T('1YYZZ 다섯 자리여야 해요 (YY = 수감자 번호)') : lookup.get('personality', newId) ? T('{0} 는 원작에 이미 있는 ID 예요', newId) : ''
  const toggle = (k: string) => {
    const s = new Set(groups)
    if (s.has(k)) s.delete(k)
    else s.add(k)
    setGroups(s)
  }
  // 새 인격이면 같이 쓰는 것(own=false)은 원작을 그대로 가리키므로 복제하지 않는다
  const counted = (g: IdentityPlan['groups'][number]) => g.items.filter((i) => !asNew || g.key === 'core' || i.own)
  const mapId = (x: string) => (asNew && x.startsWith(id) ? newId + x.slice(id.length) : x)

  const go = async () => {
    if (!plan) return
    setBusy(true)
    try {
      const r = await cloneIdentity(lookup, mod, plan, { groups, withLocale, newId: asNew ? newId : null, lang: 'KR' })
      const added = r.written.filter((w) => w.added)
      if (!added.length) toast(T('이미 모드에 들어 있어요'))
      else {
        toast(T('인격 {0} 을(를) 가져왔어요 — 파일 {1}개, 항목 {2}개', asNew ? newId : id, added.length, added.reduce((n, w) => n + w.added, 0)), 'ok')
        onDone(
          added.map((w) => w.path),
          r.mainPath,
        )
      }
      onClose()
    } catch (e) {
      toast((e as Error).message, 'err')
    } finally {
      setBusy(false)
    }
  }

  const total = plan ? plan.groups.filter((g) => groups.has(g.key)).reduce((n, g) => n + counted(g).length, 0) : 0

  return (
    <Modal
      title={T('인격 통째로 가져오기')}
      onClose={onClose}
      footer={
        <>
          <span className="dim">{T('항목 {0}개', total)}</span>
          <span className="grow" />
          <button className="btn" onClick={onClose}>
            {T('취소')}
          </button>
          <button className="btn primary" disabled={!plan || busy || !!idErr || !total} onClick={go}>
            {T('가져오기')}
          </button>
        </>
      }
    >
      <div className="iclone">
        <div className="iclone-head">
          <span className="mono amber">{id}</span> <b>{plan?.name}</b>
        </div>
        <div className="iclone-mode">
          <button className={asNew ? 'on' : ''} onClick={() => setAsNew(true)}>
            <b>{T('새 인격으로')}</b>
            <span>{T('새 ID 로 만들어 원작 인격은 그대로 둔다. 이 인격 전용 스킬 · 패시브도 새 ID 를 받는다.')}</span>
          </button>
          <button className={!asNew ? 'on' : ''} onClick={() => setAsNew(false)}>
            <b>{T('원작 덮어쓰기')}</b>
            <span>{T('같은 ID 그대로. 게임 안의 원래 인격이 바뀐다.')}</span>
          </button>
        </div>
        {asNew && (
          <div className="row-form">
            <span className="dim">{T('새 인격 ID')}</span>
            <input className="field mono" style={{ width: 110 }} value={newId} onChange={(e) => setNewId(e.target.value.trim())} />
            {idErr ? <span className="note err">{idErr}</span> : <span className="dim">{T('같은 수감자에서 비어 있는 번호')}</span>}
          </div>
        )}
        {err && <div className="note err">{err}</div>}
        {!plan && !err && <div className="dim">{T('딸린 항목을 찾는 중…')}</div>}
        {plan?.groups.map((g) =>
          g.items.length && !(asNew && g.key === 'buff') ? (
            <div key={g.key} className="iclone-group">
              <label className="check">
                <input type="checkbox" checked={groups.has(g.key)} disabled={g.key === 'core'} onChange={() => toggle(g.key)} /> {GROUP_LABEL[g.key]} <span className="dim">{counted(g).length}</span>
              </label>
              {groups.has(g.key) && (
                <div className="iclone-items">
                  {g.items.map((it) => {
                    const skip = asNew && g.key !== 'core' && !it.own
                    return (
                      <div key={it.kind + it.id} className={skip ? 'skip' : ''}>
                        <span className="mono">{asNew && !skip ? mapId(it.id) : it.id}</span>
                        {asNew && !skip && mapId(it.id) !== it.id && <span className="dim mono"> ← {it.id}</span>}
                        <span className="nm">{it.name}</span>
                        {skip && <span className="dim">{T('공용 — 원작 것을 그대로 씀')}</span>}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          ) : null,
        )}
        <label className="check">
          <input type="checkbox" checked={withLocale} onChange={(e) => setWithLocale(e.target.checked)} /> {T('텍스트(KR)도 — 이름 · 설명 · 스킬 문구')}
        </label>
      </div>
    </Modal>
  )
}
