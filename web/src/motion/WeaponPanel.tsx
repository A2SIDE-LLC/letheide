import { T } from '../i18n'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useToast } from '../ui'
import { NumberField } from './Fields'
import type { Anim } from './model'
import type { StageWeapon } from './Stage'
import { DEFAULT_FX, WEAPON_FILE, bake, hasBaked, parseWeapon, pointsAt, restore, serializeWeapon, type WeaponData, type WrapFx } from './weaponWrap'

/** 모션 폴더 하나의 무기 점·감기 설정. 바꾸면 조금 뒤 weapon.json 에 저장한다 */
export function useWeapon(folderPath: string, active: boolean) {
  const [data, setData] = useState<WeaponData | null>(null)
  const [baked, setBaked] = useState(false)
  const [preview, setPreview] = useState(true)
  const [quick, setQuick] = useState(true)
  const [snap, setSnap] = useState(true)
  const timer = useRef<number | undefined>(undefined)
  const pending = useRef<{ path: string; data: WeaponData } | null>(null)

  const flush = () => {
    window.clearTimeout(timer.current)
    const p = pending.current
    pending.current = null
    if (p) return api.write(p.path, serializeWeapon(p.data)).catch(() => {})
  }

  useEffect(() => {
    setData(null)
    if (!folderPath || !active) return
    let dead = false
    const path = `${folderPath}/${WEAPON_FILE}`
    api
      .exists(path)
      .then((ok) => (ok ? api.read(path) : null))
      .then((txt) => !dead && setData(parseWeapon(txt)))
      .catch(() => !dead && setData(parseWeapon(null)))
    return () => {
      dead = true
      flush()
    }
  }, [folderPath, active])

  const change = (d: WeaponData, save = true) => {
    setData(d)
    if (!save) return
    pending.current = { path: `${folderPath}/${WEAPON_FILE}`, data: d }
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, 400)
  }

  return { data, change, baked, setBaked, preview, setPreview, quick, setQuick, snap, setSnap, flush }
}

export type WeaponState = ReturnType<typeof useWeapon>

export function stageWeapon(w: WeaponState, onAdvance: () => void): StageWeapon | undefined {
  if (!w.data) return undefined
  return {
    data: w.data,
    preview: w.preview,
    useSrc: w.baked,
    quick: w.quick,
    snap: w.snap,
    onAdvance,
    // 점을 찍으면 그 프레임은 다시 켠다
    onSet: (sprite, p, done) => w.change({ ...w.data!, keys: { ...w.data!.keys, [sprite]: p }, off: w.data!.off.filter((x) => x !== sprite) }, done),
  }
}

export function WeaponPanel({ w, anim, folderPath, frame, onBaked }: { w: WeaponState; anim: Anim; folderPath: string; frame: number; onBaked: () => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState('')
  const d = w.data

  useEffect(() => {
    let dead = false
    hasBaked(folderPath, anim).then((b) => !dead && w.setBaked(b))
    return () => {
      dead = true
    }
  }, [folderPath])

  if (!d) return <div className="faint">{T("읽는 중…")}</div>
  const f = anim.frames[frame]
  const here = pointsAt(anim, d, frame)
  const isOff = !!f && d.off.includes(f.sprite)
  const keyed = new Set(Object.keys(d.keys).filter((k) => anim.frames.some((x) => x.sprite === k)))
  const fx = (patch: Partial<WrapFx>) => w.change({ ...d, fx: { ...d.fx, ...patch } })

  const doBake = async () => {
    if (!keyed.size) return toast(T('먼저 무기 선을 하나 이상 그어 주세요'), 'err')
    setBusy(T('굽는 중…'))
    try {
      await w.flush()
      const n = await bake(folderPath, anim, d, (i, all) => setBusy(T('굽는 중… {0}/{1}', i, all)))
      w.setBaked(true)
      onBaked()
      toast(T('그림 {0}장에 망을 넣었어요. 원본은 _src/ 에 있어요', n), 'ok')
    } catch (e) {
      toast((e as Error).message, 'err')
    } finally {
      setBusy('')
    }
  }
  const doRestore = async () => {
    setBusy(T('되돌리는 중…'))
    try {
      const n = await restore(folderPath, anim)
      w.setBaked(false)
      onBaked()
      toast(T('그림 {0}장을 원본으로 되돌렸어요', n), 'ok')
    } catch (e) {
      toast((e as Error).message, 'err')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="fields weapon">
      <p className="faint">
        {T("PNG 모션은 무기가 그림에 그려져 있어서, 칼이 보이는 프레임마다 손잡이(A)와 칼끝(B)을 찍으면 그 칼에 망(望) 고리를 끼워 그림에 구워 넣어요. 찍지 않은 프레임은 가까운 두 프레임 사이만 채우고, 나머지는 고리를 빼요.")}
      </p>
      <div className="wp-now">
        <span className="lb">{f ? f.sprite : '-'}</span>
        <span className={here?.keyed ? 'ok' : 'faint'}>
          {isOff ? T('고리 끔') : here ? (here.keyed ? T('이 그림에 찍음') : T('앞뒤로 채움')) : T('고리 없음 — 무대에서 손잡이 → 칼끝을 찍으세요')}
        </span>
        {f && (
          <button className="btn small ghost" onClick={() => w.change({ ...d, off: isOff ? d.off.filter((x) => x !== f.sprite) : [...d.off, f.sprite] })} title={T('칼이 안 보이는 프레임은 끄세요')}>
            {isOff ? T('고리 켜기') : T('이 프레임 고리 끄기')}
          </button>
        )}
        {here?.keyed && f && (
          <button
            className="btn small ghost"
            onClick={() => {
              const keys = { ...d.keys }
              delete keys[f.sprite]
              w.change({ ...d, keys })
            }}
          >
            {T("이 그림 점 지우기")}
          </button>
        )}
      </div>
      <div className="wp-strip" title={T('찍은 프레임')}>
        {anim.frames.map((x, i) => (
          <span key={i} className={(d.off.includes(x.sprite) ? 'x' : keyed.has(x.sprite) ? 'k' : pointsAt(anim, d, i) ? 'm' : '') + (i === frame ? ' cur' : '')} />
        ))}
      </div>

      <label className="check">
        <input type="checkbox" checked={w.quick} onChange={(e) => w.setQuick(e.target.checked)} /> {T("빨리 찍기 — 손잡이 · 칼끝 두 번 클릭하면 다음 프레임")}
      </label>
      <label className="check">
        <input type="checkbox" checked={w.snap} onChange={(e) => w.setSnap(e.target.checked)} /> {T("칼날에 붙이기 — 근처의 밝은 칼날 픽셀로 점을 옮김")}
      </label>
      <label className="fld" title={T('찍은 두 프레임 사이가 이 이하일 때만 채워요. 멀면 고리를 빼요')}>
        <span className="lb">{T("사이 채우기 (프레임)")}</span>
        <NumberField value={d.fx.gap} int step={1} width={60} onChange={(v) => fx({ gap: Math.max(0, Math.min(20, Math.round(v ?? DEFAULT_FX.gap))) })} />
      </label>
      <label className="fld" title={T('원작처럼 무기 가운데부터 위·아래로 번갈아 늘어나요 (최대 5)')}>
        <span className="lb">{T("망 개수")}</span>
        <NumberField value={d.fx.count} int step={1} width={60} onChange={(v) => fx({ count: Math.max(1, Math.min(5, Math.round(v ?? 1))) })} />
      </label>
      <label className="fld">
        <span className="lb">{T("색")}</span>
        <input type="color" className="field" value={d.fx.color} onChange={(e) => fx({ color: e.target.value })} />
      </label>
      <label className="fld">
        <span className="lb">{T("고리 크기 (px)")}</span>
        <NumberField value={d.fx.size} step={1} width={60} onChange={(v) => fx({ size: Math.max(2, v ?? DEFAULT_FX.size) })} />
      </label>
      <label className="fld" title={T('무기 길이 대비')}>
        <span className="lb">{T("고리 사이")}</span>
        <NumberField value={d.fx.spacing} step={0.02} width={60} onChange={(v) => fx({ spacing: Math.max(0, v ?? DEFAULT_FX.spacing) })} />
      </label>
      <label className="fld" title={T('작을수록 옆에서 본 것처럼 납작해요')}>
        <span className="lb">{T("납작함")}</span>
        <NumberField value={d.fx.ratio} step={0.05} width={60} onChange={(v) => fx({ ratio: Math.max(0.05, Math.min(1, v ?? DEFAULT_FX.ratio)) })} />
      </label>
      <label className="fld">
        <span className="lb">{T("굵기 (px)")}</span>
        <NumberField value={d.fx.width} step={0.5} width={60} onChange={(v) => fx({ width: Math.max(0.5, v ?? DEFAULT_FX.width) })} />
      </label>
      <label className="fld">
        <span className="lb">{T("번짐 (px)")}</span>
        <NumberField value={d.fx.glow} step={1} width={60} onChange={(v) => fx({ glow: Math.max(0, v ?? DEFAULT_FX.glow) })} />
      </label>
      <div className="acts">
        <button className="btn small ghost" onClick={() => w.change({ ...d, fx: { ...DEFAULT_FX } })}>
          {T("원작 값으로")}
        </button>
      </div>
      <label className="check">
        <input type="checkbox" checked={w.preview} onChange={(e) => w.setPreview(e.target.checked)} /> {T("무대에 미리보기")}
      </label>

      <div className="acts">
        <button className="btn small primary" disabled={!!busy} onClick={doBake}>
          {w.baked ? T('다시 굽기') : T('그림에 굽기')}
        </button>
        <button className="btn small" disabled={!!busy || !w.baked} onClick={doRestore}>
          {T("원본으로 되돌리기")}
        </button>
      </div>
      {busy && <div className="faint">{busy}</div>}
      <p className="faint">
        {w.baked
          ? T("지금 무대에는 원본(_src/) 위에 미리보기를 보여 줘요. 점이나 설정을 바꾸면 [다시 굽기] 를 눌러야 게임 그림에 들어가요.")
          : T("굽기 전 원본은 이 모션 폴더의 _src/ 에 한 번만 남겨요. 게임은 폴더 맨 위 PNG 만 읽어서 _src/ 는 안 보여요.")}
      </p>
    </div>
  )
}
