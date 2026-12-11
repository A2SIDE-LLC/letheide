// 스토리 무대 편집: 원작 캐릭터(scenario-asset 의 모델 이름)를 찾아 고르고, 무대 칸을 눌러 세운다.
// 그림은 쓰지 않는다 — 이름·별칭·이름표 색만 (원작 데이터 덤프에 있는 글자 정보).
import { useMemo, useState } from 'react'
import { T } from './i18n'

export interface CastModel {
  name: string
  krname: string
  enname: string
  nick: string
  tag: string
}

/** 게임에서 잰 자리 → 화면 가로 위치(%). 1 ≈ 27%, 5 ≈ 50%, 10 ≈ 80%, 11 부터는 화면 밖 (10-29, 1813×1022) */
export const slotX = (slot: number) => 24 + 5.6 * slot
export const SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

const MAIN = ['단테', '이상', '파우스트', '돈키호테', '료슈', '뫼르소', '홍루', '히스클리프', '이스마엘', '로쟈', '싱클레어', '오티스', '그레고르', '베르길리우스', '카론']

const tokens = (cl: string) =>
  cl
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
const nameOf = (tok: string) => tok.split(':')[0].trim()

/** 이 줄의 characterlist 에 name 을 slot 에 세운다 (이 줄에 이미 있던 그 사람 지시는 바꾼다) */
export function placeOn(cl: string, name: string, slot: number): string {
  return [...tokens(cl).filter((t) => nameOf(t) !== name), `${name}:${slot}`].join(',')
}

/** 무대에서 내린다 — 앞 줄부터 서 있던 사람이면 name:-1, 이 줄에서 막 세운 사람이면 그 지시만 지운다 */
export function removeFrom(cl: string, name: string, onStageBefore: boolean): string {
  const rest = tokens(cl).filter((t) => nameOf(t) !== name)
  if (onStageBefore) rest.push(`${name}:-1`)
  return rest.join(',')
}

export function StoryCast({
  models,
  cast,
  speaker,
  onSpeak,
  onPlace,
  onRemove,
}: {
  models: CastModel[]
  cast: [string, number][]
  speaker: string
  onSpeak: (name: string) => void
  onPlace: (name: string, slot: number) => void
  onRemove: (name: string) => void
}) {
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState('')
  const groups = useMemo(() => {
    const by = new Map<string, CastModel[]>()
    for (const m of models) {
      const k = m.krname || m.name
      if (!by.has(k)) by.set(k, [])
      by.get(k)!.push(m)
    }
    const s = q.trim().toLowerCase()
    const hit = (m: CastModel) => [m.name, m.krname, m.enname, m.nick].some((v) => v.toLowerCase().includes(s))
    // 찾을 땐 그룹 안에서도 맞는 것만 (이름 없는 ??? 묶음에 엉뚱한 모델이 줄줄이 나오지 않게)
    const out = s ? [...by].map(([k, ms]) => [k, hit({ name: k, krname: '', enname: '', nick: '', tag: '' }) ? ms : ms.filter(hit)] as [string, CastModel[]]).filter(([, ms]) => ms.length) : MAIN.filter((n) => by.has(n)).map((n) => [n, by.get(n)!] as [string, CastModel[]])
    return out.slice(0, 40)
  }, [models, q])
  const byName = useMemo(() => new Map(models.map((m) => [m.name, m])), [models])
  const at = new Map(cast.map(([n, s]) => [s, n]))

  return (
    <div className="sc">
      <div className="sc-strip">
        {SLOTS.map((s) => {
          const who = at.get(s)
          return (
            <div
              key={s}
              className={'sc-slot' + (picked && !who ? ' can' : '')}
              onClick={() => {
                if (!who && picked) onPlace(picked, s)
              }}
              title={picked && !who ? T('{0} 을(를) {1} 자리에 세우기', picked, s) : ''}
            >
              <span className="sc-n mono">{s}</span>
              {who && (
                <span className={'sc-who' + (who === speaker ? ' on' : '') + (who === picked ? ' picked' : '')} style={{ borderColor: byName.get(who)?.tag || undefined }}>
                  <b onClick={() => setPicked(who === picked ? '' : who)} title={T('눌러서 고르고, 빈 칸을 누르면 옮겨요')}>
                    {who}
                  </b>
                  <button className="sc-x" onClick={() => onRemove(who)} title={T('무대에서 내리기')}>
                    ×
                  </button>
                </span>
              )}
            </div>
          )
        })}
        {cast
          .filter(([, s]) => !SLOTS.includes(s))
          .map(([n, s]) => (
            <span key={n} className="sc-off faint small">
              {n}:{s} ({T('화면 밖')})
            </span>
          ))}
      </div>
      <div className="sc-bar">
        {picked ? (
          <>
            <b>{picked}</b>
            <span className="faint">{T('빈 무대 칸을 누르면 세워요')}</span>
            <button className="btn small" onClick={() => onSpeak(picked)}>
              {T('이 줄에서 말하게')}
            </button>
            <button className="btn small ghost" onClick={() => setPicked('')}>
              {T('고르기 취소')}
            </button>
          </>
        ) : (
          <span className="faint">{T('아래에서 원작 캐릭터를 고르세요')}</span>
        )}
        <span className="grow" />
        <input className="field sc-q" value={q} placeholder={T('원작 캐릭터 찾기 (이름 · 별칭 · 영문)')} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="sc-list">
        {groups.length === 0 && <div className="faint small">{models.length ? T('찾는 캐릭터가 없어요') : T('덤프 데이터(scenario-asset)가 없어서 목록을 못 불러와요')}</div>}
        {groups.map(([k, ms]) => (
          <div key={k} className="sc-g">
            <span className="sc-sw" style={{ background: ms[0].tag || '#555' }} />
            <span className="sc-gn">
              <b>{k}</b>
              <small className="faint">{ms[0].nick || ms[0].enname}</small>
            </span>
            <span className="sc-vs">
              {ms.map((m) => (
                <button key={m.name} className={'sc-v' + (m.name === picked ? ' sel' : '') + (cast.some(([n]) => n === m.name) ? ' on' : '')} onClick={() => setPicked(m.name === picked ? '' : m.name)} title={[m.enname, m.nick].filter(Boolean).join(' · ')}>
                  {m.name}
                </button>
              ))}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
