import { T } from './i18n'
import { type JSX, useEffect, useMemo, useState } from 'react'
import { api, type FileNode, type Problem } from './api'
import { FOLDER_HINT, characterRootOf } from './lethe'
import { ContextMenu, Icon, Prompt, iconFor, useToast, type MenuItem } from './ui'

const OPEN_KEY = 'letheide.open'
function loadOpen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || '[]'))
  } catch {
    return new Set()
  }
}

interface Props {
  root: FileNode | null
  selected: string
  problems: Problem[]
  onOpen: (path: string, node: FileNode) => void
  onOpenMotion: (charRoot: string) => void
  onChanged: () => void
  onPathGone: (path: string) => void
}

export async function uploadFiles(dir: string, files: FileList | File[], toast: (t: string, tone?: 'ok' | 'err' | '') => void) {
  let n = 0
  let replaced = 0
  const notes: string[] = []
  for (const f of Array.from(files)) {
    let name = f.name
    if (/\.(jpe?g|gif|webp)$/i.test(name)) name = name.replace(/\.[^.]+$/, '.png')
    try {
      const r = await api.write(`${dir}/${name}`, f)
      n++
      if (r.replaced) replaced++
      if (r.converted) notes.push(`${name}: ${r.converted}`)
    } catch (e) {
      toast(`${f.name}: ${(e as Error).message}`, 'err')
    }
  }
  if (n) toast(T("{0}개 가져옴{1}", n, replaced ? ` (${replaced}개는 같은 이름을 덮어씀 — 이전 것은 기록에 백업됨)` : ''), 'ok')
  for (const m of notes) toast(m)
  return n
}

export function Explorer({ root, selected, problems, onOpen, onOpenMotion, onChanged, onPathGone }: Props) {
  const [open, setOpen] = useState<Set<string>>(loadOpen)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [prompt, setPrompt] = useState<{ title: string; label?: string; initial?: string; onOk: (v: string) => void } | null>(null)
  const [dropAt, setDropAt] = useState('')
  const toast = useToast()

  useEffect(() => {
    localStorage.setItem(OPEN_KEY, JSON.stringify([...open]))
  }, [open])
  useEffect(() => {
    if (root) setOpen((o) => (o.has(root.path) ? o : new Set([...o, root.path])))
  }, [root?.path])

  const probCount = useMemo(() => {
    const m = new Map<string, { e: number; w: number }>()
    for (const p of problems) {
      const parts = p.path.split('/')
      for (let i = 1; i <= parts.length; i++) {
        const k = parts.slice(0, i).join('/')
        const c = m.get(k) ?? { e: 0, w: 0 }
        if (p.severity === 'error') c.e++
        else if (p.severity === 'warning') c.w++
        m.set(k, c)
      }
    }
    return m
  }, [problems])

  if (!root) return <div className="tree dim" style={{ padding: 10 }}>{T("불러오는 중…")}</div>

  const toggle = (p: string) =>
    setOpen((o) => {
      const n = new Set(o)
      if (n.has(p)) n.delete(p)
      else n.add(p)
      return n
    })

  const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/'))

  const menuFor = (n: FileNode): MenuItem[] => {
    const dir = n.dir ? n.path : parentOf(n.path)
    const items: MenuItem[] = []
    const cr = characterRootOf(n.path + (n.dir ? '/' : ''))
    if (cr && (n.dir ? n.path === cr || n.path.startsWith(cr) : true)) {
      items.push({ label: T('모션 스튜디오로 열기'), onClick: () => onOpenMotion(cr) }, 'sep')
    }
    items.push(
      {
        label: T('새 JSON 파일'),
        onClick: () =>
          setPrompt({
            title: T('새 파일'),
            label: dir,
            initial: 'new.json',
            onOk: async (v) => {
              setPrompt(null)
              const p = `${dir}/${v}`
              if (await api.exists(p)) return toast(T('같은 이름이 있어요'), 'err')
              const body = /custom_limbus_data/.test(dir) ? '{\n  "list": [\n  ]\n}\n' : '{\n}\n'
              await api.write(p, body)
              setOpen((o) => new Set([...o, dir]))
              onChanged()
              onOpen(p, { name: v, path: p, dir: false })
            },
          }),
      },
      {
        label: T('새 폴더'),
        onClick: () =>
          setPrompt({
            title: T('새 폴더'),
            label: dir,
            onOk: async (v) => {
              setPrompt(null)
              await api.mkdir(`${dir}/${v}`)
              setOpen((o) => new Set([...o, dir]))
              onChanged()
            },
          }),
      },
      {
        label: T('파일 가져오기…'),
        onClick: () => {
          const inp = document.createElement('input')
          inp.type = 'file'
          inp.multiple = true
          inp.onchange = async () => {
            if (inp.files && (await uploadFiles(dir, inp.files, toast))) {
              setOpen((o) => new Set([...o, dir]))
              onChanged()
            }
          }
          inp.click()
        },
      },
    )
    if (n.path !== root.path) {
      items.push(
        'sep',
        {
          label: T('이름 바꾸기'),
          onClick: () =>
            setPrompt({
              title: T('이름 바꾸기'),
              initial: n.name,
              onOk: async (v) => {
                setPrompt(null)
                try {
                  await api.rename(n.path, `${parentOf(n.path)}/${v}`)
                  onPathGone(n.path)
                  onChanged()
                } catch (e) {
                  toast((e as Error).message, 'err')
                }
              },
            }),
        },
        {
          label: T('휴지통으로'),
          onClick: async () => {
            const r = await api.trash(n.path)
            onPathGone(n.path)
            onChanged()
            toast(T("휴지통으로 옮김: {0}", r.trash))
          },
        },
      )
    }
    items.push('sep', { label: T('경로 복사'), onClick: () => navigator.clipboard.writeText(n.path) })
    return items
  }

  const rows: JSX.Element[] = []
  const walk = (n: FileNode, depth: number) => {
    const isOpen = open.has(n.path)
    const pc = probCount.get(n.path)
    const hint = n.dir ? FOLDER_HINT[n.name] : undefined
    const isChar = n.dir && characterRootOf(n.path + '/') === n.path
    rows.push(
      <div
        key={n.path}
        className={`row${selected === n.path ? ' sel' : ''}${dropAt === n.path ? ' drop' : ''}`}
        style={{ paddingLeft: 6 + depth * 12 }}
        onClick={() => (n.dir ? toggle(n.path) : onOpen(n.path, n))}
        onDoubleClick={() => isChar && onOpenMotion(n.path)}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu({ x: e.clientX, y: e.clientY, items: menuFor(n) })
        }}
        onDragOver={(e) => {
          if (!n.dir || !e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setDropAt(n.path)
        }}
        onDragLeave={() => setDropAt((d) => (d === n.path ? '' : d))}
        onDrop={async (e) => {
          if (!n.dir) return
          e.preventDefault()
          setDropAt('')
          if (await uploadFiles(n.path, e.dataTransfer.files, toast)) {
            setOpen((o) => new Set([...o, n.path]))
            onChanged()
          }
        }}
        title={n.path}
      >
        <span className="tw">{n.dir ? (isOpen ? '▾' : '▸') : ''}</span>
        <span className="ic">{isChar ? Icon.motion() : iconFor(n.name, n.dir, isOpen)}</span>
        <span className="nm">{n.name}</span>
        {hint && <span className="hint">{hint}</span>}
        {isChar && (
          <button className="btn small ghost" style={{ marginLeft: 6 }} onClick={(e) => (e.stopPropagation(), onOpenMotion(n.path))}>
            
            {T("스튜디오")}
          </button>
        )}
        {pc && (pc.e || pc.w) ? (
          <span className={`badge ${pc.e ? 'err' : 'warn'}`}>{pc.e || pc.w}</span>
        ) : null}
      </div>,
    )
    if (n.dir && isOpen) for (const c of n.children ?? []) walk(c, depth + 1)
  }
  walk(root, 0)

  return (
    <>
      <div
        className="tree"
        onContextMenu={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault()
            setMenu({ x: e.clientX, y: e.clientY, items: menuFor(root) })
          }
        }}
      >
        {rows}
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {prompt && <Prompt {...prompt} onClose={() => setPrompt(null)} />}
    </>
  )
}

/** dumpedData 를 읽기 전용으로 훑는 트리 */
export function DumpBrowser({ onOpen }: { onOpen: (path: string) => void }) {
  const [kids, setKids] = useState<Record<string, { name: string; dir: boolean }[]>>({})
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [filter, setFilter] = useState('')
  const load = async (p: string) => {
    if (kids[p]) return
    const l = await api.dumpList(p).catch(() => [])
    setKids((k) => ({ ...k, [p]: l }))
  }
  useEffect(() => {
    load('limbus_data')
    load('limbus_locale/KR')
  }, [])
  const rows: JSX.Element[] = []
  const walk = (p: string, depth: number) => {
    for (const c of kids[p] ?? []) {
      const cp = `${p}/${c.name}`
      if (depth === 0 && filter && !c.name.toLowerCase().includes(filter.toLowerCase())) continue
      const isOpen = open.has(cp)
      rows.push(
        <div
          key={cp}
          className="row"
          style={{ paddingLeft: 6 + depth * 12 }}
          onClick={() => {
            if (!c.dir) return onOpen(cp)
            load(cp)
            setOpen((o) => {
              const n = new Set(o)
              if (n.has(cp)) n.delete(cp)
              else n.add(cp)
              return n
            })
          }}
        >
          <span className="tw">{c.dir ? (isOpen ? '▾' : '▸') : ''}</span>
          <span className="ic">{iconFor(c.name, c.dir, isOpen)}</span>
          <span className="nm">{c.name}</span>
        </div>,
      )
      if (c.dir && isOpen) walk(cp, depth + 1)
    }
  }
  const sections: [string, string][] = [
    ['limbus_data', T('게임 데이터')],
    ['limbus_locale/KR', T('텍스트 (KR)')],
  ]
  for (const [p, label] of sections) {
    rows.push(
      <div key={'h' + p} className="row" style={{ color: 'var(--dim)', fontSize: 11, letterSpacing: '.05em', cursor: 'default' }}>
        <span className="tw" />
        {label}
      </div>,
    )
    walk(p, 0)
  }
  return (
    <>
      <div style={{ padding: 6, borderBottom: '1px solid var(--line)' }}>
        <input className="field" style={{ width: '100%' }} placeholder={T('폴더 이름 거르기')} value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <div className="tree">{rows}</div>
    </>
  )
}
