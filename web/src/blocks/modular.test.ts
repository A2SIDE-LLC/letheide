import { describe, expect, it } from 'vitest'
import { RECIPES, parseCall, parseModular, serializeModular } from './modular'

const SAMPLES = [
  'Modular/TIMING:AfterSlots/VALUE_0:getbuff(Self,TsukiYumeShin,stack)/VALUE_1:getbuff(Self,Breath,stack)/IF(VALUE_0<1,VALUE_1>14):skillslotreplace(0,1015001,1015005):skillslotreplace(0,1015002,1015005)',
  'Modular/TIMING:WinDuel/IF(VALUE_1<VALUE_2):healsp(Self,-7):IF(VALUE_1>VALUE_2):healsp(Self,7)',
  'Modular/TIMING:BeforeAttack/RESETWHENUSE/scale(1)',
  'Modular/TIMING:WhenUse/CLEARVALUES/VALUE_0:getsp(Self)/healhp(VALUE_0)',
  'Modular/TIMING:SBS/VALUE_0:getskilldeftype/IF(OR,VALUE_0=1,VALUE_0=2,VALUE_0=3):buff(Self,Protection,1,0,0)',
  'Modular/TIMING:WhenUse/bonusdmg(Target,Ggethp{Self-normal},-1,-1)',
  'Modular/TIMING:RoundStart/LUA:passiveRoundStart/LUAMAIN:test_main',
  'Modular/TIMING:WhenUse/playcustomsound(win,80)',
  'Modular/TIMING:EndBattle/CONTINUEIF(VALUE_0>0)/setdata(Self,10,1)',
]

describe('modular', () => {
  it('글자 그대로 되돌아온다', () => {
    for (const s of SAMPLES) expect(serializeModular(parseModular(s))).toBe(s)
  })
  it('알아보는 단계', () => {
    const st = parseModular(SAMPLES[0])
    expect(st.map((x) => x.t)).toEqual(['timing', 'value', 'value', 'if'])
    const i = st[3]
    expect(i.t === 'if' && i.acts.length).toBe(2)
    expect(parseModular(SAMPLES[4])[2]).toMatchObject({ t: 'if', mode: 'OR', conds: ['VALUE_0=1', 'VALUE_0=2', 'VALUE_0=3'] })
    // 한 칸에 IF 가 둘이면 그대로 둔다
    expect(parseModular(SAMPLES[1])[1].t).toBe('raw')
    expect(parseModular(SAMPLES[6]).map((x) => x.t)).toEqual(['timing', 'raw', 'raw'])
  })
  it('자주 쓰는 묶음은 모두 블록으로 알아본다', () => {
    for (const r of RECIPES) {
      expect(serializeModular(parseModular(r.script))).toBe(r.script)
      expect(parseModular(r.script).some((x) => x.t === 'raw')).toBe(false)
    }
  })
  it('함수 나누기', () => {
    expect(parseCall('bonusdmg(Target,Ggethp{Self-normal},-1,-1)')?.args).toEqual(['Target', 'Ggethp{Self-normal}', '-1', '-1'])
    expect(parseCall('getround')).toEqual({ fn: 'getround', args: [], bare: true })
  })
})
