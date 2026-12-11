import { T } from '../i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, type FileNode } from '../api'
import { uploadFiles } from '../Explorer'
import { Lookup, MOTION_NAMES } from '../lethe'
import { useToast } from '../ui'
import { FieldList, NumberField } from './Fields'
import {
  DEFAULT_FPS,
  PHASE_HELP,
  TRACK_FIELDS,
  coinFolderName,
  compareNatural,
  defaultAnim,
  effectiveDuration,
  frameIndexAt,
  isSkillName,
  newCoin,
  newItem,
  newSkillFile,
  parseAnim,
  parseMotionFolder,
  parseSkill,
  phaseFields,
  serializeAnim,
  serializeSkill,
  type Anim,
  type Json,
  type MotionFolder,
  type SkillFile,
  type TrackKind,
} from './model'
import { Stage, alphaBounds, spriteImage } from './Stage'
import { Timeline, type Sel } from './Timeline'
import { WeaponPanel, stageWeapon, useWeapon } from './WeaponPanel'
import './studio.css'

/** 저장 안 된 스튜디오 (App 이 탭 닫을 때 본다) */
export const studioDirty = new Set<string>()

const isPng = (n: string) => /\.png$/i.test(n)
const isSound = (n: string) => /\.(wav|ogg)$/i.test(n)

interface Props {
  root: string
  lookup: Lookup | null
  onChanged: () => void
  onOpenFile: (p: string) => void
}

type Snapshot = { folders: Record<string, string>; skills: Record<string, string> }

export function MotionStudio({ root, lookup, onChanged, onOpenFile }: Props) {
  const toast = useToast()
  const isNewAppearance = root.includes('/motion_appearances/')
  const charName = root.split('/').pop()!
  const [loading, setLoading] = useState(true)
  const [folders, setFolders] = useState<Map<string, MotionFolder>>(new Map())
  const [skills, setSkills] = useState<Map<string, SkillFile>>(new Map())
  const [appearance, setAppearance] = useState<{ base: string } | null>(null)
  const [dirtyF, setDirtyF] = useState<Set<string>>(new Set())
  const [dirtyS, setDirtyS] = useState<Set<string>>(new Set())
  const [dirtyA, setDirtyA] = useState(false)
  const [cur, setCur] = useState<{ base: string; coin: number }>({ base: 'Idle', coin: 0 })
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [loop, setLoop] = useState(true)
  const [sel, setSel] = useState<Sel>(null)
  const [mode, setMode] = useState<'frame' | 'battle'>('frame')
  const [onion, setOnion] = useState(false)
  const [panel, setPanel] = useState<'frame' | 'sprites' | 'sounds' | 'settings' | 'coin' | 'weapon' | 'char'>('frame')
  const [snapFps, setSnapFps] = useState(60)
  const [spaceFps, setSpaceFps] = useState(DEFAULT_FPS)
  const [moveAll, setMoveAll] = useState(false)
  const [ver, setVer] = useState(Date.now())
  const [rev, setRev] = useState(0)
  const [addOpen, setAddOpen] = useState(false)
  const undo = useRef<Snapshot[]>([])
  const redo = useRef<Snapshot[]>([])

  const bump = () => setRev((r) => r + 1)

  // ── 읽기 ──
  const load = useCallback(async () => {
    setLoading(true)
    const tree: FileNode = await api.tree(root).catch(() => ({ name: charName, path: root, dir: true, children: [] }))
    const fm = new Map<string, MotionFolder>()
    const motionsDir = tree.children?.find((c) => c.dir && c.name === 'motions')
    for (const d of motionsDir?.children ?? []) {
      if (!d.dir) continue
      const files = (d.children ?? []).filter((c) => !c.dir).map((c) => c.name)
      const pngs = files.filter(isPng).sort(compareNatural)
      const sounds = files.filter(isSound).sort(compareNatural)
      const { base, coin } = parseMotionFolder(d.name)
      let anim: Anim
      let hasFile = false
      let error: string | undefined
      if (files.includes('animation.json')) {
        hasFile = true
        try {
          anim = parseAnim(await api.read(`${d.path}/animation.json`))
        } catch (e) {
          error = (e as Error).message
          anim = defaultAnim(pngs)
        }
      } else anim = defaultAnim(pngs)
      fm.set(d.name, { name: d.name, base, coin, pngs, sounds, anim, hasFile, error })
    }
    const sm = new Map<string, SkillFile>()
    for (const f of tree.children ?? []) {
      if (f.dir || !f.name.endsWith('.json')) continue
      const name = f.name.slice(0, -5)
      if (!MOTION_NAMES.includes(name)) continue
      try {
        sm.set(name, { name, path: f.path, data: parseSkill(await api.read(f.path)), exists: true })
      } catch (e) {
        sm.set(name, { name, path: f.path, data: { coins: [] }, exists: true, error: (e as Error).message })
      }
    }
    let app: { base: string } | null = null
    if (isNewAppearance) {
      app = { base: '' }
      if (tree.children?.some((c) => c.name === 'appearance.json')) {
        try {
          const o = JSON.parse(await api.read(`${root}/appearance.json`))
          app = { base: String(o.base ?? '') }
        } catch {
          /* 깨진 파일 */
        }
      }
    }
    setFolders(fm)
    setSkills(sm)
    setAppearance(app)
    setDirtyF(new Set())
    setDirtyS(new Set())
    setDirtyA(false)
    setVer(Date.now())
    undo.current = []
    redo.current = []
    setLoading(false)
    setCur((c) => {
      const bases = new Set([...[...fm.values()].map((f) => f.base), ...sm.keys()])
      if (bases.has(c.base)) return c
      return { base: [...bases][0] ?? 'Idle', coin: 0 }
    })
  }, [root])

  useEffect(() => {
    load()
  }, [load])

  const dirty = dirtyF.size > 0 || dirtyS.size > 0 || dirtyA
  useEffect(() => {
    if (dirty) studioDirty.add(root)
    else studioDirty.delete(root)
    return () => {
      studioDirty.delete(root)
    }
  }, [dirty])

  // ── 지금 보고 있는 것 ──
  const motionList = useMemo(() => {
    const m = new Map<string, number>() // base → 코인 수
    for (const f of folders.values()) m.set(f.base, Math.max(m.get(f.base) ?? 1, f.coin + 1))
    for (const [n, s] of skills) m.set(n, Math.max(m.get(n) ?? 1, s.data.coins.length || 1))
    return [...m.entries()].sort((a, b) => MOTION_NAMES.indexOf(a[0]) - MOTION_NAMES.indexOf(b[0]) || compareNatural(a[0], b[0]))
  }, [folders, skills, rev])

  const ownFolder = folders.get(coinFolderName(cur.base, cur.coin))
  const folder = ownFolder ?? folders.get(cur.base) // 없으면 첫 코인 그림을 같이 씀
  const anim = folder?.anim ?? null
  const folderPath = folder ? `${root}/motions/${folder.name}` : ''
  const skill = skills.get(cur.base)
  const coin = skill?.data.coins[cur.coin] as Json | undefined
  const coinTotal = effectiveDuration(coin, anim?.duration)
  const axis = Math.max(anim?.duration ?? 0, coin ? coinTotal : 0, 0.1)
  const coinCount = motionList.find((m) => m[0] === cur.base)?.[1] ?? 1
  const weapon = useWeapon(folderPath, panel === 'weapon' && !!folder)

  // ── 되돌리기 ──
  const snapshot = (): Snapshot => ({
    folders: Object.fromEntries([...folders].map(([k, f]) => [k, serializeAnim(f.anim)])),
    skills: Object.fromEntries([...skills].map(([k, s]) => [k, JSON.stringify(s.data)])),
  })
  const lastSnap = useRef<Snapshot | null>(null)
  useEffect(() => {
    if (!loading) lastSnap.current = snapshot()
  }, [loading])
  const commit = () => {
    if (lastSnap.current) undo.current.push(lastSnap.current)
    if (undo.current.length > 200) undo.current.shift()
    redo.current = []
    lastSnap.current = snapshot()
  }
  const restore = (s: Snapshot) => {
    for (const [k, txt] of Object.entries(s.folders)) {
      const f = folders.get(k)
      if (f && serializeAnim(f.anim) !== txt) {
        f.anim = parseAnim(txt)
        setDirtyF((d) => new Set(d).add(k))
      }
    }
    for (const [k, txt] of Object.entries(s.skills)) {
      const sk = skills.get(k)
      if (sk && JSON.stringify(sk.data) !== txt) {
        sk.data = JSON.parse(txt)
        setDirtyS((d) => new Set(d).add(k))
      }
    }
    lastSnap.current = s
    bump()
  }
  const doUndo = () => {
    const s = undo.current.pop()
    if (!s) return
    redo.current.push(snapshot())
    restore(s)
  }
  const doRedo = () => {
    const s = redo.current.pop()
    if (!s) return
    undo.current.push(snapshot())
    restore(s)
  }

  const touchAnim = (done = true) => {
    if (!folder) return
    setDirtyF((d) => (d.has(folder.name) ? d : new Set(d).add(folder.name)))
    bump()
    if (done) commit()
  }
  const touchSkill = (done = true) => {
    setDirtyS((d) => (d.has(cur.base) ? d : new Set(d).add(cur.base)))
    bump()
    if (done) commit()
  }

  // ── 저장 ──
  const save = async () => {
    try {
      for (const k of dirtyF) {
        const f = folders.get(k)
        if (f) {
          await api.write(`${root}/motions/${k}/animation.json`, serializeAnim(f.anim))
          f.hasFile = true
        }
      }
      for (const k of dirtyS) {
        const s = skills.get(k)
        if (s) {
          await api.write(s.path, serializeSkill(s.data))
          s.exists = true
        }
      }
      if (dirtyA && appearance) {
        const body = appearance.base ? { base: appearance.base } : {}
        await api.write(`${root}/appearance.json`, JSON.stringify(body, null, 2) + '\n')
      }
      const n = dirtyF.size + dirtyS.size + (dirtyA ? 1 : 0)
      setDirtyF(new Set())
      setDirtyS(new Set())
      setDirtyA(false)
      toast(T("{0}개 파일 저장 — 게임에서 전투를 나갔다 들어오면 반영돼요", n), 'ok')
      onChanged()
    } catch (e) {
      toast(T("저장 실패: {0}", (e as Error).message), 'err')
    }
  }

  // ── 재생 ──
  const tRef = useRef(t)
  tRef.current = t
  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last = performance.now()
    const len = mode === 'battle' && coin ? coinTotal : anim?.duration ?? 1
    const audios: HTMLAudioElement[] = []
    const fired = new Set<number>()
    const step = (now: number) => {
      const dt = (now - last) / 1000
      last = now
      let nt = tRef.current + dt
      if (nt >= len) {
        if (!loop) {
          setPlaying(false)
          setT(len)
          return
        }
        nt = nt % Math.max(len, 0.01)
        fired.clear()
      }
      if (anim && folder)
        anim.sfx.forEach((s, i) => {
          if (!fired.has(i) && s.t <= nt && s.t > nt - 0.25) {
            fired.add(i)
            const a = new Audio(api.rawUrl(`${folderPath}/${s.file}`))
            a.currentTime = s.clipIn ?? 0
            a.play().catch(() => {})
            if (s.duration) setTimeout(() => a.pause(), s.duration * 1000)
            audios.push(a)
          }
        })
      setT(nt)
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(raf)
      audios.forEach((a) => a.pause())
    }
  }, [playing, loop, mode, anim, coinTotal, folderPath])

  // ── 키보드 ──
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        save()
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        e.shiftKey ? doRedo() : doUndo()
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        doRedo()
      } else if (e.key === ' ') {
        e.preventDefault()
        setPlaying((p) => !p)
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        removeSelected()
      } else if (e.key.startsWith('Arrow') && anim && sel?.kind === 'frame') {
        e.preventDefault()
        const d = e.shiftKey ? 0.1 : 0.01
        const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0
        const dy = e.key === 'ArrowUp' ? d : e.key === 'ArrowDown' ? -d : 0
        nudge(dx, dy, true)
      } else if (e.key === ',' || e.key === '.') {
        if (!anim?.frames.length) return
        const i = sel?.kind === 'frame' ? sel.i : 0
        const n = Math.max(0, Math.min(anim.frames.length - 1, i + (e.key === '.' ? 1 : -1)))
        setSel({ kind: 'frame', i: n })
        setT(anim.frames[n].t)
      }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  // ── 편집 동작 ──
  const selFrame = sel?.kind === 'frame' && anim ? anim.frames[sel.i] : undefined

  const nudge = (dx: number, dy: number, done: boolean) => {
    if (!anim) return
    const targets = moveAll ? anim.frames : selFrame ? [selFrame] : []
    if (!targets.length && anim.frames.length) {
      const i = Math.max(0, anim.frames.findIndex((f, j) => f.t <= t && (anim.frames[j + 1]?.t ?? Infinity) > t))
      setSel({ kind: 'frame', i })
      targets.push(anim.frames[i])
    }
    for (const f of targets) {
      f.offset = [Math.round((f.offset[0] + dx) * 10000) / 10000, Math.round((f.offset[1] + dy) * 10000) / 10000]
    }
    touchAnim(done)
  }

  const removeSelected = () => {
    if (!sel) return
    if (sel.kind === 'frame' && anim) {
      if (anim.frames.length <= 1) return toast(T('마지막 프레임은 지울 수 없어요'))
      anim.frames.splice(sel.i, 1)
      setSel(null)
      touchAnim()
    } else if (sel.kind === 'sfx' && anim) {
      anim.sfx.splice(sel.i, 1)
      setSel(null)
      touchAnim()
    } else if (coin && sel.kind !== 'frame' && sel.kind !== 'sfx') {
      const arr = coin[sel.kind] as Json[] | undefined
      arr?.splice(sel.i, 1)
      setSel(null)
      touchSkill()
    }
  }

  const ensureFolder = async (name: string) => {
    if (folders.has(name)) return folders.get(name)!
    await api.mkdir(`${root}/motions/${name}`)
    const { base, coin: c } = parseMotionFolder(name)
    const f: MotionFolder = { name, base, coin: c, pngs: [], sounds: [], anim: defaultAnim([]), hasFile: false }
    f.anim.frames = []
    folders.set(name, f)
    setFolders(new Map(folders))
    return f
  }

  const onDropFiles = async (files: FileList) => {
    const name = ownFolder?.name ?? coinFolderName(cur.base, cur.coin)
    const f = await ensureFolder(name)
    const dir = `${root}/motions/${name}`
    const list = Array.from(files)
    await uploadFiles(dir, list, toast)
    const pngNames = list.filter((x) => /\.(png|jpe?g|gif|webp)$/i.test(x.name)).map((x) => x.name.replace(/\.(jpe?g|gif|webp)$/i, '.png'))
    const sounds = list.filter((x) => isSound(x.name)).map((x) => x.name)
    const wasEmpty = f.anim.frames.length === 0
    f.pngs = [...new Set([...f.pngs, ...pngNames])].sort(compareNatural)
    f.sounds = [...new Set([...f.sounds, ...sounds])].sort(compareNatural)
    // 새 PNG 는 끝에 이어 붙인다
    const fps = spaceFps || DEFAULT_FPS
    const used = new Set(f.anim.frames.map((x) => x.sprite))
    let tt = wasEmpty ? 0 : f.anim.duration
    for (const p of [...pngNames].sort(compareNatural)) {
      if (used.has(p)) continue
      f.anim.frames.push({ t: tt, sprite: p, offset: [0, 0], scale: 1 })
      tt += 1 / fps
    }
    f.anim.duration = Math.max(f.anim.duration, tt)
    if (wasEmpty) f.anim.duration = tt || 1 / fps
    setDirtyF((d) => new Set(d).add(name))
    setVer(Date.now())
    bump()
    commit()
    onChanged()
  }

  const addFrameAt = (sprite: string) => {
    if (!anim) return
    const i = anim.frames.findIndex((f) => Math.abs(f.t - t) < 1e-4)
    if (i >= 0) {
      anim.frames[i].sprite = sprite
      setSel({ kind: 'frame', i })
    } else {
      const fr = { t: Math.round(t * 1000) / 1000, sprite, offset: [0, 0] as [number, number], scale: 1 }
      anim.frames.push(fr)
      anim.frames.sort((a, b) => a.t - b.t)
      setSel({ kind: 'frame', i: anim.frames.indexOf(fr) })
      if (fr.t >= anim.duration) anim.duration = fr.t + 1 / (spaceFps || DEFAULT_FPS)
    }
    touchAnim()
  }

  const addSfxAt = (file: string) => {
    if (!anim) return
    anim.sfx.push({ t: Math.round(t * 1000) / 1000, file })
    setSel({ kind: 'sfx', i: anim.sfx.length - 1 })
    touchAnim()
  }

  const spaceEvenly = () => {
    if (!anim || !spaceFps) return
    anim.frames.sort((a, b) => a.t - b.t).forEach((f, i) => (f.t = Math.round((i / spaceFps) * 10000) / 10000))
    anim.duration = Math.round((anim.frames.length / spaceFps) * 10000) / 10000
    touchAnim()
  }

  const align = async (xOnly: boolean) => {
    if (!anim || !folder) return
    let n = 0
    for (const f of anim.frames) {
      const im = spriteImage(`${folderPath}/${f.sprite}`, ver)
      if (!im.complete) await new Promise((r) => (im.onload = r))
      const b = alphaBounds(im)
      if (!b) continue
      const ep = f.scale > 0 ? anim.ppu / f.scale : anim.ppu
      const cx = (b.x0 + b.x1 + 1) / 2
      f.offset[0] = Math.round((-(cx - b.w / 2) / ep) * 10000) / 10000
      if (!xOnly) f.offset[1] = Math.round((-(b.h - (b.y1 + 1)) / ep) * 10000) / 10000
      n++
    }
    touchAnim()
    toast(T("{0}개 프레임 정렬", n), 'ok')
  }

  const ensureSkill = (): SkillFile => {
    let s = skills.get(cur.base)
    if (!s) {
      s = { name: cur.base, path: `${root}/${cur.base}.json`, data: newSkillFile(), exists: false }
      s.data.coins = []
      skills.set(cur.base, s)
      setSkills(new Map(skills))
    }
    while (s.data.coins.length <= cur.coin) s.data.coins.push(newCoin())
    return s
  }

  const addMotion = async (name: string) => {
    setAddOpen(false)
    await ensureFolder(name)
    setCur({ base: name, coin: 0 })
    setT(0)
    setSel(null)
    onChanged()
  }

  const addCoin = () => {
    const s = ensureSkill()
    const n = Math.max(coinCount, s.data.coins.length)
    while (s.data.coins.length <= n) s.data.coins.push(newCoin())
    setCur({ base: cur.base, coin: n })
    touchSkill()
  }

  if (loading) return <div className="empty">{T("불러오는 중…")}</div>

  const selItem = sel && coin && sel.kind !== 'frame' && sel.kind !== 'sfx' ? ((coin[sel.kind] as Json[] | undefined)?.[sel.i] as Json | undefined) : undefined
  const usedSprites = new Set(anim?.frames.map((f) => f.sprite))
  const allSounds = folder?.sounds ?? []

  return (
    <div className="studio">
      <div className="st-head">
        <span className="st-title">{charName}</span>
        <span className="dim">{isNewAppearance ? T("새 외형 · 게임 ID !motions_{0}", charName) : T('기존 외형 덮어쓰기')}</span>
        <span style={{ flex: 1 }} />
        <button className="btn small" disabled={!undo.current.length} onClick={doUndo} title="Ctrl Z">
          
          {T("되돌리기")}
        </button>
        <button className="btn small" disabled={!redo.current.length} onClick={doRedo} title="Ctrl Y">
          
          {T("다시")}
        </button>
        <button className="btn small" onClick={load} title={T('디스크에서 다시 읽기')}>
          
          {T("다시 읽기")}
        </button>
        <button className={`btn small${dirty ? ' primary' : ''}`} disabled={!dirty} onClick={save}>
          
          {T("저장")}{dirty ? ` (${dirtyF.size + dirtyS.size + (dirtyA ? 1 : 0)})` : ''}
        </button>
      </div>

      <div className="st-motions">
        {motionList.map(([base, n]) => (
          <button key={base} className={`mt${base === cur.base ? ' on' : ''}`} onClick={() => (setCur({ base, coin: 0 }), setT(0), setSel(null))}>
            {base}
            {n > 1 && <span className="n">{n}</span>}
            {(dirtyS.has(base) || [...dirtyF].some((f) => parseMotionFolder(f).base === base)) && <i className="d" />}
          </button>
        ))}
        <div style={{ position: 'relative' }}>
          <button className="mt add" onClick={() => setAddOpen((o) => !o)}>
            
            {T("+ 모션")}
          </button>
          {addOpen && <AddMotionMenu have={new Set(motionList.map((m) => m[0]))} onPick={addMotion} onClose={() => setAddOpen(false)} />}
        </div>
      </div>

      {(isSkillName(cur.base) || skill) && (
        <div className="st-coins">
          <span className="faint">{T("코인")}</span>
          {Array.from({ length: Math.max(coinCount, skill?.data.coins.length ?? 0) }, (_, i) => {
            const hasF = folders.has(coinFolderName(cur.base, i))
            const hasJ = !!skill?.data.coins[i]
            return (
              <button key={i} className={`mt small${i === cur.coin ? ' on' : ''}`} onClick={() => (setCur({ base: cur.base, coin: i }), setT(0), setSel(null))} title={`${hasF ? T('전용 그림 있음') : T('첫 코인 그림 사용')} · ${hasJ ? T('JSON 있음') : T('JSON 없음')}`}>
                {i + 1}
                <span className="flags">
                  <b className={hasF ? 'on' : ''}>{T("그림")}</b>
                  <b className={hasJ ? 'on' : ''}>JSON</b>
                </span>
              </button>
            )
          })}
          <button className="mt small add" onClick={addCoin}>
            
            {T("+ 코인")}
          </button>
          {!ownFolder && cur.coin > 0 && folder && (
            <span className="faint" style={{ marginLeft: 8 }}>
              
              {T("이 코인은")}{' '}{folder.name} {' '}{T("그림을 같이 써요 —")}{' '}
              <button className="btn small" onClick={() => ensureFolder(coinFolderName(cur.base, cur.coin)).then(() => (bump(), onChanged()))}>
                {coinFolderName(cur.base, cur.coin)} {' '}{T("폴더 만들기")}
              </button>
            </span>
          )}
        </div>
      )}

      <div className="st-main">
        <div className="st-left">
          {folder ? (
            <Stage
              folder={folderPath}
              anim={anim!}
              t={t}
              sel={sel?.kind === 'frame' ? sel.i : -1}
              ver={ver}
              mode={mode}
              onion={onion}
              sim={coin ? { coin, total: coinTotal } : undefined}
              onNudge={nudge}
              onDropFiles={onDropFiles}
              weapon={
                panel === 'weapon'
                  ? stageWeapon(weapon, () => {
                      const i = sel?.kind === 'frame' ? sel.i : frameIndexAt(anim!.frames, t)
                      const n = anim!.frames[i + 1]
                      if (!n) return
                      setSel({ kind: 'frame', i: i + 1 })
                      setT(n.t)
                    })
                  : undefined
              }
            />
          ) : (
            <div
              className="empty stage"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                if (e.dataTransfer.files.length) onDropFiles(e.dataTransfer.files)
              }}
            >
              <h2>{cur.base} {' '}{T("에 그림이 없어요")}</h2>
              <div>{T("PNG 를 여기에 끌어다 놓으면 motions/")}{coinFolderName(cur.base, cur.coin)}{T("/ 에 들어가고 순서대로 프레임이 돼요.")}</div>
              <div className="faint">{T("8비트 RGB/RGBA PNG 만 게임이 읽어요. 팔레트·16비트 PNG 나 JPG 는 자동으로 바꿔 넣어요.")}</div>
            </div>
          )}
          <div className="st-transport">
            <button className="btn small" onClick={() => setPlaying((p) => !p)} title={T('스페이스')}>
              {playing ? T('멈춤') : T('재생')}
            </button>
            <button className="btn small" onClick={() => (setT(0), setPlaying(false))}>
              
              {T("처음")}
            </button>
            <label className="check">
              <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} /> {' '}{T("반복")}
            </label>
            <span className="mono" style={{ minWidth: 120 }}>
              {t.toFixed(3)}s / {(mode === 'battle' && coin ? coinTotal : anim?.duration ?? 0).toFixed(3)}s
            </span>
            <span className="seg">
              <button className={mode === 'frame' ? 'on' : ''} onClick={() => setMode('frame')}>
                
                {T("프레임")}
              </button>
              <button className={mode === 'battle' ? 'on' : ''} onClick={() => setMode('battle')} disabled={!coin} title={coin ? '' : T('이 모션에 스킬 JSON 이 없어요')}>
                
                {T("전투 미리보기")}
              </button>
            </span>
            <label className="check">
              <input type="checkbox" checked={onion} onChange={(e) => setOnion(e.target.checked)} /> {' '}{T("앞 프레임 겹쳐 보기")}
            </label>
            <label className="check">
              <input type="checkbox" checked={moveAll} onChange={(e) => setMoveAll(e.target.checked)} /> {' '}{T("끌면 전부 이동")}
            </label>
            <span style={{ flex: 1 }} />
            <span className="faint">{T("스냅")}</span>
            <select className="field" value={snapFps} onChange={(e) => setSnapFps(Number(e.target.value))}>
              <option value={0}>{T("없음")}</option>
              <option value={12}>12fps</option>
              <option value={24}>24fps</option>
              <option value={30}>30fps</option>
              <option value={60}>60fps</option>
            </select>
          </div>
          <Timeline
            anim={anim}
            axis={axis}
            t={t}
            onScrub={(x) => (setT(x), setPlaying(false))}
            sel={sel}
            onSelect={(s) => {
              setSel(s)
              if (s?.kind === 'frame') setPanel((p) => (p === 'weapon' ? p : 'frame'))
              else if (s?.kind === 'sfx') setPanel('sounds')
              else if (s) setPanel('coin')
            }}
            onMoveFrame={(i, nt, done) => {
              if (!anim) return
              if (!done) {
                const f = anim.frames[i]
                f.t = Math.max(0, nt)
                anim.frames.sort((a, b) => a.t - b.t)
                setSel({ kind: 'frame', i: anim.frames.indexOf(f) })
                if (f.t >= anim.duration) anim.duration = Math.round((f.t + 1 / (spaceFps || DEFAULT_FPS)) * 10000) / 10000
                setT(f.t)
              }
              touchAnim(done)
            }}
            onMoveSfx={(i, nt, done) => {
              if (!anim) return
              if (!done) anim.sfx[i].t = Math.max(0, nt)
              touchAnim(done)
            }}
            coin={coin}
            coinTotal={coinTotal}
            onCoinChange={(done) => touchSkill(done)}
            onAddItem={(kind, frac) => {
              const s = ensureSkill()
              const c = s.data.coins[cur.coin] as Json
              const arr = ((c[kind] as Json[] | undefined) ?? (c[kind] = [])) as Json[]
              arr.push(newItem(kind, frac))
              setSel({ kind, i: arr.length - 1 })
              setPanel('coin')
              touchSkill()
            }}
            snap={snapFps ? 1 / snapFps : 0}
          />
          {!coin && (isSkillName(cur.base) || cur.base === 'Idle' || true) && (
            <div className="st-nocoin">
              {skill?.error ? (
                <span style={{ color: 'var(--err)' }}>
                  {cur.base}{T(".json 을 읽을 수 없어요:")}{' '}{skill.error}{' '}
                  <button className="btn small" onClick={() => onOpenFile(skill.path)}>
                    
                    {T("텍스트로 열기")}
                  </button>
                </span>
              ) : (
                <>
                  <span className="faint">
                    {cur.base}.json {skill ? T("에 {0}번째 코인이 없어요", cur.coin + 1) : T('이 없어요')} {' '}{T("— 이동·피해·카메라 타이밍을 넣으려면")}
                  </span>
                  <button
                    className="btn small"
                    onClick={() => {
                      ensureSkill()
                      touchSkill()
                    }}
                  >
                    
                    {T("만들기")}
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <div className="st-right">
          <div className="panelhead">
            {(
              [
                ['frame', T('프레임')],
                ['sprites', T('그림')],
                ['sounds', T('소리')],
                ['settings', T('설정')],
                ['coin', T('코인')],
                ['weapon', T('망(望)')],
                ...(isNewAppearance ? [['char', T('외형')]] : []),
              ] as [typeof panel, string][]
            ).map(([k, l]) => (
              <span key={k} className={`tab${panel === k ? ' on' : ''}`} onClick={() => setPanel(k)}>
                {l}
              </span>
            ))}
          </div>
          <div className="st-panel">
            {panel === 'frame' &&
              (selFrame && anim ? (
                <div className="fields">
                  <label className="fld">
                    <span className="lb">{T("그림")}</span>
                    <select className="field" value={selFrame.sprite} onChange={(e) => ((selFrame.sprite = e.target.value), touchAnim())}>
                      {[...new Set([...(folder?.pngs ?? []), selFrame.sprite])].map((p) => (
                        <option key={p}>{p}</option>
                      ))}
                    </select>
                  </label>
                  <label className="fld">
                    <span className="lb">{T("시각 (초)")}</span>
                    <NumberField value={selFrame.t} step={1 / 60} onChange={(v) => ((selFrame.t = Math.max(0, v ?? 0)), anim.frames.sort((a, b) => a.t - b.t), touchAnim())} />
                  </label>
                  <label className="fld">
                    <span className="lb">{T("위치 x · y")}</span>
                    <span style={{ display: 'flex', gap: 3 }}>
                      <NumberField width={60} value={selFrame.offset[0]} step={0.01} onChange={(v) => ((selFrame.offset[0] = v ?? 0), touchAnim())} />
                      <NumberField width={60} value={selFrame.offset[1]} step={0.01} onChange={(v) => ((selFrame.offset[1] = v ?? 0), touchAnim())} />
                    </span>
                  </label>
                  <label className="fld">
                    <span className="lb">{T("크기 배율")}</span>
                    <NumberField value={selFrame.scale} def={1} step={0.05} onChange={(v) => ((selFrame.scale = v ?? 1), touchAnim())} />
                  </label>
                  <div className="acts">
                    <button
                      className="btn small"
                      onClick={() => {
                        const i = (sel as { i: number }).i
                        const next = anim.frames[i + 1]?.t ?? anim.duration
                        const copy = { ...selFrame, offset: [...selFrame.offset] as [number, number], t: Math.round(((selFrame.t + next) / 2) * 1000) / 1000 }
                        anim.frames.splice(i + 1, 0, copy)
                        setSel({ kind: 'frame', i: i + 1 })
                        setT(copy.t)
                        touchAnim()
                      }}
                    >
                      
                      {T("복제")}
                    </button>
                    <button className="btn small" disabled={anim.frames.length <= 1} onClick={removeSelected}>
                      
                      {T("빼기")}
                    </button>
                  </div>
                  <p className="faint">
                    
                    {T("방향키 0.01 · Shift+방향키 0.1 이동.")}{' '}<span className="kbd">,</span> <span className="kbd">.</span> {' '}{T("앞뒤 프레임. 빼기는 animation.json 에서만 빠지고 PNG 는 남아요.")}
                  </p>
                </div>
              ) : (
                <p className="faint">{T("타임라인에서 프레임을 고르세요.")}</p>
              ))}

            {panel === 'sprites' && (
              <div>
                <p className="faint">{T("누르면 재생 위치(")}{t.toFixed(3)}{T("s)에 프레임으로 넣어요. 같은 시각에 프레임이 있으면 그림만 바꿔요.")}</p>
                <div className="sprites">
                  {(folder?.pngs ?? []).map((p) => (
                    <button key={p} className="sp" onClick={() => addFrameAt(p)} title={p}>
                      <img src={api.rawUrl(`${folderPath}/${p}`, ver)} />
                      <span>{p}</span>
                      {!usedSprites.has(p) && <em>{T("안 씀")}</em>}
                    </button>
                  ))}
                </div>
                {!folder?.pngs.length && <p className="faint">{T("PNG 가 없어요. 무대에 끌어다 놓으세요.")}</p>}
                {folder && folder.pngs.length > 0 && (
                  <button
                    className="btn small"
                    onClick={() => {
                      if (!confirm(T('지금 프레임을 지우고 모든 PNG 를 이름 순서대로 다시 넣을까요?'))) return
                      const d = defaultAnim(folder.pngs)
                      folder.anim.frames = d.frames.map((f) => ({ ...f, t: Math.round((f.t * DEFAULT_FPS) / (spaceFps || DEFAULT_FPS) * 10000) / 10000 }))
                      folder.anim.duration = folder.pngs.length / (spaceFps || DEFAULT_FPS)
                      touchAnim()
                    }}
                  >
                    
                    {T("전부 이름 순서대로 다시 넣기")}
                  </button>
                )}
              </div>
            )}

            {panel === 'sounds' && (
              <div>
                {sel?.kind === 'sfx' && anim?.sfx[sel.i] && (
                  <div className="fields" style={{ marginBottom: 10 }}>
                    <div className="mono">{anim.sfx[sel.i].file}</div>
                    <label className="fld">
                      <span className="lb">{T("시각 (초)")}</span>
                      <NumberField value={anim.sfx[sel.i].t} onChange={(v) => ((anim.sfx[sel.i].t = v ?? 0), touchAnim())} />
                    </label>
                    <label className="fld">
                      <span className="lb">{T("앞부분 건너뛰기 (초)")}</span>
                      <NumberField value={anim.sfx[sel.i].clipIn || undefined} def={0} onChange={(v) => ((anim.sfx[sel.i].clipIn = v || undefined), touchAnim())} />
                    </label>
                    <label className="fld">
                      <span className="lb">{T("재생 길이 (초)")}</span>
                      <NumberField value={anim.sfx[sel.i].duration || undefined} def={0} onChange={(v) => ((anim.sfx[sel.i].duration = v || undefined), touchAnim())} />
                    </label>
                    <div className="acts">
                      <button className="btn small" onClick={() => new Audio(api.rawUrl(`${folderPath}/${anim.sfx[sel.i].file}`)).play()}>
                        
                        {T("들어보기")}
                      </button>
                      <button className="btn small" onClick={removeSelected}>
                        
                        {T("빼기")}
                      </button>
                    </div>
                  </div>
                )}
                <p className="faint">{T("누르면 재생 위치(")}{t.toFixed(3)}{T("s)에 소리를 넣어요. .wav / .ogg 를 무대에 끌어다 놓으면 폴더에 들어가요.")}</p>
                <div className="snds">
                  {allSounds.map((s) => (
                    <div key={s} className="snd">
                      <button className="btn small ghost" onClick={() => new Audio(api.rawUrl(`${folderPath}/${s}`)).play()}>
                        ▶
                      </button>
                      <button className="btn small" style={{ flex: 1, textAlign: 'left' }} onClick={() => addSfxAt(s)}>
                        {s}
                      </button>
                    </div>
                  ))}
                  {!allSounds.length && <p className="faint">{T("소리 파일이 없어요.")}</p>}
                </div>
              </div>
            )}

            {panel === 'weapon' &&
              (folder && anim ? (
                <WeaponPanel
                  w={weapon}
                  anim={anim}
                  folderPath={folderPath}
                  frame={sel?.kind === 'frame' ? sel.i : frameIndexAt(anim.frames, t)}
                  onBaked={() => (setVer(Date.now()), onChanged())}
                />
              ) : (
                <div className="faint">{T("이 모션에 그림이 없어요")}</div>
              ))}
            {panel === 'settings' && anim && (
              <div className="fields">
                <label className="fld">
                  <span className="lb">{T("길이 (초)")}</span>
                  <NumberField value={anim.duration} onChange={(v) => ((anim.duration = Math.max(0.01, v ?? 0.01)), touchAnim())} />
                </label>
                <label className="fld" title={T('1 월드 단위당 픽셀. 절반이면 두 배 크게. 200x400 PNG = 캐릭터 한 명')}>
                  <span className="lb">ppu</span>
                  <NumberField value={anim.ppu} def={200} step={10} onChange={(v) => ((anim.ppu = v || 200), touchAnim())} />
                </label>
                <label className="fld">
                  <span className="lb">{T("픽셀 처리")}</span>
                  <select className="field" value={anim.filter ?? ''} onChange={(e) => ((anim.filter = e.target.value || undefined), touchAnim())}>
                    <option value="">{T("부드럽게")}</option>
                    <option value="point">{T("선명하게 (도트)")}</option>
                  </select>
                </label>
                <div className="acts">
                  <NumberField value={spaceFps} int width={50} onChange={(v) => setSpaceFps(v || DEFAULT_FPS)} />
                  <button className="btn small" onClick={spaceEvenly}>
                    
                    {T("fps 로 고르게")}
                  </button>
                </div>
                <div className="acts">
                  <button className="btn small" onClick={() => align(false)}>
                    
                    {T("전부 바닥 가운데 정렬")}
                  </button>
                  <button className="btn small" onClick={() => align(true)}>
                    
                    {T("가로만 정렬")}
                  </button>
                </div>
                <p className="faint">{T("정렬은 그림의 보이는 부분(투명하지 않은 픽셀)을 기준으로 발이 땅에 닿게 맞춰요. 잘라낸 PNG 나 크기가 다른 캔버스에 그린 그림에 쓰세요.")}</p>
                <div className="acts">
                  {folder && (
                    <button className="btn small ghost" onClick={() => onOpenFile(`${folderPath}/animation.json`)} disabled={!folder.hasFile}>
                      
                      {T("animation.json 텍스트로 보기")}
                    </button>
                  )}
                </div>
              </div>
            )}

            {panel === 'coin' && (
              <div>
                {coin ? (
                  <>
                    <div className="fields">
                      <label className="fld" title={T('0 이면 애니메이션 길이를 씀')}>
                        <span className="lb">{T("코인 길이 (초)")}</span>
                        <NumberField
                          value={Number(coin.totalDuration) > 0 ? Number(coin.totalDuration) : undefined}
                          def={anim?.duration}
                          onChange={(v) => ((coin.totalDuration = v ?? 0), touchSkill())}
                        />
                      </label>
                      <p className="faint">{T("비우면 애니메이션 길이(")}{(anim?.duration ?? 1).toFixed(3)}{T("s). 더 길면 마지막 프레임이 멈춰 있고, 짧으면 잘려요. 나머지 시각은 전부 이 길이에 대한 비율(0~1)이에요.")}</p>
                      <label className="fld" title={T('원래 캐릭터 VFX 트랙 번호 (1부터)')}>
                        <span className="lb">{T("원작 VFX 트랙")}</span>
                        <input
                          className="field mono"
                          style={{ width: 120 }}
                          value={((coin.vfx as number[] | undefined) ?? []).join(', ')}
                          placeholder={T('예: 1, 2')}
                          onChange={(e) => {
                            const v = e.target.value
                              .split(/[,\s]+/)
                              .map(Number)
                              .filter((n) => Number.isInteger(n) && n > 0)
                            if (v.length) coin.vfx = v
                            else delete coin.vfx
                            touchSkill()
                          }}
                        />
                      </label>
                    </div>
                    <hr className="sep" />
                    {selItem && sel ? (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                          <b>{sel.kind === 'phases' ? String(selItem.type) : { hitCheckers: T('히트'), zooms: T('줌'), rotates: T('회전'), shakes: T('흔들림') }[sel.kind as string]}</b>
                          <span style={{ flex: 1 }} />
                          <button className="btn small" onClick={removeSelected}>
                            
                            {T("빼기")}
                          </button>
                        </div>
                        {sel.kind === 'phases' && <p className="faint">{PHASE_HELP[String(selItem.type)] ?? T('알 수 없는 종류 — 게임이 무시해요')}</p>}
                        <FieldList fields={sel.kind === 'phases' ? phaseFields(String(selItem.type)) : TRACK_FIELDS[sel.kind as Exclude<TrackKind, 'phases'>]} obj={selItem} onChange={() => touchSkill()} />
                      </>
                    ) : (
                      <p className="faint">{T("타임라인 아래 트랙(동작·히트·줌·회전·흔들림)의 빈 곳을 두 번 누르면 추가, 눌러서 고르면 여기서 고쳐요.")}</p>
                    )}
                    <hr className="sep" />
                    <div className="acts">
                      <button
                        className="btn small"
                        onClick={() => {
                          if (!skill || !confirm(T("{0}번째 코인을 {1}.json 에서 뺄까요? (그림 폴더는 그대로)", cur.coin + 1, cur.base))) return
                          skill.data.coins.splice(cur.coin, 1)
                          setCur({ base: cur.base, coin: Math.max(0, cur.coin - 1) })
                          setSel(null)
                          touchSkill()
                        }}
                      >
                        
                        {T("이 코인 빼기")}
                      </button>
                      {skill && (
                        <button className="btn small ghost" onClick={() => onOpenFile(skill.path)} disabled={!skill.exists}>
                          {cur.base}{T(".json 텍스트로 보기")}
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="faint">{T("이 모션/코인에 스킬 JSON 이 없어요. 타임라인 아래 '만들기' 를 누르세요.")}</p>
                )}
              </div>
            )}

            {panel === 'char' && appearance && (
              <div className="fields">
                <label className="fld" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  <span className="lb">{T("바탕 외형 (base)")}</span>
                  <input
                    className="field mono"
                    list="dl-appearances"
                    value={appearance.base}
                    placeholder="10101_YiSang_BaseAppearance"
                    onChange={(e) => {
                      setAppearance({ base: e.target.value })
                      setDirtyA(true)
                    }}
                  />
                  <datalist id="dl-appearances">
                    {(lookup?.ix.kinds.appearance ?? []).map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </datalist>
                </label>
                <p className="faint">
                  
                  {T("이 외형의 키·무게·크기를 물려받아요(넉백·조준·카메라가 자연스러워짐). 그리는 캐릭터와 체격이 비슷한 걸 고르세요. 비우면 이상 기본 외형.")}
                </p>
                <p className="faint">
                  
                  {T("게임에서 쓰려면 유닛의 외형 ID 를")}{' '}<span className="mono">!motions_{charName}</span> {' '}{T("로 하거나, 스킬 능력 스크립트")}{' '}<span className="mono">ChangeAppearance_!motions_{charName}</span> {' '}{T("를 쓰세요.")}
                </p>
                <button className="btn small" onClick={() => navigator.clipboard.writeText(`!motions_${charName}`)}>
                  
                  {T("ID 복사")}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function AddMotionMenu({ have, onPick, onClose }: { have: Set<string>; onPick: (n: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('')
  useEffect(() => {
    const c = () => onClose()
    setTimeout(() => window.addEventListener('mousedown', c), 0)
    return () => window.removeEventListener('mousedown', c)
  }, [])
  const groups: [string, string[]][] = [
    [T('상태'), ['Idle', 'Default', 'Move', 'Damaged', 'Damaged_2', 'Damaged_3', 'Guard', 'Evade', 'Dead', 'Break', 'Attack', 'Reload', 'Retire', 'Retreat', 'UnRetreat']],
    [T('스킬'), MOTION_NAMES.filter((m) => /^S\d+$/.test(m))],
    [T('특수'), ['Special1', 'Special2', 'Special3', 'Empty']],
    [T('합'), ['Parrying', 'Parrying_Range', 'Parrying_Lose', 'Duel_Ready', 'Duel_Win', 'Duel_Lose', 'Duel_Ready_Actor', 'Duel_Ready_Target', 'Duel_Compation']],
  ]
  const s = q.trim().toLowerCase()
  return (
    <div className="addmenu" onMouseDown={(e) => e.stopPropagation()}>
      <input
        className="field"
        autoFocus
        placeholder={T('모션 이름')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && q.trim() && !have.has(q.trim())) onPick(q.trim())
          if (e.key === 'Escape') onClose()
        }}
      />
      {groups.map(([g, ns]) => {
        const list = ns.filter((n) => !s || n.toLowerCase().includes(s))
        if (!list.length) return null
        return (
          <div key={g}>
            <div className="g">{g}</div>
            <div className="ns">
              {list.map((n) => (
                <button key={n} disabled={have.has(n)} onClick={() => onPick(n)}>
                  {n}
                </button>
              ))}
            </div>
          </div>
        )
      })}
      {s && !MOTION_NAMES.some((n) => n.toLowerCase() === s) && (
        <button className="btn small" onClick={() => onPick(q.trim())}>
          "{q.trim()}{T("\" 그대로 만들기 (게임이 모르는 이름이면 경고만 남김)")}
        </button>
      )}
    </div>
  )
}
