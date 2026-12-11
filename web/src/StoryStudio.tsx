// 커스텀 스토리 편집기 (Lethe custom_stories/<폴더>/meta.json · text.json · effect.json).
// 대사 한 줄 = text 한 칸 + (바뀌는 게 있으면) effect 한 칸, id 로 짝을 맞춘다. 배경·음악·등장인물은 바뀔 때까지 이어진다.
// 목소리: "custom:<이름>" 은 Audio.json 의 내 음성(LetheHotEnums 0.6+), 그 밖의 코드는 원작 음성 — custom_sounds/Voice/<코드>.wav 로 바꿔치기.
import { T, TS } from './i18n'
import { StoryCast, placeOn, removeFrom, slotX } from './StoryCast'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api'
import { parseLoose } from './importer'
import { addReplacement, addSound, readSounds, replacePath, safeName, soundUrl, type SoundEntry } from './sounds'
import { Prompt, useToast } from './ui'
import { rich } from './SkillTooltip'

type Obj = Record<string, unknown>
export type Line = {
  id: number
  model: string
  teller: string
  content: string
  place: string
  fx: Obj // effect.json 칸 (id 빼고)
  rest: Obj // text.json 의 다른 칸 (그대로 둔다)
}
type Model = { name: string; krname: string; enname: string; nick: string; tag: string; font: string; side: string; scale: number; bottom: number }

const FX_FIELDS: [string, string][] = [
  ['bg', T('배경')],
  ['bgm', T('음악')],
  ['feeling', T('표정')],
  ['soundeffect', T('효과음')],
  ['cg', T('CG')],
  ['video', T('영상')],
  ['effect', T('연출')],
]

/** 내 그림·영상 (게임 플러그인 StoryMedia 가 "!custom_<이름>" 으로 찾는다). 그림은 PNG 만 읽으므로 올릴 때 .png 로 저장(서버가 변환) */
export const mediaDir = (mod: string) => `${mod}/custom_story_media`
export const CUSTOM = '!custom_'
export interface Media {
  name: string
  path: string
  kind: 'img' | 'vid'
  url: string
}
/** "!custom_x:FadeIn" · "S613:FadeIn,white:FadeOut" → 첫 이름 */
export const cgName = (v: string) => (v.split(',')[0] ?? '').split(':')[0].trim()

let modelCache: Promise<Model[]> | null = null
function models(): Promise<Model[]> {
  modelCache ??= api
    .dumpText('limbus_data/scenario-asset/0.json')
    .then((t) => {
      const v = JSON.parse(t.replace(/^﻿/, '')) as { assetData?: Obj[] }
      return (v.assetData ?? []).map((m) => ({
        name: String(m.name ?? ''),
        krname: String(m.krname ?? ''),
        enname: String(m.enname ?? ''),
        nick: String(m.nickName ?? ''),
        tag: String(m.nameTagColor ?? ''),
        font: String(m.nameFontColor ?? ''),
        side: String(m.staringSide ?? ''),
        scale: Number(m.scale ?? 1) || 1,
        bottom: Number(m.bottomYPos ?? 0) || 0,
      }))
    })
    .catch(() => [])
  return modelCache
}

/** text.json + effect.json → 줄 목록 */
export function mergeStory(text: Obj, effect: Obj): Line[] {
  const tl = ((text?.dataList as Obj[]) ?? []).filter((x) => x && typeof x === 'object')
  const fx = new Map<number, Obj>()
  for (const e of (effect?.dataList as Obj[]) ?? []) if (e && e.id != null) fx.set(Number(e.id), e)
  return tl.map((t) => {
    const { id, model, teller, content, place, ...rest } = t
    const { id: _, ...f } = fx.get(Number(id)) ?? {}
    return { id: Number(id), model: String(model ?? ''), teller: String(teller ?? ''), content: String(content ?? ''), place: String(place ?? ''), fx: f, rest }
  })
}

/** 줄 목록 → text.json, effect.json (id 는 0부터 다시 매긴다) */
export function splitStory(lines: Line[]): { text: Obj; effect: Obj } {
  const text: Obj[] = []
  const effect: Obj[] = []
  lines.forEach((l, i) => {
    const t: Obj = { id: i, model: l.model, ...l.rest }
    if (l.teller) t.teller = l.teller
    t.content = l.content
    if (l.place) t.place = l.place
    text.push(t)
    const f = Object.fromEntries(Object.entries(l.fx).filter(([, v]) => v !== '' && v != null && v !== false))
    if (Object.keys(f).length) effect.push({ id: i, ...f })
  })
  return { text: { dataList: text }, effect: { dataList: effect } }
}

/** characterlist "그레고르:5,이스마엘:9" → 이 줄까지 무대에 있는 사람. 안 적은 사람은 그대로 남고(이름:-1·ALL:-1 로 내림), 같은 자리에 새로 서면 원래 사람은 나간다 */
export function stageAt(lines: Line[], upto: number): { cast: [string, number][]; bg: string; bgm: string; place: string; cg: string } {
  let cast = new Map<string, number>()
  let bg = ''
  let cg = '' // 켜져 있는 CG 이름 (ALL·FadeOut 이면 꺼짐)
  let bgm = ''
  let place = ''
  for (let i = 0; i <= upto && i < lines.length; i++) {
    const l = lines[i]
    if (l.place) place = l.place
    if (l.fx.bg) bg = String(l.fx.bg)
    if (l.fx.bgm) bgm = String(l.fx.bgm)
    if (typeof l.fx.cg === 'string' && l.fx.cg.trim()) {
      const n = cgName(l.fx.cg)
      cg = n === 'ALL' || /FadeOut/i.test(l.fx.cg) || ['black', 'white', 'BlackScreen'].includes(n) ? '' : n
    }
    const cl = l.fx.characterlist
    if (typeof cl === 'string' && cl.trim()) {
      for (const part of cl.split(',')) {
        const [n, s] = part.split(':').map((x) => x.trim())
        const slot = Number(s)
        if (!n) continue
        if (n === 'ALL' && slot === -1) cast = new Map()
        else if (slot === -1) cast.delete(n)
        else if (!Number.isNaN(slot)) {
          // 게임과 같게: 같은 자리에 다른 사람이 서면 원래 있던 사람은 나간다 (10-29 게임에서 확인)
          for (const [o, os] of cast) if (os === slot && o !== n) cast.delete(o)
          cast.set(n, slot)
        }
      }
    }
  }
  return { cast: [...cast], bg, bgm, place, cg }
}

/** from 번째 줄부터 틀 수 있게 자른다 — 그 앞까지 쌓인 무대(등장인물·배경·음악·장소)는 첫 줄에 옮겨 둔다 */
export function sliceStory(lines: Line[], from: number): Line[] {
  if (from <= 0) return lines
  const st = stageAt(lines, from - 1)
  const [first, ...rest] = lines.slice(from)
  if (!first) return lines
  const fx: Obj = { ...first.fx }
  const own = typeof fx.characterlist === 'string' ? fx.characterlist.trim() : ''
  const cast = st.cast.map(([n, slot]) => `${n}:${slot}`).join(',')
  if (cast) fx.characterlist = own ? `${cast},${own}` : cast
  if (!fx.bg && st.bg) fx.bg = st.bg
  if (!fx.bgm && st.bgm) fx.bgm = st.bgm
  return [{ ...first, place: first.place || st.place, fx }, ...rest]
}

const AUTO_KEY = 'letheide.story.autoPlay'

/** 미리보기에만 쓰는 내 캐릭터 그림 위치 (게임은 읽지 않는다) */
export const portraitDir = (mod: string) => `${mod}/story_portraits`
const portraitKey = (name: string) => name.replace(/[\\/:*?"<>|]/g, '_')
const portraitFile = (name: string) => portraitKey(name) + '.png'

const blank = (): Line => ({ id: 0, model: '', teller: '', content: '', place: '', fx: {}, rest: {} })

export function StoryStudio({ mod, onChanged }: { mod: string; onChanged: (paths: string[]) => void }) {
  const toast = useToast()
  const root = `${mod}/custom_stories`
  const [list, setList] = useState<{ folder: string; id: string; title: string }[]>([])
  const [folder, setFolder] = useState('')
  const [meta, setMeta] = useState<{ id: string; title: string }>({ id: '', title: '' })
  const [lines, setLines] = useState<Line[]>([])
  const [orig, setOrig] = useState('')
  const [sel, setSel] = useState(0)
  const [all, setAll] = useState<Model[]>([])
  const [sounds, setSounds] = useState<SoundEntry[]>([])
  const [replaced, setReplaced] = useState<Set<string>>(new Set())
  const [portraits, setPortraits] = useState<Record<string, string>>({}) // 모델 이름 → 그림 주소
  const [media, setMedia] = useState<Media[]>([])
  const mediaUp = useRef<HTMLInputElement>(null)
  const pic = useRef<HTMLInputElement>(null)
  const picFor = useRef('')
  const [ask, setAsk] = useState(false)
  const [busy, setBusy] = useState(false)
  const [vPick, setVPick] = useState<'none' | 'custom' | 'replace'>('none') // 목소리 칸이 빈 채로 방식만 고른 상태
  useEffect(() => setVPick('none'), [sel, folder])
  const up = useRef<HTMLInputElement>(null)
  const upFor = useRef<(f: File) => void>(() => {})

  const refresh = async () => {
    const n = await api.tree(root).catch(() => null)
    const out: { folder: string; id: string; title: string }[] = []
    for (const c of n?.children ?? []) {
      if (!c.dir) continue
      let id = c.name
      let title = ''
      try {
        const m = parseLoose(await api.read(`${c.path}/meta.json`)) as Obj
        id = String(m.id ?? c.name)
        title = String(m.title ?? '')
      } catch {
        /* meta 없음 — Lethe 는 건너뛴다 */
      }
      out.push({ folder: c.name, id, title })
    }
    setList(out)
    if (!folder && out[0]) setFolder(out[0].folder)
    const v = await api.tree(`${mod}/custom_sounds/Voice`).catch(() => null)
    setReplaced(new Set((v?.children ?? []).filter((c) => c.name.endsWith('.wav')).map((c) => c.name.replace(/\.wav$/, ''))))
    setSounds(await readSounds(mod))
    const pd = await api.tree(portraitDir(mod)).catch(() => null)
    const ps: Record<string, string> = {}
    for (const c of pd?.children ?? []) if (!c.dir && /\.png$/i.test(c.name)) ps[c.name.replace(/\.png$/i, '')] = api.rawUrl(c.path, Date.now())
    setPortraits(ps)
    const md = await api.tree(mediaDir(mod)).catch(() => null)
    setMedia(
      (md?.children ?? [])
        .filter((c) => !c.dir && /\.(png|mp4|webm)$/i.test(c.name))
        .map((c) => ({ name: c.name.replace(/\.[^.]+$/, ''), path: c.path, kind: /\.png$/i.test(c.name) ? 'img' : 'vid', url: api.rawUrl(c.path, Date.now()) })),
    )
  }
  useEffect(() => {
    models().then(setAll)
    refresh()
  }, [mod])

  useEffect(() => {
    if (!folder) return
    const base = `${root}/${folder}`
    const rd = (p: string) =>
      api
        .read(`${base}/${p}`)
        .then((t) => parseLoose(t) as Obj)
        .catch(() => ({}) as Obj)
    Promise.all([rd('meta.json'), rd('text.json'), rd('effect.json')]).then(([m, t, e]) => {
      const mt = { id: String(m.id ?? folder), title: String(m.title ?? '') }
      const ls = mergeStory(t, e)
      setMeta(mt)
      setLines(ls.length ? ls : [blank()])
      setOrig(JSON.stringify([mt, ls]))
      setSel(0)
    })
  }, [folder])

  const dirty = folder !== '' && JSON.stringify([meta, lines]) !== orig
  const cur = lines[sel]
  const stage = useMemo(() => stageAt(lines, sel), [lines, sel])
  const byName = useMemo(() => new Map(all.map((m) => [m.name, m])), [all])

  const set = (i: number, f: (l: Line) => Line) => setLines((ls) => ls.map((l, j) => (j === i ? f(l) : l)))
  const setFx = (k: string, v: unknown) => set(sel, (l) => ({ ...l, fx: { ...l.fx, [k]: v } }))

  const [autoPlay, setAutoPlay] = useState(() => {
    try {
      return localStorage.getItem(AUTO_KEY) === '1'
    } catch {
      return false
    }
  })
  const [playing, setPlaying] = useState(false)
  // 편집 중인 내용을 그대로 게임에 보내 로비에서 튼다 (저장 안 해도 됨)
  const play = async (from: number) => {
    setPlaying(true)
    try {
      const { text, effect } = splitStory(sliceStory(lines, from))
      const r = await api.storyPlay({ title: meta.title || meta.id || folder, text, effect })
      toast(TS(r.msg) || T('게임에 보냈어요'), 'ok')
    } catch (e) {
      toast(String((e as Error).message ?? e), 'err')
    } finally {
      setPlaying(false)
    }
  }

  const save = async () => {
    if (!folder) return
    setBusy(true)
    try {
      const base = `${root}/${folder}`
      const { text, effect } = splitStory(lines)
      await api.write(`${base}/meta.json`, JSON.stringify({ id: meta.id || folder, title: meta.title }, null, 2) + '\n')
      await api.write(`${base}/text.json`, JSON.stringify(text, null, 2) + '\n')
      await api.write(`${base}/effect.json`, JSON.stringify(effect, null, 2) + '\n')
      setOrig(JSON.stringify([meta, lines]))
      toast(T('스토리를 저장했어요 — 게임 로비의 LETHE ▸ STORIES 에서 8 키 뒤 바로 보여요'), 'ok')
      onChanged([`${base}/meta.json`, `${base}/text.json`, `${base}/effect.json`])
      refresh()
      if (autoPlay) play(sel)
    } finally {
      setBusy(false)
    }
  }

  const create = async (v: string) => {
    if (!v.trim()) return
    // 한글 제목이면 ID 는 STORY_<숫자>
    const id = /[A-Za-z0-9]/.test(v) ? v.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_') : `STORY_${Date.now() % 100000}`
    if (list.some((s) => s.id === id || s.folder === id)) return toast(T('같은 이름이 이미 있어요'), 'err')
    const base = `${root}/${id}`
    await api.mkdir(base)
    await api.write(`${base}/meta.json`, JSON.stringify({ id, title: v.trim() }, null, 2) + '\n')
    const { text, effect } = splitStory([{ ...blank(), place: T('어딘가'), content: T('첫 대사') }])
    await api.write(`${base}/text.json`, JSON.stringify(text, null, 2) + '\n')
    await api.write(`${base}/effect.json`, JSON.stringify(effect, null, 2) + '\n')
    await refresh()
    setFolder(id)
    onChanged([`${base}/meta.json`])
  }

  const pick = (then: (f: File) => void) => {
    upFor.current = then
    up.current?.click()
  }

  // 목소리 칸
  const voice = String(cur?.fx.voice ?? '')
  const vMode = !voice ? vPick : voice.startsWith('custom:') ? 'custom' : 'replace'
  const vName = vMode === 'custom' ? voice.slice(7) : voice
  const vSound = sounds.find((s) => s.name === vName)

  // 무대 편집 (원작 캐릭터 고르기)
  const cl = String(cur?.fx.characterlist ?? '')
  const place = (name: string, slot: number) => setFx('characterlist', placeOn(cl, name, slot))
  const unplace = (name: string) => setFx('characterlist', removeFrom(cl, name, sel > 0 && stageAt(lines, sel - 1).cast.some(([n]) => n === name)))
  const speak = (name: string) => {
    const m = byName.get(name)
    set(sel, (l) => ({ ...l, model: name, teller: m?.krname || name }))
    if (!stage.cast.some(([n]) => n === name)) {
      const used = new Set(stage.cast.map(([, s]) => s))
      const free = [5, 3, 7, 1, 9, 4, 6, 2, 8, 0, 10].find((s) => !used.has(s)) ?? 5
      setFx('characterlist', placeOn(cl, name, free))
    }
  }

  const addLine = (after: number) => {
    setLines((ls) => [...ls.slice(0, after + 1), { ...blank(), model: ls[after]?.model ?? '', teller: ls[after]?.teller ?? '' }, ...ls.slice(after + 1)])
    setSel(after + 1)
  }

  return (
    <div className="storystudio">
      <input
        ref={up}
        type="file"
        accept="audio/*,.wav,.mp3,.ogg"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) upFor.current(f)
          e.target.value = ''
        }}
      />
      <input
        ref={pic}
        type="file"
        accept="image/png,image/jpeg"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f || !picFor.current) return
          await api.write(`${portraitDir(mod)}/${portraitFile(picFor.current)}`, f) // 서버가 PNG 로 맞춰 준다
          onChanged([`${portraitDir(mod)}/${portraitFile(picFor.current)}`])
          refresh()
        }}
      />
      <input
        ref={mediaUp}
        type="file"
        accept="image/png,image/jpeg,video/mp4,video/webm"
        multiple
        hidden
        onChange={async (e) => {
          const fs = [...(e.target.files ?? [])]
          e.target.value = ''
          for (const f of fs) {
            const name = safeName(f.name)
            if (!name) continue
            const vid = /^video\//.test(f.type) || /\.(mp4|webm)$/i.test(f.name)
            const p = `${mediaDir(mod)}/${name}.${vid ? (/webm/i.test(f.name + f.type) ? 'webm' : 'mp4') : 'png'}` // 그림은 서버가 PNG 로 바꿔 준다
            try {
              await api.write(p, f)
              onChanged([p])
            } catch (err) {
              toast(String((err as Error).message ?? err), 'err')
            }
          }
          refresh()
        }}
      />
      <datalist id="ss-media-img">
        {media.filter((m) => m.kind === 'img').map((m) => (
          <option key={m.name} value={CUSTOM + m.name} />
        ))}
      </datalist>
      <datalist id="ss-media-cg">
        {media.filter((m) => m.kind === 'img').map((m) => (
          <option key={m.name} value={`${CUSTOM}${m.name}:FadeIn`} />
        ))}
        <option value="ALL:FadeOut" />
      </datalist>
      <datalist id="ss-media-vid">
        {media.filter((m) => m.kind === 'vid').map((m) => (
          <option key={m.name} value={CUSTOM + m.name} />
        ))}
      </datalist>
      <datalist id="ss-models">
        {all.map((m) => (
          <option key={m.name} value={m.name}>
            {[m.enname, m.nick].filter(Boolean).join(' · ')}
          </option>
        ))}
      </datalist>
      <div className="panelhead">
        {T('스토리')} <span className="mono faint">{mod}</span>
        <select className="field" value={folder} onChange={(e) => setFolder(e.target.value)}>
          {list.length === 0 && <option value="">{T('(없음)')}</option>}
          {list.map((s) => (
            <option key={s.folder} value={s.folder}>
              {s.title || s.id}
            </option>
          ))}
        </select>
        <button className="btn small" onClick={() => setAsk(true)}>
          {T('새 스토리')}
        </button>
        <span className="grow" />
        <label className="ss-auto" title={T('저장할 때마다 지금 고르고 있는 줄부터 게임에서 다시 틀어요')}>
          <input
            type="checkbox"
            checked={autoPlay}
            onChange={(e) => {
              setAutoPlay(e.target.checked)
              try {
                localStorage.setItem(AUTO_KEY, e.target.checked ? '1' : '0')
              } catch {
                /* 저장 못 해도 이번엔 쓴다 */
              }
            }}
          />
          {T('저장하면 게임에서 다시 보기')}
        </label>
        <button className="btn small" disabled={playing || !folder} onClick={() => play(0)} title={T('편집 중인 내용을 게임 로비에서 바로 틀어요 (저장 안 해도 됨)')}>
          {T('게임에서 보기')}
        </button>
        <button className="btn small" disabled={playing || !folder || sel === 0} onClick={() => play(sel)}>
          {T('이 줄부터')}
        </button>
        <button className="btn primary" disabled={busy || !folder || !dirty} onClick={save}>
          {T('저장')}
        </button>
      </div>
      {!folder ? (
        <div className="empty">
          <p>{T('스토리가 아직 없어요. 원작 캐릭터·배경·음악으로 대사 장면을 만들 수 있어요.')}</p>
          <button className="btn primary" onClick={() => setAsk(true)}>
            {T('새 스토리')}
          </button>
        </div>
      ) : (
        <div className="ss-body">
          <div className="ss-lines">
            <div className="ss-meta">
              <label>
                ID <input className="field mono" value={meta.id} onChange={(e) => setMeta((m) => ({ ...m, id: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_') }))} />
              </label>
              <label>
                {T('제목')} <input className="field" value={meta.title} onChange={(e) => setMeta((m) => ({ ...m, title: e.target.value }))} />
              </label>
            </div>
            {lines.map((l, i) => (
              <div key={i} className={'ss-line' + (i === sel ? ' sel' : '')} onClick={() => setSel(i)}>
                <span className="ss-n mono">{i}</span>
                <span className="ss-who" style={{ color: byName.get(l.model)?.tag || undefined }}>
                  {l.teller || l.model || T('지문')}
                </span>
                <span className="ss-text">{l.content || <span className="faint">{T('(빈 줄)')}</span>}</span>
                {!!l.fx.voice && <span className="ss-v">{T('음성')}</span>}
              </div>
            ))}
            <button className="btn small ghost" onClick={() => addLine(lines.length - 1)}>
              {T('+ 줄')}
            </button>
          </div>
          {cur && (
            <div className="ss-edit">
              <StoryPreview line={cur} stage={stage} byName={byName} portraits={portraits} media={media} />
              <div className="ss-media">
                <span className="faint">{T('내 그림·영상 (게임에 나옴)')}</span>
                {media.map((m) => (
                  <span key={m.path} className="ss-chip">
                    {m.kind === 'img' ? <img src={m.url} alt="" /> : <span className="ss-vid mono">MP4</span>}
                    <b className="mono">{m.name}</b>
                    {m.kind === 'img' ? (
                      <>
                        <button className="btn small ghost" onClick={() => setFx('bg', CUSTOM + m.name)}>
                          {T('배경으로')}
                        </button>
                        <button className="btn small ghost" onClick={() => setFx('cg', `${CUSTOM}${m.name}:FadeIn`)}>
                          {T('CG로')}
                        </button>
                      </>
                    ) : (
                      <button className="btn small ghost" onClick={() => setFx('video', CUSTOM + m.name)}>
                        {T('이 줄에 틀기')}
                      </button>
                    )}
                    <button
                      className="btn small ghost"
                      title={T('지우기')}
                      onClick={async () => {
                        await api.trash(m.path).catch(() => {})
                        onChanged([m.path])
                        refresh()
                      }}
                    >
                      ×
                    </button>
                  </span>
                ))}
                <button className="btn small" onClick={() => mediaUp.current?.click()} title={T('그림(PNG·JPG)은 배경·CG, 영상(MP4·WebM)은 영상 칸에 써요. 게임에 LetheHotEnums 0.7.7 이상 필요')}>
                  {T('+ 그림·영상 올리기')}
                </button>
              </div>
              <div className="ss-cast">
                <span className="faint">{T('등장인물 그림 (미리보기 전용)')}</span>
                {[...new Set([...stage.cast.map(([n]) => n), ...(cur.model ? [cur.model] : [])])].map((n) => (
                  <span key={n} className="ss-chip">
                    {portraits[portraitKey(n)] && <img src={portraits[portraitKey(n)]} alt="" />}
                    <b>{n}</b>
                    <button
                      className="btn small ghost"
                      onClick={() => {
                        picFor.current = n
                        pic.current?.click()
                      }}
                    >
                      {portraits[portraitKey(n)] ? T('바꾸기') : T('그림 넣기')}
                    </button>
                    {portraits[portraitKey(n)] && (
                      <button
                        className="btn small ghost"
                        onClick={async () => {
                          await api.trash(`${portraitDir(mod)}/${portraitFile(n)}`).catch(() => {})
                          refresh()
                        }}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
              <StoryCast models={all} cast={stage.cast} speaker={cur.model} onSpeak={speak} onPlace={place} onRemove={unplace} />
              <div className="ss-form">
                <label>
                  {T('말하는 캐릭터 (모델)')}
                  <input
                    className="field"
                    list="ss-models"
                    value={cur.model}
                    placeholder={T('비우면 지문')}
                    onChange={(e) => {
                      const v = e.target.value
                      const m = byName.get(v)
                      set(sel, (l) => ({ ...l, model: v, teller: l.teller || !m ? l.teller : m.krname || m.name }))
                    }}
                  />
                </label>
                <label>
                  {T('이름표')}
                  <input className="field" value={cur.teller} onChange={(e) => set(sel, (l) => ({ ...l, teller: e.target.value }))} />
                </label>
                <label className="wide">
                  {T('대사')}
                  <textarea className="field" rows={3} value={cur.content} onChange={(e) => set(sel, (l) => ({ ...l, content: e.target.value }))} />
                </label>
                <label>
                  {T('장소 자막')}
                  <input className="field" value={cur.place} onChange={(e) => set(sel, (l) => ({ ...l, place: e.target.value }))} />
                </label>
                <label>
                  {T('무대 (이름:자리, ALL:-1 = 모두 퇴장)')}
                  <input className="field mono" list="ss-models" value={String(cur.fx.characterlist ?? '')} placeholder="그레고르:5,이스마엘:9" onChange={(e) => setFx('characterlist', e.target.value)} />
                </label>
                {FX_FIELDS.map(([k, l]) => (
                  <label key={k}>
                    {l}
                    <input className="field mono" list={k === 'bg' ? 'ss-media-img' : k === 'cg' ? 'ss-media-cg' : k === 'video' ? 'ss-media-vid' : undefined} value={String(cur.fx[k] ?? '')} onChange={(e) => setFx(k, e.target.value)} />
                  </label>
                ))}
                <label>
                  {T('기다림 (초)')}
                  <input className="field mono" value={String(cur.fx.waittime ?? '')} onChange={(e) => setFx('waittime', e.target.value === '' ? '' : Number(e.target.value.replace(/[^\d.]/g, '')) || 0)} />
                </label>
                <label className="check">
                  <input type="checkbox" checked={!!cur.fx.isautonextbywaittime} onChange={(e) => setFx('isautonextbywaittime', e.target.checked)} /> {T('기다린 뒤 저절로 다음 줄')}
                </label>

                <div className="ss-voice wide">
                  <div className="ss-vh">
                    {T('목소리')}
                    <select
                      className="field"
                      value={vMode}
                      onChange={(e) => {
                        const m = e.target.value as 'none' | 'custom' | 'replace'
                        setVPick(m)
                        const first = sounds.find((s) => s.soundType === 'Voice')?.name
                        setFx('voice', m === 'custom' && first ? `custom:${first}` : '')
                      }}
                    >
                      <option value="none">{T('없음')}</option>
                      <option value="custom">{T('내 음성 (Audio.json)')}</option>
                      <option value="replace">{T('원작 음성 바꿔치기')}</option>
                    </select>
                  </div>
                  {vMode === 'custom' && (
                    <div className="ss-vr">
                      <select className="field mono" value={vName} onChange={(e) => setFx('voice', `custom:${e.target.value}`)}>
                        <option value="">{T('— 소리 고르기 —')}</option>
                        {sounds.map((s) => (
                          <option key={s.name} value={s.name}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                      <button
                        className="btn small"
                        disabled={busy}
                        onClick={() =>
                          pick(async (f) => {
                            setBusy(true)
                            try {
                              let n = safeName(`${meta.id || folder}_${sel}`) || 'line'
                              for (let k = 2; sounds.some((s) => s.name === n); k++) n = safeName(`${meta.id || folder}_${sel}_${k}`)
                              await addSound(mod, n, f, 'Voice')
                              setSounds(await readSounds(mod))
                              setFx('voice', `custom:${n}`)
                              onChanged([`${mod}/custom_sounds/Audio.json`])
                            } catch (e) {
                              toast(T('소리를 읽지 못했어요: {0}', (e as Error).message), 'err')
                            } finally {
                              setBusy(false)
                            }
                          })
                        }
                      >
                        {T('녹음 파일 올리기')}
                      </button>
                      {vSound && <audio controls preload="none" src={soundUrl(mod, vSound)} />}
                      <div className="faint small">{T('게임에 LetheHotEnums 0.7.4 이상이 있어야 해요 (연결 프로그램이 넣어 줘요).')}</div>
                    </div>
                  )}
                  {vMode === 'replace' && (
                    <div className="ss-vr">
                      <input className="field mono" placeholder="6SV-019-003" value={voice} onChange={(e) => setFx('voice', e.target.value.trim())} />
                      <button
                        className="btn small"
                        disabled={busy || !voice}
                        onClick={() =>
                          pick(async (f) => {
                            setBusy(true)
                            try {
                              await addReplacement(mod, voice, f)
                              setReplaced((s) => new Set([...s, voice]))
                              onChanged([replacePath(mod, voice)])
                            } catch (e) {
                              toast(T('소리를 읽지 못했어요: {0}', (e as Error).message), 'err')
                            } finally {
                              setBusy(false)
                            }
                          })
                        }
                      >
                        {T('바꿔 넣을 녹음 올리기')}
                      </button>
                      {voice && replaced.has(voice) && <audio controls preload="none" src={api.rawUrl(replacePath(mod, voice), Date.now())} />}
                      {voice && !replaced.has(voice) && <span className="warn small">{T('아직 바꿔 넣은 파일이 없어요 — 원작 음성이 나와요')}</span>}
                      <div className="faint small">
                        {T('게임 전체에서 그 원작 음성이 내 녹음으로 바뀌어요 (원작 스토리에서도). 코드는 게임 로그의 event:/Voice/… 에서 찾을 수 있어요.')}
                      </div>
                    </div>
                  )}
                </div>
                <div className="ss-actions wide">
                  <button className="btn small ghost" onClick={() => addLine(sel)}>
                    {T('아래에 줄 넣기')}
                  </button>
                  <button className="btn small ghost" disabled={sel === 0} onClick={() => (setLines((ls) => [...ls.slice(0, sel - 1), ls[sel], ls[sel - 1], ...ls.slice(sel + 1)]), setSel(sel - 1))}>
                    {T('위로')}
                  </button>
                  <button
                    className="btn small ghost"
                    disabled={sel >= lines.length - 1}
                    onClick={() => (setLines((ls) => [...ls.slice(0, sel), ls[sel + 1], ls[sel], ...ls.slice(sel + 2)]), setSel(sel + 1))}
                  >
                    {T('아래로')}
                  </button>
                  <span className="grow" />
                  <button className="btn small ghost" disabled={lines.length <= 1} onClick={() => (setLines((ls) => ls.filter((_, j) => j !== sel)), setSel(Math.max(0, sel - 1)))}>
                    {T('줄 지우기')}
                  </button>
                </div>
                <div className="faint small wide">
                  {T('배경·음악·표정·효과음·CG 이름은 덤프에 없어요 — AssetStudio 로 게임 파일에서 찾거나 원작 스토리에서 베껴 쓰세요. 미리보기의 자리는 대략이에요.')}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
      {ask && <Prompt title={T('새 스토리')} label={T('제목 (ID 는 영문 대문자로 만들어요)')} onOk={(v) => (setAsk(false), create(v))} onClose={() => setAsk(false)} />}
    </div>
  )
}

// 미리보기: 원작 데이터의 이름표 색·글자색·별칭·크기·발 높이를 쓰고, 그림은 사용자가 넣은 그림(story_portraits) 또는 실루엣
function StoryPreview({ line, stage, byName, portraits, media }: { line: Line; stage: ReturnType<typeof stageAt>; byName: Map<string, Model>; portraits: Record<string, string>; media: Media[] }) {
  const mine = (v: string, kind: Media['kind']) => (v.startsWith(CUSTOM) ? media.find((m) => m.kind === kind && m.name === v.slice(CUSTOM.length)) : undefined)
  const bgM = mine(stage.bg, 'img')
  const cgM = mine(stage.cg, 'img')
  const vid = typeof line.fx.video === 'string' ? line.fx.video : ''
  const vidM = mine(vid, 'vid')
  const [shown, setShown] = useState(0)
  const text = line.content
  useEffect(() => {
    setShown(0)
    const id = window.setInterval(() => setShown((n) => (n >= text.length ? (window.clearInterval(id), n) : n + 1)), 28)
    return () => window.clearInterval(id)
  }, [text, line])
  const m = byName.get(line.model)
  const who = line.teller || m?.krname || line.model
  const accent = m?.tag || '#c8a25a'
  return (
    <div className="ss-stage" onClick={() => setShown(text.length)} style={bgM ? { backgroundImage: `url("${bgM.url}")`, backgroundSize: 'cover', backgroundPosition: 'center' } : undefined}>
      {!bgM && <div className="ss-bg mono">{stage.bg || T('(배경 없음)')}</div>}
      {stage.bgm && <div className="ss-bgm mono">BGM {stage.bgm}</div>}
      {line.place && <div className="ss-place">{line.place}</div>}
      {stage.cast.map(([n, slot]) => {
        const fm = byName.get(n)
        const on = n === line.model
        const img = portraits[portraitKey(n)]
        return (
          <div
            key={n}
            className={'ss-fig' + (img ? ' img' : '') + (on ? ' on' : '') + (line.model && !on ? ' dim' : '')}
            style={{ left: `${Math.max(2, Math.min(98, slotX(slot)))}%`, height: `${62 * (fm?.scale ?? 1)}%`, bottom: `${14 + (fm?.bottom ?? 0) / 8}%` }}
            title={`${n}:${slot}`}
          >
            {img ? <img src={img} alt={n} /> : <span>{n}</span>}
          </div>
        )
      })}
      {stage.cg && (cgM ? <img className="ss-cg" src={cgM.url} alt="" /> : <div className="ss-cgname mono">CG {stage.cg}</div>)}
      {vid && (vidM ? <video className="ss-cg" src={vidM.url} controls muted autoPlay /> : <div className="ss-cgname mono">{T('영상')} {vid}</div>)}
      <div className={'ss-box' + (line.model ? '' : ' narr')}>
        {line.model && (
          <div className="ss-tag" style={{ borderColor: accent }}>
            <i style={{ background: accent }} />
            <b style={{ color: m?.font || undefined }}>{who}</b>
            {m?.nick && <small>{m.nick}</small>}
          </div>
        )}
        <div className="ss-say">
          {rich(text.slice(0, shown), {})}
          {shown >= text.length && <span className="ss-next" />}
        </div>
      </div>
    </div>
  )
}
