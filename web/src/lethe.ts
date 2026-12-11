import { T, lang } from './i18n'
import type { Entry, Index } from './api'

export const KIND_LABEL: Record<string, string> = {
  personality: T('인격'),
  skill: T('스킬'),
  passive: T('패시브'),
  buff: T('버프'),
  ego: 'E.G.O',
  enemy: T('적'),
  abnormality: T('환상체'),
  boss: T('보스'),
  assistant: T('어시스트'),
  appearance: T('외형'),
  egogift: T('에고기프트'),
  character: T('수감자'),
  keyword: T('키워드'),
  script: T('스크립트'),
  motion: T('모션'),
  ppassive: T('인격 패시브 배치'),
}

// 덤프 종류 → custom_limbus_data 폴더
export const KIND_FOLDER: Record<string, string> = {
  personality: 'personality',
  skill: 'skill',
  passive: 'passive',
  buff: 'buff',
  ego: 'ego',
  enemy: 'enemy',
  abnormality: 'abnormality-unit',
  egogift: 'ego-gift',
  ppassive: 'personality-passive',
}

// 모드 폴더 이름 설명
export const FOLDER_HINT: Record<string, string> = {
  custom_limbus_data: T('게임 데이터'),
  custom_limbus_locale: T('텍스트'),
  custom_motions: T('모션 덮어쓰기'),
  motion_appearances: T('새 외형'),
  custom_buffs: T('버프 아이콘·설정'),
  custom_sprites: T('스프라이트'),
  custom_sounds: T('사운드'),
  custom_stories: T('스토리'),
  custom_chapters: T('챕터'),
  custom_appearance: T('외형 번들'),
  custom_assistant: T('어시스턴트'),
  custom_unit_keywords: T('유닛 키워드'),
  custom_panics: T('패닉'),
  custom_sepira: T('세피라'),
  custom_encounters: T('전투'),
  custom_battle_events: T('전투 중 이벤트'),
  'dante-ability': T('빛의 묘목'),
  custom_maps: T('맵'),
  custom_stage: T('스테이지'),
  modular_lua: T('Lua 스크립트'),
  personality: T('인격'),
  skill: T('스킬'),
  passive: T('패시브'),
  buff: T('버프'),
  ego: 'E.G.O',
  enemy: T('적'),
  'abnormality-unit': T('환상체'),
  'personality-passive': T('인격 패시브 배치'),
  motions: T('스프라이트 모션'),
  KR: T('한국어'),
  EN: T('영어'),
  JP: T('일본어'),
}

/** 사이트 언어에 맞는 이름 (그 언어 이름이 없으면 덤프의 한국어 이름) */
export function shownName(e?: Entry): string {
  return e?.names?.[lang] || e?.name || ''
}

export class Lookup {
  ix: Index
  byKind = new Map<string, Map<string, Entry>>()
  constructor(ix: Index) {
    this.ix = ix
    for (const [k, es] of Object.entries(ix.kinds)) {
      const m = new Map<string, Entry>()
      for (const e of es) m.set(e.id, e)
      this.byKind.set(k, m)
    }
  }
  kindOfKey(key: string): string | undefined {
    if (this.ix.keyKind[key]) return this.ix.keyKind[key]
    // 흔한 이름 규칙으로 추정
    const k = key.toLowerCase()
    if (k.includes('skill') && k.includes('id')) return 'skill'
    if (k.includes('passive')) return 'passive'
    if (k.includes('buff') && (k.includes('keyword') || k.includes('id'))) return 'buff'
    if (k.includes('personality')) return 'personality'
    return undefined
  }
  get(kind: string, id: string): Entry | undefined {
    return this.byKind.get(kind)?.get(id)
  }
  /** 키를 보고 찾고, 모르면 모든 종류에서 찾는다 */
  resolve(key: string, id: string): { kind: string; entry: Entry } | undefined {
    const k = this.kindOfKey(key)
    if (k) {
      const e = this.get(k, id)
      if (e) return { kind: k, entry: e }
      return undefined
    }
    if (key !== 'id') return undefined
    return undefined
  }
  findAny(id: string): { kind: string; entry: Entry }[] {
    const out: { kind: string; entry: Entry }[] = []
    for (const [k, m] of this.byKind) {
      const e = m.get(id)
      if (e) out.push({ kind: k, entry: e })
    }
    return out
  }
  search(q: string, kind?: string, limit = 200): { kind: string; entry: Entry }[] {
    const s = q.trim().toLowerCase()
    const flat = (x: string) => x.replace(/\s+/g, '')
    // 낱말마다 이름이나 ID 어딘가에 들어 있으면 된다 ("검계살수 이상", "이상 검계")
    const words = s.split(/\s+/).filter(Boolean).map(flat)
    const out: { kind: string; entry: Entry; score: number }[] = []
    for (const [k, m] of this.byKind) {
      if (kind ? k !== kind : k === 'boss') continue // 보스는 적 · 환상체에도 있다
      for (const e of m.values()) {
        if (!s) {
          out.push({ kind: k, entry: e, score: 0 })
          continue
        }
        const id = e.id.toLowerCase()
        const name = (e.name || '').toLowerCase()
        const alt = e.names ? Object.values(e.names).join(' ').toLowerCase() : ''
        let score = -1
        if (id === s) score = 100
        else if (id.startsWith(s)) score = 60
        else if (name === s) score = 90
        else if (name.includes(s)) score = 50
        else if (alt.includes(s)) score = 45 // 다른 언어 이름
        else if (id.includes(s)) score = 40
        else if ((e.desc || '').toLowerCase().includes(s)) score = 10
        else if (words.length && words.every((w) => (id + flat(name) + flat(alt)).includes(w))) score = 30 // 띄어쓰기 · 순서 무시
        // 외형은 이름을 빌려 온 것이라 실제 유닛보다 뒤로
        if (score >= 0) out.push({ kind: k, entry: e, score: k === 'appearance' ? score - 5 : score })
      }
      if (!s && out.length > limit) break
    }
    out.sort((a, b) => b.score - a.score)
    return out.slice(0, limit)
  }
}

/** 게임 서식 태그([Burn], <color>)를 읽기 좋게 */
export function cleanDesc(s?: string): string {
  if (!s) return ''
  return s
    .replace(/<\/?[^>]+>/g, '')
    .replace(/\r/g, '')
    .trim()
}

/** mods 기준 경로에서 "모드 이름" 과 그 아래 경로 */
export function splitModPath(p: string): { mod: string; rest: string } {
  const i = p.indexOf('/')
  if (i < 0) return { mod: p, rest: '' }
  return { mod: p.slice(0, i), rest: p.slice(i + 1) }
}

/** 이 파일이 원작 데이터의 어느 폴더와 짝인지 */
export function dataFolderOf(path: string): string | undefined {
  const parts = path.split('/')
  let i = parts.indexOf('custom_limbus_data')
  if (i < 0) i = parts.indexOf('limbus_data')
  if (i >= 0 && i + 2 < parts.length) return parts[i + 1]
  return undefined
}

export function localeFileOf(path: string): { lang: string; file: string } | undefined {
  const parts = path.split('/')
  let i = parts.indexOf('custom_limbus_locale')
  if (i < 0) i = parts.indexOf('limbus_locale')
  if (i >= 0 && i + 2 < parts.length) return { lang: parts[i + 1], file: parts[parts.length - 1].replace(/\.json$/, '') }
  return undefined
}

export const MOTION_NAMES = [
  'Idle', 'Default', 'Move', 'Attack', 'Damaged', 'Damaged_2', 'Damaged_3',
  'Guard', 'Evade', 'Dead', 'Break', 'Reload', 'Retire', 'Retreat', 'UnRetreat',
  'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10', 'S11', 'S12',
  'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20', 'S21',
  'Special1', 'Special2', 'Special3',
  'Parrying', 'Parrying_Range', 'Parrying_Lose',
  'Duel_Ready', 'Duel_Win', 'Duel_Lose', 'Duel_Ready_Actor', 'Duel_Ready_Target',
  'Duel_Compation', 'Empty',
]

/** custom_motions/<id>/ 또는 motion_appearances/<name>/ 이면 캐릭터 폴더 경로 */
export function characterRootOf(path: string): string | undefined {
  const parts = path.split('/')
  for (const marker of ['custom_motions', 'motion_appearances']) {
    const i = parts.indexOf(marker)
    if (i >= 0 && i + 1 < parts.length) {
      const name = parts[i + 1]
      if (/^(DASHBOARD|CUSTOMSCREEN|MOTIONBUFF_)/.test(name)) return undefined
      return parts.slice(0, i + 2).join('/')
    }
  }
  return undefined
}
