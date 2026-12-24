import { useEffect, useState } from 'react'
import { type Article, request } from './client.ts'
const name = 'news-junky-offline-v1'
export async function syncOffline() {
  if (!('serviceWorker' in navigator)) throw Error('Offline storage unavailable in this browser')
  await navigator.serviceWorker.register('/offline-worker.js')
  await navigator.serviceWorker.ready
  const cache = await caches.open(name)
  await request('offline', {})
  const res = await fetch('/api/offline')
  if (!res.ok) throw Error('Could not load saved articles')
  const data: Article[] = await res.clone().json()
  const shell = await fetch('/')
  const doc = new DOMParser().parseFromString(await shell.clone().text(), 'text/html')
  const assets = Array.from(
    doc.querySelectorAll('script[src],link[rel=stylesheet]'),
    (n) => n.getAttribute('src') || n.getAttribute('href')!,
  )
  await cache.addAll(assets)
  await cache.put('/', shell)
  const keep = new Set(data.filter((s) => s.image).map((s) => '/image/' + s.id))
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname
    if (
      (path.startsWith('/image/') && !keep.has(path)) ||
      (/\.(css|js)$/.test(path) && !assets.includes(path))
    )
      await cache.delete(request)
  }
  for (const path of keep) if (!(await cache.match(path))) await cache.add(path).catch(() => {})
  await cache.put('/api/offline', res)
  return data.length
}
export function Offline({
  story,
  open,
  back,
}: {
  story?: number
  open: (id: number) => void
  back: () => void
}) {
  const [items, set] = useState<Article[]>([])
  const item = items.find((i) => i.id === story)
  useEffect(() => {
    void fetch('/api/offline')
      .then((r) => r.json())
      .then(set)
      .catch(() => {})
  }, [])
  return (
    <div className="desk offline">
      <div className="desk-controls">
        <b>Local Rag · Offline</b>
        <button className="outline" onClick={() => location.reload()}>
          Reconnect
        </button>
      </div>
      {item ? (
        <>
          <button className="token" onClick={back}>
            ← Saved
          </button>
          <h1>{item.title}</h1>
          <p>{item.name}</p>
          {item.image && <img src={'/image/' + item.id} alt="" />}
          {item.note && <aside>{item.note}</aside>}
          <div className="body">{item.text}</div>
        </>
      ) : (
        <>
          <h1>Saved articles</h1>
          {items.map((i) => (
            <button key={i.id} className="desk-entry" onClick={() => open(i.id)}>
              <small>{i.name}</small>
              <strong>{i.title}</strong>
            </button>
          ))}
          {!items.length && <p>No offline articles yet. Open Saved to sync while connected.</p>}
        </>
      )}
    </div>
  )
}
