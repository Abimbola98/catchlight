/**
 * Keeps a copy of the finished app in the browser, so that it opens with no signal. The build fills in the two lines
 * below (`scripts/offline.ts`). It leaves /api and other sites alone, and what they plan is not kept here.
 */
const NAME = '__NAME__'
const FILES = ['__FILES__']

const kept = async (path) => (await caches.open(NAME)).match(path)

// All of it or none, so a kept copy is never missing a part. Signed out, the site refuses, and nothing is kept.
self.addEventListener('install', (e) => {
  self.skipWaiting()
  e.waitUntil(caches.open(NAME).then((c) => c.addAll(['/', ...FILES])))
})

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((names) => Promise.all(names.filter((n) => n !== NAME).map((n) => caches.delete(n)))))
})

self.addEventListener('fetch', (e) => {
  const { request } = e
  const { origin, pathname } = new URL(request.url)
  if (request.method !== 'GET' || origin !== location.origin) return
  if (request.mode === 'navigate') {
    if (pathname === '/') e.respondWith(page(request))
  } else if (FILES.includes(pathname)) e.respondWith(kept(pathname).then((copy) => copy ?? fetch(request)))
})

/** The site comes first, for the newest version and for Vercel's sign-in. The copy is for no signal, or one too weak to answer. */
async function page(request) {
  const copy = await kept('/')
  const asked = fetch(request)
  if (!copy) return asked
  return Promise.race([asked.catch(() => copy), new Promise((done) => setTimeout(done, 4000, copy))])
}
