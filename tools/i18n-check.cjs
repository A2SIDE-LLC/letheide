// 번역 파일 검사: node tools/i18n-check.cjs en  → 빠진 키 · 자리표시자({0} %s %d …) 불일치 · 남은 한국어
const fs = require('fs')
const path = require('path')
const lang = process.argv[2]
const dir = path.resolve(__dirname, '../web/src/locales')
const keys = JSON.parse(fs.readFileSync(path.join(dir, 'keys.json'), 'utf8'))
const all = [...keys.ui, ...keys.server]
let tr
try {
  tr = JSON.parse(fs.readFileSync(path.join(dir, lang + '.json'), 'utf8'))
} catch (e) {
  console.log('읽기 실패: ' + e.message)
  process.exit(1)
}
const ph = (s) => (s.match(/\{\d+\}|%%|%[-+ #0-9.]*[sdvqfx]/g) || []).sort().join(' ')
const bad = []
for (const k of all) {
  const v = tr[k]
  if (typeof v !== 'string' || !v.trim()) bad.push(['빠짐', k])
  else if (ph(k) !== ph(v)) bad.push(['자리표시자', k, v])
  else if (/[가-힣]/.test(v)) bad.push(['한국어 남음', k, v])
}
const extra = Object.keys(tr).filter((k) => !all.includes(k))
for (const b of bad.slice(0, 40)) console.log(b.map((x) => JSON.stringify(x)).join('  '))
console.log(`${lang}: 키 ${all.length} · 문제 ${bad.length} · 남는 키 ${extra.length}`)
process.exit(bad.length ? 1 : 0)
