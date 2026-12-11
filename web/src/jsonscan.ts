// 가벼운 JSON(C) 토크나이저. 문서 전체를 파싱하지 않고도
// "이 값은 어떤 키에 속하나" 를 알아내려고 쓴다. 깨진 JSON 에서도 끝까지 간다.

export interface ScalarHit {
  key: string // 이 값이 속한 키 (배열 안이면 배열의 키)
  value: string // 따옴표를 벗긴 값
  isString: boolean
  start: number // 값 시작 offset (따옴표 포함)
  end: number
}

interface Frame {
  kind: '{' | '['
  key: string // 이 컨테이너가 매달린 키
  pendingKey: string // 객체 안에서 마지막으로 읽은 키
  expectValue: boolean
  keys: string[] // 객체 안에서 지금까지 읽은 키
}

function scan(text: string, onScalar: (h: ScalarHit) => void, stopAt = -1): Frame[] {
  const stack: Frame[] = []
  let i = 0
  const n = stopAt >= 0 ? Math.min(stopAt, text.length) : text.length
  const top = () => stack[stack.length - 1]
  const currentKey = () => {
    const t = top()
    if (!t) return ''
    return t.kind === '{' ? t.pendingKey : t.key
  }
  while (i < n) {
    const c = text[i]
    if (c === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++
      continue
    }
    if (c === '/' && text[i + 1] === '*') {
      i += 2
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i++
      i += 2
      continue
    }
    if (c === '"') {
      const s = i
      i++
      let val = ''
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\') {
          val += text[i + 1] ?? ''
          i += 2
          continue
        }
        if (text[i] === '\n') break
        val += text[i]
        i++
      }
      i++
      const t = top()
      if (t && t.kind === '{' && !t.expectValue) {
        t.pendingKey = val
        t.keys.push(val)
      } else if (s < n) {
        onScalar({ key: currentKey(), value: val, isString: true, start: s, end: Math.min(i, text.length) })
      }
      continue
    }
    if (c === ':') {
      const t = top()
      if (t && t.kind === '{') t.expectValue = true
      i++
      continue
    }
    if (c === ',') {
      const t = top()
      if (t && t.kind === '{') t.expectValue = false
      i++
      continue
    }
    if (c === '{' || c === '[') {
      stack.push({ kind: c, key: currentKey(), pendingKey: '', expectValue: false, keys: [] })
      i++
      continue
    }
    if (c === '}' || c === ']') {
      stack.pop()
      const t = top()
      if (t && t.kind === '{') t.expectValue = false
      i++
      continue
    }
    if (c === '-' || (c >= '0' && c <= '9') || c === 't' || c === 'f' || c === 'n') {
      const s = i
      while (i < text.length && /[-+.\w]/.test(text[i])) i++
      if (s < n) onScalar({ key: currentKey(), value: text.slice(s, i), isString: false, start: s, end: i })
      continue
    }
    i++
  }
  return stack
}

export function scanScalars(text: string): ScalarHit[] {
  const out: ScalarHit[] = []
  scan(text, (h) => out.push(h))
  return out
}

/** offset 위치(값을 쓰는 중)가 어떤 키의 값인지. 키를 쓰는 중이면 isKey=true */
export function contextAt(text: string, offset: number): { key: string; isKey: boolean; path: string[] } {
  // 지금 따옴표 안이면(줄 안에서 앞쪽 따옴표 개수가 홀수) 가장 가까운 여는 따옴표 직전까지만 훑는다
  let count = 0
  let nearest = -1
  for (let k = offset - 1; k >= 0 && text[k] !== '\n'; k--) {
    if (text[k] === '"' && text[k - 1] !== '\\') {
      count++
      if (nearest < 0) nearest = k
    }
  }
  const s = count % 2 === 1 ? nearest : offset
  const stack = scan(text, () => {}, s)
  const t = stack[stack.length - 1]
  const path = stack.map((f) => f.key).filter(Boolean)
  if (!t) return { key: '', isKey: false, path }
  if (t.kind === '{') return { key: t.expectValue ? t.pendingKey : '', isKey: !t.expectValue, path }
  return { key: t.key, isKey: false, path }
}

/** 추천용 위치 정보. path 는 객체 키를 / 로 이은 것(배열은 건너뜀) — 서버 /api/hints 와 같은 규칙 */
export interface Spot {
  container: '{' | '[' | ''
  path: string
  valueKey: string // 키 뒤 ':' 다음, 값을 쓸 자리면 그 키
  prevKey: string // 이 객체에서 커서 앞의 마지막 키
  keys: Set<string> // 이 객체에 이미 있는 키 (커서 뒤 포함)
  prevChar: string // 커서 앞 공백 아닌 글자
  nextChar: string // 커서 뒤 공백 아닌 글자
  empty: boolean // 컨테이너가 비어 있나
}

export function spotAt(text: string, offset: number): Spot {
  const stack = scan(text, () => {}, offset)
  let path = ''
  for (let i = 1; i < stack.length; i++) if (stack[i - 1].kind === '{') path += '/' + stack[i].key
  const t = stack[stack.length - 1]
  let p = offset - 1
  while (p >= 0 && /\s/.test(text[p])) p--
  let q = offset
  while (q < text.length && /\s/.test(text[q])) q++
  const keys = new Set(t?.keys ?? [])
  if (t?.kind === '{') for (const k of keysAfter(text, offset)) keys.add(k)
  const prevChar = text[p] ?? ''
  const nextChar = text[q] ?? ''
  return {
    container: t?.kind ?? '',
    path,
    valueKey: t?.kind === '{' && t.expectValue ? t.pendingKey : '',
    prevKey: t?.kind === '{' ? (t.expectValue ? t.keys[t.keys.length - 2] ?? '' : t.pendingKey) : '',
    keys,
    prevChar,
    nextChar,
    empty: (prevChar === '{' || prevChar === '[') && (nextChar === '}' || nextChar === ']'),
  }
}

/** offset 부터 지금 객체가 닫힐 때까지 같은 깊이의 키들 */
function keysAfter(text: string, offset: number): string[] {
  const out: string[] = []
  let depth = 0
  for (let i = offset; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      let j = i + 1
      let val = ''
      while (j < text.length && text[j] !== '"' && text[j] !== '\n') {
        if (text[j] === '\\') j++
        else val += text[j]
        j++
      }
      if (depth === 0) {
        let k = j + 1
        while (k < text.length && /\s/.test(text[k])) k++
        if (text[k] === ':') out.push(val)
      }
      i = j
    } else if (c === '{' || c === '[') depth++
    else if (c === '}' || c === ']') {
      if (depth === 0) break
      depth--
    }
  }
  return out
}
