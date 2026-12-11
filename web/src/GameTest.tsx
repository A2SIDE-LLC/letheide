// 게임 테스트: 연결 프로그램이 사용자 PC 의 게임에서 시험 전투를 돌리고 결과·화면을 올린다 (서버 gametest.go)
import { T } from './i18n'
import { useEffect, useState } from 'react'
import { api, type LinkStatus, type TestDetail, type TestItem } from './api'
import { LINK_LATEST } from './Account'

const STATUS: Record<string, [string, string]> = {
  ok: [T('통과'), 'ok'],
  fail: [T('실패'), 'error'],
  stall: [T('멈춤'), 'error'],
  timeout: [T('시간 초과'), 'warning'],
  error: [T('실행기 오류'), 'error'],
}

const STEP: Record<string, string> = {
  start: T('시작'),
  reload: T('8 키 새로고침'),
  reloadWaitLobby: T('전투에서 나가는 중'),
  toLobby: T('로비로 가는 중'),
  waitLobby: T('로비 기다리는 중'),
  waitBattle: T('전투 들어가는 중'),
  battle: T('전투 중'),
  exiting: T('전투 끝내는 중'),
}

const hhmm = (t: number) => {
  const d = new Date(t * 1000)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

// "S1" / "S3, defense" / "auto" 줄 → 라운드별 지정
function parseActions(text: string, unit: number): unknown[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l, i, a) => l !== '' || i < a.length - 1)
    .map((l) => {
      if (l === '' || l.toLowerCase() === 'auto') return 'auto'
      return l
        .split(/[,\s]+/)
        .filter(Boolean)
        .map((s) => ({ unit, skill: /^\d+$/.test(s) ? Number(s) : s }))
    })
}

export function GameTestPanel({ mod, onClose }: { mod: string; onClose: () => void }) {
  const [link, setLink] = useState<LinkStatus | null>(null)
  const [tests, setTests] = useState<TestItem[]>([])
  const [sel, setSel] = useState<string>('')
  const [detail, setDetail] = useState<TestDetail | null>(null)
  const [big, setBig] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [pid, setPid] = useState(() => localStorage.getItem('letheide.test.pid') ?? '')
  const [rounds, setRounds] = useState(3)
  const [actions, setActions] = useState('S1\nS2\nauto')
  const [dataOnly, setDataOnly] = useState(false)
  const [applyFirst, setApplyFirst] = useState(true)
  const [restart, setRestart] = useState('auto')

  // 연결 상태·진행 중인 작업은 3초마다
  useEffect(() => {
    let stop = false
    const tick = () =>
      api
        .link()
        .then((s) => !stop && setLink(s))
        .catch(() => {})
        .finally(() => !stop && setTimeout(tick, 3000))
    tick()
    return () => {
      stop = true
    }
  }, [])
  const running = link?.jobs?.find((j) => j.kind === 'test' && (j.status === 'queued' || j.status === 'running'))
  const loadTests = () =>
    api
      .tests()
      .then((r) => setTests(r.tests ?? []))
      .catch(() => {})
  useEffect(() => {
    loadTests()
  }, [running?.id])
  useEffect(() => {
    if (!sel && tests[0]) setSel(tests[0].id)
  }, [tests])
  useEffect(() => {
    setDetail(null)
    if (sel) api.test(sel).then(setDetail).catch(() => {})
  }, [sel, tests])

  // 게임이 이상한 상태로 멈춰 '진행 중' 이 안 풀릴 때
  const stop = async (game: boolean) => {
    if (!running) return
    setErr('')
    setBusy(true)
    try {
      await api.cancelTest(running.id, game)
      setLink(await api.link())
    } catch (e) {
      setErr(String((e as Error).message ?? e))
    } finally {
      setBusy(false)
    }
  }

  const run = async () => {
    setErr('')
    const n = Number(pid)
    if (!n) {
      setErr(T('인격 ID 를 넣어 주세요 (예: 10150)'))
      return
    }
    localStorage.setItem('letheide.test.pid', pid)
    const req: Record<string, unknown> = { party: [{ personality: n, level: 60, sync: 4 }], restart }
    if (applyFirst && mod) req.mod = mod
    if (dataOnly) {
      req.battle = false
      req.expect = { personality: [n] }
    } else {
      req.rounds = rounds
      req.actions = parseActions(actions, n)
      req.shots = 'round'
    }
    setBusy(true)
    try {
      const r = await api.runTest(req)
      setSel(r.id)
    } catch (e) {
      setErr(String((e as Error).message ?? e))
    } finally {
      setBusy(false)
    }
  }

  const g = link?.info?.game
  const lastLine = (running?.log ?? '').trim().split('\n').pop() ?? ''
  const st = detail ? STATUS[detail.result.status] ?? [detail.result.status, 'info'] : null

  return (
    <div className="problems gametest">
      <div className="panelhead">
        {T('게임 테스트')}
        <span className="gt-stat">
          {link?.connected ? (
            <>
              <b className="ok-text">{T('연결 프로그램 켜짐')}</b>
              {' · '}
              {g ? (g.running ? T('게임 켜짐') : T('게임 꺼짐')) : T('게임 상태 모름 (연결 프로그램 0.3 필요)')}
              {(link.info?.version ?? '') < LINK_LATEST && <span className="warn"> · {T('연결 프로그램 새 버전 {0} 있음 — 계정 · MCP 에서 받기', LINK_LATEST)}</span>}
              {g?.plugin ? ` · LetheHotEnums ${g.plugin}` : ''}
              {g?.needRestart && <span className="warn"> · {T('다음 테스트 때 재시작')}: {g.needRestart}</span>}
            </>
          ) : (
            <b className="err">{T('연결 프로그램이 꺼져 있어요 — 계정 · MCP 에서 받아 켜 주세요')}</b>
          )}
        </span>
        <span className="grow" />
        <button className="btn small ghost" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="gt-body">
        <div className="gt-form">
          <label>
            {T('인격 ID')}
            <input className="field mono" value={pid} placeholder="10150" onChange={(e) => setPid(e.target.value.replace(/\D/g, ''))} />
          </label>
          <label className="check">
            <input type="checkbox" checked={dataOnly} onChange={(e) => setDataOnly(e.target.checked)} /> {T('전투 없이 데이터만 확인')}
          </label>
          {!dataOnly && (
            <>
              <label>
                {T('라운드')}
                <input className="field mono" type="number" min={1} max={20} value={rounds} onChange={(e) => setRounds(Math.max(1, Number(e.target.value) || 1))} />
              </label>
              <label>
                {T('라운드별 스킬 (한 줄 = 한 라운드)')}
                <textarea className="field mono" rows={4} value={actions} onChange={(e) => setActions(e.target.value)} />
              </label>
              <div className="faint small">{T('S1·S2·S3 · 스킬 ID · defense · ego:<ID> · auto. 쉼표로 슬롯 순서대로, 지정 안 한 슬롯과 남은 라운드는 게임 자동')}</div>
            </>
          )}
          <label className="check">
            <input type="checkbox" checked={applyFirst} onChange={(e) => setApplyFirst(e.target.checked)} /> {T('먼저 이 모드를 게임에 적용')}{' '}
            <span className="mono">{mod}</span>
          </label>
          <label>
            {T('게임 재시작')}
            <select className="field" value={restart} onChange={(e) => setRestart(e.target.value)}>
              <option value="auto">{T('필요할 때만 (플러그인이 바뀌었거나 꺼져 있을 때)')}</option>
              <option value="never">{T('안 함 — 필요하면 멈춤')}</option>
              <option value="always">{T('항상')}</option>
            </select>
          </label>
          <button className="btn" disabled={busy || !!running || !link?.connected} onClick={run}>
            {running ? T('테스트 중…') : T('테스트 실행')}
          </button>
          {err && <div className="err small">{err}</div>}
          {running && (
            <div className="gt-run">
              <div>
                <b>{T('진행 중')}</b> <span className="mono faint">{running.id}</span>
              </div>
              {g?.test?.id === running.id && (
                <div>
                  {STEP[g.test.step] ?? g.test.step}
                  {g.test.round > 0 ? ` · ${T('{0} 라운드', g.test.round)}` : ''}
                  {g.test.wait ? ` — ${g.test.wait}` : ''}
                </div>
              )}
              <div className="faint small">{lastLine}</div>
              <div className="gt-stop">
                <button className="btn" disabled={busy} onClick={() => stop(false)} title={T('기다리기를 그만두고 게임 안 테스트도 멈춰요. 게임은 켜 둬요')}>
                  {T('강제 중지')}
                </button>
                <button className="btn danger" disabled={busy || !link?.connected} onClick={() => stop(true)} title={T('게임 화면이 꼬여 멈췄을 때 — 테스트를 멈추고 게임을 꺼요. 다음 테스트 때 다시 켜요')}>
                  {T('중지하고 게임 끄기')}
                </button>
              </div>
            </div>
          )}
        </div>
        <div className="gt-list list">
          {tests.length === 0 && <div className="p faint">{T('아직 테스트가 없어요.')}</div>}
          {tests.map((t) => {
            const s = STATUS[t.status ?? ''] ?? [t.status ?? '?', 'info']
            return (
              <div key={t.id} className={'p' + (t.id === sel ? ' sel' : '')} onClick={() => setSel(t.id)}>
                <span className={`sev ${s[1]}`}>{s[0]}</span>
                <span className="dim">{t.rounds ? T('{0} 라운드', t.rounds) : ''}</span>
                <span className="where">{hhmm(t.created)}</span>
              </div>
            )
          })}
        </div>
        <div className="gt-detail">
          {detail && st && (
            <>
              <div className="gt-head">
                <span className={`sev ${st[1]}`}>{st[0]}</span>
                <span className="mono faint">{detail.result.id}</span>
              </div>
              <pre className="gt-summary">
                {detail.summary
                  .split('\n')
                  .slice(1)
                  .filter((l) => !/^화면 \d+장:|^화면 /.test(l))
                  .join('\n')}
              </pre>
              {detail.result.shots?.length > 0 && (
                <div className="gt-shots">
                  {detail.result.shots.map((n) => (
                    <figure key={n} onClick={() => setBig(api.testShot(detail.result.id, n))}>
                      <img loading="lazy" src={api.testShot(detail.result.id, n)} alt={n} />
                      <figcaption className="mono">{n.replace(/\.png$/, '')}</figcaption>
                    </figure>
                  ))}
                </div>
              )}
              {!!detail.result.shotsGone && <div className="faint small">{T('스크린샷 {0}장은 3일이 지나 지웠어요', detail.result.shotsGone)}</div>}
            </>
          )}
        </div>
      </div>
      {big && (
        <div className="gt-big" onClick={() => setBig('')}>
          <img src={big} alt="" />
        </div>
      )}
    </div>
  )
}
