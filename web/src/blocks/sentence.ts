// 블록 칸 옆에 붙이는 사람 말: 원작 buffData 칸 이름, Modular 의 VALUE_n 이 뜻하는 값.
import { T } from '../i18n'
import type { Lookup } from '../lethe'
import { buffName } from './catalog'
import { GETTERS, TARGET_NAMES, fnDef, parseCall, type FnDef, type Step } from './modular'

const tname = (id: string) => TARGET_NAMES[id] ?? id

/** 원작 스크립트의 buffData 칸 이름 → 한국어 (모르는 이름은 그대로) */
export const FIELD_NAMES: Record<string, string> = {
  buffKeyword: T('버프'),
  target: T('대상'),
  buffOwner: T('버프 주인'),
  stack: T('위력'),
  turn: T('횟수'),
  activeRound: T('다음 턴'),
  value: T('값'),
}

/** 함수 한 줄 → 문장. 모르는 함수는 이름(인자) 그대로 */
export function callSentence(text: string, list: FnDef[], lk: Lookup | null, vals: Record<string, string> = {}): string {
  const c = parseCall(text)
  const d = c ? fnDef(list, c.fn) : undefined
  if (!c || !d) return /^-?\d+$/.test(text) ? text : valName(text, vals)
  const a = c.args.map((x) => valName(x, vals))
  switch (d.fn) {
    case 'buff': {
      const n = Number(c.args[2] ?? 0)
      const t = Number(c.args[3] ?? 0)
      const later = Number(c.args[4] ?? 0) > 0 ? ' ' + T('({0}턴 뒤)', c.args[4]) : ''
      const parts = [n ? `${a[2]}` : '', t ? T('횟수 {0}', a[3]) : ''].filter(Boolean).join(' · ')
      return T('{0}에게 {1} {2}', tname(c.args[0]), buffName(lk, c.args[1]), parts) + later
    }
    case 'getbuff':
      return T('{0}의 {1} {2}', tname(c.args[0]), buffName(lk, c.args[1]), enumName(d, 2, c.args[2]) || a[2] || '')
    case 'gethp':
      return T('{0} {1}', tname(c.args[0]), enumName(d, 1, c.args[1]) || a[1] || '')
    case 'setdata':
      return T('표시 {0} 를 {1} 로', c.args[1], a[2])
    case 'getdata':
      return T('표시 {0}', c.args[1])
    case 'math':
      // 계산식: * → ×, % → ÷ (Modular 의 % 는 나누기)
      return valName(c.args.join(','), vals).replace(/\*/g, '×').replace(/%(?=[\d\[V(])/g, '÷')
    case 'random':
      return T('{0}~{1} 무작위 수', a[0], a[1])
    case 'areallies':
      return T('{0}·{1} 같은 편', tname(c.args[0]), tname(c.args[1]))
  }
  // 첫 칸이 대상이면 "대상 이름 나머지" (예: 자신 지금 스킬 위력)
  const shown = d.args.map((x, i) => (c.args[i] == null ? '' : x.k === 'target' ? tname(c.args[i]) : x.k === 'buff' ? buffName(lk, c.args[i]) : enumName(d, i, c.args[i]) || a[i]))
  if (d.args[0]?.k === 'target' && shown[0]) return [shown[0], d.name, ...shown.slice(1)].filter(Boolean).join(' ')
  const rest = shown.filter(Boolean)
  return rest.length ? `${d.name} ${rest.join(' ')}` : d.name
}

function enumName(d: FnDef, i: number, v: string | undefined) {
  const k = d.args[i]?.k
  if (v == null) return ''
  return typeof k === 'object' ? (k.enum.find((e) => e.id === v)?.name ?? v) : ''
}

/** VALUE_n 을 그 값이 뜻하는 말로 (식 안의 것도) */
function valName(s: string, vals: Record<string, string>) {
  return s.replace(/VALUE_\d+/g, (m) => (vals[m] ? `[${vals[m]}]` : m))
}

/** Modular 의 VALUE_n → 뜻 (값 구하기 단계에서) */
export function valueNames(steps: Step[], lk: Lookup | null): Record<string, string> {
  const out: Record<string, string> = {}
  for (const s of steps) if (s.t === 'value') out[`VALUE_${s.i}`] = callSentence(s.expr, GETTERS, lk, out)
  return out
}
