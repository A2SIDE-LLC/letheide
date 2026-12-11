import { describe, expect, it } from 'vitest'
import { contextAt, scanScalars, spotAt } from './jsonscan'
import { parseAnim, parseMotionFolder, serializeAnim, effectiveDuration, parseSkill, serializeSkill } from './motion/model'

describe('jsonscan', () => {
  const doc = '{ "list": [ { "id": 10101, "defenseSkillIDList": [1010104, ], "appearance": "x" } ] }'
  it('배열 안 값은 배열의 키', () => {
    const at = doc.indexOf('1010104') + 3
    expect(contextAt(doc, at)).toMatchObject({ key: 'defenseSkillIDList', isKey: false })
  })
  it('빈 값 자리', () => {
    const at = doc.indexOf(', ]') + 2
    expect(contextAt(doc, at).key).toBe('defenseSkillIDList')
  })
  it('따옴표 안', () => {
    const at = doc.indexOf('"x"') + 1
    expect(contextAt(doc, at)).toMatchObject({ key: 'appearance', isKey: false })
  })
  it('키 쓰는 중', () => {
    const d = '{ "list": [ { "id": 1, "ap'
    expect(contextAt(d, d.length).isKey).toBe(true)
  })
  it('스칼라 훑기', () => {
    const hits = scanScalars(doc)
    expect(hits.find((h) => h.value === '1010104')?.key).toBe('defenseSkillIDList')
    expect(hits.find((h) => h.value === '10101')?.key).toBe('id')
  })
  it('주석 무시', () => {
    expect(scanScalars('{ // "a": 1\n "b": 2 }').map((h) => h.key)).toEqual(['b'])
  })
})

describe('motion model', () => {
  it('폴더 이름', () => {
    expect(parseMotionFolder('S1_2')).toEqual({ base: 'S1', coin: 2 })
    expect(parseMotionFolder('Damaged_2')).toEqual({ base: 'Damaged_2', coin: 0 })
    expect(parseMotionFolder('S1_-2')).toEqual({ base: 'S1_-2', coin: 0 })
  })
  it('animation.json 왕복 + 모르는 키 보존', () => {
    const src = '{ "duration": 1.2, "ppu": 200, "frames": [ { "t": 0.1, "sprite": "b.png", "offset": [0.05, 0] }, { "t": 0, "sprite": "a.png" }, ], "custom": 7 // 주석\n }'
    const a = parseAnim(src)
    expect(a.frames.map((f) => f.sprite)).toEqual(['a.png', 'b.png'])
    const out = JSON.parse(serializeAnim(a))
    expect(out.custom).toBe(7)
    expect(out.frames[0]).toEqual({ t: 0, sprite: 'a.png' })
    expect(out.frames[1].offset).toEqual([0.05, 0])
  })
  it('코인 길이: 0 이면 애니메이션 길이', () => {
    expect(effectiveDuration({ totalDuration: 0 }, 0.8)).toBe(0.8)
    expect(effectiveDuration({ totalDuration: 2 }, 0.8)).toBe(2)
  })
  it('스킬 JSON 왕복', () => {
    const d = parseSkill('{ "$schema": "x", "coins": [ { "totalDuration": 1, "phases": [ { "type": "GiveDamage", "start": 0.3, "end": 0.3, "steps": 1, "sturn": { "forcePower": 1 } } ] } ] }')
    expect(JSON.parse(serializeSkill(d))).toEqual(d)
  })
})

describe('spotAt', () => {
  const at = (t: string) => spotAt(t.replace('|', ''), t.indexOf('|'))
  it('빈 줄에서 경로·앞 키·이미 있는 키', () => {
    const s = at('{"list":[{"id":1,\n|\n"skillData":[]}]}')
    expect(s.container).toBe('{')
    expect(s.path).toBe('/list')
    expect(s.prevKey).toBe('id')
    expect([...s.keys].sort()).toEqual(['id', 'skillData'])
    expect(s.prevChar).toBe(',')
    expect(s.nextChar).toBe('"')
  })
  it('배열 안 객체 경로는 배열을 건너뛴다', () => {
    const s = at('{"list":[{"skillData":[{"coinList":[{|}]}]}]}')
    expect(s.path).toBe('/list/skillData/coinList')
    expect(s.empty).toBe(true)
  })
  it('값 자리', () => {
    const s = at('{"list":[{"id":1,"defType": |}]}')
    expect(s.valueKey).toBe('defType')
    expect(s.prevKey).toBe('id')
  })
  it('빈 배열', () => {
    const s = at('{"list":[{"coinList":[|]}]}')
    expect(s.container).toBe('[')
    expect(s.path).toBe('/list/coinList')
  })
})

describe('locale 모양', () => {
  it('dataList 를 ID 열쇠로 바꾼다', async () => {
    const { localeById } = await import('./importer')
    expect(localeById({ dataList: [{ id: 10150, title: 'a' }, { id: '1015001', name: 'b' }] })).toEqual({ '10150': { id: 10150, title: 'a' }, '1015001': { id: '1015001', name: 'b' } })
  })
  it('이미 ID 열쇠면 그대로', async () => {
    const { localeById } = await import('./importer')
    const d = { '10150': { title: 'a' } }
    expect(localeById(d)).toBe(d)
    expect(localeById(null)).toEqual({})
  })
})
