import { T } from '../i18n'
import { useEffect, useState } from 'react'
import { getPath, setPath, type Field, type Json } from './model'

/** 숫자 칸. 비우면 "안 씀"(undefined) 이고, 기본값은 흐린 글씨로 보인다 */
export function NumberField({ value, onChange, def, step = 0.01, int, width = 72 }: { value: number | undefined; onChange: (v: number | undefined) => void; def?: number; step?: number; int?: boolean; width?: number }) {
  const [text, setText] = useState(value === undefined ? '' : String(value))
  useEffect(() => {
    const cur = text === '' ? undefined : Number(text)
    if (cur !== value) setText(value === undefined ? '' : String(value))
  }, [value])
  const commit = (t: string) => {
    if (t.trim() === '') return onChange(undefined)
    const n = Number(t)
    if (Number.isFinite(n)) onChange(int ? Math.round(n) : n)
  }
  return (
    <input
      className="field mono"
      style={{ width }}
      value={text}
      placeholder={def === undefined ? '' : String(def)}
      onChange={(e) => {
        setText(e.target.value)
        commit(e.target.value)
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault()
          const base = text === '' ? def ?? 0 : Number(text)
          const s = (int ? 1 : step) * (e.shiftKey ? 10 : 1) * (e.key === 'ArrowUp' ? 1 : -1)
          const n = Math.round((base + s) * 10000) / 10000
          setText(String(n))
          onChange(n)
        }
      }}
    />
  )
}

export function FieldList({ fields, obj, onChange }: { fields: Field[]; obj: Json; onChange: () => void }) {
  return (
    <div className="fields">
      {fields.map((f) => {
        const v = getPath(obj, f.key)
        const set = (nv: unknown) => {
          setPath(obj, f.key, nv)
          onChange()
        }
        let input
        switch (f.type) {
          case 'num':
          case 'int':
            input = <NumberField value={v as number | undefined} def={f.def} int={f.type === 'int'} step={f.type === 'num' ? f.step : 1} onChange={set} />
            break
          case 'bool': {
            const eff = v === undefined ? f.def : !!v
            input = (
              <select className="field" value={v === undefined ? '' : v ? 'true' : 'false'} onChange={(e) => set(e.target.value === '' ? undefined : e.target.value === 'true')}>
                <option value="">{T("기본 (")}{eff ? T('켬') : T('끔')})</option>
                <option value="true">{T("켬")}</option>
                <option value="false">{T("끔")}</option>
              </select>
            )
            break
          }
          case 'enum': {
            const id = 'dl-' + f.key
            input = (
              <>
                <input className="field mono" style={{ width: 130 }} list={id} value={(v as string) ?? ''} placeholder={f.def} onChange={(e) => set(e.target.value || undefined)} />
                <datalist id={id}>
                  {f.options.map((o) => (
                    <option key={o} value={o} />
                  ))}
                </datalist>
              </>
            )
            break
          }
          case 'vec3': {
            const vv = (v as Json) ?? {}
            input = (
              <span style={{ display: 'flex', gap: 3 }}>
                {(['x', 'y', 'z'] as const).map((k) => (
                  <NumberField
                    key={k}
                    width={50}
                    value={vv[k] as number | undefined}
                    def={0}
                    step={0.1}
                    onChange={(n) => {
                      const nv = { ...(getPath(obj, f.key) as Json) }
                      if (n === undefined) delete nv[k]
                      else nv[k] = n
                      set(Object.keys(nv).length ? nv : undefined)
                    }}
                  />
                ))}
              </span>
            )
            break
          }
        }
        return (
          <label key={f.key} className="fld" title={f.hint}>
            <span className="lb">
              {f.label}
              {'unit' in f && f.unit ? <span className="faint"> ({f.unit})</span> : null}
            </span>
            {input}
          </label>
        )
      })}
    </div>
  )
}
