// 쉬운 모드 블록 목록: 원작 스킬에서 많이 쓰는 효과 스크립트를 한국어 문장 블록으로.
// 여기 없는 스크립트도 그대로 남고 '다른 효과' 블록으로 보인다 (값은 칸으로 고칠 수 있음).
// 빈도 근거: 덤프 limbus_data/skill 의 abilityScriptList (코인 GiveBuffOnSucceedAttack 9천여 곳, 스킬 GiveBuffOnUse 1천2백여 곳 …)
import { T } from '../i18n'
import { shownName, type Lookup } from '../lethe'

export type BuffField = 'buffKeyword' | 'target' | 'buffOwner' | 'stack' | 'turn' | 'activeRound' | 'value'
export type Ability = { scriptName: string; buffData?: Record<string, unknown>; [k: string]: unknown }

export interface EffectDef {
  script: string
  where: 'coin' | 'skill'
  group: string
  /** 블록 머리말 (언제) */
  when: string
  /** 블록이 하는 일 — 칸 앞뒤 문장은 kind 로 정한다 */
  kind: 'give' | 'lose' | 'check' | 'flag'
  /** check 블록에서 value 가 무엇을 올리는지 */
  bonus?: string
  ratio?: boolean // value 가 0.1 = 10% 식
  tag?: string // 설명 글 태그 ([OnSucceedAttack] 등)
  text?: string // flag 블록 설명
  defaults?: Record<string, unknown>
}

const give = (script: string, where: 'coin' | 'skill', group: string, when: string, tag: string, defaults: Record<string, unknown> = {}): EffectDef => ({
  script,
  where,
  group,
  when,
  kind: 'give',
  tag,
  defaults: { buffKeyword: 'Sinking', target: 'Target', buffOwner: '', stack: 1, turn: 0, activeRound: 0, ...defaults },
})
const check = (script: string, where: 'coin' | 'skill', bonus: string, ratio = false, defaults: Record<string, unknown> = {}): EffectDef => ({
  script,
  where,
  group: T('조건이 맞으면 강해지기'),
  when: T('조건'),
  kind: 'check',
  bonus,
  ratio,
  defaults: { buffKeyword: 'Sinking', buffOwner: 'Target', stack: 3, turn: 0, value: ratio ? 0.1 : 1, ...defaults },
})

export const GROUP_COIN = T('코인이 맞았을 때')
export const GROUP_SKILL = T('스킬 쓸 때')

export const EFFECTS: EffectDef[] = [
  give('GiveBuffOnSucceedAttack', 'coin', GROUP_COIN, T('적중하면'), 'OnSucceedAttack'),
  give('GiveBuffOnSucceedAttackHead', 'coin', GROUP_COIN, T('앞면으로 적중하면'), 'OnSucceedAttackHead'),
  give('GiveBuffOnSucceedAttackTail', 'coin', GROUP_COIN, T('뒷면으로 적중하면'), 'OnSucceedAttackTail'),
  give('GiveBuffOnSuccessCriticalAttack', 'coin', GROUP_COIN, T('치명타로 적중하면'), 'CriticalOnSucceedAttack'),
  give('GiveBuffOnKillTarget', 'coin', GROUP_COIN, T('대상을 처치하면'), 'EnemyKill', { target: 'Self' }),
  give('GiveBuffOnEndCoin', 'coin', GROUP_COIN, T('코인이 끝나면'), 'EndCoin'),
  { script: 'LoseBuffOnSucceedAttack', where: 'coin', group: GROUP_COIN, when: T('적중하면'), kind: 'lose', tag: 'OnSucceedAttack', defaults: { buffKeyword: 'Sinking', target: 'Target', stack: 1, turn: 0 } },
  { script: 'SuperCoin', where: 'coin', group: GROUP_COIN, when: T('이 코인은'), kind: 'flag', text: T('파괴되지 않는 코인'), tag: 'SuperCoin' },

  give('GiveBuffOnUse', 'skill', GROUP_SKILL, T('사용하면'), 'WhenUse', { target: 'Self', buffKeyword: 'Breath' }),
  give('GiveBuffBeforeAttack', 'skill', GROUP_SKILL, T('공격하기 전에'), 'BeforeAttack'),
  give('GiveBuffOnWinDuel', 'skill', GROUP_SKILL, T('합에서 이기면'), 'WinDuel'),
  give('GiveBuffOnLoseDuel', 'skill', GROUP_SKILL, T('합에서 지면'), 'DefeatDuel', { target: 'Self' }),
  give('GiveBuffOnBattleStart', 'skill', GROUP_SKILL, T('전투가 시작되면'), 'StartBattle'),
  give('GiveBuffOnEndAttack', 'skill', GROUP_SKILL, T('공격이 끝나면'), 'EndSkill'),
  give('GiveBuffOnEndSkill', 'skill', GROUP_SKILL, T('스킬이 끝나면'), 'EndSkill'),
  give('GiveBuffOnKillTarget', 'skill', GROUP_SKILL, T('대상을 처치하면'), 'EnemyKill', { target: 'Self' }),
  give('GiveBuffOnSucceedEvade', 'skill', GROUP_SKILL, T('회피에 성공하면'), 'OnSucceedEvade'),

  check('CoinScaleAdderViaBuffCheck', 'skill', T('코인 위력')),
  check('SkillPowerAdderViaBuffCheck', 'skill', T('기본 위력')),
  check('ParryingPowerResultAdderSelfViaBuffCheck', 'skill', T('합 위력')),
  check('AttackDmgUpByRatioViaBuffCheck', 'skill', T('피해량'), true),

  { script: 'IgnoreDefenseSkill', where: 'skill', group: T('특수'), when: T('이 스킬은'), kind: 'flag', text: T('상대의 수비 스킬을 무시') },
  { script: 'CanDuelRegardlessSpeed', where: 'skill', group: T('특수'), when: T('이 스킬은'), kind: 'flag', text: T('속도와 상관없이 합 가능') },
]

/** 같은 스크립트가 코인·스킬 둘 다에 있을 수 있어서 자리까지 보고 찾는다 */
export function effectOf(script: string, where: 'coin' | 'skill'): EffectDef | undefined {
  return EFFECTS.find((e) => e.script === script && e.where === where) ?? EFFECTS.find((e) => e.script === script)
}

export function newAbility(def: EffectDef): Ability {
  return def.defaults ? { scriptName: def.script, buffData: { ...def.defaults } } : { scriptName: def.script }
}

// ── 고를 수 있는 값들

export const SINS: { id: string; name: string; color: string }[] = [
  { id: 'CRIMSON', name: T('분노'), color: '#c8302b' },
  { id: 'SCARLET', name: T('색욕'), color: '#e0712a' },
  { id: 'AMBER', name: T('나태'), color: '#e3b229' },
  { id: 'SHAMROCK', name: T('탐식'), color: '#7fa83a' },
  { id: 'AZURE', name: T('우울'), color: '#3f8fc4' },
  { id: 'INDIGO', name: T('오만'), color: '#3b4fa8' },
  { id: 'VIOLET', name: T('질투'), color: '#8a3fb0' },
]
export const ATK_TYPES = [
  { id: 'SLASH', name: T('참격') },
  { id: 'PENETRATE', name: T('관통') },
  { id: 'HIT', name: T('타격') },
]
export const DEF_TYPES = [
  { id: 'ATTACK', name: T('공격') },
  { id: 'GUARD', name: T('방어') },
  { id: 'EVADE', name: T('회피') },
  { id: 'COUNTER', name: T('반격') },
]
export const TARGETS = [
  { id: 'Target', name: T('대상') },
  { id: 'Self', name: T('자신') },
  { id: 'EveryAlly', name: T('아군 모두') },
  { id: 'EveryEnemy', name: T('적 모두') },
  { id: 'RandomAlly', name: T('무작위 아군') },
]
export const OPERATORS = [
  { id: 'ADD', name: '+' },
  { id: 'SUB', name: '−' },
]

export function sinColor(id: unknown) {
  return SINS.find((s) => s.id === id)?.color ?? '#6d5b4c'
}

export function buffName(lk: Lookup | null, id: unknown) {
  const s = String(id ?? '')
  return shownName(lk?.get('buff', s)) || s
}

const nameOf = (list: { id: string; name: string }[], id: unknown) => list.find((x) => x.id === id)?.name ?? String(id ?? '')

// ── 설명 글 만들기 (원작 문장 모양을 따름: "[OnSucceedAttack] 침잠 2 부여, 침잠 횟수 1 증가")

/** game = true 면 버프를 원작처럼 [Sinking] 태그로 (게임이 아이콘·이름으로 바꿔 보여 줌), 아니면 이름으로 */
export function describe(a: Ability, where: 'coin' | 'skill', lk: Lookup | null, game = false): string {
  const def = effectOf(a.scriptName, where)
  const b = (a.buffData ?? {}) as Record<string, unknown>
  const n = (k: string) => Number(b[k] ?? 0)
  const kw = game && b.buffKeyword ? `[${b.buffKeyword}]` : buffName(lk, b.buffKeyword)
  const tag = def?.tag ? `[${def.tag}] ` : ''
  if (!def) return ''
  if (def.kind === 'flag') return def.tag === 'SuperCoin' ? '[SuperCoin]' : (def.text ?? '')
  if (def.kind === 'check') {
    const who = b.buffOwner === 'Self' ? T('자신') : T('대상')
    const v = def.ratio ? `${Math.round(n('value') * 100)}%` : String(n('value'))
    return T('{0}의 {1}이(가) {2} 이상이면 {3} +{4}', who, kw, n('stack'), def.bonus ?? '', v)
  }
  const target = String(b.target ?? '')
  const self = target === 'Self'
  const parts: string[] = []
  const next = n('activeRound') > 0 ? T('다음 턴에') + ' ' : ''
  if (def.kind === 'lose') {
    if (n('stack')) parts.push(T('{0}의 {1} {2} 감소', nameOf(TARGETS, target), kw, n('stack')))
    if (n('turn')) parts.push(T('{0}의 {1} 횟수 {2} 감소', nameOf(TARGETS, target), kw, n('turn')))
    return tag + parts.join(', ')
  }
  const whom = self || target === 'Target' ? '' : nameOf(TARGETS, target) + T('에게') + ' '
  if (n('stack')) parts.push(`${whom}${next}${kw} ${n('stack')} ${self ? T('얻음') : T('부여')}`)
  if (n('turn')) parts.push(`${self ? T('자신의') + ' ' : whom}${kw} ${T('횟수')} ${n('turn')} ${T('증가')}`)
  return tag + parts.join(', ')
}
