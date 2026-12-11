import { T } from './i18n'
import { useEffect, useState } from 'react'
import { api } from './api'
import { useToast } from './ui'

export function pngInfo(buf: ArrayBuffer): { w: number; h: number; trouble: string; desc: string } | null {
  const b = new Uint8Array(buf)
  if (b.length < 33 || b[0] !== 0x89 || b[1] !== 0x50) return null
  const dv = new DataView(buf)
  const w = dv.getUint32(16)
  const h = dv.getUint32(20)
  const depth = b[24]
  const ctype = b[25]
  const inter = b[28]
  const types: Record<number, string> = { 0: T('흑백'), 2: 'RGB', 3: T('팔레트'), 4: T('흑백+알파'), 6: 'RGBA' }
  let trouble = ''
  if (ctype === 3) trouble = T('팔레트(인덱스) PNG')
  else if (depth === 16) trouble = T('16비트 PNG')
  else if (inter) trouble = T('인터레이스 PNG')
  return { w, h, trouble, desc: T("{0} {1}비트{2}", types[ctype] ?? ctype, depth, inter ? ' 인터레이스' : '') }
}

export function ImageView({ path, version, onChanged }: { path: string; version: number; onChanged: () => void }) {
  const [info, setInfo] = useState<ReturnType<typeof pngInfo>>(null)
  const [zoom, setZoom] = useState(1)
  const [v, setV] = useState(version)
  const toast = useToast()
  useEffect(() => {
    fetch(api.rawUrl(path, v), { cache: 'no-store' })
      .then((r) => r.arrayBuffer())
      .then((b) => setInfo(pngInfo(b)))
  }, [path, v])
  const convert = async () => {
    const b = await fetch(api.rawUrl(path, Date.now())).then((r) => r.arrayBuffer())
    const r = await api.write(path, b)
    toast(r.converted || T('이미 괜찮은 형식이에요'), 'ok')
    setV(Date.now())
    onChanged()
  }
  return (
    <div className="imgview">
      <div className="bar">
        <span className="mono">{path.split('/').pop()}</span>
        {info && (
          <span>
            {info.w} × {info.h} · {info.desc}
          </span>
        )}
        {info && <span className="dim">{T("ppu 200 기준")}{' '}{(info.w / 200).toFixed(2)} × {(info.h / 200).toFixed(2)} {' '}{T("칸")}</span>}
        {info?.trouble && (
          <>
            <span style={{ color: 'var(--err)' }}>{info.trouble} {' '}{T("— 게임이 못 읽어요")}</span>
            <button className="btn small primary" onClick={convert}>
              
              {T("8비트 RGBA 로 변환")}
            </button>
          </>
        )}
        <span style={{ marginLeft: 'auto' }} />
        {[0.5, 1, 2, 4].map((z) => (
          <button key={z} className={`btn small${zoom === z ? ' primary' : ''}`} onClick={() => setZoom(z)}>
            {z}×
          </button>
        ))}
      </div>
      <div className="stage">
        <img src={api.rawUrl(path, v)} style={{ width: info ? info.w * zoom : undefined }} />
      </div>
    </div>
  )
}

export function AudioView({ path }: { path: string }) {
  return (
    <div className="empty">
      <div className="mono">{path.split('/').pop()}</div>
      <audio controls src={api.rawUrl(path, Date.now())} style={{ width: 420 }} />
    </div>
  )
}
