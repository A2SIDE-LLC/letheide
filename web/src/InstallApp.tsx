import { T } from './i18n'
import { useEffect, useState } from 'react'

// 웹앱(PWA): 크롬·엣지는 beforeinstallprompt 를 주고, 그걸 눌러야 설치 창이 뜬다.
// 이 이벤트는 화면이 그려지기 전에 올 수 있어서 main.tsx 가 미리 잡아 둔다 (setupInstall).
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
let pending: InstallEvent | null = null
const subs = new Set<() => void>()
const notify = () => subs.forEach((f) => f())

export const standalone = () => window.matchMedia('(display-mode: standalone)').matches

export function setupInstall() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    pending = e as InstallEvent
    notify()
  })
  window.addEventListener('appinstalled', () => {
    pending = null
    notify()
  })
  // 로컬 개발 서버(vite)에선 서비스 워커를 안 쓴다 — 고친 화면이 캐시에 묶이지 않게
  if ('serviceWorker' in navigator && !import.meta.env.DEV) {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}))
  }
}

/** 설치할 수 있을 때만 보이는 [앱으로 설치] 버튼 */
export function InstallApp() {
  const [, bump] = useState(0)
  useEffect(() => {
    const f = () => bump((n) => n + 1)
    subs.add(f)
    return () => {
      subs.delete(f)
    }
  }, [])
  if (!pending || standalone()) return null
  return (
    <button
      className="btn ghost"
      title={T('브라우저 주소창 없이 따로 창으로 띄워요. 바탕화면·시작 메뉴에 아이콘이 생겨요')}
      onClick={async () => {
        const e = pending
        if (!e) return
        await e.prompt()
        await e.userChoice.catch(() => null)
        pending = null
        notify()
      }}
    >
      {T('앱으로 설치')}
    </button>
  )
}
