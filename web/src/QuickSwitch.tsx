import { useEffect, useRef, useState } from 'react'
import { T } from './i18n'
import type { ServerState } from './api'
import { ago, sortMods } from './Start'

// 빠른 전환 (Ctrl+P · 위쪽 모드 이름): 이름 일부를 치고 Enter 로 다른 모드 열기
export function QuickSwitch({ state, current, onPick, onHome, onClose }: { state: ServerState; current: string; onPick: (mod: string) => void; onHome: () => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  // 지금 연 모드는 맨 뒤로 — 바로 Enter 하면 직전에 보던 모드로 간다
  const mods = sortMods(state.mods.filter((m) => m.name !== current), state.lastMod === current ? '' : state.lastMod)
    .concat(state.mods.filter((m) => m.name === current))
    .filter((m) => words.every((w) => m.name.toLowerCase().includes(w)))
  const items = [...mods.map((m) => ({ key: m.name, m })), { key: '', m: null }]

  useEffect(() => setSel(0), [q])
  useEffect(() => {
    list.current?.children[sel]?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  const go = (i: number) => {
    const it = items[i]
    if (!it) return
    onClose()
    if (!it.m) onHome()
    else if (it.m.name !== current) onPick(it.m.name)
  }

  return (
    <div className="modal-back qs-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="qs">
        <input
          className="field"
          autoFocus
          value={q}
          placeholder={T('모드 이름 검색')}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(items.length - 1, s + 1)))
            else if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(0, s - 1)))
            else if (e.key === 'Enter') (e.preventDefault(), go(sel))
            else if (e.key === 'Escape') (e.preventDefault(), onClose())
          }}
        />
        <div className="qs-list" ref={list}>
          {items.map((it, i) => (
            <button key={it.key || '~home'} className={(i === sel ? 'on ' : '') + (it.m ? '' : 'home')} onMouseEnter={() => setSel(i)} onClick={() => go(i)}>
              {it.m ? (
                <>
                  <span className="n">{it.m.name}</span>
                  {it.m.name === current && <span className="cur">{T('지금 연 모드')}</span>}
                  <span className="c">{it.m.opened ? ago(it.m.opened) : ''}</span>
                </>
              ) : (
                <span className="n">{T('시작 화면으로 (새 모드 · 가져오기)')}</span>
              )}
            </button>
          ))}
          {!mods.length && <div className="note">{T('"{0}" 이 든 모드가 없어요', q)}</div>}
        </div>
        <div className="qs-foot faint">{T('↑↓ 고르기 · Enter 열기 · Esc 닫기')}</div>
      </div>
    </div>
  )
}
