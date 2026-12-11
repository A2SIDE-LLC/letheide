import { T, TS } from './i18n'
import * as monaco from 'monaco-editor'
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker'
import { contextAt, scanScalars, spotAt, type ScalarHit, type Spot } from './jsonscan'
import { KIND_FOLDER, KIND_LABEL, Lookup, MOTION_NAMES, cleanDesc, dataFolderOf, localeFileOf } from './lethe'
import motionSchema from './schemas/motion-skill.schema.json'
import animationSchema from './schemas/animation.schema.json'
import appearanceSchema from './schemas/appearance.schema.json'

self.MonacoEnvironment = {
  getWorker(_id: string, label: string) {
    return label === 'json' ? new jsonWorker() : new editorWorker()
  },
}

let lookup: Lookup | null = null
export function setLookup(l: Lookup | null) {
  lookup = l
  hintsChanged.fire()
}
const hintsChanged = new monaco.Emitter<void>()

/** 원작 통계 (서버 /api/hints). 폴더마다 한 번 받아 둔다 */
export interface DataHints {
  objects: Record<string, number>
  next: Record<string, Record<string, { v: string; n: number }[]>>
  values: Record<string, { v: string; n: number }[]>
  kinds: Record<string, string>
  examples: Record<string, unknown[]>
}
const dataHints = new Map<string, DataHints>()
export function setDataHints(folder: string, h: DataHints) {
  dataHints.set(folder, h)
}
export function hasDataHints(folder: string) {
  return dataHints.has(folder)
}
function hintsFor(model: monaco.editor.ITextModel) {
  if (!model.uri.path.startsWith('/mods/')) return undefined
  const f = dataFolderOf(modelPath(model))
  return f ? dataHints.get(f) : undefined
}

/** 그 키에 넣을 기본값: 원작에서 가장 많이 쓴 값, 없으면 모양에 맞는 빈 값 */
function typicalValue(h: DataHints, kp: string) {
  const kind = h.kinds[kp]
  if (kind === 'object') return '{}'
  if (kind === 'array') return '[]'
  const v = h.values[kp]?.[0]?.v
  if (v !== undefined) return v
  return ({ string: '""', number: '0', bool: 'false', null: 'null' } as Record<string, string>)[kind] ?? '""'
}

/** 원작 예시를 지금 들여쓰기에 맞춰 편다. inner 면 바깥 { } 를 뺀다 */
function exampleText(ex: unknown, indent: string, unit: string, inner: boolean) {
  const lines = JSON.stringify(ex, null, unit).split('\n')
  const body = inner ? lines.slice(1, -1).map((l) => l.slice(unit.length)) : lines
  return body.map((l, i) => (i === 0 ? l : indent + l)).join('\n')
}

/** 회색 글씨 추천: 다음 키 / 자주 쓰는 값 / 원작 항목 통째 */
function inlineSuggestions(model: monaco.editor.ITextModel, position: monaco.Position): string[] {
  const h = hintsFor(model)
  if (!h) return []
  const offset = model.getOffsetAt(position)
  const line = model.getLineContent(position.lineNumber)
  const before = line.slice(0, position.column - 1)
  const after = line.slice(position.column - 1)
  const sp: Spot = spotAt(model.getValue(), offset)
  const opts = model.getOptions()
  const unit = opts.insertSpaces ? ' '.repeat(opts.tabSize) : '\t'
  const indent = before.match(/^\s*/)![0]
  const out: string[] = []

  // 키 뒤 값 자리:  "defType": |
  if (sp.container === '{' && sp.valueKey && /:\s*$/.test(before) && after.trim() === '') {
    const kp = sp.path + '/' + sp.valueKey
    if (h.values[kp] || h.kinds[kp]) {
      const v = typicalValue(h, kp)
      out.push(v + (sp.nextChar === '"' ? ',' : ''))
    }
    return out
  }
  // 빈 줄에서만 (줄 끝에 무언가 쓰는 중이면 방해하지 않는다)
  if (before.trim() !== '' || after.trim() !== '') return out

  if (sp.container === '{' && (sp.prevChar === '{' || sp.prevChar === ',')) {
    if (sp.keys.size === 0) {
      for (const ex of h.examples[sp.path] ?? []) out.push(exampleText(ex, indent, unit, true))
    }
    const next = (h.next[sp.path]?.[sp.prevKey] ?? []).map((c) => c.v)
    // 앞 키에서 이어지는 게 없으면, 이 자리에 오는 키 전체를 많이 쓰는 순으로
    const all = Object.values(h.next[sp.path] ?? {})
      .flat()
      .sort((a, b) => b.n - a.n)
      .map((c) => c.v)
    const key = [...next, ...all].find((k) => !sp.keys.has(k))
    if (key) out.unshift(`"${key}": ${typicalValue(h, sp.path + '/' + key)}` + (sp.nextChar === '"' ? ',' : ''))
  } else if (sp.container === '[' && (sp.prevChar === '[' || sp.prevChar === ',')) {
    for (const ex of h.examples[sp.path] ?? []) out.push(exampleText(ex, indent, unit, false) + (sp.nextChar === '{' ? ',' : ''))
  }
  return out
}

/** 자주 쓰는 값 순위 (따옴표 벗긴 값 → 쓰인 횟수) */
function valueFreq(model: monaco.editor.ITextModel, offset: number, key: string) {
  const h = hintsFor(model)
  const m = new Map<string, number>()
  if (!h) return m
  const sp = spotAt(model.getValue(), offset)
  for (const c of h.values[sp.path + '/' + key] ?? []) m.set(c.v.replace(/^"|"$/g, ''), c.n)
  return m
}

const NUMERIC_KINDS = new Set(['skill', 'passive', 'personality', 'ego', 'enemy', 'abnormality', 'egogift', 'character'])

const LOCALE_KIND: Record<string, string> = {
  personalityList: 'personality',
  skillList: 'skill',
  passiveList: 'passive',
  bufList: 'buff',
  egoList: 'ego',
  enemyList: 'enemy',
  characterList: 'character',
  keywordList: 'keyword',
}

const folderKind = Object.fromEntries(Object.entries(KIND_FOLDER).map(([k, v]) => [v, k]))

export function modelPath(model: monaco.editor.ITextModel): string {
  return decodeURIComponent(model.uri.path.replace(/^\/mods\//, ''))
}

/** "id" 키가 무엇의 ID 인지는 파일 위치로 정한다 */
function kindForKey(model: monaco.editor.ITextModel, key: string): string | undefined {
  if (!lookup) return undefined
  if (key === 'id') {
    const p = modelPath(model)
    const f = dataFolderOf(p)
    if (f && folderKind[f]) return folderKind[f]
    const lf = localeFileOf(p)
    if (lf && LOCALE_KIND[lf.file]) return LOCALE_KIND[lf.file]
    return undefined
  }
  return lookup.kindOfKey(key)
}

const scanCache = new WeakMap<monaco.editor.ITextModel, { v: number; hits: ScalarHit[] }>()
function scalars(model: monaco.editor.ITextModel): ScalarHit[] {
  const c = scanCache.get(model)
  const v = model.getVersionId()
  if (c && c.v === v) return c.hits
  const hits = scanScalars(model.getValue())
  scanCache.set(model, { v, hits })
  return hits
}

function md(s: string) {
  return { value: s, supportHtml: false }
}

function entryMarkdown(kind: string, id: string, isNew: boolean) {
  if (!lookup) return []
  const e = lookup.get(kind, id)
  const parts = []
  if (e) {
    parts.push(md(`**${KIND_LABEL[kind] ?? kind}** \`${id}\`${e.name ? ' — ' + e.name : ''}`))
    if (e.extra) parts.push(md(e.extra))
    const d = cleanDesc(e.desc)
    if (d) parts.push(md(d.replace(/\n/g, '  \n')))
    if (kind === 'script') {
      const s = lookup.ix.samples[id]
      if (s) parts.push(md(T('원작에서 쓰인 모양:\n```json\n') + s + '\n```'))
    }
  } else if (isNew) {
    parts.push(md(T("**{0}** `{1}` — 원작에 없는 새 ID", KIND_LABEL[kind] ?? kind, id)))
  }
  return parts
}

export function setupMonaco() {
  monaco.editor.defineTheme('lethe', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'string.key.json', foreground: 'd8b98a' },
      { token: 'string.value.json', foreground: 'c9c99a' },
      { token: 'number', foreground: 'e3b229' },
      { token: 'keyword.json', foreground: 'e0745f' },
    ],
    colors: {
      'editor.background': '#0b0908',
      'editor.lineHighlightBackground': '#17110e',
      'editor.lineHighlightBorder': '#00000000',
      'editorLineNumber.foreground': '#4a3b31',
      'editorLineNumber.activeForeground': '#e3b229',
      'editorInlayHint.foreground': '#8c7a66',
      'editorInlayHint.background': '#00000000',
      'editorGhostText.foreground': '#7d6a57',
      'editorGutter.background': '#0b0908',
      'editor.selectionBackground': '#6b4a1660',
      'editorCursor.foreground': '#e3b229',
      'editorIndentGuide.background1': '#221a15',
      'editorIndentGuide.activeBackground1': '#45342a',
      'editorBracketMatch.border': '#e3b22988',
      'editorBracketMatch.background': '#00000000',
      'editorWidget.background': '#15100d',
      'editorWidget.border': '#45342a',
      'editorSuggestWidget.background': '#15100d',
      'editorSuggestWidget.border': '#45342a',
      'editorSuggestWidget.selectedBackground': '#3b2a0c',
      'editorSuggestWidget.highlightForeground': '#e3b229',
      'editorHoverWidget.background': '#15100d',
      'editorHoverWidget.border': '#45342a',
      'scrollbarSlider.background': '#3a2c2366',
      'scrollbarSlider.hoverBackground': '#5a443099',
      'minimap.background': '#0b0908',
    },
  })

  monaco.languages.json.jsonDefaults.setDiagnosticsOptions({
    validate: true,
    allowComments: true,
    trailingCommas: 'warning',
    enableSchemaRequest: false,
    schemaValidation: 'warning',
    schemas: baseSchemas(),
  })

  monaco.languages.registerCompletionItemProvider('json', {
    triggerCharacters: ['"', ':', ' ', ','],
    provideCompletionItems(model, position) {
      if (!lookup) return { suggestions: [] }
      const offset = model.getOffsetAt(position)
      const text = model.getValue()
      const ctx = contextAt(text, offset)
      if (ctx.isKey || !ctx.key) return { suggestions: [] }
      const word = model.getWordUntilPosition(position)
      // 따옴표 안인가
      const line = model.getLineContent(position.lineNumber).slice(0, position.column - 1)
      const quoteCount = (line.match(/(?<!\\)"/g) || []).length
      const inQuote = quoteCount % 2 === 1
      let range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn)
      if (inQuote) {
        const q = line.lastIndexOf('"')
        const rest = model.getLineContent(position.lineNumber).slice(position.column - 1)
        const close = rest.indexOf('"')
        range = new monaco.Range(position.lineNumber, q + 2, position.lineNumber, close >= 0 ? position.column + close : word.endColumn)
      }
      const kind = kindForKey(model, ctx.key)
      const out: monaco.languages.CompletionItem[] = []
      const freq = valueFreq(model, offset, ctx.key)
      const rank = [...freq.keys()]
      const often = (v: string) => (freq.has(v) ? T("원작 {0}곳", freq.get(v)) : '')
      const sortBy = (v: string, fallback: string) => (freq.has(v) ? '0' + String(rank.indexOf(v)).padStart(3, '0') : '1' + fallback)
      if (kind) {
        const es = lookup.ix.kinds[kind] || []
        const numeric = NUMERIC_KINDS.has(kind)
        for (const e of es) {
          const label = e.name ? `${e.id}  ${e.name}` : e.id
          out.push({
            label: { label: e.id, detail: often(e.id) ? '  ' + often(e.id) : undefined, description: e.name || e.extra || '' },
            kind: monaco.languages.CompletionItemKind.Value,
            filterText: `${e.id} ${e.name ?? ''}`,
            insertText: inQuote || numeric ? e.id : `"${e.id}"`,
            detail: KIND_LABEL[kind],
            documentation: e.desc ? cleanDesc(e.desc) : e.extra,
            range,
            sortText: sortBy(e.id, label),
          })
        }
        return { suggestions: out, incomplete: false }
      }
      const en = lookup.ix.enums[ctx.key]
      if (en) {
        en.forEach((v, i) =>
          out.push({
            label: { label: v, description: often(v) },
            kind: monaco.languages.CompletionItemKind.EnumMember,
            insertText: inQuote ? v : `"${v}"`,
            range,
            sortText: sortBy(v, String(i).padStart(4, '0')),
          }),
        )
        return { suggestions: out }
      }
      // ID 도 정해진 목록도 아니면, 원작에서 이 키에 자주 쓴 값을 그대로
      for (const [v, n] of freq) {
        const isStr = !/^(-?[\d.]+|true|false|null)$/.test(v)
        if (inQuote && !isStr) continue
        out.push({
          label: { label: v, description: T("원작 {0}곳", n) },
          kind: monaco.languages.CompletionItemKind.Value,
          insertText: inQuote || !isStr ? v : `"${v}"`,
          range,
          sortText: sortBy(v, v),
        })
      }
      return { suggestions: out }
    },
  })

  monaco.languages.registerInlineCompletionsProvider('json', {
    provideInlineCompletions(model, position) {
      const range = new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column)
      return { items: inlineSuggestions(model, position).map((insertText) => ({ insertText, range })) }
    },
    freeInlineCompletions() {},
  })

  monaco.languages.registerHoverProvider('json', {
    provideHover(model, position) {
      if (!lookup) return null
      const off = model.getOffsetAt(position)
      const hit = scalars(model).find((h) => h.start <= off && off <= h.end)
      if (!hit) return null
      const kind = kindForKey(model, hit.key)
      const range = monaco.Range.fromPositions(model.getPositionAt(hit.start), model.getPositionAt(hit.end))
      if (kind) {
        const contents = entryMarkdown(kind, hit.value, hit.key === 'id')
        if (contents.length) return { range, contents }
      }
      if (hit.key === 'buffKeyword' || hit.key === 'keyword') {
        const c = entryMarkdown('buff', hit.value, false)
        if (c.length) return { range, contents: c }
      }
      return null
    },
  })

  monaco.languages.registerInlayHintsProvider('json', {
    onDidChangeInlayHints: hintsChanged.event,
    provideInlayHints(model, range) {
      if (!lookup) return { hints: [], dispose() {} }
      const hints: monaco.languages.InlayHint[] = []
      const start = model.getOffsetAt(range.getStartPosition())
      const end = model.getOffsetAt(range.getEndPosition())
      for (const h of scalars(model)) {
        if (h.end < start || h.start > end) continue
        const kind = kindForKey(model, h.key)
        if (!kind || kind === 'script' || kind === 'motion') continue
        const e = lookup.get(kind, h.value)
        let label = ''
        if (e?.name) label = e.name.length > 28 ? e.name.slice(0, 27) + '…' : e.name
        else if (!e && h.key === 'id' && /^\d+$/.test(h.value)) label = T('새 ID')
        if (!label) continue
        const p = model.getPositionAt(h.end)
        hints.push({ label: ' ' + label, position: p, kind: monaco.languages.InlayHintKind.Type, paddingLeft: true })
      }
      return { hints, dispose() {} }
    },
  })
}

type SchemaEntry = { uri: string; fileMatch: string[]; schema: object }
const extraSchemas = new Map<string, SchemaEntry>()

function baseSchemas(): SchemaEntry[] {
  const motionFiles = MOTION_NAMES.flatMap((m) => [
    `**/custom_motions/*/${m}.json`,
    `**/motion_appearances/*/${m}.json`,
  ])
  return [
    { uri: 'letheide://motion-skill', fileMatch: motionFiles, schema: motionSchema },
    { uri: 'letheide://animation', fileMatch: ['**/motions/*/animation.json'], schema: animationSchema },
    { uri: 'letheide://appearance', fileMatch: ['**/motion_appearances/*/appearance.json'], schema: appearanceSchema },
  ]
}

/** custom_limbus_data/<folder>/*.json 에 원작에서 뽑은 모양(스키마)을 건다 */
function translateSchema(o: unknown): unknown {
  if (Array.isArray(o)) return o.map(translateSchema)
  if (!o || typeof o !== 'object') return o
  return Object.fromEntries(
    Object.entries(o).map(([k, v]) => [k, (k === 'description' || k === 'title') && typeof v === 'string' ? TS(v) : translateSchema(v)]),
  )
}

export function addDataSchema(folder: string, raw: object) {
  const schema = translateSchema(raw) as object
  extraSchemas.set(folder, {
    uri: `letheide://data/${folder}`,
    fileMatch: [`**/custom_limbus_data/${folder}/*.json`],
    schema,
  })
  monaco.languages.json.jsonDefaults.setDiagnosticsOptions({
    ...monaco.languages.json.jsonDefaults.diagnosticsOptions,
    schemas: [...baseSchemas(), ...extraSchemas.values()],
  })
}
export function hasDataSchema(folder: string) {
  return extraSchemas.has(folder)
}

export { monaco }
