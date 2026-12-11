// 튜토리얼: 'Tutorial' 모드 하나를 처음부터 같이 만들면서 IDE 의 모든 기능을 단계별로 알려 준다.
// 단계마다 해 볼 곳을 노랗게 깜빡이고(data-tut 또는 CSS 선택자), 모드 파일을 2.5초마다 훑어 다 했는지 스스로 알아챈다.
// 알아챌 수 없는 단계는 [다 했어요]. 진행은 모드별로 localStorage 에 남는다.
import { T } from './i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type FileNode } from './api'
import { parseLoose } from './importer'
import { newFiles, type NewKind } from './newfiles'

type O = Record<string, unknown>

export interface TutCtx {
  mod: string
  hosted: boolean
  /** 지금 열린 탭 경로 */
  active: string
  /** 새 Tutorial-N 모드를 만들어 처음부터 */
  restart: () => void
  hasDump: boolean
  openFile: (p: string) => void
  search: (q: string) => void
  createNew: (k: NewKind) => void
  newCharacter: () => void
  openMotion: (root: string) => void
  openTool: (k: 'story' | 'voice') => void
  validate: () => void
  showTest: () => void
  showAccount: () => void
  refresh: () => void
}

/** 다 했는지 보는 재료: 모드 안 모든 파일 경로 + JSON 읽기 */
interface Seen {
  mod: string
  files: string[]
  json: (p: string) => Promise<O | null>
  /** 처음 본 값을 기억해 두고, 지금 값이 그것과 다르면 true (원작에서 복제한 걸 고쳤는지) */
  changed: (key: string, v: string) => boolean
  hasDump: boolean
  linked: boolean
}

interface Step {
  id: string
  title: string
  body: string
  /** 노랗게 깜빡일 곳(전부): data-tut 이름 · CSS 선택자 · '@글자'(그 글자인 버튼·탭) · '@lbl:글자'(그 이름표 칸) */
  point?: string[]
  /** 이 단계 화면 = 지금 탭 경로(모드 기준). 안 맞으면 point 대신 open 과 [act] 버튼을 깜빡인다 */
  file?: RegExp
  open?: string[]
  act?: { label: string; run: (c: TutCtx, s: Seen) => void | Promise<void> }
  /** 두 번째 도우미 버튼 */
  act2?: { label: string; run: (c: TutCtx, s: Seen) => void | Promise<void> }
  done?: (s: Seen) => boolean | Promise<boolean>
  /** [선택] — 건너뛰어도 되는 단계 */
  optional?: boolean
  /** [act] 버튼을 누르면 완료 */
  doneOnAct?: boolean
  /** 화면을 보고 아는 완료 (0.7초마다) */
  doneSee?: () => boolean
  /** 사이트에서만(게임 적용·테스트·연결 프로그램) / 내 PC 에서만 */
  only?: 'hosted' | 'local'
}
interface Chapter {
  title: string
  steps: Step[]
}

const find = (s: Seen, re: RegExp) => s.files.find((f) => re.test(f.slice(s.mod.length + 1)))
const has = (s: Seen, re: RegExp) => !!find(s, re)
const arr = (v: unknown): O[] => (Array.isArray(v) ? (v as O[]) : [])
const charRoot = (s: Seen) => {
  const f = find(s, /^(motion_appearances|custom_motions)\/[^/]+\//)
  return f?.split('/').slice(0, 3).join('/')
}
const openChar = (c: TutCtx, s: Seen) => {
  const root = charRoot(s)
  if (root) c.openMotion(root)
  else c.newCharacter()
}
/** 이미 있으면 열고, 없으면 [+ 새로 만들기] 와 같은 길로 만든다 */
const openOr = (re: RegExp, kind?: NewKind) => (c: TutCtx, s: Seen) => {
  const f = find(s, re)
  if (f) c.openFile(f)
  else if (kind) c.createNew(kind)
}
const openData = (folder: NewKind | 'personality-passive') => openOr(new RegExp(`^custom_limbus_data/${folder}/[^/]+\\.json$`), folder === 'personality-passive' ? undefined : folder)

/** 연습용 그림: 원작 캐릭터가 아닌 단순한 마네킹 실루엣(팔 각도만 바뀜) */
async function mannequin(frame: number, n: number, pose: 'idle' | 'swing'): Promise<Blob> {
  const c = document.createElement('canvas')
  c.width = 200
  c.height = 400
  const g = c.getContext('2d')!
  const t = frame / n
  const bob = pose === 'idle' ? Math.sin(t * Math.PI * 2) * 4 : 0
  g.fillStyle = '#2b2233'
  g.strokeStyle = '#b794ff'
  g.lineWidth = 3
  const part = (f: () => void) => {
    g.beginPath()
    f()
    g.fill()
    g.stroke()
  }
  part(() => g.arc(100, 70 + bob, 26, 0, Math.PI * 2)) // 머리
  part(() => g.rect(78, 100 + bob, 44, 120)) // 몸
  part(() => g.rect(80, 220, 16, 150)) // 다리
  part(() => g.rect(104, 220, 16, 150))
  // 팔: 휘두르기는 위에서 아래로, 서 있기는 살짝 흔들
  const a = pose === 'swing' ? -2.2 + t * 2.8 : 0.15 + Math.sin(t * Math.PI * 2) * 0.08
  g.save()
  g.translate(118, 110 + bob)
  g.rotate(a)
  part(() => g.rect(0, -7, 80, 14))
  if (pose === 'swing') {
    g.fillStyle = '#e8e0f0'
    part(() => g.rect(78, -4, 70, 8)) // 막대(칼 대신)
  }
  g.restore()
  return new Promise((ok) => c.toBlob((b) => ok(b!), 'image/png'))
}

/** 연습용 소품: 커졌다 작아지는 별빛 */
async function spark(frame: number, n: number): Promise<Blob> {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  const r = 20 + 30 * Math.sin(((frame + 0.5) / n) * Math.PI)
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, r)
  gr.addColorStop(0, 'rgba(255,250,235,1)')
  gr.addColorStop(0.4, 'rgba(183,148,255,0.8)')
  gr.addColorStop(1, 'rgba(183,148,255,0)')
  g.fillStyle = gr
  g.fillRect(0, 0, 128, 128)
  return new Promise((ok) => c.toBlob((b) => ok(b!), 'image/png'))
}

/** 연습용 배경: 그라데이션 벽 · 격자 바닥 */
async function backdrop(kind: 'wall' | 'floor'): Promise<Blob> {
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = kind === 'wall' ? 512 : 1024
  const g = c.getContext('2d')!
  const gr = g.createLinearGradient(0, 0, 0, c.height)
  gr.addColorStop(0, kind === 'wall' ? '#1b1530' : '#2a2238')
  gr.addColorStop(1, kind === 'wall' ? '#4a3a6a' : '#151020')
  g.fillStyle = gr
  g.fillRect(0, 0, c.width, c.height)
  g.strokeStyle = 'rgba(183,148,255,0.25)'
  for (let i = 0; i <= c.width; i += 64) {
    g.beginPath()
    g.moveTo(i, 0)
    g.lineTo(i, c.height)
    g.stroke()
  }
  if (kind === 'floor')
    for (let i = 0; i <= c.height; i += 64) {
      g.beginPath()
      g.moveTo(0, i)
      g.lineTo(c.width, i)
      g.stroke()
    }
  return new Promise((ok) => c.toBlob((b) => ok(b!), 'image/png'))
}

const SKILL = /^custom_limbus_data\/skill\/[^/]+\.json$/
const CHAR = /^(motion_appearances|custom_motions)\/[^/]+$/
const ENC = /^custom_encounters\/[^/]+\/encounter\.json$/
/** 모드 안 첫 파일의 JSON */
const first = async (s: Seen, re: RegExp) => {
  const f = find(s, re)
  return f ? s.json(f) : null
}
const firstSkill = async (s: Seen) => arr((await first(s, SKILL))?.list)[0]
const level0 = (sk?: O) => arr(sk?.skillData)[0]
/** 스킬 파일 전체의 효과 스크립트 이름 */
const scripts = (d: O | null) =>
  arr(d?.list).flatMap((sk) => arr(sk.skillData).flatMap((lv) => [...arr(lv.abilityScriptList), ...arr(lv.coinList).flatMap((c) => arr(c.abilityScriptList))]).map((a) => String(a.scriptName ?? '')))
const anySkill = async (s: Seen, test: (name: string) => boolean) => {
  for (const f of s.files.filter((f) => SKILL.test(f.slice(s.mod.length + 1)))) if (scripts(await s.json(f)).some(test)) return true
  return false
}

const CHAPTERS: Chapter[] = [
  {
    title: T('0장 · 준비'),
    steps: [
      {
        id: 'hello',
        title: T('이 튜토리얼에서 할 일'),
        body: T(
          'Lethe 는 림버스 컴퍼니에 내가 만든 인격·스킬·전투·이야기를 넣게 해 주는 모드 도구예요. 이 IDE 는 그 모드 파일을 쉽게 만드는 곳이고요.\n\n지금부터 Tutorial 모드 하나를 같이 만들어요. 해 볼 곳은 노랗게 깜빡이고, 다 하면 자동으로 [완료] 가 떠요. 자동으로 못 알아채는 단계는 [다 했어요] 를 누르세요.\n\n[선택] 이 붙은 단계는 건너뛰어도 돼요. 이 창은 위 노란 막대를 끌어서 옮길 수 있어요.',
        ),
      },
      {
        id: 'dump',
        only: 'hosted',
        title: T('게임 데이터 올리기'),
        point: ['account'],
        body: T(
          '원작 인격을 찾고 복제하려면 내 게임의 데이터(dumpedData)가 필요해요. 한 번만 하면 돼요.\n\n1. 게임을 켜고 메인 화면에서 0 키를 누르세요. 게임 폴더의 BepInEx/plugins/Lethe/dumpedData 에 파일이 생겨요.\n2. 그 dumpedData 폴더를 zip 으로 압축하세요.\n3. 아래 [계정 · MCP] 를 열고 [zip 올리기] 로 올리세요.\n\n5장의 연결 프로그램을 켜 두면 이걸 알아서 해 줘요.',
        ),
        act: { label: T('계정 · MCP 열기'), run: (c) => c.showAccount() },
        done: (s) => s.hasDump,
      },
      {
        id: 'dump-local',
        only: 'local',
        title: T('게임 데이터 만들기'),
        body: T('원작 인격을 찾고 복제하려면 게임 데이터(dumpedData)가 필요해요. 게임을 켜고 메인 화면에서 0 키를 누른 다음, 이 IDE 를 다시 켜세요. 한 번만 하면 돼요.'),
        done: (s) => s.hasDump,
      },
      {
        id: 'tour',
        title: T('화면 둘러보기'),
        point: ['.col.left'],
        body: T(
          '· 왼쪽: 내 모드 파일. 폴더 옆 회색 글씨가 그 폴더가 무엇인지 알려 줘요.\n· 가운데: 고치는 곳. 파일을 누르면 여기서 열려요.\n· 오른쪽: 사전. 원작 게임 데이터를 찾아보는 곳이에요.\n· 아래: 문제 목록. 실수가 있으면 여기 떠요.\n· 위 줄: 저장 · 검사 · [+ 새로 만들기] 같은 도구.',
        ),
      },
    ],
  },
  {
    title: T('1장 · 원작 인격 복제'),
    steps: [
      {
        id: 'find',
        title: T('사전에서 원작 인격 찾기'),
        point: ['.ref .q input'],
        body: T(
          '처음부터 만드는 것보다 비슷한 원작 인격을 복제해서 고치는 게 훨씬 쉬워요.\n\n오른쪽 사전에 이름이나 ID 를 넣으면 원작의 인격·스킬·버프·적을 찾아요. ID 는 게임이 쓰는 번호예요. 이상의 기본 인격은 10101 이에요.\n\n검색칸에 10101 을 넣고 목록 맨 위의 인격을 누르세요. [검색해 주기] 를 눌러도 돼요.',
        ),
        act: { label: T('검색해 주기'), run: (c) => c.search('10101') },
        doneOnAct: true,
        doneSee: () => [...document.querySelectorAll('.ref button')].some((b) => b.textContent?.trim() === T('인격 통째로')),
      },
      {
        id: 'clone',
        title: T('인격 통째로 가져오기'),
        point: ['@' + T('인격 통째로'), '.ref'],
        body: T(
          '사전 아래쪽 상세 칸의 [인격 통째로] 를 누르세요. 인격과 그 스킬·패시브·이름 글이 한 번에 내 모드로 들어와요.\n\n창이 뜨면 [새 인격으로] 를 고르고 [가져오기]. 새 번호를 받아서 원작 인격은 그대로 두고 새 인격을 하나 더 만들어요.',
        ),
        done: (s) => has(s, /^custom_limbus_data\/personality\/.+\.json$/) && has(s, SKILL),
      },
      {
        id: 'easy',
        title: T('쉬움 · 전문가'),
        point: ['.bk-switch'],
        file: /^custom_limbus_data\/personality\//,
        body: T(
          '가져온 인격 파일이 열렸어요. 지금 보이는 [쉬움] 화면은 칸을 고르고 숫자를 바꾸는 화면이에요. [전문가] 는 같은 내용을 글(JSON 이라는 설정 글)로 직접 고치는 화면이에요. 한쪽에서 고치면 다른 쪽에도 그대로 보여요.\n\n· 되돌리기: Ctrl+Z\n· 저장: Ctrl+S (위 [저장] 버튼이 밝으면 아직 저장 안 한 것)',
        ),
        act: { label: T('인격 파일 열기'), run: openData('personality') },
      },
      {
        id: 'title',
        title: T('이름 · 칭호 바꾸기'),
        point: ['.bk-card header', '@' + T('글 저장')],
        file: /^custom_limbus_data\/personality\//,
        body: T(
          '카드 맨 위 굵은 칸이 칭호, 옆 칸이 이름이에요. 칭호를 바꿔 보세요. Enter 로 두 줄로 써도 돼요.\n\n이름·칭호·소개 같은 글은 숫자와 따로 저장돼요. 고친 뒤 오른쪽 위 [글 저장] 을 누르세요. 체력·속도 같은 숫자는 Ctrl+S 로 저장해요.',
        ),
        act: { label: T('인격 파일 열기'), run: openData('personality') },
        done: async (s) => {
          const d = await first(s, /^custom_limbus_locale\/KR\/personalityList\/.+\.json$/)
          return !!d && Object.values(d).some((e) => typeof (e as O)?.title === 'string' && !/LCB/.test(String((e as O).title)))
        },
      },
    ],
  },
  {
    title: T('2장 · 스킬'),
    steps: [
      {
        id: 'skill-open',
        title: T('스킬 카드 보기'),
        point: ['.bk-pow'],
        file: /^custom_limbus_data\/skill\//,
        body: T(
          '스킬 파일에서는 스킬 하나가 카드 하나예요. 카드에는 죄악 속성(색), 공격 유형(참격·관통·타격), 기본 위력, 코인이 있어요. 오른쪽의 최대 위력은 바로 계산돼요.\n\n인격은 동기화(성장 단계)마다 스킬 수치가 다를 수 있어요. 처음엔 모든 단계를 같이 고쳐요.',
        ),
        act: { label: T('스킬 파일 열기'), run: openData('skill') },
        doneOnAct: true,
      },
      {
        id: 'skill-power',
        title: T('위력 올리기'),
        point: ['@lbl:' + T('기본 위력'), '.bk-coin .bk-coinhead .bk-num'],
        file: /^custom_limbus_data\/skill\//,
        body: T('첫 스킬의 [기본 위력] 숫자를 1 올리고, 그 아래 코인 칸의 숫자(코인 위력)도 1 올려 보세요. 숫자 칸을 누르고 위 화살표 키를 눌러도 돼요.\n\n코인 칸의 + − 는 코인이 앞면일 때 위력을 더할지 뺄지예요. 그대로 두세요.\n\n다 했으면 Ctrl+S 로 저장.'),
        act: { label: T('스킬 파일 열기'), run: openData('skill') },
        done: async (s) => {
          const lv = level0(await firstSkill(s))
          return !!lv && s.changed('skill-power', JSON.stringify([lv.defaultValue, arr(lv.coinList).map((c) => c.scale)]))
        },
      },
      {
        id: 'skill-effect',
        title: T('효과 블록 넣기'),
        point: ['.bk-palette', '.bk-coin'],
        file: /^custom_limbus_data\/skill\//,
        body: T(
          '왼쪽 블록 목록에서 "적중하면 버프 주기" 를 끌어서 첫 코인 칸에 놓으세요. 놓은 블록의 버프 칸에 Sinking(침잠)을 넣고 위력·횟수를 정한 뒤 Ctrl+S.\n\n· 블록을 빼려면 오른쪽 ×\n· 코인 위 [스킬 효과] 칸에 놓으면 스킬 전체에 걸려요',
        ),
        act: { label: T('스킬 파일 열기'), run: openData('skill') },
        done: async (s) => {
          const lv = level0(await firstSkill(s))
          return !!lv && s.changed('skill-effect', JSON.stringify([lv.abilityScriptList, arr(lv.coinList).map((c) => c.abilityScriptList)]))
        },
      },
      {
        id: 'skill-text',
        title: T('스킬 설명 글'),
        point: ['.bk-toolbar'],
        file: /^custom_limbus_(data|locale\/[^/]+)\/skill(List)?\//,
        body: T(
          '카드 아래 [설명 글 미리보기] 는 넣은 블록대로 만든 설명이에요. 위의 [설명 글은 블록대로 새로 쓰기] 를 켜고 [글 저장] 을 누르면 게임 속 스킬 설명이 바뀌어요.\n\n[스킬 글 파일 열기] 를 누르면 게임 툴팁 모양으로 미리 볼 수 있어요.',
        ),
        act: {
          label: T('스킬 글 파일 열기'),
          run: (c, s) => {
            const f = find(s, /^custom_limbus_locale\/KR\/skillList\/.+\.json$/)
            if (f) c.openFile(f)
          },
        },
        done: async (s) => s.changed('skill-text', JSON.stringify(await first(s, /^custom_limbus_locale\/KR\/skillList\/.+\.json$/))),
        doneSee: () => !!document.querySelector('.tt-pane'),
      },
      {
        id: 'modular',
        optional: true,
        title: T('직접 짜는 효과'),
        point: ['.bk-palette .k-mod'],
        file: /^custom_limbus_data\/skill\//,
        body: T(
          '원작에 없는 효과는 블록 목록 아래 [직접 짜기 (Modular)] 블록으로 만들어요. 문장처럼 짜요.\n\n· 때: 언제 (합에서 이기면, 턴 시작 …)\n· 만약: 조건 (예: 상대 침잠이 3 이상이면)\n· 하기: 무엇을 (버프 주기, 정신력 회복 …)\n\n처음엔 건너뛰어도 돼요.',
        ),
        act: { label: T('스킬 파일 열기'), run: openData('skill') },
        done: (s) => anySkill(s, (n) => n.startsWith('Modular/') && !/playcustomsound/.test(n)),
      },
    ],
  },
  {
    title: T('3장 · 버프 · 패시브'),
    steps: [
      {
        id: 'buff-file',
        title: T('버프 파일 만들기'),
        point: ['new'],
        body: T('버프는 침잠·화상 같은 상태 효과예요. 내 버프를 만들려면 먼저 버프 파일이 있어야 해요.\n\n위 [+ 새로 만들기] 를 누르고 [버프 파일] 을 고르세요.'),
        act: { label: T('열기 · 없으면 만들기'), run: openData('buff') },
        done: (s) => has(s, /^custom_limbus_data\/buff\/.+\.json$/),
      },
      {
        id: 'buff-new',
        title: T('새 버프 칸 만들기'),
        point: ['@' + T('+ 새 버프')],
        file: /^custom_limbus_data\/buff\//,
        body: T('[+ 새 버프] 를 누르면 버프 카드가 생겨요. 맨 왼쪽 칸이 버프 ID 예요. 영어로 알아보기 쉽게 바꿔 주세요 (예: MoonMark). 옆에는 게임에 보일 이름, 아래에는 설명을 써요.\n\nID·종류 같은 건 Ctrl+S, 이름·설명 글은 오른쪽 위 [글 저장] 으로 따로 저장해요. 둘 다 눌러 주세요.'),
        act: { label: T('버프 파일 열기'), run: openData('buff') },
        done: async (s) => arr((await first(s, /^custom_limbus_data\/buff\/.+\.json$/))?.list).length > 0,
      },
      {
        id: 'buff-effect',
        title: T('버프 효과 정하기'),
        point: ['.bk-card header', '@' + T('+ 효과')],
        file: /^custom_limbus_data\/buff\//,
        body: T('카드의 [종류] 는 숫자가 어떻게 줄어드는지(턴마다 · 쓸 때마다 …), [성질] 은 이로운지 해로운지예요.\n\n[+ 효과] 에서 "주는 피해량 +%" 같은 효과를 하나 고르고 Ctrl+S.'),
        act: { label: T('버프 파일 열기'), run: openData('buff') },
        done: async (s) => arr((await first(s, /^custom_limbus_data\/buff\/.+\.json$/))?.list).some((b) => arr(b.list).length > 0 || !!b.ability),
      },
      {
        id: 'buff-reg',
        title: T('버프 등록 · 글 저장'),
        point: ['@' + T('버프 ID 등록'), '@' + T('글 저장')],
        file: /^custom_limbus_data\/buff\//,
        body: T('게임은 새 버프 ID 를 따로 알려 줘야 알아요. 카드의 [버프 ID 등록] 을 누르면 등록 파일(custom_buffs 폴더)이 생겨요.\n\n이름·설명이 게임에 보이게 [글 저장] 도 눌러요.'),
        act: { label: T('버프 파일 열기'), run: openData('buff') },
        done: (s) => has(s, /^custom_buffs\/.+\.txt$/),
      },
      {
        id: 'passive',
        title: T('패시브 고치기'),
        point: ['@lbl:' + T('발동 조건')],
        file: /^custom_limbus_data\/passive\//,
        body: T('패시브는 전투 중 자동으로 걸리는 능력이에요. 패시브 파일에는 복제한 인격의 패시브가 들어 있어요.\n\n[발동 조건] 은 "이 죄악 자원이 몇 개 있으면" 같은 것이에요. 숫자를 하나 바꿔 보고 Ctrl+S.'),
        act: { label: T('패시브 파일 열기'), run: openData('passive') },
        done: async (s) => s.changed('passive', JSON.stringify(await first(s, /^custom_limbus_data\/passive\/.+\.json$/))),
      },
      {
        id: 'pp',
        title: T('인격에 패시브 달기'),
        point: ['.bk-card header'],
        file: /^custom_limbus_data\/personality-passive\//,
        body: T('이 파일은 인격마다 어떤 패시브를 달지 정해요. 전투 패시브와 서포트 패시브(편성에서 다른 인격을 돕는 것)가 있어요.\n\n칸에 패시브 이름이나 ID 를 쓰면 찾아 줘요. 하나 바꿔 보고 Ctrl+S.'),
        act: { label: T('배치 파일 열기'), run: openData('personality-passive') },
        done: async (s) => s.changed('pp', JSON.stringify(await first(s, /^custom_limbus_data\/personality-passive\/.+\.json$/))),
      },
    ],
  },
  {
    title: T('4장 · 검사 · 게임에서 확인'),
    steps: [
      {
        id: 'check',
        title: T('검사'),
        point: ['check'],
        body: T('위 [검사] 를 누르면 모드 전체를 훑어서 실수를 아래 문제 목록에 보여 줘요. 없는 ID, 등록 안 한 버프 같은 것이요.\n\n[고치기] 가 붙은 문제는 눌러서 바로 고칠 수 있어요. [참고] 는 고치지 않아도 되는 안내예요.'),
        act: { label: T('검사하기'), run: (c) => c.validate() },
        doneOnAct: true,
      },
      {
        id: 'link',
        only: 'hosted',
        title: T('연결 프로그램 켜기'),
        point: ['account'],
        body: T(
          '연결 프로그램은 사이트에서 만든 모드를 내 PC 게임에 넣어 주는 작은 프로그램이에요. 게임을 윈도우에서 하면 [윈도우용 받기] 를 고르세요.\n\n아래 [계정 · MCP] 에서 받아 실행하고, 처음 한 번 창에 보이는 MCP 주소를 붙여 넣으세요. 게임 폴더는 알아서 찾아요. 켜지면 위의 빨간 [연결 프로그램 꺼짐] 이 사라져요.',
        ),
        act: { label: T('계정 · MCP 열기'), run: (c) => c.showAccount() },
        done: (s) => s.linked,
      },
      {
        id: 'apply',
        only: 'hosted',
        title: T('게임에 적용'),
        point: ['apply'],
        body: T('[게임에 적용] 을 누르면 이 모드가 게임 안 Lethe/mods 폴더로 들어가요. 옆 ▾ 에서 [자동 반영] 을 켜면 저장할 때마다 바로 들어가요.\n\n게임 메인 화면에서 8 키를 누르면 다시 읽어요. 복제한 인격은 편성 화면에서 고를 수 있어요.'),
      },
      {
        id: 'local-apply',
        only: 'local',
        title: T('게임에서 보기'),
        body: T('내 PC 에서 쓸 때는 모드가 게임 Lethe/mods 폴더에 바로 저장돼요. 게임 메인 화면에서 8 키를 누르면 다시 읽어요. 복제한 인격은 편성 화면에서 고를 수 있어요.'),
      },
      {
        id: 'test',
        only: 'hosted',
        optional: true,
        title: T('게임 테스트'),
        point: ['test'],
        body: T(
          '[게임 테스트] 는 게임을 대신 조작해서 시험 전투를 해 줘요. 연결 프로그램이 켜져 있어야 해요.\n\n인격 ID(복제한 새 번호)와 라운드마다 쓸 스킬(S1 · S2 · S3)을 넣고 [시작]. 결과에 통과·실패, 실제로 쓴 스킬, 오류, 화면이 나와요.',
        ),
        act: { label: T('게임 테스트 열기'), run: (c) => c.showTest() },
      },
    ],
  },
  {
    title: T('5장 · 움직이는 그림 (모션)'),
    steps: [
      {
        id: 'char',
        title: T('새 외형 만들기'),
        point: ['new'],
        body: T('외형은 전투에서 보이는 캐릭터 그림이에요. 내 그림으로 움직이게 해 봐요.\n\n[+ 새로 만들기] → [새 외형]. 이름은 영어로 쓰고, Appearance 라는 단어는 넣으면 안 돼요. 만들면 모션 스튜디오가 열려요.'),
        act: { label: T('열기 · 없으면 만들기'), run: openChar },
        done: (s) => !!charRoot(s),
      },
      {
        id: 'frames',
        title: T('그림 넣기'),
        point: ['.stage'],
        file: CHAR,
        body: T(
          '가운데 무대에 PNG 그림을 끌어다 놓으면 지금 동작(처음엔 Idle = 서 있기)의 한 장면이 돼요. 여러 장을 넣으면 차례로 움직여요. 200×400 크기가 캐릭터 한 명이에요.\n\n그림이 아직 없으면 [연습용 그림 넣기] 로 단순한 사람 모양 그림을 넣어 보세요. 아래 [재생] 으로 움직임을 봐요.',
        ),
        act: {
          label: T('연습용 그림 넣기'),
          run: async (c, s) => {
            const root = charRoot(s)
            if (!root) return
            for (let i = 0; i < 4; i++) await api.write(`${root}/motions/Idle/idle_${i}.png`, await mannequin(i, 4, 'idle'))
            for (let i = 0; i < 6; i++) await api.write(`${root}/motions/S1/s1_${i}.png`, await mannequin(i, 6, 'swing'))
            c.refresh()
            c.openMotion(root)
          },
        },
        done: (s) => has(s, /^(motion_appearances|custom_motions)\/[^/]+\/motions\/Idle\/[^/]+\.png$/),
      },
      {
        id: 'timeline',
        title: T('스킬 동작 만들기'),
        point: ['.timeline', '@' + T('만들기'), '@' + T('+ 모션'), '@' + T('전투 미리보기')],
        file: CHAR,
        body: T(
          '모션 스튜디오 위쪽 탭 줄(Idle · S1 …)에서 S1 탭을 누르세요. S1·S2·S3 은 스킬 1·2·3 의 동작이에요(없으면 [+ 모션] 으로 만들어요). 그 다음 타임라인 아래 [만들기] 를 누르면 이 동작의 설정 파일이 생겨요.\n\n· [코인] 탭: 코인마다 언제 맞는지\n· 아래 줄들(동작·히트·줌·회전·흔들림): 빈 곳을 두 번 누르면 추가\n· [전투 미리보기]: 상대를 세워 놓고 보기\n\n다 했으면 위 [저장].',
        ),
        act: { label: T('모션 스튜디오 열기'), run: openChar },
        done: (s) => has(s, /^(motion_appearances|custom_motions)\/[^/]+\/S\d\.json$/),
      },
      {
        id: 'mang',
        optional: true,
        title: T('망(望) 고리 · 소리'),
        point: ['@' + T('망(望)'), '@' + T('소리')],
        file: CHAR,
        body: T('[망(望)] 탭: 칼이 보이는 장면마다 손잡이와 칼끝을 찍으면, 원작처럼 칼에 망 고리를 그림에 그려 넣어요.\n\n[소리] 탭: .wav · .ogg 소리 파일을 무대에 끌어다 놓고 나올 때를 정해요.'),
        act: { label: T('모션 스튜디오 열기'), run: openChar },
        done: (s) => has(s, /\/motions\/[^/]+\/weapon\.json$/),
      },
      {
        id: 'wear',
        title: T('인격에 외형 입히기'),
        point: ['@lbl:' + T('외형')],
        file: /^custom_limbus_data\/personality\//,
        body: T('인격 파일의 [외형] 칸에 느낌표(!)로 시작하는 !motions_ 다음에 외형 이름을 붙여 쓰고(예: !motions_MyGuy, 대소문자까지 똑같이) Ctrl+S. 칸을 누르면 추천 목록에서 고를 수도 있어요. 이제 복제한 인격이 내 그림으로 움직여요.'),
        act: { label: T('인격 파일 열기'), run: openData('personality') },
        done: async (s) => arr((await first(s, /^custom_limbus_data\/personality\/.+\.json$/))?.list).some((p) => String(p.appearance ?? '').startsWith('!motions_')),
      },
    ],
  },
  {
    title: T('6장 · 이펙트'),
    steps: [
      {
        id: 'props',
        title: T('이펙트 소품'),
        point: ['@' + T('+ 그림 프레임 소품'), '@' + T('+ 파티클 소품')],
        file: /^(motion_appearances|custom_motions)\/[^/]+\/CharacterVFX\.json$/,
        open: ['new'],
        body: T(
          '소품은 스킬 중에 띄우는 그림이에요(칼날, 빛, 부적 …). [+ 새로 만들기] → [이펙트 소품] 으로 파일을 만들어요.\n\n[+ 그림 프레임 소품] 을 누르면 소품 카드가 생겨요. 카드 맨 위 칸에서 그림 프레임이 든 폴더를 고르고(없으면 [연습용 소품 그림 넣기]), [어디에] 에서 띄울 곳을 골라요.\n· 캐릭터 둘레: 몸 주위를 돌아요. 상대에게 날아가게도 할 수 있어요\n· 장소에 띄우기: 정한 순간에 그 자리에\n· 버프 붙은 적 둘레: 버프가 몇 개 이상인 적 주위에\n\n[+ 순간] 으로 어느 동작·코인 때 띄울지 정하고 Ctrl+S.',
        ),
        act: { label: T('열기 · 없으면 만들기'), run: openOr(/^(motion_appearances|custom_motions)\/[^/]+\/CharacterVFX\.json$/, 'vfx') },
        act2: {
          label: T('연습용 소품 그림 넣기'),
          run: async (c, s) => {
            const root = charRoot(s)
            if (!root) return
            for (let i = 0; i < 4; i++) await api.write(`${root}/fx/spark/spark_${i}.png`, await spark(i, 4))
            c.refresh()
          },
        },
        done: async (s) => arr((await first(s, /^(motion_appearances|custom_motions)\/[^/]+\/CharacterVFX\.json$/))?.props).length > 0,
      },
      {
        id: 'particle',
        optional: true,
        title: T('유니티 파티클'),
        point: ['particle'],
        file: /^(motion_appearances|custom_motions)\/[^/]+\//,
        body: T(
          '파티클은 불꽃·먼지처럼 알갱이가 흩날리는 효과예요. 게임에 넣으려면 내 PC 에 유니티가 있어야 해서, 처음엔 건너뛰어도 돼요.\n\n캐릭터 파일을 연 채로 위 [새 파티클] → 쉬운 화면에서 나오는 방식·색·모양을 고치면 오른쪽 미리보기가 바뀌어요. [빌드] 를 누르면 연결 프로그램이 유니티로 만들어 줘요.',
        ),
        act: { label: T('캐릭터 파일 열기'), run: openOr(/^(motion_appearances|custom_motions)\/[^/]+\/[^/]+\.json$/) },
        done: (s) => has(s, /\/vfx\/[^/]+\.particle\.json$/),
      },
      {
        id: 'flair',
        title: T('스킬 연출'),
        point: ['@' + T('+ 배경 어둡게'), '@' + T('+ 번쩍·멈춤'), '@' + T('+ 컷 전환 덮개'), '@' + T('+ 무기 소품')],
        file: /^(motion_appearances|custom_motions)\/[^/]+\/flair\.json$/,
        open: ['new'],
        body: T('[+ 새로 만들기] → [스킬 연출]. 스킬 중 캐릭터 둘레 빛, 빠르게 움직일 때 잔상, 배경 어둡게 · 번쩍 · 타격 순간 멈춤 같은 연출을 넣어요. 하나 넣어 보고 Ctrl+S.\n\n이 파일은 바꾸면 게임을 다시 켜야 반영돼요.'),
        act: { label: T('열기 · 없으면 만들기'), run: openOr(/^(motion_appearances|custom_motions)\/[^/]+\/flair\.json$/, 'flair') },
        done: async (s) => s.changed('flair', JSON.stringify(await first(s, /^(motion_appearances|custom_motions)\/[^/]+\/flair\.json$/))),
      },
    ],
  },
  {
    title: T('7장 · 전투 무대'),
    steps: [
      {
        id: 'map',
        title: T('맵 만들기'),
        point: ['@' + T('+ 한 장')],
        file: /^custom_maps\//,
        open: ['new'],
        body: T(
          '맵은 전투 배경이에요. [+ 새로 만들기] → [맵].\n\n맵 폴더에 벽·바닥 그림(PNG)을 끌어다 놓고, [+ 한 장] 으로 벽과 바닥을 하나씩 세운 뒤 Ctrl+S.\n\n그림이 없으면 [연습용 배경 넣기] — 맵이 없으면 맵까지 같이 만들어요.',
        ),
        act: {
          label: T('연습용 배경 넣기'),
          run: async (c, s) => {
            let f = find(s, /^custom_maps\/[^/]+\/map\.json$/)
            if (!f) {
              const [m] = newFiles(s.mod, 'map', 'mymap')
              await api.write(m.path, m.body)
              f = m.path
            }
            const dir = f.replace(/\/map\.json$/, '')
            await api.write(`${dir}/wall.png`, await backdrop('wall'))
            await api.write(`${dir}/floor.png`, await backdrop('floor'))
            c.refresh()
            c.openFile(f)
          },
        },
        done: async (s) => {
          const d = await first(s, /^custom_maps\/[^/]+\/map\.json$/)
          return arr(d?.Walls).length > 0 && arr(d?.Floors).length > 0
        },
      },
      {
        id: 'enc',
        title: T('전투 만들고 맵 고르기'),
        point: ['@lbl:' + T('맵')],
        file: /^custom_encounters\//,
        open: ['new'],
        body: T('[+ 새로 만들기] → [전투]. 스테이지 ID 는 다른 모드와 겹치지 않는 숫자면 돼요(그대로 둬도 괜찮아요).\n\n웨이브 1 의 [맵] 칸에 방금 만든 맵 이름을 고르고 Ctrl+S. 맵 이름은 느낌표(!)로 시작하는 !custom_mymap 같은 모양이에요. 칸을 누르면 추천 목록에 나와요.'),
        act: { label: T('열기 · 없으면 만들기'), run: openOr(ENC, 'encounter') },
        done: async (s) => arr((await first(s, ENC))?.waveList).some((w) => !!String((w.battleMapInfo as O)?.mapName ?? '')),
      },
      {
        id: 'enemy',
        title: T('적 넣기'),
        point: ['@' + T('+ 적')],
        file: /^custom_encounters\//,
        body: T('[+ 적] 을 누르고 적 ID 와 레벨을 넣어요. 적 ID 는 오른쪽 사전의 [적] · [보스] 에서 찾아 [ID 복사] 하면 돼요. 그리고 Ctrl+S.\n\n[+ 웨이브] 로 다음 웨이브를 더하면, 첫 웨이브를 이긴 뒤 다음 적이 나와요.'),
        act: { label: T('전투 파일 열기'), run: openOr(ENC, 'encounter') },
        done: async (s) => arr((await first(s, ENC))?.waveList).some((w) => arr(w.unitList).length > 0),
      },
      {
        id: 'events',
        optional: true,
        title: T('전투 중 연출 (페이즈)'),
        point: ['@' + T('이 스테이지 전투 이벤트 만들기'), '@' + T('+ 이벤트')],
        file: /^custom_(encounters|battle_events)\//,
        body: T('전투 화면 오른쪽 위 [이 스테이지 전투 이벤트 만들기]. [+ 이벤트] 로 "언제(적 체력 50% 이하 · 라운드 · 웨이브 끝)" 에 "무엇을(스토리 틀기 · 다른 적으로 바꾸기 · 승리)" 할지 정해요. 보스 2페이즈 같은 걸 만들 때 써요.'),
        act: { label: T('전투 파일 열기'), run: openOr(ENC, 'encounter') },
        done: (s) => has(s, /^custom_battle_events\/[^/]+\.json$/),
      },
    ],
  },
  {
    title: T('8장 · 이야기'),
    steps: [
      {
        id: 'story',
        title: T('스토리'),
        point: ['story'],
        body: T('위 [스토리] → [새 스토리]. 대사 한 줄마다 말하는 사람, 표정, 서 있는 자리, 배경을 정하고 미리보기로 바로 봐요.\n\n게임에서는 로비 왼쪽 위 LETHE ▸ STORIES 에서 볼 수 있어요.'),
        act: { label: T('스토리 열기'), run: (c) => c.openTool('story') },
        done: (s) => has(s, /^custom_stories\/[^/]+\/meta\.json$/),
      },
      {
        id: 'story-battle',
        title: T('전투에 스토리 붙이기'),
        point: ['@lbl:' + T('시작 전 스토리'), '@lbl:' + T('이긴 뒤 스토리')],
        file: /^custom_encounters\//,
        body: T('전투 파일의 [시작 전 스토리] · [이긴 뒤 스토리] 옆 + 를 눌러 방금 만든 스토리를 고르고 Ctrl+S. 전투 앞뒤에 스토리가 나와요.'),
        act: { label: T('전투 파일 열기'), run: openOr(ENC, 'encounter') },
        done: async (s) => {
          const st = (await first(s, ENC))?.story as O | undefined
          return arr(st?.enter).length + arr(st?.exit).length > 0
        },
      },
      {
        id: 'voice',
        optional: true,
        title: T('스킬 보이스'),
        point: ['voice'],
        body: T('위 [스킬 보이스] 에서 스킬을 쓸 때 · 합에서 이길 때 나올 목소리를 정해요. 내 녹음 파일을 넣을 수 있어요.'),
        act: { label: T('스킬 보이스 열기'), run: (c) => c.openTool('voice') },
        done: (s) => anySkill(s, (n) => /playcustomsound/.test(n)),
      },
      {
        id: 'chapter',
        title: T('챕터'),
        point: ['@' + T('+ 스토리'), '@' + T('+ 전투')],
        file: /^custom_chapters\//,
        open: ['new'],
        body: T('챕터는 스토리와 전투를 차례로 묶은 것이에요. [+ 새로 만들기] → [챕터].\n\n[+ 스토리] [+ 전투] 로 칸을 두 개 이상 이어 붙이고 Ctrl+S. 위 칸부터 차례로 열리고, 전투는 이겨야 다음 칸이 열려요. 게임에서는 LETHE ▸ CHAPTERS 에 나와요.'),
        act: { label: T('열기 · 없으면 만들기'), run: openOr(/^custom_chapters\/[^/]+\/chapter\.json$/, 'chapter') },
        done: async (s) => arr((await first(s, /^custom_chapters\/[^/]+\/chapter\.json$/))?.nodes).length >= 2,
      },
    ],
  },
  {
    title: T('9장 · 마무리'),
    steps: [
      {
        id: 'ai',
        only: 'hosted',
        optional: true,
        title: T('AI 와 같이 만들기 (MCP)'),
        point: ['account'],
        body: T('[계정 · MCP] 의 MCP 주소를 Claude 같은 AI 에 연결하면, AI 가 내 모드 파일을 읽고 고치고, 원작 데이터를 찾고, 검사와 게임 테스트까지 해 줘요.\n\n주소가 곧 열쇠라 남에게 보여 주면 안 돼요.'),
        act: { label: T('계정 · MCP 열기'), run: (c) => c.showAccount() },
      },
      {
        id: 'zip',
        title: T('내보내기'),
        point: ['zip'],
        body: T('[ZIP 으로 내보내기] 를 누르면 모드가 압축 파일 하나로 받아져요. 다른 사람은 이 ZIP 을 풀어 게임의 Lethe/mods 폴더에 넣으면 돼요.\n\n원작 그림·소리는 넣지 말고, 내가 만든 것만 넣어 주세요.'),
      },
      {
        id: 'end',
        title: T('끝 — 다음에 해 볼 것'),
        body: T('모드 하나를 처음부터 끝까지 만들었어요.\n\n· 사전 항목의 [커서에 넣기] 로 ID 를 바로 넣기\n· 전문가 화면에서 Ctrl+Space 로 자동완성\n· 사전의 [망 색] 으로 원작 망 고리 색 바꾸기\n· 건너뛴 [선택] 단계 해 보기\n\n이 창은 맨 아래 줄의 [튜토리얼] 로 언제든 다시 열 수 있어요.'),
      },
    ],
  },
]

const KEY = (mod: string) => `letheide.tut.${mod}`
interface Progress {
  at: string
  done: string[]
}
function loadProgress(mod: string): Progress {
  try {
    return { at: 'hello', done: [], ...JSON.parse(localStorage.getItem(KEY(mod)) ?? '{}') }
  } catch {
    return { at: 'hello', done: [] }
  }
}

/** 노랗게 깜빡일 요소: 항목마다 화면에 보이는 첫 번째 것 (튜토리얼 창 안은 빼고) */
function spot(points?: string[]): Element[] {
  const out: Element[] = []
  const shown = (e: Element) => (getComputedStyle(e).display === 'contents' ? (e.firstElementChild ?? e) : e)
  const text = (e: Element) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()
  for (const p of points ?? []) {
    let found: Element[] = []
    try {
      if (p.startsWith('@lbl:')) found = [...document.querySelectorAll('.bk-prop')].filter((e) => text(e.querySelector('.bk-lbl') ?? e) === p.slice(5))
      else if (p.startsWith('@')) found = [...document.querySelectorAll('button, .tab, a.btn, label')].filter((e) => text(e) === p.slice(1))
      else found = [...document.querySelectorAll(/^[a-z-]+$/.test(p) ? `[data-tut="${p}"]` : p)]
    } catch {
      /* 잘못된 선택자 */
    }
    const first = found.find((e) => !e.closest('.tut') && shown(e).getClientRects().length > 0)
    if (first) out.push(shown(first))
  }
  return out
}

type Pos = { x: number; y: number }
/** 네 모서리 중 깜빡이는 곳을 덜 가리는 자리 */
function bestCorner(w: number, h: number, on: Element[]): Pos {
  const W = window.innerWidth,
    H = window.innerHeight
  const corners: Pos[] = [
    { x: W - w - 18, y: H - h - 30 },
    { x: 290, y: H - h - 30 },
    { x: W - w - 18, y: 44 },
    { x: 290, y: 44 },
  ]
  const rects = on.map((e) => e.getBoundingClientRect())
  const cover = (c: Pos) =>
    rects.reduce((a, r) => a + Math.max(0, Math.min(c.x + w, r.right + 8) - Math.max(c.x, r.left - 8)) * Math.max(0, Math.min(c.y + h, r.bottom + 8) - Math.max(c.y, r.top - 8)), 0)
  return corners.reduce((best, c) => (cover(c) < cover(best) ? c : best), corners[0])
}

export function Tutorial({ ctx, onClose }: { ctx: TutCtx; onClose: () => void }) {
  const steps = useMemo(() => CHAPTERS.flatMap((ch, ci) => ch.steps.filter((s) => !s.only || (s.only === 'hosted') === ctx.hosted).map((s) => ({ ...s, ch: ci }))), [ctx.hosted])
  const [prog, setProg] = useState(() => loadProgress(ctx.mod))
  const [small, setSmall] = useState(false)
  const [toc, setToc] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  // 자리: 사용자가 끌어 옮기면 고정(letheide.tut.pos), 아니면 깜빡이는 곳을 피해 모서리로
  const [pinned, setPinned] = useState<Pos | null>(() => {
    try {
      return JSON.parse(localStorage.getItem('letheide.tut.pos') ?? 'null')
    } catch {
      return null
    }
  })
  const [auto, setAuto] = useState<Pos | null>(null)
  const [needOpen, setNeedOpen] = useState(false)
  const [seen, setSeen] = useState<Seen>({ mod: ctx.mod, files: [], json: async () => null, changed: () => false, hasDump: ctx.hasDump, linked: false })
  const i = Math.max(0, steps.findIndex((s) => s.id === prog.at))
  const step = steps[i]
  const doneSet = new Set(prog.done)
  const doneRef = useRef(doneSet)
  doneRef.current = doneSet

  useEffect(() => localStorage.setItem(KEY(ctx.mod), JSON.stringify(prog)), [ctx.mod, prog])

  // 모드 파일 훑기 → 자동 완료
  useEffect(() => {
    let dead = false
    const tick = async () => {
      const files: string[] = []
      const walk = (n: FileNode) => (n.dir ? n.children?.forEach(walk) : files.push(n.path))
      try {
        walk(await api.treeSoft(ctx.mod))
      } catch {
        return
      }
      const cache = new Map<string, Promise<O | null>>()
      const snapKey = `${KEY(ctx.mod)}.snap`
      const snap: Record<string, string> = JSON.parse(localStorage.getItem(snapKey) ?? '{}')
      const linked = ctx.hosted ? await api.link().then((l) => l.connected).catch(() => false) : false
      const s: Seen = {
        mod: ctx.mod,
        files,
        json: (p) => {
          if (!cache.has(p))
            cache.set(
              p,
              api
                .readIf(p)
                .then((t) => parseLoose(t) as O)
                .catch(() => null),
            )
          return cache.get(p)!
        },
        changed: (key, v) => {
          if (!v || v === 'null') return false
          if (!(key in snap)) {
            snap[key] = v
            localStorage.setItem(snapKey, JSON.stringify(snap))
            return false
          }
          return snap[key] !== v
        },
        hasDump: ctx.hasDump,
        linked,
      }
      if (dead) return
      setSeen(s)
      const fresh: string[] = []
      for (const st of steps) if (st.done && !doneSet.has(st.id) && (await st.done(s))) fresh.push(st.id)
      if (!dead && fresh.length) setProg((p) => ({ ...p, done: [...new Set([...p.done, ...fresh])] }))
    }
    tick()
    const t = setInterval(tick, 2500)
    return () => {
      dead = true
      clearInterval(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.mod, steps, prog.done.length])

  // 깜빡임: 화면이 바뀌어도 따라가게 0.7초마다 다시 붙임.
  // 이 단계 화면이 안 열려 있으면 [열기] 버튼(과 open)을 깜빡인다.
  const rel = ctx.active.startsWith(ctx.mod + '/') ? ctx.active.slice(ctx.mod.length + 1) : ''
  useEffect(() => {
    let on: Element[] = []
    let scrolled = false
    const put = () => {
      on.forEach((e) => e.classList.remove('tut-spot'))
      const ok = !step?.file || step.file.test(rel)
      on = small ? [] : ok ? spot(step?.point) : []
      const missing = !small && !!step && (!ok || (!!step.point?.length && !on.length))
      if (missing) on = spot(step.open)
      on.forEach((e) => e.classList.add('tut-spot'))
      const act = box.current?.querySelector('.tut-act')
      act?.classList.toggle('tut-spot', missing && !!step?.act)
      setNeedOpen(missing && !!step?.act)
      if (step?.doneSee?.() && !doneRef.current.has(step.id)) setProg((p) => ({ ...p, done: [...new Set([...p.done, step.id])] }))
      if (!scrolled && on[0]) {
        scrolled = true
        const r = on[0].getBoundingClientRect()
        if (r.top < 40 || r.bottom > window.innerHeight - 30) on[0].scrollIntoView({ block: 'center', behavior: 'smooth' })
      }
      const b = box.current
      if (b) setAuto((a) => {
        const c = bestCorner(b.offsetWidth, b.offsetHeight, [...on, ...document.querySelectorAll('.modal, .ctxmenu')])
        return a && a.x === c.x && a.y === c.y ? a : c
      })
    }
    put()
    const t = setInterval(put, 700)
    return () => {
      clearInterval(t)
      on.forEach((e) => e.classList.remove('tut-spot'))
    }
  }, [step, small, rel, toc])

  // 위 막대를 끌면 옮기고, 그냥 누르면 접기·펴기, 두 번 누르면 자동 자리로
  const drag = (e: React.MouseEvent) => {
    if ((e.target as Element).closest('button')) return
    const b = box.current!.getBoundingClientRect()
    const sx = e.clientX,
      sy = e.clientY
    let moved = false
    const move = (ev: MouseEvent) => {
      if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 5) return
      moved = true
      const x = Math.max(0, Math.min(window.innerWidth - b.width, b.left + ev.clientX - sx))
      const y = Math.max(0, Math.min(window.innerHeight - 32, b.top + ev.clientY - sy))
      setPinned({ x, y })
    }
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      if (!moved) setSmall((v) => !v)
      else setPinned((p) => (localStorage.setItem('letheide.tut.pos', JSON.stringify(p)), p))
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }
  const unpin = () => (setPinned(null), localStorage.removeItem('letheide.tut.pos'))
  const at = pinned ?? auto

  if (!step) return null
  const go = (j: number) => setProg((p) => ({ ...p, at: steps[Math.max(0, Math.min(steps.length - 1, j))].id }))
  const isDone = doneSet.has(step.id)
  const finish = () => {
    setProg((p) => ({ ...p, done: [...new Set([...p.done, step.id])] }))
    if (i < steps.length - 1) go(i + 1)
  }
  const total = steps.length
  const count = steps.filter((s) => doneSet.has(s.id)).length

  return (
    <div ref={box} className={`tut${small ? ' small' : ''}`} style={at ? { left: at.x, top: at.y, right: 'auto', bottom: 'auto' } : undefined}>
      <div className="tut-head" onMouseDown={drag} onDoubleClick={unpin} title={T('누르면 접기·펴기, 끌면 옮기기, 두 번 누르면 원래 자리')}>
        <span className="tut-k">{T('튜토리얼')}</span>
        <span className="tut-ch">{CHAPTERS[step.ch].title}</span>
        <span className="grow" />
        <span className="mono">
          {count}/{total}
        </span>
        <button
          className="bk-x"
          title={T('닫기')}
          onClick={(e) => {
            e.stopPropagation()
            onClose()
          }}
        >
          ×
        </button>
      </div>
      {!small && (
        <>
          <div className="tut-bar">
            <i style={{ width: `${(count / total) * 100}%` }} />
          </div>
          {toc ? (
            <div className="tut-toc">
              <div className="tut-again">
                <button className="btn small" onClick={() => (setProg((p) => ({ ...p, at: steps[0].id })), setToc(false))}>
                  {T('처음부터 다시 보기')}
                </button>
                <button className="btn small" onClick={() => ctx.restart()}>
                  {T('새 모드로 다시 하기')}
                </button>
              </div>
              {CHAPTERS.map((ch, ci) => (
                <div key={ci}>
                  <b>{ch.title}</b>
                  {steps
                    .map((s, j) => ({ s, j }))
                    .filter(({ s }) => s.ch === ci)
                    .map(({ s, j }) => (
                      <button key={s.id} className={`${j === i ? 'on' : ''}${doneSet.has(s.id) ? ' done' : ''}`} onClick={() => (go(j), setToc(false))}>
                        <span className="tut-mark">{doneSet.has(s.id) ? T('완료') : s.optional ? T('선택 단계') : ''}</span>
                        {s.title}
                      </button>
                    ))}
                </div>
              ))}
            </div>
          ) : (
            <div className="tut-body">
              <div className="tut-title">
                <span className="mono">{i + 1}</span>
                {step.title}
                {step.optional && <span className="tut-opt">{T('선택 단계')}</span>}
                {isDone && <span className="tut-ok">{T('완료')}</span>}
              </div>
              <div className="tut-text">{step.body}</div>
              {needOpen && <div className="tut-need">{T('이 단계 화면이 아직 안 열려 있어요. 깜빡이는 [{0}] 을 눌러 여세요.', step.act!.label)}</div>}
              {step.act2 && (
                <button className="btn small" onClick={() => step.act2!.run(ctx, seen)}>
                  {step.act2.label}
                </button>
              )}
              {step.act && (
                <button
                  className="btn small tut-act"
                  onClick={() => {
                    step.act!.run(ctx, seen)
                    if (step.doneOnAct) setProg((p) => ({ ...p, done: [...new Set([...p.done, step.id])] }))
                  }}
                >
                  {step.act.label}
                </button>
              )}
              {step.done && !isDone && <div className="faint">{T('해 보면 자동으로 [완료] 가 떠요.')}</div>}
              {i === total - 1 && (
                <div className="tut-again">
                  <button className="btn small" onClick={() => setProg((p) => ({ ...p, at: steps[0].id }))}>
                    {T('처음부터 다시 보기')}
                  </button>
                  <button className="btn small" onClick={() => ctx.restart()}>
                    {T('새 모드로 다시 하기')}
                  </button>
                </div>
              )}
            </div>
          )}
          <div className="tut-foot">
            <button className="btn small ghost" onClick={() => setToc((v) => !v)}>
              {toc ? T('돌아가기') : T('목차')}
            </button>
            <span className="grow" />
            <button className="btn small ghost" disabled={i === 0} onClick={() => go(i - 1)}>
              {T('이전')}
            </button>
            {isDone || !step.done ? (
              <button className="btn small primary" onClick={i === total - 1 ? () => (finish(), onClose()) : finish}>
                {i === total - 1 ? T('마치기') : step.done ? T('다음') : T('다 했어요')}
              </button>
            ) : (
              <button className="btn small" onClick={() => go(i + 1)} title={T('완료로 치지 않고 다음 단계로 넘어가요')}>
                {T('건너뛰기')}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
