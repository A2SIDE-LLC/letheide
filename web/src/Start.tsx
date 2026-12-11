import { T } from './i18n'
import { InstallApp } from './InstallApp'
import { LangPicker } from './LangPicker'
import { ThemePicker } from './Theme'
import { useEffect, useState, type ReactNode } from 'react'
import { api, type LinkStatus, type ServerState } from './api'
import { DumpUpload, LinkPanel, McpPanel, logout } from './Account'
import { useToast } from './ui'
import { ModImportCard } from './ModImport'

// 시작 화면: 가운데는 내 모드(바로 열기 · 새로 만들기), 오른쪽은 준비 상태(덤프 · AI · 연결 프로그램)
export function Start({ state, onPick, onReload }: { state: ServerState; onPick: (mod: string) => void; onReload: () => void }) {
  const [dir, setDir] = useState(state.letheDir)
  const [name, setName] = useState('')
  const [tpl, setTpl] = useState(true)
  const [err, setErr] = useState('')
  const [link, setLink] = useState<LinkStatus | null>(null)
  const toast = useToast()

  useEffect(() => {
    if (state.hosted) api.link().then(setLink).catch(() => {})
  }, [state.hosted])

  const setLethe = async () => {
    setErr('')
    try {
      await api.setLetheDir(dir)
      onReload()
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  const create = async () => {
    setErr('')
    try {
      await api.newMod(name.trim(), tpl)
      toast(T("모드 \"{0}\" 를 만들었어요", name.trim()), 'ok')
      onPick(name.trim())
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  const remove = async (mod: string) => {
    const msg = state.hosted
      ? T('모드 "{0}" 를 지울까요?\n휴지통으로 옮기고, 게임에 넣어 둔 것도 다음 연결 때 빠져요.', mod)
      : T('모드 "{0}" 를 지울까요?\n폴더는 휴지통으로 옮겨져요.', mod)
    if (!confirm(msg)) return
    setErr('')
    try {
      await api.deleteMod(mod)
      toast(T('모드 "{0}" 를 휴지통으로 옮겼어요', mod), 'ok')
      onReload()
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  // 튜토리얼: 'Tutorial' 모드를 만들고(있으면 그대로) 안내 창을 켠 채 연다
  // 튜토리얼: 이어 하기면 마지막 Tutorial* 모드, 새로면 비어 있는 이름(Tutorial, Tutorial-2 …)으로 만든다
  const tuts = state.mods.filter((m) => /^Tutorial(-\d+)?$/.test(m.name)).map((m) => m.name)
  const tutorial = async (fresh: boolean) => {
    setErr('')
    try {
      let name = tuts.includes(state.lastMod) ? state.lastMod : tuts[tuts.length - 1]
      if (fresh || !name) {
        name = 'Tutorial'
        for (let n = 2; state.mods.some((m) => m.name === name); n++) name = `Tutorial-${n}`
        await api.newMod(name, false)
      }
      localStorage.setItem(`letheide.tutOn.${name}`, '1')
      onPick(name)
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  // 최근에 연 모드를 맨 앞에
  const [q, setQ] = useState('')
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const mods = sortMods(state.mods, state.lastMod).filter((m) => words.every((w) => m.name.toLowerCase().includes(w)))
  const [view, setView] = useState<'list' | 'card'>(() => (localStorage.getItem('letheide.modView') === 'list' ? 'list' : 'card'))
  const [panel, setPanel] = useState<'' | 'new' | 'import' | 'tut'>('')
  const first = state.mods.length === 0

  const steps: { k: string; title: string; ok: boolean; state: string; body: ReactNode; optional?: boolean }[] = state.hosted
    ? [
        {
          k: 'dump',
          title: T('게임 데이터'),
          ok: state.hasDump,
          state: state.hasDump ? T('올라가 있음') : T('필요'),
          body: <DumpUpload hasDump={state.hasDump} onDone={() => location.reload()} />,
        },
        { k: 'mcp', title: T('AI 연결 (MCP)'), ok: true, state: T('주소 보기'), body: <McpPanel /> },
        {
          k: 'link',
          title: T('연결 프로그램'),
          ok: !!link?.connected,
          state: link?.connected ? T('켜져 있음') : T('선택 · 꺼져 있음'),
          body: <LinkPanel />,
          optional: true,
        },
      ]
    : [
        {
          k: 'dir',
          title: T('Lethe 폴더'),
          ok: state.ready,
          state: state.ready ? T('찾음') : T('필요'),
          body: (
            <div className="mcp">
              <div className="row-form">
                <input className="field mono" value={dir} onChange={(e) => setDir(e.target.value)} placeholder="…/Limbus Company/BepInEx/plugins/Lethe" />
                <button className="btn" onClick={setLethe}>
                  
                  {T("적용")}
                </button>
              </div>
              {!state.ready && <div className="note err">{T("Lethe 폴더를 찾지 못했어요. 게임 폴더나 BepInEx 폴더를 넣어도 됩니다.")}</div>}
            </div>
          ),
        },
        {
          k: 'dump',
          title: T('게임 데이터'),
          ok: state.hasDump,
          state: state.hasDump ? T('있음') : T('필요'),
          body: <div className="note">{T("게임 메인 화면에서 0 키를 눌러 dumpedData 를 만든 뒤 다시 켜 주세요. 자동완성 · 추천 · 검사가 덤프를 씁니다.")}</div>,
        },
      ]
  // 처음엔 아직 안 된 첫 단계를 펼쳐 둔다
  const [open, setOpen] = useState<string>(() => steps.find((s) => !s.ok && !s.optional)?.k ?? '')

  return (
    <div className="start">
      <div className="front-art dim" aria-hidden />
      <div className="dash">
        <header className="dash-head">
          <h1 className="stencil small">LETHE IDE</h1>
          <span className="grow" />
          <InstallApp />
          <ThemePicker />
          <LangPicker />
          {state.hosted && (
            <>
              {state.user?.avatar && <img className="avatar" src={state.user.avatar} alt="" />}
              <span>{state.user?.name}</span>
              <button className="btn ghost small" onClick={logout}>
                
                {T("로그아웃")}
              </button>
            </>
          )}
        </header>

        <main className="dash-mods">
          {first ? (
            <>
              <div className="dash-title">{T("내 모드")}</div>
              <div className="modgrid">
            <div className="modcard new">
              <div className="n">{T("새 모드")}</div>
              <input
                className="field"
                value={name}
                autoFocus={!first}
                disabled={!state.ready}
                onChange={(e) => setName(e.target.value)}
                placeholder={T('모드 이름 (영문 권장)')}
                onKeyDown={(e) => e.key === 'Enter' && name.trim() && create()}
              />
              {!state.hosted && (
                <label className="check">
                  <input type="checkbox" checked={tpl} onChange={(e) => setTpl(e.target.checked)} /> {' '}{T("ModTemplate 구조로 시작")}
                </label>
              )}
              <button className="btn primary" disabled={!name.trim() || !state.ready} onClick={create}>
                {T("만들기")}
              </button>
            </div>
            <div className="modcard tutcard">
              <div className="n">{T('처음이에요')}</div>
              <div className="s">{T('튜토리얼 — 모드 하나를 같이 만들면서 모든 기능을 단계별로 배워요')}</div>
              <div className="tut-again">
                {tuts.length > 0 && (
                  <button className="btn small primary" onClick={() => tutorial(false)} disabled={!state.ready}>
                    {T('이어 하기')}
                  </button>
                )}
                <button className={'btn small' + (tuts.length ? '' : ' primary')} onClick={() => tutorial(true)} disabled={!state.ready}>
                  {tuts.length ? T('새로 처음부터') : T('시작')}
                </button>
              </div>
            </div>
            <ModImportCard
              ready={state.ready}
              hosted={!!state.hosted}
              link={link}
              onDone={(mod) => {
                onReload()
                onPick(mod)
              }}
            />
              </div>
            </>
          ) : (
            <>
              <div className="modbar">
                <span className="dash-title">
                  {T("내 모드")}
                  <span className="faint">{words.length ? `${mods.length} / ${state.mods.length}` : state.mods.length}</span>
                </span>
                <input
                  className="field modsearch"
                  type="search"
                  value={q}
                  autoFocus={state.mods.length > 6}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && mods.length > 0 && (mods.length === 1 || words.length)) onPick(mods[0].name)
                    if (e.key === 'Escape') setQ('')
                  }}
                  placeholder={T('모드 이름 검색')}
                />
                <span className="grow" />
                <span className="seg">
                  {(['list', 'card'] as const).map((v) => (
                    <button key={v} className={view === v ? 'on' : ''} onClick={() => (setView(v), localStorage.setItem('letheide.modView', v))}>
                      {v === 'list' ? T('목록') : T('카드')}
                    </button>
                  ))}
                </span>
                <button className={'btn' + (panel === 'tut' ? ' on' : '')} onClick={() => setPanel(panel === 'tut' ? '' : 'tut')}>
                  {T('튜토리얼')}
                </button>
                <button className={'btn' + (panel === 'import' ? ' on' : '')} onClick={() => setPanel(panel === 'import' ? '' : 'import')}>
                  {T('가져오기')}
                </button>
                <button className={'btn primary' + (panel === 'new' ? ' on' : '')} onClick={() => setPanel(panel === 'new' ? '' : 'new')}>
                  {T('+ 새 모드')}
                </button>
              </div>
              {panel && (
                <div className="modpanel">
                  {panel === 'new' ? (
            <div className="modcard new">
              <div className="n">{T("새 모드")}</div>
              <input
                className="field"
                value={name}
                autoFocus={!first}
                disabled={!state.ready}
                onChange={(e) => setName(e.target.value)}
                placeholder={T('모드 이름 (영문 권장)')}
                onKeyDown={(e) => e.key === 'Enter' && name.trim() && create()}
              />
              {!state.hosted && (
                <label className="check">
                  <input type="checkbox" checked={tpl} onChange={(e) => setTpl(e.target.checked)} /> {' '}{T("ModTemplate 구조로 시작")}
                </label>
              )}
              <button className="btn primary" disabled={!name.trim() || !state.ready} onClick={create}>
                {T("만들기")}
              </button>
            </div>
                  ) : panel === 'tut' ? (
            <div className="modcard tutcard">
              <div className="n">{T('처음이에요')}</div>
              <div className="s">{T('튜토리얼 — 모드 하나를 같이 만들면서 모든 기능을 단계별로 배워요')}</div>
              <div className="tut-again">
                {tuts.length > 0 && (
                  <button className="btn small primary" onClick={() => tutorial(false)} disabled={!state.ready}>
                    {T('이어 하기')}
                  </button>
                )}
                <button className={'btn small' + (tuts.length ? '' : ' primary')} onClick={() => tutorial(true)} disabled={!state.ready}>
                  {tuts.length ? T('새로 처음부터') : T('시작')}
                </button>
              </div>
            </div>
                  ) : (
            <ModImportCard
              ready={state.ready}
              hosted={!!state.hosted}
              link={link}
              onDone={(mod) => {
                onReload()
                onPick(mod)
              }}
            />
                  )}
                </div>
              )}
              {words.length > 0 && !mods.length && <div className="note">{T('"{0}" 이 든 모드가 없어요', q)}</div>}
              {view === 'list' ? (
                <div className="modlist2">
                  {mods.map((m) => (
                    <div key={m.name} className={'mrow' + (m.name === state.lastMod ? ' last' : '')}>
                      <button className="mopen" onClick={() => onPick(m.name)} disabled={!state.ready}>
                        <ModThumb m={m} />
                        <span className="n">{m.name}</span>
                        <span className="tag">{m.disabled ? T('꺼짐') : ''}</span>
                        <span className="c">{m.files ?? 0} {T('파일')}</span>
                        <span className="c">{m.mtime ? T('{0} 고침', ago(m.mtime)) : ''}</span>
                        <span className="c">{m.opened ? T('{0} 열어 봄', ago(m.opened)) : T('안 열어 봄')}</span>
                      </button>
                      <button className="moddel" title={T('모드 지우기')} onClick={() => remove(m.name)} disabled={!state.ready}>
                        {T('지우기')}
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="modgrid">
                  {mods.map((m) => (
                    <div key={m.name} className="modwrap">
                      <button className={'modcard pic' + (m.name === state.lastMod ? ' last' : '')} onClick={() => onPick(m.name)} disabled={!state.ready}>
                        <ModThumb m={m} />
                        <div className="n">{m.name}</div>
                        <div className="s">
                          {m.disabled ? T('꺼짐 (DISABLED_)') : `${m.files ?? 0} ${T('파일')}` + (m.opened ? ' · ' + T('{0} 열어 봄', ago(m.opened)) : '')}
                        </div>
                        <div className="go">{T("열기")}</div>
                      </button>
                      <button className="moddel" title={T('모드 지우기')} onClick={() => remove(m.name)} disabled={!state.ready}>
                        {T('지우기')}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
          {err && <div className="note err">{err}</div>}
        </main>

        <aside className="dash-rail">
          <div className="dash-title">
            {T("준비")}
          </div>
          {steps.map((s) => (
            <div key={s.k} className={'step' + (open === s.k ? ' open' : '')}>
              <button className="step-head" onClick={() => setOpen(open === s.k ? '' : s.k)}>
                <span className={'mark' + (s.ok ? ' ok' : s.optional ? ' opt' : '')} />
                <span className="t">{s.title}</span>
                <span className={s.ok || s.optional ? 'st' : 'st need'}>{s.state}</span>
              </button>
              {open === s.k && <div className="step-body">{s.body}</div>}
            </div>
          ))}
        </aside>
      </div>
    </div>
  )
}

// 최근에 연 순서 → 최근에 고친 순서 → 이름
export function sortMods<M extends { name: string; mtime?: number; opened?: number }>(list: M[], last?: string): M[] {
  return [...list].sort(
    (a, b) =>
      Number(b.name === last) - Number(a.name === last) ||
      (b.opened ?? 0) - (a.opened ?? 0) ||
      (b.mtime ?? 0) - (a.mtime ?? 0) ||
      a.name.localeCompare(b.name),
  )
}

export function ago(sec: number) {
  const d = Math.max(0, Date.now() / 1000 - sec)
  if (d < 60) return T('방금')
  if (d < 3600) return T('{0}분 전', Math.floor(d / 60))
  if (d < 86400) return T('{0}시간 전', Math.floor(d / 3600))
  if (d < 86400 * 30) return T('{0}일 전', Math.floor(d / 86400))
  return new Date(sec * 1000).toLocaleDateString()
}

// 모드 대표 그림 (서버가 cg_ > info_ > profile_ > 아무 그림 순으로 골라 준다). 없으면 이름 첫 글자
function ModThumb({ m }: { m: { name: string; thumb?: string; mtime?: number } }) {
  const [bad, setBad] = useState(false)
  if (!m.thumb || bad) return <span className="mthumb none">{m.name.replace(/[^A-Za-z0-9가-힣]/g, '').slice(0, 2) || '?'}</span>
  return (
    <span className="mthumb">
      <img src={api.rawUrl(m.thumb, m.mtime)} alt="" loading="lazy" onError={() => setBad(true)} />
    </span>
  )
}
