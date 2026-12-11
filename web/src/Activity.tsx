// AI(MCP)·연결 프로그램이 한 일을 실시간으로 받는다 (/api/events, SSE)
import { T } from './i18n'
import { useEffect, useRef, useState } from 'react'

export interface LiveEvent {
  kind: 'tool' | 'file' | 'mods'
  tool?: string
  text?: string
  path?: string
  op?: 'write' | 'delete'
  by?: 'ai' | 'build'
  ok: boolean
  t: number
}

export function useLiveEvents(enabled: boolean, onEvent: (e: LiveEvent) => void) {
  const cb = useRef(onEvent)
  cb.current = onEvent
  const [connected, setConnected] = useState(false)
  useEffect(() => {
    if (!enabled) return
    const es = new EventSource('/api/events')
    es.onopen = () => setConnected(true)
    es.onerror = () => setConnected(false)
    es.onmessage = (m) => {
      try {
        cb.current(JSON.parse(m.data))
      } catch {
        /* 모르는 이벤트 */
      }
    }
    return () => es.close()
  }, [enabled])
  return connected
}

const TOOL_LABEL: Record<string, string> = {
  guide: T('규칙 읽기'),
  list_mods: T('모드 목록'),
  create_mod: T('모드 만들기'),
  list_files: T('파일 목록'),
  read_file: T('읽기'),
  write_file: T('쓰기'),
  write_file_base64: T('그림 쓰기'),
  delete_file: T('삭제'),
  search_data: T('원작 검색'),
  get_vanilla: T('원작 보기'),
  import_vanilla: T('원작 복제'),
  validate: T('검사'),
  data_shape: T('구조 보기'),
  script_info: T('스크립트 보기'),
  build_particles: T('파티클 빌드'),
  job_status: T('빌드 상태'),
}

const hhmmss = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export function ActivityPanel({
  items,
  follow,
  setFollow,
  onOpen,
  onClose,
  onClear,
}: {
  items: LiveEvent[]
  follow: boolean
  setFollow: (v: boolean) => void
  onOpen: (path: string) => void
  onClose: () => void
  onClear: () => void
}) {
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight })
  }, [items.length])
  return (
    <div className="problems activity" style={{ maxHeight: 200 }}>
      <div className="panelhead">
        
        {T("AI 활동")}{' '}{items.length}
        <label className="check" title={T('AI 가 파일을 쓰면 그 파일을 열어 보여 줘요')}>
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> {' '}{T("따라가기")}
        </label>
        <span className="grow" />
        <button className="btn small ghost" onClick={onClear}>
          
          {T("비우기")}
        </button>
        <button className="btn small ghost" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="list" ref={list}>
        {items.length === 0 && <div className="p faint">{T("AI 가 MCP 로 작업하면 여기에 바로 보여요.")}</div>}
        {items.map((e, i) =>
          e.kind === 'file' ? (
            <div key={i} className="p file" onClick={() => e.op !== 'delete' && e.path && onOpen(e.path)}>
              <span className={e.op === 'delete' ? 'sev error' : 'sev info'}>{e.op === 'delete' ? T('삭제됨') : e.by === 'build' ? T('빌드됨') : T('바뀜')}</span>
              <span className="mono">{e.path}</span>
              <span className="where">{hhmmss(e.t)}</span>
            </div>
          ) : e.kind === 'tool' ? (
            <div key={i} className="p">
              <span className={e.ok ? 'sev tool' : 'sev error'}>{TOOL_LABEL[e.tool ?? ''] ?? e.tool}</span>
              <span className={e.ok ? 'dim' : 'err'}>{e.text}</span>
              <span className="where">{hhmmss(e.t)}</span>
            </div>
          ) : null,
        )}
      </div>
    </div>
  )
}
