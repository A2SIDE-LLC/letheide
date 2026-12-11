import { T } from './i18n'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

// ── 토스트 ──
type Toast = { id: number; text: string; tone: 'ok' | 'err' | '' }
const ToastCtx = createContext<(text: string, tone?: 'ok' | 'err' | '') => void>(() => {})
export const useToast = () => useContext(ToastCtx)

export function ToastHost({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([])
  const n = useRef(0)
  const push = useCallback((text: string, tone: 'ok' | 'err' | '' = '') => {
    const id = ++n.current
    setList((l) => [...l, { id, text, tone }])
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), tone === 'err' ? 7000 : 3500)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast">
        {list.map((t) => (
          <div key={t.id} className={t.tone}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

// ── 대화상자 ──
export function Modal({ title, children, onClose, footer }: { title: string; children: ReactNode; onClose: () => void; footer?: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <header>{title}</header>
        <div className="body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  )
}

/** 한 줄 입력 받기 */
export function Prompt({ title, label, initial, onOk, onClose, okText = T('확인') }: { title: string; label?: string; initial?: string; onOk: (v: string) => void; onClose: () => void; okText?: string }) {
  const [v, setV] = useState(initial ?? '')
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{T("취소")}</button>
          <button className="btn primary" onClick={() => v.trim() && onOk(v.trim())}>{okText}</button>
        </>
      }
    >
      {label && <div className="dim">{label}</div>}
      <input ref={ref} className="field" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && v.trim() && onOk(v.trim())} />
    </Modal>
  )
}

// ── 우클릭 메뉴 ──
export type MenuItem = { label: string; onClick: () => void; disabled?: boolean } | 'sep'
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  useEffect(() => {
    const c = () => onClose()
    window.addEventListener('mousedown', c)
    window.addEventListener('blur', c)
    return () => {
      window.removeEventListener('mousedown', c)
      window.removeEventListener('blur', c)
    }
  }, [onClose])
  const top = Math.min(y, window.innerHeight - items.length * 26 - 10)
  return (
    <div className="ctxmenu" style={{ left: x, top }} onMouseDown={(e) => e.stopPropagation()}>
      {items.map((it, i) =>
        it === 'sep' ? (
          <hr key={i} />
        ) : (
          <button
            key={i}
            disabled={it.disabled}
            onClick={() => {
              onClose()
              it.onClick()
            }}
          >
            {it.label}
          </button>
        ),
      )}
    </div>
  )
}

// ── 아이콘 (선 하나짜리 SVG) ──
const S = { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3 } as const
export const Icon = {
  folder: (open?: boolean) => (
    <svg {...S} style={{ color: '#b48a6a' }}>
      {open ? <path d="M1.5 4.5h4l1.5 1.5h7.5v7.5h-13z M1.5 7h13" /> : <path d="M1.5 3.5h4.5l1.5 1.5h7v8.5h-13z" />}
    </svg>
  ),
  json: () => (
    <svg {...S} style={{ color: '#e3b229' }}>
      <path d="M5.5 2.5c-1.5 0-1.5 1-1.5 2.5s-1 2-2 2.5c1 .5 2 1 2 2.5s0 2.5 1.5 2.5M10.5 2.5c1.5 0 1.5 1 1.5 2.5s1 2 2 2.5c-1 .5-2 1-2 2.5s0 2.5-1.5 2.5" />
    </svg>
  ),
  image: () => (
    <svg {...S} style={{ color: '#8fb87a' }}>
      <path d="M2 2.5h12v11H2z M2 11l3.5-3.5 3 3 2-2L14 12" />
      <circle cx="10.5" cy="5.5" r="1.2" />
    </svg>
  ),
  audio: () => (
    <svg {...S} style={{ color: '#6f9fd8' }}>
      <path d="M2.5 6v4h2.5l3.5 3V3L5 6z M11 5.5c1 1.5 1 3.5 0 5 M12.8 3.8c2 2.5 2 6 0 8.4" />
    </svg>
  ),
  file: () => (
    <svg {...S} style={{ color: '#9b8b79' }}>
      <path d="M3.5 1.5h6l3 3v10h-9z M9.5 1.5v3h3" />
    </svg>
  ),
  motion: () => (
    <svg {...S} style={{ color: '#d8443a' }}>
      <path d="M2 2.5h12v11H2z M5 2.5v11 M11 2.5v11 M2 6h3 M11 6h3 M2 10h3 M11 10h3" />
    </svg>
  ),
  lua: () => (
    <svg {...S} style={{ color: '#6f9fd8' }}>
      <circle cx="8" cy="8" r="5.5" />
      <circle cx="9.8" cy="6.2" r="1.4" />
    </svg>
  ),
}

export function iconFor(name: string, dir: boolean, open?: boolean) {
  if (dir) return Icon.folder(open)
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  if (ext === 'json') return Icon.json()
  if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) return Icon.image()
  if (['wav', 'ogg', 'mp3'].includes(ext)) return Icon.audio()
  if (ext === 'lua') return Icon.lua()
  return Icon.file()
}
