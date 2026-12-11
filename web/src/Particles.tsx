// .particle.json 미리보기 + 유니티 빌드 요청.
// 미리보기는 유니티 ParticleSystem 의 흔한 설정만 흉내 낸 근사치다 (모양·색·크기 감 잡기용).
import { T } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { api, type LinkStatus } from './api'
import type { Doc } from './CodeEditor'
import { parseLoose } from './importer'
import { useToast } from './ui'

type Spec = Record<string, unknown>

export const PARTICLE_TEMPLATE = "{\n  // " + T("유니티 파티클 설정 — 저장하면 오른쪽 미리보기가 바뀌어요. 키 설명은 MCP guide topic=vfx 와 같아요.") + "\n  \"duration\": 0.6,\n  \"lifetime\": [0.3, 0.6],\n  \"speed\": [3, 6],\n  \"size\": [0.15, 0.35],\n  \"color\": \"#ffd27a\",\n  \"bursts\": [{ \"time\": 0, \"count\": 40 }],\n  \"shape\": { \"type\": \"sphere\", \"radius\": 0.1 },\n  \"colorOverLifetime\": [{ \"t\": 0, \"alpha\": 1 }, { \"t\": 0.7, \"color\": \"#ff6a3a\" }, { \"t\": 1, \"alpha\": 0 }],\n  \"sizeOverLifetime\": [{ \"t\": 0, \"v\": 1 }, { \"t\": 1, \"v\": 0.2 }],\n  \"drag\": 2,\n  \"blend\": \"additive\",\n  \"render\": \"stretched\",\n  \"stretch\": { \"length\": 1.5, \"speed\": 0.05 }\n}\n"

const num = (v: unknown, d: number) => (typeof v === 'number' ? v : d)
const range = (v: unknown, a: number, b: number): [number, number] => {
  if (Array.isArray(v)) return [num(v[0], a), num(v[1] ?? v[0], b)]
  if (typeof v === 'number') return [v, v]
  return [a, b]
}
const rnd = ([a, b]: [number, number]) => a + Math.random() * (b - a)

function hexRGB(h: unknown): [number, number, number] {
  const s = typeof h === 'string' ? h.replace('#', '') : 'ffffff'
  const n = parseInt(s.length === 3 ? s.replace(/./g, (c) => c + c) : s.slice(0, 6), 16)
  return isNaN(n) ? [255, 255, 255] : [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

// 시간 t(0~1) 에서 키 목록 보간
function lerpKeys(keys: { t: number; v: number }[], t: number, d: number) {
  if (!keys.length) return d
  if (t <= keys[0].t) return keys[0].v
  for (let i = 1; i < keys.length; i++)
    if (t <= keys[i].t) {
      const a = keys[i - 1],
        b = keys[i]
      return a.v + ((b.v - a.v) * (t - a.t)) / Math.max(1e-6, b.t - a.t)
    }
  return keys[keys.length - 1].v
}

interface Sys {
  s: Spec
  children: Sys[]
  rgb: [number, number, number]
  alphaKeys: { t: number; v: number }[]
  colKeys: { t: number; c: [number, number, number] }[]
  sizeKeys: { t: number; v: number }[]
  img?: HTMLImageElement
  ox: number
  oy: number
  scale: number
  parts: P[]
  emitted: number
  bursts: { time: number; count: number; done: boolean }[]
}
interface P {
  x: number
  y: number
  vx: number
  vy: number
  age: number
  life: number
  size: number
  rot: number
  spin: number
  rgb: [number, number, number]
}

function makeSys(s: Spec, base: string, px = 0, py = 0, pscale = 1): Sys {
  const pos = Array.isArray(s.position) ? s.position : []
  const scale = pscale * (num(s.scale, 1) || 1)
  const col = Array.isArray(s.colorOverLifetime) ? (s.colorOverLifetime as Spec[]) : []
  const sys: Sys = {
    s,
    rgb: hexRGB(s.color),
    alphaKeys: col.filter((k) => typeof k.alpha === 'number').map((k) => ({ t: num(k.t, 0), v: num(k.alpha, 1) })),
    colKeys: col.filter((k) => typeof k.color === 'string').map((k) => ({ t: num(k.t, 0), c: hexRGB(k.color) })),
    sizeKeys: Array.isArray(s.sizeOverLifetime) ? (s.sizeOverLifetime as Spec[]).map((k) => ({ t: num(k.t, 0), v: num(k.v, 1) })) : [],
    ox: px + num(pos[0], 0) * pscale,
    oy: py + num(pos[1], 0) * pscale,
    scale,
    parts: [],
    emitted: 0,
    bursts: Array.isArray(s.bursts) ? (s.bursts as Spec[]).map((b) => ({ time: num(b.time, 0), count: num(b.count, 10), done: false })) : [],
    children: [],
  }
  if (typeof s.texture === 'string' && s.texture) {
    const img = new Image()
    img.src = api.rawUrl(base + '/' + s.texture)
    sys.img = img
  }
  if (Array.isArray(s.children)) sys.children = (s.children as Spec[]).map((c) => makeSys(c, base, sys.ox, sys.oy, scale))
  return sys
}

function spawn(sys: Sys) {
  const s = sys.s
  const shape = (s.shape as Spec) || {}
  const type = (shape.type as string) || 'sphere'
  const radius = num(shape.radius, 0.05)
  const angle = (num(shape.angle, 25) * Math.PI) / 180
  const rotZ = Array.isArray(shape.rotation) ? (num(shape.rotation[2], 0) * Math.PI) / 180 : 0
  let x = 0,
    y = 0,
    dx = 0,
    dy = 1
  const a = Math.random() * Math.PI * 2
  if (type === 'cone') {
    const off = (Math.random() * 2 - 1) * angle
    x = (Math.random() * 2 - 1) * radius
    dx = Math.sin(off)
    dy = Math.cos(off)
  } else if (type === 'edge') {
    x = (Math.random() * 2 - 1) * radius
  } else if (type === 'box') {
    const sc = Array.isArray(shape.scale) ? shape.scale : [1, 1]
    x = (Math.random() - 0.5) * num(sc[0], 1)
    y = (Math.random() - 0.5) * num(sc[1], 1)
    dx = 0
    dy = 1
  } else {
    // sphere·hemisphere·circle: 화면에선 원
    const r = radius * Math.sqrt(Math.random())
    x = Math.cos(a) * r
    y = Math.sin(a) * r
    dx = Math.cos(a)
    dy = type === 'hemisphere' ? Math.abs(Math.sin(a)) : Math.sin(a)
  }
  const c = Math.cos(rotZ),
    sn = Math.sin(rotZ)
  ;[dx, dy] = [dx * c - dy * sn, dx * sn + dy * c]
  ;[x, y] = [x * c - y * sn, x * sn + y * c]
  const sp = rnd(range(s.speed, 1, 3))
  const rot = range(s.rotation, 0, 0)
  const spin = range(s.spinSpeed, 0, 0)
  sys.parts.push({
    x: sys.ox + x * sys.scale,
    y: sys.oy + y * sys.scale,
    vx: dx * sp * sys.scale,
    vy: dy * sp * sys.scale,
    age: 0,
    life: Math.max(0.01, rnd(range(s.lifetime, 0.4, 0.8))),
    size: rnd(range(s.size, 0.2, 0.4)) * sys.scale,
    rot: (rnd(rot) * Math.PI) / 180,
    spin: (rnd(spin) * Math.PI) / 180,
    rgb: sys.rgb,
  })
  sys.emitted++
}

function step(sys: Sys, t: number, dt: number) {
  const s = sys.s
  const dur = Math.max(0.05, num(s.duration, 1))
  const loop = s.loop === true
  const tt = loop ? t % dur : t
  const max = num(s.maxParticles, 300)
  if (loop || t <= dur) {
    const rate = num(s.rate, 0)
    const want = Math.floor((loop ? t : Math.min(t, dur)) * rate)
    while (sys.emitted < want && sys.parts.length < max) spawn(sys)
    for (const b of sys.bursts) {
      if (loop && tt < b.time) b.done = false
      if (!b.done && tt >= b.time) {
        b.done = true
        for (let i = 0; i < b.count && sys.parts.length < max; i++) spawn(sys)
      }
    }
  }
  const g = num(s.gravity, 0) * 9.81 * sys.scale
  const drag = num(s.drag, 0)
  const noise = (s.noise as Spec) || null
  for (const p of sys.parts) {
    p.age += dt
    p.vy -= g * dt
    if (drag) {
      const k = Math.max(0, 1 - drag * dt)
      p.vx *= k
      p.vy *= k
    }
    if (noise) {
      const st = num(noise.strength, 0.5) * sys.scale
      p.vx += (Math.random() - 0.5) * st * 20 * dt
      p.vy += (Math.random() - 0.5) * st * 20 * dt
    }
    p.x += p.vx * dt
    p.y += p.vy * dt
    p.rot += p.spin * dt
  }
  sys.parts = sys.parts.filter((p) => p.age < p.life)
  for (const c of sys.children) step(c, t, dt)
}

function colorAt(sys: Sys, p: P, k: number): [number, number, number] {
  const ck = sys.colKeys
  if (!ck.length) return p.rgb
  const keys = [{ t: 0, c: p.rgb }, ...ck.filter((x) => x.t > 0)]
  let a = keys[0],
    b = keys[keys.length - 1]
  for (let i = 1; i < keys.length; i++)
    if (k <= keys[i].t) {
      a = keys[i - 1]
      b = keys[i]
      break
    }
  if (k >= b.t) return b.c
  const f = (k - a.t) / Math.max(1e-6, b.t - a.t)
  return [0, 1, 2].map((i) => a.c[i] + (b.c[i] - a.c[i]) * f) as [number, number, number]
}

function draw(ctx: CanvasRenderingContext2D, sys: Sys, ppu: number, cx: number, cy: number) {
  const s = sys.s
  ctx.globalCompositeOperation = s.blend === 'additive' ? 'lighter' : 'source-over'
  const stretched = s.render === 'stretched'
  const st = (s.stretch as Spec) || {}
  const sheet = Array.isArray(s.sheet) ? [Math.max(1, num(s.sheet[0], 1)), Math.max(1, num(s.sheet[1], 1))] : [1, 1]
  for (const p of sys.parts) {
    const k = p.age / p.life
    const alpha = Math.max(0, Math.min(1, lerpKeys(sys.alphaKeys, k, 1)))
    const size = p.size * lerpKeys(sys.sizeKeys, k, 1) * ppu
    const [r, g, b] = colorAt(sys, p, k)
    ctx.save()
    ctx.translate(cx + p.x * ppu, cy - p.y * ppu)
    ctx.globalAlpha = alpha
    if (stretched) {
      const sp = Math.hypot(p.vx, p.vy)
      ctx.rotate(-Math.atan2(p.vy, p.vx))
      const len = size * num(st.length, 2) + sp * num(st.speed, 0.1) * ppu
      ctx.scale(len / size, 1)
    } else ctx.rotate(-p.rot)
    if (sys.img?.complete && sys.img.naturalWidth) {
      const fw = sys.img.naturalWidth / sheet[0],
        fh = sys.img.naturalHeight / sheet[1]
      const frame = Math.min(sheet[0] * sheet[1] - 1, Math.floor(k * sheet[0] * sheet[1]))
      ctx.drawImage(sys.img, (frame % sheet[0]) * fw, Math.floor(frame / sheet[0]) * fh, fw, fh, -size / 2, -size / 2, size, size)
      if (r + g + b < 765) {
        ctx.globalCompositeOperation = 'multiply'
        ctx.fillStyle = `rgb(${r},${g},${b})`
        ctx.fillRect(-size / 2, -size / 2, size, size)
        ctx.globalCompositeOperation = s.blend === 'additive' ? 'lighter' : 'source-over'
      }
    } else {
      const grd = ctx.createRadialGradient(0, 0, 0, 0, 0, size / 2)
      grd.addColorStop(0, `rgba(${r},${g},${b},1)`)
      grd.addColorStop(1, `rgba(${r},${g},${b},0)`)
      ctx.fillStyle = grd
      ctx.beginPath()
      ctx.arc(0, 0, size / 2, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }
  for (const c of sys.children) draw(ctx, c, ppu, cx, cy)
}

function totalTime(s: Spec): number {
  const own = num(s.duration, 1) + range(s.lifetime, 0.4, 0.8)[1]
  const kids = Array.isArray(s.children) ? (s.children as Spec[]).map(totalTime) : []
  return Math.max(own, ...kids)
}

export function ParticlePanel({ doc, base, hosted, onAccount }: { doc: Doc; base: string; hosted: boolean; onAccount: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [spec, setSpec] = useState<Spec | null>(null)
  const [err, setErr] = useState('')
  const [zoom, setZoom] = useState(120)
  const [bg, setBg] = useState<'dark' | 'light'>('dark')
  const [replay, setReplay] = useState(0)

  useEffect(() => {
    const read = () => {
      try {
        const v = parseLoose(doc.model.getValue())
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(T('최상위가 { } 여야 해요'))
        setSpec(v as Spec)
        setErr('')
      } catch (e) {
        setErr((e as Error).message)
      }
    }
    read()
    let t = 0
    const sub = doc.model.onDidChangeContent(() => {
      clearTimeout(t)
      t = window.setTimeout(read, 250)
    })
    return () => {
      sub.dispose()
      clearTimeout(t)
    }
  }, [doc])

  useEffect(() => {
    const cv = canvas.current
    if (!cv || !spec) return
    const ctx = cv.getContext('2d')!
    let sys = makeSys(spec, base)
    let start = performance.now()
    let last = start
    let raf = 0
    const loopLen = spec.loop === true ? 4 : totalTime(spec) + 0.6
    const frame = (now: number) => {
      const w = cv.clientWidth,
        h = cv.clientHeight
      if (cv.width !== w * devicePixelRatio) {
        cv.width = w * devicePixelRatio
        cv.height = h * devicePixelRatio
      }
      ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
      let t = (now - start) / 1000
      if (t > loopLen) {
        sys = makeSys(spec, base)
        start = now
        t = 0
      }
      step(sys, t, Math.min(0.05, (now - last) / 1000))
      last = now
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = 1
      ctx.fillStyle = bg === 'dark' ? '#0b0908' : '#bdb2a3'
      ctx.fillRect(0, 0, w, h)
      // 1 유닛 격자와 원점
      ctx.strokeStyle = bg === 'dark' ? '#1d1612' : '#a89c8c'
      ctx.lineWidth = 1
      const cx = w / 2,
        cy = h * 0.62
      for (let x = cx % zoom; x < w; x += zoom) {
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, h)
        ctx.stroke()
      }
      for (let y = cy % zoom; y < h; y += zoom) {
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
        ctx.stroke()
      }
      ctx.strokeStyle = '#e3b229'
      ctx.beginPath()
      ctx.moveTo(cx - 6, cy)
      ctx.lineTo(cx + 6, cy)
      ctx.moveTo(cx, cy - 6)
      ctx.lineTo(cx, cy + 6)
      ctx.stroke()
      draw(ctx, sys, zoom, cx, cy)
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [spec, zoom, bg, replay, base])

  return (
    <div className="ptl">
      <div className="ptl-bar">
        <span className="dim">{T("미리보기 (근사치)")}</span>
        <span style={{ flex: 1 }} />
        <button className="btn small" onClick={() => setReplay((n) => n + 1)}>
          
          {T("다시")}
        </button>
        <button className="btn small" onClick={() => setBg((b) => (b === 'dark' ? 'light' : 'dark'))}>
          
          {T("배경")}
        </button>
        <input type="range" min={40} max={300} value={zoom} onChange={(e) => setZoom(+e.target.value)} title={T('확대 (격자 1칸 = 1 유닛)')} />
      </div>
      <canvas ref={canvas} className="ptl-canvas" />
      {err && <div className="note err ptl-err">{err}</div>}
      <BuildBox base={base} hosted={hosted} onAccount={onAccount} />
    </div>
  )
}

const STATUS: Record<string, string> = { queued: T('대기'), running: T('빌드 중'), done: T('완료'), failed: T('실패') }

function BuildBox({ base, hosted, onAccount }: { base: string; hosted: boolean; onAccount: () => void }) {
  const [st, setSt] = useState<LinkStatus | null>(null)
  const toast = useToast()
  useEffect(() => {
    if (!hosted) return
    let stop = false
    const tick = () =>
      api
        .link()
        .then((s) => !stop && setSt(s))
        .catch(() => {})
        .finally(() => !stop && setTimeout(tick, 2500))
    tick()
    return () => {
      stop = true
    }
  }, [hosted])
  if (!hosted)
    return <div className="ptl-build faint">{T("유니티 번들 빌드는 사이트 + 연결 프로그램에서 돼요.")}</div>
  const jobs = (st?.jobs ?? []).filter((j) => j.dir === base).slice(0, 3)
  const build = async () => {
    try {
      const r = await api.buildVfx(base)
      toast(T("빌드를 맡겼어요 → {0}", r.out.split('/').pop()), 'ok')
    } catch (e) {
      toast((e as Error).message, 'err')
    }
  }
  return (
    <div className="ptl-build">
      <div className="row-form">
        <button className="btn primary" onClick={build}>
          
          {T("이 캐릭터 파티클 빌드")}
        </button>
        <span className={st?.connected ? 'ok-text' : 'faint'} style={{ cursor: 'pointer' }} onClick={onAccount}>
          {st ? (st.connected ? T("연결됨 · {0}", st.info.unityMsg) : T('연결 프로그램 꺼짐 — 켜는 법')) : '…'}
        </span>
      </div>
      <div className="faint">{T("vfx/ 안 .particle.json 전부 → 번들 하나. CharacterVFX.json props 에서 \"prefab\": \"파일이름\" 으로 씀.")}</div>
      {jobs.map((j) => (
        <details key={j.id} open={j.status !== 'done'}>
          <summary className={j.status === 'failed' ? 'err' : j.status === 'done' ? 'ok-text' : ''}>
            {STATUS[j.status] ?? j.status} · {new Date(j.updated * 1000).toLocaleTimeString()}
          </summary>
          {j.log && <pre className="mono ptl-log">{j.log}</pre>}
        </details>
      ))}
    </div>
  )
}
