// 망(望): PNG 모션은 무기가 그림에 그려져 있어 뼈대가 없다.
// 그래서 프레임 그림마다 무기 손잡이(A)·끝(B) 두 점을 찍어 두고, 그 선에 망 고리를 끼워 그림에 합성한다.
// 원작(400012 베르길리우스 외형의 Fx_BaseFx_Mang)과 같은 구조: 반쪽 타원 호(Fx_T_Shape_Mang_RIng) 두 장이 앞(F)·뒤(B)로 고리 하나,
// 최대 5개가 무기 가운데부터 +1·-1·+2·-2 칸 순서로 늘어나고 크기는 1·1.1·1.05·0.9·0.95, 색은 (1, 0.62, 0.25).
// 점은 모션 폴더의 weapon.json 에 둔다 (Motions 는 이 파일을 안 읽는다). 좌표는 그림 픽셀(왼쪽 위 0,0).
// 합성할 땐 원본을 _src/ 에 남겨 두고 늘 원본에서 다시 굽는다 — Motions 는 폴더 맨 위 *.png 만 읽어서 _src/ 는 게임에 안 보인다.
import { api } from '../api'
import type { Anim } from './model'

export type Pt = [number, number]
export interface WPoint {
  a: Pt
  b: Pt
}
export interface WrapFx {
  count: number // 망 개수 (1~5)
  color: string
  size: number // 고리 반지름 (그림 px)
  spacing: number // 고리 사이 (무기 길이 대비)
  ratio: number // 납작함: 무기 방향 지름 / 가로 지름
  width: number // 선 굵기 (그림 px)
  glow: number // 번짐 (그림 px)
  gap: number // 찍은 프레임 사이가 이만큼(프레임 수) 이하일 때만 채운다
}
export interface WeaponData {
  keys: Record<string, WPoint> // 그림 파일 이름 → 점
  off: string[] // 고리를 끈 그림 (칼이 안 보이는 프레임)
  fx: WrapFx
}

export const DEFAULT_FX: WrapFx = { count: 3, color: '#ff9e40', size: 18, spacing: 0.18, ratio: 0.45, width: 3, glow: 10, gap: 3 }
export const WEAPON_FILE = 'weapon.json'
export const SRC_DIR = '_src'

export function parseWeapon(text: string | null): WeaponData {
  const d: WeaponData = { keys: {}, off: [], fx: { ...DEFAULT_FX } }
  if (!text) return d
  try {
    const o = JSON.parse(text)
    for (const [k, v] of Object.entries((o.keys ?? {}) as Record<string, WPoint>)) {
      if (Array.isArray(v?.a) && Array.isArray(v?.b)) d.keys[k] = { a: [+v.a[0], +v.a[1]], b: [+v.b[0], +v.b[1]] }
    }
    if (Array.isArray(o.off)) d.off = o.off.filter((x: unknown) => typeof x === 'string')
    // 아는 값만 (예전 나선 설정은 버린다)
    for (const k of Object.keys(DEFAULT_FX) as (keyof WrapFx)[]) {
      const v = o.fx?.[k]
      if (typeof v === typeof DEFAULT_FX[k]) (d.fx as unknown as Record<string, unknown>)[k] = v
    }
  } catch {
    /* 깨진 파일은 새로 시작 */
  }
  return d
}

export const serializeWeapon = (d: WeaponData) => JSON.stringify(d, null, 2) + '\n'

const lerp = (a: number, b: number, k: number) => a + (b - a) * k
const lerpPt = (p: Pt, q: Pt, k: number): Pt => [lerp(p[0], q[0], k), lerp(p[1], q[1], k)]

/** 프레임 i 의 점: 그 그림에 찍은 점, 없으면 앞뒤로 찍힌 프레임 사이(fx.gap 프레임 이하)만 고르게 채운다.
 * 찍은 범위 밖이나 사이가 먼 곳, 끈 프레임은 null — 짐작으로 붙여 고리가 허공에 뜨는 일이 없게 */
export function pointsAt(anim: Anim, d: WeaponData, i: number): { p: WPoint; keyed: boolean } | null {
  const fr = anim.frames
  if (!fr[i] || d.off.includes(fr[i].sprite)) return null
  const own = d.keys[fr[i].sprite]
  if (own) return { p: own, keyed: true }
  let lo = -1
  let hi = -1
  for (let j = i - 1; j >= 0; j--) if (d.keys[fr[j].sprite]) { lo = j; break }
  for (let j = i + 1; j < fr.length; j++) if (d.keys[fr[j].sprite]) { hi = j; break }
  if (lo < 0 || hi < 0 || hi - lo > Math.max(1, d.fx.gap) + 1) return null
  const A = d.keys[fr[lo].sprite]
  const B = d.keys[fr[hi].sprite]
  const k = (i - lo) / (hi - lo)
  return { p: { a: lerpPt(A.a, B.a, k), b: lerpPt(A.b, B.b, k) }, keyed: false }
}

/** 칼날에 붙이기: 클릭 근처의 칼날 픽셀(밝고 채도 낮은 불투명 픽셀)로 점을 옮긴다.
 * 손잡이(a)는 가장 가까운 칼날 픽셀, 끝(b)은 반경 안에서 손잡이로부터 가장 먼 칼날 픽셀. 못 찾으면 그대로 */
export function snapToBlade(px: ImageData, q: Pt, r: number, from?: Pt): Pt {
  const { width: w, height: h, data } = px
  let best: Pt | null = null
  let bestScore = -Infinity
  const x0 = Math.max(0, Math.floor(q[0] - r))
  const x1 = Math.min(w - 1, Math.ceil(q[0] + r))
  const y0 = Math.max(0, Math.floor(q[1] - r))
  const y1 = Math.min(h - 1, Math.ceil(q[1] + r))
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const dq = Math.hypot(x - q[0], y - q[1])
      if (dq > r) continue
      const o = (y * w + x) * 4
      if (data[o + 3] < 160) continue
      const R = data[o] / 255
      const G = data[o + 1] / 255
      const B = data[o + 2] / 255
      const mx = Math.max(R, G, B)
      const mn = Math.min(R, G, B)
      if (mx < 0.7 || mx - mn > 0.16) continue
      const sc = from ? Math.hypot(x - from[0], y - from[1]) - dq * 0.15 : -dq
      if (sc > bestScore) {
        bestScore = sc
        best = [x, y]
      }
    }
  return best ?? q
}

// 원작 MangEffect_0..4 의 자리(칸)와 크기
const SLOTS = [0, 1, -1, 2, -2]
const SCALES = [1, 1.1, 1.05, 0.9, 0.95]

/** g 의 좌표계 = 그림 픽셀. half: 'back' 은 그림 뒤에, 'front' 는 그림 위에 그린다 */
export function drawWrap(g: CanvasRenderingContext2D, p: WPoint, fx: WrapFx, half: 'back' | 'front') {
  const dx = p.b[0] - p.a[0]
  const dy = p.b[1] - p.a[1]
  const L = Math.hypot(dx, dy)
  if (L < 2) return
  const ang = Math.atan2(dy, dx)
  const n = Math.max(1, Math.min(5, Math.round(fx.count)))
  // 앞 반쪽 = 무기 끝(B) 쪽 호, 뒤 반쪽 = 손잡이 쪽 호
  const [a0, a1] = half === 'front' ? [-Math.PI / 2, Math.PI / 2] : [Math.PI / 2, (Math.PI * 3) / 2]
  g.save()
  g.lineCap = 'round'
  for (let k = 0; k < n; k++) {
    const s = 0.5 + SLOTS[k] * fx.spacing
    const ry = fx.size * SCALES[k]
    const rx = Math.max(0.5, ry * fx.ratio)
    g.save()
    g.translate(p.a[0] + dx * s, p.a[1] + dy * s)
    g.rotate(ang)
    const arc = () => {
      g.beginPath()
      g.ellipse(0, 0, rx, ry, 0, a0, a1)
      g.stroke()
    }
    g.globalAlpha = half === 'back' ? 0.7 : 1
    g.shadowColor = fx.color
    g.shadowBlur = fx.glow
    g.strokeStyle = fx.color
    g.lineWidth = fx.width
    arc()
    arc() // 번짐을 한 번 더 겹쳐 원작의 밝기(세기 2)에 맞춘다
    g.shadowBlur = 0
    g.strokeStyle = '#fff1dc'
    g.lineWidth = Math.max(0.6, fx.width * 0.4)
    arc()
    g.restore()
  }
  g.restore()
}

/** 원본 그림에 망을 구워 넣는다. 원본은 _src/ 에 한 번만 남기고, 다음부터는 늘 그것에서 굽는다.
 * 고리가 없는 프레임(끔·찍지 않음)은 예전에 구운 게 남지 않게 원본으로 되돌린다 */
export async function bake(folder: string, anim: Anim, d: WeaponData, onProgress?: (n: number, total: number) => void) {
  const jobs = new Map<string, WPoint | null>()
  anim.frames.forEach((f, i) => {
    const r = pointsAt(anim, d, i)
    if (r) jobs.set(f.sprite, r.p)
    else if (!jobs.has(f.sprite)) jobs.set(f.sprite, null)
  })
  await api.mkdir(`${folder}/${SRC_DIR}`).catch(() => {})
  let n = 0
  let made = 0
  for (const [sprite, p] of jobs) {
    const src = `${folder}/${SRC_DIR}/${sprite}`
    const hasSrc = await api.exists(src)
    if (!p) {
      if (hasSrc) await api.write(`${folder}/${sprite}`, await (await fetch(api.rawUrl(src, Date.now()))).blob())
      onProgress?.(++n, jobs.size)
      continue
    }
    let blob: Blob
    if (hasSrc) blob = await (await fetch(api.rawUrl(src, Date.now()))).blob()
    else {
      blob = await (await fetch(api.rawUrl(`${folder}/${sprite}`, Date.now()))).blob()
      await api.write(src, blob)
    }
    const im = await createImageBitmap(blob)
    const c = document.createElement('canvas')
    c.width = im.width
    c.height = im.height
    const g = c.getContext('2d')!
    g.drawImage(im, 0, 0)
    // 뒤 반쪽은 그림 뒤로 (투명한 곳에만 보인다), 앞 반쪽은 위로
    g.globalCompositeOperation = 'destination-over'
    drawWrap(g, p, d.fx, 'back')
    g.globalCompositeOperation = 'source-over'
    drawWrap(g, p, d.fx, 'front')
    const out = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('PNG 를 못 만들었어요'))), 'image/png'))
    await api.write(`${folder}/${sprite}`, out)
    made++
    onProgress?.(++n, jobs.size)
  }
  return made
}

/** 구운 그림을 원본으로 되돌린다 */
export async function restore(folder: string, anim: Anim) {
  let n = 0
  for (const sprite of new Set(anim.frames.map((f) => f.sprite))) {
    const src = `${folder}/${SRC_DIR}/${sprite}`
    if (!(await api.exists(src))) continue
    await api.write(`${folder}/${sprite}`, await (await fetch(api.rawUrl(src, Date.now()))).blob())
    n++
  }
  return n
}

/** 이미 구운 적이 있는지 (_src 에 원본이 있으면 지금 그림은 구운 것) */
export async function hasBaked(folder: string, anim: Anim) {
  const s = anim.frames[0]?.sprite
  return !!s && api.exists(`${folder}/${SRC_DIR}/${s}`)
}
