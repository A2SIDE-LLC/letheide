// Modular 스크립트 한 줄을 블록 묶음으로: [때] 머리 블록 아래 값 · 만약 · 하기 블록이 차례로 붙는다.
// 스킬 효과 · 코인 효과 · 패시브 · 버프 어디서나 같은 블록을 쓴다. 못 알아본 부분은 글 칸으로 그대로 남긴다.
import { T } from '../i18n'
import { useState, type ReactNode } from 'react'
import type { Lookup } from '../lethe'
import { BuffPick, Pick, Seg } from './BlockEditor'
import { SINS } from './catalog'
import { valueNames } from './sentence'
import {
  ACTIONS,
  GETTERS,
  MODES,
  MODULAR_TARGETS,
  SIN_IDS,
  TARGET_NAMES,
  TIMINGS,
  blankCall,
  callText,
  fnDef,
  isModular,
  newStep,
  parseCall,
  parseCond,
  parseModular,
  serializeModular,
  type ArgKind,
  type FnDef,
  type Step,
} from './modular'

export type IdName = { id: string; name: string }

interface Ctx {
  lookup: Lookup | null
  skills: IdName[]
  inBuff?: boolean
  /** VALUE_n → 뜻 (조건 칸 옆에 보여 줌) */
  vals?: Record<string, string>
}

let dl = 0
const useListId = () => useState(() => `bk-mod-${++dl}`)[0]

/** 글 칸 (VALUE_0 같은 것도 들어가므로 숫자 칸 대신) */
function Txt({ value, onChange, width, list, title, mono = true }: { value: string; onChange: (v: string) => void; width?: number; list?: string; title?: string; mono?: boolean }) {
  return <input className={`bk-text${mono ? ' mono' : ''}`} list={list} title={title} value={value} size={width ?? Math.max(3, Math.min(40, value.length + 1))} onChange={(e) => onChange(e.target.value.replace(/[/:]/g, ''))} />
}

function Arg({ k, value, onChange, ctx }: { k: ArgKind; value: string; onChange: (v: string) => void; ctx: Ctx }) {
  const tl = useListId()
  if (k === 'buff') return <BuffPick value={value} lookup={ctx.lookup} onChange={(v) => onChange(v.replace(/[/:,()]/g, ''))} />
  if (typeof k === 'object') return <Pick value={value} options={k.enum} onChange={onChange} />
  // 대상 · 죄악은 한국어 목록에서 고른다 (목록에 없는 값은 그대로 남는다)
  if (k === 'target') return <Pick value={value} options={MODULAR_TARGETS.map((id) => ({ id, name: TARGET_NAMES[id] ?? id }))} onChange={onChange} />
  if (k === 'sin') return <Pick value={value} options={SIN_IDS.map((id) => ({ id, name: SINS.find((x) => x.id === id)?.name ?? id }))} onChange={onChange} />
  if (k === 'skill') {
    const name = ctx.skills.find((s) => s.id === value)?.name || ctx.lookup?.get('skill', value)?.name
    return (
      <span className="bk-buff">
        <Txt value={value} onChange={onChange} list={tl} />
        {name && <span className="bk-buffname">{name}</span>}
        <datalist id={tl}>
          {ctx.skills.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </datalist>
      </span>
    )
  }
  const hint = valHint(value, ctx.vals)
  return (
    <>
      <Txt value={value} onChange={onChange} width={k === 'num' ? Math.max(3, value.length + 1) : undefined} />
      {hint && <span className="bk-buffname">{hint}</span>}
    </>
  )
}

/** 글 안의 VALUE_n 을 그 값의 뜻으로 (없으면 빈 글) */
function valHint(text: string, vals: Record<string, string> = {}) {
  if (!/VALUE_\d/.test(text)) return ''
  return text.replace(/VALUE_\d+/g, (m) => (vals[m] ? `[${vals[m]}]` : m))
}

/** 함수 하나 (값 구하기 또는 하기). 모르는 함수는 글 한 칸 */
function CallEdit({ text, onChange, list, ctx, placeholder }: { text: string; onChange: (v: string) => void; list: FnDef[]; ctx: Ctx; placeholder: string }) {
  const c = parseCall(text)
  const d = c ? fnDef(list, c.fn) : undefined
  const pool = list.filter((x) => !x.only || (x.only === 'buff' && ctx.inBuff))
  const opts = [...pool.map((x) => ({ id: x.fn, name: x.name })), { id: '?', name: T('직접 쓰기…') }]
  if (!c || !d) {
    // 숫자만이면 숫자 칸
    return (
      <span className="bk-call">
        <Pick value="?" options={opts} onChange={(fn) => fn !== '?' && onChange(blankCall(fnDef(list, fn)!))} title={placeholder} />
        <Txt value={text} onChange={onChange} />
      </span>
    )
  }
  const set = (i: number, v: string) => {
    const args = [...c.args]
    while (args.length <= i) args.push('')
    args[i] = v
    // 끝의 빈 선택 인자는 뺀다
    while (args.length && args[args.length - 1] === '' && d.args[args.length - 1]?.opt) args.pop()
    onChange(callText({ ...c, args, bare: false }))
  }
  const shown = Math.max(c.args.length, d.args.filter((a) => !a.opt).length)
  return (
    <span className="bk-call" title={d.tip}>
      <Pick value={d.fn} options={opts} onChange={(fn) => (fn === '?' ? onChange(text) : fn !== d.fn && onChange(blankCall(fnDef(list, fn)!)))} />
      {d.args.map((a, i) =>
        i < shown || a.opt ? (
          <span key={i} className="bk-kv">
            <span className="bk-lbl">{a.label}</span>
            {a.opt && i >= c.args.length ? (
              <button className="bk-plus" onClick={() => set(i, typeof a.k === 'object' ? a.k.enum[0].id : '1')}>
                +
              </button>
            ) : (
              <Arg k={a.k} value={c.args[i] ?? ''} onChange={(v) => set(i, v)} ctx={ctx} />
            )}
          </span>
        ) : null,
      )}
      {c.args.slice(d.args.length).map((v, j) => (
        <Txt key={'x' + j} value={v} onChange={(nv) => set(d.args.length + j, nv)} />
      ))}
    </span>
  )
}

function Acts({ acts, onChange, ctx }: { acts: string[]; onChange: (a: string[]) => void; ctx: Ctx }) {
  return (
    <div className="bk-acts">
      {acts.map((a, i) => (
        <div key={i} className="bk-act">
          <CallEdit text={a} list={ACTIONS} ctx={ctx} placeholder={T('할 일')} onChange={(v) => onChange(acts.map((x, j) => (j === i ? v : x)))} />
          <button className="bk-x" title={T('빼기')} disabled={acts.length < 2} onClick={() => onChange(acts.filter((_, j) => j !== i))}>
            ×
          </button>
        </div>
      ))}
      <button className="bk-plus" onClick={() => onChange([...acts, 'buff(Self,Charge,1,0,0)'])}>
        {T('+ 할 일')}
      </button>
    </div>
  )
}

function Conds({ st, onChange, vals = {} }: { st: Extract<Step, { t: 'if' }>; onChange: (s: Step) => void; vals?: Record<string, string> }) {
  const VALS = Array.from({ length: 10 }, (_, i) => `VALUE_${i}`)
  const tl = useListId()
  return (
    <span className="bk-conds">
      <datalist id={tl}>
        {VALS.map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>
      {st.conds.map((c, i) => {
        const p = parseCond(c) ?? { l: c, op: '>', r: '0' }
        const put = (np: { l: string; op: string; r: string }) => onChange({ ...st, conds: st.conds.map((x, j) => (j === i ? `${np.l}${np.op}${np.r}` : x)) })
        return (
          <span key={i} className="bk-cond">
            {i > 0 && <span className="bk-lbl">{st.mode === 'OR' ? T('또는') : st.mode === 'XOR' ? T('또는(하나만)') : T('그리고')}</span>}
            <Txt value={p.l} list={tl} onChange={(l) => put({ ...p, l })} />
            {vals[p.l] && <span className="bk-buffname">{vals[p.l]}</span>}
            <span className="bk-lbl">{T('이(가)')}</span>
            <Txt value={p.r} list={tl} onChange={(r) => put({ ...p, r })} />
            {vals[p.r] && <span className="bk-buffname">{vals[p.r]}</span>}
            <Pick value={p.op} options={[{ id: '<', name: T('보다 작으면') }, { id: '=', name: T('와 같으면') }, { id: '>', name: T('보다 크면') }]} onChange={(op) => put({ ...p, op })} />
            {st.conds.length > 1 && (
              <button className="bk-x" onClick={() => onChange({ ...st, conds: st.conds.filter((_, j) => j !== i) })}>
                ×
              </button>
            )}
          </span>
        )
      })}
      <button className="bk-plus" onClick={() => onChange({ ...st, conds: [...st.conds, 'VALUE_0>0'] })}>
        {T('+ 조건')}
      </button>
      {st.conds.length > 1 && <Pick value={st.mode} options={MODES} onChange={(m) => onChange({ ...st, mode: m as 'AND' })} title={T('조건 여럿을 어떻게 볼지')} />}
    </span>
  )
}

function StepBlock({ st, onChange, ctx, tools }: { st: Step; onChange: (s: Step) => void; ctx: Ctx; tools: ReactNode }) {
  let kind = 'other'
  let body: ReactNode
  if (st.t === 'value') {
    kind = 'check'
    const isNum = /^-?\d+$/.test(st.expr)
    body = (
      <>
        <span className="bk-when">{T('값')}</span>
        <Pick value={String(st.i)} options={Array.from({ length: 10 }, (_, i) => ({ id: String(i), name: `VALUE_${i}` }))} onChange={(v) => onChange({ ...st, i: Number(v) })} />
        <span>=</span>
        {isNum ? (
          <>
            <Txt value={st.expr} onChange={(expr) => onChange({ ...st, expr })} />
            <button className="bk-plus" onClick={() => onChange({ ...st, expr: 'getbuff(Self,Sinking,stack)' })}>
              {T('구하기로')}
            </button>
          </>
        ) : (
          <CallEdit text={st.expr} list={GETTERS} ctx={ctx} placeholder={T('구할 값')} onChange={(expr) => onChange({ ...st, expr })} />
        )}
      </>
    )
  } else if (st.t === 'if') {
    kind = 'give'
    body = (
      <div className="bk-ifbody">
        <div className="bk-ifhead">
          <Seg
            value={st.kw}
            options={[
              { id: 'IF', name: T('만약') },
              { id: 'IFNOT', name: T('만약 아니면') },
              { id: 'CONTINUEIF', name: T('여기서 멈춤 (아니면)') },
            ]}
            onChange={(kw) => onChange({ ...st, kw: kw as 'IF', acts: kw === 'CONTINUEIF' ? [] : st.acts.length ? st.acts : ['buff(Self,Charge,1,0,0)'] })}
          />
          <Conds st={st} onChange={onChange} vals={ctx.vals} />

        </div>
        {st.kw !== 'CONTINUEIF' && <Acts acts={st.acts} ctx={ctx} onChange={(acts) => onChange({ ...st, acts })} />}
      </div>
    )
  } else if (st.t === 'do') {
    kind = 'flag'
    body = (
      <div className="bk-ifbody">
        <span className="bk-when">{T('하기')}</span>
        <Acts acts={st.acts} ctx={ctx} onChange={(acts) => onChange({ ...st, acts })} />
      </div>
    )
  } else if (st.t === 'flag') {
    body = (
      <>
        <span className="bk-when">{T('설정')}</span>
        <Pick
          value={st.v}
          options={[
            { id: 'RESETWHENUSE', name: T('스킬마다 위력 보너스 초기화') },
            { id: 'CLEARVALUES', name: T('매번 값 0 으로 시작') },
            { id: 'EXPECTED', name: T('예상 위력 계산에 넣기') },
          ]}
          onChange={(v) => onChange({ ...st, v })}
        />
      </>
    )
  } else {
    body = (
      <>
        <span className="bk-when">{T('직접 쓰기')}</span>
        <input className="bk-text mono grow" value={st.t === 'raw' ? st.v : ''} onChange={(e) => onChange({ t: 'raw', v: e.target.value.replace(/\//g, '') })} />
      </>
    )
  }
  return (
    <div className={`bk-block k-${kind} bk-step`}>
      <span className="bk-body">{body}</span>
      {tools}
    </div>
  )
}

/** Modular 스크립트 한 줄 편집 */
export function ModularScript({ value, onChange, lookup, skills = [], inBuff, onRemove }: { value: string; onChange: (v: string) => void; lookup: Lookup | null; skills?: IdName[]; inBuff?: boolean; onRemove?: () => void }) {
  const [asText, setAsText] = useState(false)
  const steps = parseModular(value)
  const whole = steps.length === 1 && steps[0].t === 'raw'
  const ctx: Ctx = { lookup, skills, inBuff, vals: valueNames(steps, lookup) }
  const put = (next: Step[]) => onChange(serializeModular(next))
  const ti = steps.findIndex((s) => s.t === 'timing')
  const timing = ti >= 0 ? (steps[ti] as { v: string }).v : ''
  const rest = steps.map((s, i) => ({ s, i })).filter(({ s }) => s.t !== 'timing')
  const used = steps.flatMap((s) => (s.t === 'value' ? [s.i] : []))
  const move = (i: number, d: number) => {
    const n = [...steps]
    const j = i + d
    if (j < 0 || j >= n.length || n[j].t === 'timing') return
    ;[n[i], n[j]] = [n[j], n[i]]
    put(n)
  }
  return (
    <div className="bk-mod">
      <div className="bk-modhat">
        <span className="bk-when">{T('때')}</span>
        {!whole && (
          <Pick
            value={timing}
            options={TIMINGS}
            onChange={(v) => put(ti >= 0 ? steps.map((s, i) => (i === ti ? { t: 'timing', v } : s)) : [{ t: 'timing', v }, ...steps])}
          />
        )}
        <span className="mono faint bk-modtag">Modular</span>
        <span className="grow" />
        <button className={`bk-plus${asText ? ' on' : ''}`} onClick={() => setAsText((x) => !x)} title={T('스크립트 글로 보기·고치기')}>
          {T('글')}
        </button>
        {onRemove && (
          <button className="bk-x" title={T('블록 지우기')} onClick={onRemove}>
            ×
          </button>
        )}
      </div>
      {asText || whole ? (
        <textarea className="bk-modtext mono" value={value} spellCheck={false} onChange={(e) => onChange(e.target.value.replace(/\n/g, ''))} rows={Math.min(6, Math.ceil(value.length / 90) + 1)} />
      ) : (
        <div className="bk-steps">
          {rest.map(({ s, i }) => (
            <StepBlock
              key={i}
              st={s}
              ctx={ctx}
              onChange={(ns) => put(steps.map((x, j) => (j === i ? ns : x)))}
              tools={
                <span className="bk-steptools">
                  <button className="bk-x" title={T('위로')} onClick={() => move(i, -1)}>
                    ↑
                  </button>
                  <button className="bk-x" title={T('빼기')} onClick={() => put(steps.filter((_, j) => j !== i))}>
                    ×
                  </button>
                </span>
              }
            />
          ))}
          <div className="bk-stepadd">
            <button className="bk-plus" onClick={() => put([...steps, newStep('value', used)])}>
              {T('+ 값 구하기')}
            </button>
            <button className="bk-plus" onClick={() => put([...steps, newStep('if', used)])}>
              {T('+ 만약')}
            </button>
            <button className="bk-plus" onClick={() => put([...steps, newStep('do')])}>
              {T('+ 하기')}
            </button>
            <button className="bk-plus" onClick={() => put([...steps, newStep('flag')])}>
              {T('+ 설정')}
            </button>
            <button className="bk-plus" onClick={() => put([...steps, { t: 'raw', v: '' }])}>
              {T('+ 직접 쓰기')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export { isModular }
