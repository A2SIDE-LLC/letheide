import { T } from './i18n'
import { useEffect, useRef } from 'react'
import { monaco } from './monacoSetup'
import { scanScalars } from './jsonscan'

export interface Doc {
  path: string
  model: monaco.editor.ITextModel
  saved: number // 저장 시점 alternativeVersionId
  readOnly?: boolean
  viewState?: monaco.editor.ICodeEditorViewState | null
}

export function langOf(path: string) {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  return ({ json: 'json', lua: 'lua', txt: 'plaintext', md: 'markdown', cs: 'csharp', xml: 'xml', yaml: 'yaml', yml: 'yaml' } as Record<string, string>)[ext] ?? 'plaintext'
}

export function makeDoc(path: string, text: string, readOnly = false): Doc {
  const uri = monaco.Uri.from({ scheme: 'letheide', path: (readOnly ? '/dump/' : '/mods/') + path })
  const old = monaco.editor.getModel(uri)
  old?.dispose()
  const model = monaco.editor.createModel(text, langOf(path), uri)
  model.updateOptions({ tabSize: 2, insertSpaces: true })
  return { path, model, saved: model.getAlternativeVersionId(), readOnly }
}

let shared: monaco.editor.IStandaloneCodeEditor | null = null
export function activeEditor() {
  return shared
}

interface Props {
  doc: Doc
  onSave: () => void
  onCursorKey?: (info: string) => void
  reveal?: { line: number; col: number; n: number }
}

export function CodeEditor({ doc, onSave, onCursorKey, reveal }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const ed = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const saveRef = useRef(onSave)
  saveRef.current = onSave
  const cursorRef = useRef(onCursorKey)
  cursorRef.current = onCursorKey

  useEffect(() => {
    const e = monaco.editor.create(host.current!, {
      theme: 'lethe',
      automaticLayout: true,
      fontFamily: "'JetBrains Mono', 'D2Coding', Consolas, monospace",
      fontSize: 13,
      minimap: { enabled: true, renderCharacters: false, maxColumn: 80 },
      scrollBeyondLastLine: false,
      inlayHints: { enabled: 'on', fontSize: 11.5 },
      bracketPairColorization: { enabled: true },
      formatOnPaste: false,
      quickSuggestions: { strings: true, other: true, comments: false },
      suggest: { showWords: false, filterGraceful: true },
      folding: true,
      foldingStrategy: 'indentation',
      stickyScroll: { enabled: true },
      unicodeHighlight: { ambiguousCharacters: false },
      fixedOverflowWidgets: true,
    })
    e.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveRef.current())
    e.addAction({
      id: 'letheide.format',
      label: T('문서 정리 (들여쓰기)'),
      keybindings: [monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.KeyF],
      run: (x) => x.getAction('editor.action.formatDocument')?.run(),
    })
    e.addAction({
      id: 'letheide.foldEntries',
      label: T('항목 전부 접기 (list 안)'),
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.BracketLeft],
      run: (x) => x.getAction('editor.foldLevel3')?.run(),
    })
    e.addAction({
      id: 'letheide.lookup',
      label: T('사전에서 찾기'),
      keybindings: [monaco.KeyCode.F12],
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 0,
      run: (x) => {
        const m = x.getModel()
        const p = x.getPosition()
        if (!m || !p) return
        const off = m.getOffsetAt(p)
        const hit = scanScalars(m.getValue()).find((h) => h.start <= off && off <= h.end)
        const q = hit ? hit.value : m.getWordAtPosition(p)?.word
        if (q) window.dispatchEvent(new CustomEvent('letheide:lookup', { detail: q }))
      },
    })
    e.onDidChangeCursorPosition(() => {
      const p = e.getPosition()
      if (p) cursorRef.current?.(`${p.lineNumber}:${p.column}`)
    })
    ed.current = e
    shared = e
    return () => {
      e.dispose()
      if (shared === e) shared = null
    }
  }, [])

  useEffect(() => {
    const e = ed.current
    if (!e) return
    const prev = e.getModel()
    if (prev === doc.model) return
    e.setModel(doc.model)
    e.updateOptions({ readOnly: !!doc.readOnly })
    if (doc.viewState) e.restoreViewState(doc.viewState)
    e.focus()
    return () => {
      doc.viewState = e.saveViewState()
    }
  }, [doc])

  useEffect(() => {
    if (!reveal || !ed.current) return
    ed.current.revealLineInCenter(reveal.line)
    ed.current.setPosition({ lineNumber: reveal.line, column: reveal.col })
    ed.current.focus()
  }, [reveal?.n])

  return <div className="fill" ref={host} />
}

/** 지금 커서 자리에 글자 넣기 */
export function insertAtCursor(text: string) {
  const e = shared
  if (!e) return false
  const sel = e.getSelection()
  if (!sel) return false
  e.executeEdits('letheide', [{ range: sel, text, forceMoveMarkers: true }])
  e.focus()
  return true
}
