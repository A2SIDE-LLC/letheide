// 버프 파일(custom_limbus_data/buff): 종류·성질·최대치 + 효과 블록(list[].ability).
// 새 버프는 custom_buffs/<ID>.txt 가 있어야 게임이 ID 를 안다 (없으면 알려 주고 만들어 줌).
// [글 저장] 은 bufList 와 keywordList 에 같은 이름·설명을 쓴다.
import { T } from '../i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { useToast } from '../ui'
import { BuffPick, DeleteButton, Num, Pick, Prop, Seg, TextBox, useLocaleFile, useModEntries, type BlockProps } from './BlockEditor'
import { ATK_TYPES, SINS, TARGETS } from './catalog'
import { ModularScript, isModular } from './ModularBlocks'

type O = Record<string, unknown>
const arr = <X,>(v: unknown): X[] => (Array.isArray(v) ? (v as X[]) : [])

const CLASSES = [
  { id: 'NonvolatileBuff', name: T('위력만 · 유지') },
  { id: 'VolatileBuff', name: T('위력만 · 턴 끝에 사라짐') },
  { id: 'CountableBuff', name: T('위력 + 횟수') },
  { id: 'sinBuff', name: T('7대 상태이상식') },
]
const TYPES = [
  { id: 'Positive', name: T('이로움') },
  { id: 'Negative', name: T('해로움') },
  { id: 'Neutral', name: T('중립') },
]
const FLAGS: { k: string; name: string }[] = [
  { k: 'canBeDespelled', name: T('지우기 효과로 없어짐') },
  { k: 'destroyableOnZero', name: T('위력 0 이면 사라짐') },
  { k: 'destroyableOnZeroTurn', name: T('횟수 0 이면 사라짐') },
  { k: 'destroyableOnRetreat', name: T('후퇴하면 사라짐') },
  { k: 'destroyableOnDie', name: T('죽으면 사라짐') },
]

/** 자주 쓰는 버프 효과 (원작 덤프 buff 의 list[].ability 빈도순 위쪽) */
interface AbDef {
  ab: string
  name: string
  pct?: boolean // value 0.1 = 10%
  init: O
}
const AB = (ab: string, name: string, init: O = { value: 1 }, pct = false): AbDef => ({ ab, name, init, pct })
const GIVE = { buffData: { buffKeyword: 'Sinking', target: 'Self', stack: 1, turn: 0, activeRound: 0 } }
export const BUFF_ABILITIES: AbDef[] = [
  AB('AtkDamageMultiplier', T('주는 피해량 +%'), { value: 0.1 }, true),
  AB('AtkDamageMultiplierByStack', T('위력 1당 주는 피해량 +%'), { value: 0.05 }, true),
  AB('TakeAtkDamageMultiplier', T('받는 피해량 +% (음수면 줄어듦)'), { value: 0.1 }, true),
  AB('TakeAtkDamageMultiplierByStack', T('위력 1당 받는 피해량 +%'), { value: 0.05 }, true),
  AB('SkillPowerResultAdder', T('최종 위력 +')),
  AB('SkillPowerResultAdderAsStack', T('위력만큼 최종 위력 +')),
  AB('CoinScaleAdderByStack', T('위력 1당 코인 위력 +'), { coinOperator: 'ADD', value: 1 }),
  AB('ParryingResultAdder', T('합 위력 +')),
  AB('AtkAdder', T('공격 레벨 +')),
  AB('AtkAdderByStack', T('위력 1당 공격 레벨 +')),
  AB('DefAdder', T('방어 레벨 +')),
  AB('DefAdderByStack', T('위력 1당 방어 레벨 +')),
  AB('MaxSpeedAdder', T('최대 속도 +')),
  AB('MinSpeedAdder', T('최소 속도 +')),
  AB('LoseStackOnRoundEnd', T('턴 끝에 위력 줄기')),
  AB('LoseTurnOnRoundEnd', T('턴 끝에 횟수 줄기')),
  AB('LoseStackOnRoundEndByRatio', T('턴 끝에 위력 비율만큼 줄기'), { value: 0.5 }, true),
  AB('GiveBuffOnRoundStart', T('턴 시작에 버프 주기'), GIVE),
  AB('GiveBuffOnRoundEnd', T('턴 끝에 버프 주기'), GIVE),
  AB('GiveBuffOnSA', T('적중할 때 버프 주기'), { buffData: { ...GIVE.buffData, target: 'Target' } }),
  AB('DefaultMaxHpMultiplier', T('최대 체력 +%'), { value: 0.1 }, true),
]
const abDef = (ab: unknown) => BUFF_ABILITIES.find((d) => d.ab === ab)
const NEW_MODULAR = 'Modular/TIMING:RoundStart/stack(-1)'

export function BuffBlocks({ data, update, lookup, path, onFilesChanged }: BlockProps) {
  const toast = useToast()
  const list = arr<O>(data.list)
  const text = useLocaleFile(path, 'buff', 'bufList', ['keywordList'])
  const skills = useModEntries(path, 'skill', 'skillList')
  const mod = path.split('/')[0]
  const [registered, setRegistered] = useState<Set<string> | null>(null)
  const loadReg = () =>
    api
      .treeSoft(`${mod}/custom_buffs`)
      .then((t) => setRegistered(new Set((t.children ?? []).filter((f) => f.name.endsWith('.txt')).map((f) => f.name.slice(0, -4)))))
      .catch(() => setRegistered(new Set()))
  useEffect(() => {
    loadReg()
  }, [mod])
  const edit = (i: number, fn: (b: O) => void) => update((d) => fn(arr<O>(d.list)[i]))

  const register = async (id: string) => {
    const p = `${mod}/custom_buffs/${id}.txt`
    await api.write(p, '')
    onFilesChanged([p])
    loadReg()
    toast(T('등록했어요: {0} (게임을 다시 켜야 새 ID 를 알아요)', p), 'ok')
  }
  const saveText = async () => {
    try {
      const p = await text.save(
        list.map((x) => x.id),
        () => ({ name: '', desc: '', summary: '', flavor: '' }),
      )
      onFilesChanged(p)
      toast(T('글을 저장했어요: {0}', p.map((x) => x.split('/').slice(-2, -1)[0]).join(', ')), 'ok')
    } catch (e) {
      toast(T('글 저장 실패: {0}', String((e as Error).message ?? e)), 'err')
    }
  }
  const add = () =>
    update((d) => {
      const l = (d.list = arr<O>(d.list))
      let n = l.length + 1
      while (l.some((x) => x.id === `${mod}Buff${n}`)) n++
      l.push({ id: `${mod}Buff${n}`, iconId: 'Enhancement', buffClass: 'NonvolatileBuff', buffType: 'Positive', canBeDespelled: true, maxStack: 99, list: [] })
    })

  return (
    <div className="bk-person">
      <div className="bk-toolbar">
        <span className="bk-title">{T('버프 {0}개', list.length)}</span>
        <button className="btn small" onClick={add}>
          {T('+ 새 버프')}
        </button>
        <span className="grow" />
        <button className={`btn small${text.dirty ? ' primary' : ''}`} onClick={saveText}>
          {T('글 저장')}
        </button>
      </div>
      {list.map((b, i) => {
        const id = String(b.id ?? '')
        const known = !!lookup?.get('buff', id)
        const needReg = registered && !known && !registered.has(id)
        return (
          <section key={i} className="bk-card" style={{ ['--sin' as string]: b.buffType === 'Negative' ? '#a3322a' : b.buffType === 'Positive' ? '#c9a227' : '#6d5b4c' }}>
            <header>
              <input className="bk-name mono" style={{ minWidth: 0, width: `${Math.max(8, id.length + 2)}ch` }} value={id} title="ID" onChange={(e) => edit(i, (x) => (x.id = e.target.value.replace(/[^A-Za-z0-9_]/g, '')))} />
              <input className="bk-name" placeholder={T('이름')} value={text.get(id, 'name')} onChange={(e) => text.set(id, 'name', e.target.value)} />
              <span className="grow" />
              {needReg && (
                <button className="btn small primary" onClick={() => register(id)} title={T('custom_buffs/{0}.txt 가 없으면 게임이 이 ID 를 몰라요', id)}>
                  {T('버프 ID 등록')}
                </button>
              )}
              {known && <span className="bk-lbl">{T('원작 버프를 덮어써요')}</span>}
              <DeleteButton label={T('버프 지우기')} onDelete={() => update((d) => arr<O>(d.list).splice(i, 1))} />
            </header>
            <TextBox placeholder={T('설명 (게임에 보이는 글)')} value={text.get(id, 'desc')} onChange={(v) => text.set(id, 'desc', v)} />
            <input className="bk-text bk-summary" placeholder={T('한 줄 요약 (선택)')} value={text.get(id, 'summary')} onChange={(e) => text.set(id, 'summary', e.target.value)} />

            <div className="bk-props">
              <Prop label={T('종류')}>
                <Seg value={b.buffClass} options={CLASSES} onChange={(v) => edit(i, (x) => (x.buffClass = v))} />
              </Prop>
              <Prop label={T('성질')}>
                <Seg value={b.buffType} options={TYPES} onChange={(v) => edit(i, (x) => (x.buffType = v))} />
              </Prop>
            </div>
            <div className="bk-props">
              <Prop label={T('아이콘')}>
                <BuffPick value={b.iconId} lookup={lookup} onChange={(v) => edit(i, (x) => (x.iconId = v))} />
              </Prop>
              <Prop label={T('최대 위력')}>
                <Num value={b.maxStack ?? 99} min={1} onChange={(v) => edit(i, (x) => (x.maxStack = v))} />
              </Prop>
              <Prop label={T('최대 횟수')}>
                <Num value={b.maxTurn ?? 99} min={1} onChange={(v) => edit(i, (x) => (x.maxTurn = v))} />
              </Prop>
              <Prop label={T('죄악')}>
                <Pick value={b.attributeType ?? ''} options={[{ id: '', name: T('(없음)') }, ...SINS]} onChange={(v) => edit(i, (x) => (v ? (x.attributeType = v) : delete x.attributeType))} />
              </Prop>
            </div>
            <div className="bk-props">
              {FLAGS.map((f) => (
                <label key={f.k} className="bk-check">
                  <input type="checkbox" checked={b[f.k] === true} onChange={(e) => edit(i, (x) => (x[f.k] = e.target.checked))} /> {f.name}
                </label>
              ))}
            </div>

            <div className="bk-zone">
              <div className="bk-zonelabel">{T('효과')}</div>
              {arr<O>(b.list).map((a, ai) => (
                <AbilityBlock
                  key={ai}
                  a={a}
                  lookup={lookup}
                  skills={skills}
                  set={(fn) => edit(i, (x) => fn(arr<O>(x.list)[ai]))}
                  remove={() => edit(i, (x) => arr<O>(x.list).splice(ai, 1))}
                  up={ai > 0 ? () => edit(i, (x) => arr<O>(x.list).splice(ai - 1, 0, ...arr<O>(x.list).splice(ai, 1))) : undefined}
                />
              ))}
              <AddAbility lookup={lookup} onAdd={(a) => edit(i, (x) => (x.list = [...arr<O>(x.list), a]))} />
            </div>
          </section>
        )
      })}
      {!list.length && <div className="bk-note">{T('버프가 없어요. [+ 새 버프] 로 시작하세요.')}</div>}
    </div>
  )
}

function AbilityBlock({ a, lookup, skills, set, remove, up }: { a: O; lookup: BlockProps['lookup']; skills: { id: string; name: string }[]; set: (fn: (a: O) => void) => void; remove: () => void; up?: () => void }) {
  if (isModular(a.ability))
    return (
      <div className="bk-block k-mod">
        <ModularScript value={a.ability} lookup={lookup} skills={skills} inBuff onChange={(v) => set((x) => (x.ability = v))} onRemove={remove} />
      </div>
    )
  const d = abDef(a.ability)
  const bd = (a.buffData && typeof a.buffData === 'object' ? a.buffData : null) as O | null
  const put = (k: string, v: unknown) => set((x) => (x[k] = v))
  const putB = (k: string, v: unknown) => set((x) => (x.buffData = { ...((x.buffData as O) ?? {}), [k]: v }))
  const rest = Object.entries(a).filter(([k]) => !['ability', 'value', 'buffData'].includes(k))
  return (
    <div className={`bk-block ${d ? (bd ? 'k-give' : 'k-check') : 'k-other'}`}>
      <span className="bk-body">
        <span className="bk-when">{d?.name ?? T('다른 효과')}</span>
        {!d && <span className="mono bk-script">{String(a.ability)}</span>}
        {'value' in a && (
          <span className="bk-kv">
            <span className="bk-lbl">{d?.pct ? '%' : T('값')}</span>
            <Num value={d?.pct ? Math.round(Number(a.value ?? 0) * 1000) / 10 : a.value} step={d?.pct ? 5 : 1} onChange={(v) => put('value', d?.pct ? v / 100 : v)} />
          </span>
        )}
        {rest.map(([k, v]) => (
          <span key={k} className="bk-kv">
            <span className="bk-lbl">{k === 'atk' ? T('공격 유형') : k === 'attribute' ? T('죄악') : k === 'coinOperator' ? T('계산') : k}</span>
            {k === 'atk' ? (
              <Pick value={v} options={ATK_TYPES} onChange={(nv) => put(k, nv)} />
            ) : k === 'attribute' ? (
              <Pick value={v} options={SINS} onChange={(nv) => put(k, nv)} />
            ) : typeof v === 'number' ? (
              <Num value={v} onChange={(n) => put(k, n)} />
            ) : typeof v === 'boolean' ? (
              <input type="checkbox" checked={v} onChange={(e) => put(k, e.target.checked)} />
            ) : (
              <input className="bk-text" value={String(v ?? '')} size={Math.max(4, String(v ?? '').length + 1)} onChange={(e) => put(k, e.target.value)} />
            )}
          </span>
        ))}
        {bd && (
          <>
            <Pick value={bd.target} options={TARGETS} onChange={(v) => putB('target', v)} />
            <span>{T('에게')}</span>
            <BuffPick value={bd.buffKeyword} lookup={lookup} onChange={(v) => putB('buffKeyword', v)} />
            <span className="bk-lbl">{T('위력')}</span>
            <Num value={bd.stack} onChange={(v) => putB('stack', v)} />
            <span className="bk-lbl">{T('횟수')}</span>
            <Num value={bd.turn} onChange={(v) => putB('turn', v)} />
            <label className="bk-check">
              <input type="checkbox" checked={Number(bd.activeRound ?? 0) > 0} onChange={(e) => putB('activeRound', e.target.checked ? 1 : 0)} /> {T('다음 턴')}
            </label>
          </>
        )}
      </span>
      {up && (
        <button className="bk-x" title={T('위로')} onClick={up}>
          ↑
        </button>
      )}
      <button className="bk-x" title={T('블록 지우기')} onClick={remove}>
        ×
      </button>
    </div>
  )
}

/** [+ 효과]: 자주 쓰는 것 + 직접 짜기(Modular) + 원작 효과 이름 찾기 */
function AddAbility({ lookup, onAdd }: { lookup: BlockProps['lookup']; onAdd: (a: O) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', off)
    window.addEventListener('keydown', off)
    return () => {
      window.removeEventListener('mousedown', off)
      window.removeEventListener('keydown', off)
    }
  }, [open])
  const others = useMemo(() => {
    const s = q.trim().toLowerCase()
    const n = lookup?.ix.abN ?? {}
    if (!s) return []
    return Object.keys(n)
      .filter((k) => !k.startsWith('Modular/') && k.toLowerCase().includes(s))
      .sort((a, b) => n[b] - n[a])
      .slice(0, 30)
  }, [q, lookup])
  const sample = (ab: string): O => {
    try {
      const v = JSON.parse(lookup?.ix.abSamples?.[ab] ?? '')
      if (v && v.ability === ab) return v
    } catch {
      /* 예시 없음 */
    }
    return { ability: ab, value: 1 }
  }
  const pick = (a: O) => {
    setOpen(false)
    setQ('')
    onAdd(structuredClone(a))
  }
  return (
    <div ref={box} className="bk-addwrap">
      <div className="bk-zonefoot">
        <span className="grow" />
        <button className="bk-plus" onClick={() => setOpen((o) => !o)}>
          {T('+ 효과')}
        </button>
      </div>
      {open && (
        <div className="bk-menu">
          <button onClick={() => pick({ ability: NEW_MODULAR })}>
            <b>{T('직접 짜기')}</b> {T('때 · 만약 · 하기 블록')}
          </button>
          {BUFF_ABILITIES.map((d) => (
            <button key={d.ab} onClick={() => pick({ ability: d.ab, ...structuredClone(d.init) })}>
              {d.name}
            </button>
          ))}
          <input className="field" autoFocus placeholder={T('원작 효과 이름으로 찾기 (예: Heal, Stack)')} value={q} onChange={(e) => setQ(e.target.value)} />
          {others.map((ab) => (
            <button key={ab} className="mono" onClick={() => pick(sample(ab))} title={T('원작 {0}곳에서 씀', lookup?.ix.abN?.[ab] ?? 0)}>
              {ab}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
