// 인격 파일(custom_limbus_data/personality) 블록 화면: 수감자·등급·체력·속도·흐트러짐·내성·스킬 배치.
// [글 저장] 은 custom_limbus_locale/KR/personalityList/<같은 파일 이름> 에 이름·칭호·설명을 쓴다.
import { T } from '../i18n'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { localeById, parseLoose } from '../importer'
import { useToast } from '../ui'
import { BuffPick, Num, Pick, Seg, TextBox, useModEntries, type BlockProps } from './BlockEditor'
import { ATK_TYPES, SINS, sinColor } from './catalog'

type O = Record<string, unknown>
const arr = <X,>(v: unknown): X[] => (Array.isArray(v) ? (v as X[]) : [])
const obj = (o: O, k: string): O => (o[k] && typeof o[k] === 'object' ? (o[k] as O) : (o[k] = {}))

const RESISTS = [
  { id: '0.5', name: T('내성 ×0.5') },
  { id: '0.75', name: T('견딤 ×0.75') },
  { id: '1', name: T('보통 ×1') },
  { id: '1.5', name: T('약점 ×1.5') },
  { id: '2', name: T('취약 ×2') },
]

export function PersonalityBlocks({ data, update, lookup, path, onFilesChanged }: BlockProps) {
  const toast = useToast()
  const list = arr<O>(data.list)
  const skills = useModEntries(path, 'skill', 'skillList')
  const characters = (lookup?.ix.kinds.character ?? []).map((e) => ({ id: e.id, name: e.name ? `${e.name} (${e.id})` : e.id }))

  const locPath = path.replace('/custom_limbus_data/personality/', '/custom_limbus_locale/KR/personalityList/')
  const [loc, setLoc] = useState<Record<string, O>>({})
  const [text, setText] = useState<Record<string, O>>({})
  useEffect(() => {
    api
      .readIf(locPath)
      .then((t) => setLoc(localeById(parseLoose(t)) as Record<string, O>))
      .catch(() => setLoc({}))
  }, [locPath])
  const textOf = (id: unknown, k: string) => String(text[String(id)]?.[k] ?? loc[String(id)]?.[k] ?? '')
  const setTextOf = (id: unknown, k: string, v: string) => setText((t) => ({ ...t, [String(id)]: { ...(t[String(id)] ?? {}), [k]: v } }))

  const saveText = async () => {
    const out: Record<string, O> = { ...loc }
    for (const p of list) {
      const id = String(p.id)
      out[id] = { acquisitionMethod: 'Unknown', skinItemTitle: '', skinItemDesc: '', oneLineTitle: '', ...(loc[id] ?? {}), ...(text[id] ?? {}), id }
    }
    try {
      await api.write(locPath, JSON.stringify(out, null, 2) + '\n')
      setLoc(out)
      setText({})
      onFilesChanged([locPath])
      toast(T('글을 저장했어요: {0}', locPath.split('/').slice(-3).join('/')), 'ok')
    } catch (e) {
      toast(T('글 저장 실패: {0}', String((e as Error).message ?? e)), 'err')
    }
  }

  const at = (i: number, fn: (p: O) => void) => update((d) => fn(arr<O>(d.list)[i]))

  return (
    <div className="bk-person">
      <div className="bk-toolbar">
        <span className="bk-title">{T('인격 {0}개', list.length)}</span>
        <span className="grow" />
        <button className="btn small primary" onClick={saveText}>
          {T('글 저장')}
        </button>
      </div>
      {list.map((p, i) => {
        const hp = (p.hp ?? {}) as O
        const mins = arr<number>(p.minSpeedList)
        const maxs = arr<number>(p.maxSpeedList)
        const speedN = Math.max(mins.length, maxs.length, 1)
        const breaks = arr<number>((p.breakSection as O | undefined)?.sectionList)
        const resists = arr<O>((p.resistInfo as O | undefined)?.atkResistList)
        const slots = arr<O>(p.attributeList)
        const skillOpts = [...skills, ...slots.map((x) => String(x.skillId)).filter((id) => !skills.some((s) => s.id === id)).map((id) => ({ id, name: `${id} ${lookup?.get('skill', id)?.name ?? ''}`.trim() }))]
        return (
          <section key={i} className="bk-card" style={{ ['--sin' as string]: sinColor(p.uniqueAttribute) }}>
            <header>
              <span className="bk-id mono">{String(p.id)}</span>
              <TextBox className="bk-name" min={1} placeholder={T('칭호 (예: 월몽 수감자)')} value={textOf(p.id, 'title')} onChange={(v) => setTextOf(p.id, 'title', v)} />
              <input className="bk-name short" placeholder={T('이름')} value={textOf(p.id, 'name')} onChange={(e) => setTextOf(p.id, 'name', e.target.value)} />
            </header>
            <div className="bk-props">
              <span className="bk-prop wide">
                <span className="bk-lbl">{T('소개')}</span>
                <TextBox className="bk-text grow" min={1} value={textOf(p.id, 'desc')} onChange={(v) => setTextOf(p.id, 'desc', v)} />
              </span>
            </div>

            <div className="bk-group">
              <div className="bk-zonelabel">{T('기본')}</div>
              <div className="bk-props">
                <Prop label={T('수감자')}>
                  <Pick value={String(p.characterId ?? '')} options={characters} onChange={(v) => at(i, (x) => (x.characterId = Number(v)))} />
                </Prop>
                <Prop label={T('등급')}>
                  <Seg value={p.rank} options={[1, 2, 3].map((n) => ({ id: n as unknown as string, name: '0'.repeat(n) }))} onChange={(v) => at(i, (x) => (x.rank = Number(v)))} />
                </Prop>
                <Prop label={T('외형')}>
                  <input className="bk-text" value={String(p.appearance ?? '')} size={Math.max(10, String(p.appearance ?? '').length + 1)} onChange={(e) => at(i, (x) => (x.appearance = e.target.value))} />
                </Prop>
              </div>
              <div className="bk-props">
                <Prop label={T('대표 죄악')}>
                  <Seg value={p.uniqueAttribute} options={SINS} color={sinColor} onChange={(v) => at(i, (x) => (x.uniqueAttribute = v))} />
                </Prop>
              </div>
            </div>

            <div className="bk-group">
              <div className="bk-zonelabel">{T('능력치')}</div>
              <div className="bk-props">
                <Prop label={T('체력 (1레벨)')}>
                  <Num value={hp.defaultStat} width={5} onChange={(v) => at(i, (x) => (obj(x, 'hp').defaultStat = v))} />
                </Prop>
                <Prop label={T('레벨당 체력')}>
                  <Num value={hp.incrementByLevel} step={0.1} onChange={(v) => at(i, (x) => (obj(x, 'hp').incrementByLevel = v))} />
                </Prop>
                <Prop label={T('방어 레벨 보정')}>
                  <Num value={p.defCorrection} onChange={(v) => at(i, (x) => (x.defCorrection = v))} />
                </Prop>
              </div>
              <div className="bk-props">
                <span className="bk-lbl">{T('속도 (동기화 단계별 최소~최대)')}</span>
                {Array.from({ length: speedN }, (_, j) => (
                  <span key={j} className="bk-speed">
                    <span className="bk-lbl">{j + 1}</span>
                    <Num value={mins[j]} onChange={(v) => at(i, (x) => ((x.minSpeedList = arr<number>(x.minSpeedList))[j] = v))} />
                    <span>~</span>
                    <Num value={maxs[j]} onChange={(v) => at(i, (x) => ((x.maxSpeedList = arr<number>(x.maxSpeedList))[j] = v))} />
                  </span>
                ))}
              </div>
              <div className="bk-props">
                <span className="bk-lbl">{T('흐트러짐 (체력 %)')}</span>
                {breaks.map((b, j) => (
                  <span key={j} className="bk-speed">
                    <Num value={b} min={0} onChange={(v) => at(i, (x) => (arr<number>(obj(x, 'breakSection').sectionList)[j] = v))} />
                    <button className="bk-x" onClick={() => at(i, (x) => arr<number>(obj(x, 'breakSection').sectionList).splice(j, 1))}>
                      ×
                    </button>
                  </span>
                ))}
                <button
                  className="bk-plus"
                  onClick={() =>
                    at(i, (x) => {
                      const bs = obj(x, 'breakSection')
                      const l = (bs.sectionList = arr<number>(bs.sectionList))
                      l.push(Math.max(5, (l[l.length - 1] ?? 50) - 20))
                    })
                  }
                >
                  {T('+ 구간')}
                </button>
              </div>
              <div className="bk-props">
                <span className="bk-lbl">{T('받는 피해 배율')}</span>
                {ATK_TYPES.map((t) => {
                  const r = resists.find((x) => x.type === t.id)
                  return (
                    <Prop key={t.id} label={t.name}>
                      <Pick
                        value={String(r?.value ?? 1)}
                        options={RESISTS}
                        onChange={(v) =>
                          at(i, (x) => {
                            const ri = obj(x, 'resistInfo')
                            const l = (ri.atkResistList = arr<O>(ri.atkResistList))
                            const hit = l.find((y) => y.type === t.id)
                            if (hit) hit.value = Number(v)
                            else l.push({ type: t.id, value: Number(v) })
                          })
                        }
                      />
                    </Prop>
                  )
                })}
              </div>
            </div>

            <div className="bk-group">
              <div className="bk-zonelabel">{T('스킬 배치 (덱에 들어가는 장수, 0 = 덱 밖 — 교체·특수 스킬)')}</div>
              {slots.map((sl, j) => (
                <div key={j} className="bk-block k-give">
                  <span className="bk-body">
                    <span className="bk-when">{T('스킬')}</span>
                    <Pick value={String(sl.skillId ?? '')} options={skillOpts} onChange={(v) => at(i, (x) => (arr<O>(x.attributeList)[j].skillId = Number(v)))} />
                    <span>×</span>
                    <Num value={sl.number} min={0} onChange={(v) => at(i, (x) => (arr<O>(x.attributeList)[j].number = v))} />
                    <span className="bk-lbl">{T('장')}</span>
                  </span>
                  <button className="bk-x" title={T('위로')} disabled={j === 0} onClick={() => at(i, (x) => { const l = arr<O>(x.attributeList); [l[j - 1], l[j]] = [l[j], l[j - 1]] })}>
                    ↑
                  </button>
                  <button className="bk-x" title={T('빼기')} onClick={() => at(i, (x) => arr<O>(x.attributeList).splice(j, 1))}>
                    ×
                  </button>
                </div>
              ))}
              <button className="bk-plus" onClick={() => at(i, (x) => (x.attributeList = arr<O>(x.attributeList)).push({ skillId: Number(skills[0]?.id ?? 0), number: 1 }))}>
                {T('+ 스킬')}
              </button>
              <div className="bk-props">
                <Prop label={T('수비 스킬')}>
                  <Pick value={String(arr<number>(p.defenseSkillIDList)[0] ?? '')} options={skillOpts} onChange={(v) => at(i, (x) => (x.defenseSkillIDList = [Number(v)]))} />
                </Prop>
                <Prop label={T('대표 키워드 (설명용)')}>
                  <BuffPick value={arr<string>(p.skillKeywordList)[0] ?? ''} lookup={lookup} onChange={(v) => at(i, (x) => (x.skillKeywordList = [v, ...arr<string>(x.skillKeywordList).slice(1)]))} />
                </Prop>
              </div>
            </div>
          </section>
        )
      })}
    </div>
  )
}

function Prop({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="bk-prop">
      <span className="bk-lbl">{label}</span>
      {children}
    </span>
  )
}
