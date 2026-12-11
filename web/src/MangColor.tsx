import { T } from './i18n'
import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { parseLoose } from './importer'
import { Modal, useToast } from './ui'

// 망(望) 색: 원작 망 고리(주황)를 이 유닛만 다른 색으로. 게임 쪽은 LetheHotEnums 플러그인(0.3+)이 custom_mang/*.json 을 읽어 칠한다.
type Entry = { unit?: number; appearance?: string; color: string }
const VANILLA = '#ff9e40'
const PRESETS = [VANILLA, '#b9a4ff', '#7fd0ff', '#ff4f5e', '#7dffb0', '#f4f1ff']

export function MangColor({ mod, unit, name, onClose, onDone }: { mod: string; unit: string; name?: string; onClose: () => void; onDone: (paths: string[], main?: string) => void }) {
  const path = `${mod}/custom_mang/${mod}.json`
  const toast = useToast()
  const [doc, setDoc] = useState<{ colors: Entry[] } | null>(null)
  const [color, setColor] = useState(VANILLA)
  const [had, setHad] = useState(false)
  const cv = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    api
      .read(path)
      .then((t) => parseLoose(t) as { colors?: Entry[] })
      .catch(() => ({ colors: [] }))
      .then((d) => {
        const colors = Array.isArray(d?.colors) ? d.colors : []
        setDoc({ colors })
        const mine = colors.find((e) => String(e.unit) === unit)
        if (mine) {
          setColor(mine.color)
          setHad(true)
        }
      })
  }, [path, unit])

  // 미리보기: 세운 칼에 고리 3개 (뒤 반쪽 → 칼 → 앞 반쪽)
  useEffect(() => {
    const c = cv.current
    if (!c) return
    const g = c.getContext('2d')!
    g.clearRect(0, 0, c.width, c.height)
    g.fillStyle = '#0d0a10'
    g.fillRect(0, 0, c.width, c.height)
    const cx = c.width / 2
    const rings = [0, -1, 1].map((k, i) => ({ y: c.height / 2 + k * 34, r: 30 * [1, 1.1, 1.05][i] }))
    const half = (front: boolean) => {
      for (const { y, r } of rings) {
        g.save()
        g.lineCap = 'round'
        g.globalAlpha = front ? 1 : 0.7
        g.shadowColor = color
        g.shadowBlur = 12
        g.strokeStyle = color
        g.lineWidth = 3
        for (let i = 0; i < 2; i++) {
          g.beginPath()
          g.ellipse(cx, y, r, r * 0.3, 0, front ? 0 : Math.PI, front ? Math.PI : Math.PI * 2)
          g.stroke()
        }
        g.shadowBlur = 0
        g.strokeStyle = '#fff1dc'
        g.lineWidth = 1.2
        g.beginPath()
        g.ellipse(cx, y, r, r * 0.3, 0, front ? 0 : Math.PI, front ? Math.PI : Math.PI * 2)
        g.stroke()
        g.restore()
      }
    }
    half(false)
    g.fillStyle = '#c9cbd6'
    g.fillRect(cx - 2, 18, 4, c.height - 46)
    g.fillStyle = '#3a3340'
    g.fillRect(cx - 10, c.height - 30, 20, 4)
    g.fillRect(cx - 3, c.height - 26, 6, 18)
    half(true)
  }, [color, doc])

  const save = async (remove = false) => {
    if (!doc) return
    const colors = doc.colors.filter((e) => String(e.unit) !== unit)
    if (!remove) colors.push({ unit: Number(unit), color })
    await api.write(path, JSON.stringify({ colors }, null, 2) + '\n')
    toast(remove ? T('망 색을 원작으로 돌렸어요') : T('망 색을 저장했어요 — 게임에서 8 키 뒤 다음 스킬부터 바뀌어요'), 'ok')
    onDone([path], path)
    onClose()
  }

  return (
    <Modal
      title={T('망(望) 색 — {0}', name ? `${unit} ${name}` : unit)}
      onClose={onClose}
      footer={
        <>
          {had && (
            <button className="btn ghost" onClick={() => save(true)}>
              {T('원작 색으로')}
            </button>
          )}
          <span className="grow" />
          <button className="btn" onClick={onClose}>
            {T('취소')}
          </button>
          <button className="btn primary" disabled={!doc} onClick={() => save()}>
            {T('저장')}
          </button>
        </>
      }
    >
      <div className="mangcolor">
        <canvas ref={cv} width={160} height={200} />
        <div className="fields">
          <label className="fld">
            <span className="lb">{T('색')}</span>
            <input type="color" className="field" value={color} onChange={(e) => setColor(e.target.value)} />
            <span className="mono">{color}</span>
          </label>
          <div className="swatches">
            {PRESETS.map((p) => (
              <button key={p} className={p === color ? 'on' : ''} style={{ background: p }} title={p === VANILLA ? T('원작 주황') : p} onClick={() => setColor(p)} />
            ))}
          </div>
          <p className="faint">{T('원작 망 고리(Fx_BaseFx_Mang)의 색만 바꿔요. 망을 만드는 스킬(CreateMang…)이 있는 유닛에서만 보여요.')}</p>
          <p className="faint">{T('게임에 LetheHotEnums 플러그인 0.3 이상이 있어야 해요. 저장하면 {0} 에 들어가요.', `custom_mang/${mod}.json`)}</p>
        </div>
      </div>
    </Modal>
  )
}
