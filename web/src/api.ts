import type { DataHints } from './monacoSetup'
import { T, TS } from './i18n'
export interface ServerState {
  hosted?: boolean
  user?: { name: string; avatar: string } | null
  letheDir: string
  ready: boolean
  mods: { name: string; disabled: boolean; files?: number; mtime?: number; opened?: number; thumb?: string }[]
  hasDump: boolean
  indexReady: boolean
  indexError: string
  lastMod: string
  lang: string
}

export interface FileNode {
  name: string
  path: string
  dir: boolean
  size?: number
  mtime?: number
  children?: FileNode[]
}

export interface Entry {
  id: string
  name?: string
  desc?: string
  extra?: string
  /** 다른 언어 이름 (사이트 언어 코드 → 이름) — 지금은 버프만 */
  names?: Record<string, string>
  file?: string
  pos?: number
}

export interface Index {
  kinds: Record<string, Entry[]>
  keyKind: Record<string, string>
  enums: Record<string, string[]>
  folders: Record<string, number>
  locales: string[]
  samples: Record<string, string>
  scriptN: Record<string, number>
  abSamples?: Record<string, string>
  abN?: Record<string, number>
}

export interface Problem {
  path: string
  line?: number
  col?: number
  severity: 'error' | 'warning' | 'info'
  message: string
  fix?: 'locale-by-id'
}

export interface SiteInfo {
  hosted: boolean
  discord: boolean
  devLogin: boolean
  user?: { name: string; avatar: string; mcpUrl: string; hasDump: boolean }
}

export interface LinkJob {
  id: string
  kind: string
  dir: string
  status: 'queued' | 'running' | 'done' | 'failed'
  log?: string
  out?: string
  updated: number
}

export interface ImportedMod {
  name: string
  from: string
  files: number
  bytes: number
  skipped?: string[]
}

export interface LinkStatus {
  connected: boolean
  seen: number
  unityVersion: string
  info: {
    version: string
    os: string
    letheDir: string
    unity: string
    unityMsg: string
    viewer?: string
    localMods?: { name: string; files: number; bytes: number }[]
    synced: number
    gen?: number
    game?: { running: boolean; started?: number; needRestart?: string; plugin?: string; test?: { id: string; step: string; round: number; status: string; wait?: string } }
  }
  jobs: LinkJob[]
}

export interface TestItem {
  id: string
  created: number
  status?: string
  reason?: string
  rounds?: number
  shots?: number
}

export interface TestDetail {
  result: { id: string; status: string; reason: string; rounds: number; shots: string[]; shotsGone?: number }
  summary: string
}

export interface ApplyStatus {
  auto: boolean
  gen: number
  applied: boolean
  at: number
  changed: number
}

export class AuthError extends Error {}

// 사이트 모드는 상태를 바꾸는 요청에 이 헤더가 있어야 받아 준다 (CSRF 막기)
function f(url: string, init: RequestInit = {}) {
  return fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), 'X-Lethe': '1' } })
}

async function j<T>(r: Response): Promise<T> {
  const body = await r.json().catch(() => ({}))
  if (r.status === 401) throw new AuthError(TS((body as { error?: string }).error || '') || T('로그인이 필요해요'))
  if (!r.ok) throw new Error(TS((body as { error?: string }).error || r.statusText))
  return body as T
}

const q = (p: string) => encodeURIComponent(p)

export const api = {
  state: () =>
    f('/api/state')
      .then((r) => j<ServerState>(r))
      .then((s) => ({ ...s, indexError: TS(s.indexError ?? '') })),
  setLetheDir: (path: string) =>
    f('/api/lethe-dir', { method: 'POST', body: JSON.stringify({ path }) }).then((r) => j<{ letheDir: string }>(r)),
  prefs: (p: Record<string, string>) => f('/api/prefs', { method: 'POST', body: JSON.stringify(p) }),
  index: () =>
    f('/api/index')
      .then((r) => j<{ index: Index; error: string }>(r))
      .then((x) => ({ ...x, error: TS(x.error) })),
  tree: (path: string) => f(`/api/tree?path=${q(path)}`).then((r) => j<FileNode>(r)),
  /** 없으면 빈 폴더 (404 를 콘솔에 안 남김) */
  treeSoft: (path: string) => f(`/api/tree?path=${q(path)}&soft=1`).then((r) => j<FileNode>(r)),
  /** 없으면 null (404 를 콘솔에 안 남김) */
  readSoft: (path: string) =>
    f(`/api/file?path=${q(path)}&soft=1`, { cache: 'no-store' }).then(async (r) => {
      if (r.status === 204) return null
      if (!r.ok) throw new Error(`${path}: ${r.status}`)
      return r.text()
    }),
  /** read 와 같되 없으면 콘솔에 404 를 안 남기고 던진다 (catch 로 기본값을 쓰는 곳용) */
  readIf: (path: string) =>
    api.readSoft(path).then((t) => {
      if (t == null) throw new Error(`${path}: 404`)
      return t
    }),
  read: (path: string) =>
    f(`/api/file?path=${q(path)}`, { cache: 'no-store' }).then(async (r) => {
      if (!r.ok) throw new Error(`${path}: ${r.status}`)
      return r.text()
    }),
  exists: (path: string) => f(`/api/file?path=${q(path)}`, { method: 'HEAD', cache: 'no-store' }).then((r) => r.ok),
  rawUrl: (path: string, v?: number) => `/api/file?path=${q(path)}${v ? `&v=${v}` : ''}`,
  write: (path: string, body: string | Blob | ArrayBuffer) =>
    f(`/api/file?path=${q(path)}`, { method: 'PUT', body }).then((r) =>
      j<{ ok: boolean; replaced?: boolean; converted?: string }>(r),
    ),
  mkdir: (path: string) => f(`/api/mkdir?path=${q(path)}`, { method: 'POST' }).then((r) => j(r)),
  rename: (from: string, to: string) =>
    f('/api/rename', { method: 'POST', body: JSON.stringify({ from, to }) }).then((r) => j(r)),
  trash: (path: string) => f(`/api/trash?path=${q(path)}`, { method: 'POST' }).then((r) => j<{ trash: string }>(r)),
  newMod: (name: string, template: boolean) =>
    f('/api/mods', { method: 'POST', body: JSON.stringify({ name, template }) }).then((r) => j(r)),
  importZip: (file: Blob, name: string) =>
    f(`/api/mods/import?name=${q(name)}`, { method: 'POST', body: file }).then((r) => j<{ mods: ImportedMod[]; error?: string }>(r)),
  importLocal: (name: string) =>
    f('/api/mods/import-local', { method: 'POST', body: JSON.stringify({ name }) }).then((r) => j<{ id: string }>(r)),
  deleteMod: (name: string) =>
    f('/api/mods/delete', { method: 'POST', body: JSON.stringify({ name }) }).then((r) => j<{ trash: string }>(r)),
  toggleMod: (name: string) =>
    f('/api/toggle-mod', { method: 'POST', body: JSON.stringify({ name }) }).then((r) => j<{ name: string }>(r)),
  validate: (mod: string) =>
    f(`/api/validate?mod=${q(mod)}`)
      .then((r) => j<Problem[]>(r))
      .then((ps) => (ps ?? []).map((p) => ({ ...p, message: TS(p.message) }))),
  vanilla: (file: string, pos: number) => f(`/api/vanilla?file=${q(file)}&pos=${pos}`).then((r) => j<unknown>(r)),
  dumpList: (path: string) => f(`/api/dump?path=${q(path)}`).then((r) => j<{ name: string; dir: boolean }[]>(r)),
  dumpText: (path: string) =>
    f(`/api/dump?path=${q(path)}`).then(async (r) => {
      if (!r.ok) throw new Error(`${path}: ${r.status}`)
      return r.text()
    }),
  exportUrl: (mod: string) => `/api/export?mod=${q(mod)}`,
  shape: (folder: string) => f(`/api/shape?folder=${q(folder)}`).then((r) => j<object>(r)),
  hints: (folder: string) => f(`/api/hints?folder=${q(folder)}`).then((r) => j<DataHints>(r)),
  site: () => f('/api/site').then((r) => (r.ok ? (r.json() as Promise<SiteInfo>) : ({ hosted: false } as SiteInfo))),
  logout: () => f('/auth/logout', { method: 'POST' }),
  newToken: () => f('/api/me/token', { method: 'POST' }).then((r) => j<{ mcpUrl: string }>(r)),
  uploadDump: (file: Blob) => f('/api/dump-upload', { method: 'POST', body: file }).then((r) => j<{ ok: boolean; files: number }>(r)),
  link: () =>
    f('/api/link')
      .then((r) => j<LinkStatus>(r))
      .then((s) => ({ ...s, info: { ...s.info, unityMsg: TS(s.info?.unityMsg ?? '') } })),
  applyStatus: (mod: string) => f(`/api/apply?mod=${q(mod)}`).then((r) => j<ApplyStatus>(r)),
  apply: (mod: string) => f('/api/apply', { method: 'POST', body: JSON.stringify({ mod }) }).then((r) => j<{ gen: number; connected: boolean }>(r)),
  applyRemove: (mod: string) => f('/api/apply/remove', { method: 'POST', body: JSON.stringify({ mod }) }).then((r) => j<{ gen: number; connected: boolean }>(r)),
  applyAuto: (auto: boolean) => f('/api/apply/auto', { method: 'POST', body: JSON.stringify({ auto }) }).then((r) => j<{ gen: number }>(r)),
  tests: () => f('/api/tests').then((r) => j<{ tests: TestItem[] | null }>(r)),
  test: (id: string) => f(`/api/tests/${q(id)}`).then((r) => j<TestDetail>(r)),
  testShot: (id: string, name: string) => `/api/tests/${q(id)}/${q(name)}`,
  storyPlay: (req: object) => f('/api/story/play', { method: 'POST', body: JSON.stringify(req) }).then((r) => j<{ ok: boolean; msg: string }>(r)),
  cancelTest: (id: string, game: boolean) => f(`/api/tests/${q(id)}/cancel${game ? '?game=1' : ''}`, { method: 'POST' }).then((r) => j<{ ok: boolean }>(r)),
  runTest: (req: object) => f('/api/tests', { method: 'POST', body: JSON.stringify(req) }).then((r) => j<{ id: string }>(r)),
  buildVfx: (dir: string) => f('/api/vfx/build', { method: 'POST', body: JSON.stringify({ dir }) }).then((r) => j<{ id: string; out: string }>(r)),
}
