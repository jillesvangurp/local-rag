import { FeedPool } from './pool.ts'
import http from 'node:http'
import https from 'node:https'
import { lookup } from 'node:dns/promises'
import ipaddr from 'ipaddr.js'

export function web(value: string, base?: string) {
  try {
    const u = new URL(value, base)
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.port) return ''
    u.hash = ''
    for (const key of [...u.searchParams.keys()])
      if (/^(utm_|fbclid|gclid)/i.test(key)) u.searchParams.delete(key)
    return u.href
  } catch {
    return ''
  }
}

export function publicIP(address: string) {
  return ipaddr.process(address).range() === 'unicast'
}

export type Page = { url: string; data: Buffer; status: number; headers: http.IncomingHttpHeaders }
export function cooldown(page: Pick<Page, 'status' | 'headers'>, now = Date.now()) {
  const { status, headers } = page
  const exhausted = headers['x-ratelimit-remaining'] === '0'
  if (status !== 429 && status !== 503 && !exhausted) return 0
  const retry = headers['retry-after']?.trim() || ''
  const after = /^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry)
  const reset = Date.parse(String(headers['x-ratelimit-reset'] || ''))
  const until = Math.max(
    ...[after, reset].filter((n) => Number.isSafeInteger(n) && n <= 8640000000000000),
  )
  return until > now ? until : now + 15 * 60000
}

export const pool = new FeedPool()
export class DeferredRequest extends Error {}
export class HttpError extends Error {
  readonly status: number
  constructor(status: number, host: string) {
    super('HTTP ' + status + ' from ' + host)
    this.status = status
  }
}
export type RequestPolicy = {
  audio?: boolean
  mastodon?: boolean
  pause?: (host: string, until: number) => void
  defer?: () => boolean
}

export async function download(
  input: string,
  headers: Record<string, string> = {},
  redirects = 5,
  policy: RequestPolicy = {},
): Promise<Page> {
  const url = web(input)
  if (!url) throw Error('Use a public HTTP or HTTPS address')
  const u = new URL(url)
  const host = u.hostname.replace(/\.$/, '')
  const result = await pool.run(host, !!policy.mastodon, async () => {
    if (policy.defer?.()) throw new DeferredRequest('Waiting for network')
    const page = await downloadOnce(url, u, headers, policy.audio)
    const until = cooldown(page)
    if (until) {
      pool.pause(host, until)
      policy.pause?.(host, until)
    }
    return page
  })
  if (!result) throw new DeferredRequest('Waiting to retry ' + host)
  // Release the previous slot before queuing the next hop, even for same-host redirects.
  if (
    result.status >= 300 &&
    result.status < 400 &&
    result.status !== 304 &&
    result.headers.location &&
    redirects > 0
  )
    return download(web(result.headers.location, url), {}, redirects - 1, policy)
  if (result.status === 304) return result
  if (result.status !== 200) throw new HttpError(result.status, u.hostname)
  return result
}

async function downloadOnce(url: string, u: URL, headers: Record<string, string>, audio = false) {
  const ips = await lookup(u.hostname.replace(/^\[|\]$/g, ''), { all: true, order: 'ipv4first' })
  if (!ips.length || ips.some((i) => !publicIP(i.address))) throw Error('Private or reserved address')
  // Pin a validated result for this connection, including on each redirect.
  const ip = ips[0]
  return new Promise<Page>((resolve, reject) => {
    const req = (u.protocol === 'https:' ? https : http).get(
      u,
      {
        family: ip.family,
        // Let Node attach socket error handlers before connect can fail synchronously.
        lookup: (_host, _opts, cb) => setImmediate(cb, null, ip.address, ip.family),
        agent: false,
        signal: AbortSignal.timeout(audio ? 180000 : 14000),
        headers: { 'User-Agent': 'LocalRag/1.0 (personal feed reader)', Accept: '*/*', ...headers },
      },
      (res) => {
        const status = res.statusCode || 0
        const chunks: Buffer[] = []
        let size = 0
        res.on('error', reject)
        res.on('data', (b: Buffer) => {
          size += b.length
          if (size > (audio ? 180000000 : 6000000))
            res.destroy(Error(audio ? 'Audio larger than 180 MB' : 'Response larger than 6 MB'))
          else chunks.push(b)
        })
        res.on('end', () => resolve({ url, data: Buffer.concat(chunks), headers: res.headers, status }))
      },
    )
    req.on('error', reject)
  })
}
