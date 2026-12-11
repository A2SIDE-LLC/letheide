// 스프라이트 모션(animation.json)과 스킬 모션 JSON(S1.json) 의 자료형과 읽고 쓰기.
// 규칙은 Motions 플러그인 C# (SpriteMotionSpec.cs, TimelineBuilder.cs, Types.cs) 기준.
import { T } from '../i18n'
import { MOTION_NAMES } from '../lethe'
import { parseLoose } from '../importer'

export const DEFAULT_PPU = 200
export const DEFAULT_FPS = 12

export interface Frame {
  t: number
  sprite: string
  offset: [number, number]
  scale: number
}
export interface Sfx {
  t: number
  file: string
  clipIn?: number
  duration?: number
}
export interface Anim {
  duration: number
  ppu: number
  filter?: string
  frames: Frame[]
  sfx: Sfx[]
  extra: Record<string, unknown> // 모르는 키는 그대로 보존
}

export interface MotionFolder {
  name: string // 폴더 이름 (S1_1)
  base: string // S1
  coin: number // 0 = 첫 코인
  pngs: string[]
  sounds: string[]
  anim: Anim
  hasFile: boolean // animation.json 이 있었나
  error?: string
}

export function compareNatural(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}

export function isSkillName(n: string) {
  return /^S\d+$/.test(n)
}

/** 플러그인과 같은 순서: 이름표에 있는 이름이 먼저 (Damaged_2 는 Damaged 의 2번 코인이 아님) */
export function parseMotionFolder(folder: string): { base: string; coin: number } {
  if (MOTION_NAMES.includes(folder)) return { base: folder, coin: 0 }
  const cut = folder.lastIndexOf('_')
  if (cut <= 0 || cut === folder.length - 1) return { base: folder, coin: 0 }
  const suf = folder.slice(cut + 1)
  if (!/^\d+$/.test(suf)) return { base: folder, coin: 0 }
  return { base: folder.slice(0, cut), coin: Number(suf) }
}

export function coinFolderName(base: string, coin: number) {
  return coin === 0 ? base : `${base}_${coin}`
}

export function defaultAnim(pngs: string[]): Anim {
  const ordered = [...pngs].sort(compareNatural)
  return {
    duration: Math.max(ordered.length, 1) / DEFAULT_FPS,
    ppu: DEFAULT_PPU,
    frames: ordered.map((sprite, i) => ({ t: i / DEFAULT_FPS, sprite, offset: [0, 0], scale: 1 })),
    sfx: [],
    extra: {},
  }
}

const num = (v: unknown, d = 0) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : d
}

export function parseAnim(text: string): Anim {
  const o = parseLoose(text) as Record<string, unknown>
  if (!o || typeof o !== 'object') throw new Error(T('animation.json 이 객체가 아니에요'))
  const { duration, ppu, filter, frames, sfx, ...extra } = o
  const fr = (Array.isArray(frames) ? frames : []).map((f: Record<string, unknown>) => ({
    t: num(f.t),
    sprite: String(f.sprite ?? ''),
    offset: (Array.isArray(f.offset) ? [num(f.offset[0]), num(f.offset[1])] : [0, 0]) as [number, number],
    scale: f.scale === undefined ? 1 : num(f.scale, 1),
  }))
  fr.sort((a, b) => a.t - b.t)
  return {
    duration: num(duration, fr.length ? fr[fr.length - 1].t + 1 / DEFAULT_FPS : 1),
    ppu: num(ppu, DEFAULT_PPU) || DEFAULT_PPU,
    filter: typeof filter === 'string' ? filter : undefined,
    frames: fr,
    sfx: (Array.isArray(sfx) ? sfx : []).map((s: Record<string, unknown>) => ({
      t: num(s.t),
      file: String(s.file ?? ''),
      ...(s.clipIn ? { clipIn: num(s.clipIn) } : {}),
      ...(s.duration ? { duration: num(s.duration) } : {}),
    })),
    extra,
  }
}

const r4 = (n: number) => Math.round(n * 10000) / 10000

export function serializeAnim(a: Anim): string {
  const out: Record<string, unknown> = {
    duration: r4(a.duration),
    ppu: a.ppu,
  }
  if (a.filter) out.filter = a.filter
  out.frames = [...a.frames]
    .sort((x, y) => x.t - y.t)
    .map((f) => {
      const o: Record<string, unknown> = { t: r4(f.t), sprite: f.sprite }
      if (f.offset[0] || f.offset[1]) o.offset = [r4(f.offset[0]), r4(f.offset[1])]
      if (f.scale !== 1) o.scale = r4(f.scale)
      return o
    })
  if (a.sfx.length)
    out.sfx = [...a.sfx]
      .sort((x, y) => x.t - y.t)
      .map((s) => {
        const o: Record<string, unknown> = { t: r4(s.t), file: s.file }
        if (s.clipIn) o.clipIn = r4(s.clipIn)
        if (s.duration) o.duration = r4(s.duration)
        return o
      })
  Object.assign(out, a.extra)
  // 프레임 배열은 한 줄에 하나씩, 나머지는 보기 좋게
  return prettyCompact(out) + '\n'
}

/** 배열 안 작은 객체는 한 줄로 쓰는 JSON */
export function prettyCompact(v: unknown, indent = ''): string {
  const ni = indent + '  '
  if (Array.isArray(v)) {
    if (!v.length) return '[]'
    if (v.every((x) => typeof x !== 'object' || x === null)) return JSON.stringify(v)
    return '[\n' + v.map((x) => ni + (isSmall(x) ? oneLine(x) : prettyCompact(x, ni))).join(',\n') + '\n' + indent + ']'
  }
  if (v && typeof v === 'object') {
    const es = Object.entries(v as Record<string, unknown>)
    if (!es.length) return '{}'
    return '{\n' + es.map(([k, x]) => `${ni}${JSON.stringify(k)}: ${prettyCompact(x, ni)}`).join(',\n') + '\n' + indent + '}'
  }
  return JSON.stringify(v)
}
function isSmall(x: unknown) {
  return x && typeof x === 'object' && JSON.stringify(x).length <= 110
}
function oneLine(x: unknown) {
  return JSON.stringify(x).replace(/([,:])(?=["{[\d-])/g, '$1 ').replace(/\{"/g, '{ "').replace(/\}/g, ' }').replace(/\{ \s*\}/g, '{}')
}

/** 프레임이 보일 시각에 맞는 프레임 번호 */
export function frameIndexAt(frames: Frame[], t: number) {
  if (!frames.length) return -1
  let r = 0
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].t <= t) r = i
    else break
  }
  return r
}

// ── 스킬 모션 JSON ──

export type Json = Record<string, unknown>
export interface SkillFile {
  name: string // S1
  path: string
  data: { coins: Json[] } & Json
  exists: boolean
  error?: string
}

export function parseSkill(text: string): SkillFile['data'] {
  const o = parseLoose(text) as Json
  if (!o || typeof o !== 'object') throw new Error(T('객체가 아니에요'))
  if (!Array.isArray(o.coins)) o.coins = []
  return o as SkillFile['data']
}

export function newCoin(): Json {
  return { totalDuration: 0, phases: [], hitCheckers: [{ time: 1.0, isNextMotionCoinDelay: 0.0 }] }
}

export function newSkillFile(): SkillFile['data'] {
  return {
    $schema: 'https://raw.githubusercontent.com/LEAGUE-OF-NINE/motions/refs/heads/main/schema/schema.json',
    coins: [newCoin()],
  }
}

export function serializeSkill(d: SkillFile['data']) {
  return prettyCompact(d) + '\n'
}

/** 코인 실제 길이: JSON 이 0 보다 크면 그 값, 아니면 애니메이션 길이 (TimelineBuilder.BuildCoinTimeline) */
export function effectiveDuration(coin: Json | undefined, animDuration: number | undefined) {
  const td = Number(coin?.totalDuration ?? 0)
  if (td > 0) return td
  return animDuration ?? 1
}

// 코인 트랙 종류
export type TrackKind = 'phases' | 'hitCheckers' | 'zooms' | 'rotates' | 'shakes'
export const TRACKS: { kind: TrackKind; label: string }[] = [
  { kind: 'phases', label: T('동작') },
  { kind: 'hitCheckers', label: T('히트') },
  { kind: 'zooms', label: T('줌') },
  { kind: 'rotates', label: T('회전') },
  { kind: 'shakes', label: T('흔들림') },
]

export function itemStart(kind: TrackKind, it: Json) {
  return Number(kind === 'hitCheckers' ? it.time : it.start) || 0
}
/** 끝 (분수). 카메라는 duration 이 초 단위라 길이로 환산 */
export function itemEnd(kind: TrackKind, it: Json, total: number) {
  const s = itemStart(kind, it)
  if (kind === 'phases') return Math.max(s, Number(it.end ?? s))
  if (kind === 'hitCheckers') return s
  const d = Number(it.duration) || 0
  return s + (total > 0 ? d / total : 0)
}

export function newItem(kind: TrackKind, at: number): Json {
  const a = Math.round(at * 1000) / 1000
  switch (kind) {
    case 'phases':
      return { type: 'GiveDamage', start: a, end: a, steps: 1 }
    case 'hitCheckers':
      return { time: a, isNextMotionCoinDelay: 0.0 }
    case 'zooms':
      return { start: a, duration: 0.5, size: -2, easeType: 'OutQuad' }
    case 'rotates':
      return { start: a, duration: 0.4, targetAngle: { x: 0, y: 0, z: 10 } }
    case 'shakes':
      return { start: a, duration: 0.2, strength: 0.25 }
  }
}

// 검사기 칸 정의 — 기본값은 플러그인 C# 기준 (schema.json 과 다른 곳 있음)
export type Field =
  | { key: string; label: string; type: 'num'; def?: number; step?: number; unit?: string; hint?: string }
  | { key: string; label: string; type: 'int'; def?: number; hint?: string }
  | { key: string; label: string; type: 'bool'; def?: boolean; hint?: string }
  | { key: string; label: string; type: 'enum'; options: string[]; def?: string; hint?: string }
  | { key: string; label: string; type: 'vec3'; hint?: string }

export const EASES = ['Unset', 'Linear', 'InSine', 'OutSine', 'InOutSine', 'InQuad', 'OutQuad', 'InOutQuad', 'InCubic', 'OutCubic', 'InOutCubic', 'InQuart', 'OutQuart', 'InOutQuart', 'InQuint', 'OutQuint', 'InOutQuint', 'InExpo', 'OutExpo', 'InOutExpo', 'InCirc', 'OutCirc', 'InOutCirc', 'InElastic', 'OutElastic', 'InOutElastic', 'InBack', 'OutBack', 'InOutBack', 'InBounce', 'OutBounce', 'InOutBounce', 'Flash', 'InFlash', 'OutFlash', 'InOutFlash']
export const PHASE_TYPES = ['GiveDamage', 'ToTargetWide', 'ToTarget', 'Relative', 'MoveEnemy']
export const PHASE_HELP: Record<string, string> = {
  GiveDamage: T('피해·넉백·피격 반응을 보여주는 순간'),
  ToTargetWide: T('대상 앞까지 이동 (move.x 만큼 떨어져 멈춤)'),
  ToTarget: T('대상에게 이동 (move.x = 도착 반경)'),
  Relative: T('지금 자리에서 move 만큼 이동'),
  MoveEnemy: T('대상을 move 만큼 이동'),
}

export function phaseFields(type: string): Field[] {
  const base: Field[] = [
    { key: 'type', label: T('종류'), type: 'enum', options: PHASE_TYPES },
    { key: 'start', label: T('시작'), type: 'num', step: 0.01, unit: T('분수'), hint: T('코인 길이에 대한 비율 0~1') },
    { key: 'end', label: T('끝'), type: 'num', step: 0.01, unit: T('분수') },
    { key: 'steps', label: T('횟수'), type: 'int', def: 0, hint: T('시작~끝 사이에 몇 번. 0 이하면 이 동작은 건너뜀') },
  ]
  if (type === 'GiveDamage')
    return [
      ...base,
      { key: 'damageRatio', label: T('피해 비율'), type: 'num', def: 1, step: 0.05, hint: T('이 순간 들어가는 피해 몫 (0.5 + 0.5 로 나누기)') },
      { key: 'damage.multiHit', label: T('연타 수'), type: 'int', def: 1 },
      { key: 'damage.multiHitDuration', label: T('연타 간격'), type: 'num', def: 0, step: 0.01, unit: T('초') },
      { key: 'damage.isUpAttack', label: T('띄우기'), type: 'bool', def: true, hint: T('damage 객체가 있으면 기본이 켜짐') },
      { key: 'sturn.sturnType', label: T('넉백 종류'), type: 'enum', options: ['KNOCKBACK', 'AIRBORNE', 'NONE'], def: 'KNOCKBACK' },
      { key: 'sturn.sturnDir', label: T('넉백 방향'), type: 'enum', options: ['DIR_TOTARGET', 'DIR_TOATTACKER'], def: 'DIR_TOTARGET' },
      { key: 'sturn.sturnTiming', label: T('넉백 시점'), type: 'enum', options: ['ALL', 'LAST', 'FIRST'], def: 'ALL' },
      { key: 'sturn.forcePower', label: T('넉백 힘'), type: 'num', def: 5, step: 0.5 },
      { key: 'sturn.randomPower', label: T('힘 무작위'), type: 'num', def: 5, step: 0.5 },
      { key: 'sturn.airborneAngle', label: T('띄움 각도'), type: 'num', def: 0 },
      { key: 'sturn.isRotateTarget', label: T('대상 회전'), type: 'bool', def: false },
      { key: 'sturn.targetRotateAngle', label: T('대상 회전각'), type: 'num', def: 0 },
    ]
  const move: Field[] = [
    { key: 'move', label: 'move', type: 'vec3', hint: type === 'ToTargetWide' || type === 'ToTarget' ? T('대상과 떨어질 거리 (x)') : T('움직일 양') },
    { key: 'duration', label: T('이동 시간'), type: 'num', def: type === 'ToTarget' || type === 'ToTargetWide' ? 0.066 : 0, step: 0.01, unit: T('초') },
    { key: 'easingType', label: T('가속'), type: 'enum', options: EASES, def: 'Unset' },
  ]
  if (type === 'Relative' || type === 'MoveEnemy') return [...base, ...move, { key: 'isRefreshDir', label: T('방향 갱신'), type: 'bool', def: false }]
  return [...base, ...move, { key: 'attackerRadius', label: T('공격자 반경 포함'), type: 'bool', def: false }, { key: 'targetRadius', label: T('대상 반경 포함'), type: 'bool', def: false }]
}

export const TRACK_FIELDS: Record<Exclude<TrackKind, 'phases'>, Field[]> = {
  hitCheckers: [
    { key: 'time', label: T('시각'), type: 'num', step: 0.01, unit: T('분수'), hint: T('이 지점에서 다음 코인으로 넘어갈 수 있음. 1 = 끝') },
    { key: 'isNextMotionCoinDelay', label: T('다음 코인 지연'), type: 'num', def: 0, step: 0.01, unit: T('초') },
  ],
  zooms: [
    { key: 'start', label: T('시작'), type: 'num', step: 0.01, unit: T('분수') },
    { key: 'duration', label: T('길이'), type: 'num', def: 0, step: 0.05, unit: T('초') },
    { key: 'size', label: T('줌 양'), type: 'num', def: -2, step: 0.5, hint: T('isRelative 면 음수가 확대') },
    { key: 'zoomDuration', label: T('줌 이동 시간'), type: 'num', def: -1, step: 0.05, hint: T('-1 = 길이와 같게') },
    { key: 'isRelative', label: T('상대값'), type: 'bool', def: true },
    { key: 'attacker', label: T('공격자 화면에'), type: 'bool', def: true },
    { key: 'targets', label: T('대상 화면에'), type: 'bool', def: true },
    { key: 'between', label: T('초점 치우침'), type: 'num', def: 0, step: 0.1 },
    { key: 'axisY', label: T('초점 높이'), type: 'num', def: 0, step: 0.1 },
    { key: 'focusSpeed', label: T('초점 따라가기'), type: 'num', def: 0.2, step: 0.05 },
    { key: 'easeType', label: T('가속'), type: 'enum', options: EASES, def: 'Unset' },
  ],
  rotates: [
    { key: 'start', label: T('시작'), type: 'num', step: 0.01, unit: T('분수') },
    { key: 'duration', label: T('길이'), type: 'num', def: 0, step: 0.05, unit: T('초') },
    { key: 'targetAngle', label: T('각도'), type: 'vec3' },
    { key: 'focusRotateSpeed', label: T('회전 따라가기'), type: 'num', def: 0, step: 0.05 },
    { key: 'easeType', label: T('가속'), type: 'enum', options: EASES, def: 'Unset' },
  ],
  shakes: [
    { key: 'start', label: T('시작'), type: 'num', step: 0.01, unit: T('분수') },
    { key: 'duration', label: T('길이'), type: 'num', def: 0, step: 0.05, unit: T('초') },
    { key: 'strength', label: T('세기'), type: 'num', def: 0.25, step: 0.05 },
    { key: 'vibrato', label: T('진동 수'), type: 'int', def: 120 },
    { key: 'randomness', label: T('무작위'), type: 'num', def: 90 },
    { key: 'fadeOut', label: T('점점 약하게'), type: 'bool', def: true },
  ],
}

export function getPath(o: Json, key: string): unknown {
  let cur: unknown = o
  for (const k of key.split('.')) {
    if (!cur || typeof cur !== 'object') return undefined
    cur = (cur as Json)[k]
  }
  return cur
}

/** 값 쓰기. undefined 면 지우고 빈 부모 객체도 지운다 */
export function setPath(o: Json, key: string, v: unknown) {
  const ks = key.split('.')
  let cur = o
  for (let i = 0; i < ks.length - 1; i++) {
    if (!cur[ks[i]] || typeof cur[ks[i]] !== 'object') {
      if (v === undefined) return
      cur[ks[i]] = {}
    }
    cur = cur[ks[i]] as Json
  }
  const last = ks[ks.length - 1]
  if (v === undefined) delete cur[last]
  else cur[last] = v
  if (v === undefined && ks.length > 1 && !Object.keys(cur).length) setPath(o, ks.slice(0, -1).join('.'), undefined)
}
