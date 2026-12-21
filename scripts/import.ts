import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { XMLParser } from 'fast-xml-parser'
import { follow, sources } from '../server/db.ts'
import { sourceURL } from '../server/feeds.ts'

const path = process.argv[2]
if (!path)
  throw Error('Provide an OPML file, a Mastodon following CSV, or a text file with one URL per line')
const input = readFileSync(path, 'utf8').trim()
const urls = new Set<string>()
if (input.startsWith('<')) {
  if (/<!ENTITY/i.test(input)) throw Error('Unsupported XML entities')
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    processEntities: false,
  })
  function visit(node: unknown) {
    if (!node || typeof node !== 'object') return
    for (const [key, value] of Object.entries(node)) {
      if (key.toLowerCase() === 'xmlurl' && typeof value === 'string')
        urls.add(value.replaceAll('&amp;', '&'))
      else visit(value)
    }
  }
  visit(parser.parse(input.replace(/\s@_(\w+)=/g, ' $1=')))
} else if (input.startsWith('Account address,')) {
  for (const line of input.split(/\r?\n/).slice(1))
    urls.add('@' + line.split(',')[0].replaceAll('"', ''))
} else {
  for (const line of input.split(/\r?\n/)) if (line.trim()) urls.add(line.trim())
}
const fresh = process.argv.includes('--fresh')
const known = new Set(sources().flatMap((s) => [s.url, s.site]))
let imported = 0,
  failed = 0
for (const raw of urls) {
  try {
    const url = sourceURL(raw)
    if (known.has(url) || known.has(raw)) continue
    const { name, added } = await follow(url, undefined, '', '', 'auto', fresh)
    known.add(url)
    console.log(name, added)
    imported++
  } catch (e) {
    failed++
    console.warn('Skipped entry', String(e))
  }
  await delay(500)
}
console.log({ unique: urls.size, imported, failed })
