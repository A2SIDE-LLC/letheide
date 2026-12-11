// 화면 번역. 한국어 원문이 키, 다른 언어는 locales/<언어>.json (tools/i18n-keys.cjs 로 키를 모은다).
// 언어는 모듈을 읽을 때 한 번 정하고, 바꾸면 페이지를 새로 고친다 — 그래서 모듈 맨 위의 T() 도 안전하다.
export const LANGS = [
  { code: 'ko', name: '한국어' },
  { code: 'en', name: 'English' },
  { code: 'ja', name: '日本語' },
  { code: 'zh', name: '中文' },
  { code: 'es', name: 'Español' },
  { code: 'ru', name: 'Русский' },
] as const
export type Lang = (typeof LANGS)[number]['code']

const files = import.meta.glob<Record<string, string>>('./locales/[a-z][a-z].json', { eager: true, import: 'default' })
const KEY = 'letheide.lang'

function detect(): Lang {
  const ok = (l: string | null | undefined): l is Lang => !!l && LANGS.some((x) => x.code === l)
  try {
    const saved = localStorage.getItem(KEY)
    if (ok(saved)) return saved
  } catch {
    /* 저장소 막힘 */
  }
  if (typeof navigator === 'undefined') return 'ko'
  for (const l of navigator.languages ?? [navigator.language]) {
    const c = l.slice(0, 2).toLowerCase()
    if (ok(c)) return c
  }
  return 'en'
}

export const lang: Lang = detect()
const dict: Record<string, string> = files[`./locales/${lang}.json`] ?? {}
if (typeof document !== 'undefined') document.documentElement.lang = lang

export function setLang(l: Lang) {
  try {
    localStorage.setItem(KEY, l)
  } catch {
    /* 저장소 막힘 */
  }
  location.reload()
}

export function T(ko: string, ...args: unknown[]): string {
  const s = dict[ko] || ko
  return args.length ? s.replace(/\{(\d+)\}/g, (m, i) => (+i < args.length ? String(args[+i]) : m)) : s
}

// ── 서버가 보낸 한국어 메시지 ──
// Go 의 fmt 문자열("%s 가 없어요")은 정규식으로 바꿔 끼우고, 이어붙인 문장은 아는 조각만 바꾼다.
const VERB = /%%|%[-+ #0-9.]*[sdvqfx]/g
const patterns: { re: RegExp; to: string }[] = []
const pieces: [string, string][] = []
if (lang !== 'ko') {
  for (const [ko, to] of Object.entries(dict)) {
    if (!to) continue
    if (/%[-+ #0-9.]*[sdvqfx]/.test(ko)) {
      const src = ko
        .split(VERB)
        .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('\u0000')
      // 동사 자리는 잡고, %% 는 글자 그대로
      const verbs = ko.match(VERB) ?? []
      let i = 0
      const re = src.replace(/\u0000/g, () => (verbs[i++] === '%%' ? '%' : '([\\s\\S]+?)'))
      patterns.push({ re: new RegExp('^' + re + '$'), to })
    } else if (/[가-힣]/.test(ko) && ko.length >= 4) pieces.push([ko, to])
  }
  pieces.sort((a, b) => b[0].length - a[0].length)
}

export function TS(msg: string): string {
  if (lang === 'ko' || !msg || !/[가-힣]/.test(msg)) return msg
  if (dict[msg]) return dict[msg]
  for (const p of patterns) {
    const m = msg.match(p.re)
    if (!m) continue
    let i = 1
    // 잡힌 값이 그 자체로 아는 말(예: 스킬)이거나 또 다른 서버 문장이면 그것도 바꾼다
    return p.to.replace(VERB, (v) => (v === '%%' ? '%' : TS(m[i++] ?? '')))
  }
  let out = msg
  for (const [ko, to] of pieces) if (out.includes(ko)) out = out.split(ko).join(to)
  return out
}
