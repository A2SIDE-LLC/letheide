import { describe, expect, it, vi } from 'vitest'
vi.mock('./api', () => ({ api: {} }))
vi.mock('./i18n', () => ({ T: (s: string) => s }))

describe('스토리', async () => {
  const { mergeStory, splitStory, stageAt, sliceStory } = await import('./StoryStudio')
  const text = { dataList: [
    { id: 0, model: '', content: '불이 꺼진다.', place: '어딘가' },
    { id: 1, model: '그레고르', teller: 'Gregor', content: '안녕', extra: 7 },
    { id: 2, model: '이스마엘', teller: 'Ishmael', content: '왔어' },
  ] }
  const effect = { dataList: [
    { id: 0, bg: 'Lobotomy_Center_Deep2', bgm: 'Anxiety' },
    { id: 1, characterlist: '그레고르:5', voice: 'custom:greg01' },
    { id: 2, characterlist: 'ALL:-1,이스마엘:9' },
  ] }
  it('합치고 나누면 그대로', () => {
    const ls = mergeStory(text, effect)
    expect(ls[1].fx.voice).toBe('custom:greg01')
    expect(ls[1].rest.extra).toBe(7)
    const out = splitStory(ls)
    expect(out.text).toEqual(text)
    expect(out.effect).toEqual(effect)
  })
  it('무대는 이어진다', () => {
    const ls = mergeStory(text, effect)
    expect(stageAt(ls, 1)).toEqual({ cast: [['그레고르', 5]], bg: 'Lobotomy_Center_Deep2', bgm: 'Anxiety', place: '어딘가', cg: '' })
    expect(stageAt(ls, 2).cast).toEqual([['이스마엘', 9]])
  })
  it('이 줄부터: 앞의 무대를 첫 줄로 옮긴다', () => {
    const ls = mergeStory(text, effect)
    const cut = sliceStory(ls, 2)
    expect(cut).toHaveLength(1)
    expect(cut[0].fx).toMatchObject({ characterlist: '그레고르:5,ALL:-1,이스마엘:9', bg: 'Lobotomy_Center_Deep2', bgm: 'Anxiety' })
    expect(cut[0].place).toBe('어딘가')
    expect(stageAt(cut, 0).cast).toEqual(stageAt(ls, 2).cast)
    expect(sliceStory(ls, 0)).toBe(ls)
  })
  it('같은 자리에 새로 서면 원래 사람은 나간다 (게임에서 확인)', () => {
    const ls = mergeStory(
      { dataList: [{ id: 0, model: '', content: 'a' }, { id: 1, model: '', content: 'b' }, { id: 2, model: '', content: 'c' }] },
      { dataList: [{ id: 0, characterlist: '이상:2,그레고르:5,파우스트:8' }, { id: 1, characterlist: '로쟈:5' }, { id: 2, characterlist: '이상:-1' }] },
    )
    expect(stageAt(ls, 1).cast).toEqual([['이상', 2], ['파우스트', 8], ['로쟈', 5]])
    expect(stageAt(ls, 2).cast).toEqual([['파우스트', 8], ['로쟈', 5]])
  })
  it('빈 연출 칸은 안 쓴다', () => {
    const ls = mergeStory(text, effect)
    ls[2].fx = { characterlist: '', voice: '', isautonextbywaittime: false }
    expect(splitStory(ls).effect.dataList).toHaveLength(2)
  })
})

describe('스킬 보이스', async () => {
  const { applyVoice } = await import('./VoiceStudio')
  it('보이스 줄만 바꾸고 다른 스크립트는 둔다', () => {
    const sk = { id: 1, skillData: [
      { gaksungLevel: 1, abilityScriptList: [{ scriptName: 'Foo' }, { scriptName: 'Modular/TIMING:WhenUse/playcustomsound(old)' }] },
      { gaksungLevel: 2 },
      { gaksungLevel: 3, abilityScriptList: [{ scriptName: 'Bar' }] },
    ] }
    applyVoice(sk, [{ timing: 'WinDuel', sound: 'win', vol: '80' }, { timing: 'WhenUse', sound: '', vol: '' }])
    expect(sk.skillData[0].abilityScriptList).toEqual([{ scriptName: 'Foo' }, { scriptName: 'Modular/TIMING:WinDuel/playcustomsound(win,80)' }])
    expect(sk.skillData[1].abilityScriptList).toBeUndefined()
    expect(sk.skillData[2].abilityScriptList).toEqual([{ scriptName: 'Bar' }, { scriptName: 'Modular/TIMING:WinDuel/playcustomsound(win,80)' }])
  })
})

describe('무대 편집', async () => {
  const { placeOn, removeFrom, slotX } = await import('./StoryCast')
  it('세우기·옮기기', () => {
    expect(placeOn('', '이상', 5)).toBe('이상:5')
    expect(placeOn('ALL:-1,이상:5', '이상', 7)).toBe('ALL:-1,이상:7')
    expect(placeOn('이상:5', '그레고르', 3)).toBe('이상:5,그레고르:3')
  })
  it('내리기: 앞 줄부터 있던 사람만 -1', () => {
    expect(removeFrom('그레고르:3', '이상', true)).toBe('그레고르:3,이상:-1')
    expect(removeFrom('이상:5,그레고르:3', '이상', false)).toBe('그레고르:3')
  })
  it('게임에서 잰 자리', () => {
    expect(Math.round(slotX(5))).toBe(52)
    expect(slotX(10)).toBeCloseTo(80, 0)
  })
})

describe('스토리 그림·영상', async () => {
  const { mergeStory, stageAt, cgName } = await import('./StoryStudio')
  it('CG 는 켜지면 이어지고 FadeOut 이면 꺼진다', () => {
    const ls = mergeStory(
      { dataList: [0, 1, 2, 3].map((id) => ({ id, model: '', content: String(id) })) },
      { dataList: [{ id: 0, cg: '!custom_hug:FadeIn' }, { id: 2, cg: 'ALL:FadeOut' }, { id: 3, cg: 'black:FadeIn' }] },
    )
    expect(stageAt(ls, 1).cg).toBe('!custom_hug')
    expect(stageAt(ls, 2).cg).toBe('')
    expect(stageAt(ls, 3).cg).toBe('')
    expect(cgName('S613:FadeIn,white:FadeOut')).toBe('S613')
  })
})
