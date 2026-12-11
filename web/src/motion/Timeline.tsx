import { T } from '../i18n'
import { type JSX, useEffect, useRef, useState } from 'react'
import { TRACKS, itemEnd, itemStart, type Anim, type Json, type TrackKind } from './model'

export type Sel = { kind: 'frame'; i: number } | { kind: 'sfx'; i: number } | { kind: TrackKind; i: number } | null

interface Props {
  anim: Anim | null
  axis: number // 축 길이(초)
  t: number
  onScrub: (t: number) => void
  sel: Sel
  onSelect: (s: Sel) => void
  onMoveFrame: (i: number, t: number, done: boolean) => void
  onMoveSfx: (i: number, t: number, done: boolean) => void
  coin?: Json
  coinTotal: number
  onCoinChange: (done: boolean) => void
  onAddItem: (kind: TrackKind, frac: number) => void
  snap: number // 초 단위 스냅 (0=없음)
}

const LABEL_W = 64

export function Timeline({ anim, axis, t, onScrub, sel, onSelect, onMoveFrame, onMoveSfx, coin, coinTotal, onCoinChange, onAddItem, snap }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(600)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const span = Math.max(axis, 0.05) * 1.04
  const pxPerSec = (w - LABEL_W - 12) / span
  const X = (sec: number) => LABEL_W + sec * pxPerSec
  const secAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect()
    return Math.max(0, (clientX - r.left - LABEL_W) / pxPerSec)
  }
  const snapT = (s: number, ev: MouseEvent | React.MouseEvent) => (snap > 0 && !ev.shiftKey ? Math.round(s / snap) * snap : Math.round(s * 1000) / 1000)

  const drag = (e: React.MouseEvent, move: (sec: number, ev: MouseEvent) => void, done: () => void) => {
    e.preventDefault()
    e.stopPropagation()
    const start = e.clientX
    let moved = false
    const mv = (ev: MouseEvent) => {
      if (!moved && Math.abs(ev.clientX - start) < 3) return
      moved = true
      move(secAt(ev.clientX), ev)
    }
    const up = () => {
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      if (moved) done()
    }
    window.addEventListener('mousemove', mv)
    window.addEventListener('mouseup', up)
  }

  // 눈금
  const ticks: JSX.Element[] = []
  const stepOpts = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5]
  const step = stepOpts.find((s) => s * pxPerSec >= 48) ?? 5
  for (let s = 0; s <= span + 1e-9; s += step) {
    ticks.push(
      <div key={s} className="tk" style={{ left: X(s) }}>
        <span>{+s.toFixed(3)}s</span>
      </div>,
    )
  }

  const scrubDown = (e: React.MouseEvent) => {
    const s = secAt(e.clientX)
    onScrub(snapT(s, e))
    drag(e, (sec, ev) => onScrub(snapT(sec, ev)), () => {})
  }

  return (
    <div className="timeline" ref={ref}>
      <div className="ruler" onMouseDown={scrubDown}>
        <div className="lbl">{T("초")}</div>
        {ticks}
      </div>
      {anim && (
        <>
          <div className="track" onMouseDown={scrubDown}>
            <div className="lbl">{T("프레임")}</div>
            {anim.frames.map((f, i) => {
              const next = anim.frames[i + 1]?.t ?? anim.duration
              const on = sel?.kind === 'frame' && sel.i === i
              return (
                <div
                  key={i}
                  className={`fr${on ? ' on' : ''}`}
                  style={{ left: X(f.t), width: Math.max(4, (next - f.t) * pxPerSec - 1) }}
                  title={`${f.sprite} @ ${f.t.toFixed(3)}s`}
                  onMouseDown={(e) => {
                    onSelect({ kind: 'frame', i })
                    onScrub(f.t)
                    drag(
                      e,
                      (sec, ev) => onMoveFrame(i, snapT(sec, ev), false),
                      () => onMoveFrame(i, f.t, true),
                    )
                  }}
                >
                  <span>{f.sprite.replace(/\.png$/i, '')}</span>
                </div>
              )
            })}
            <div className="endmark" style={{ left: X(anim.duration) }} title={T("애니메이션 끝 {0}s", anim.duration.toFixed(3))} />
          </div>
          <div className="track" onMouseDown={scrubDown}>
            <div className="lbl">{T("소리")}</div>
            {anim.sfx.map((s, i) => {
              const on = sel?.kind === 'sfx' && sel.i === i
              return (
                <div
                  key={i}
                  className={`cue${on ? ' on' : ''}`}
                  style={{ left: X(s.t) }}
                  title={`${s.file} @ ${s.t.toFixed(3)}s`}
                  onMouseDown={(e) => {
                    onSelect({ kind: 'sfx', i })
                    drag(
                      e,
                      (sec, ev) => onMoveSfx(i, snapT(sec, ev), false),
                      () => onMoveSfx(i, s.t, true),
                    )
                  }}
                >
                  {s.file}
                </div>
              )
            })}
          </div>
        </>
      )}
      {coin &&
        TRACKS.map(({ kind, label }) => {
          const items = (coin[kind] as Json[] | undefined) ?? []
          return (
            <div
              key={kind}
              className={`track coin ${kind}`}
              onMouseDown={scrubDown}
              onDoubleClick={(e) => {
                const frac = Math.min(1, secAt(e.clientX) / coinTotal)
                onAddItem(kind, Math.round(frac * 1000) / 1000)
              }}
              title={T('빈 곳을 두 번 누르면 추가')}
            >
              <div className="lbl">{label}</div>
              {items.map((it, i) => {
                const s = itemStart(kind, it)
                const e = itemEnd(kind, it, coinTotal)
                const on = sel?.kind === kind && sel.i === i
                const point = kind === 'hitCheckers' || e - s < 1e-6
                const name = kind === 'phases' ? String(it.type ?? '?') + (Number(it.steps) > 1 ? ` ×${it.steps}` : '') : ''
                return (
                  <div
                    key={i}
                    className={`it${point ? ' pt' : ''}${on ? ' on' : ''}${kind === 'phases' ? ' ph-' + String(it.type) : ''}`}
                    style={{ left: X(s * coinTotal), width: point ? undefined : Math.max(3, (e - s) * coinTotal * pxPerSec) }}
                    title={name || label}
                    onMouseDown={(ev) => {
                      onSelect({ kind, i })
                      const grabOff = secAt(ev.clientX) - s * coinTotal
                      const len = kind === 'phases' ? Number(it.end ?? s) - s : 0
                      drag(
                        ev,
                        (sec, mev) => {
                          let f = snapT(sec - grabOff, mev) / coinTotal
                          f = Math.max(0, Math.min(1, Math.round(f * 1000) / 1000))
                          if (kind === 'hitCheckers') it.time = f
                          else {
                            it.start = f
                            if (kind === 'phases') it.end = Math.min(1, Math.round((f + len) * 1000) / 1000)
                          }
                          onCoinChange(false)
                        },
                        () => onCoinChange(true),
                      )
                    }}
                  >
                    {name && <span>{name}</span>}
                    {kind === 'phases' && !point && (
                      <i
                        className="grip"
                        onMouseDown={(ev) => {
                          onSelect({ kind, i })
                          drag(
                            ev,
                            (sec, mev) => {
                              const f = Math.max(Number(it.start) || 0, Math.min(1, snapT(sec, mev) / coinTotal))
                              it.end = Math.round(f * 1000) / 1000
                              onCoinChange(false)
                            },
                            () => onCoinChange(true),
                          )
                        }}
                      />
                    )}
                  </div>
                )
              })}
              <div className="endmark coin" style={{ left: X(coinTotal) }} title={T("코인 끝 {0}s", coinTotal.toFixed(3))} />
            </div>
          )
        })}
      <div className="playhead" style={{ left: X(t) }} />
    </div>
  )
}
