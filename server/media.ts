import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { z } from 'zod'
import { story, run, one, hash, day } from './db.ts'
import { pool, download } from './net.ts'
import { generate } from './generate.ts'
import { join } from 'node:path'
import { audioDir, dataDir } from './paths.ts'

const python = join(dataDir, 'media-env/bin/python')
const mediaScript = join(import.meta.dirname, '../scripts/media.py')
async function helper(cmd: string, key: string) {
  if (!existsSync(python))
    throw Error('Run the launcher with media:setup, or use npm run media:setup in a source checkout.')
  try {
    const { stdout } = await promisify(execFile)(python, [mediaScript, cmd, key], {
      timeout: cmd === 'youtube' ? 45000 : 1800000,
      maxBuffer: 16000000,
    })
    return JSON.parse(stdout)
  } catch {
    throw Error(
      cmd === 'youtube'
        ? 'Public video metadata unavailable. Try again later.'
        : 'Could not transcribe this audio locally. Check the media setup.',
    )
  }
}
type Cue = { start: number; text: string }
type Chapter = { start: number; title: string }
type Row = {
  duration: number
  position: number
  updated: number
  chapters: string
  cues: string
  captions: string
  error: string
}
export function mediaInfo(id: number) {
  const s = story(id)
  if (!s?.media) throw Error('No playable media')
  const m = one<Row>('select * from media_index where story=?', id)
  const u = new URL(s.media)
  const video = /^(?:[\w-]+\.)?youtube\.com$/.test(u.hostname)
    ? u.searchParams.get('v')
    : u.hostname === 'youtu.be'
      ? u.pathname.slice(1)
      : null
  return {
    id,
    video: video && /^[\w-]{11}$/.test(video) ? video : null,
    duration: m?.duration || 0,
    position: m?.position || 0,
    updated: m?.updated || 0,
    error: m?.error || '',
    chapters: JSON.parse(m?.chapters || '[]') as Chapter[],
    cues: JSON.parse(m?.cues || '[]') as Cue[],
    languages: JSON.parse(m?.captions || '[]') as string[],
  }
}
export function progress(id: number, position: number, duration?: number) {
  const m = mediaInfo(id)
  run(
    'insert into media_index(story,position,duration) values(?,?,?) on conflict(story) do update set position=excluded.position,duration=excluded.duration',
    id,
    position,
    duration || m.duration,
  )
  return { id, position }
}
export function parseCaptions(data: string): Cue[] {
  return (JSON.parse(data).events || []).flatMap(
    (e: { tStartMs: number; segs?: { utf8: string }[] }) => {
      const text = e.segs
        ?.map((s) => s.utf8)
        .join('')
        .replace(/\s+/g, ' ')
        .trim()
      return text && Number.isFinite(e.tStartMs) ? [{ start: Math.floor(e.tStartMs / 1000), text }] : []
    },
  )
}
const audios = new Map<number, Promise<Buffer>>()
export function audioFile(id: number) {
  const s = story(id)
  if (!s?.audio || !s.media) throw Error('Not a podcast enclosure')
  const file = join(audioDir, hash(s.media))
  if (!audios.has(id))
    audios.set(
      id,
      (async () => {
        await mkdir(audioDir, { recursive: true })
        if (existsSync(file)) return readFile(file)
        const page = await download(s.media, {}, 5, { audio: true })
        if (!/^(audio\/|application\/octet-stream)/i.test(page.headers['content-type'] || ''))
          throw Error('Expected podcast audio')
        await writeFile(file, page.data, { mode: 0o600 })
        return page.data
      })().finally(() => audios.delete(id)),
    )
  const extension = new URL(s.media).pathname.split('.').at(-1)?.toLowerCase() || ''
  const mime =
    (
      {
        m4a: 'audio/mp4',
        mp4: 'audio/mp4',
        ogg: 'audio/ogg',
        opus: 'audio/ogg',
        webm: 'audio/webm',
        wav: 'audio/wav',
        aac: 'audio/aac',
      } as Record<string, string>
    )[extension] || 'audio/mpeg'
  return { file, mime, data: audios.get(id)! }
}
type Track = { lang: string; manual: boolean; url: string }
const reading = new Map<number, Promise<ReturnType<typeof mediaInfo>>>()
export async function inspectMedia(id: number, transcript = false, lang?: string, force = false) {
  const current = mediaInfo(id)
  if (!force && (transcript ? current.cues.length && !lang : current.updated > Date.now() - day * 30))
    return current
  if (reading.has(id)) {
    const existing = await reading.get(id)!
    if (!transcript || existing.cues.length) return existing
  }
  const task = async () => {
    const s = story(id)!
    let duration = current.duration,
      chapters = current.chapters,
      cues = current.cues,
      languages = current.languages,
      error = ''
    try {
      if (current.video) {
        const data = await pool.run('www.youtube.com', false, () => helper('youtube', current.video!))
        if (!data) throw Error('YouTube is cooling down')
        duration = data.duration
        chapters = data.chapters
        const tracks = data.captions as Track[]
        languages = tracks.map((t) => t.lang)
        if (transcript) {
          const primary = (lang || data.lang || 'en').split('-')[0]
          const track =
            tracks.find((t) => t.lang === lang) ||
            tracks.find((t) => t.lang.split('-')[0] === primary && t.manual) ||
            tracks.find((t) => t.lang.split('-')[0] === primary) ||
            tracks[0]
          if (!track) throw Error('This video has no public captions.')
          const response = await download(track.url)
          cues = parseCaptions(response.data.toString())
          if (!cues.length) throw Error('The publisher returned an empty caption track.')
        }
      } else if (s.audio && transcript) {
        const audio = audioFile(id)
        await audio.data
        const result = await helper('transcribe', audio.file)
        cues = result.cues
        duration = result.duration
        languages = [result.language]
      }
    } catch (e) {
      error = (e as Error).message.slice(0, 200)
    }
    run(
      `insert into media_index(story,duration,updated,chapters,cues,captions,error) values(?,?,?,?,?,?,?)
 on conflict(story) do update set duration=excluded.duration,updated=excluded.updated,chapters=excluded.chapters,cues=excluded.cues,captions=excluded.captions,error=excluded.error`,
      id,
      duration,
      Date.now(),
      JSON.stringify(chapters),
      JSON.stringify(cues),
      JSON.stringify(languages),
      error,
    )
    if (cues.length) {
      const text = cues
        .map((c) => c.text)
        .join(' ')
        .slice(0, 65000)
      run(
        'update stories set body=?,extracted=? where id=? and fingerprint=?',
        text,
        Date.now(),
        id,
        s.fingerprint,
      )
    }
    return mediaInfo(id)
  }
  const request = task().finally(() => reading.delete(id))
  reading.set(id, request)
  return request
}
const segment = z.object({
  start: z.number().int(),
  label: z.enum(['intro', 'sponsor', 'substance', 'promotion']),
  summary: z.string(),
})
export async function worth(id: number) {
  const m = await inspectMedia(id, true)
  const s = story(id)!
  const lines = m.cues
  if (!lines.length && !m.chapters.length) throw Error(m.error || 'No transcript or chapters available')
  const blocks: { start: number; text: string }[] = []
  for (const cue of lines) {
    const prev = blocks.at(-1)
    if (!prev || cue.start - prev.start >= 60) blocks.push({ ...cue })
    else prev.text += ' ' + cue.text
  }
  if (!blocks.length) blocks.push(...m.chapters.map((c) => ({ start: c.start, text: c.title })))
  const chunks = []
  for (let i = 0; i < blocks.length; i += 18) {
    const group = blocks.slice(i, i + 18).map((c) => ({ ...c, text: c.text.slice(0, 650) }))
    const digest = await generate(
      id,
      'segments-' + i,
      z.object({ segments: z.array(segment) }),
      'Break the supplied timed transcript or chapter list into distinct sections. Use the exact start seconds from the matching block. Label sponsorships, promotion and introductions separately. Give a specific sentence on each substantive section. No guesses.',
      { group, title: s.title },
      1800,
    )
    chunks.push(...digest.segments.filter((seg) => group.some((c) => c.start === seg.start)))
  }
  const result = await generate(
    id,
    'worth',
    z.object({ verdict: z.string(), start: z.number().int(), why: z.string() }),
    'Is this worth the time? State who would benefit, what they learn and limitations. Select the most informative ten minute window or shorter for short media. Use a substantive segment start time. Never assume chapter titles are a transcript.',
    {
      title: s.title,
      duration: m.duration,
      chaptersOnly: !lines.length,
      segments: chunks.slice(0, 100),
    },
  )
  const start =
    chunks.find((c) => c.label === 'substance' && c.start === result.start)?.start ??
    chunks.find((c) => c.label === 'substance')?.start ??
    0
  return {
    ...result,
    start,
    end: Math.min(start + 600, m.duration || start + 600),
    segments: chunks,
    chaptersOnly: !lines.length,
  }
}
export async function nextVideo() {
  if (!existsSync(python)) return
  const row = one<{ id: number }>(
    `select r.id from readable r join sources p on p.id=r.source left join media_index m on m.story=r.id
 where p.active=1 and p.kind='YouTube' and r.seen=0 and r.skipped=0 and r.visited=0 and coalesce(m.updated,0)<? order by m.updated is null desc,r.published desc limit 1`,
    Date.now() - day * 30,
  )
  if (row) await inspectMedia(row.id)
}
