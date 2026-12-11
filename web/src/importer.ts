// 원작 항목을 내 모드로 복제하는 일. 인격이면 딸린 스킬·패시브·텍스트까지 함께.
import { T } from './i18n'
import { api } from './api'
import { KIND_FOLDER, Lookup } from './lethe'

const LOCALE_FILE: Record<string, string> = {
  personality: 'personalityList',
  skill: 'skillList',
  passive: 'passiveList',
  buff: 'bufList',
  ego: 'egoList',
  enemy: 'enemyList',
  abnormality: 'enemyList',
}

export function stripJsonc(s: string): string {
  let out = ''
  let inStr = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inStr) {
      out += c
      if (c === '\\') {
        out += s[++i] ?? ''
      } else if (c === '"') inStr = false
      continue
    }
    if (c === '"') {
      inStr = true
      out += c
    } else if (c === '/' && s[i + 1] === '/') {
      while (i < s.length && s[i] !== '\n') i++
      out += '\n'
    } else if (c === '/' && s[i + 1] === '*') {
      i += 2
      while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i++
      i++
    } else out += c
  }
  return out.replace(/,(\s*[}\]])/g, '$1')
}

export function parseLoose(s: string): unknown {
  return JSON.parse(stripJsonc(s.replace(/^﻿/, '')))
}

/** custom_limbus_locale 파일 모양: Lethe 는 {"<ID>": {...}} 처럼 맨 위 키를 ID 로 읽는다 (dataList 배열은 못 읽음).
 * 예전에 dataList 로 쓴 파일은 읽어서 이 모양으로 바꿔 둔다 */
export function localeById(doc: unknown): Record<string, unknown> {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return {}
  const d = doc as Record<string, unknown>
  if (!Array.isArray(d.dataList)) return d
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(d)) if (k !== 'dataList') out[k] = v
  for (const x of d.dataList as { id?: unknown }[]) if (x && x.id != null) out[String(x.id)] = x
  return out
}

async function appendTo(path: string, listKey: 'list' | 'byId', items: unknown[], idOf: (x: unknown) => string, replace = false) {
  let parsed: unknown = null
  try {
    parsed = parseLoose(await api.read(path))
  } catch {
    /* 새 파일 */
  }
  let added = 0
  if (listKey === 'byId') {
    const doc = localeById(parsed)
    const migrated = !!parsed && Array.isArray((parsed as Record<string, unknown>).dataList)
    for (const it of items) {
      const id = idOf(it)
      if (id in doc && !replace) continue
      doc[id] = it
      added++
    }
    if (added || migrated) await api.write(path, JSON.stringify(doc, null, 2) + '\n')
    return added
  }
  const doc: Record<string, unknown> = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : { list: [] }
  const list = (Array.isArray(doc[listKey]) ? doc[listKey] : []) as unknown[]
  const have = new Set(list.map(idOf))
  for (const it of items) {
    const id = idOf(it)
    if (have.has(id)) {
      if (!replace) continue
      list[list.findIndex((x) => idOf(x) === id)] = it
      added++
      continue
    }
    list.push(it)
    have.add(id)
    added++
  }
  doc[listKey] = list
  if (added) await api.write(path, JSON.stringify(doc, null, 2) + '\n')
  return added
}

const idOf = (x: unknown) => {
  const o = x as { id?: unknown; personalityID?: unknown }
  return String(o?.id ?? o?.personalityID)
}

/** entry 안에서 kind 의 ID 들을 모은다 (Lookup.keyKind 기준) */
function collectRefs(lk: Lookup, v: unknown, kind: string, out: Set<string>, key = '') {
  if (Array.isArray(v)) v.forEach((c) => collectRefs(lk, c, kind, out, key))
  else if (v && typeof v === 'object') for (const [k, c] of Object.entries(v)) collectRefs(lk, c, kind, out, k)
  else if ((typeof v === 'number' || typeof v === 'string') && key && key !== 'id' && lk.kindOfKey(key) === kind) out.add(String(v))
}

export interface ImportResult {
  written: { path: string; added: number }[]
}

export async function importVanilla(
  lk: Lookup,
  mod: string,
  kind: string,
  id: string,
  opts: { withRefs: boolean; withLocale: boolean; lang: string },
): Promise<ImportResult> {
  const res: ImportResult = { written: [] }
  const todo: { kind: string; id: string }[] = [{ kind, id }]
  const root = lk.get(kind, id)
  if (!root?.file) throw new Error(T('원본 위치를 모르는 항목이에요'))
  const rootData = await api.vanilla(root.file, root.pos ?? 0)
  if (opts.withRefs) {
    const sources: unknown[] = [rootData]
    // 인격 패시브는 personality-passive 에 따로 있다
    if (kind === 'personality') {
      const pp = lk.get('ppassive', id)
      if (pp?.file) {
        todo.push({ kind: 'ppassive', id })
        sources.push(await api.vanilla(pp.file, pp.pos ?? 0))
      }
    }
    for (const k of ['skill', 'passive']) {
      const s = new Set<string>()
      for (const src of sources) collectRefs(lk, src, k, s)
      for (const x of s) if (lk.get(k, x)?.file) todo.push({ kind: k, id: x })
    }
  }
  const byFolder = new Map<string, unknown[]>()
  const locByFile = new Map<string, unknown[]>()
  for (const t of todo) {
    const e = lk.get(t.kind, t.id)
    if (!e?.file) continue
    const data = t === todo[0] ? rootData : await api.vanilla(e.file, e.pos ?? 0)
    const folder = KIND_FOLDER[t.kind]
    if (!folder) continue
    if (!byFolder.has(folder)) byFolder.set(folder, [])
    byFolder.get(folder)!.push(data)
    if (opts.withLocale && LOCALE_FILE[t.kind]) {
      const lf = LOCALE_FILE[t.kind]
      const loc = await localeEntry(lf, t.id)
      if (loc) {
        if (!locByFile.has(lf)) locByFile.set(lf, [])
        locByFile.get(lf)!.push(loc)
      }
    }
  }
  for (const [folder, items] of byFolder) {
    const path = `${mod}/custom_limbus_data/${folder}/${mod}.json`
    res.written.push({ path, added: await appendTo(path, 'list', items, idOf) })
  }
  for (const [lf, items] of locByFile) {
    const path = `${mod}/custom_limbus_locale/${opts.lang}/${lf}/${mod}.json`
    res.written.push({ path, added: await appendTo(path, 'byId', items, idOf) })
  }
  return res
}

const localeCache = new Map<string, Promise<Record<string, unknown>>>()
async function localeEntry(file: string, id: string): Promise<unknown> {
  if (!localeCache.has(file)) {
    localeCache.set(
      file,
      api.dumpText(`limbus_locale/KR/${file}.json`).then((t) => {
        const d = JSON.parse(t)
        if (Array.isArray(d?.dataList)) return Object.fromEntries(d.dataList.map((x: { id: unknown }) => [String(x.id), x]))
        return d
      }),
    )
  }
  const m = await localeCache.get(file)!
  return m[id]
}

// ── 인격 통째로: 본체 · 인격 패시브 배치 · 쓰는 스킬 · 패시브 · (버프) · 텍스트 ──

export interface PlanItem {
  kind: string
  id: string
  name: string
  own: boolean // 이 인격 전용 (ID 가 인격 ID 로 시작) — 새 인격으로 만들 때 새 ID 를 받는다
}
export interface IdentityPlan {
  id: string
  name: string
  /** 수감자 번호 (characterId) — 새 ID 추천에 씀 */
  charId?: number
  groups: { key: 'core' | 'skill' | 'passive' | 'buff'; items: PlanItem[] }[]
}

const nameOf = (lk: Lookup, kind: string, id: string) => lk.get(kind, id)?.name ?? ''

export async function planIdentity(lk: Lookup, id: string): Promise<IdentityPlan> {
  const root = lk.get('personality', id)
  if (!root?.file) throw new Error(T('원본 위치를 모르는 항목이에요'))
  const sources: unknown[] = [await api.vanilla(root.file, root.pos ?? 0)]
  const core: PlanItem[] = [{ kind: 'personality', id, name: root.name ?? '', own: true }]
  const pp = lk.get('ppassive', id)
  if (pp?.file) {
    core.push({ kind: 'ppassive', id, name: T('인격 패시브 배치'), own: true })
    sources.push(await api.vanilla(pp.file, pp.pos ?? 0))
  }
  const own = (x: string) => x.startsWith(id) && x.length > id.length
  const pick = (kind: string, from: unknown[]) => {
    const s = new Set<string>()
    for (const src of from) collectRefs(lk, src, kind, s)
    return [...s].filter((x) => lk.get(kind, x)?.file).sort()
  }
  const skills = pick('skill', sources)
  const passives = pick('passive', sources)
  // 버프는 스킬 · 패시브 안에서 쓰는 것
  const inner: unknown[] = []
  for (const [k, ids] of [
    ['skill', skills],
    ['passive', passives],
  ] as const)
    for (const x of ids) {
      const e = lk.get(k, x)!
      inner.push(await api.vanilla(e.file!, e.pos ?? 0))
    }
  const buffs = pick('buff', inner)
  const charId = Number((sources[0] as { characterId?: unknown } | null)?.characterId) || undefined
  return {
    id,
    name: root.name ?? '',
    charId,
    groups: [
      { key: 'core', items: core },
      { key: 'skill', items: skills.map((x) => ({ kind: 'skill', id: x, name: nameOf(lk, 'skill', x), own: own(x) })) },
      { key: 'passive', items: passives.map((x) => ({ kind: 'passive', id: x, name: nameOf(lk, 'passive', x), own: own(x) })) },
      { key: 'buff', items: buffs.map((x) => ({ kind: 'buff', id: x, name: nameOf(lk, 'buff', x), own: false })) },
    ],
  }
}

/** 같은 수감자(1YY..)에서 원작이 안 쓰는 다음 번호 */
/** 새 인격 ID 추천 (1YYZZ). 이벤트 인격처럼 6자리(400026 등)는 앞자리가 수감자가 아니라서 charId 로 정한다 */
export function suggestNewId(lk: Lookup, id: string, charId?: number): string {
  const head = charId && charId > 0 && charId < 100 ? '1' + String(charId).padStart(2, '0') : /^1\d{4}$/.test(id) ? id.slice(0, 3) : '101'
  let max = 0
  for (const e of lk.byKind.get('personality')?.values() ?? []) if (e.id.length === 5 && e.id.startsWith(head)) max = Math.max(max, +e.id.slice(3))
  return head + String(Math.min(99, Math.max(max + 1, 50))).padStart(2, '0')
}

/** 새 ID 로 바꿀 값들: 인격 ID 와 그 인격 전용 스킬 · 패시브 */
function remapper(lk: Lookup, plan: IdentityPlan, newId: string | null) {
  const map = new Map<string, string>()
  if (newId) {
    map.set(plan.id, newId)
    for (const g of plan.groups) for (const it of g.items) if (it.own && it.kind !== 'personality' && it.kind !== 'ppassive') map.set(it.id, newId + it.id.slice(plan.id.length))
  }
  const ID_KINDS = new Set(['personality', 'skill', 'passive'])
  const fix = (v: unknown, key = ''): unknown => {
    if (Array.isArray(v)) return v.map((c) => fix(c, key))
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, c]) => [k, fix(c, k)]))
    if ((typeof v === 'number' || typeof v === 'string') && map.has(String(v))) {
      const k = key === 'id' || key === 'personalityID' ? 'personality' : lk.kindOfKey(key)
      if (key === 'id' || (k && ID_KINDS.has(k))) {
        const to = map.get(String(v))!
        return typeof v === 'number' ? Number(to) : to
      }
    }
    return v
  }
  return { map, fix }
}

export async function cloneIdentity(
  lk: Lookup,
  mod: string,
  plan: IdentityPlan,
  opts: { groups: Set<string>; withLocale: boolean; newId: string | null; lang: string },
): Promise<ImportResult & { mainPath?: string }> {
  const { map, fix } = remapper(lk, plan, opts.newId)
  if (opts.newId) {
    for (const [from, to] of map) {
      const kind = from === plan.id ? 'personality' : plan.groups.flatMap((g) => g.items).find((i) => i.id === from)!.kind
      if (lk.get(kind, to)) throw new Error(T('{0} 는 원작에 이미 있는 ID 예요', to))
    }
  }
  const items: PlanItem[] = []
  for (const g of plan.groups) {
    if (!opts.groups.has(g.key)) continue
    // 새 인격이면 다른 인격과 같이 쓰는 스킬 · 패시브 · 버프는 원작 것을 그대로 가리키면 되니 복제하지 않는다
    for (const it of g.items) if (!opts.newId || g.key === 'core' || it.own) items.push(it)
  }
  const res: ImportResult & { mainPath?: string } = { written: [] }
  const byFolder = new Map<string, unknown[]>()
  const locByFile = new Map<string, unknown[]>()
  for (const it of items) {
    const e = lk.get(it.kind, it.id)
    if (!e?.file) continue
    const folder = KIND_FOLDER[it.kind]
    if (!folder) continue
    const data = fix(await api.vanilla(e.file, e.pos ?? 0)) as Obj
    // 새 ID 로 바꾼 스킬은 원래 스킬의 아이콘을 그대로 쓰게 (안 그러면 흰 칸)
    if (it.kind === 'skill' && map.has(it.id)) for (const lv of (data.skillData as Obj[] | undefined) ?? []) lv.iconID ??= it.id
    if (!byFolder.has(folder)) byFolder.set(folder, [])
    byFolder.get(folder)!.push(data)
    const lf = LOCALE_FILE[it.kind]
    if (opts.withLocale && lf) {
      const loc = await localeEntry(lf, it.id)
      if (loc) {
        if (!locByFile.has(lf)) locByFile.set(lf, [])
        locByFile.get(lf)!.push(fix(loc))
      }
    }
  }
  for (const [folder, list] of byFolder) {
    const path = `${mod}/custom_limbus_data/${folder}/${mod}.json`
    res.written.push({ path, added: await appendTo(path, 'list', list, idOf) })
    if (folder === KIND_FOLDER.personality) res.mainPath = path
  }
  for (const [lf, list] of locByFile) {
    const path = `${mod}/custom_limbus_locale/${opts.lang}/${lf}/${mod}.json`
    res.written.push({ path, added: await appendTo(path, 'byId', list, idOf) })
  }
  return res
}

// ── 적 · 보스 · 어시스트 → 인격: 외형 · 스킬 · 패시브 · (능력치) 를 인격 하나에 덮어씌운다 ──

export const UNIT_KINDS = new Set(['enemy', 'abnormality', 'assistant', 'boss'])

export interface UnitSkill {
  id: string
  name: string
  motion: string
  type: string // ATTACK | COUNTER | GUARD | EVADE …
  attr: string
  coins: number
}
export interface UnitPlan {
  kind: string
  id: string
  name: string
  appearance: string
  skills: UnitSkill[]
  passives: { id: string; name: string }[]
  raw: Record<string, unknown>
  part?: Record<string, unknown> // 환상체·보스 본체 부위 (속도·내성·흐트러짐·방어 보정이 여기 있다)
}

type Obj = Record<string, unknown>

export async function planUnit(lk: Lookup, kind: string, id: string): Promise<UnitPlan> {
  const e = lk.get(kind, id)
  if (!e?.file) throw new Error(T('원본 위치를 모르는 항목이에요'))
  const raw = (await api.vanilla(e.file, e.pos ?? 0)) as Obj
  const skills: UnitSkill[] = []
  const seen = new Set<string>()
  // 스킬은 attributeList 말고도 행동 패턴(patternList … skillID)과 수비 목록에만 있는 게 있다 (보스·환상체·조력자)
  const ids: string[] = []
  for (const a of (raw.attributeList as Obj[] | undefined) ?? []) ids.push(String(a.skillId))
  const walk = (v: unknown, key = '') => {
    if (Array.isArray(v)) v.forEach((c) => walk(c, key))
    else if (v && typeof v === 'object') for (const [k, c] of Object.entries(v)) walk(c, k)
    else if ((key === 'skillID' || key === 'skillId' || key === 'defenseSkillIDList') && v != null) ids.push(String(v))
  }
  walk(raw.patternList)
  walk(raw.defenseSkillIDList, 'defenseSkillIDList')
  for (const sid of ids) {
    if (seen.has(sid) || !lk.get('skill', sid)) continue
    seen.add(sid)
    const se = lk.get('skill', sid)
    let d: Obj = {}
    if (se?.file) d = (((await api.vanilla(se.file, se.pos ?? 0)) as Obj).skillData as Obj[])?.[0] ?? {}
    skills.push({
      id: sid,
      name: se?.name ?? '',
      motion: String(d.skillMotion ?? ''),
      type: String(d.defType ?? ''),
      attr: String(d.attributeType ?? ''),
      coins: ((d.coinList as unknown[]) ?? []).length,
    })
  }
  // 환상체·보스는 능력치 절반과 패시브 일부가 부위(abnormality-part)에 있다. 본체(BODY) 부위를 같이 읽는다
  const parts: Obj[] = []
  for (const x of (raw.abnormalityPartList as unknown[] | undefined) ?? []) {
    const pe = lk.get('apart', String(x))
    if (pe?.file) parts.push((await api.vanilla(pe.file, pe.pos ?? 0)) as Obj)
  }
  const part = parts.find((x) => x.partType === 'BODY') ?? parts[0]
  const ps = [raw, ...parts].flatMap((x) => ((x.passiveSet as Obj | undefined)?.passiveIdList as unknown[] | undefined) ?? [])
  const passives = [...new Set(ps.map(String))].filter((x) => lk.get('passive', x)).map((x) => ({ id: x, name: lk.get('passive', x)?.name ?? '' }))
  return { kind, id, name: e.name ?? '', appearance: String(raw.appearance ?? ''), skills, passives, raw, part }
}

export interface UnitApply {
  target: string // 덮어씌울 인격
  newId: string | null // null 이면 원작 덮어쓰기
  appearance: boolean
  slots: { id: string; number: number }[] // 스킬 1 · 2 · 3 (number = 덱에 들어가는 장 수)
  defense: string[] | null // null = 원래 인격 것 그대로
  passives: string[] | null // 전투 패시브. null = 그대로
  stats: boolean // 체력 · 속도 · 내성 · 흐트러짐
  ownCopy: boolean // 스킬 · (scriptName 으로 도는) 패시브를 이 인격 전용 새 ID 로 복사 (고쳐 쓰기용)
  restSkills?: boolean // 슬롯에 안 넣은 스킬도 number 0 으로 (기본 true)
  keywords?: boolean // 보스 키워드(크기·연출·표식)도 (기본 true)
  withLocale: boolean
  lang: string
}

/** 이 인격 전용 번호: 인격ID + 51, 52 … 중 원작과 겹치지 않는 것 */
function ownIds(lk: Lookup, pid: string, kind: string, ids: string[]) {
  const map = new Map<string, string>()
  let n = 51
  for (const id of ids) {
    if (map.has(id)) continue
    while (n < 99 && lk.get(kind, pid + n)) n++
    map.set(id, pid + n++)
  }
  return map
}

export async function unitToIdentity(lk: Lookup, mod: string, plan: UnitPlan, o: UnitApply): Promise<ImportResult & { mainPath?: string }> {
  const te = lk.get('personality', o.target)
  if (!te?.file) throw new Error(T('원본 위치를 모르는 항목이에요'))
  const pid = o.newId ?? o.target
  if (o.newId && lk.get('personality', o.newId)) throw new Error(T('{0} 는 원작에 이미 있는 ID 예요', o.newId))
  const base = structuredClone((await api.vanilla(te.file, te.pos ?? 0)) as Obj)
  // 능력치는 본체에 없으면 부위에서 (환상체·보스)
  const u: Obj = { ...(plan.part ?? {}), ...Object.fromEntries(Object.entries(plan.raw).filter(([, v]) => v != null)) }

  // 슬롯에 안 넣은 스킬도 전부 가져와 attributeList 에 number 0 으로 둔다 (원작도 바꿔 쓰는 스킬을 이렇게 둔다)
  const slotted = new Set([...o.slots.map((s) => s.id), ...(o.defense ?? [])])
  const rest = o.restSkills === false ? [] : plan.skills.map((k) => k.id).filter((x) => !slotted.has(x))
  const skillIds = [...o.slots.map((s) => s.id), ...(o.defense ?? []), ...rest]
  const sMap = o.ownCopy ? ownIds(lk, pid, 'skill', skillIds) : new Map<string, string>()
  // 패시브는 원작이 ID 로 동작을 찾는 게 많다 (데이터에 scriptName 없이 controlValueList 만: 133901 황제의 백성 등).
  // 그런 걸 새 ID 로 바꾸면 효과가 사라지니, scriptName 으로 동작하는 패시브만 전용 번호로 복사한다
  const renamable: string[] = []
  for (const x of o.ownCopy ? (o.passives ?? []) : []) {
    const pe = lk.get('passive', x)
    if (pe?.file && JSON.stringify(await api.vanilla(pe.file, pe.pos ?? 0)).includes('"scriptName"')) renamable.push(x)
  }
  const pMap = renamable.length ? ownIds(lk, pid, 'passive', renamable) : new Map<string, string>()
  const sid = (x: string) => Number(sMap.get(x) ?? x)
  const pid2 = (x: string) => Number(pMap.get(x) ?? x)

  base.id = Number(pid)
  if (o.appearance && plan.appearance) base.appearance = plan.appearance
  base.attributeList = [...o.slots.map((s) => ({ skillId: sid(s.id), number: s.number })), ...rest.map((x) => ({ skillId: sid(x), number: 0 }))]
  if (o.defense) base.defenseSkillIDList = o.defense.map(sid)
  if (o.stats) {
    if (u.hp) base.hp = structuredClone(u.hp)
    // 방어 레벨 보정
    if (typeof u.defCorrection === 'number') base.defCorrection = u.defCorrection
    // 인격 속도는 동기화 단계별 목록이라 길이를 맞춘다
    for (const k of ['minSpeedList', 'maxSpeedList']) {
      const src = u[k] as number[] | undefined
      const len = ((base[k] as unknown[]) ?? []).length || 1
      if (src?.length) base[k] = Array.from({ length: len }, (_, i) => src[Math.min(i, src.length - 1)])
    }
    const atk = (u.resistInfo as Obj | undefined)?.atkResistList
    if (atk) base.resistInfo = { ...(base.resistInfo as Obj), atkResistList: structuredClone(atk) }
    // 패닉 종류: 저정신력·패닉 효과와 그 텍스트(panicInfo)는 게임에 이미 있어서 번호만 옮기면 된다
    if (u.panicType != null) base.panicType = u.panicType
    const bs = (u.breakSection as Obj | undefined)?.sectionList as unknown[] | undefined
    if (bs?.length) base.breakSection = structuredClone(u.breakSection)
  }

  // 키워드: 크기(LARGE)·연출(EXT_FX_A)·스크립트가 보는 표식(KING_OF_ALL_COCKROACHES 등). 인격 것에 보스 것을 더한다
  // 크기(SMALL·LARGE)는 하나만: 보스가 크기를 갖고 있으면 인격의 SMALL 은 뺀다
  if (o.keywords !== false && Array.isArray(u.unitKeywordList)) {
    const add = u.unitKeywordList as string[]
    const size = ['SMALL', 'LARGE']
    const own = ((base.unitKeywordList as string[]) ?? []).filter((k) => !(size.includes(k) && add.some((a) => size.includes(a))))
    base.unitKeywordList = [...new Set([...own, ...add])]
  }

  const res: ImportResult & { mainPath?: string } = { written: [] }
  const data = (folder: string) => `${mod}/custom_limbus_data/${folder}/${mod}.json`
  const loc = (lf: string) => `${mod}/custom_limbus_locale/${o.lang}/${lf}/${mod}.json`
  const put = async (path: string, key: 'list' | 'byId', items: unknown[]) => {
    if (items.length) res.written.push({ path, added: await appendTo(path, key, items, idOf, true) })
  }

  res.mainPath = data('personality')
  await put(res.mainPath, 'list', [base])

  // 인격 패시브 배치: 원래 것을 바탕으로 전투 패시브만 바꾼다
  const ppe = lk.get('ppassive', o.target)
  const pp: Obj = ppe?.file ? structuredClone((await api.vanilla(ppe.file, ppe.pos ?? 0)) as Obj) : { battlePassiveList: [], supporterPassiveList: [] }
  pp.personalityID = Number(pid)
  if (o.passives) pp.battlePassiveList = o.passives.length ? [{ level: 1, passiveIDList: o.passives.map(pid2) }] : []
  if (o.passives || o.newId) await put(data('personality-passive'), 'list', [pp])

  // 전용 복사본
  const copies = async (kind: string, map: Map<string, string>, folder: string, lf: string) => {
    const items: unknown[] = []
    const locs: unknown[] = []
    for (const [from, to] of map) {
      const e = lk.get(kind, from)
      if (!e?.file) continue
      const d = structuredClone((await api.vanilla(e.file, e.pos ?? 0)) as Obj)
      d.id = Number(to)
      // 새 ID 엔 아이콘이 없어서 흰 칸이 된다 — 원래 스킬의 아이콘을 그대로 쓰게
      if (kind === 'skill') for (const lv of (d.skillData as Obj[] | undefined) ?? []) lv.iconID ??= String(from)
      items.push(d)
      if (o.withLocale) {
        // 텍스트는 그 ID 로, 없으면 데이터의 textID 로 찾는다
        const l = ((await localeEntry(lf, from)) ?? (d.textID != null ? await localeEntry(lf, String(d.textID)) : undefined)) as Obj | undefined
        if (l) locs.push({ ...structuredClone(l), id: to })
      }
    }
    await put(data(folder), 'list', items)
    await put(loc(lf), 'byId', locs)
  }
  await copies('skill', sMap, 'skill', 'skillList')
  await copies('passive', pMap, 'passive', 'passiveList')

  if (o.withLocale) {
    const l = ((await localeEntry('personalityList', o.target)) as Obj | undefined) ?? { name: '' }
    await put(loc('personalityList'), 'byId', [{ ...structuredClone(l), id: pid, title: plan.name.replace(/\s+/g, ' ').trim() }])
  }
  return res
}
