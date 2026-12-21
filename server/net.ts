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
export async function download(
  input: string,
  headers: Record<string, string> = {},
  redirects = 5,
): Promise<Page> {
  const url = web(input)
  if (!url) throw Error('Use a public HTTP or HTTPS address')
  const u = new URL(url)
  const ips = await lookup(u.hostname.replace(/^\[|\]$/g, ''), { all: true, order: 'ipv4first' })
  if (!ips.length || ips.some((i) => !publicIP(i.address))) throw Error('Private or reserved address')
  // Pin a validated result for this connection, including on each redirect.
  const ip = ips[0]
  const result = await new Promise<Page>((resolve, reject) => {
    const req = (u.protocol === 'https:' ? https : http).get(
      u,
      {
        family: ip.family,
        lookup: (_host, _opts, cb) => cb(null, ip.address, ip.family),
        agent: false,
        signal: AbortSignal.timeout(14000),
        headers: { 'User-Agent': 'Daybook/1.0 (personal feed reader)', Accept: '*/*', ...headers },
      },
      (res) => {
        const status = res.statusCode || 0
        const chunks: Buffer[] = []
        let size = 0
        res.on('error', reject)
        res.on('data', (b: Buffer) => {
          size += b.length
          if (size > 6000000) res.destroy(Error('Response larger than 6 MB'))
          else chunks.push(b)
        })
        res.on('end', () => resolve({ url, data: Buffer.concat(chunks), headers: res.headers, status }))
      },
    )
    req.on('error', reject)
  })
  if (result.status === 304) return result
  if (result.status >= 300 && result.status < 400 && result.headers.location && redirects > 0)
    return download(web(result.headers.location, url), {}, redirects - 1)
  if (result.status !== 200) throw Error('HTTP ' + result.status + ' from ' + u.hostname)
  return result
}
