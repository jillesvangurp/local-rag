import { gallery } from './bluesky.ts'
import { activity, maintain } from './library.ts'
import { opml, parseOpml, importOpml } from './opml.ts'
import { prepareMorning } from './desk.ts'
import { nextVideo, audioFile } from './media.ts'
import express from 'express'
import { spawn } from 'node:child_process'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import { execute, mcp, chat } from './tools.ts'
import { learningStatus, changeLearning, learn, explain, correct, examples } from './learning.ts'
import { modelSettings } from './models.ts'
import { work, locateNewsrooms, modelsIdle } from './ai.ts'
import { scheduledRefresh, startRefresh, refreshStatus, syncStatus } from './refresh.ts'
import { fillPublicationDates, networkOffline, prune, story, source, all, run, one } from './db.ts'
import { historySettings, syncHistory } from './history.ts'
import { download } from './net.ts'
import { fileURLToPath } from 'node:url'
import { syncDashboard, syncHistoryForSource } from './sync-dashboard.ts'
import { markReaderOptions, markReaderRead } from './reader.ts'
import { readerPort } from './port.ts'

const port = Number(readerPort)
const app = express()
app.disable('x-powered-by')
app.use((req, res, next) => {
  const hosts = ['127.0.0.1:' + port, 'localhost:' + port]
  const origin = req.get('origin')
  if (
    !hosts.includes(req.get('host') || '') ||
    (origin && !hosts.includes(origin.replace(/^http:\/\//, ''))) ||
    (req.get('sec-fetch-site') === 'cross-site' &&
      !(req.method === 'GET' && req.path === '/' && req.get('sec-fetch-mode') === 'navigate'))
  ) {
    res.sendStatus(403)
    return
  }
  res.set({
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' https://tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; frame-src https://www.youtube-nocookie.com; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
  })
  if (req.method === 'POST' && !req.is('application/json')) {
    res.sendStatus(415)
    return
  }
  next()
})
// A few hundred subscriptions with rules can exceed the normal JSON limit.
app.post('/api/import.opml', express.json({ limit: '16mb' }), async (req, res) => {
  const { input, preview, extended, fresh } = z
    .object({
      input: z
        .string()
        .min(1)
        .max(8 * 1024 * 1024),
      preview: z.boolean().default(false),
      extended: z.boolean().default(false),
      fresh: z.boolean().default(false),
    })
    .parse(req.body)
  if (preview) {
    const { feeds, hasSettings, errors, duplicates } = parseOpml(input)
    res.json({ count: feeds.length, hasSettings, invalid: errors.length, duplicates })
    return
  }
  const result = await importOpml(input, { extended, fresh })
  res.json(result)
  if (result.imported && !process.env.READER_NO_WORKERS) void work()
})
app.use(express.json({ limit: '192kb' }))
app.post('/mcp', async (req, res) => {
  const server = mcp()
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  res.on('close', () => {
    void server.close()
  })
  await server.connect(transport)
  await transport.handleRequest(req, res, req.body)
})
app.all('/mcp', (_, res) => {
  res.status(405).set('Allow', 'POST').end()
})
const sinceStory = z.coerce.number().int().nonnegative().optional()
app.post('/api/refresh', (req, res) => {
  const { mode, since } = z
    .object({ mode: z.enum(['due', 'all', 'reconnect']).default('all'), since: sinceStory })
    .parse(req.body)
  // A browser online event is a hint. Verify the connection with a real feed.
  if (mode === 'reconnect') {
    if (networkOffline()) startRefresh('scheduled')
  } else startRefresh(mode)
  res.status(202).json(syncStatus(since))
})
app.get('/api/refresh', (req, res) => {
  res.set('Cache-Control', 'no-store').json(syncStatus(sinceStory.parse(req.query.since)))
})
app.get('/api/sync-dashboard', (req, res) => {
  const hours = z.enum(['1', '24', '168', '720']).parse(req.query.hours)
  res.set('Cache-Control', 'no-store').json(syncDashboard(Number(hours)))
})
app.get('/api/sync-dashboard/:id', (req, res) => {
  res
    .set('Cache-Control', 'no-store')
    .json(syncHistoryForSource(z.coerce.number().int().positive().parse(req.params.id)))
})
app.post('/api/estimate-newsrooms', async (_, res) => {
  await locateNewsrooms()
  res.json({ ok: true })
})
app.post('/api/map-labels', async (req, res) => {
  const { bounds } = z.object({ bounds: z.array(z.number()).length(4) }).parse(req.body)
  const { mapLabels } = await import('./locations.ts')
  res.json(mapLabels(bounds))
})
app.post('/api/reader/mark-read', async (req, res) => {
  res.json(await markReaderRead(markReaderOptions.parse(req.body)))
})
app.post('/api/tool/:name', async (req, res) => {
  const output = await execute(
    req.params.name,
    req.params.name === 'library' ? { limit: 5000, ...req.body } : req.body,
  )
  res.json(output)
  if (!process.env.READER_NO_WORKERS && ['topic', 'follow', 'refresh'].includes(req.params.name))
    void work()
})
app.get('/api/learning', (_, res) => {
  res.json(learningStatus())
})
app.post('/api/learning', async (req, res) => {
  res.json(await changeLearning(req.body))
})
app.post('/api/learning/correct', (req, res) => {
  res.json(correct(req.body))
})
app.get('/api/learning/story/:id', (req, res) => {
  res.json(explain(Number(req.params.id)))
})
app.get('/api/learning/rule/:id', (req, res) => {
  res.json(examples(Number(req.params.id)))
})
app.get('/api/models', async (_, res) => {
  res.set('Cache-Control', 'no-store').json(await modelSettings())
})
app.post('/api/models', async (req, res) => {
  res.json(await modelSettings(req.body))
  if (!process.env.READER_NO_WORKERS) void work()
})
app.post('/api/chat', async (req, res) => {
  res.json(await chat(req.body))
})
// History integration is intentionally unavailable to models and MCP clients.
app.get('/api/firefox', (_, res) => {
  res.json(historySettings())
})
app.post('/api/firefox', async (req, res) => {
  const { profile, clear } = z
    .object({ profile: z.string().optional(), clear: z.boolean().optional() })
    .parse(req.body)
  res.json(await syncHistory(profile, clear))
})
app.get('/api/candidates', (_, res) => {
  if (one("select 1 from firefox where profile<>''")) {
    res.json([])
    return
  }
  res.json(
    all(
      'select id,url from readable where skipped=0 and seen=0 and visited=0 and ignore_visit=0 and source in (select id from sources where active=1)',
    ),
  )
})
app.post('/api/visited', (req, res) => {
  const ids = z.array(z.number().int().positive()).max(1000).parse(req.body.ids)
  for (const id of ids)
    run('update stories set visited=1 where id=? and seen=0 and skipped=0 and ignore_visit=0', id)
  res.json({ ok: true })
})
app.get('/api/export.opml', (req, res) => {
  const extended = req.query.settings === '1'
  res
    .set('Cache-Control', 'no-store')
    .attachment(extended ? 'local-rag-settings.opml' : 'local-rag.opml')
    .type('application/xml')
    .send(opml(extended))
})
app.post('/api/activity', (req, res) => {
  const a = z
    .object({ id: z.number().int().positive(), seconds: z.number().int().min(1).max(60) })
    .parse(req.body)
  res.json(activity(a.id, a.seconds))
})
app.get('/audio/:id', async (req, res) => {
  const file = audioFile(Number(req.params.id))
  const audio = await file.data
  const size = audio.length
  res.set({
    'Accept-Ranges': 'bytes',
    'Content-Type': file.mime,
    'Cache-Control': 'private, max-age=3600',
  })
  const range = req.range(size)
  if (range === -1) {
    res
      .status(416)
      .set('Content-Range', 'bytes */' + size)
      .end()
    return
  }
  if (Array.isArray(range) && range.length) {
    const { start, end } = range[0]
    res
      .status(206)
      .set('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
      .send(audio.subarray(start, end + 1))
    return
  }
  res.send(audio)
})
app.get(['/image/:id', '/image/:id/:part', '/icon/:id'], async (req, res) => {
  const id = Number(req.params.id)
  try {
    const icon = req.path.startsWith('/icon')
    const part = req.params.part
    let url
    if (icon) {
      const s = source(id)
      if (s) url = new URL('/favicon.ico', s.site).href
    } else {
      const s = story(id)
      if (s && part) {
        const images = gallery(s.gallery)
        url = part === 'thumb' ? images[0]?.thumb : images[Number(part)]?.fullsize
      } else url = s?.image
    }
    if (!url) throw Error()
    const page = await download(url)
    const type = page.headers['content-type']?.split(';')[0] || ''
    if (!/^image\/(png|avif|jpeg|gif|webp|x-icon|vnd.microsoft.icon|ico)$/.test(type)) throw Error()
    res.set({ 'Cache-Control': 'private, max-age=86400', 'Content-Type': type }).send(page.data)
  } catch {
    res.sendStatus(404)
  }
})
app.use(express.static(fileURLToPath(new URL('../dist', import.meta.url))))
app.use(((err, _req, res, next) => {
  if (res.headersSent) return next(err)
  res.status(400).json({
    error: err instanceof z.ZodError ? err.issues[0].message : String(err.message || err).slice(0, 320),
  })
}) as express.ErrorRequestHandler)

let syncing = false
async function tick() {
  if (syncing || refreshStatus().running) return
  syncing = true
  try {
    await scheduledRefresh()
    if (!networkOffline())
      void fillPublicationDates().catch((e) => console.warn('Publication dates', e.message))
    void work()
    await prepareMorning().catch((e) => console.warn('Edition:', e.message))
    if (!networkOffline()) await nextVideo().catch((e) => console.warn('Media:', e.message))
  } catch (e) {
    console.error(String(e))
  } finally {
    syncing = false
  }
}
app.listen(port, '127.0.0.1', (error) => {
  if (error) {
    console.error(
      (error as NodeJS.ErrnoException).code === 'EADDRINUSE'
        ? `Port ${port} is already in use. Stop the other reader or choose a different PORT.`
        : error.message,
    )
    process.exitCode = 1
    return
  }
  const url = 'http://127.0.0.1:' + port
  console.log('Local Rag ' + url)
  if (process.env.READER_OPEN === '1') {
    const opener =
      process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open'
    const browser = spawn(opener, [url], { stdio: 'ignore' })
    browser.on('error', () => console.warn('Open ' + url + ' in your browser.'))
    browser.unref()
  }
  prune()
  setInterval(() => prune(), 3600000).unref()
  if (!process.env.READER_NO_WORKERS) {
    setInterval(() => {
      if (!syncing && !refreshStatus().running && modelsIdle())
        void learn().catch((e) => console.warn('Learning:', e.message))
    }, 60000).unref()
    const upkeep = () => void maintain().catch((e) => console.warn('Maintenance:', e.message))
    upkeep()
    setInterval(upkeep, 3600000).unref()
    const checkVisits = () => {
      if (!refreshStatus().running && one("select 1 from firefox where profile<>''"))
        void syncHistory().catch(() => {})
    }
    checkVisits()
    setInterval(checkVisits, 900000).unref()
    void tick()
    setInterval(tick, 30000).unref()
  }
})
