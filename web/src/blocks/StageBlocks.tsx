// 3단계 블록 화면: 전투 중 이벤트(custom_battle_events) · 빛의 묘목(dante-ability) · 인카운터(custom_encounters/<스테이지>/encounter.json, subchapterui.json).
// 전투 이벤트 규칙은 LetheHotEnums 0.9 BattleEvents.cs, 인카운터는 Lethe 문서 2.8·2.9 를 따른다.
import { T } from '../i18n'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { parseLoose } from '../importer'
import type { Lookup } from '../lethe'
import { useToast } from '../ui'
import { BuffPick, DeleteButton, Num, Pick, Prop, Seg, TextBox, useLocaleFile, useModEntries, type BlockProps } from './BlockEditor'

type O = Record<string, unknown>
const arr = <X,>(v: unknown): X[] => (Array.isArray(v) ? (v as X[]) : [])
type IdName = { id: string; name: string }
let seq = 0
const useDl = () => useState(() => `bk-st-${++seq}`)[0]

/** 이 모드의 custom_stories 스토리 id·제목 */
export function useModStories(mod: string) {
  const [out, setOut] = useState<IdName[]>([])
  useEffect(() => {
    let dead = false
    ;(async () => {
      const n = await api.treeSoft(`${mod}/custom_stories`).catch(() => null)
      const l: IdName[] = []
      for (const c of n?.children ?? []) {
        if (!c.dir) continue
        try {
          const m = parseLoose(await api.readIf(`${c.path}/meta.json`)) as O
          l.push({ id: String(m.id ?? c.name), name: `${m.id ?? c.name} ${m.title ?? ''}`.trim() })
        } catch {
          /* meta 없음 */
        }
      }
      if (!dead) setOut(l)
    })()
    return () => {
      dead = true
    }
  }, [mod])
  return out
}

/** 이 모드의 custom_maps 맵 이름 (!custom_<Name>) */
function useModMaps(mod: string) {
  const [out, setOut] = useState<string[]>([])
  useEffect(() => {
    let dead = false
    ;(async () => {
      const n = await api.treeSoft(`${mod}/custom_maps`).catch(() => null)
      const l: string[] = []
      for (const c of n?.children ?? []) {
        if (!c.dir) continue
        try {
          const m = parseLoose(await api.readIf(`${c.path}/map.json`)) as O
          const nm = String(m.Name ?? m.name ?? c.name)
          l.push(nm.startsWith('!') ? nm : `!custom_${nm}`)
        } catch {
          /* map.json 없음 */
        }
      }
      if (!dead) setOut(l)
    })()
    return () => {
      dead = true
    }
  }, [mod])
  return out
}

/** 적·환상체·보스 + 이 모드의 적 */
function useUnits(path: string, lookup: Lookup | null): IdName[] {
  const mine = useModEntries(path, 'enemy', 'enemyList')
  const abno = useModEntries(path, 'abnormality-unit', 'enemyList')
  const ix = lookup?.ix.kinds ?? {}
  const seen = new Set<string>()
  const out: IdName[] = []
  for (const e of [...mine, ...abno, ...(ix.enemy ?? []), ...(ix.abnormality ?? []), ...(ix.boss ?? [])]) {
    if (seen.has(e.id)) continue
    seen.add(e.id)
    out.push({ id: e.id, name: 'name' in e && e.name ? (e.name.startsWith(e.id) ? e.name : `${e.id} ${e.name}`) : e.id })
  }
  return out
}

/** 목록에서 고르거나 직접 적는 칸 */
export function Combo({ value, options, onChange, width = 10, num = false }: { value: unknown; options: IdName[]; onChange: (v: string | number) => void; width?: number; num?: boolean }) {
  const dl = useDl()
  const [s, setS] = useState(String(value ?? ''))
  useEffect(() => setS(String(value ?? '')), [value])
  const hit = options.find((o) => o.id === s)
  return (
    <span className="bk-buff">
      <input
        className="bk-text mono"
        list={dl}
        size={Math.max(width, s.length + 1)}
        value={s}
        onChange={(e) => {
          const v = e.target.value.split(' ')[0]
          setS(v)
          if (v === '') return
          if (num) {
            if (/^-?\d+$/.test(v)) onChange(Number(v))
          } else onChange(v)
        }}
      />
      {hit && hit.name !== hit.id && <span className="bk-buffname">{hit.name.replace(hit.id, '').trim()}</span>}
      <datalist id={dl}>
        {options.slice(0, 3000).map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </datalist>
    </span>
  )
}

// ── 전투 중 이벤트

const WHEN = [
  { id: 'hpBelow', name: T('체력이 % 이하') },
  { id: 'round', name: T('라운드') },
  { id: 'dead', name: T('적이 쓰러지면') },
  { id: 'waveEnd', name: T('웨이브 적 전멸') },
  { id: 'waveStart', name: T('웨이브 들어가기 전') },
]
const ENDS = [
  { id: '', name: T('계속 싸움') },
  { id: 'win', name: T('승리') },
  { id: 'nextWave', name: T('다음 웨이브로') },
]
const PLAYGROUND = 6006583

export function BattleEventBlocks({ data, update, lookup, path }: BlockProps) {
  const mod = path.split('/')[0]
  const stories = useModStories(mod)
  const units = useUnits(path, lookup)
  const encounters = useModEntriesEnc(mod)
  const events = arr<O>(data.events)
  const stages = Array.isArray(data.stage) ? (data.stage as unknown[]) : data.stage == null ? [] : [data.stage]
  const stageOpts: IdName[] = [{ id: String(PLAYGROUND), name: `${PLAYGROUND} ${T('시험 전투 (Playground)')}` }, ...encounters]
  const setStages = (l: unknown[]) => update((d) => (d.stage = l.length === 1 ? l[0] : l))
  const edit = (i: number, fn: (e: O) => void) =>
    update((d) => {
      const e = arr<O>(d.events)[i]
      if (e) fn(e)
    })
  const kindOf = (w: O) => WHEN.find((k) => k.id in w)?.id ?? ''
  return (
    <div className="bk-person">
      <div className="bk-toolbar">
        <span className="bk-title">{T('전투 이벤트 {0}개', events.length)}</span>
        <button
          className="btn small"
          onClick={() =>
            update((d) => {
              const l = (d.events = arr<O>(d.events))
              const last = l[l.length - 1]
              const unit = (last?.transform ?? (last?.when as O | undefined)?.unit ?? Number(units[0]?.id ?? 0)) as number
              l.push({ when: { hpBelow: 50, unit }, immortal: true, ...(stories[0] ? { story: stories[0].id } : {}) })
            })
          }
        >
          {T('+ 이벤트')}
        </button>
        <span className="faint">{T('라운드가 끝날 때마다 보고, 한 전투에 한 번씩 일어나요. LetheHotEnums 0.9 이상.')}</span>
      </div>
      <section className="bk-card">
        <div className="bk-props">
          <Prop label={T('이 이벤트가 나는 스테이지')}>
            {stages.map((s, i) => (
              <span key={i} className="bk-chip">
                <Combo value={s} options={stageOpts} num onChange={(v) => setStages(stages.map((x, j) => (j === i ? v : x)))} />
                <button className="bk-x" disabled={stages.length < 2} onClick={() => setStages(stages.filter((_, j) => j !== i))}>
                  ×
                </button>
              </span>
            ))}
            <button className="bk-plus" onClick={() => setStages([...stages, PLAYGROUND])}>
              +
            </button>
          </Prop>
        </div>
      </section>
      {events.map((e, i) => {
        const w = (e.when && typeof e.when === 'object' ? e.when : {}) as O
        const k = kindOf(w)
        const setWhen = (nw: O) => edit(i, (x) => (x.when = nw))
        return (
          <section key={i} className="bk-card bk-event">
            <div className="bk-block k-check">
              <span className="bk-body">
                <span className="bk-when">{T('언제')}</span>
                <Pick
                  value={k}
                  options={WHEN}
                  onChange={(nk) => {
                    const v = nk === 'hpBelow' ? 50 : nk === 'round' ? 3 : nk === 'dead' ? Number(w.unit ?? units[0]?.id ?? 0) : 1
                    const nw: O = { [nk]: v }
                    if (nk === 'hpBelow' && w.unit != null) nw.unit = w.unit
                    if (w.wave != null && nk !== 'waveEnd' && nk !== 'waveStart') nw.wave = w.wave
                    setWhen(nw)
                  }}
                />
                {k === 'hpBelow' && (
                  <>
                    <Combo value={w.unit ?? ''} options={units} num onChange={(v) => setWhen({ ...w, unit: v })} />
                    <span>{T('의 체력이')}</span>
                    <Num value={w.hpBelow} min={1} onChange={(v) => setWhen({ ...w, hpBelow: v })} />
                    <span>{T('% 이하가 되면')}</span>
                  </>
                )}
                {k === 'round' && (
                  <>
                    <Num value={w.round} min={1} onChange={(v) => setWhen({ ...w, round: v })} />
                    <span>{T('라운드가 끝나면')}</span>
                  </>
                )}
                {k === 'dead' && (
                  <>
                    <Combo value={w.dead} options={units} num onChange={(v) => setWhen({ ...w, dead: v })} />
                    <span>{T('이(가) 쓰러지면')}</span>
                  </>
                )}
                {(k === 'waveEnd' || k === 'waveStart') && (
                  <>
                    <Num value={w[k]} min={1} onChange={(v) => setWhen({ ...w, [k]: v })} />
                    <span>{k === 'waveEnd' ? T('웨이브 적을 다 쓰러뜨리면') : T('웨이브가 시작되기 전에')}</span>
                  </>
                )}
                {k !== 'waveEnd' && k !== 'waveStart' && (
                  <label className="bk-check" title={T('켜면 그 웨이브에서만')}>
                    <input type="checkbox" checked={w.wave != null} onChange={(ev) => setWhen(ev.target.checked ? { ...w, wave: 1 } : (({ wave: _, ...r }) => r)(w))} /> {T('웨이브')}
                    {w.wave != null && <Num value={w.wave} min={1} onChange={(v) => setWhen({ ...w, wave: v })} />}
                  </label>
                )}
              </span>
              <span className="bk-steptools">
                <button className="bk-x" title={T('위로')} disabled={i === 0} onClick={() => update((d) => arr<O>(d.events).splice(i - 1, 0, ...arr<O>(d.events).splice(i, 1)))}>
                  ↑
                </button>
                <button className="bk-x" title={T('블록 지우기')} onClick={() => update((d) => arr<O>(d.events).splice(i, 1))}>
                  ×
                </button>
              </span>
            </div>
            <div className="bk-acts">
              <div className="bk-act">
                <span className="bk-lbl">{T('스토리 틀기')}</span>
                <Combo value={e.story ?? ''} options={stories} width={14} onChange={(v) => edit(i, (x) => (x.story = String(v)))} />
                {e.story != null && e.story !== '' && (
                  <button className="bk-x" onClick={() => edit(i, (x) => delete x.story)}>
                    ×
                  </button>
                )}
              </div>
              <div className="bk-act">
                <span className="bk-lbl">{T('적을 이 유닛으로 바꾸기 (다음 페이즈)')}</span>
                <Combo value={e.transform ?? ''} options={units} num onChange={(v) => edit(i, (x) => (x.transform = v))} />
                {e.transform != null && (
                  <button className="bk-x" onClick={() => edit(i, (x) => delete x.transform)}>
                    ×
                  </button>
                )}
              </div>
              {k === 'hpBelow' && (
                <label className="bk-check bk-act" title={T('체력 1 에서 버텨서, 한 방에 넘겨도 페이즈 연출이 나와요')}>
                  <input type="checkbox" checked={e.immortal === true} onChange={(ev) => edit(i, (x) => (ev.target.checked ? (x.immortal = true) : delete x.immortal))} /> {T('이 이벤트 전에는 안 죽음')}
                </label>
              )}
              <div className="bk-act">
                <span className="bk-lbl">{T('그다음')}</span>
                <Seg value={String(e.end ?? '')} options={ENDS} onChange={(v) => edit(i, (x) => (v ? (x.end = v) : delete x.end))} />
              </div>
            </div>
          </section>
        )
      })}
      {!events.length && <div className="bk-note">{T('이벤트가 없어요. [+ 이벤트] 로 시작하세요.')}</div>}
    </div>
  )
}

/** 이 모드의 custom_encounters 스테이지 id */
export function useModEntriesEnc(mod: string) {
  const [out, setOut] = useState<IdName[]>([])
  useEffect(() => {
    let dead = false
    ;(async () => {
      const n = await api.treeSoft(`${mod}/custom_encounters`).catch(() => null)
      const l: IdName[] = []
      for (const c of n?.children ?? []) {
        if (!c.dir) continue
        try {
          const m = parseLoose(await api.readIf(`${c.path}/encounter.json`)) as O
          if (m.id != null) l.push({ id: String(m.id), name: `${m.id} ${c.name}` })
        } catch {
          /* encounter.json 없음 */
        }
      }
      if (!dead) setOut(l)
    })()
    return () => {
      dead = true
    }
  }, [mod])
  return out
}

// ── 빛의 묘목 (단테 능력)

const SEPIRAS = ['HOKMA', 'BINAH', 'CHESED', 'GEBURA', 'TIPHERETH'].map((id) => ({ id, name: id }))
const DANTE_TARGETS = [
  { id: 'ally', name: T('아군 전부') },
  { id: 'enemy', name: T('적 전부') },
  { id: 'all', name: T('모두') },
  { id: 'select', name: T('고른 인격 하나') },
]
const DANTE_EFFECTS = [
  { id: 'LetheBuff', name: T('버프 주기') },
  { id: 'LetheHp', name: T('체력 회복') },
  { id: 'LetheSp', name: T('정신력 회복') },
  { id: 'ReduceEnemySpeed', name: T('적 속도 낮추기 (원작)') },
  { id: 'CanEquipEgoSkillWithoutResource', name: T('자원 없이 E.G.O (원작)') },
  { id: 'SkillLevelFromUnitAverageSetter', name: T('스킬 레벨 평균 맞추기 (원작)') },
  { id: 'ReinforceOnePersonality', name: T('인격 하나 강화 (원작)') },
  { id: 'ForceCoinResult', name: T('코인 결과 정하기 (원작)') },
]

export function DanteBlocks({ data, update, lookup, path, onFilesChanged }: BlockProps) {
  const toast = useToast()
  const list = arr<O>(data.list)
  const text = useLocaleFile(path, 'dante-ability', 'danteAbilityList')
  const edit = (i: number, fn: (a: O) => void) => update((d) => fn(arr<O>(d.list)[i]))
  const saveText = async () => {
    try {
      const p = await text.save(
        list.map((x) => x.id),
        () => ({ rawDesc: '', desc: '' }),
      )
      onFilesChanged(p)
      toast(T('글을 저장했어요: {0}', p[0].split('/').slice(-3).join('/')), 'ok')
    } catch (e) {
      toast(T('글 저장 실패: {0}', String((e as Error).message ?? e)), 'err')
    }
  }
  return (
    <div className="bk-person">
      <div className="bk-toolbar">
        <span className="bk-title">{T('빛의 묘목 {0}개', list.length)}</span>
        <button
          className="btn small"
          onClick={() =>
            update((d) => {
              const l = (d.list = arr<O>(d.list))
              const max = Math.max(99000, ...l.map((x) => Number(x.id) || 0))
              l.push({ id: max + 1, sepira: 'GEBURA', name: 'IRA', limit: 1, deactivateList: [], unlockCondition: { unlockCode: 107 }, abilityList: [{ scriptName: 'LetheHp', value: 30, buffData: { target: 'ally' } }] })
            })
          }
        >
          {T('+ 새 능력')}
        </button>
        <span className="faint">{T('세피라마다 원작 능력 자리 하나를 대신해요. 쓰려면 Lethe 로그인이 필요해요.')}</span>
        <span className="grow" />
        <button className={`btn small${text.dirty ? ' primary' : ''}`} onClick={saveText}>
          {T('글 저장')}
        </button>
      </div>
      {list.map((a, i) => (
        <section key={i} className="bk-card">
          <header>
            <span className="bk-id mono">{String(a.id)}</span>
            <input className="bk-name" placeholder={T('한 줄 설명')} value={text.get(a.id, 'rawDesc')} onChange={(e) => text.set(a.id, 'rawDesc', e.target.value)} />
            <span className="grow" />
            <Prop label="ID">
              <Num value={a.id} width={6} onChange={(v) => edit(i, (x) => (x.id = v))} />
            </Prop>
            <DeleteButton label={T('지우기')} onDelete={() => update((d) => arr<O>(d.list).splice(i, 1))} />
          </header>
          <TextBox placeholder={T('자세한 효과 (- 로 시작하는 줄)')} value={text.get(a.id, 'desc')} onChange={(v) => text.set(a.id, 'desc', v)} />
          <div className="bk-props">
            <Prop label={T('세피라')}>
              <Seg value={a.sepira} options={SEPIRAS} onChange={(v) => edit(i, (x) => (x.sepira = v))} />
            </Prop>
            <Prop label={T('하루 횟수')}>
              <Num value={a.limit ?? 1} min={1} onChange={(v) => edit(i, (x) => (x.limit = v))} />
            </Prop>
            <Prop label={T('이름 그림 (원작 이름)')}>
              <input className="bk-text mono" size={8} value={String(a.name ?? '')} onChange={(e) => edit(i, (x) => (x.name = e.target.value))} />
            </Prop>
            <Prop label={T('해금 코드')}>
              <Num value={(a.unlockCondition as O | undefined)?.unlockCode ?? 0} onChange={(v) => edit(i, (x) => (x.unlockCondition = { ...((x.unlockCondition as O) ?? {}), unlockCode: v }))} />
            </Prop>
          </div>
          <div className="bk-zone">
            <div className="bk-zonelabel">{T('효과')}</div>
            {arr<O>(a.abilityList).map((ab, ai) => {
              const bd = ((ab.buffData as O) ?? {}) as O
              const setAb = (fn: (x: O) => void) => edit(i, (x) => fn(arr<O>(x.abilityList)[ai]))
              const putB = (k: string, v: unknown) => setAb((x) => (x.buffData = { ...((x.buffData as O) ?? {}), [k]: v }))
              const s = String(ab.scriptName ?? '')
              return (
                <div key={ai} className={`bk-block ${s === 'LetheBuff' ? 'k-give' : s.startsWith('Lethe') ? 'k-check' : 'k-other'}`}>
                  <span className="bk-body">
                    <Pick
                      value={s}
                      options={DANTE_EFFECTS}
                      onChange={(v) =>
                        setAb((x) => {
                          x.scriptName = v
                          if (v === 'LetheBuff') x.buffData = { buffKeyword: 'Protection', target: bd.target ?? 'ally', stack: 3, turn: 0, activeRound: 0 }
                          if (v === 'LetheHp' || v === 'LetheSp') {
                            x.value = x.value ?? 20
                            x.buffData = { target: bd.target ?? 'ally' }
                          }
                        })
                      }
                    />
                    {(s === 'LetheBuff' || s === 'LetheHp' || s === 'LetheSp') && (
                      <>
                        <Pick value={bd.target ?? 'ally'} options={DANTE_TARGETS} onChange={(v) => putB('target', v)} />
                        <span>{T('에게')}</span>
                      </>
                    )}
                    {s === 'LetheBuff' && (
                      <>
                        <BuffPick value={bd.buffKeyword} lookup={lookup} onChange={(v) => putB('buffKeyword', v)} />
                        <span className="bk-lbl">{T('위력')}</span>
                        <Num value={bd.stack} onChange={(v) => putB('stack', v)} />
                        <span className="bk-lbl">{T('횟수')}</span>
                        <Num value={bd.turn} onChange={(v) => putB('turn', v)} />
                      </>
                    )}
                    {(s === 'LetheHp' || s === 'LetheSp' || (!s.startsWith('Lethe') && 'value' in ab)) && (
                      <>
                        <span className="bk-lbl">{T('양')}</span>
                        <Num value={ab.value} onChange={(v) => setAb((x) => (x.value = v))} />
                      </>
                    )}
                  </span>
                  <button className="bk-x" title={T('블록 지우기')} onClick={() => edit(i, (x) => arr<O>(x.abilityList).splice(ai, 1))}>
                    ×
                  </button>
                </div>
              )
            })}
            <div className="bk-zonefoot">
              <span className="grow" />
              <button className="bk-plus" onClick={() => edit(i, (x) => (x.abilityList = [...arr<O>(x.abilityList), { scriptName: 'LetheBuff', buffData: { buffKeyword: 'Protection', target: 'ally', stack: 3, turn: 0, activeRound: 0 } }]))}>
                {T('+ 효과')}
              </button>
            </div>
          </div>
        </section>
      ))}
      {!list.length && <div className="bk-note">{T('능력이 없어요. [+ 새 능력] 으로 시작하세요.')}</div>}
    </div>
  )
}

// ── 인카운터 (custom_encounters/<스테이지>/encounter.json)

const UNIT_ROW = (id: number): O => ({ unitID: id, unitLevel: 40, unitCount: 1, unitSyncLevel: 4 })

export function EncounterBlocks({ data, update, lookup, path, onFilesChanged }: BlockProps) {
  const toast = useToast()
  const mod = path.split('/')[0]
  const units = useUnits(path, lookup)
  const stories = useModStories(mod)
  const myMaps = useModMaps(mod)
  const maps: IdName[] = [...myMaps, ...(lookup?.ix.enums.mapName ?? [])].map((m) => ({ id: m, name: m }))
  const bgms: IdName[] = (lookup?.ix.enums.bgmList ?? []).map((m) => ({ id: m, name: m }))
  const waves = arr<O>(data.waveList)
  const story = (data.story && typeof data.story === 'object' ? data.story : {}) as O
  const editWave = (w: number, fn: (x: O) => void) => update((d) => fn(arr<O>(d.waveList)[w]))
  // 폴더 이름이 같은 전투 이벤트 파일 + 그 파일의 stage 가 이 인카운터 ID 를 가리키는지
  const [eventsFile, setEventsFile] = useState<{ path: string; stages: string[] } | null>(null)
  const folder = path.split('/').slice(-2, -1)[0]
  const evPath = `${mod}/custom_battle_events/${folder}.json`
  useEffect(() => {
    let dead = false
    api
      .readIf(evPath)
      .then((t) => {
        const st = (parseLoose(t) as O).stage
        if (!dead) setEventsFile({ path: evPath, stages: (Array.isArray(st) ? st : [st]).map(String) })
      })
      .catch(() => !dead && setEventsFile(null))
    return () => {
      dead = true
    }
  }, [evPath])

  const storyList = (k: 'enter' | 'exit', label: string) => (
    <Prop label={label}>
      {arr<unknown>(story[k]).map((s, i) => (
        <span key={i} className="bk-chip">
          <Combo value={s} options={stories} onChange={(v) => update((d) => ((d.story as O)[k] = arr<unknown>((d.story as O)[k]).map((x, j) => (j === i ? v : x))))} />
          <button className="bk-x" onClick={() => update((d) => arr<unknown>((d.story as O)[k]).splice(i, 1))}>
            ×
          </button>
        </span>
      ))}
      <button
        className="bk-plus"
        onClick={() =>
          update((d) => {
            const st = (d.story = (d.story && typeof d.story === 'object' ? d.story : { enter: [], exit: [], others: [] }) as O)
            st[k] = [...arr<unknown>(st[k]), stories[0]?.id ?? '']
          })
        }
      >
        +
      </button>
    </Prop>
  )

  const unitRows = (w: number, key: 'unitList' | 'subUnitList') =>
    arr<O>(waves[w][key]).map((u, ui) => {
      const put = (k: string, v: unknown) => editWave(w, (x) => (arr<O>(x[key])[ui][k] = v))
      return (
        <div key={ui} className="bk-block k-other">
          <span className="bk-body">
            <Combo value={u.unitID} options={units} num onChange={(v) => put('unitID', v)} />
            <span className="bk-lbl">{T('레벨')}</span>
            <Num value={u.unitLevel} min={1} onChange={(v) => put('unitLevel', v)} />
            <span className="bk-lbl">{T('수')}</span>
            <Num value={u.unitCount ?? 1} min={1} onChange={(v) => put('unitCount', v)} />
            <span className="bk-lbl">{T('동기화')}</span>
            <Num value={u.unitSyncLevel ?? 4} min={1} onChange={(v) => put('unitSyncLevel', v)} />
          </span>
          <button className="bk-x" title={T('블록 지우기')} onClick={() => editWave(w, (x) => arr<O>(x[key]).splice(ui, 1))}>
            ×
          </button>
        </div>
      )
    })

  return (
    <div className="bk-person">
      <div className="bk-toolbar">
        <span className="bk-title">{T('인카운터')}</span>
        <span className="faint">{T('같은 폴더의 subchapterui.json 이 있으면 챕터 화면에 스테이지로 보여요.')}</span>
        <span className="grow" />
        {eventsFile ? (
          <span className={eventsFile.stages.includes(String(data.id)) ? 'faint' : 'bk-warn'}>
            {eventsFile.stages.includes(String(data.id)) ? T('전투 이벤트 연결됨:') : T('전투 이벤트 파일의 stage({0})가 이 스테이지 ID({1})와 달라서 안 붙어요:', eventsFile.stages.join(', '), String(data.id))}{' '}
            <span className="mono">{eventsFile.path}</span>
          </span>
        ) : (
          <button
            className="btn small"
            onClick={async () => {
              await api.write(evPath, JSON.stringify({ stage: data.id ?? 0, events: [] }, null, 2) + '\n')
              setEventsFile({ path: evPath, stages: [String(data.id ?? 0)] })
              onFilesChanged([evPath])
              toast(T('만들었어요: {0}', evPath), 'ok')
            }}
          >
            {T('이 스테이지 전투 이벤트 만들기')}
          </button>
        )}
      </div>
      <section className="bk-card">
        <div className="bk-props">
          <Prop label={T('스테이지 ID')}>
            <Num value={data.id} width={7} onChange={(v) => update((d) => (d.id = v))} />
          </Prop>
          <Prop label={T('스테이지 레벨')}>
            <Num value={data.stageLevel ?? 40} min={1} onChange={(v) => update((d) => (d.stageLevel = v))} />
          </Prop>
          <Prop label={T('권장 레벨')}>
            <Num value={data.recommendedLevel ?? data.stageLevel ?? 40} min={1} onChange={(v) => update((d) => (d.recommendedLevel = v))} />
          </Prop>
          <Prop label={T('턴 제한')}>
            <Num value={data.turnLimit ?? 99} min={1} onChange={(v) => update((d) => (d.turnLimit = v))} />
          </Prop>
          <Prop label={T('최대 출전')}>
            <Num value={(data.participantInfo as O | undefined)?.max ?? 5} min={1} onChange={(v) => update((d) => (d.participantInfo = { min: 1, mustIncludeIdList: [], ...((d.participantInfo as O) ?? {}), max: v }))} />
          </Prop>
        </div>
        <div className="bk-props">
          {storyList('enter', T('시작 전 스토리'))}
          {storyList('exit', T('이긴 뒤 스토리'))}
        </div>
      </section>
      {waves.map((wv, w) => {
        const mi = (wv.battleMapInfo ?? {}) as O
        const bgm = arr<string>(wv.bgmList)
        return (
          <section key={w} className="bk-card">
            <header>
              <span className="bk-title">{T('웨이브 {0}', w + 1)}</span>
              <span className="grow" />
              {waves.length > 1 && <DeleteButton label={T('웨이브 지우기')} onDelete={() => update((d) => arr<O>(d.waveList).splice(w, 1))} />}
            </header>
            <div className="bk-props">
              <Prop label={T('맵')}>
                <Combo value={mi.mapName ?? ''} options={maps} width={18} onChange={(v) => editWave(w, (x) => (x.battleMapInfo = { mapSize: -1.0, ...((x.battleMapInfo as O) ?? {}), mapName: v }))} />
              </Prop>
              <Prop label={T('음악 (이길 때 · 질 때)')}>
                <Combo value={bgm[0] ?? ''} options={bgms} width={14} onChange={(v) => editWave(w, (x) => (x.bgmList = [v, ...arr<string>(x.bgmList).slice(1)]))} />
                <Combo value={bgm[1] ?? ''} options={bgms} width={14} onChange={(v) => editWave(w, (x) => (x.bgmList = [arr<string>(x.bgmList)[0] ?? v, v]))} />
              </Prop>
              <Prop label={T('아군 자리')}>
                <Num value={wv.allyPositionID ?? 1} onChange={(v) => editWave(w, (x) => (x.allyPositionID = v))} />
              </Prop>
              <Prop label={T('적 자리')}>
                <Num value={wv.enemyPositionID ?? 2} onChange={(v) => editWave(w, (x) => (x.enemyPositionID = v))} />
              </Prop>
            </div>
            <div className="bk-zone">
              <div className="bk-zonelabel">{T('나오는 적')}</div>
              {unitRows(w, 'unitList')}
              <div className="bk-zonefoot">
                <span className="grow" />
                <button className="bk-plus" onClick={() => editWave(w, (x) => (x.unitList = [...arr<O>(x.unitList), UNIT_ROW(Number(units[0]?.id ?? 0))]))}>
                  {T('+ 적')}
                </button>
              </div>
            </div>
            <div className="bk-zone">
              <div className="bk-zonelabel">{T('예비 적 (누가 쓰러지면 차례로 들어옴 · 첫 웨이브에서만)')}</div>
              {unitRows(w, 'subUnitList')}
              <div className="bk-zonefoot">
                <span className="grow" />
                <button className="bk-plus" onClick={() => editWave(w, (x) => (x.subUnitList = [...arr<O>(x.subUnitList), UNIT_ROW(Number(units[0]?.id ?? 0))]))}>
                  {T('+ 예비 적')}
                </button>
              </div>
            </div>
          </section>
        )
      })}
      <button
        className="bk-addcoin"
        onClick={() =>
          update((d) => {
            const l = (d.waveList = arr<O>(d.waveList))
            const last = l[l.length - 1]
            l.push(last ? { ...structuredClone(last), unitList: [], subUnitList: [] } : { allyPositionID: 1, enemyPositionID: 2, battleMapInfo: { mapName: '', mapSize: -1.0 }, bgmList: [], unitList: [], subUnitList: [] })
          })
        }
      >
        {T('+ 웨이브')}
      </button>
    </div>
  )
}

/** subchapterui.json: 챕터 화면에 스테이지 칸 띄우기 */
export function SubchapterBlocks({ data, update, path, onFilesChanged }: BlockProps) {
  const toast = useToast()
  const mod = path.split('/')[0]
  const ui = (data.uiConfig ?? {}) as O
  const putUi = (k: string, v: unknown) => update((d) => (d.uiConfig = { ...((d.uiConfig as O) ?? {}), [k]: v }))
  const node = String(data.nodeId ?? data.subchapterId ?? '')
  // 제목: custom_limbus_locale/<언어>/stageNodeText.json {"<nodeId>": {"title": …}} (Lethe 문서 2.9)
  const titlePaths = ['KR', 'EN'].map((l) => `${mod}/custom_limbus_locale/${l}/stageNodeText.json`)
  const [title, setTitle] = useState('')
  useEffect(() => {
    api
      .readIf(titlePaths[0])
      .then((t) => setTitle(String(((parseLoose(t) as O)[node] as O | undefined)?.title ?? '')))
      .catch(() => setTitle(''))
  }, [node])
  const saveTitle = async () => {
    for (const p of titlePaths) {
      const cur = (await api
        .readIf(p)
        .then((t) => parseLoose(t) as O)
        .catch(() => ({}))) as O
      cur[node] = { ...((cur[node] as O) ?? {}), title }
      await api.write(p, JSON.stringify(cur, null, 2) + '\n')
    }
    onFilesChanged(titlePaths)
    toast(T('글을 저장했어요: {0}', 'stageNodeText'), 'ok')
  }
  return (
    <div className="bk-person">
      <section className="bk-card">
        <header>
          <span className="bk-title">{T('챕터 화면 칸')}</span>
          <input className="bk-name" placeholder={T('스테이지 제목')} value={title} onChange={(e) => setTitle(e.target.value)} />
          <span className="grow" />
          <button className="btn small primary" onClick={saveTitle}>
            {T('글 저장')}
          </button>
        </header>
        <div className="bk-props">
          <Prop label={T('챕터')}>
            <Num value={data.chapterId ?? 2} min={1} onChange={(v) => update((d) => (d.chapterId = v))} />
          </Prop>
          <Prop label={T('칸 ID (겹치지 않게)')}>
            <Num value={data.subchapterId} width={6} onChange={(v) => update((d) => ((d.subchapterId = v), (d.nodeId = v)))} />
          </Prop>
          <Prop label={T('왼쪽 위 글자')}>
            <input className="bk-text" size={6} value={String(ui.customChapterText ?? '')} onChange={(e) => putUi('customChapterText', e.target.value)} />
          </Prop>
          <Prop label={T('시간대 글')}>
            <input className="bk-text" size={12} value={String(ui.timeLine ?? '')} onChange={(e) => putUi('timeLine', e.target.value)} />
          </Prop>
          <Prop label={T('그림 (원작 삽화 ID)')}>
            <input className="bk-text mono" size={14} value={String(ui.illustId ?? '')} placeholder="story-id_E041X" onChange={(e) => putUi('illustId', e.target.value)} />
          </Prop>
          <Prop label={T('종류')}>
            <Seg value={ui.chapterTagIconType ?? 'BATTLE'} options={[{ id: 'BATTLE', name: T('전투') }, { id: 'STORY', name: T('스토리') }]} onChange={(v) => putUi('chapterTagIconType', v)} />
          </Prop>
        </div>
      </section>
    </div>
  )
}
