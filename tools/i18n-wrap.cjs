// 한국어 화면 글자를 t('…') 로 감싸는 일회용 코드모드. 한국어 원문이 곧 번역 키다.
// node tools/i18n-wrap.cjs [--write] 파일...   → 바뀐 곳과 키 목록(stdout JSON)
const ts = require('../web/node_modules/typescript')
const fs = require('fs')
const path = require('path')

const HANGUL = /[가-힣]/
const write = process.argv.includes('--write')
const files = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const keys = new Set()

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8')
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const edits = [] // [start, end, text]

  const skipParent = (n) => {
    const p = n.parent
    if (!p) return true
    if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p)) return true
    if (ts.isLiteralTypeNode(p)) return true
    if (ts.isPropertyAssignment(p) && p.name === n) return true
    if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(p.operatorToken.kind)) return true
    if (ts.isCaseClause(p)) return true
    if (ts.isElementAccessExpression(p)) return true
    // 이미 t('…') 안
    if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === 'T') return true
    return false
  }

  const visit = (n) => {
    if (ts.isStringLiteral(n) && HANGUL.test(n.text) && !skipParent(n)) {
      keys.add(n.text)
      const inJsxAttr = ts.isJsxAttribute(n.parent)
      const call = n.text.includes("'") ? `T(${JSON.stringify(n.text)})` : `T(${JSON.stringify(n.text).replace(/^"|"$/g, "'").replace(/\\"/g, '"')})`
      edits.push([n.getStart(), n.getEnd(), inJsxAttr ? `{${call}}` : call])
      return
    }
    if (ts.isNoSubstitutionTemplateLiteral(n) && HANGUL.test(n.text) && !skipParent(n)) {
      keys.add(n.text)
      edits.push([n.getStart(), n.getEnd(), `T(${JSON.stringify(n.text)})`])
      return
    }
    if (ts.isTemplateExpression(n) && HANGUL.test(n.getText()) && !skipParent(n)) {
      let key = n.head.text
      const args = []
      n.templateSpans.forEach((s, i) => {
        key += `{${i}}` + s.literal.text
        args.push(s.expression.getText())
      })
      if (HANGUL.test(key)) {
        keys.add(key)
        edits.push([n.getStart(), n.getEnd(), `T(${JSON.stringify(key)}, ${args.join(', ')})`])
        return
      }
    }
    if (ts.isJsxText(n) && HANGUL.test(n.text)) {
      const raw = n.text
      const lead = raw.match(/^\s*/)[0]
      const trail = raw.match(/\s*$/)[0]
      const body = raw.trim().replace(/\s+/g, ' ')
      keys.add(body)
      // JSX 텍스트 앞뒤 공백 의미 유지: 줄바꿈이 없는 공백은 문자열로 살린다
      const sp = (w) => (w && !w.includes('\n') ? `{' '}` : w)
      edits.push([n.getStart(), n.getEnd(), `${sp(lead)}{T(${JSON.stringify(body)})}${sp(trail)}`])
      return
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  if (!edits.length) continue
  edits.sort((a, b) => b[0] - a[0])
  let out = src
  for (const [s, e, txt] of edits) out = out.slice(0, s) + txt + out.slice(e)
  // import { t } 추가
  const rel = path.relative(path.dirname(file), path.resolve(__dirname, '../web/src/i18n')).replace(/\\/g, '/')
  const imp = `import { T } from '${rel.startsWith('.') ? rel : './' + rel}'\n`
  if (!/import \{ T \} from/.test(out)) {
    const m = out.match(/^(?:\/\/.*\n)*/)
    const at = m ? m[0].length : 0
    out = out.slice(0, at) + imp + out.slice(at)
  }
  process.stderr.write(`${file}: ${edits.length}곳\n`)
  if (write) fs.writeFileSync(file, out)
}
process.stdout.write(JSON.stringify([...keys], null, 1))
