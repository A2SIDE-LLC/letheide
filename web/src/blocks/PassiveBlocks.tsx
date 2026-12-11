// 패시브 파일(custom_limbus_data/passive): 발동 조건(죄악 보유·공명) + 효과(Modular 스크립트 블록).
// 원작 패시브는 효과가 게임 코드에 ID 로 박혀 있어서, 새 효과는 requireIDList 의 Modular 문자열로만 만든다.
// [글 저장] 은 custom_limbus_locale/KR/passiveList/<같은 파일 이름> 에 이름·설명을 쓴다.
// 인격 패시브 배치(personality-passive)도 여기: 인격마다 전투 패시브·서포트 패시브 ID 목록.
import { T } from '../i18n'
import { useState } from 'react'
import { useToast } from '../ui'
import { DeleteButton, Num, Pick, Prop, Seg, TextBox, useLocaleFile, useModEntries, type BlockProps } from './BlockEditor'
import { SINS, sinColor } from './catalog'
import { ModularScript, isModular } from './ModularBlocks'

type O = Record<string, unknown>
const arr = <X,>(v: unknown): X[] => (Array.isArray(v) ? (v as X[]) : [])
const COND_KEYS = [
  { id: 'attributeStockCondition', name: T('죄악 자원 보유') },
  { id: 'attributeResonanceCondition', name: T('죄악 공명') },
]
const NEW_SCRIPT = 'Modular/TIMING:RoundStart/buff(Self,Charge,1,0,0)'

export function PassiveBlocks({ data, update, lookup, path, onFilesChanged }: BlockProps) {
  const toast = useToast()
  const list = arr<O>(data.list)
  const text = useLocaleFile(path, 'passive', 'passiveList')
  const skills = useModEntries(path, 'skill', 'skillList')
  const edit = (i: number, fn: (p: O) => void) => update((d) => fn(arr<O>(d.list)[i]))

  const saveText = async () => {
    try {
      const p = await text.save(
        list.map((x) => x.id),
        () => ({ name: '', desc: '', summary: '', flavor: '' }),
      )
      onFilesChanged(p)
      toast(T('글을 저장했어요: {0}', p[0].split('/').slice(-3).join('/')), 'ok')
    } catch (e) {
      toast(T('글 저장 실패: {0}', String((e as Error).message ?? e)), 'err')
    }
  }
  const add = () =>
    update((d) => {
      const l = (d.list = arr<O>(d.list))
      const max = Math.max(9000000, ...l.map((x) => Number(x.id) || 0))
      l.push({ id: max + 1, attributeStockCondition: [{ type: 'CRIMSON', value: 3 }], requireIDList: [NEW_SCRIPT] })
    })

  return (
    <div className="bk-person">
      <div className="bk-toolbar">
        <span className="bk-title">{T('패시브 {0}개', list.length)}</span>
        <button className="btn small" onClick={add}>
          {T('+ 새 패시브')}
        </button>
        <span className="grow" />
        <button className={`btn small${text.dirty ? ' primary' : ''}`} onClick={saveText}>
          {T('글 저장')}
        </button>
      </div>
      {list.map((p, i) => {
        const ck = COND_KEYS.find((c) => Array.isArray(p[c.id]))?.id ?? ''
        const conds = arr<O>(p[ck])
        const scripts = arr<unknown>(p.requireIDList)
        return (
          <section key={i} className="bk-card" style={{ ['--sin' as string]: sinColor(conds[0]?.type) }}>
            <header>
              <span className="bk-id mono">{String(p.id)}</span>
              <input className="bk-name" placeholder={T('이름')} value={text.get(p.id, 'name')} onChange={(e) => text.set(p.id, 'name', e.target.value)} />
              <span className="grow" />
              <Prop label="ID">
                <Num value={p.id} width={8} onChange={(v) => edit(i, (x) => (x.id = v))} />
              </Prop>
              <DeleteButton label={T('패시브 지우기')} onDelete={() => update((d) => arr<O>(d.list).splice(i, 1))} />
            </header>
            <TextBox placeholder={T('설명 (게임에 보이는 글)')} value={text.get(p.id, 'desc')} onChange={(v) => text.set(p.id, 'desc', v)} />

            <div className="bk-group">
              <div className="bk-props">
                <Prop label={T('발동 조건')}>
                  <Seg
                    value={ck}
                    options={[{ id: '', name: T('없음') }, ...COND_KEYS]}
                    onChange={(v) =>
                      edit(i, (x) => {
                        const old = arr<O>(x[ck])
                        for (const c of COND_KEYS) delete x[c.id]
                        if (v) x[v] = old.length ? old : [{ type: 'CRIMSON', value: 3 }]
                      })
                    }
                  />
                </Prop>
              </div>
              {ck &&
                conds.map((c, ci) => (
                  <div key={ci} className="bk-props">
                    <Seg value={c.type} options={SINS} color={sinColor} onChange={(v) => edit(i, (x) => (arr<O>(x[ck])[ci].type = v))} />
                    <Num value={c.value} min={1} onChange={(v) => edit(i, (x) => (arr<O>(x[ck])[ci].value = v))} />
                    <span className="bk-lbl">{ck === 'attributeStockCondition' ? T('개 이상 가지고 있으면') : T('개 이상 공명하면')}</span>
                    <button className="bk-x" onClick={() => edit(i, (x) => arr<O>(x[ck]).splice(ci, 1))}>
                      ×
                    </button>
                  </div>
                ))}
              {ck && (
                <button className="bk-plus" onClick={() => edit(i, (x) => arr<O>(x[ck]).push({ type: 'AZURE', value: 3 }))}>
                  {T('+ 죄악 조건')}
                </button>
              )}
            </div>

            <div className="bk-group">
              <span className="bk-lbl">{T('효과 (Modular 스크립트 — 한 줄이 하나의 효과)')}</span>
              {scripts.map((sc, si) =>
                isModular(sc) ? (
                  <div key={si} className="bk-block k-mod">
                    <ModularScript value={sc} lookup={lookup} skills={skills} onChange={(v) => edit(i, (x) => (arr<unknown>(x.requireIDList)[si] = v))} onRemove={() => edit(i, (x) => arr<unknown>(x.requireIDList).splice(si, 1))} />
                  </div>
                ) : (
                  <div key={si} className="bk-block k-other">
                    <span className="bk-body">
                      <span className="bk-when">{T('다른 값')}</span>
                      <input className="bk-text mono grow" value={String(sc)} onChange={(e) => edit(i, (x) => (arr<unknown>(x.requireIDList)[si] = e.target.value))} />
                    </span>
                    <button className="bk-x" onClick={() => edit(i, (x) => arr<unknown>(x.requireIDList).splice(si, 1))}>
                      ×
                    </button>
                  </div>
                ),
              )}
              <button className="bk-plus" onClick={() => edit(i, (x) => (x.requireIDList = [...arr<unknown>(x.requireIDList), NEW_SCRIPT]))}>
                {T('+ 효과')}
              </button>
              {!scripts.length && <span className="faint">{T('효과가 없으면 원작의 같은 ID 패시브 효과를 따라가요 (새 ID 면 아무 일도 없음).')}</span>}
            </div>
          </section>
        )
      })}
      {!list.length && <div className="bk-note">{T('패시브가 없어요. [+ 새 패시브] 로 시작하세요.')}</div>}
    </div>
  )
}

/** 인격 패시브 배치 (personality-passive) */
export function PersonalityPassiveBlocks({ data, update, lookup, path }: BlockProps) {
  const list = arr<O>(data.list)
  const mine = useModEntries(path, 'passive', 'passiveList')
  const people = useModEntries(path, 'personality', 'personalityList')
  const vanilla = lookup?.ix.kinds.passive ?? []
  const [dl] = useState(() => `bk-pp-${Math.random().toString(36).slice(2)}`)
  const nameOf = (id: string) => mine.find((m) => m.id === id)?.name ?? (lookup?.get('passive', id)?.name ? `${id} ${lookup.get('passive', id)!.name}` : id)
  const edit = (i: number, fn: (p: O) => void) => update((d) => fn(arr<O>(d.list)[i]))
  const slots = (i: number, k: string, label: string) => {
    const rows = arr<O>(list[i][k])
    return (
      <div className="bk-group">
        <span className="bk-lbl">{label}</span>
        {rows.map((r, ri) => (
          <div key={ri} className="bk-props">
            <Prop label={T('동기화 단계부터')}>
              <Seg value={String(r.level ?? 1)} options={['1', '2', '3', '4'].map((x) => ({ id: x, name: x }))} onChange={(v) => edit(i, (x) => (arr<O>(x[k])[ri].level = Number(v)))} />
            </Prop>
            {arr<unknown>(r.passiveIDList).map((pid, pi) => (
              <span key={pi} className="bk-chip">
                {nameOf(String(pid))}
                <button className="bk-x" onClick={() => edit(i, (x) => arr<unknown>(arr<O>(x[k])[ri].passiveIDList).splice(pi, 1))}>
                  ×
                </button>
              </span>
            ))}
            <input
              className="bk-text"
              list={dl}
              placeholder={T('+ 패시브 ID')}
              size={14}
              onKeyDown={(e) => {
                const v = (e.target as HTMLInputElement).value.trim().split(' ')[0]
                if (e.key === 'Enter' && /^\d+$/.test(v)) {
                  edit(i, (x) => {
                    const row = arr<O>(x[k])[ri]
                    row.passiveIDList = [...arr<unknown>(row.passiveIDList), Number(v)]
                  })
                  ;(e.target as HTMLInputElement).value = ''
                }
              }}
            />
            <button className="bk-x" title={T('이 줄 빼기')} onClick={() => edit(i, (x) => arr<O>(x[k]).splice(ri, 1))}>
              ×
            </button>
          </div>
        ))}
        <button className="bk-plus" onClick={() => edit(i, (x) => (x[k] = [...arr<O>(x[k]), { level: k === 'supporterPassiveList' ? 3 : 1, passiveIDList: [] }]))}>
          {T('+ 단계')}
        </button>
      </div>
    )
  }
  return (
    <div className="bk-person">
      <datalist id={dl}>
        {mine.map((m) => (
          <option key={'m' + m.id} value={m.id}>
            {m.name}
          </option>
        ))}
        {vanilla.slice(0, 2000).map((e) => (
          <option key={e.id} value={e.id}>
            {e.name}
          </option>
        ))}
      </datalist>
      <div className="bk-toolbar">
        <span className="bk-title">{T('인격 {0}개', list.length)}</span>
        <button className="btn small" onClick={() => update((d) => (d.list = [...arr<O>(d.list), { personalityID: Number(people[0]?.id ?? 0), battlePassiveList: [{ level: 1, passiveIDList: [] }], supporterPassiveList: [{ level: 3, passiveIDList: [] }] }]))}>
          {T('+ 인격')}
        </button>
        <span className="faint">{T('ID 를 적고 Enter. 내 모드 패시브와 원작 패시브를 이름으로 찾을 수 있어요.')}</span>
      </div>
      {list.map((p, i) => (
        <section key={i} className="bk-card">
          <header>
            <Prop label={T('인격')}>
              <Pick value={String(p.personalityID ?? '')} options={people} onChange={(v) => edit(i, (x) => (x.personalityID = Number(v)))} />
            </Prop>
            <span className="grow" />
            <DeleteButton label={T('지우기')} onDelete={() => update((d) => arr<O>(d.list).splice(i, 1))} />
          </header>
          {slots(i, 'battlePassiveList', T('전투 패시브'))}
          {slots(i, 'supporterPassiveList', T('서포트 패시브'))}
        </section>
      ))}
    </div>
  )
}
