import { T } from './i18n'
import { useEffect, useRef, useState } from 'react'

// 테마: limbus(기본 — 그림 없이 스텐실·핏빛·머스터드) / moe(림버스 모에 — 마스코트 그림과 장밋빛 강조).
// 값은 이 브라우저에만 저장(localStorage). <html data-theme> 로 CSS 가 바뀐다.
export type ThemeCode = 'limbus' | 'moe'
const KEY = 'letheide.theme'

export const THEMES: { code: ThemeCode; name: () => string; hint: () => string }[] = [
  { code: 'limbus', name: () => T('기본'), hint: () => T('림버스 느낌 · 그림 없이 글자와 색만') },
  { code: 'moe', name: () => T('림버스 모에'), hint: () => T('마스코트 그림과 장밋빛 강조') },
]

export function currentTheme(): ThemeCode {
  try {
    return localStorage.getItem(KEY) === 'moe' ? 'moe' : 'limbus'
  } catch {
    return 'limbus'
  }
}

/** 화면을 그리기 전에 부른다 (main.tsx) — 깜빡임 없이 바로 적용 */
export function applyTheme(code: ThemeCode = currentTheme()) {
  document.documentElement.dataset.theme = code
  const moe = code === 'moe'
  for (const l of document.querySelectorAll<HTMLLinkElement>('link[rel=icon]')) {
    const s = l.getAttribute('sizes')
    l.href = moe ? (s === '48x48' ? '/favicon-moe-48.png' : '/icon-moe-192.png') : s === '48x48' ? '/favicon-48.png' : '/icon-192.png'
  }
}

export function setTheme(code: ThemeCode) {
  try {
    localStorage.setItem(KEY, code)
  } catch {
    /* 사생활 보호 창 등 — 이번 화면에만 */
  }
  applyTheme(code)
}

/** 언어 고르기 옆의 테마 고르기 */
export function ThemePicker() {
  const [open, setOpen] = useState(false)
  const [cur, setCur] = useState(currentTheme)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  return (
    <div className="langpick" ref={box}>
      <button className="langbtn" onClick={() => setOpen((v) => !v)} title={T('테마')}>
        <span className="tglyph" aria-hidden />
        {cur === 'moe' ? 'MOE' : 'LC'}
        <span className="car" />
      </button>
      {open && (
        <div className="langmenu thememenu">
          {THEMES.map((t) => (
            <button
              key={t.code}
              className={t.code === cur ? 'on' : ''}
              onClick={() => {
                setTheme(t.code)
                setCur(t.code)
                setOpen(false)
              }}
            >
              <span className={`sw ${t.code}`} aria-hidden />
              <span className="tn">
                {t.name()}
                <small>{t.hint()}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
