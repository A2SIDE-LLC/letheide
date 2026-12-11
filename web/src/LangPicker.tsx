import { useEffect, useRef, useState } from 'react'
import { LANGS, lang, setLang } from './i18n'

// 언어 고르기: 상단 막대 · 시작 화면 · 로그인 화면 오른쪽 위
export function LangPicker() {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  return (
    <div className="langpick" ref={box}>
      <button className="langbtn" onClick={() => setOpen((v) => !v)} title="Language">
        <span className="glyph" aria-hidden />
        {lang.toUpperCase()}
        <span className="car" />
      </button>
      {open && (
        <div className="langmenu">
          {LANGS.map((l) => (
            <button key={l.code} className={l.code === lang ? 'on' : ''} onClick={() => l.code !== lang && setLang(l.code)}>
              <span className="c">{l.code.toUpperCase()}</span>
              {l.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
