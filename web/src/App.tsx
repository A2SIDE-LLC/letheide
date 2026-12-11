import { T } from './i18n'
import { GameApply } from './GameApply'
import { InstallApp } from './InstallApp'
import { LangPicker } from './LangPicker'
import { ThemePicker } from './Theme'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DumpUpload, LinkPanel, Login, McpPanel, logout } from './Account'
import { PARTICLE_TEMPLATE, ParticlePanel } from './Particles'
import { ActivityPanel, useLiveEvents, type LiveEvent } from './Activity'
import { GameTestPanel } from './GameTest'
import { SkillTooltip, isSkillLocale } from './SkillTooltip'
import { AuthError, api, type FileNode, type Problem, type ServerState, type SiteInfo } from './api'
import { CodeEditor, insertAtCursor, makeDoc, type Doc } from './CodeEditor'
import { DumpBrowser, Explorer } from './Explorer'
import { localeById, parseLoose } from './importer'
import { Lookup, characterRootOf, dataFolderOf } from './lethe'
import { AudioView, ImageView } from './MediaView'
import { addDataSchema, hasDataHints, hasDataSchema, setDataHints, setLookup } from './monacoSetup'
import { MotionStudio, studioDirty } from './motion/MotionStudio'
import { Reference } from './Reference'
import { StoryStudio } from './StoryStudio'
import { BlockEditor, EasySwitch, easyKindOf, easyPref, setEasyPref } from './blocks/BlockEditor'
import { VoiceStudio } from './VoiceStudio'
import { QuickSwitch } from './QuickSwitch'
import { Start } from './Start'
import { Tutorial } from './Tutorial'
import { ContextMenu, Modal, Prompt, useToast } from './ui'
import { NEW_ITEMS, characterRoots, newFiles, type NewKind } from './newfiles'

type TabKind = 'code' | 'image' | 'audio' | 'motion' | 'dump' | 'story' | 'voice'
interface Tab {
  key: string // code/dump: 경로, motion: 'motion:' + 경로, story · voice: '<종류>:' + 모드
  path: string
  kind: TabKind
}

function kindOfPath(p: string): TabKind {
  const ext = p.slice(p.lastIndexOf('.') + 1).toLowerCase()
  if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) return 'image'
  if (['wav', 'ogg', 'mp3'].includes(ext)) return 'audio'
  return 'code'
}

function tabLabel(t: Tab, all: Tab[]) {
  const parts = t.path.split('/')
  const name = parts[parts.length - 1]
  if (t.kind === 'motion') return name
  if (t.kind === 'story' || t.kind === 'voice') return t.path
  const dup = all.some((o) => o !== t && o.path.split('/').pop() === name)
  return dup ? `${parts[parts.length - 2]}/${name}` : name
}

function useWidth(key: string, init: number) {
  const [w, setW] = useState(() => Number(localStorage.getItem(key)) || init)
  useEffect(() => localStorage.setItem(key, String(w)), [w])
  return [w, setW] as const
}

function Splitter({ onDrag }: { onDrag: (dx: number) => void }) {
  return (
    <div
      className="splitter"
      onMouseDown={(e) => {
        let x = e.clientX
        const mv = (ev: MouseEvent) => {
          onDrag(ev.clientX - x)
          x = ev.clientX
        }
        const up = () => {
          window.removeEventListener('mousemove', mv)
          window.removeEventListener('mouseup', up)
          document.body.style.cursor = ''
        }
        document.body.style.cursor = 'col-resize'
        window.addEventListener('mousemove', mv)
        window.addEventListener('mouseup', up)
      }}
    />
  )
}

export function App() {
  const [state, setState] = useState<ServerState | null>(null)
  const [login, setLogin] = useState<SiteInfo | null>(null)
  const [account, setAccount] = useState(false)
  const [mod, setMod] = useState('')
  const [qs, setQs] = useState(false)
  const [lookup, setLk] = useState<Lookup | null>(null)
  const [tree, setTree] = useState<FileNode | null>(null)
  const [tabs, setTabs] = useState<Tab[]>([])
  const [active, setActive] = useState('')
  const [dirty, setDirty] = useState<Set<string>>(new Set())
  const [problems, setProblems] = useState<Problem[]>([])
  const [showProblems, setShowProblems] = useState(true)
  const [activity, setActivity] = useState<LiveEvent[]>([])
  const [showActivity, setShowActivity] = useState(false)
  const [showTest, setShowTest] = useState(false)
  const [easy, setEasy] = useState(easyPref)
  const [aiBusy, setAiBusy] = useState(0)
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!aiBusy) return
    const t = setTimeout(() => setTick((n) => n + 1), 8100) // 'AI 작업 중' 표시 끄기
    return () => clearTimeout(t)
  }, [aiBusy])
  const [follow, setFollow] = useState(() => localStorage.getItem('letheide.follow') !== '0')
  useEffect(() => localStorage.setItem('letheide.follow', follow ? '1' : '0'), [follow])
  const [leftTab, setLeftTab] = useState<'mod' | 'dump'>('mod')
  const [reveal, setReveal] = useState<{ line: number; col: number; n: number }>()
  const [refQuery, setRefQuery] = useState<{ q: string; kind?: string; n: number }>({ q: '', n: 0 })
  const [cursor, setCursor] = useState('')
  const [fileVer, setFileVer] = useState(1)
  const [lw, setLw] = useWidth('letheide.lw', 270)
  const [rw, setRw] = useWidth('letheide.rw', 330)
  const [showRef, setShowRef] = useState(() => localStorage.getItem('letheide.ref') !== '0')
  useEffect(() => localStorage.setItem('letheide.ref', showRef ? '1' : '0'), [showRef])
  const [newMenu, setNewMenu] = useState<{ x: number; y: number } | null>(null)
  const [tut, setTut] = useState(false)
  const [remount, setRemount] = useState(0) // 튜토리얼이 파일을 올린 뒤 열린 화면을 새로 읽게
  useEffect(() => setTut(!!mod && localStorage.getItem(`letheide.tutOn.${mod}`) === '1'), [mod])
  const tutToggle = (on: boolean) => (setTut(on), localStorage.setItem(`letheide.tutOn.${mod}`, on ? '1' : '0'))
  const [ask, setAsk] = useState<{ title: string; label: string; initial?: string; onOk: (v: string) => void } | null>(null)
  const docs = useRef(new Map<string, Doc>())
  const toast = useToast()

  const loadState = useCallback(async () => {
    const s = await api.state()
    setState(s)
    return s
  }, [])

  useEffect(() => {
    loadState()
      .then((s) => {
        const want = new URLSearchParams(location.search).get('mod') || s.lastMod
        if (want && s.mods.some((m) => m.name === want)) setMod(want)
      })
      .catch(async (e) => {
        if (e instanceof AuthError) setLogin(await api.site())
        else toast((e as Error).message, 'err')
      })
  }, [])

  // 색인은 서버가 만드는 동안 기다린다
  useEffect(() => {
    if (!state?.ready || lookup) return
    let stop = false
    const tick = async () => {
      try {
        const r = await api.index()
        if (stop) return
        const lk = new Lookup(r.index)
        setLk(lk)
        setLookup(lk)
        if (r.error) toast(r.error, 'err')
      } catch {
        if (!stop) setTimeout(tick, 800)
      }
    }
    tick()
    return () => {
      stop = true
    }
  }, [state?.ready, state?.letheDir])

  const refreshTree = useCallback(async () => {
    if (!mod) return
    setTree(await api.tree(mod).catch(() => null))
  }, [mod])

  const validate = useCallback(async () => {
    if (!mod) return
    setProblems(await api.validate(mod).catch(() => []))
  }, [mod])

  useEffect(() => {
    if (!mod) return
    api.prefs({ lastMod: mod })
    history.replaceState(null, '', `?mod=${encodeURIComponent(mod)}`)
    refreshTree()
    validate()
    document.title = `${mod} — Lethe IDE`
  }, [mod])

  useEffect(() => {
    if (lookup) validate()
  }, [lookup])

  useEffect(() => {
    const h = (e: Event) => setRefQuery({ q: String((e as CustomEvent).detail), n: Date.now() })
    window.addEventListener('letheide:lookup', h)
    return () => window.removeEventListener('letheide:lookup', h)
  }, [])

  // 창 포커스가 돌아오면 바깥에서 바뀐 걸 반영
  useEffect(() => {
    const f = () => {
      refreshTree()
      validate()
    }
    window.addEventListener('focus', f)
    return () => window.removeEventListener('focus', f)
  }, [refreshTree, validate])

  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (dirty.size) e.preventDefault()
    }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [dirty])

  const markDirty = (path: string, d: boolean) =>
    setDirty((s) => {
      if (s.has(path) === d) return s
      const n = new Set(s)
      if (d) n.add(path)
      else n.delete(path)
      return n
    })

  const openFile = useCallback(
    async (path: string, opts?: { line?: number; col?: number; dump?: boolean }) => {
      const kind: TabKind = opts?.dump ? 'dump' : kindOfPath(path)
      const key = (opts?.dump ? 'dump:' : '') + path
      if ((kind === 'code' || kind === 'dump') && !docs.current.has(key)) {
        try {
          const text = opts?.dump ? await api.dumpText(path) : await api.read(path)
          let body = text
          // 덤프 파일은 한 줄짜리가 많아서 펴서 보여준다
          if (opts?.dump && text.length < 8_000_000) {
            try {
              body = JSON.stringify(JSON.parse(text), null, 2)
            } catch {
              /* 그대로 */
            }
          }
          const doc = makeDoc(opts?.dump ? path : path, body, !!opts?.dump)
          docs.current.set(key, doc)
          if (!opts?.dump) {
            doc.model.onDidChangeContent(() => markDirty(path, doc.model.getAlternativeVersionId() !== doc.saved))
            const folder = dataFolderOf(path)
            if (folder && !hasDataSchema(folder)) api.shape(folder).then((s) => addDataSchema(folder, s)).catch(() => {})
            if (folder && !hasDataHints(folder)) api.hints(folder).then((h) => setDataHints(folder, h)).catch(() => {})
          }
        } catch (e) {
          toast((e as Error).message, 'err')
          return
        }
      }
      setTabs((t) => (t.some((x) => x.key === key) ? t : [...t, { key, path, kind }]))
      setActive(key)
      if (opts?.line) setReveal({ line: opts.line, col: opts.col ?? 1, n: Date.now() })
    },
    [],
  )

  const openTool = useCallback((kind: 'story' | 'voice', m: string) => {
    const key = `${kind}:${m}`
    setTabs((t) => (t.some((x) => x.key === key) ? t : [...t, { key, path: m, kind }]))
    setActive(key)
  }, [])

  const openMotion = useCallback((root: string) => {
    const key = 'motion:' + root
    setTabs((t) => (t.some((x) => x.key === key) ? t : [...t, { key, path: root, kind: 'motion' }]))
    setActive(key)
  }, [])

  const save = useCallback(
    async (key?: string) => {
      const k = key ?? active
      const doc = docs.current.get(k)
      if (!doc || doc.readOnly) return
      try {
        await api.write(doc.path, doc.model.getValue())
        doc.saved = doc.model.getAlternativeVersionId()
        markDirty(doc.path, false)
        refreshTree()
        validate()
      } catch (e) {
        toast(T("저장 실패: {0}", (e as Error).message), 'err')
      }
    },
    [active, refreshTree, validate],
  )

  // 검사기가 알려 준 것 중 사이트가 바로 고칠 수 있는 것
  const fixProblems = async (list: Problem[]) => {
    let n = 0
    for (const p of list) {
      if (p.fix !== 'locale-by-id' || dirty.has(p.path)) continue
      try {
        const text = JSON.stringify(localeById(parseLoose(await api.read(p.path))), null, 2) + '\n'
        await api.write(p.path, text)
        for (const doc of docs.current.values())
          if (doc.path === p.path) {
            doc.model.setValue(text)
            doc.saved = doc.model.getAlternativeVersionId()
          }
        n++
      } catch (e) {
        toast(`${p.path}: ${(e as Error).message}`, 'err')
      }
    }
    if (list.some((p) => dirty.has(p.path))) toast(T('저장 안 한 파일은 건너뛰었어요 — 먼저 저장해 주세요'), 'err')
    if (n) toast(T('텍스트 파일 {0}개를 ID 열쇠 모양으로 바꿨어요', n), 'ok')
    validate()
  }

  const saveAll = async () => {
    for (const p of dirty) await save(p)
    toast(T('모두 저장했어요'), 'ok')
  }

  const closeTab = (key: string) => {
    const doc = docs.current.get(key)
    if (key.startsWith('motion:') && studioDirty.has(key.slice(7)) && !confirm(T("{0}\n모션 스튜디오에 저장하지 않은 변경이 있어요. 닫을까요?", key.slice(7)))) return
    if (doc && dirty.has(doc.path) && !confirm(T("{0}\n저장하지 않은 변경이 있어요. 닫을까요?", doc.path))) return
    if (doc) {
      doc.model.dispose()
      docs.current.delete(key)
      markDirty(doc.path, false)
    }
    setTabs((t) => {
      const i = t.findIndex((x) => x.key === key)
      const n = t.filter((x) => x.key !== key)
      if (active === key) setActive(n[Math.min(i, n.length - 1)]?.key ?? '')
      return n
    })
  }

  // 바깥(가져오기 등)에서 파일이 바뀌면 열린 문서도 다시 읽는다
  const reloadPaths = async (paths: string[]) => {
    for (const p of paths) {
      const doc = docs.current.get(p)
      if (doc && !dirty.has(p)) {
        const t = await api.read(p)
        doc.model.setValue(t)
        doc.saved = doc.model.getAlternativeVersionId()
        // setValue 가 바뀜 알림을 먼저 보내 '수정됨'으로 찍히니 되돌린다
        markDirty(p, false)
      }
    }
    refreshTree()
    validate()
    setFileVer((v) => v + 1)
  }

  // AI(MCP)·연결 프로그램이 바꾼 것을 바로 반영한다
  const liveTimer = useRef(0)
  const live = useRef<(e: LiveEvent) => void>(() => {})
  live.current = (e) => {
    if (e.kind === 'mods') {
      loadState()
      return
    }
    setActivity((a) => [...a.slice(-199), e])
    if (e.kind === 'tool') {
      setAiBusy(Date.now())
      return
    }
    if (e.kind !== 'file' || !e.path) return
    const inMod = e.path.startsWith(mod + '/')
    if (!inMod) {
      if (e.by === 'ai') toast(T("AI 가 다른 모드를 고쳤어요: {0}", e.path))
      return
    }
    const doc = docs.current.get(e.path)
    if (doc && e.op === 'write') {
      if (dirty.has(e.path)) toast(T("AI 가 {0} 를 바꿨어요 — 지금 저장하면 AI 수정을 덮어써요", e.path.split('/').pop()), 'err')
      else
        api.read(e.path).then((t) => {
          if (t === doc.model.getValue()) return
          // 되돌리기 기록을 남기도록 전체 바꾸기로 넣는다
          doc.model.pushEditOperations([], [{ range: doc.model.getFullModelRange(), text: t }], () => null)
          doc.saved = doc.model.getAlternativeVersionId()
          markDirty(e.path!, false)
        })
    }
    if (e.op === 'delete') onPathGone(e.path)
    if (follow && e.by === 'ai' && e.op === 'write' && /\.(json|txt|md)$/i.test(e.path)) openFile(e.path)
    clearTimeout(liveTimer.current)
    liveTimer.current = window.setTimeout(() => {
      refreshTree()
      validate()
      setFileVer((v) => v + 1)
    }, 300)
  }
  useLiveEvents(!!state?.ready, (e) => live.current(e))

  const onPathGone = (path: string) => {
    for (const t of tabs) if (t.path === path || t.path.startsWith(path + '/')) closeTab(t.key)
  }

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !e.shiftKey) {
        e.preventDefault()
        save()
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault()
        saveAll()
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'p' && mod) {
        e.preventDefault()
        loadState()
        setQs(true)
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'w' && active) {
        e.preventDefault()
        closeTab(active)
      }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  const counts = useMemo(() => {
    let e = 0
    let w = 0
    for (const p of problems) p.severity === 'error' ? e++ : p.severity === 'warning' && w++
    return { e, w }
  }, [problems])

  // 첫 화면 요약: 모드 안 파일 수
  const modStats = useMemo(() => {
    const st = { files: 0, img: 0, data: 0, bytes: 0 }
    const walk = (n?: FileNode) => {
      if (!n) return
      if (!n.dir) {
        st.files++
        st.bytes += n.size ?? 0
        if (/\.(png|jpe?g|webp|gif)$/i.test(n.name)) st.img++
        else if (/\.json$/i.test(n.name)) st.data++
      }
      n.children?.forEach(walk)
    }
    walk(tree ?? undefined)
    return st
  }, [tree])

  if (login) return <Login site={login} />
  if (!state) return <div className="empty">{T("연결 중…")}</div>
  if (!mod || !state.ready)
    return (
      <Start
        state={state}
        onPick={(m) => {
          loadState()
          setMod(m)
        }}
        onReload={loadState}
      />
    )

  const tab = tabs.find((t) => t.key === active)
  let body: ReactNode = (
    <div className="brief">
      <div className="brief-art" aria-hidden />
      <h2 className="brief-title">{mod}</h2>
      <div className="brief-stats">
        <span><b>{modStats.files}</b>{T('파일')}</span>
        <span><b>{modStats.data}</b>{T('데이터 JSON')}</span>
        <span><b>{modStats.img}</b>{T('그림')}</span>
        <span><b>{fmtSize(modStats.bytes)}</b>{T('용량')}</span>
        <button className={counts.e ? 'err' : counts.w ? 'warn' : 'ok'} onClick={() => (validate(), setShowProblems(true))}>
          {(counts.e || counts.w) > 0 && <b>{counts.e || counts.w}</b>}
          {counts.e ? T('오류') : counts.w ? T('경고') : T('문제 없음')}
        </button>
      </div>
      <div className="brief-acts">
        <button
          className="actcard"
          onClick={() => {
            setShowRef(true)
            setTimeout(() => document.querySelector<HTMLInputElement>('.ref .q input')?.focus(), 0)
          }}
        >
          <b>{T("원작에서 복제")}</b>
          <span>{T("오른쪽 사전에서 인격 · 스킬을 찾아 내 모드로 가져와 고치기")}</span>
        </button>
        <button className="actcard" onClick={() => newCharacter(mod, 'motion_appearances')}>
          <b>{T("새 외형 만들기")}</b>
          <span>{T("PNG 프레임으로 새 캐릭터 모션을 만드는 스튜디오 폴더")}</span>
        </button>
        <button className="actcard" onClick={() => newCharacter(mod, 'custom_motions')}>
          <b>{T("기존 캐릭터 모션 덮어쓰기")}</b>
          <span>{T("원작 외형 ID 의 모션 · 이펙트를 바꾸기")}</span>
        </button>
      </div>
      <div className="brief-keys">
        {(
          [
            ['Ctrl S', '저장'],
            ['Ctrl Shift S', '모두 저장'],
            ['Ctrl Space', '자동완성'],
            ['Tab', '회색 추천 받기'],
            ['Ctrl W', '탭 닫기'],
            ['8', '게임에서 다시 읽기'],
          ] as const
        ).map(([k, l]) => (
          <span key={k}>
            <span className="kbd">{k}</span>
            {T(l)}
          </span>
        ))}
      </div>
    </div>
  )

  /** [+ 새로 만들기] — 이미 있으면 덮어쓰지 않고 연다 */
  function createNew(kind: NewKind) {
    const item = NEW_ITEMS.find((x) => x.kind === kind)!
    if (item.ask) setAsk({ title: item.name, label: item.ask.label, initial: item.ask.initial, onOk: (v) => (setAsk(null), makeNew(kind, v.trim().replace(/[^A-Za-z0-9_-]/g, '_'))) })
    else makeNew(kind, mod)
  }
  async function makeNew(kind: NewKind, name: string) {
    if (!name) return
    let root = charRoot
    if (NEW_ITEMS.find((x) => x.kind === kind)?.inCharacter && !root) {
      const files: string[] = []
      const walk = (n: FileNode) => (n.dir ? n.children?.forEach(walk) : files.push(n.path))
      walk(await api.tree(mod))
      root = characterRoots(mod, files)[0]
      if (!root) return toast(T('먼저 [새 외형 만들기] 로 캐릭터 폴더를 만드세요'), 'err')
    }
    const list = newFiles(mod, kind, name, root)
    for (const f of list) if (!(await api.exists(f.path))) await api.write(f.path, f.body)
    await refreshTree()
    openFile(list[0].path)
  }

  function newCharacter(m: string, kind: 'motion_appearances' | 'custom_motions') {
    setAsk({
      title: kind === 'motion_appearances' ? T('새 외형') : T('기존 캐릭터 모션 덮어쓰기'),
      label: kind === 'motion_appearances' ? T("이름 (영문 권장, 'Appearance' 단어 금지). 게임 ID 는 !motions_<이름>") : T('덮어쓸 외형 ID — 사전의 "외형" 에서 찾을 수 있어요'),
      initial: kind === 'motion_appearances' ? 'MyGuy' : '10101_YiSang_BaseAppearance',
      onOk: (name) => {
        setAsk(null)
        createCharacter(m, kind, name)
      },
    })
  }
  async function createCharacter(m: string, kind: 'motion_appearances' | 'custom_motions', name: string) {
    if (kind === 'motion_appearances' && /appearance/i.test(name)) return toast(T("이름에 'Appearance' 가 들어가면 플러그인이 거부해요"), 'err')
    const root = `${m}/${kind}/${name}`
    await api.mkdir(`${root}/motions/Idle`)
    if (kind === 'motion_appearances') await api.write(`${root}/appearance.json`, JSON.stringify({ base: '10101_YiSang_BaseAppearance' }, null, 2) + '\n')
    await refreshTree()
    openMotion(root)
  }

  if (tab) {
    if (tab.kind === 'code' || tab.kind === 'dump') {
      const doc = docs.current.get(tab.key)
      const editor = doc && <CodeEditor doc={doc} onSave={() => save()} onCursorKey={setCursor} reveal={reveal} />
      const pRoot = tab.kind === 'code' && tab.path.endsWith('.particle.json') ? tab.path.replace(/\/vfx\/[^/]+$/, '') : ''
      // 쉬운 모드(블록) ↔ 전문가 모드(JSON) — 같은 문서를 두 화면으로
      const easyOrCode = (d: NonNullable<typeof doc>) => {
        const changed = (paths: string[]) => {
          refreshTree()
          validate()
          reloadPaths(tabs.filter((t) => t.kind === 'code' && paths.includes(t.path)).map((t) => t.path))
        }
        return (
          <div className="bk-wrap">
            <div className="bk-bar">
              <EasySwitch
                easy={easy}
                onChange={(v) => {
                  setEasy(v)
                  setEasyPref(v)
                }}
              />
              <span className="faint">{easy ? T('블록을 끌어다 놓거나 [+ 효과] 로 만들어요. 저장은 Ctrl+S 또는 [저장].') : T('JSON 을 직접 고쳐요. 바꾼 것은 쉬움 화면에도 그대로 보여요.')}</span>
            </div>
            <div className="bk-fill">{easy ? <BlockEditor key={tab.key + remount} doc={d} lookup={lookup} onFilesChanged={changed} /> : editor}</div>
          </div>
        )
      }
      if (doc && pRoot && pRoot !== tab.path)
        body = (
          <div className="ptl-split">
            <div className="ptl-code">{easyOrCode(doc)}</div>
            <ParticlePanel doc={doc} base={pRoot} hosted={!!state.hosted} onAccount={() => setAccount(true)} />
          </div>
        )
      else if (doc && tab.kind === 'code' && isSkillLocale(tab.path))
        body = (
          <div className="ptl-split">
            <div className="ptl-code">{easyOrCode(doc)}</div>
            <SkillTooltip doc={doc} />
          </div>
        )
      else if (doc && tab.kind === 'code' && easyKindOf(tab.path)) body = easyOrCode(doc)
      else if (doc) body = editor
    } else if (tab.kind === 'image') body = <ImageView key={tab.path + fileVer} path={tab.path} version={fileVer} onChanged={() => validate()} />
    else if (tab.kind === 'audio') body = <AudioView path={tab.path} />
    else if (tab.kind === 'story' || tab.kind === 'voice') {
      const changed = (paths: string[]) => {
        refreshTree()
        validate()
        reloadPaths(tabs.filter((t) => t.kind === 'code' && paths.includes(t.path)).map((t) => t.path))
      }
      body = tab.kind === 'story' ? <StoryStudio key={tab.key} mod={tab.path} onChanged={changed} /> : <VoiceStudio key={tab.key} mod={tab.path} onChanged={changed} />
    } else if (tab.kind === 'motion')
      body = (
        <MotionStudio
          key={tab.path + remount}
          root={tab.path}
          lookup={lookup}
          onChanged={() => {
            refreshTree()
            validate()
            reloadPaths(tabs.filter((t) => t.kind === 'code' && t.path.startsWith(tab.path)).map((t) => t.path))
          }}
          onOpenFile={(p) => openFile(p)}
        />
      )
  }

  const charRoot = tab ? characterRootOf(tab.path) : undefined

  return (
    <div className="app">
      <div className="topbar">
        <span className="brand">LETHE IDE</span>
        <button className="modsw" title={T('모드 바꾸기 (Ctrl+P)')} onClick={() => (loadState(), setQs(true))}>
          <span className="k">MOD</span>
          {mod}
          <span className="car" />
        </button>
        <span className="sep" />
        <button className="btn" disabled={!tab || !dirty.has(tab.path)} title="Ctrl S" onClick={() => save()}>
          {T("저장")}
        </button>
        {dirty.size > 1 && (
          <button className="btn" title="Ctrl Shift S" onClick={saveAll}>
            {T("모두 저장")} <span className="cnt">{dirty.size}</span>
          </button>
        )}
        <button className="btn" data-tut="new" onClick={(e) => setNewMenu({ x: e.currentTarget.getBoundingClientRect().left, y: e.currentTarget.getBoundingClientRect().bottom + 2 })}>
          {T('+ 새로 만들기')}
        </button>
        <button className="btn" data-tut="check" onClick={() => (validate(), setShowProblems(true))}>
          
          {T("검사")}
        </button>
        {charRoot && tab?.kind !== 'motion' && (
          <button className="btn" data-tut="motion" onClick={() => openMotion(charRoot)}>
            
            {T("모션 스튜디오")}
          </button>
        )}
        {charRoot && (
          <button
            className="btn"
            data-tut="particle"
            title={T('유니티 파티클 이펙트 (vfx/<이름>.particle.json)')}
            onClick={() =>
              setAsk({
                title: T('새 파티클 이펙트'),
                label: T('이름 (영문, CharacterVFX.json props 의 prefab 이름이 돼요)'),
                onOk: async (v) => {
                  const name = v.trim().replace(/[^A-Za-z0-9_-]/g, '_')
                  if (!name) return
                  const p = `${charRoot}/vfx/${name}.particle.json`
                  if (await api.exists(p)) return toast(T('같은 이름이 이미 있어요'), 'err')
                  await api.write(p, PARTICLE_TEMPLATE)
                  await refreshTree()
                  openFile(p)
                },
              })
            }
          >
            
            {T("새 파티클")}
          </button>
        )}
        {mod && (
          <>
            <button className="btn" data-tut="story" title={T('custom_stories — 대사 장면 · 목소리')} onClick={() => openTool('story', mod)}>
              {T('스토리')}
            </button>
            <button className="btn" data-tut="voice" title={T('스킬 쓸 때 · 합 이길 때 틀 소리')} onClick={() => openTool('voice', mod)}>
              {T('스킬 보이스')}
            </button>
          </>
        )}
        <span className="grow" />
        <span className="tb-prefs">
          <InstallApp />
          <ThemePicker />
          <LangPicker />
        </span>
        <span className="sep" />
        <button className={'btn toggle' + (showRef ? ' on' : '')} data-tut="ref" title={showRef ? T('사전 접기') : T('사전 펴기')} onClick={() => setShowRef((v) => !v)}>
          {T('사전')}
        </button>
        {state.hosted && <span className="sep" />}
        {state.hosted && <span data-tut="apply" style={{ display: 'contents' }}><GameApply mod={mod} ver={fileVer} beforeApply={async () => (dirty.size ? saveAll() : undefined)} /></span>}
        {state.hosted && (
          <button className={'btn toggle' + (showTest ? ' on' : '')} data-tut="test" onClick={() => setShowTest((v) => !v)}>
            {T('게임 테스트')}
          </button>
        )}
        <span className="sep" />
        <a className="btn primary" data-tut="zip" href={api.exportUrl(mod)} download>
          {T("ZIP 으로 내보내기")}
        </a>
      </div>

      <div className="workbench" style={{ gridTemplateColumns: showRef ? `${lw}px 4px 1fr 4px ${rw}px` : `${lw}px 4px 1fr` }}>
        <div className="col left">
          <div className="panelhead">
            <span className={`tab${leftTab === 'mod' ? ' on' : ''}`} onClick={() => setLeftTab('mod')}>
              
              {T("내 모드")}
            </span>
            <span className={`tab${leftTab === 'dump' ? ' on' : ''}`} onClick={() => setLeftTab('dump')}>
              
              {T("원작 데이터")}
            </span>
            <span className="grow" />
            {leftTab === 'mod' && (
              <button className="btn small ghost" title={T('새로 고침')} onClick={refreshTree}>
                ↻
              </button>
            )}
          </div>
          {leftTab === 'mod' ? (
            <Explorer
              root={tree}
              selected={tab?.path ?? ''}
              problems={problems}
              onOpen={(p) => openFile(p)}
              onOpenMotion={openMotion}
              onChanged={() => {
                refreshTree()
                validate()
                setFileVer((v) => v + 1)
              }}
              onPathGone={onPathGone}
            />
          ) : (
            <DumpBrowser onOpen={(p) => openFile(p, { dump: true })} />
          )}
        </div>
        <Splitter onDrag={(dx) => setLw((w) => Math.max(180, Math.min(600, w + dx)))} />

        <div className="center">
          <div className="tabs">
            {tabs.map((t) => (
              <div
                key={t.key}
                className={`t${t.key === active ? ' on' : ''}`}
                onClick={() => setActive(t.key)}
                onMouseDown={(e) => e.button === 1 && (e.preventDefault(), closeTab(t.key))}
                title={t.path}
              >
                {t.kind === 'motion' && <span className="kind">{T("모션")}</span>}
                {t.kind === 'dump' && <span className="kind">{T("원작")}</span>}
                {t.kind === 'story' && <span className="kind">{T('스토리')}</span>}
                {t.kind === 'voice' && <span className="kind">{T('보이스')}</span>}
                <span>{tabLabel(t, tabs)}</span>
                {dirty.has(t.path) && t.kind === 'code' ? (
                  <span className="dot" />
                ) : (
                  <span
                    className="x"
                    onClick={(e) => {
                      e.stopPropagation()
                      closeTab(t.key)
                    }}
                  >
                    ×
                  </span>
                )}
              </div>
            ))}
          </div>
          <div className="editorhost">{body}</div>
          {showActivity && (
            <ActivityPanel
              items={activity}
              follow={follow}
              setFollow={setFollow}
              onOpen={(path) => openFile(path)}
              onClose={() => setShowActivity(false)}
              onClear={() => setActivity([])}
            />
          )}
          {showTest && <GameTestPanel mod={mod} onClose={() => setShowTest(false)} />}
          {showProblems && problems.length > 0 && (
            <div className="problems" style={{ maxHeight: 180 }}>
              <div className="panelhead">
                
                {T("문제")}{' '}{problems.length}
                <span className="grow" />
                {problems.filter((p) => p.fix).length > 1 && (
                  <button className="btn small" onClick={() => fixProblems(problems.filter((p) => p.fix))}>
                    {T('모두 고치기')}
                  </button>
                )}
                <button className="btn small ghost" onClick={() => setShowProblems(false)}>
                  ×
                </button>
              </div>
              <div className="list">
                {problems.map((p, i) => (
                  <div key={i} className="p" onClick={() => p.path.endsWith('.json') && openFile(p.path, { line: p.line, col: p.col })}>
                    <span className={`sev ${p.severity}`}>{p.severity === 'error' ? T('오류') : p.severity === 'warning' ? T('경고') : T('참고')}</span>
                    <span>{p.message}</span>
                    {p.fix && (
                      <button
                        className="btn small"
                        onClick={(e) => {
                          e.stopPropagation()
                          fixProblems([p])
                        }}
                      >
                        {T('고치기')}
                      </button>
                    )}
                    <span className="where">
                      {p.path.split('/').slice(-2).join('/')}
                      {p.line ? `:${p.line}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        {showRef && <Splitter onDrag={(dx) => setRw((w) => Math.max(220, Math.min(700, w - dx)))} />}

        <div className="col right" style={{ display: showRef ? undefined : 'none' }}>
          <div className="panelhead">{T("사전 — 원작 데이터")}</div>
          <Reference
            lookup={lookup}
            mod={mod}
            query={refQuery}
            onInsert={(t) => {
              if (!insertAtCursor(t)) navigator.clipboard.writeText(t).then(() => toast(T('클립보드에 복사했어요')))
            }}
            onImported={(paths, main) => {
              reloadPaths(paths)
              if (main ?? paths[0]) openFile(main ?? paths[0])
            }}
          />
        </div>
      </div>

      <div className="statusbar">
        <span className="mono">{state.letheDir}</span>
        {state.hosted && (
          <span style={{ cursor: 'pointer' }} data-tut="account" onClick={() => setAccount(true)}>
            
            {T("계정 · MCP")}
          </span>
        )}
        <span>{lookup ? T("색인: 스킬 {0} · 인격 {1} · 스크립트 {2}", lookup.ix.kinds.skill?.length ?? 0, lookup.ix.kinds.personality?.length ?? 0, lookup.ix.kinds.script?.length ?? 0) : T('색인 만드는 중…')}</span>
        <span className="grow" style={{ flex: 1 }} />
        <span className={tut ? 'tut-on' : ''} style={{ cursor: 'pointer' }} onClick={() => tutToggle(!tut)}>
          {T('튜토리얼')}
        </span>
        {state.hosted && (
          <span style={{ cursor: 'pointer' }} onClick={() => setShowTest((v) => !v)}>
            {T('게임 테스트')}
          </span>
        )}
        <span className={Date.now() - aiBusy < 8000 ? 'ai-live' : ''} style={{ cursor: 'pointer' }} onClick={() => setShowActivity((v) => !v)}>
          {Date.now() - aiBusy < 8000 ? T('AI 작업 중') : T('AI 활동')} {activity.length > 0 ? activity.length : ''}
        </span>
        {counts.e > 0 && <span className="err" style={{ cursor: 'pointer' }} onClick={() => setShowProblems(true)}>{T("오류")}{' '}{counts.e}</span>}
        {counts.w > 0 && <span className="warn" style={{ cursor: 'pointer' }} onClick={() => setShowProblems(true)}>{T("경고")}{' '}{counts.w}</span>}
        {cursor && tab?.kind === 'code' && <span>{T("줄:칸")}{' '}{cursor}</span>}
      </div>
      {ask && <Prompt {...ask} onClose={() => setAsk(null)} />}
      {qs && (
        <QuickSwitch
          state={state}
          current={mod}
          onClose={() => setQs(false)}
          onHome={() => setMod('')}
          onPick={(m) => {
            loadState()
            setMod(m)
          }}
        />
      )}
      {tut && (
        <Tutorial
          key={mod}
          onClose={() => tutToggle(false)}
          ctx={{
            mod,
            hosted: !!state.hosted,
            active: tab?.path ?? '',
            hasDump: !!state.hasDump,
            restart: async () => {
              let n = 2
              while (state.mods.some((m) => m.name === `Tutorial-${n}`)) n++
              const name = `Tutorial-${n}`
              await api.newMod(name, false)
              localStorage.setItem(`letheide.tutOn.${name}`, '1')
              await loadState()
              setMod(name)
            },
            openFile: (p) => openFile(p),
            search: (q) => (setShowRef(true), setRefQuery((r) => ({ q, n: r.n + 1 }))),
            createNew,
            newCharacter: () => newCharacter(mod, 'motion_appearances'),
            openMotion,
            openTool: (k) => openTool(k, mod),
            validate: () => (validate(), setShowProblems(true)),
            showTest: () => setShowTest(true),
            showAccount: () => setAccount(true),
            refresh: () => (refreshTree(), setRemount((n) => n + 1)),
          }}
        />
      )}
      {newMenu && (
        <ContextMenu
          x={newMenu.x}
          y={newMenu.y}
          onClose={() => setNewMenu(null)}
          items={[
            ...NEW_ITEMS.map((it) => ({ label: `${it.name} — ${it.hint}`, onClick: () => (setNewMenu(null), createNew(it.kind)) })),
            'sep' as const,
            { label: T('새 외형 (PNG 모션 캐릭터)'), onClick: () => (setNewMenu(null), newCharacter(mod, 'motion_appearances')) },
            { label: T('새 스토리 — 스토리 화면에서'), onClick: () => (setNewMenu(null), openTool('story', mod)) },
          ]}
        />
      )}
      {account && (
        <Modal
          title={T("{0} — 계정", state.user?.name ?? '')}
          onClose={() => setAccount(false)}
          footer={
            <button className="btn ghost" onClick={logout}>
              
              {T("로그아웃")}
            </button>
          }
        >
          <div className="account">
            <h4>{T("내 MCP 주소 — AI 연결")}</h4>
            <McpPanel />
            <h4>{T("연결 프로그램")}</h4>
            <LinkPanel />
            <h4>{T("게임 데이터")}</h4>
            <DumpUpload hasDump={state.hasDump} onDone={() => location.reload()} />
          </div>
        </Modal>
      )}
    </div>
  )
}

function fmtSize(n: number) {
  if (n < 1024) return n + ' B'
  if (n < 1 << 20) return (n / 1024).toFixed(0) + ' KB'
  return (n / (1 << 20)).toFixed(1) + ' MB'
}
