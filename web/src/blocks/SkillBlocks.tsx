// 스킬 파일(custom_limbus_data/skill) 블록 화면: 스킬 카드 = 속성·위력·코인 + 효과 블록, 왼쪽 팔레트에서 끌어다 놓는다.
// 동기화 단계(skillData 의 gaksungLevel)가 여럿이면 "모든 단계 같이"(기본)로 한 번에 고친다.
// [글 저장] 은 custom_limbus_locale/KR/skillList/<같은 파일 이름> 에 이름과 블록에서 만든 설명 글을 쓴다.
import { T } from '../i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { localeById, parseLoose } from '../importer'
import { MOTION_NAMES } from '../lethe'
import { useToast } from '../ui'
import { BuffPick, DeleteButton, Num, Pick, Prop, Seg, useModEntries, type BlockProps } from './BlockEditor'
import { ModularScript, isModular, type IdName } from './ModularBlocks'
import { ATK_TYPES, DEF_TYPES, EFFECTS, OPERATORS, SINS, TARGETS, describe, effectOf, newAbility, sinColor, type Ability, type EffectDef } from './catalog'
import { RECIPES, TARGET_NAMES } from './modular'
import { FIELD_NAMES } from './sentence'

type O = Record<string, unknown>
type Where = 'coin' | 'skill'
/** 효과 자리: c = -1 이면 스킬 효과, 아니면 c 번째 코인 */
type Loc = { s: number; c: number }
type Drag = { add: Ability; where?: Where } | { from: Loc & { i: number } }

const MIME = 'application/x-letheide-block'
const arr = <X,>(v: unknown): X[] => (Array.isArray(v) ? (v as X[]) : [])
const SKILL_MOTIONS = MOTION_NAMES.filter((m) => /^S\d+$/.test(m)).map((m) => ({ id: m, name: m }))

function abilitiesAt(sd: O, c: number): Ability[] {
  if (c < 0) return (sd.abilityScriptList = arr<Ability>(sd.abilityScriptList))
  const coin = arr<O>(sd.coinList)[c]
  if (!coin) return []
  return (coin.abilityScriptList = arr<Ability>(coin.abilityScriptList))
}

function newSkillTemplate(id: number): O {
  return {
    id,
    skillType: 'SKILL',
    skillTier: 1,
    requireIDList: [],
    skillData: [
      {
        gaksungLevel: 1,
        attributeType: 'CRIMSON',
        atkType: 'SLASH',
        defType: 'ATTACK',
        skillTargetType: 'FRONT',
        targetNum: 1,
        mpUsage: 0,
        skillLevelCorrection: 0,
        defaultValue: 4,
        canTeamKill: false,
        canDuel: true,
        canChangeTarget: true,
        skillMotion: 'S1',
        viewType: 'BATTLE',
        parryingCloseType: 'NEAR',
        coinList: [
          { operatorType: 'ADD', scale: 3, abilityScriptList: [] },
          { operatorType: 'ADD', scale: 3, abilityScriptList: [] },
        ],
        abilityScriptList: [],
      },
    ],
  }
}

export function SkillBlocks({ data, update, lookup, path, onFilesChanged }: BlockProps) {
  const toast = useToast()
  const list = arr<O>(data.list)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [levelOf, setLevelOf] = useState<Record<number, number>>({})
  const [split, setSplit] = useState<Record<number, boolean>>({}) // true = 이 단계만 고치기
  const [q, setQ] = useState('')
  const skills = useModEntries(path, 'skill', 'skillList')

  // 글 (custom_limbus_locale/KR/skillList/<파일>)
  const locPath = path.replace('/custom_limbus_data/skill/', '/custom_limbus_locale/KR/skillList/')
  const [loc, setLoc] = useState<Record<string, O>>({})
  const [names, setNames] = useState<Record<string, string>>({})
  const [autoDesc, setAutoDesc] = useState(true)
  useEffect(() => {
    api
      .readIf(locPath)
      .then((t) => setLoc(localeById(parseLoose(t)) as Record<string, O>))
      .catch(() => setLoc({}))
  }, [locPath])
  const nameOf = (id: unknown) => names[String(id)] ?? String(arr<O>(loc[String(id)]?.levelList)[0]?.name ?? '')

  /** s 번째 스킬의 고칠 단계들에 fn */
  const edit = (s: number, fn: (sd: O, sk: O) => void) =>
    update((d) => {
      const sk = arr<O>(d.list)[s]
      if (!sk) return
      const sds = arr<O>(sk.skillData)
      const lv = Math.min(levelOf[s] ?? 0, sds.length - 1)
      for (const sd of split[s] ? [sds[lv]] : sds) if (sd) fn(sd, sk)
    })

  const dropAt = (to: Loc, at: number | undefined, where: Where) => {
    const d = drag
    setDrag(null)
    if (!d) return
    if ('add' in d) {
      if (d.where && d.where !== where) return toast(where === 'coin' ? T('이 블록은 스킬 효과 자리에 넣어요') : T('이 블록은 코인 자리에 넣어요'), 'err')
      return edit(to.s, (sd) => {
        const l = abilitiesAt(sd, to.c)
        l.splice(at ?? l.length, 0, structuredClone(d.add))
      })
    }
    const f = d.from
    if (f.s !== to.s) return toast(T('다른 스킬로 옮기려면 복사해서 넣어 주세요'), 'err')
    edit(to.s, (sd) => {
      const src = abilitiesAt(sd, f.c)
      const [x] = src.splice(f.i, 1)
      if (!x) return
      const dst = abilitiesAt(sd, to.c)
      let i = at ?? dst.length
      if (f.c === to.c && f.i < i) i--
      dst.splice(i, 0, x)
    })
  }

  const saveText = async () => {
    const out: Record<string, O> = { ...loc }
    for (const sk of list) {
      const id = String(sk.id)
      const old = (loc[id] ?? {}) as O
      const oldLv = arr<O>(old.levelList)
      const name = nameOf(sk.id)
      out[id] = {
        ...old,
        id,
        levelList: arr<O>(sk.skillData).map((sd, j) => {
          const prev = oldLv.find((l) => l.level === sd.gaksungLevel) ?? oldLv[j] ?? {}
          const base: O = { flavor: '', rawDesc: '', abName: '', ...prev, level: sd.gaksungLevel ?? j + 1, name }
          if (!autoDesc) return base
          return {
            ...base,
            desc: arr<Ability>(sd.abilityScriptList).map((a) => describe(a, 'skill', lookup, true)).filter(Boolean).join('\n'),
            coinlist: arr<O>(sd.coinList).map((c) => ({
              coindescs: arr<Ability>(c.abilityScriptList)
                .map((a) => describe(a, 'coin', lookup, true))
                .filter(Boolean)
                .map((desc) => ({ desc, summary: '' })),
            })),
          }
        }),
      }
    }
    try {
      await api.write(locPath, JSON.stringify(out, null, 2) + '\n')
      setLoc(out)
      setNames({})
      onFilesChanged([locPath])
      toast(T('글을 저장했어요: {0}', locPath.split('/').slice(-3).join('/')), 'ok')
    } catch (e) {
      toast(T('글 저장 실패: {0}', String((e as Error).message ?? e)), 'err')
    }
  }

  const addSkill = () =>
    update((d) => {
      const l = (d.list = arr<O>(d.list))
      const max = Math.max(0, ...l.map((x) => Number(x.id) || 0))
      const last = l[l.length - 1]
      const sk = last ? structuredClone(last) : newSkillTemplate(max + 1)
      sk.id = max + 1
      for (const sd of arr<O>(sk.skillData)) {
        sd.abilityScriptList = []
        for (const c of arr<O>(sd.coinList)) c.abilityScriptList = []
      }
      l.push(sk)
    })

  return (
    <div className="bk-skill">
      <Palette q={q} setQ={setQ} lookup={lookup} onDrag={setDrag} />
      <div className="bk-main">
        <div className="bk-toolbar">
          <span className="bk-title">{T('스킬 {0}개', list.length)}</span>
          <button className="btn small" onClick={addSkill}>
            {T('+ 새 스킬')}
          </button>
          <span className="grow" />
          <label className="bk-check" title={T('끄면 이름만 저장하고 설명은 그대로 둬요')}>
            <input type="checkbox" checked={autoDesc} onChange={(e) => setAutoDesc(e.target.checked)} /> {T('설명 글은 블록대로 새로 쓰기')}
          </label>
          <button className="btn small primary" onClick={saveText}>
            {T('글 저장')}
          </button>
        </div>
        {list.length === 0 && <div className="bk-note">{T('스킬이 없어요. [+ 새 스킬] 로 시작하세요.')}</div>}
        {list.map((sk, s) => {
          const sds = arr<O>(sk.skillData)
          const lv = Math.min(levelOf[s] ?? 0, Math.max(0, sds.length - 1))
          const sd = sds[lv] ?? {}
          const coins = arr<O>(sd.coinList)
          const base = Number(sd.defaultValue ?? 0)
          const maxPow = coins.reduce((p, c) => (c.operatorType === 'SUB' ? p : p + Number(c.scale ?? 0)), base)
          return (
            <section key={s} className="bk-card" style={{ ['--sin' as string]: sinColor(sd.attributeType) }}>
              <header>
                <span className="bk-id mono">{String(sk.id)}</span>
                <input className="bk-name" placeholder={T('스킬 이름')} value={nameOf(sk.id)} onChange={(e) => setNames((n) => ({ ...n, [String(sk.id)]: e.target.value }))} />
                <span className="bk-lbl">{T('등급')}</span>
                <Seg value={sk.skillTier} options={[1, 2, 3].map((n) => ({ id: n as unknown as string, name: String(n) }))} onChange={(v) => update((d) => (arr<O>(d.list)[s].skillTier = Number(v)))} />
                <span className="grow" />
                {sds.length > 1 && (
                  <span className="bk-levels">
                    <span className="bk-lbl">{T('동기화 단계')}</span>
                    {sds.map((x, j) => (
                      <button key={j} className={j === lv ? 'on' : ''} onClick={() => setLevelOf((m) => ({ ...m, [s]: j }))}>
                        {String(x.gaksungLevel ?? j + 1)}
                      </button>
                    ))}
                    <label className="bk-check" title={T('켜면 지금 단계만 고쳐요')}>
                      <input type="checkbox" checked={!!split[s]} onChange={(e) => setSplit((m) => ({ ...m, [s]: e.target.checked }))} /> {T('이 단계만')}
                    </label>
                  </span>
                )}
                <DeleteButton onDelete={() => update((d) => arr<O>(d.list).splice(s, 1))} />
              </header>

              <div className="bk-props">
                <Prop label={T('죄악 속성')}>
                  <Seg value={sd.attributeType} options={SINS} color={sinColor} onChange={(v) => edit(s, (x) => (x.attributeType = v))} />
                </Prop>
                <Prop label={T('공격 유형')}>
                  <Seg value={sd.atkType} options={ATK_TYPES} onChange={(v) => edit(s, (x) => (x.atkType = v))} />
                </Prop>
                <Prop label={T('행동')}>
                  <Seg value={sd.defType} options={DEF_TYPES} onChange={(v) => edit(s, (x) => (x.defType = v))} />
                </Prop>
              </div>
              <div className="bk-props">
                <Prop label={T('기본 위력')}>
                  <Num value={sd.defaultValue} onChange={(v) => edit(s, (x) => (x.defaultValue = v))} />
                </Prop>
                <Prop label={T('대상 수')}>
                  <Num value={sd.targetNum} min={1} onChange={(v) => edit(s, (x) => (x.targetNum = v))} />
                </Prop>
                <Prop label={T('모션')}>
                  <Pick value={sd.skillMotion} options={SKILL_MOTIONS} onChange={(v) => edit(s, (x) => (x.skillMotion = v))} />
                </Prop>
                <Prop label={T('합 가능')}>
                  <input type="checkbox" checked={sd.canDuel !== false} onChange={(e) => edit(s, (x) => (x.canDuel = e.target.checked))} />
                </Prop>
                <span className="bk-pow" title={T('기본 위력 + 앞면 코인을 모두 더한 값')}>
                  {T('최대 위력 {0}', maxPow)}
                </span>
              </div>

              <Zone label={T('스킬 효과')} where="skill" loc={{ s, c: -1 }} items={arr<Ability>(sd.abilityScriptList)} drag={drag} setDrag={setDrag} onDrop={dropAt} lookup={lookup} edit={edit} skills={skills} />

              <div className="bk-coins">
                {coins.map((c, ci) => (
                  <div key={ci} className="bk-coin">
                    <div className="bk-coinhead">
                      <span className="bk-coinmark">{ci + 1}</span>
                      <span title={T('코인이 앞면이면 위력을 더할지(+) 뺄지(−)')}>
                        <Seg value={c.operatorType ?? 'ADD'} options={OPERATORS} onChange={(v) => edit(s, (x) => arr<O>(x.coinList)[ci] && (arr<O>(x.coinList)[ci].operatorType = v))} />
                      </span>
                      <Num value={c.scale} title={T('코인 위력')} onChange={(v) => edit(s, (x) => arr<O>(x.coinList)[ci] && (arr<O>(x.coinList)[ci].scale = v))} />
                      <span className="grow" />
                      {coins.length > 1 && (
                        <button className="bk-x" title={T('이 코인 빼기')} onClick={() => edit(s, (x) => arr<O>(x.coinList).splice(ci, 1))}>
                          ×
                        </button>
                      )}
                    </div>
                    <Zone where="coin" loc={{ s, c: ci }} items={arr<Ability>(c.abilityScriptList)} drag={drag} setDrag={setDrag} onDrop={dropAt} lookup={lookup} edit={edit} skills={skills} />
                  </div>
                ))}
                <button
                  className="bk-addcoin"
                  onClick={() =>
                    edit(s, (x) => {
                      const l = (x.coinList = arr<O>(x.coinList))
                      const last = l[l.length - 1]
                      l.push({ operatorType: last?.operatorType ?? 'ADD', scale: last?.scale ?? 3, abilityScriptList: [] })
                    })
                  }
                >
                  {T('+ 코인')}
                </button>
              </div>

              <Preview sd={sd} lookup={lookup} />
            </section>
          )
        })}
      </div>
    </div>
  )
}

/** 설명 글 미리보기 (게임에 들어갈 문장) */
function Preview({ sd, lookup }: { sd: O; lookup: BlockProps['lookup'] }) {
  const skill = arr<Ability>(sd.abilityScriptList).map((a) => describe(a, 'skill', lookup)).filter(Boolean)
  const coins = arr<O>(sd.coinList).map((c) => arr<Ability>(c.abilityScriptList).map((a) => describe(a, 'coin', lookup)).filter(Boolean))
  if (!skill.length && !coins.some((c) => c.length)) return null
  return (
    <div className="bk-preview">
      <span className="bk-lbl">{T('설명 글 미리보기')}</span>
      {skill.map((l, i) => (
        <div key={i}>{l}</div>
      ))}
      {coins.map((c, i) =>
        c.length ? (
          <div key={'c' + i}>
            <b>{T('코인 {0}', i + 1)}</b> {c.join(' / ')}
          </div>
        ) : null,
      )}
    </div>
  )
}

// ── 효과 자리 (끌어다 놓는 곳)

interface ZoneProps {
  label?: string
  where: Where
  loc: Loc
  items: Ability[]
  drag: Drag | null
  setDrag: (d: Drag | null) => void
  onDrop: (to: Loc, at: number | undefined, where: Where) => void
  lookup: BlockProps['lookup']
  edit: (s: number, fn: (sd: O) => void) => void
  skills: IdName[]
}

function Zone({ label, where, loc, items, drag, setDrag, onDrop, lookup, edit, skills }: ZoneProps) {
  const [over, setOver] = useState<number | null>(null)
  const [menu, setMenu] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const plus = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!menu) return
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node) && !plus.current?.contains(e.target as Node)) setMenu(false)
    }
    window.addEventListener('mousedown', off)
    window.addEventListener('keydown', off)
    return () => {
      window.removeEventListener('mousedown', off)
      window.removeEventListener('keydown', off)
    }
  }, [menu])
  const can = !!drag && !('add' in drag && drag.where && drag.where !== where)
  const allow = (e: React.DragEvent, i: number) => {
    if (!can) return
    e.preventDefault()
    e.stopPropagation()
    setOver(i)
  }
  const drop = (e: React.DragEvent, i: number) => {
    e.preventDefault()
    e.stopPropagation()
    setOver(null)
    onDrop(loc, i, where)
  }
  const setAt = (i: number, fn: (a: Ability) => void) => edit(loc.s, (sd) => {
    const a = abilitiesAt(sd, loc.c)[i]
    if (a) fn(a)
  })
  return (
    <div className={`bk-zone ${where}${can ? ' ready' : ''}`} onDragOver={(e) => allow(e, items.length)} onDragLeave={() => setOver(null)} onDrop={(e) => drop(e, items.length)}>
      {label && <div className="bk-zonelabel">{label}</div>}
      {items.map((a, i) => (
        <div key={i} onDragOver={(e) => allow(e, i)} onDrop={(e) => drop(e, i)}>
          {over === i && <div className="bk-caret" />}
          <EffectBlock
            a={a}
            where={where}
            lookup={lookup}
            skills={skills}
            onDragStart={(e) => {
              e.dataTransfer.setData(MIME, '1')
              e.dataTransfer.effectAllowed = 'move'
              setDrag({ from: { ...loc, i } })
            }}
            onDragEnd={() => setDrag(null)}
            set={(fn) => setAt(i, fn)}
            remove={() => edit(loc.s, (sd) => abilitiesAt(sd, loc.c).splice(i, 1))}
          />
        </div>
      ))}
      {over === items.length && <div className="bk-caret" />}
      <div className="bk-zonefoot">
        {!items.length && <span className="faint">{T('여기에 블록을 끌어다 놓으세요')}</span>}
        <span className="grow" />
        <button ref={plus} className="bk-plus" onClick={() => setMenu((m) => !m)}>
          {T('+ 효과')}
        </button>
      </div>
      {menu && (
        <div className="bk-menu" ref={box}>
          {EFFECTS.filter((d) => d.where === where).map((d) => (
            <button
              key={d.script}
              onClick={() => {
                setMenu(false)
                edit(loc.s, (sd) => abilitiesAt(sd, loc.c).push(newAbility(d)))
              }}
            >
              <b>{d.when}</b> {blockSummary(d)}
            </button>
          ))}
          <button
            onClick={() => {
              setMenu(false)
              edit(loc.s, (sd) => abilitiesAt(sd, loc.c).push({ scriptName: where === 'coin' ? 'Modular/TIMING:OnSucceedAttack/buff(Target,Sinking,1,0,0)' : 'Modular/TIMING:WhenUse/buff(Self,Charge,1,0,0)' }))
            }}
          >
            <b>{T('직접 짜기')}</b> {T('때 · 만약 · 하기 블록')}
          </button>
          {RECIPES.filter((r) => r.where === where).map((r) => (
            <button
              key={r.script}
              onClick={() => {
                setMenu(false)
                edit(loc.s, (sd) => abilitiesAt(sd, loc.c).push({ scriptName: r.script }))
              }}
            >
              <b>{T('묶음')}</b> {r.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function blockSummary(d: EffectDef) {
  if (d.kind === 'flag') return d.text ?? ''
  if (d.kind === 'check') return T('버프가 있으면 {0} +', d.bonus ?? '')
  if (d.kind === 'lose') return T('버프 없애기')
  return T('버프 주기')
}

// ── 블록 하나

function EffectBlock({ a, where, lookup, skills, onDragStart, onDragEnd, set, remove }: { a: Ability; where: Where; lookup: BlockProps['lookup']; skills: IdName[]; onDragStart: (e: React.DragEvent) => void; onDragEnd: () => void; set: (fn: (a: Ability) => void) => void; remove: () => void }) {
  const def = effectOf(a.scriptName, where)
  const b = (a.buffData ?? {}) as O
  const put = (k: string, v: unknown) =>
    set((x) => {
      x.buffData = { ...((x.buffData as O) ?? {}), [k]: v }
    })
  const kind = def?.kind ?? 'other'
  const grip = <span className="bk-grip" draggable onDragStart={onDragStart} onDragEnd={onDragEnd} title={T('끌어서 옮기기')} />
  if (isModular(a.scriptName))
    return (
      <div className="bk-block k-mod">
        {grip}
        <ModularScript value={a.scriptName} lookup={lookup} skills={skills} onChange={(v) => set((x) => (x.scriptName = v))} onRemove={remove} />
      </div>
    )
  let body: React.ReactNode
  if (!def) {
    // 목록에 없는 효과: 원작 buffData 칸을 문장 순서로 (대상에게 버프 위력 · 횟수), 나머지 칸은 한국어 이름표로
    const order = ['target', 'buffKeyword', 'stack', 'turn', 'activeRound']
    const keys = [...order.filter((k) => k in b), ...Object.keys(b).filter((k) => !order.includes(k))]
    const tOpts = TARGETS.some((t) => t.id === b.target) ? TARGETS : Object.entries(TARGET_NAMES).map(([id, name]) => ({ id, name }))
    body = (
      <>
        <span className="bk-when">{T('다른 효과')}</span>
        {keys.map((k) => {
          const v = b[k]
          if (k === 'target')
            return (
              <span key={k} className="bk-kv">
                <Pick value={v} options={tOpts} onChange={(x) => put(k, x)} />
                <span>{T('에게')}</span>
              </span>
            )
          if (k === 'buffKeyword') return <BuffPick key={k} value={v} lookup={lookup} onChange={(x) => put(k, x)} />
          if (k === 'activeRound')
            return (
              <label key={k} className="bk-check" title={T('켜면 다음 턴에 들어가요')}>
                <input type="checkbox" checked={Number(v ?? 0) > 0} onChange={(e) => put(k, e.target.checked ? 1 : 0)} /> {T('다음 턴')}
              </label>
            )
          return (
            <span key={k} className="bk-kv">
              <span className="bk-lbl" title={k}>
                {FIELD_NAMES[k] ?? k}
              </span>
              {k === 'buffOwner' ? (
                <Pick value={v} options={tOpts} onChange={(x) => put(k, x)} />
              ) : typeof v === 'number' ? (
                <Num value={v} onChange={(n) => put(k, n)} />
              ) : (
                <input className="bk-text" value={String(v ?? '')} size={Math.max(4, String(v ?? '').length + 1)} onChange={(e) => put(k, e.target.value)} />
              )}
            </span>
          )
        })}
        <span className="mono faint bk-script" title={T('원작 스크립트 이름')}>
          {a.scriptName}
        </span>
      </>
    )
  } else if (def.kind === 'flag') {
    body = (
      <>
        <span className="bk-when">{def.when}</span>
        <span>{def.text}</span>
      </>
    )
  } else if (def.kind === 'check') {
    const pct = def.ratio
    body = (
      <>
        <Seg value={b.buffOwner === 'Self' ? 'Self' : 'Target'} options={[{ id: 'Target', name: T('대상') }, { id: 'Self', name: T('자신') }]} onChange={(v) => put('buffOwner', v)} />
        <span>{T('에게')}</span>
        <BuffPick value={b.buffKeyword} lookup={lookup} onChange={(v) => put('buffKeyword', v)} />
        <span>{T('이(가)')}</span>
        <Num value={b.stack} min={0} onChange={(v) => put('stack', v)} />
        <span>{T('이상이면')}</span>
        <span className="bk-when">{def.bonus}</span>
        <span>+</span>
        <Num value={pct ? Math.round(Number(b.value ?? 0) * 100) : b.value} onChange={(v) => put('value', pct ? v / 100 : v)} />
        {pct && <span>%</span>}
      </>
    )
  } else {
    body = (
      <>
        <span className="bk-when">{def.when}</span>
        <Pick value={b.target} options={TARGETS} onChange={(v) => put('target', v)} />
        <span>{def.kind === 'lose' ? T('의') : T('에게')}</span>
        <BuffPick value={b.buffKeyword} lookup={lookup} onChange={(v) => put('buffKeyword', v)} />
        <span className="bk-lbl">{T('위력')}</span>
        <Num value={b.stack} min={0} onChange={(v) => put('stack', v)} />
        <span className="bk-lbl">{T('횟수')}</span>
        <Num value={b.turn} min={0} onChange={(v) => put('turn', v)} />
        {def.kind === 'lose' ? (
          <span>{T('없애기')}</span>
        ) : (
          <label className="bk-check" title={T('켜면 다음 턴에 들어가요')}>
            <input type="checkbox" checked={Number(b.activeRound ?? 0) > 0} onChange={(e) => put('activeRound', e.target.checked ? 1 : 0)} /> {T('다음 턴')}
          </label>
        )}
      </>
    )
  }
  return (
    <div className={`bk-block k-${kind}`}>
      {grip}
      <span className="bk-body">{body}</span>
      <button className="bk-x" title={T('블록 지우기')} onClick={remove}>
        ×
      </button>
    </div>
  )
}

// ── 팔레트

function Palette({ q, setQ, lookup, onDrag }: { q: string; setQ: (s: string) => void; lookup: BlockProps['lookup']; onDrag: (d: Drag | null) => void }) {
  const groups = useMemo(() => {
    const m = new Map<string, EffectDef[]>()
    for (const d of EFFECTS) m.set(d.group, [...(m.get(d.group) ?? []), d])
    return [...m]
  }, [])
  // 다른 효과: 원작에서 쓰인 모든 스크립트 (많이 쓰인 순). 끌어 놓으면 원작 예시 값으로 시작
  const others = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s || !lookup) return []
    const n = lookup.ix.scriptN ?? {}
    return (lookup.ix.kinds.script ?? [])
      .map((e) => e.id)
      .filter((id) => id.toLowerCase().includes(s))
      .sort((a, b) => (n[b] ?? 0) - (n[a] ?? 0))
      .slice(0, 40)
  }, [q, lookup])
  const sample = (name: string): Ability => {
    try {
      const v = JSON.parse(lookup?.ix.samples?.[name] ?? '')
      if (v && typeof v === 'object' && v.scriptName === name) return v as Ability
    } catch {
      /* 예시 없음 */
    }
    return { scriptName: name }
  }
  const start = (e: React.DragEvent, d: Drag) => {
    e.dataTransfer.setData(MIME, '1')
    e.dataTransfer.effectAllowed = 'copy'
    onDrag(d)
  }
  return (
    <aside className="bk-palette">
      <div className="bk-palhead">{T('블록')}</div>
      {groups.map(([g, ds]) => (
        <div key={g} className="bk-palgroup">
          <div className="bk-lbl">{g}</div>
          {ds.map((d) => (
            <div key={d.script + d.where} className={`bk-block k-${d.kind} pal`} draggable onDragStart={(e) => start(e, { add: newAbility(d), where: d.where })} onDragEnd={() => onDrag(null)}>
              <span className="bk-body">
                <span className="bk-when">{d.when}</span> {blockSummary(d)}
              </span>
            </div>
          ))}
        </div>
      ))}
      <div className="bk-palgroup">
        <div className="bk-lbl">{T('자주 쓰는 묶음')}</div>
        {RECIPES.map((r) => (
          <div key={r.script} className="bk-block k-mod pal" draggable onDragStart={(e) => start(e, { add: { scriptName: r.script }, where: r.where })} onDragEnd={() => onDrag(null)} title={T('넣은 뒤 숫자 · 버프를 고치세요')}>
            <span className="bk-body">
              <span className="bk-when">{r.where === 'coin' ? T('코인') : T('스킬')}</span> {r.name}
            </span>
          </div>
        ))}
      </div>
      <div className="bk-palgroup">
        <div className="bk-lbl">{T('직접 짜기 (Modular)')}</div>
        <div className="bk-block k-mod pal" draggable onDragStart={(e) => start(e, { add: { scriptName: 'Modular/TIMING:WhenUse/buff(Self,Charge,1,0,0)' }, where: 'skill' })} onDragEnd={() => onDrag(null)}>
          <span className="bk-body">
            <span className="bk-when">{T('스킬')}</span> {T('때 · 만약 · 하기 블록')}
          </span>
        </div>
        <div className="bk-block k-mod pal" draggable onDragStart={(e) => start(e, { add: { scriptName: 'Modular/TIMING:OnSucceedAttack/buff(Target,Sinking,1,0,0)' }, where: 'coin' })} onDragEnd={() => onDrag(null)}>
          <span className="bk-body">
            <span className="bk-when">{T('코인')}</span> {T('때 · 만약 · 하기 블록')}
          </span>
        </div>
      </div>
      <div className="bk-palgroup">
        <div className="bk-lbl">{T('다른 효과 (원작 스크립트 이름으로 찾기)')}</div>
        <input className="field" placeholder={T('예: Heal, Charge, Bleed')} value={q} onChange={(e) => setQ(e.target.value)} />
        {others.map((id) => (
          <div key={id} className="bk-block k-other pal" draggable onDragStart={(e) => start(e, { add: sample(id) })} onDragEnd={() => onDrag(null)} title={T('원작 {0}곳에서 씀', lookup?.ix.scriptN?.[id] ?? 0)}>
            <span className="bk-body mono">{id}</span>
          </div>
        ))}
      </div>
    </aside>
  )
}
