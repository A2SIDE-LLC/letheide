import { T } from './i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type ApplyStatus } from './api'
import { useToast } from './ui'

// [게임에 적용]: 이 모드를 지금 모습 그대로 게임 BepInEx/plugins/Lethe/mods/<모드> 에만 넣는다 (연결 프로그램이 받아 감).
// 고치는 중인 파일은 다시 누를 때까지 게임에 안 들어간다.
export function GameApply({ mod, ver, beforeApply }: { mod: string; ver: number; beforeApply: () => Promise<void> }) {
  const [st, setSt] = useState<ApplyStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const toast = useToast()

  // 연결 프로그램이 꺼져 있으면 적용해도 게임에 안 들어간다 — 버튼 옆에 늘 보이게
  const [link, setLink] = useState<{ connected: boolean; gen: number } | null>(null)
  const refresh = useCallback(() => {
    api.applyStatus(mod).then(setSt, () => {})
    api.link().then((l) => setLink({ connected: !!l.connected, gen: l.info?.gen ?? 0 }), () => {})
  }, [mod])
  useEffect(refresh, [refresh, ver])
  useEffect(() => {
    const t = setInterval(refresh, 8000)
    return () => clearInterval(t)
  }, [refresh])
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  // 연결 프로그램이 이 적용 번호까지 받았는지 잠깐 지켜본다
  const watch = async (gen: number, connected: boolean, done: string) => {
    if (!connected) {
      toast(T('적용해 뒀어요. 연결 프로그램을 켜면 게임에 들어갑니다.'))
      return
    }
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 1500))
      const l = await api.link().catch(() => null)
      if ((l?.info.gen ?? 0) >= gen) {
        toast(done, 'ok')
        return
      }
      if (l && !l.info.gen && i >= 4) break // 0.1 은 번호를 안 알려 준다
    }
    toast(T('적용해 뒀어요. 연결 프로그램이 곧 받아 갑니다 (0.2 이상이면 여기서 확인돼요).'))
  }

  const apply = async () => {
    setBusy(true)
    try {
      await beforeApply()
      const r = await api.apply(mod)
      refresh()
      await watch(r.gen, r.connected, T('게임 Lethe/mods/{0} 에 넣었어요 — 게임에서 8 키로 다시 읽으세요', mod))
    } catch (e) {
      toast((e as Error).message, 'err')
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    setOpen(false)
    if (!confirm(T('게임 Lethe/mods 에서 {0} 을(를) 뺄까요? 사이트의 모드는 그대로 남아요.', mod))) return
    try {
      const r = await api.applyRemove(mod)
      refresh()
      await watch(r.gen, r.connected, T('게임에서 {0} 을(를) 뺐어요', mod))
    } catch (e) {
      toast((e as Error).message, 'err')
    }
  }
  const setAuto = async (on: boolean) => {
    setOpen(false)
    await api.applyAuto(on).catch((e) => toast((e as Error).message, 'err'))
    refresh()
    toast(on ? T('자동 반영을 켰어요 — 저장하면 바로 게임에 들어갑니다') : T('자동 반영을 껐어요 — [게임에 적용] 을 눌러야 들어갑니다'), 'ok')
  }

  const label = st?.auto ? T('게임에 자동 반영') : T('게임에 적용')
  const state = !st ? '' : st.auto ? T('저장하는 대로 게임에 들어가요') : !st.applied ? T('아직 게임에 없음') : st.changed ? T('게임과 다른 파일 {0}개', st.changed) : T('게임과 같음')

  return (
    <div className="gameapply" ref={box}>
      <button
        className={'btn ga-main' + (st && !st.auto && (st.changed || !st.applied) ? ' due' : '')}
        disabled={busy || st?.auto}
        onClick={apply}
        title={T('게임 폴더의 BepInEx/plugins/Lethe/mods/{0} 에만 씁니다 · {1}', mod, state)}
      >
        <span className="ga-dot" />
        {busy ? T('적용 중…') : label}
        {st && !st.auto && st.changed > 0 && <span className="ga-n" title={T('게임에 아직 안 들어간 바뀐 파일 {0}개', st.changed)}>{st.changed}</span>}
      </button>
      <button className="btn ga-car" onClick={() => setOpen((v) => !v)} aria-label={T('게임 적용 설정')}>
        <span className="car" />
      </button>
      {link && !link.connected && (
        <span className="ga-off" title={T('적용해도 게임에 안 들어가요. 계정 · MCP 에서 연결 프로그램을 받아 켜 주세요.')}>
          {T('연결 프로그램 꺼짐')}
        </span>
      )}
      {link?.connected && st && !st.auto && st.applied && link.gen > 0 && link.gen < st.gen && (
        <span className="ga-off wait" title={T('연결 프로그램이 아직 이 적용본을 받아 가지 않았어요')}>
          {T('게임으로 보내는 중')}
        </span>
      )}
      {open && (
        <div className="langmenu ga-menu">
          <div className="ga-state">{state}</div>
          {st?.applied && !st.auto && <button onClick={remove}>{T('게임에서 빼기')}</button>}
          <button onClick={() => setAuto(!st?.auto)}>{st?.auto ? T('자동 반영 끄기 — 버튼으로만') : T('자동 반영 켜기 — 저장하면 바로')}</button>
        </div>
      )}
    </div>
  )
}
