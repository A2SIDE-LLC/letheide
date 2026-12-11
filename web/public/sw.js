// Lethe IDE 서비스 워커: 앱 설치(PWA)와 화면 껍데기 캐시만 맡는다.
// 모드 파일·API·MCP·로그인은 절대 캐시하지 않는다 (늘 서버가 정답).
const SHELL = 'letheide-shell-v1'
const STATIC = 'letheide-static-v1'
const NEVER = /^\/(api|mcp|auth|download)(\/|$)/

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.add('/')).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== SHELL && k !== STATIC).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== location.origin || NEVER.test(url.pathname)) return

  // 페이지: 늘 서버에서 새로 받고, 안 되면(오프라인) 마지막 껍데기
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((r) => {
          if (r.ok && url.pathname === '/') caches.open(SHELL).then((c) => c.put('/', r.clone()))
          return r
        })
        .catch(() => caches.match('/', { cacheName: SHELL })),
    )
    return
  }

  // 빌드 결과(/assets/ 이름에 해시가 붙음)와 아이콘: 캐시에 있으면 그것, 없으면 받아서 넣기
  if (url.pathname.startsWith('/assets/') || /^\/(icon-|favicon|apple-touch|mascot)/.test(url.pathname)) {
    e.respondWith(
      caches.open(STATIC).then((c) =>
        c.match(req).then(
          (hit) =>
            hit ||
            fetch(req).then((r) => {
              if (r.ok) c.put(req, r.clone()).then(() => trim(c))
              return r
            }),
        ),
      ),
    )
  }
})

// 배포할 때마다 해시 붙은 새 파일이 생기니, 오래된 것부터 지워 일정 개수만 남긴다
function trim(c, max = 80) {
  return c.keys().then((ks) => Promise.all(ks.slice(0, Math.max(0, ks.length - max)).map((k) => c.delete(k))))
}
