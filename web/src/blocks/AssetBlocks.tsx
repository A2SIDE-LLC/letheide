// 4단계 블록 화면: 캐릭터 이펙트 소품(CharacterVFX.json)·연출(flair.json)·유니티 파티클(vfx/*.particle.json)·
// 맵(custom_maps/<폴더>/map.json)·챕터(custom_chapters/<폴더>/chapter.json, meta.json)·글 파일(custom_limbus_locale).
// 형식은 server/mcp.go guide topic=vfx·story 와 plugins/MotionsFlair 주석이 기준.
import { T } from '../i18n'
import { useEffect, useState, type ReactNode } from 'react'
import { api, type FileNode } from '../api'
import { MOTION_NAMES } from '../lethe'
import { BuffPick, DeleteButton, Num, Pick, Prop, Seg, TextBox, type BlockProps } from './BlockEditor'
import { Combo, useModEntriesEnc, useModStories } from './StageBlocks'

type O = Record<string, unknown>
const arr = <X,>(v: unknown): X[] => (Array.isArray(v) ? (v as X[]) : [])
const obj = (v: unknown): O => (v && typeof v === 'object' && !Array.isArray(v) ? (v as O) : {})
const dirOf = (p: string) => p.replace(/\/[^/]+$/, '')
const MOTIONS = MOTION_NAMES.map((m) => ({ id: m, name: m }))

/** root 아래 모든 파일 경로 (root 기준 상대) */
function useFiles(root: string) {
  const [out, setOut] = useState<string[]>([])
  useEffect(() => {
    let dead = false
    api
      .treeSoft(root)
      .then((n) => {
        const l: string[] = []
        const walk = (x: FileNode) => {
          if (!x.dir) l.push(x.path.slice(root.length + 1))
          x.children?.forEach(walk)
        }
        walk(n)
        if (!dead) setOut(l.sort())
      })
      .catch(() => {})
    return () => {
      dead = true
    }
  }, [root])
  return out
}

/** [x y z] 세 칸 */
function Vec({ value, onChange, step = 0.1, def = [0, 0, 0] }: { value: unknown; onChange: (v: number[]) => void; step?: number; def?: number[] }) {
  const v = arr<number>(value).length === 3 ? arr<number>(value) : def
  return (
    <span className="bk-vec">
      {['x', 'y', 'z'].map((k, i) => (
        <label key={k}>
          <span className="bk-lbl">{k}</span>
          <Num value={v[i]} step={step} onChange={(n) => onChange(v.map((o, j) => (j === i ? n : o)))} />
        </label>
      ))}
    </span>
  )
}

function Color({ value, onChange }: { value: unknown; onChange: (v: string) => void }) {
  const v = /^#[0-9a-f]{6}$/i.test(String(value ?? '')) ? String(value) : '#ffffff'
  return <input type="color" className="bk-color" value={v} onChange={(e) => onChange(e.target.value)} />
}

/** 이 키가 있으면 칸을 보여 주는 켜기·끄기 */
function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }) {
  return (
    <label className="bk-toggle">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  )
}

const COINS = [{ id: '-1', name: T('아무 코인') }, ...[0, 1, 2, 3, 4, 5].map((n) => ({ id: String(n), name: T('코인 {0}', n + 1) }))]

/** "S3 의 코인 n 의 비율 at" 시점 칸 — 소품 동작·연출 신호·무기 소품이 같이 씀. coin 안 적으면 -1 = 아무 코인 */
function When({ x, set, at = true }: { x: O; set: (k: string, v: unknown) => void; at?: boolean }) {
  return (
    <>
      <Pick value={x.motion ?? ''} options={MOTIONS} onChange={(v) => set('motion', v)} title={T('모션')} />
      <Pick value={String(x.coin ?? -1)} options={COINS} onChange={(v) => set('coin', Number(v))} />
      {at && (
        <>
          <span className="bk-lbl">{T('진행')}</span>
          <Num value={x.at ?? 0} step={0.05} width={5} min={0} onChange={(v) => set('at', v)} title={T('코인 길이에 대한 비율 (0~1)')} />
        </>
      )}
    </>
  )
}

function Row({ kind, children, onUp, onRemove }: { kind: string; children: ReactNode; onUp?: () => void; onRemove: () => void }) {
  return (
    <div className={`bk-block ${kind}`}>
      <span className="bk-body">{children}</span>
      {onUp && (
        <button className="bk-x" title={T('위로')} onClick={onUp}>
          ↑
        </button>
      )}
      <button className="bk-x" title={T('빼기')} onClick={onRemove}>
        ×
      </button>
    </div>
  )
}

const up = <X,>(l: X[], i: number) => {
  if (i > 0) [l[i - 1], l[i]] = [l[i], l[i - 1]]
}

// ── 캐릭터 이펙트 소품 (CharacterVFX.json) — 읽는 쪽은 motions.dll (PropEntry·PropAction 기본값과 맞춤)

const ANCHORS = [
  { id: 'unit', name: T('캐릭터 둘레') },
  { id: 'world', name: T('장소에 띄우기') },
  { id: 'target', name: T('버프 붙은 적 둘레') },
]
const DO = [
  { id: 'strike', name: T('날아가기') },
  { id: 'plant', name: T('그 자리에') },
]
const TO = [
  { id: 'self', name: T('나') },
  { id: 'enemy', name: T('상대') },
]
/** 날아간 뒤: returnAt(되돌아오는 비율) 과 park(남기) 는 같이 못 씀 */
const ENDS = [
  { id: '', name: T('도착하면 사라짐') },
  { id: 'return', name: T('되돌아옴') },
  { id: 'ring', name: T('남기: 둘레를 돎 (ring)') },
  { id: 'hold', name: T('남기: 그 자리 (hold)') },
  { id: 'stack', name: T('남기: 쌓기 (stack)') },
]
const endOf = (a: O) => (a.park ? String(a.park) : Number(a.returnAt ?? -1) >= 0 ? 'return' : '')
const noFrames = (f: string) => !/^(motions|vfx)\//.test(f) && !/\/_src(\/|$)/.test(f)

export function VfxBlocks({ data, update, lookup, path }: BlockProps) {
  const root = dirOf(path)
  const files = useFiles(root)
  const folders = [...new Set(files.filter((f) => /\.png$/i.test(f) && f.includes('/')).map(dirOf))].filter(noFrames).map((f) => ({ id: f, name: f }))
  const prefabs = files.filter((f) => /^vfx\/[^/]+\.particle\.json$/.test(f)).map((f) => f.slice(4, -14)).map((f) => ({ id: f, name: f }))
  const props = arr<O>(data.props)
  const edit = (i: number, fn: (p: O) => void) => update((d) => fn(arr<O>(d.props)[i]))
  const act = (i: number, ai: number, k: string, v: unknown) => edit(i, (p) => (arr<O>(p.actions)[ai][k] = v))
  const plant = (): O => ({ do: 'plant', motion: 'S1', coin: 0, at: 0.3, to: 'enemy', pos: [0, 1, 0] })
  const strike = (): O => ({ do: 'strike', motion: 'S1', coin: 0, start: 0.1, arrive: 0.4, to: 'enemy' })

  return (
    <div className="bk-person">
      <div className="bk-toolbar">
        <span className="bk-title">{T('이펙트 소품 {0}개', props.length)}</span>
        <button className="btn small" onClick={() => update((d) => (d.props = [...arr<O>(d.props), { folder: folders[0]?.id ?? 'fx/slash', anchor: 'world', scale: 1, actions: [plant()] }]))}>
          {T('+ 그림 프레임 소품')}
        </button>
        <button className="btn small" onClick={() => update((d) => (d.props = [...arr<O>(d.props), { prefab: prefabs[0]?.id ?? '', anchor: 'world', scale: 1, actions: [plant()] }]))}>
          {T('+ 파티클 소품')}
        </button>
        <span className="faint">{T('그림 프레임 = 폴더 안 PNG 를 초당 12장으로 재생. 파티클 = vfx/<이름>.particle.json 을 빌드한 것.')}</span>
      </div>
      {props.map((p, i) => {
        const isPrefab = 'prefab' in p
        const anchor = String(p.anchor || 'unit')
        const world = anchor === 'world'
        const set = (k: string, v: unknown) => edit(i, (x) => (x[k] = v))
        const acts = arr<O>(p.actions)
        return (
          <section key={i} className="bk-card">
            <header>
              <span className="bk-id">{isPrefab ? T('파티클') : T('그림 프레임')}</span>
              {isPrefab ? <Combo value={p.prefab} options={prefabs} onChange={(v) => set('prefab', v)} /> : <Combo value={p.folder} options={folders} onChange={(v) => set('folder', v)} width={14} />}
              <span className="grow" />
              <DeleteButton label={T('소품 지우기')} onDelete={() => update((d) => arr<O>(d.props).splice(i, 1))} />
            </header>
            <div className="bk-props">
              <Prop label={T('어디에')}>
                <Seg
                  value={anchor}
                  options={ANCHORS}
                  onChange={(v) =>
                    edit(i, (x) => {
                      x.anchor = v
                      // 장소 소품은 날아가기를 못 씀 → 그 자리에로
                      if (v === 'world') for (const a of arr<O>(x.actions)) a.do = 'plant'
                    })
                  }
                />
              </Prop>
              <Prop label={T('크기')}>
                <Num value={p.scale ?? 1} step={0.1} min={0} onChange={(v) => set('scale', v)} />
              </Prop>
              <Prop label={T('정렬 순서')}>
                <Num value={p.order ?? 0} onChange={(v) => set('order', v)} />
              </Prop>
            </div>
            {anchor === 'target' && (
              <div className="bk-props">
                <Prop label={T('이 버프가')}>
                  <BuffPick value={p.keyword} lookup={lookup} onChange={(v) => set('keyword', v)} />
                </Prop>
                <Prop label={T('몇 개 이상이면')}>
                  <Num value={p.stackThres ?? 0} min={0} onChange={(v) => set('stackThres', v)} />
                </Prop>
                <Prop label={T('최대 개수')}>
                  <Num value={p.maxCount ?? 16} min={1} onChange={(v) => set('maxCount', v)} />
                </Prop>
              </div>
            )}
            {anchor === 'unit' && (
              <div className="bk-props">
                <Prop label={T('개수')}>
                  <Num value={p.count ?? 1} min={1} onChange={(v) => set('count', v)} />
                </Prop>
                <Prop label={T('버프가 있을 때만')}>
                  <BuffPick value={p.keyword} lookup={lookup} onChange={(v) => set('keyword', v)} />
                </Prop>
              </div>
            )}
            {!world && (
              <div className="bk-props">
                <Prop label={T('위치')}>
                  <Vec value={p.pos} onChange={(v) => set('pos', v)} />
                </Prop>
                <Prop label={T('반지름')}>
                  <Num value={p.radius ?? 0} step={0.1} onChange={(v) => set('radius', v)} />
                </Prop>
                <Prop label={T('도는 속도')}>
                  <Num value={p.speed ?? 0} step={5} onChange={(v) => set('speed', v)} />
                </Prop>
                <Prop label={T('출렁임')}>
                  <Num value={p.bob ?? 0} step={0.02} width={5} onChange={(v) => set('bob', v)} />
                </Prop>
                <Prop label={T('출렁임 주기(초)')}>
                  <Num value={p.bobPeriod ?? 0} step={0.1} onChange={(v) => set('bobPeriod', v)} title={T('0 이면 안 출렁여요')} />
                </Prop>
                <Toggle on={p.face === true} label={T('상대 쪽 보기')} onChange={(v) => set('face', v)} />
              </div>
            )}
            {anchor === 'target' ? (
              !!acts.length && (
                <div className="bk-note warn">
                  {T('버프 붙은 적 둘레 소품은 순간을 가질 수 없어요 — 이대로면 게임이 이 소품을 통째로 건너뛰어요.')}{' '}
                  <button className="btn small" onClick={() => edit(i, (x) => delete x.actions)}>
                    {T('순간 지우기')}
                  </button>
                </div>
              )
            ) : (
              <div className="bk-group">
                <span className="bk-lbl">{T('언제 띄울지 (스킬 모션의 한 순간)')}</span>
                {acts.map((a, ai) => {
                  const kind = String(a.do ?? 'strike')
                  const end = endOf(a)
                  return (
                    <Row key={ai} kind={kind === 'strike' ? 'k-lose' : 'k-give'} onUp={ai ? () => edit(i, (x) => up(arr<O>(x.actions), ai)) : undefined} onRemove={() => edit(i, (x) => arr<O>(x.actions).splice(ai, 1))}>
                      <When x={a} set={(k, v) => act(i, ai, k, v)} at={kind !== 'strike'} />
                      <span className="bk-lbl">{T('에')}</span>
                      <Seg value={a.to ?? 'enemy'} options={TO} onChange={(v) => act(i, ai, 'to', v)} />
                      {world ? (
                        kind !== 'plant' ? (
                          <button className="btn small" onClick={() => act(i, ai, 'do', 'plant')}>
                            {T('장소 소품은 날아가기를 못 써요 — [그 자리에]로 바꾸기')}
                          </button>
                        ) : (
                          <span className="bk-when">{T('그 자리에')}</span>
                        )
                      ) : (
                        <Seg value={kind} options={DO} onChange={(v) => edit(i, (x) => Object.assign(arr<O>(x.actions)[ai], v === 'strike' ? { do: v, start: a.start ?? a.at ?? 0, arrive: a.arrive ?? 0.4 } : { do: v, at: a.at ?? a.start ?? 0 }))} />
                      )}
                      {kind === 'plant' && (
                        <>
                          <span className="bk-lbl">{T('위치')}</span>
                          <Vec value={a.pos} onChange={(v) => act(i, ai, 'pos', v)} />
                        </>
                      )}
                      {kind === 'strike' && !world && (
                        <>
                          <span className="bk-lbl">{T('출발')}</span>
                          <Num value={a.start ?? 0} step={0.05} width={5} onChange={(v) => act(i, ai, 'start', v)} />
                          <span className="bk-lbl">{T('도착')}</span>
                          <Num value={a.arrive ?? 0} step={0.05} width={5} onChange={(v) => act(i, ai, 'arrive', v)} />
                          <Pick
                            value={end}
                            options={ENDS}
                            onChange={(v) =>
                              edit(i, (x) => {
                                const y = arr<O>(x.actions)[ai]
                                delete y.park
                                delete y.returnAt
                                if (v === 'return') y.returnAt = Math.min(1, Number(y.arrive ?? 0) + 0.3)
                                else if (v) y.park = v
                              })
                            }
                          />
                          {end === 'return' && <Num value={a.returnAt} step={0.05} width={5} min={0} onChange={(v) => act(i, ai, 'returnAt', v)} />}
                          <span className="bk-lbl">{T('포물선')}</span>
                          <Num value={a.arc ?? 0} step={0.1} onChange={(v) => act(i, ai, 'arc', v)} />
                          <span className="bk-lbl">{T('회전')}</span>
                          <Num value={a.spin ?? 0} step={30} onChange={(v) => act(i, ai, 'spin', v)} />
                        </>
                      )}
                    </Row>
                  )
                })}
                <button className="bk-plus" onClick={() => edit(i, (x) => (x.actions = [...arr<O>(x.actions), world ? plant() : strike()]))}>
                  {T('+ 순간')}
                </button>
                {!acts.length && world && <span className="faint">{T('순간이 없으면 장소 소품은 안 보여요.')}</span>}
              </div>
            )}
          </section>
        )
      })}
      {!props.length && <div className="bk-note">{T('소품이 없어요. 위 버튼으로 시작하세요.')}</div>}
    </div>
  )
}

// ── 스킬 연출 (flair.json, MotionsFlair) — 기본값은 plugins/MotionsFlair/Plugin.cs Config·Cue 와 같게

/** 순간 연출 한 줄에 들어갈 수 있는 효과 (한 줄에 여럿 가능) */
const CUE_FX: { k: string; name: string; def: number; step: number; tip?: string }[] = [
  { k: 'dim', name: T('배경 밝기'), def: 0.55, step: 0.05, tip: T('1 = 원래 밝기') },
  { k: 'flash', name: T('번쩍'), def: 0.35, step: 0.05 },
  { k: 'hitstop', name: T('멈춤(초)'), def: 0.06, step: 0.01 },
  { k: 'whip', name: T('컷 전환 덮개'), def: 0.9, step: 0.05, tip: T('회색 덮개가 1/6초에 걷혀요') },
]
const SOURCES = [
  { id: 'folder', name: T('그림 프레임') },
  { id: 'sprite', name: T('그림 한 장') },
  { id: 'prefab', name: T('파티클') },
]

export function FlairBlocks({ data, update, path }: BlockProps) {
  const files = useFiles(dirOf(path))
  const folders = [...new Set(files.filter((f) => /\.png$/i.test(f) && f.includes('/')).map(dirOf))].filter(noFrames).map((f) => ({ id: f, name: f }))
  const pngs = files.filter((f) => /\.png$/i.test(f) && noFrames(f)).map((f) => ({ id: f, name: f }))
  const prefabs = files.filter((f) => /^vfx\/[^/]+\.particle\.json$/.test(f)).map((f) => f.slice(4, -14)).map((f) => ({ id: f, name: f }))
  const glow = obj(data.glow)
  const ai = obj(data.afterimage)
  const cues = arr<O>(data.cues)
  const atts = arr<O>(data.attach)
  const sub = (k: string, f: string, v: unknown) => update((d) => (obj((d[k] = obj(d[k])))[f] = v))
  const cue = (i: number, k: string, v: unknown) => update((d) => (arr<O>(d.cues)[i][k] = v))
  const att = (i: number, k: string, v: unknown) => update((d) => (arr<O>(d.attach)[i][k] = v))
  return (
    <div className="bk-person">
      <div className="bk-note warn">{T('flair.json 을 바꾸면 게임을 다시 켜야 반영돼요.')}</div>
      <section className="bk-card">
        <header>
          <Toggle on={'glow' in data} label={T('스킬 중 캐릭터 둘레 빛')} onChange={(v) => update((d) => (v ? (d.glow = { color: '#8c99ff', alpha: 0.6, width: 0.035 }) : delete d.glow))} />
        </header>
        {'glow' in data && (
          <div className="bk-props">
            <Prop label={T('색')}>
              <Color value={glow.color ?? '#8c99ff'} onChange={(v) => sub('glow', 'color', v)} />
            </Prop>
            <Prop label={T('진하기')}>
              <Num value={glow.alpha ?? 0.6} step={0.05} width={5} min={0} onChange={(v) => sub('glow', 'alpha', v)} />
            </Prop>
            <Prop label={T('두께')}>
              <Num value={glow.width ?? 0.035} step={0.005} width={5} min={0} onChange={(v) => sub('glow', 'width', v)} />
            </Prop>
          </div>
        )}
      </section>
      <section className="bk-card">
        <header>
          <Toggle on={'afterimage' in data} label={T('빠르게 움직일 때 잔상')} onChange={(v) => update((d) => (v ? (d.afterimage = { speed: 7, color: '#7380ff', alpha: 0.55, every: 0.025, fade: 0.38 }) : delete d.afterimage))} />
        </header>
        {'afterimage' in data && (
          <div className="bk-props">
            <Prop label={T('이 속도 넘으면')}>
              <Num value={ai.speed ?? 7} step={0.5} onChange={(v) => sub('afterimage', 'speed', v)} />
            </Prop>
            <Prop label={T('색')}>
              <Color value={ai.color ?? '#7380ff'} onChange={(v) => sub('afterimage', 'color', v)} />
            </Prop>
            <Prop label={T('진하기')}>
              <Num value={ai.alpha ?? 0.55} step={0.05} width={5} min={0} onChange={(v) => sub('afterimage', 'alpha', v)} />
            </Prop>
            <Prop label={T('남기는 간격(초)')}>
              <Num value={ai.every ?? 0.025} step={0.005} width={5} min={0} onChange={(v) => sub('afterimage', 'every', v)} />
            </Prop>
            <Prop label={T('사라지는 시간(초)')}>
              <Num value={ai.fade ?? 0.38} step={0.02} width={5} min={0} onChange={(v) => sub('afterimage', 'fade', v)} />
            </Prop>
          </div>
        )}
      </section>
      <section className="bk-card">
        <header>
          <span className="bk-title">{T('순간 연출 {0}개', cues.length)}</span>
          <span className="grow" />
          <button className="btn small" onClick={() => update((d) => (d.cues = [...arr<O>(d.cues), { motion: 'S1', coin: 0, at: 0, dim: 0.55, dur: 0.15 }]))}>
            {T('+ 배경 어둡게')}
          </button>
          <button className="btn small" onClick={() => update((d) => (d.cues = [...arr<O>(d.cues), { motion: 'S1', coin: 0, at: 0.3, flash: 0.35, hitstop: 0.06 }]))}>
            {T('+ 번쩍·멈춤')}
          </button>
          <button className="btn small" onClick={() => update((d) => (d.cues = [...arr<O>(d.cues), { motion: 'S1', coin: 0, at: 0, whip: 0.9 }]))}>
            {T('+ 컷 전환 덮개')}
          </button>
        </header>
        {cues.map((c, i) => {
          const on = CUE_FX.filter((f) => f.k in c)
          const off = CUE_FX.filter((f) => !(f.k in c))
          return (
            <Row key={i} kind={'dim' in c ? 'k-flag' : 'whip' in c ? 'k-other' : 'k-give'} onUp={i ? () => update((d) => up(arr<O>(d.cues), i)) : undefined} onRemove={() => update((d) => arr<O>(d.cues).splice(i, 1))}>
              <When x={c} set={(k, v) => cue(i, k, v)} />
              {on.map((f) => (
                <span key={f.k} className="bk-vec">
                  <span className="bk-when" title={f.tip}>
                    {f.name}
                  </span>
                  <Num value={c[f.k]} step={f.step} width={5} min={0} onChange={(v) => cue(i, f.k, v)} />
                  {f.k === 'dim' && (
                    <>
                      <span className="bk-lbl">{T('로')}</span>
                      <Num value={c.dur ?? 0.15} step={0.02} width={5} min={0} onChange={(v) => cue(i, 'dur', v)} />
                      <span className="bk-lbl">{T('초 동안 바꾸기')}</span>
                    </>
                  )}
                  <button className="bk-x" title={T('빼기')} onClick={() => update((d) => delete arr<O>(d.cues)[i][f.k])}>
                    ×
                  </button>
                </span>
              ))}
              {!!off.length && (
                <Pick value="" options={[{ id: '', name: T('+ 효과') }, ...off.map((f) => ({ id: f.k, name: f.name }))]} onChange={(k) => k && cue(i, k, CUE_FX.find((f) => f.k === k)!.def)} />
              )}
            </Row>
          )
        })}
        <div className="bk-props">
          <Prop label={T('어둡게 판 정렬 순서')}>
            <Num value={data.dimOrder ?? -30000} step={100} width={7} onChange={(v) => update((d) => (d.dimOrder = v))} />
          </Prop>
        </div>
      </section>
      <section className="bk-card">
        <header>
          <span className="bk-title">{T('무기에 붙는 소품 {0}개', atts.length)}</span>
          <span className="grow" />
          <button className="btn small" onClick={() => update((d) => (d.attach = [...arr<O>(d.attach), { folder: folders[0]?.id ?? '', motion: 'S1', along: 0.5, align: true }]))}>
            {T('+ 무기 소품')}
          </button>
        </header>
        <span className="faint">{T('모션 폴더의 weapon.json(모션 스튜디오 [무기 감기])에 찍은 손잡이·끝 점을 따라가요.')}</span>
        {atts.map((a, i) => {
          const src = SOURCES.find((s) => s.id in a)?.id ?? 'folder'
          const opts = src === 'folder' ? folders : src === 'sprite' ? pngs : prefabs
          return (
            <Row key={i} kind="k-check" onRemove={() => update((d) => arr<O>(d.attach).splice(i, 1))}>
              <Seg
                value={src}
                options={SOURCES}
                onChange={(v) =>
                  update((d) => {
                    const y = arr<O>(d.attach)[i]
                    const old = y[src]
                    for (const s of SOURCES) delete y[s.id]
                    y[v] = v === src ? old : ''
                  })
                }
              />
              <Combo value={a[src]} options={opts} onChange={(v) => att(i, src, String(v))} width={12} />
              <When x={a} set={(k, v) => att(i, k, v)} />
              <span className="bk-lbl">{T('길이(초)')}</span>
              <Num value={a.dur ?? 0} step={0.05} width={5} min={0} onChange={(v) => att(i, 'dur', v)} title={T('0 = 그 코인 끝까지')} />
              <span className="bk-lbl">{T('손잡이→끝')}</span>
              <Num value={a.along ?? 0.5} step={0.05} width={5} onChange={(v) => att(i, 'along', v)} />
              <Toggle on={a.align !== false} label={T('무기 각도로 돌리기')} onChange={(v) => att(i, 'align', v)} />
              <span className="bk-lbl">{T('더 돌리기')}</span>
              <Num value={a.rotate ?? 0} step={15} onChange={(v) => att(i, 'rotate', v)} />
              <span className="bk-lbl">{T('크기')}</span>
              <Num value={a.scale ?? 1} step={0.1} min={0} onChange={(v) => att(i, 'scale', v)} />
            </Row>
          )
        })}
      </section>
    </div>
  )
}

// ── 유니티 파티클 (vfx/<이름>.particle.json) — 오른쪽 미리보기는 그대로

const SHAPES = ['cone', 'sphere', 'hemisphere', 'circle', 'edge', 'box'].map((id) => ({ id, name: id }))

function Range({ value, onChange, step = 0.1, def }: { value: unknown; onChange: (v: number[]) => void; step?: number; def: number[] }) {
  const v = arr<number>(value).length === 2 ? arr<number>(value) : typeof value === 'number' ? [value, value] : def
  return (
    <span className="bk-vec">
      <Num value={v[0]} step={step} onChange={(n) => onChange([n, v[1]])} />
      <span className="bk-lbl">~</span>
      <Num value={v[1]} step={step} onChange={(n) => onChange([v[0], n])} />
    </span>
  )
}

function ParticleSpec({ s, edit, textures, depth }: { s: O; edit: (fn: (x: O) => void) => void; textures: { id: string; name: string }[]; depth: number }) {
  const set = (k: string, v: unknown) => edit((x) => (x[k] = v))
  const shape = obj(s.shape)
  const col = arr<O>(s.colorOverLifetime)
  const siz = arr<O>(s.sizeOverLifetime)
  return (
    <>
      <div className="bk-group">
        <span className="bk-lbl">{T('나오는 방식')}</span>
        <div className="bk-props">
          <Prop label={T('길이(초)')}>
            <Num value={s.duration ?? 1} step={0.1} min={0} onChange={(v) => set('duration', v)} />
          </Prop>
          <Toggle on={s.loop === true} label={T('반복')} onChange={(v) => set('loop', v)} />
          <Prop label={T('초당 개수')}>
            <Num value={s.rate ?? 0} step={5} min={0} onChange={(v) => set('rate', v)} />
          </Prop>
          <Prop label={T('최대 개수')}>
            <Num value={s.maxParticles ?? 300} step={50} min={1} onChange={(v) => set('maxParticles', v)} />
          </Prop>
        </div>
        {arr<O>(s.bursts).map((b, bi) => (
          <Row key={bi} kind="k-give" onRemove={() => edit((x) => arr<O>(x.bursts).splice(bi, 1))}>
            <Num value={b.time ?? 0} step={0.05} width={5} min={0} onChange={(v) => edit((x) => (arr<O>(x.bursts)[bi].time = v))} />
            <span className="bk-lbl">{T('초에 한 번에')}</span>
            <Num value={b.count ?? 10} min={1} onChange={(v) => edit((x) => (arr<O>(x.bursts)[bi].count = v))} />
            <span className="bk-lbl">{T('개 터뜨리기')}</span>
          </Row>
        ))}
        <button className="bk-plus" onClick={() => edit((x) => (x.bursts = [...arr<O>(x.bursts), { time: 0, count: 20 }]))}>
          {T('+ 한 번에 터뜨리기')}
        </button>
      </div>
      <div className="bk-group">
        <span className="bk-lbl">{T('알갱이')}</span>
        <div className="bk-props">
          <Prop label={T('수명(초)')}>
            <Range value={s.lifetime} def={[0.4, 0.8]} onChange={(v) => set('lifetime', v)} />
          </Prop>
          <Prop label={T('속도')}>
            <Range value={s.speed} def={[1, 3]} step={0.5} onChange={(v) => set('speed', v)} />
          </Prop>
          <Prop label={T('크기')}>
            <Range value={s.size} def={[0.2, 0.4]} step={0.05} onChange={(v) => set('size', v)} />
          </Prop>
          <Prop label={T('색')}>
            <Color value={s.color} onChange={(v) => set('color', v)} />
          </Prop>
          <Prop label={T('중력')}>
            <Num value={s.gravity ?? 0} step={0.1} onChange={(v) => set('gravity', v)} />
          </Prop>
          <Prop label={T('공기 저항')}>
            <Num value={s.drag ?? 0} step={0.5} min={0} onChange={(v) => set('drag', v)} />
          </Prop>
        </div>
        <div className="bk-props">
          <Prop label={T('섞기')}>
            <Seg value={s.blend ?? 'alpha'} options={[{ id: 'alpha', name: T('보통') }, { id: 'additive', name: T('빛나게') }]} onChange={(v) => set('blend', v)} />
          </Prop>
          <Prop label={T('모양')}>
            <Seg value={s.render ?? 'billboard'} options={[{ id: 'billboard', name: T('점') }, { id: 'stretched', name: T('늘어난 줄') }]} onChange={(v) => set('render', v)} />
          </Prop>
          {s.render === 'stretched' && (
            <Prop label={T('늘이기 (길이 · 속도 비례)')}>
              <Num value={obj(s.stretch).length ?? 2} step={0.1} onChange={(v) => edit((x) => (obj((x.stretch = obj(x.stretch))).length = v))} />
              <Num value={obj(s.stretch).speed ?? 0.1} step={0.05} width={5} onChange={(v) => edit((x) => (obj((x.stretch = obj(x.stretch))).speed = v))} />
            </Prop>
          )}
          <Prop label={T('그림')}>
            <Pick value={s.texture ?? ''} options={[{ id: '', name: T('기본 동그라미') }, ...textures]} onChange={(v) => edit((x) => (v ? (x.texture = v) : delete x.texture))} />
          </Prop>
          <Prop label={T('공간')}>
            <Seg value={s.space ?? 'local'} options={[{ id: 'local', name: T('따라감') }, { id: 'world', name: T('제자리') }]} onChange={(v) => set('space', v)} />
          </Prop>
        </div>
      </div>
      <div className="bk-group">
        <span className="bk-lbl">{T('나오는 모양')}</span>
        <div className="bk-props">
          <Seg value={shape.type ?? 'sphere'} options={SHAPES} onChange={(v) => edit((x) => (obj((x.shape = obj(x.shape))).type = v))} />
          <Prop label={T('반지름')}>
            <Num value={shape.radius ?? 0.05} step={0.05} width={5} min={0} onChange={(v) => edit((x) => (obj((x.shape = obj(x.shape))).radius = v))} />
          </Prop>
          {shape.type === 'cone' && (
            <Prop label={T('각도')}>
              <Num value={shape.angle ?? 25} step={5} min={0} onChange={(v) => edit((x) => (obj((x.shape = obj(x.shape))).angle = v))} />
            </Prop>
          )}
        </div>
      </div>
      <div className="bk-group">
        <span className="bk-lbl">{T('살아 있는 동안 색 (0 = 처음, 1 = 끝)')}</span>
        {col.map((k, ki) => (
          <Row key={ki} kind="k-flag" onRemove={() => edit((x) => arr<O>(x.colorOverLifetime).splice(ki, 1))}>
            <Num value={k.t ?? 0} step={0.1} min={0} onChange={(v) => edit((x) => (arr<O>(x.colorOverLifetime)[ki].t = v))} />
            <span className="bk-lbl">{T('때')}</span>
            <Toggle on={'color' in k} label={T('색')} onChange={(v) => edit((x) => (v ? (arr<O>(x.colorOverLifetime)[ki].color = '#ffffff') : delete arr<O>(x.colorOverLifetime)[ki].color))} />
            {'color' in k && <Color value={k.color} onChange={(v) => edit((x) => (arr<O>(x.colorOverLifetime)[ki].color = v))} />}
            <Toggle on={'alpha' in k} label={T('투명도')} onChange={(v) => edit((x) => (v ? (arr<O>(x.colorOverLifetime)[ki].alpha = 1) : delete arr<O>(x.colorOverLifetime)[ki].alpha))} />
            {'alpha' in k && <Num value={k.alpha} step={0.1} min={0} onChange={(v) => edit((x) => (arr<O>(x.colorOverLifetime)[ki].alpha = v))} />}
          </Row>
        ))}
        <button className="bk-plus" onClick={() => edit((x) => (x.colorOverLifetime = [...arr<O>(x.colorOverLifetime), { t: col.length ? 1 : 0, alpha: col.length ? 0 : 1 }]))}>
          {T('+ 색 지점')}
        </button>
        <span className="bk-lbl">{T('살아 있는 동안 크기 배율')}</span>
        {siz.map((k, ki) => (
          <Row key={ki} kind="k-flag" onRemove={() => edit((x) => arr<O>(x.sizeOverLifetime).splice(ki, 1))}>
            <Num value={k.t ?? 0} step={0.1} min={0} onChange={(v) => edit((x) => (arr<O>(x.sizeOverLifetime)[ki].t = v))} />
            <span className="bk-lbl">{T('때 배율')}</span>
            <Num value={k.v ?? 1} step={0.1} min={0} onChange={(v) => edit((x) => (arr<O>(x.sizeOverLifetime)[ki].v = v))} />
          </Row>
        ))}
        <button className="bk-plus" onClick={() => edit((x) => (x.sizeOverLifetime = [...arr<O>(x.sizeOverLifetime), { t: siz.length ? 1 : 0, v: siz.length ? 0.2 : 1 }]))}>
          {T('+ 크기 지점')}
        </button>
      </div>
      {depth === 0 && (
        <div className="bk-group">
          <span className="bk-lbl">{T('같이 나오는 파티클 (한 이펙트에 여러 개)')}</span>
          {arr<O>(s.children).map((c, ci) => (
            <section key={ci} className="bk-card">
              <header>
                <span className="bk-id">{T('파티클 {0}', ci + 2)}</span>
                <span className="grow" />
                <DeleteButton label={T('빼기')} onDelete={() => edit((x) => arr<O>(x.children).splice(ci, 1))} />
              </header>
              <ParticleSpec s={c} textures={textures} depth={1} edit={(fn) => edit((x) => fn(arr<O>(x.children)[ci]))} />
            </section>
          ))}
          <button className="bk-plus" onClick={() => edit((x) => (x.children = [...arr<O>(x.children), { duration: 0.6, lifetime: [0.3, 0.6], speed: [1, 3], size: [0.1, 0.3], color: '#ffffff', bursts: [{ time: 0, count: 20 }], blend: 'additive' }]))}>
            {T('+ 파티클 더하기')}
          </button>
        </div>
      )}
    </>
  )
}

export function ParticleBlocks({ data, update, path }: BlockProps) {
  const root = dirOf(dirOf(path))
  const textures = useFiles(root)
    .filter((f) => /^vfx\/.*\.png$/i.test(f))
    .map((f) => ({ id: f, name: f }))
  return (
    <div className="bk-person">
      <div className="faint">{T('저장하면 오른쪽 미리보기가 바뀌어요. 게임에 넣으려면 오른쪽 [빌드].')}</div>
      <ParticleSpec s={data} textures={textures} depth={0} edit={update} />
    </div>
  )
}

// ── 맵 (custom_maps/<폴더>/map.json)

export function MapBlocks({ data, update, path }: BlockProps) {
  const pngs = useFiles(dirOf(path))
    .filter((f) => /\.png$/i.test(f))
    .map((f) => ({ id: f, name: f }))
  const name = String(data.Name ?? '')
  const part = (k: 'Walls' | 'Floors', label: string, def: O) => (
    <section className="bk-card">
      <header>
        <span className="bk-title">{label}</span>
        <span className="grow" />
        <button className="btn small" onClick={() => update((d) => (d[k] = [...arr<O>(d[k]), { ...def, Image: (pngs.find((p) => (k === 'Walls' ? /wall|bg|back/i : /floor|ground/i).test(p.id)) ?? pngs[0])?.id ?? '' }]))}>
          {T('+ 한 장')}
        </button>
      </header>
      {arr<O>(data[k]).map((w, i) => {
        const set = (f: string, v: unknown) => update((d) => (arr<O>(d[k])[i][f] = v))
        return (
          <Row key={i} kind={k === 'Walls' ? 'k-flag' : 'k-check'} onRemove={() => update((d) => arr<O>(d[k]).splice(i, 1))}>
            <Pick value={w.Image} options={pngs} onChange={(v) => set('Image', v)} />
            <span className="bk-lbl">{T('위치')}</span>
            <Vec value={w.Position} step={0.5} onChange={(v) => set('Position', v)} />
            <span className="bk-lbl">{T('회전')}</span>
            <Vec value={w.Rotation} step={15} onChange={(v) => set('Rotation', v)} />
            <span className="bk-lbl">{T('크기')}</span>
            <Vec value={w.Scale} step={0.5} def={[1, 1, 1]} onChange={(v) => set('Scale', v)} />
          </Row>
        )
      })}
    </section>
  )
  return (
    <div className="bk-person">
      <div className="bk-toolbar">
        <Prop label={T('맵 이름')}>
          <input className="bk-text mono" value={name} onChange={(e) => update((d) => (d.Name = e.target.value))} />
        </Prop>
        <span className="faint">{T('전투 encounter.json 의 mapName 에 이 이름을 그대로 적어요. 보통 !custom_ 으로 시작.')}</span>
      </div>
      {!pngs.length && <div className="bk-note warn">{T('이 폴더에 PNG 가 없어요. 벽·바닥 그림을 먼저 올리세요.')}</div>}
      {part('Walls', T('벽 (뒤에 세우는 그림, 회전 0)'), { Position: [0, 7, 10], Rotation: [0, 0, 0], Scale: [6, 6, 1] })}
      {part('Floors', T('바닥 (눕히는 그림, 회전 x 90)'), { Position: [0, 0, 0], Rotation: [90, 0, 0], Scale: [4, 7, 1] })}
    </div>
  )
}

// ── 챕터 (custom_chapters/<폴더>/chapter.json, meta.json)

export function ChapterBlocks({ data, update, path }: BlockProps) {
  const mod = path.split('/')[0]
  const stories = useModStories(mod)
  const battles = useModEntriesEnc(mod)
  const nodes = arr<O>(data.nodes)
  const set = (i: number, k: string, v: unknown) => update((d) => (arr<O>(d.nodes)[i][k] = v))
  return (
    <div className="bk-person">
      <div className="bk-toolbar">
        <span className="bk-title">{T('칸 {0}개', nodes.length)}</span>
        <button className="btn small" onClick={() => update((d) => (d.nodes = [...arr<O>(d.nodes), { type: 'story', id: stories[0]?.id ?? '', title: '' }]))}>
          {T('+ 스토리')}
        </button>
        <button className="btn small" onClick={() => update((d) => (d.nodes = [...arr<O>(d.nodes), { type: 'battle', id: battles[0]?.id ?? '10910', title: '' }]))}>
          {T('+ 전투')}
        </button>
        <span className="faint">{T('위에서부터 차례로 열려요. 전투는 이겨야 다음 칸이 열려요.')}</span>
      </div>
      {nodes.map((n, i) => (
        <Row key={i} kind={n.type === 'battle' ? 'k-lose' : 'k-flag'} onUp={i ? () => update((d) => up(arr<O>(d.nodes), i)) : undefined} onRemove={() => update((d) => arr<O>(d.nodes).splice(i, 1))}>
          <span className="bk-id mono">{i + 1}</span>
          <Seg value={n.type ?? 'story'} options={[{ id: 'story', name: T('스토리') }, { id: 'battle', name: T('전투') }]} onChange={(v) => set(i, 'type', v)} />
          <Combo value={n.id} options={n.type === 'battle' ? battles : stories} onChange={(v) => set(i, 'id', String(v))} />
          <span className="bk-lbl">{T('메뉴에 보일 이름')}</span>
          <input className="bk-text grow" value={String(n.title ?? '')} onChange={(e) => set(i, 'title', e.target.value)} />
        </Row>
      ))}
      {!nodes.length && <div className="bk-note">{T('칸이 없어요. [+ 스토리] [+ 전투] 로 이어 붙이세요.')}</div>}
    </div>
  )
}

/** custom_chapters·custom_stories 의 meta.json {id, title} */
export function MetaBlocks({ data, update, path }: BlockProps) {
  const story = path.includes('/custom_stories/')
  return (
    <div className="bk-person">
      <section className="bk-card">
        <div className="bk-props">
          <Prop label="ID">
            <input className="bk-text mono" value={String(data.id ?? '')} onChange={(e) => update((d) => (d.id = e.target.value))} />
          </Prop>
          <Prop label={T('제목')}>
            <input className="bk-text" size={30} value={String(data.title ?? '')} onChange={(e) => update((d) => (d.title = e.target.value))} />
          </Prop>
        </div>
        <span className="faint">{story ? T('ID 는 다른 모드와 겹치면 안 돼요. 챕터·전투 이벤트가 이 ID 로 스토리를 불러요.') : T('ID 는 다른 모드와 겹치면 안 돼요. LETHE ▸ CHAPTERS 에 제목이 보여요.')}</span>
      </section>
    </div>
  )
}

// ── 글 파일 (custom_limbus_locale/<언어>/<종류>/*.json)

/** {dataList: [...]} 와 {"<id>": {...}} 두 모양을 다 받는다 */
function entriesOf(d: O): { list: boolean; items: O[]; keys: string[] } {
  if (Array.isArray(d.dataList)) return { list: true, items: arr<O>(d.dataList), keys: [] }
  const keys = Object.keys(d).filter((k) => d[k] && typeof d[k] === 'object' && !Array.isArray(d[k]))
  return { list: false, items: keys.map((k) => d[k] as O), keys }
}
const LONG = /desc|flavor|content|text|summary|title/i

/** 글 항목 안의 값들 — 글은 칸, 숫자는 숫자 칸, 안쪽 목록·묶음(skillList 의 levelList·coinlist 등)은 들여 써서 그대로 */
function Fields({ v, edit, top = false }: { v: O; edit: (fn: (x: O) => void) => void; top?: boolean }) {
  return (
    <div className={top ? 'bk-fields' : 'bk-fields bk-nest'}>
      {Object.entries(v).map(([k, val]) => {
        if (top && k === 'id') return null
        if (typeof val === 'string')
          return (
            <label key={k} className="bk-field">
              <span className="bk-lbl mono">{k}</span>
              {LONG.test(k) || val.includes('\n') || val.length > 40 ? <TextBox value={val} onChange={(t) => edit((x) => (x[k] = t))} /> : <input className="bk-text" value={val} onChange={(ev) => edit((x) => (x[k] = ev.target.value))} />}
            </label>
          )
        if (typeof val === 'number')
          return (
            <span key={k} className="bk-prop">
              <span className="bk-lbl mono">{k}</span>
              <Num value={val} onChange={(n) => edit((x) => (x[k] = n))} />
            </span>
          )
        if (Array.isArray(val))
          return val.map((it, j) =>
            it && typeof it === 'object' ? (
              <div key={k + j} className="bk-field">
                <span className="bk-lbl mono">
                  {k} {j + 1}
                </span>
                <Fields v={it as O} edit={(fn) => edit((x) => fn(arr<O>(x[k])[j]))} />
              </div>
            ) : typeof it === 'string' ? (
              <label key={k + j} className="bk-field">
                <span className="bk-lbl mono">
                  {k} {j + 1}
                </span>
                <TextBox min={1} value={it} onChange={(t) => edit((x) => (arr<unknown>(x[k])[j] = t))} />
              </label>
            ) : null,
          )
        if (val && typeof val === 'object')
          return (
            <div key={k} className="bk-field">
              <span className="bk-lbl mono">{k}</span>
              <Fields v={val as O} edit={(fn) => edit((x) => fn(obj(x[k])))} />
            </div>
          )
        return null
      })}
    </div>
  )
}

export function LocaleBlocks({ data, update }: BlockProps) {
  const { list, items, keys } = entriesOf(data)
  const [q, setQ] = useState('')
  const [newId, setNewId] = useState('')
  const keyOf = (i: number) => keys[i]
  const edit = (i: number, fn: (e: O) => void) => update((d) => fn(list ? arr<O>(d.dataList)[i] : obj(d[keys[i]])))
  const add = () => {
    const id = newId.trim()
    if (!id) return
    // 첫 항목과 같은 모양(안쪽 목록까지)으로, 글만 비워서
    const blank = (v: unknown): unknown => (typeof v === 'string' ? '' : Array.isArray(v) ? v.map(blank) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, blank(x)])) : v)
    const tpl = { ...(blank(items[0] ?? { name: '', desc: '' }) as O), id: /^\d+$/.test(id) ? Number(id) : id }
    update((d) => {
      if (list) d.dataList = [...arr<O>(d.dataList), tpl]
      else d[id] = { ...tpl, id }
    })
    setNewId('')
  }
  const shown = items.map((e, i) => ({ e, i })).filter(({ e }) => !q || JSON.stringify(e).toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="bk-person">
      <div className="bk-toolbar">
        <span className="bk-title">{T('항목 {0}개', items.length)}</span>
        <input className="bk-text" placeholder={T('찾기')} value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="grow" />
        <input className="bk-text mono" size={10} placeholder={T('새 ID')} value={newId} onChange={(e) => setNewId(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="btn small" onClick={add}>
          {T('+ 항목')}
        </button>
      </div>
      <div className="faint">{T('[Sinking] 처럼 대괄호로 쓰면 게임에서 버프 이름·아이콘으로 바뀌어요.')}</div>
      {shown.slice(0, 200).map(({ e, i }) => {
        return (
          <section key={i} className="bk-card">
            <header>
              <span className="bk-id mono">{String(e.id ?? keyOf(i) ?? i)}</span>
              <span className="grow" />
              <DeleteButton
                label={T('항목 지우기')}
                onDelete={() =>
                  update((d) => {
                    if (list) arr<O>(d.dataList).splice(i, 1)
                    else delete d[keys[i]]
                  })
                }
              />
            </header>
            <Fields v={e} edit={(fn) => edit(i, fn)} top />
          </section>
        )
      })}
      {shown.length > 200 && <div className="bk-note">{T('앞 200개만 보여요. [찾기] 로 좁히세요.')}</div>}
    </div>
  )
}
