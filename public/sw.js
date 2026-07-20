// Service Worker for RepairDesk PWA.
//
// Strategy (audit fix: was cache-first for everything, with no activate
// handler, so returning users never saw new deploys):
//
//   Navigation (HTML)            -> network-first, fall back to cache, then
//                                   a minimal offline page if both fail.
//   Static assets (_next/static) -> stale-while-revalidate. These URLs are
//                                   content-hashed, so caching is safe.
//   Same-origin API (/api/*)     -> network-only, never cached.
//   Cross-origin (Supabase/S3)   -> network-only, never cached.
//
// CACHE_NAME is bumped on every behavior change so the activate handler
// purges older caches on existing clients.

const CACHE_NAME = 'repairdesk-v2'
const STATIC_CACHE = `${CACHE_NAME}-static`
const PAGES_CACHE = `${CACHE_NAME}-pages`

// Same-origin path prefixes that are safe to cache (content-hashed).
const STATIC_PREFIXES = ['/_next/static/']

// Install: take over immediately. We do NOT precache /, /login, etc. —
// network-first navigations make that unnecessary and a stale precache
// is worse than none.
self.addEventListener('install', (event) => {
  self.skipWaiting()
  // No precache work to wait on, but keep the event alive until any
  // future precache settles.
  event.waitUntil(Promise.resolve())
})

// Activate: claim all open clients so the new SW controls them on their
// next navigation, and purge any cache that isn't part of this version.
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([STATIC_CACHE, PAGES_CACHE])
    const keys = await caches.keys()
    await Promise.all(
      keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))
    )
    await self.clients.claim()
  })())
})

// Helpers ---------------------------------------------------------------------

function isStaticAsset(url) {
  if (url.origin !== self.location.origin) return false
  return STATIC_PREFIXES.some((p) => url.pathname.startsWith(p))
}

function isSameOriginApi(url) {
  return url.origin === self.location.origin && url.pathname.startsWith('/api/')
}

// Minimal offline page returned only when a navigation fails AND no cached
// HTML is available. Kept inline so we don't need an extra route.
function offlineResponse() {
  const html = `<!doctype html><html lang="th"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>RepairDesk — ออฟไลน์</title>
    <style>
      body{font-family:system-ui,sans-serif;background:#f8fafc;color:#0f172a;
        display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:1rem}
      .card{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:2rem;
        max-width:420px;text-align:center}
      h1{font-size:1.25rem;margin:0 0 .5rem}
      p{color:#64748b;margin:0 0 1rem;font-size:.95rem;line-height:1.5}
      button{background:#2563eb;color:#fff;border:0;border-radius:8px;
        padding:.6rem 1.2rem;font-size:.95rem;cursor:pointer}
    </style></head>
    <body><div class="card">
      <h1>📶 ไม่สามารถเชื่อมต่อได้</h1>
      <p>คุณกำลังออฟไลน์อยู่ กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ตแล้วลองอีกครั้ง</p>
      <button onclick="location.reload()">ลองอีกครั้ง</button>
    </div></body></html>`
  return new Response(html, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

// Strategies ------------------------------------------------------------------

// Network-first for navigations. Caches the latest successful HTML so the
// next offline load has something to show.
async function handleNavigation(request) {
  try {
    const res = await fetch(request)
    if (res && res.ok && res.type === 'basic') {
      const cache = await caches.open(PAGES_CACHE)
      cache.put(request, res.clone())
    }
    return res
  } catch (_err) {
    const cached = await caches.match(request)
    if (cached) return cached
    // Fall back to any cached navigation as a last resort.
    const pages = await caches.open(PAGES_CACHE)
    const keys = await pages.keys()
    if (keys.length > 0) return (await caches.match(keys[0])) || offlineResponse()
    return offlineResponse()
  }
}

// Stale-while-revalidate for hashed static assets. Serve cache immediately
// if present; refresh in the background. If no cache, go to network and
// cache the result.
async function handleStatic(request) {
  const cache = await caches.open(STATIC_CACHE)
  const cached = await cache.match(request)
  const network = fetch(request)
    .then((res) => {
      if (res && res.ok && res.type === 'basic') {
        cache.put(request, res.clone())
      }
      return res
    })
    .catch(() => cached) // network failed; caller will fall back to cached
  return cached || network
}

// Fetch router ----------------------------------------------------------------
self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return // only cache safe GETs

  let url
  try {
    url = new URL(request.url)
  } catch {
    return // invalid URL — let the browser handle it
  }

  // 1. Navigation (HTML documents) — network-first.
  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request))
    return
  }

  // 2. Same-origin API — never cached. Just go to network.
  if (isSameOriginApi(url)) {
    return // default browser fetch, no respondWith
  }

  // 3. Cross-origin (Supabase, S3, LINE) — never cached.
  if (url.origin !== self.location.origin) {
    return
  }

  // 4. Hashed static assets (_next/static/*) — stale-while-revalidate.
  if (isStaticAsset(url)) {
    event.respondWith(handleStatic(request))
    return
  }

  // 5. Everything else same-origin (favicon, manifest, etc.) — default
  //    browser behavior. No caching; these are small and rarely change.
})
