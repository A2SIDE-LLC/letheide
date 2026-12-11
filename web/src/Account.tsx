// 사이트 모드: 로그인 화면, 내 MCP 주소, 게임 데이터 올리기
import { T, lang } from './i18n'
import { LangPicker } from './LangPicker'
import { ThemePicker } from './Theme'
import { useEffect, useRef, useState } from 'react'
import { api, type LinkStatus, type SiteInfo } from './api'
import { useToast } from './ui'

// 연결 프로그램 최신판 (link/main.go 의 version). 0.x 한 자리라 글자 비교로 충분
export const LINK_LATEST = '0.3.8'

export function Login({ site }: { site: SiteInfo }) {
  const [name, setName] = useState('')
  return (
    <div className="front">
      <div className="front-art" aria-hidden />
      <div className="front-lang">
        <ThemePicker />
        <LangPicker />
      </div>
      <div className="front-main">
        <h1 className="stencil">
          LETHE
          <br />
          IDE
        </h1>
        <p className="tag">Build Limbus mods in your browser. No Unity required.</p>
        <p className="tag-ko">{T("게임 데이터 · 텍스트 · 모션을 한 곳에서. 내 AI 를 MCP 로 붙여 같이 만들어요.")}</p>
        <div className="front-login">
          {site.discord ? (
            <a className="btn-y" href="/auth/discord">
              
              {T("디스코드로 로그인")}
            </a>
          ) : (
            <div className="note">{T("디스코드 로그인이 아직 설정되지 않았어요.")}</div>
          )}
          {site.devLogin && (
            <form
              className="row-form"
              onSubmit={(e) => {
                e.preventDefault()
                location.href = `/auth/dev?name=${encodeURIComponent(name || 'dev')}`
              }}
            >
              <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder={T('개발용 이름')} />
              <button className="btn">{T("개발용 로그인")}</button>
            </form>
          )}
        </div>
        <ol className="feats">
          <li>
            <b>{T("게임 데이터 · 텍스트")}</b>{T("원작 ID 자동완성과 추천, 저장 전 검사")}
          </li>
          <li>
            <b>{T("모션 스튜디오")}</b>{T("PNG 프레임으로 스킬 모션 만들기")}
          </li>
          <li>
            <b>{T("AI 연결")}</b>{T("내 MCP 주소로 Claude 같은 AI 와 같이 작업")}
          </li>
          <li>
            <b>{T("파티클")}</b>{T("연결 프로그램이 유니티 빌드를 대신")}
          </li>
        </ol>
        <div className="fine">{T("디스코드에서는 이름과 프로필 사진만 받아요. 모드 파일은 계정별로 따로 저장됩니다.")}</div>
      </div>
    </div>
  )
}

// DumpUpload 는 dumpedData 폴더를 zip 으로 받는다.
export function DumpUpload({ hasDump, onDone }: { hasDump: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const toast = useToast()
  const send = async (file: File) => {
    if (!/\.zip$/i.test(file.name)) {
      toast(T('dumpedData 폴더를 zip 으로 압축해서 올려 주세요'), 'err')
      return
    }
    setBusy(T("올리는 중… ({0}MB)", (file.size / 1048576).toFixed(0)))
    try {
      const r = await api.uploadDump(file)
      toast(T("게임 데이터 {0}개 파일을 받았어요. 색인을 새로 만듭니다", r.files), 'ok')
      onDone()
    } catch (e) {
      toast((e as Error).message, 'err')
    } finally {
      setBusy('')
    }
  }
  return (
    <div
      className="dropzone"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        const f = e.dataTransfer.files[0]
        if (f) send(f)
      }}
    >
      <div className="note">
        {hasDump ? T('게임 데이터가 올라가 있어요. 게임이 업데이트되면 새로 올려 주세요.') : T('자동완성·검사·원작 복제에 게임 데이터(dumpedData)가 필요해요.')}
      </div>
      <ol className="steps">
        <li>
          
          {T("게임 메인 화면에서")}{' '}<span className="kbd">0</span> {' '}{T("키 →")}{' '}<span className="mono">BepInEx/plugins/Lethe/dumpedData</span> {' '}{T("가 생겨요")}
        </li>
        <li>{T("그 폴더를 zip 으로 압축 (limbus_data · limbus_locale 의 .json 만 씁니다)")}</li>
        <li>{T("여기로 끌어다 놓거나 아래 버튼")}</li>
      </ol>
      <button className="btn" disabled={!!busy} onClick={() => input.current?.click()}>
        {busy || (hasDump ? T('zip 다시 올리기') : T('zip 올리기'))}
      </button>
      <input ref={input} type="file" accept=".zip" hidden onChange={(e) => e.target.files?.[0] && send(e.target.files[0])} />
    </div>
  )
}

const CLIENTS = [
  { k: 'claude', label: 'claude.ai' },
  { k: 'code', label: 'Claude Code' },
  { k: 'cursor', label: T('Cursor 등') },
] as const

export function McpPanel() {
  const [site, setSite] = useState<SiteInfo | null>(null)
  const [show, setShow] = useState(false)
  const [armed, setArmed] = useState(false)
  const [client, setClient] = useState<(typeof CLIENTS)[number]['k']>('claude')
  const toast = useToast()
  useEffect(() => {
    api.site().then(setSite)
  }, [])
  const url = site?.user?.mcpUrl ?? ''
  if (!url) return <div className="dim">{T("불러오는 중…")}</div>
  const shown = show ? url : url.replace(/\/mcp\/.*/, '/mcp/' + '•'.repeat(12))
  const copy = (t: string) => navigator.clipboard.writeText(t).then(() => toast(T('복사했어요'), 'ok'))
  const regen = async () => {
    if (!armed) {
      setArmed(true)
      setTimeout(() => setArmed(false), 4000)
      return
    }
    setArmed(false)
    const r = await api.newToken().catch((e) => (toast((e as Error).message, 'err'), null))
    if (r) setSite({ ...site!, user: { ...site!.user!, mcpUrl: r.mcpUrl } })
  }
  const cmd = `claude mcp add --transport http lethe ${url}`
  const json = JSON.stringify({ mcpServers: { lethe: { url } } }, null, 2)
  return (
    <div className="mcp">
      <div className="note">{T("내 AI 가 이 주소로 내 모드 파일을 읽고 쓰고, 원작 데이터를 찾고, 검사까지 해요. 주소가 곧 열쇠라 남에게 보이지 마세요.")}</div>
      <div className="row-form">
        <input className="field mono" readOnly value={shown} onFocus={() => setShow(true)} />
        <button className="btn" onClick={() => copy(url)}>
          
          {T("복사")}
        </button>
        <button className={armed ? 'btn danger' : 'btn'} onClick={regen} title={T('주소가 새면 새로 만들기 — 지금 주소로 붙은 AI 는 끊겨요')}>
          {armed ? T('정말 바꾸기') : T('새 주소')}
        </button>
      </div>
      <div className="seg">
        {CLIENTS.map((c) => (
          <button key={c.k} className={client === c.k ? 'on' : ''} onClick={() => setClient(c.k)}>
            {c.label}
          </button>
        ))}
      </div>
      {client === 'claude' && (
        <ol className="steps">
          <li>{T("claude.ai → 설정 → 커넥터 → 커스텀 커넥터 추가")}</li>
          <li>{T("이름은 아무거나(예: Lethe), URL 에 위 주소 붙여넣기")}</li>
          <li>{T("대화에서 \"내 Lethe 모드에 … 만들어 줘\" 라고 하면 돼요")}</li>
        </ol>
      )}
      {client === 'code' && (
        <div className="codebox">
          <pre className="mono">{show ? cmd : cmd.replace(url, shown)}</pre>
          <button className="btn" onClick={() => copy(cmd)}>
            
            {T("복사")}
          </button>
        </div>
      )}
      {client === 'cursor' && (
        <div className="codebox">
          <div className="faint">{T("Streamable HTTP 를 받는 클라이언트 설정(mcp.json 등)에:")}</div>
          <pre className="mono">{show ? json : json.replace(url, shown)}</pre>
          <button className="btn" onClick={() => copy(json)}>
            
            {T("복사")}
          </button>
        </div>
      )}
    </div>
  )
}

export function logout() {
  api.logout().then(() => location.reload())
}

// LinkPanel 은 연결 프로그램(letheide-link) 상태와 받는 곳
export function LinkPanel() {
  const [st, setSt] = useState<LinkStatus | null>(null)
  useEffect(() => {
    let stop = false
    const tick = () =>
      api
        .link()
        .then((s) => !stop && setSt(s))
        .catch(() => {})
        .finally(() => !stop && setTimeout(tick, 3000))
    tick()
    return () => {
      stop = true
    }
  }, [])
  const ago = (t: number) => {
    const s = Math.max(0, Math.round(Date.now() / 1000 - t))
    return s < 60 ? T("{0}초 전", s) : s < 3600 ? T("{0}분 전", Math.round(s / 60)) : new Date(t * 1000).toLocaleString()
  }
  return (
    <div className="mcp">
      <div className="note">
        
        {T("PC 에서 켜 두면 ① [게임에 적용] 한 모드를 게임 Lethe/mods 폴더에 넣고 ② 게임 데이터(dumpedData)가 바뀌면 알아서 올리고 ③ 유니티 파티클 번들을 대신 빌드해요.")}
      </div>
      {st?.connected ? (
        <div className="linkstat">
          <div>
            <b className="ok-text">{T("연결됨")}</b> · v{st.info.version} · {st.info.os}
          </div>
          {st.info.version < LINK_LATEST && <div className="note err">{T("새 버전({0})이 있어요. 아래에서 다시 받아 바꿔 주세요 — 게임 테스트·Motions 보조 플러그인 자동 설치가 됩니다.", LINK_LATEST)}</div>}
          <div className="mono faint">{st.info.letheDir}</div>
          <div>{st.info.unityMsg}</div>
          {st.info.viewer && (
            <div className="row-form">
              <a className="btn" href={st.info.viewer + (st.info.viewer.includes('?') ? '&' : '?') + 'lang=' + lang} target="_blank" rel="noreferrer">{T("에셋 보기 열기")}</a>
              <span className="faint">{T("게임 안의 그림·프리팹·글을 내 컴에서만 열어 봐요 (UABEA 대신). 게임이 켜져 있어야 해요.")}</span>
            </div>
          )}
          {st.info.synced > 0 && <div className="faint">{T("마지막 동기화")}{' '}{ago(st.info.synced)}</div>}
        </div>
      ) : (
        <div className="linkstat">
          <b className="dim">{T("꺼져 있음")}</b>
          {st && st.seen > 0 && <span className="faint"> {' '}{T("· 마지막 연결")}{' '}{ago(st.seen)}</span>}
        </div>
      )}
      <div className="row-form">
        <a className="btn" href="/download/letheide-link.exe" download>
          
          {T("윈도우용 받기")}
        </a>
        <a className="btn" href="/download/letheide-link" download>
          
          {T("리눅스용 받기")}
        </a>
      </div>
      <ol className="steps">
        <li>{T("받은 프로그램을 실행하고, 위 'MCP 주소' 를 붙여넣기 (한 번만)")}</li>
        <li>{T("Lethe 폴더는 알아서 찾아요. 못 찾으면 게임 폴더 경로를 물어봐요")}</li>
        <li>
          
          {T("파티클 빌드까지 쓰려면 유니티")}{' '}<span className="mono">{st?.unityVersion ?? '…'}</span> {' '}{T("이 필요해요 — Unity Hub 로그인 후")}{' '}
          <span className="mono">letheide-link --install-unity</span>
        </li>
      </ol>
    </div>
  )
}
