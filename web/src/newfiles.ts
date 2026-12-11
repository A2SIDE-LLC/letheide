// [+ 새로 만들기] 메뉴와 튜토리얼이 같이 쓰는 새 파일 틀.
// 쉬운 모드가 바로 열 수 있는 최소 모양만 넣는다 (나머지는 블록 화면의 [+ …] 로 채움).
import { T } from './i18n'

export type NewKind = 'skill' | 'personality' | 'passive' | 'buff' | 'dante-ability' | 'vfx' | 'flair' | 'map' | 'encounter' | 'chapter'

export interface NewItem {
  kind: NewKind
  name: string
  hint: string
  /** 이름을 물을 때 안내 · 기본값 (없으면 모드 이름을 씀) */
  ask?: { label: string; initial: string }
  /** 캐릭터 폴더(motion_appearances/<이름>, custom_motions/<ID>) 안에 만드는 것 */
  inCharacter?: boolean
}

export const NEW_ITEMS: NewItem[] = [
  { kind: 'skill', name: T('스킬 파일'), hint: T('스킬 카드를 블록으로') },
  { kind: 'personality', name: T('인격 파일'), hint: T('체력·속도·스킬 배치') },
  { kind: 'passive', name: T('패시브 파일'), hint: T('발동 조건 + 효과 스크립트') },
  { kind: 'buff', name: T('버프 파일'), hint: T('새 상태 효과') },
  { kind: 'dante-ability', name: T('빛의 묘목 파일'), hint: T('단테 능력') },
  { kind: 'vfx', name: T('이펙트 소품 (CharacterVFX.json)'), hint: T('스킬 중 띄우는 그림·파티클'), inCharacter: true },
  { kind: 'flair', name: T('스킬 연출 (flair.json)'), hint: T('빛·잔상·번쩍·멈춤'), inCharacter: true },
  { kind: 'map', name: T('맵'), hint: T('벽·바닥 그림으로 전투 배경'), ask: { label: T('맵 폴더 이름 (영문)'), initial: 'mymap' } },
  { kind: 'encounter', name: T('전투 (인카운터)'), hint: T('적·웨이브·맵·음악'), ask: { label: T('스테이지 ID (숫자, 다른 모드와 겹치지 않게)'), initial: '90001' } },
  { kind: 'chapter', name: T('챕터'), hint: T('스토리와 전투를 차례로'), ask: { label: T('챕터 ID (영문)'), initial: 'MY_CHAPTER' } },
]

const DATA_FOLDER: Partial<Record<NewKind, string>> = { skill: 'skill', personality: 'personality', passive: 'passive', buff: 'buff', 'dante-ability': 'dante-ability' }

const j = (v: unknown) => JSON.stringify(v, null, 2) + '\n'

/** 만들 파일들 (첫 번째가 열 파일). charRoot = 캐릭터 폴더, name = 물어본 이름 */
export function newFiles(mod: string, kind: NewKind, name: string, charRoot?: string): { path: string; body: string }[] {
  const folder = DATA_FOLDER[kind]
  if (folder) return [{ path: `${mod}/custom_limbus_data/${folder}/${name}.json`, body: j({ list: [] }) }]
  switch (kind) {
    case 'vfx':
      return [{ path: `${charRoot}/CharacterVFX.json`, body: j({ props: [] }) }]
    case 'flair':
      return [{ path: `${charRoot}/flair.json`, body: j({ glow: { color: '#8c99ff', alpha: 0.6, width: 0.035 }, cues: [] }) }]
    case 'map':
      return [{ path: `${mod}/custom_maps/${name}/map.json`, body: j({ Name: `!custom_${name}`, Walls: [], Floors: [] }) }]
    case 'chapter':
      return [
        { path: `${mod}/custom_chapters/${name}/chapter.json`, body: j({ nodes: [] }) },
        { path: `${mod}/custom_chapters/${name}/meta.json`, body: j({ id: name, title: name }) },
      ]
    case 'encounter': {
      const id = /^\d+$/.test(name) ? Number(name) : 90001
      return [
        {
          path: `${mod}/custom_encounters/${name}/encounter.json`,
          body: j({
            id,
            stageType: 'Normal',
            stageLevel: 40,
            recommendedLevel: 40,
            turnLimit: 99,
            participantInfo: { max: 5, min: 1, mustIncludeIdList: [] },
            stageScriptList: ['Normal'],
            story: { enter: [], exit: [], others: [] },
            rewardList: [{ num: 1, prob: 1, rewardId: 1, type: 'EXP' }],
            waveList: [
              {
                allyPositionID: 1,
                enemyPositionID: 2,
                battleMapInfo: { mapName: '', mapSize: -1.0 },
                bgmList: ['Battle_Cp1_Ally_2', 'Battle_Cp1_Enemy_2'],
                unitList: [],
                subUnitList: [],
                supportUnitList: [],
                assistantUnitList: [],
              },
            ],
          }),
        },
      ]
    }
  }
  return []
}

/** 모드 안의 캐릭터 폴더들 (motion_appearances/<이름>, custom_motions/<ID>) */
export function characterRoots(mod: string, files: string[]): string[] {
  const out = new Set<string>()
  for (const f of files) {
    const m = f.match(new RegExp(`^${mod.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/(motion_appearances|custom_motions)/[^/]+`))
    if (m) out.add(m[0])
  }
  return [...out]
}
