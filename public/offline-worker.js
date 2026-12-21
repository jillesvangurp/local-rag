// Only keep the shell, saved text and saved lead images on this origin.
const version = 'news-junky-offline-v1'
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return
  if (
    url.pathname !== '/' &&
    !url.pathname.startsWith('/assets/') &&
    !url.pathname.startsWith('/image/') &&
    url.pathname !== '/api/offline'
  )
    return
  event.respondWith(
    (async () => {
      const cache = await caches.open(version)
      try {
        const response = await fetch(event.request)
        if (response.ok && url.pathname.startsWith('/assets/'))
          await cache.put(event.request, response.clone())
        return response
      } catch {
        return (await cache.match(event.request, { ignoreSearch: true })) || Response.error()
      }
    })(),
  )
})
