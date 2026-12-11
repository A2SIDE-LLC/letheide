import { useRef, useState } from 'react'
import { T } from './i18n'
import { api, type LinkStatus } from './api'
import { useToast } from './ui'

// 다른 모드 가져오기: 받은 zip 을 올리거나, 내 게임에 깔린(사이트에서 넣지 않은) 모드를 연결 프로그램으로 가져온다.
// 실행 파일과 원작 번들은 빼고 가져온다 — 게임 폴더에 있는 원본은 그대로 둔다
export function ModImportCard({ ready, hosted, link, onDone }: { ready: boolean; hosted: boolean; link: LinkStatus | null; onDone: (mod: string) => void }) {
  const toast = useToast()
  const inp = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')

  const fromZip = async (file: File) => {
    setBusy('zip')
    setNote('')
    try {
      const r = await api.importZip(file, file.name.replace(/\.zip$/i, ''))
      const skipped = r.mods.flatMap((m) => m.skipped ?? [])
      for (const m of r.mods) toast(T('모드 "{0}" 를 가져왔어요 — 파일 {1}개', m.name, m.files), 'ok')
      if (r.error) toast(r.error, 'err')
      if (skipped.length) setNote(T('뺀 파일 {0}개: {1}', skipped.length, skipped.slice(0, 6).join(', ') + (skipped.length > 6 ? ' …' : '')))
      if (r.mods.length) onDone(r.mods[0].name)
    } catch (e) {
      toast((e as Error).message, 'err')
    } finally {
      setBusy('')
    }
  }

  const fromGame = async (name: string) => {
    setBusy(name)
    setNote('')
    try {
      const { id } = await api.importLocal(name)
      for (let i = 0; i < 120; i++) {
        await new Promise((ok) => setTimeout(ok, 1500))
        const job = (await api.link()).jobs.find((j) => j.id === id)
        if (!job || job.status === 'queued' || job.status === 'running') continue
        const lines = (job.log ?? '').trim().split('\n')
        if (job.status === 'failed') {
          toast(lines[lines.length - 1] || T('가져오지 못했어요'), 'err')
          return
        }
        toast(T('모드 "{0}" 를 가져왔어요', name), 'ok')
        const skipped = lines.slice(lines.findIndex((l) => l.includes('가져왔어요')) + 1).filter(Boolean)
        if (skipped.length) setNote(T('뺀 파일 {0}개: {1}', skipped.length, skipped.slice(0, 6).join(', ') + (skipped.length > 6 ? ' …' : '')))
        onDone(name)
        return
      }
      toast(T('연결 프로그램이 답하지 않아요'), 'err')
    } catch (e) {
      toast((e as Error).message, 'err')
    } finally {
      setBusy('')
    }
  }

  const local = hosted && link?.connected ? link.info.localMods ?? [] : []

  return (
    <div className="modcard new importcard">
      <div className="n">{T('다른 모드 가져오기')}</div>
      <div className="s">{T('받은 모드를 내 모드로 가져와 고쳐요. 실행 파일과 원작 번들은 빼고 가져와요.')}</div>
      <input
        ref={inp}
        type="file"
        accept=".zip"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) fromZip(f)
        }}
      />
      <button className="btn" disabled={!ready || !!busy} onClick={() => inp.current?.click()}>
        {busy === 'zip' ? T('가져오는 중…') : T('ZIP 올리기')}
      </button>
      {local.length > 0 && (
        <div className="import-local">
          <div className="faint">{T('내 게임에 깔린 모드')}</div>
          {local.map((m) => (
            <div key={m.name} className="import-row">
              <span className="mono">{m.name}</span>
              <span className="faint">{(m.bytes / 1048576).toFixed(1)}MB</span>
              <button className="btn small" disabled={!ready || !!busy} onClick={() => fromGame(m.name)}>
                {busy === m.name ? T('가져오는 중…') : T('가져오기')}
              </button>
            </div>
          ))}
        </div>
      )}
      {note && <div className="note">{note}</div>}
    </div>
  )
}
