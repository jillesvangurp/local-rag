import { JSDOM } from 'jsdom'
import { web } from './net.ts'
export const domain = (url: string) => new URL(url).hostname.replace(/^www\./, '')
export const ignore =
  /^(?:google\.com|news\.google\.com|twitter\.com|x\.com|facebook\.com|instagram\.com|t\.co|youtube\.com|youtu\.be|linkedin\.com|substack\.com|wikipedia\.org|en\.wikipedia\.org)$/
export function collectLinks(html: string, url: string) {
  return references(new JSDOM(html, { url }).window.document, url)
}
export function references(doc: Document, url: string) {
  const links: { url: string; label: string; kind: string }[] = []
  for (const a of doc.querySelectorAll('a[href]')) {
    const link = web(a.getAttribute('href') || '', url)
    if (!link || domain(link) === domain(url) || ignore.test(domain(link))) continue
    const label = a.textContent?.trim().replace(/\s+/g, ' ').slice(0, 100) || domain(link)
    const area = a.closest('section,aside,ul,article,main')
    const context =
      (area?.getAttribute('class') || '') +
      ' ' +
      (area?.querySelector('h2,h3')?.textContent || '') +
      ' ' +
      (area?.previousElementSibling?.textContent?.slice(0, 80) || '')
    const kind = /blogroll|reading list|recommended|blogs i read/i.test(context)
      ? 'Blogroll'
      : /speaker|conference|programme|agenda|keynote/i.test(context + url)
        ? 'Conference'
        : /author|profile|speaker/i.test(a.getAttribute('rel') || '')
          ? 'Author'
          : 'Reference'
    links.push({ url: link, label, kind })
    if (links.length >= 90) break
  }
  return links
}
