import { T } from '../i18n'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { frameIndexAt, itemStart, type Anim, type Json } from './model'
import { SRC_DIR, drawWrap, pointsAt, snapToBlade, type Pt, type WPoint, type WeaponData } from './weaponWrap'

// 이미지 캐시 (경로+버전 → 이미지)
const cache = new Map<string, HTMLImageElement>()
let onAnyLoad: (() => void) | null = null
export function spriteImage(path: string, ver: number): HTMLImageElement {
  const key = path + '#' + ver
  let im = cache.get(key)
  if (!im) {
    im = new Image()
    im.src = api.rawUrl(path, ver)
    im.onload = () => onAnyLoad?.()
    cache.set(key, im)
  }
  return im
}

/** 투명하지 않은 픽셀의 범위 (정렬용) */
export function alphaBounds(im: HTMLImageElement) {
  const c = document.createElement('canvas')
  c.width = im.naturalWidth
  c.height = im.naturalHeight
  const g = c.getContext('2d')!
  g.drawImage(im, 0, 0)
  const d = g.getImageData(0, 0, c.width, c.height).data
  let x0 = c.width
  let y0 = c.height
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++)
      if (d[(y * c.width + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
  if (x1 < 0) return null
  return { x0, y0, x1, y1, w: c.width, h: c.height }
}

export interface BattleSim {
  coin: Json
  total: number // 코인 실제 길이(초)
}

/** 아주 대략적인 전투 흉내: 공격자/대상 위치와 피격 번쩍임 */
function simulate(sim: BattleSim, t: number) {
  const phases = ((sim.coin.phases as Json[]) ?? []).flatMap((p) => {
    const steps = Number(p.steps ?? 0)
    if (steps <= 0) return []
    const s = Number(p.start) || 0
    const e = Number(p.end ?? s)
    return Array.from({ length: steps }, (_, i) => ({ p, at: sim.total * (s + (e - s) * (steps === 1 ? 0 : i / (steps - 1))) }))
  })
  phases.sort((a, b) => a.at - b.at)
  let ax = -2.6
  let ay = 0
  let tx = 2.6
  let flash = 0
  let knock = 0
  for (const { p, at } of phases) {
    if (at > t) break
    const mv = (p.move as Json) ?? {}
    const mx = Number(mv.x) || 0
    const my = Number(mv.y) || 0
    const type = String(p.type)
    const def = type === 'ToTarget' || type === 'ToTargetWide' ? 0.066 : 0
    const dur = Number(p.duration ?? def) || 0
    const k = dur > 0 ? Math.min(1, (t - at) / dur) : 1
    if (type === 'ToTargetWide' || type === 'ToTarget') {
      const dest = tx - (mx || 0.6)
      ax = ax + (dest - ax) * k
    } else if (type === 'Relative') {
      ax += mx * k
      ay += my * k
    } else if (type === 'MoveEnemy') {
      tx += mx * k
    } else if (type === 'GiveDamage') {
      const since = t - at
      if (since < 0.18) flash = 1 - since / 0.18
      const st = (p.sturn as Json) ?? {}
      const force = st.forcePower === undefined ? 5 : Number(st.forcePower)
      const sturnType = String(st.sturnType ?? 'KNOCKBACK')
      if (sturnType !== 'NONE') knock += force * 0.08 * Math.min(1, since / 0.2)
    }
  }
  return { ax, ay, tx: tx + knock, flash }
}

export interface StageProps {
  folder: string // 모션 폴더 경로 (스프라이트 위치)
  anim: Anim
  t: number
  sel: number
  ver: number
  mode: 'frame' | 'battle'
  onion: boolean
  sim?: BattleSim
  shakeAt?: number
  onNudge: (dx: number, dy: number, done: boolean) => void
  onDropFiles: (files: FileList) => void
  weapon?: StageWeapon
}

/** 무기 감기 패널이 열려 있을 때: 점 찍기 · 미리보기 */
export interface StageWeapon {
  data: WeaponData
  preview: boolean
  useSrc: boolean // 이미 구웠으면 _src 원본을 보여 주고 그 위에 미리보기
  onSet: (sprite: string, p: WPoint, done: boolean) => void
  quick: boolean // 빨리 찍기: 클릭 두 번(손잡이 → 끝)이면 다음 프레임으로
  snap: boolean // 칼날에 붙이기
  onAdvance: () => void
}

// 칼날에 붙이기용 픽셀 (그림 경로+버전별)
const pixCache = new Map<string, ImageData>()
function pixelsOf(im: HTMLImageElement): ImageData | null {
  if (!im.complete || !im.naturalWidth) return null
  let d = pixCache.get(im.src)
  if (!d) {
    const c = document.createElement('canvas')
    c.width = im.naturalWidth
    c.height = im.naturalHeight
    const g = c.getContext('2d', { willReadFrequently: true })!
    g.drawImage(im, 0, 0)
    d = g.getImageData(0, 0, c.width, c.height)
    if (pixCache.size > 40) pixCache.clear()
    pixCache.set(im.src, d)
  }
  return d
}

export function Stage({ folder, anim, t, sel, ver, mode, onion, sim, onNudge, onDropFiles, weapon }: StageProps) {
  // 마지막으로 그린 프레임의 위치 (화면 → 그림 픽셀 바꾸기용)
  const geo = useRef<{ i: number; sx: number; sy: number; k: number; im: HTMLImageElement } | null>(null)
  // 빨리 찍기에서 손잡이만 찍고 끝을 기다리는 중
  const [pendingA, setPendingA] = useState<{ i: number; a: Pt } | null>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ zoom: 1, px: 0, py: 0 })
  const [tick, setTick] = useState(0)
  const [drop, setDrop] = useState(false)

  useEffect(() => {
    onAnyLoad = () => setTick((x) => x + 1)
    return () => {
      onAnyLoad = null
    }
  }, [])

  useEffect(() => {
    const ro = new ResizeObserver(() => setTick((x) => x + 1))
    ro.observe(wrap.current!)
    return () => ro.disconnect()
  }, [])

  const unit = 110 * view.zoom // 화면 px / 월드 단위

  useEffect(() => {
    const c = cv.current
    if (!c || !wrap.current) return
    const W = wrap.current.clientWidth
    const H = wrap.current.clientHeight
    const dpr = window.devicePixelRatio || 1
    if (c.width !== W * dpr || c.height !== H * dpr) {
      c.width = W * dpr
      c.height = H * dpr
      c.style.width = W + 'px'
      c.style.height = H + 'px'
    }
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, W, H)
    const ox = W / 2 + view.px
    const oy = H * 0.72 + view.py
    const toX = (x: number) => ox + x * unit
    const toY = (y: number) => oy - y * unit

    // 바닥 격자
    g.strokeStyle = '#1d1612'
    g.lineWidth = 1
    for (let x = -12; x <= 12; x++) {
      g.beginPath()
      g.moveTo(toX(x) + 0.5, 0)
      g.lineTo(toX(x) + 0.5, H)
      g.stroke()
    }
    for (let y = -4; y <= 8; y++) {
      g.beginPath()
      g.moveTo(0, toY(y) + 0.5)
      g.lineTo(W, toY(y) + 0.5)
      g.stroke()
    }
    g.strokeStyle = '#7a5c1c'
    g.beginPath()
    g.moveTo(0, oy + 0.5)
    g.lineTo(W, oy + 0.5)
    g.stroke()

    let actorX = 0
    let actorY = 0
    let targetX = 0
    let flash = 0
    if (mode === 'battle' && sim) {
      const s = simulate(sim, t)
      actorX = s.ax
      actorY = s.ay
      targetX = s.tx
      flash = s.flash
    }

    const box = (cx: number, color: string, dash = true) => {
      g.save()
      g.strokeStyle = color
      if (dash) g.setLineDash([5, 4])
      g.strokeRect(Math.round(toX(cx - 0.5)) + 0.5, Math.round(toY(2)) + 0.5, unit, unit * 2)
      g.restore()
    }
    if (mode === 'battle') {
      box(targetX, flash > 0 ? `rgba(224,68,58,${0.5 + flash / 2})` : '#7a2620', true)
      if (flash > 0) {
        g.fillStyle = `rgba(224,68,58,${flash * 0.35})`
        g.fillRect(toX(targetX - 0.5), toY(2), unit, unit * 2)
      }
      g.fillStyle = '#7a2620'
      g.font = '11px sans-serif'
      g.fillText(T('대상'), toX(targetX) - 12, toY(2) - 6)
    }
    box(actorX, '#5a4430')

    g.imageSmoothingEnabled = anim.filter !== 'point'
    const drawFrame = (i: number, alpha: number, under?: (x: number, y: number, k: number) => void) => {
      const f = anim.frames[i]
      if (!f) return
      const im = spriteImage(weapon?.useSrc ? `${folder}/${SRC_DIR}/${f.sprite}` : `${folder}/${f.sprite}`, ver)
      if (!im.complete || !im.naturalWidth) return
      const ep = f.scale > 0 ? anim.ppu / f.scale : anim.ppu
      const w = im.naturalWidth / ep
      const h = im.naturalHeight / ep
      const x = actorX + f.offset[0] - w / 2
      const yb = actorY + f.offset[1]
      under?.(toX(x), toY(yb + h), unit / ep)
      g.globalAlpha = alpha
      g.drawImage(im, toX(x), toY(yb + h), w * unit, h * unit)
      g.globalAlpha = 1
      return { x, yb, w, h, ep, im }
    }
    const cur = mode === 'battle' ? frameIndexAt(anim.frames, t) : sel >= 0 ? sel : frameIndexAt(anim.frames, t)
    if (onion && mode === 'frame' && cur > 0) drawFrame(cur - 1, 0.28)
    const wp = weapon ? pointsAt(anim, weapon.data, cur) : null
    const drawMang = (half: 'back' | 'front', x: number, y: number, k: number) => {
      if (!wp || !weapon?.preview) return
      g.save()
      g.translate(x, y)
      g.scale(k, k)
      drawWrap(g, wp.p, weapon.data.fx, half)
      g.restore()
    }
    const r = drawFrame(cur, 1, (x, y, k) => drawMang('back', x, y, k))
    if (r) drawMang('front', toX(r.x), toY(r.yb + r.h), unit / r.ep)
    geo.current = r ? { i: cur, sx: toX(r.x), sy: toY(r.yb + r.h), k: unit / r.ep, im: r.im } : null
    if (r && weapon && mode === 'frame') {
      const P = (q: Pt) => [toX(r.x) + (q[0] * unit) / r.ep, toY(r.yb + r.h) + (q[1] * unit) / r.ep]
      // 앞 프레임의 선을 흐리게 (어디쯤 찍을지 보이게)
      const pv = cur > 0 ? pointsAt(anim, weapon.data, cur - 1) : null
      if (pv) {
        const [ax, ay] = P(pv.p.a)
        const [bx, by] = P(pv.p.b)
        g.save()
        g.strokeStyle = '#8f86ff66'
        g.setLineDash([2, 4])
        g.beginPath()
        g.moveTo(ax, ay)
        g.lineTo(bx, by)
        g.stroke()
        g.restore()
      }
      if (pendingA && pendingA.i === cur) {
        const [x, y] = P(pendingA.a)
        g.strokeStyle = '#e3b229'
        g.strokeRect(x - 6.5, y - 6.5, 13, 13)
        g.fillStyle = '#e3b229'
        g.font = '11px sans-serif'
        g.fillText(T('A — 이제 칼끝을 누르세요'), x + 10, y - 8)
      }
    }
    if (r && weapon) {
      if (wp) {
        if (mode === 'frame') {
          const P = (q: [number, number]) => [toX(r.x) + (q[0] * unit) / r.ep, toY(r.yb + r.h) + (q[1] * unit) / r.ep]
          const [ax, ay] = P(wp.p.a)
          const [bx, by] = P(wp.p.b)
          g.strokeStyle = wp.keyed ? '#e3b229' : '#e3b22966'
          g.setLineDash(wp.keyed ? [] : [4, 4])
          g.lineWidth = 1.5
          g.beginPath()
          g.moveTo(ax, ay)
          g.lineTo(bx, by)
          g.stroke()
          g.setLineDash([])
          g.lineWidth = 1
          for (const [x, y, l] of [[ax, ay, 'A'], [bx, by, 'B']] as [number, number, string][]) {
            g.fillStyle = wp.keyed ? '#e3b229' : '#0d0a08'
            g.strokeStyle = '#e3b229'
            g.fillRect(x - 5, y - 5, 10, 10)
            g.strokeRect(x - 5.5, y - 5.5, 11, 11)
            g.fillStyle = '#e3b229'
            g.font = '11px sans-serif'
            g.fillText(l, x + 8, y - 6)
          }
        }
      }
    }
    if (r && mode === 'frame') {
      g.strokeStyle = '#e3b22988'
      g.setLineDash([3, 3])
      g.strokeRect(toX(r.x), toY(r.yb + r.h), r.w * unit, r.h * unit)
      g.setLineDash([])
    }
    // 원점 표시
    g.fillStyle = '#e3b229'
    g.fillRect(toX(actorX) - 3, oy - 1, 7, 3)
  }, [anim, t, sel, ver, mode, onion, sim, view, tick, folder, weapon, pendingA])

  // 끌기: 왼쪽=프레임 이동, 가운데/오른쪽=화면 이동
  const onDown = (e: React.MouseEvent) => {
    e.preventDefault()
    if (weapon && e.button === 0 && mode === 'frame' && geo.current) return weaponDown(e)
    const pan = e.button !== 0 || mode === 'battle'
    let lx = e.clientX
    let ly = e.clientY
    let moved = false
    const mv = (ev: MouseEvent) => {
      const dx = ev.clientX - lx
      const dy = ev.clientY - ly
      lx = ev.clientX
      ly = ev.clientY
      moved = true
      if (pan) setView((v) => ({ ...v, px: v.px + dx, py: v.py + dy }))
      else onNudge(dx / unit, -dy / unit, false)
    }
    const up = () => {
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      if (!pan && moved) onNudge(0, 0, true)
    }
    window.addEventListener('mousemove', mv)
    window.addEventListener('mouseup', up)
  }

  // 무기 점: 점 근처를 끌면 그 점만, 빈 곳을 끌면 손잡이(A)→끝(B) 선을 새로 긋는다
  const weaponDown = (e: React.MouseEvent) => {
    const G = geo.current!
    const f = anim.frames[G.i]
    if (!f || !weapon) return
    const rect = wrap.current!.getBoundingClientRect()
    const toImg = (cx: number, cy: number): Pt => [
      Math.round(((cx - rect.left - G.sx) / G.k) * 10) / 10,
      Math.round(((cy - rect.top - G.sy) / G.k) * 10) / 10,
    ]
    // 칼날에 붙이기: 화면 14px 안의 칼날 픽셀로
    const px = weapon.snap ? pixelsOf(G.im) : null
    const snap = (q: Pt, from?: Pt): Pt => (px ? snapToBlade(px, q, 14 / G.k, from) : q)
    const cur = pointsAt(anim, weapon.data, G.i)
    const start = toImg(e.clientX, e.clientY)
    let grab: 'a' | 'b' | null = null
    if (cur?.keyed) {
      for (const k of ['a', 'b'] as const) {
        const q = cur.p[k]
        if (Math.hypot((q[0] - start[0]) * G.k, (q[1] - start[1]) * G.k) < 10) grab = k
      }
    }
    let p: WPoint = grab && cur ? { a: [...cur.p.a], b: [...cur.p.b] } : { a: start, b: start }
    let moved = false
    const set = (done: boolean) => weapon.onSet(f.sprite, p, done)
    if (grab) set(false)
    const mv = (ev: MouseEvent) => {
      const q = toImg(ev.clientX, ev.clientY)
      if (Math.hypot(q[0] - start[0], q[1] - start[1]) * G.k > 4) moved = true
      if (!moved) return
      p = grab === 'a' ? { a: q, b: p.b } : { a: p.a, b: q }
      set(false)
    }
    const up = () => {
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      if (moved) {
        // 끌어서 고치기·긋기: 놓을 때 칼날에 붙인다
        const a = grab === 'b' ? p.a : snap(p.a)
        p = { a, b: grab === 'a' ? p.b : snap(p.b, a) }
        set(true)
        setPendingA(null)
        if (weapon.quick && !grab) weapon.onAdvance()
        return
      }
      if (!weapon.quick || grab) return
      // 빨리 찍기: 첫 클릭 = 손잡이, 두 번째 클릭 = 끝 → 다음 프레임
      if (!pendingA || pendingA.i !== G.i) {
        setPendingA({ i: G.i, a: snap(start) })
        return
      }
      p = { a: pendingA.a, b: snap(start, pendingA.a) }
      setPendingA(null)
      set(true)
      weapon.onAdvance()
    }
    window.addEventListener('mousemove', mv)
    window.addEventListener('mouseup', up)
  }

  return (
    <div
      ref={wrap}
      className={`stage${drop ? ' drop' : ''}`}
      onMouseDown={onDown}
      onContextMenu={(e) => e.preventDefault()}
      onWheel={(e) => {
        const rect = wrap.current!.getBoundingClientRect()
        const mx = e.clientX - rect.left - rect.width / 2
        const my = e.clientY - rect.top - rect.height * 0.72
        const f = e.deltaY < 0 ? 1.12 : 1 / 1.12
        setView((v) => {
          const z = Math.max(0.2, Math.min(6, v.zoom * f))
          const k = z / v.zoom
          return { zoom: z, px: mx - (mx - v.px) * k, py: my - (my - v.py) * k }
        })
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDrop(true)
        }
      }}
      onDragLeave={() => setDrop(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDrop(false)
        if (e.dataTransfer.files.length) onDropFiles(e.dataTransfer.files)
      }}
    >
      <canvas ref={cv} />
      <div className="stage-hud">
        <button className="btn small" onClick={() => setView({ zoom: 1, px: 0, py: 0 })} onMouseDown={(e) => e.stopPropagation()}>
          {Math.round(view.zoom * 100)}%
        </button>
        <span className="faint">{weapon && mode === 'frame' ? (weapon.quick ? T('손잡이 → 칼끝 순서로 클릭하면 다음 프레임으로 · 점을 끌면 고치기 · 휠: 확대 · 오른쪽 끌기: 화면 이동') : T('끌어서 손잡이(A)→끝(B) 선 긋기 · 점을 끌면 고치기 · 휠: 확대 · 오른쪽 끌기: 화면 이동')) : mode === 'frame' ? T('왼쪽 끌기: 프레임 위치 · 휠: 확대 · 오른쪽 끌기: 화면 이동 · PNG 를 끌어다 놓으면 추가') : T('대략적인 전투 흉내 (실제 게임과 다를 수 있음)')}</span>
      </div>
    </div>
  )
}

export { itemStart }
