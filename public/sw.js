// Decipedia offline service worker.
//
// Caching policy:
//  - Static build assets (_next/static, icons, manifest): cache-first.
//  - Public article pages and public article JSON: network-first with a
//    cache fallback so previously visited articles remain readable offline.
//  - Everything else — especially /api/content/me/*, auth endpoints and any
//    non-GET request — is never cached.

const VERSION = 'decipedia-offline-v1'
const STATIC_CACHE = `${VERSION}-static`
const ARTICLE_CACHE = `${VERSION}-articles`

const STATIC_PREFIXES = ['/_next/static/', '/icon', '/apple-icon', '/manifest']
const ARTICLE_PAGE = /^\/articles\/[^/]+\/?$/
const ARTICLE_API = /^\/api\/content\/articles\/[^/]+\/?$/
const NEVER_CACHE = ['/api/content/me/', '/api/content/auth', '/api/auth']

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => !key.startsWith(VERSION)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

function isStaticAsset(url) {
  return STATIC_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))
}

function isArticleRequest(url) {
  return ARTICLE_PAGE.test(url.pathname) || ARTICLE_API.test(url.pathname)
}

function isNeverCached(url) {
  return NEVER_CACHE.some((prefix) => url.pathname.startsWith(prefix))
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (isNeverCached(url)) return

  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone()
          caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy))
        }
        return response
      })),
    )
    return
  }

  if (isArticleRequest(url)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            caches.open(ARTICLE_CACHE).then((cache) => cache.put(request, copy))
          }
          return response
        })
        .catch(() => caches.match(request).then((cached) => cached || Response.error())),
    )
  }
})
