// Modular(ModularSkillScripts) 문자열 ↔ 블록 단계.
// "Modular/TIMING:WinDuel/VALUE_0:getbuff(Self,Sinking,stack)/IF(VALUE_0>2):buff(Target,Sinking,2,0,0)"
// 단계: 때(TIMING) · 설정(RESETWHENUSE…) · 값(VALUE_n:…) · 만약(IF/IFNOT/CONTINUEIF) · 하기(결과 함수들) · 그대로(모르는 것).
// 다시 써서 원래 글자와 똑같지 않으면 통째로 '그대로' 한 칸으로 둔다 (못 알아본 문법을 망가뜨리지 않으려고).
// 함수 설명 근거: rentry.co/glitchscript (Modular 문서)
import { T } from '../i18n'

export type Step =
  | { t: 'timing'; v: string }
  | { t: 'flag'; v: string }
  | { t: 'value'; i: number; expr: string }
  | { t: 'if'; kw: 'IF' | 'IFNOT' | 'CONTINUEIF'; mode: '' | 'AND' | 'OR' | 'XOR'; conds: string[]; acts: string[] }
  | { t: 'do'; acts: string[] }
  | { t: 'raw'; v: string }

export const PREFIX = 'Modular/'
export const isModular = (s: unknown): s is string => typeof s === 'string' && s.startsWith(PREFIX)

/** 괄호 바깥의 sep 로만 나눈다 */
export function splitTop(s: string, sep: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of s) {
    if (ch === '(' || ch === '{') depth++
    else if (ch === ')' || ch === '}') depth--
    if (ch === sep && depth === 0) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out
}

const FLAGS = ['RESETWHENUSE', 'CLEARVALUES', 'EXPECTED']
const CALL = /^[A-Za-z_][A-Za-z0-9_]*(\(.*\))?$/

function closeParen(s: string, open: number): number {
  let d = 0
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') d++
    else if (s[i] === ')' && --d === 0) return i
  }
  return -1
}

function parseBatch(b: string): Step {
  let m = /^TIMING:(.+)$/.exec(b)
  if (m) return { t: 'timing', v: m[1] }
  if (FLAGS.includes(b)) return { t: 'flag', v: b }
  m = /^VALUE_(\d):(.+)$/.exec(b)
  if (m && splitTop(m[2], ':').length === 1) return { t: 'value', i: Number(m[1]), expr: m[2] }
  m = /^(IFNOT|IF|CONTINUEIF)\(/.exec(b)
  if (m) {
    const kw = m[1] as 'IF' | 'IFNOT' | 'CONTINUEIF'
    const end = closeParen(b, kw.length)
    if (end > 0) {
      let conds = splitTop(b.slice(kw.length + 1, end), ',')
      let mode: '' | 'AND' | 'OR' | 'XOR' = ''
      if (['AND', 'OR', 'XOR'].includes(conds[0])) {
        mode = conds[0] as 'AND' | 'OR' | 'XOR'
        conds = conds.slice(1)
      }
      const rest = b.slice(end + 1)
      if (kw === 'CONTINUEIF' && rest === '') return { t: 'if', kw, mode, conds, acts: [] }
      if (kw !== 'CONTINUEIF' && rest.startsWith(':')) {
        const acts = splitTop(rest.slice(1), ':')
        if (acts.every((a) => CALL.test(a) && /^[a-z]/.test(a))) return { t: 'if', kw, mode, conds, acts }
      }
    }
    return { t: 'raw', v: b }
  }
  // 결과 함수는 소문자로 시작한다 (LUA:·LOOP: 같은 큰 글자 명령은 그대로 둔다)
  const acts = splitTop(b, ':')
  if (acts.every((a) => CALL.test(a) && /^[a-z]/.test(a))) return { t: 'do', acts }
  return { t: 'raw', v: b }
}

export function parseModular(s: string): Step[] {
  if (!isModular(s)) return [{ t: 'raw', v: s }]
  const steps = splitTop(s.slice(PREFIX.length), '/').map(parseBatch)
  if (serializeModular(steps) !== s) return [{ t: 'raw', v: s.slice(PREFIX.length) }]
  return steps
}

export function serializeStep(st: Step): string {
  switch (st.t) {
    case 'timing':
      return `TIMING:${st.v}`
    case 'flag':
    case 'raw':
      return st.v
    case 'value':
      return `VALUE_${st.i}:${st.expr}`
    case 'if': {
      const head = `${st.kw}(${[st.mode, ...st.conds].filter((x) => x !== '').join(',')})`
      return st.kw === 'CONTINUEIF' ? head : `${head}:${st.acts.join(':')}`
    }
    case 'do':
      return st.acts.join(':')
  }
}

export function serializeModular(steps: Step[]): string {
  return PREFIX + steps.map(serializeStep).join('/')
}

// ── 함수 하나: name(arg,arg,…)

export type Call = { fn: string; args: string[]; bare: boolean }
export function parseCall(s: string): Call | null {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:\((.*)\))?$/.exec(s)
  if (!m) return null
  return { fn: m[1], args: m[2] == null || m[2] === '' ? [] : splitTop(m[2], ','), bare: m[2] == null }
}
export function callText(c: Call): string {
  return c.bare && !c.args.length ? c.fn : `${c.fn}(${c.args.join(',')})`
}

/** 조건 한 줄: VALUE_0>2 */
export function parseCond(s: string): { l: string; op: string; r: string } | null {
  const m = /^(.+?)(<|>|=)(.+)$/.exec(s)
  return m ? { l: m[1], op: m[2], r: m[3] } : null
}

// ── 고를 수 있는 것들

export type ArgKind = 'target' | 'buff' | 'num' | 'text' | 'skill' | 'sin' | { enum: { id: string; name: string }[] }
export interface FnDef {
  fn: string
  alias?: string[]
  name: string
  args: { k: ArgKind; label: string; opt?: boolean }[]
  /** 패시브/스킬/버프 어디서 쓰나 — 없으면 어디서나 */
  only?: 'buff'
  tip?: string
}

const tgt = (label = T('대상')) => ({ k: 'target' as const, label })
const num = (label: string, opt = false) => ({ k: 'num' as const, label, opt })
const en = (label: string, ids: [string, string][], opt = false) => ({ k: { enum: ids.map(([id, name]) => ({ id, name })) }, label, opt })

/** 값 구하기 (VALUE_n 에 넣는 것) */
export const GETTERS: FnDef[] = [
  { fn: 'getbuff', alias: ['bufcheck'], name: T('버프 수치'), args: [tgt(), { k: 'buff', label: T('버프') }, en(T('무엇'), [['stack', T('위력')], ['turn', T('횟수')], ['+', T('위력+횟수')], ['*', T('위력×횟수')]])] },
  { fn: 'gethp', alias: ['hpcheck'], name: T('체력'), args: [tgt(), en(T('무엇'), [['normal', T('남은 체력')], ['%', T('남은 %')], ['max', T('최대 체력')], ['missing', T('잃은 체력')], ['missing%', T('잃은 %')]])] },
  { fn: 'getsp', alias: ['mpcheck'], name: T('정신력'), args: [tgt()] },
  { fn: 'getround', alias: ['round'], name: T('지금 몇 턴째'), args: [] },
  { fn: 'getwave', alias: ['wave'], name: T('지금 웨이브'), args: [] },
  { fn: 'random', name: T('무작위 수'), args: [num(T('최소')), num(T('최대'))] },
  { fn: 'getdata', name: T('남겨 둔 표시 읽기'), args: [tgt(), num(T('표시 번호'))], tip: T('[표시 남기기] 로 같은 번호에 적어 둔 값 (전투 내내 유지)') },
  { fn: 'areallies', name: T('둘이 같은 편이면 1'), args: [tgt(T('하나')), tgt(T('다른 하나'))], tip: T('아군끼리면 1, 적이면 0') },
  { fn: 'getcurrentpower', name: T('지금 스킬 위력'), args: [tgt(), en(T('무엇'), [['coin', T('코인 위력')], ['clash', T('합 위력')]], true)] },
  { fn: 'getresonance', alias: ['resonance'], name: T('공명 수'), args: [{ k: 'sin', label: T('죄악') }] },
  { fn: 'getspeed', alias: ['speedcheck'], name: T('속도'), args: [tgt()] },
  { fn: 'getshield', name: T('보호막'), args: [tgt()] },
  { fn: 'getdeadallies', alias: ['deadallies'], name: T('죽은 아군 수'), args: [tgt()] },
  { fn: 'getactivations', alias: ['activations'], name: T('이 스크립트가 발동한 횟수'), args: [] },
  { fn: 'coinstate', name: T('이 코인 (앞면 1 · 뒷면 0)'), args: [] },
  { fn: 'iscrit', name: T('치명타면 1'), args: [] },
  { fn: 'getcoincount', name: T('코인 수'), args: [en(T('누구'), [['Self', T('자신')], ['Target', T('대상')]]), en(T('무엇'), [['cur', T('지금')], ['og', T('처음')]])] },
  { fn: 'getskillid', name: T('쓰는 스킬 ID'), args: [] },
  { fn: 'haspassive', name: T('패시브가 있으면 1'), args: [tgt(), num(T('패시브 ID'))] },
  { fn: 'getunitstate', alias: ['unitstate'], name: T('상태 (죽음 0 · 삶 1 · 흐트러짐 2)'), args: [tgt()] },
  { fn: 'getid', name: T('유닛 ID'), args: [tgt()] },
  { fn: 'getdmg', name: T('이번 피해량'), args: [] },
  { fn: 'math', name: T('계산'), args: [{ k: 'text', label: T('식 (+ - * %=나누기)') }] },
]

/** 결과 (하기) */
export const ACTIONS: FnDef[] = [
  { fn: 'buff', alias: ['buf'], name: T('버프 주기'), args: [tgt(), { k: 'buff', label: T('버프') }, num(T('위력')), num(T('횟수')), num(T('몇 턴 뒤')), en(T('방식'), [['use', T('소모')]], true)], tip: T('위력·횟수를 음수로 넣으면 그만큼 없애요') },
  { fn: 'healhp', name: T('체력 회복'), args: [tgt(), { k: 'text', label: T('양 (20% 처럼 % 도 됨)') }], tip: T('음수면 체력을 잃어요') },
  { fn: 'healsp', alias: ['mpdmg'], name: T('정신력 회복'), args: [tgt(), num(T('양'))], tip: T('음수면 정신력 피해') },
  { fn: 'shield', name: T('보호막 얻기'), args: [tgt(), { k: 'text', label: T('양 (20% 처럼 % 도 됨)') }, en(T('유지'), [['perm', T('턴이 끝나도 유지')]], true)] },
  { fn: 'scale', name: T('코인 위력 +'), args: [num(T('양'))] },
  { fn: 'base', name: T('기본 위력 +'), args: [num(T('양'))] },
  { fn: 'final', name: T('최종 위력 +'), args: [num(T('양'))] },
  { fn: 'clash', name: T('합 위력 +'), args: [num(T('양'))] },
  { fn: 'dmgadd', name: T('피해량 +'), args: [num(T('양'))] },
  { fn: 'dmgmult', name: T('피해량 % +'), args: [num(T('%'))] },
  { fn: 'headschance', name: T('앞면 확률 +'), args: [num(T('%'))] },
  {
    fn: 'bonusdmg',
    name: T('추가 피해'),
    args: [tgt(), num(T('양')), en(T('공격 유형'), [['-1', T('고정')], ['0', T('참격')], ['1', T('관통')], ['2', T('타격')]]), en(T('죄악'), [['-1', T('고정')], ['0', T('분노')], ['1', T('색욕')], ['2', T('나태')], ['3', T('탐식')], ['4', T('우울')], ['5', T('오만')], ['6', T('질투')]])],
  },
  { fn: 'breakdmg', name: T('흐트러짐 게이지 깎기'), args: [tgt(), num(T('양'))] },
  { fn: 'break', name: T('바로 흐트러뜨리기'), args: [tgt()] },
  { fn: 'burst', alias: ['explosion'], name: T('진동 폭발'), args: [tgt(), num(T('번'))] },
  { fn: 'setdata', name: T('표시 남기기'), args: [tgt(T('누구에게')), num(T('표시 번호')), num(T('값'))], tip: T('전투 내내 남는 메모. [남겨 둔 표시 읽기] 로 같은 번호를 읽어요. 번호는 다른 모드와 겹치지 않게 (예: 스킬 ID)') },
  { fn: 'assistdefense', name: T('원호 방어'), args: [tgt(T('막아 주는 쪽')), tgt(T('보호받는 쪽')), { k: 'skill', label: T('막을 때 쓸 스킬') }] },
  { fn: 'battledialogline', name: T('전투 대사 띄우기'), args: [tgt(T('누가')), { k: 'text', label: T('대사 (밑줄 = 띄어쓰기)') }] },
  { fn: 'changemotion', name: T('모션 바꾸기'), args: [{ k: 'text', label: T('모션 (S1 …)') }, num(T('번째'), true)] },
  { fn: 'skillslotreplace', name: T('슬롯의 스킬 바꾸기'), args: [{ k: 'text', label: T('슬롯 (All 또는 0부터)') }, { k: 'skill', label: T('원래 스킬') }, { k: 'skill', label: T('바꿀 스킬') }], tip: T('패시브에서 때=슬롯 정해진 뒤 로') },
  { fn: 'changeskill', name: T('이번 스킬을 바꾸기'), args: [{ k: 'skill', label: T('스킬') }] },
  { fn: 'insertskill', name: T('슬롯에 스킬 끼워 넣기'), args: [{ k: 'skill', label: T('스킬') }, en(T('자리'), [['top', T('위')], ['bottom', T('아래')]])] },
  { fn: 'skillsend', name: T('추가 공격'), args: [tgt(T('누가')), tgt(T('누구에게')), { k: 'skill', label: T('스킬') }] },
  { fn: 'playcustomsound', name: T('소리 틀기'), args: [{ k: 'text', label: T('소리 이름') }, num(T('음량'), true)] },
  { fn: 'stack', name: T('이 버프 위력 +'), args: [num(T('양'))], only: 'buff' },
  { fn: 'turn', name: T('이 버프 횟수 +'), args: [num(T('양'))], only: 'buff' },
  { fn: 'log', name: T('로그 남기기'), args: [{ k: 'text', label: T('글') }, { k: 'text', label: T('값'), opt: true }] },
]

export function fnDef(list: FnDef[], fn: string): FnDef | undefined {
  const f = fn.toLowerCase()
  return list.find((d) => d.fn === f || d.alias?.includes(f))
}

export const TIMINGS: { id: string; name: string }[] = [
  { id: 'RoundStart', name: T('턴 시작') },
  { id: 'AfterSlots', name: T('슬롯 정해진 뒤 (턴 시작)') },
  { id: 'EncounterStart', name: T('전투 들어갈 때 한 번') },
  { id: 'StartBattle', name: T('합·공격 시작 (전투 시작)') },
  { id: 'EndBattle', name: T('턴 끝') },
  { id: 'BeforeUse', name: T('사용 직전') },
  { id: 'WhenUse', name: T('사용 시') },
  { id: 'BeforeAttack', name: T('공격 전') },
  { id: 'StartDuel', name: T('합 시작') },
  { id: 'WinDuel', name: T('합 승리') },
  { id: 'DefeatDuel', name: T('합 패배') },
  { id: 'WinParrying', name: T('코인 합 이길 때마다') },
  { id: 'DefeatParrying', name: T('코인 합 질 때마다') },
  { id: 'OnCoinToss', name: T('코인 던질 때마다') },
  { id: 'OnSucceedAttack', name: T('적중 시') },
  { id: 'OSA', name: T('적중 시') },
  { id: 'OnCoinAfterAttack', name: T('코인 공격 끝날 때마다') },
  { id: 'EndSkill', name: T('공격 끝') },
  { id: 'StartBehaviour', name: T('공격 직전 (행동 시작)') },
  { id: 'EndBehaviour', name: T('공격 후 (행동 끝)') },
  { id: 'BeforeSA', name: T('적중 직전') },
  { id: 'BSA', name: T('적중 직전') },
  { id: 'DuelClash', name: T('합 코인 겨룰 때마다') },
  { id: 'AfterDuelClash', name: T('합 한 번 끝날 때 (VALUE_9: 이김 1 · 짐 -1)') },
  { id: 'EnemyKill', name: T('처치 시') },
  { id: 'WhenHit', name: T('맞을 때') },
  { id: 'OnSucceedEvade', name: T('회피 성공') },
  { id: 'OnDefeatEvade', name: T('회피 실패') },
  { id: 'OnDie', name: T('자신이 죽을 때') },
  { id: 'OnOtherDie', name: T('다른 유닛이 죽을 때') },
  { id: 'OnBreak', name: T('자신이 흐트러질 때') },
  { id: 'OnDiscard', name: T('스킬이 버려질 때') },
  { id: 'OnGainBuff', name: T('버프를 얻을 때') },
  { id: 'FakePower', name: T('위력 예측 (화면 표시용)') },
  { id: 'OnVisualUse', name: T('연출 시작 (소리·외형)') },
  { id: 'SpecialAction', name: T('초상화 Ctrl+클릭') },
]

export const MODES = [
  { id: '', name: T('모두 (기본)') },
  { id: 'AND', name: T('모두') },
  { id: 'OR', name: T('하나라도') },
  { id: 'XOR', name: T('하나만') },
]

export const MODULAR_TARGETS = ['Self', 'Target', 'MainTarget', 'EveryTarget', 'All', 'SelfCore', 'TargetCore', 'Killer', 'Victim', 'adjLeft', 'adjRight', 'AllyExceptSelf', 'Enemy', 'LowestHPRatioAlly1', 'RandomEnemy1']
export const TARGET_NAMES: Record<string, string> = {
  Self: T('자신'),
  Target: T('대상'),
  MainTarget: T('주 대상'),
  EveryTarget: T('모든 대상'),
  All: T('모든 유닛'),
  SelfCore: T('자신 (본체)'),
  TargetCore: T('대상 (본체)'),
  Killer: T('처치한 쪽'),
  Victim: T('당한 쪽'),
  adjLeft: T('왼쪽 이웃'),
  adjRight: T('오른쪽 이웃'),
  AllyExceptSelf: T('자신 뺀 아군'),
  Enemy: T('적 전부'),
  LowestHPRatioAlly1: T('체력 비율 가장 낮은 아군 1'),
  RandomEnemy1: T('무작위 적 1'),
}

export const SIN_IDS = ['CRIMSON', 'SCARLET', 'AMBER', 'SHAMROCK', 'AZURE', 'INDIGO', 'VIOLET']

/** 새 단계 (블록 팔레트에서) */
export function newStep(kind: 'value' | 'if' | 'do' | 'flag', used: number[] = []): Step {
  if (kind === 'value') {
    let i = 0
    while (used.includes(i) && i < 9) i++
    return { t: 'value', i, expr: 'getbuff(Self,Sinking,stack)' }
  }
  if (kind === 'if') return { t: 'if', kw: 'IF', mode: '', conds: [`VALUE_${Math.max(0, used[used.length - 1] ?? 0)}>0`], acts: ['buff(Self,Charge,1,0,0)'] }
  if (kind === 'flag') return { t: 'flag', v: 'RESETWHENUSE' }
  return { t: 'do', acts: ['buff(Target,Sinking,1,0,0)'] }
}

export function blankCall(d: FnDef): string {
  const dflt = (k: ArgKind) => (k === 'target' ? 'Self' : k === 'buff' ? 'Sinking' : k === 'num' ? '1' : k === 'skill' ? '0' : k === 'sin' ? 'CRIMSON' : typeof k === 'object' ? k.enum[0].id : '')
  const args = d.args.filter((a) => !a.opt).map((a) => dflt(a.k))
  if (d.fn === 'buff') args[3] = '0'
  if (d.fn === 'buff') args[4] = '0'
  return args.length ? `${d.fn}(${args.join(',')})` : d.fn
}

/** 자주 쓰는 묶음: 끌어다 놓으면 Modular 블록 하나로 들어간다 (숫자 · 버프는 넣은 뒤 고침) */
export const RECIPES: { name: string; where: 'coin' | 'skill'; script: string }[] = [
  { name: T('자신 체력이 50% 이하면 기본 위력 +2'), where: 'skill', script: 'Modular/TIMING:WhenUse/VALUE_0:gethp(Self,%)/IF(VALUE_0<51):base(2)' },
  { name: T('대상의 침잠이 5 이상이면 코인 위력 +1'), where: 'skill', script: 'Modular/TIMING:WhenUse/VALUE_0:getbuff(Target,Sinking,stack)/IF(VALUE_0>4):scale(1)' },
  { name: T('합에서 이기면 자신에게 호흡 2'), where: 'skill', script: 'Modular/TIMING:WinDuel/buff(Self,Breath,2,0,0)' },
  { name: T('3턴째부터 최종 위력 +2'), where: 'skill', script: 'Modular/TIMING:WhenUse/VALUE_0:getround/IF(VALUE_0>2):final(2)' },
  { name: T('적중하면 대상 침잠만큼 추가 피해'), where: 'coin', script: 'Modular/TIMING:OnSucceedAttack/VALUE_0:getbuff(Target,Sinking,stack)/bonusdmg(Target,VALUE_0,-1,-1)' },
  { name: T('치명타로 적중하면 진동 폭발'), where: 'coin', script: 'Modular/TIMING:OnSucceedAttack/VALUE_0:iscrit/IF(VALUE_0>0):burst(Target,1)' },
  { name: T('스킬을 쓰면 표시 1000 에 1 남기기'), where: 'skill', script: 'Modular/TIMING:WhenUse/setdata(Self,1000,1)' },
  { name: T('턴 끝에 표시 1000 지우기'), where: 'skill', script: 'Modular/TIMING:EndBattle/setdata(Self,1000,0)' },
]
