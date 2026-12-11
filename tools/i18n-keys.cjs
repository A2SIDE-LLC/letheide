// 화면(T('…'))과 서버(Go 한국어 문자열) 번역 키를 모은다 → web/src/locales/keys.json
const ts = require('../web/node_modules/typescript')
const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')
const root = path.resolve(__dirname, '..')
const ui = new Set()
const files = execSync('ls web/src/*.ts web/src/*.tsx web/src/motion/*.ts web/src/motion/*.tsx web/src/blocks/*.ts web/src/blocks/*.tsx', { cwd: root }).toString().trim().split('\n')
for (const f of files) {
  const src = fs.readFileSync(path.join(root, f), 'utf8')
  const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'T' && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) ui.add(n.arguments[0].text)
    ts.forEachChild(n, visit)
  }
  visit(sf)
}
// 서버: 화면까지 오는 메시지가 있는 파일의 한국어 문자열 (fmt 동사 %s %d 는 그대로 둔다)
const server = new Set()
const viewer = new Set() // 에셋 보기(link/viewer.html)에 싣는 키
const goFiles = ['api.go', 'validate.go', 'index.go', 'workspace.go', 'importer.go', 'hints.go', 'shape.go', 'link.go', 'hosted.go', 'png.go', 'events.go', 'validate_units.go', 'validate_sounds.go', 'storyplay.go', 'modimport.go'].map((f) => 'server/' + f)
goFiles.push(...fs.readdirSync(path.join(root, 'link')).filter((f) => f.endsWith('.go') && !f.endsWith('_test.go')).map((f) => 'link/' + f))
for (const f of goFiles) {
  const src = fs.readFileSync(path.join(root, f), 'utf8').replace(/^\s*\/\/.*$/gm, '')
  for (const m of src.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)) {
    if (!/[가-힣]/.test(m[1])) continue
    server.add(JSON.parse('"' + m[1] + '"'))
    if (f.startsWith('link/')) viewer.add(JSON.parse('"' + m[1] + '"'))
  }
}
// 연결 프로그램의 에셋 보기(link/viewer.html): T('…') · data-t(글자) · data-ta(title·placeholder) 는 화면 키
{
  const html = fs.readFileSync(path.join(root, 'link/viewer.html'), 'utf8')
  const ent = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  const unesc = (s) => s.replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t' })[c] ?? c)
  const add = (k) => { if (k && /[가-힣]/.test(k)) { ui.add(k); viewer.add(k) } }
  for (const m of html.matchAll(/\bT\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\$]|\\.)*)`)/g)) add(unesc(m[1] ?? m[2] ?? m[3]))
  const st = html.slice(0, html.indexOf('<script>'))
  for (const m of st.matchAll(/<(\w+)\b[^>]*\sdata-t(?=[\s>])[^>]*>([^<]*)<\/\1>/g)) add(ent(m[2].trim()))
  for (const m of st.matchAll(/<\w+\b[^>]*\sdata-ta(?=[\s>])[^>]*>/g)) for (const a of m[0].matchAll(/\s(?:title|placeholder)="([^"]*)"/g)) add(ent(a[1]))
}
// 게임 플러그인(C#)이 에셋 보기로 보내는 메시지: 보간 $"소리 {x:0.00}초" 는 {…} 를 %v 로 (TS 가 그 자리를 잡는다)
function csStrings(src) {
  const out = []
  const read = (i) => {
    let interp = false, verb = false
    while (src[i] === '$' || src[i] === '@') (src[i++] === '$' ? (interp = true) : (verb = true))
    i++ // 여는 "
    let text = ''
    while (i < src.length) {
      const c = src[i]
      if (c === '"') {
        if (verb && src[i + 1] === '"') { text += '"'; i += 2; continue }
        return { text, end: i + 1 }
      }
      if (!verb && c === '\\') {
        const e = src[i + 1]
        if (e === 'u') { text += String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16)); i += 6; continue }
        text += { n: '\n', t: '\t', r: '\r', 0: '\0' }[e] ?? e; i += 2; continue
      }
      if (interp && c === '{') {
        if (src[i + 1] === '{') { text += '{'; i += 2; continue }
        let depth = 0
        i++
        while (i < src.length) {
          const d = src[i]
          if (d === '"' || ((d === '$' || d === '@') && /^[$@]{0,1}"/.test(src.slice(i + 1, i + 3)))) { const r = read(i); out.push(r.text); i = r.end; continue }
          if (d === "'") { i++; while (i < src.length && src[i] !== "'") i += src[i] === '\\' ? 2 : 1; i++; continue }
          if (d === '{' || d === '(' || d === '[') depth++
          else if (d === ')' || d === ']') depth--
          else if (d === '}') { if (depth === 0) break; depth-- }
          i++
        }
        text += '%v'; i++; continue
      }
      if (interp && c === '}' && src[i + 1] === '}') { text += '}'; i += 2; continue }
      text += c; i++
    }
    return { text, end: i }
  }
  for (let i = 0; i < src.length; ) {
    const c = src[i]
    if (c === '/' && src[i + 1] === '/') { const e = src.indexOf('\n', i); i = e < 0 ? src.length : e; continue }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 2; continue }
    if (c === "'") { i++; while (i < src.length && src[i] !== "'") i += src[i] === '\\' ? 2 : 1; i++; continue }
    if (c === '"' || ((c === '$' || c === '@') && /^[$@]{0,1}"/.test(src.slice(i + 1, i + 3)) && !/[\w]/.test(src[i - 1] || ''))) { const r = read(i); out.push(r.text); i = r.end; continue }
    i++
  }
  return out
}
for (const f of ['AssetBrowser.cs', 'AssetInspect.cs', 'AssetReplace.cs', 'AssetReplaceData.cs', 'InteropProxy.cs']) {
  for (const s of csStrings(fs.readFileSync(path.join(root, 'plugin/LetheHotEnums', f), 'utf8'))) {
    if (!/[가-힣]/.test(s)) continue
    server.add(s)
    viewer.add(s)
  }
}
const out = { ui: [...ui].sort(), server: [...server].filter((s) => !ui.has(s)).sort() }
fs.mkdirSync(path.join(root, 'web/src/locales'), { recursive: true })
fs.writeFileSync(path.join(root, 'web/src/locales/keys.json'), JSON.stringify(out, null, 1) + '\n')
// 에셋 보기용 사전 (연결 프로그램에 go:embed, locale.json?l=xx) — 늘 locales 에서 다시 만든다
const vkeys = [...viewer].sort()
const vl = {}
for (const f of fs.readdirSync(path.join(root, 'web/src/locales')).filter((f) => /^[a-z]{2}\.json$/.test(f) && f !== 'ko.json').sort()) {
  const d = JSON.parse(fs.readFileSync(path.join(root, 'web/src/locales', f), 'utf8'))
  const o = (vl[f.slice(0, 2)] = {})
  for (const k of vkeys) if (typeof d[k] === 'string' && d[k]) o[k] = d[k]
}
fs.writeFileSync(path.join(root, 'link/viewer-locales.json'), JSON.stringify(vl, null, 1) + '\n')
console.log(`화면 ${out.ui.length} · 서버 ${out.server.length} · 에셋 보기 ${vkeys.length}`)
