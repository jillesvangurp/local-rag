import { useEffect, useRef, useState } from 'react'
import { type Card, tool, request } from './client.ts'
import { Task, gradeNames, signalNames, useLoad, Links, pages, type Nav } from './desk.tsx'
import type { outlinks, original } from '../server/discover.ts'
import type { mediaInfo, worth } from '../server/media.ts'
import type { translate } from '../server/desk.ts'
import type { Assessment } from '../server/editor.ts'
export const clock = (n: number) =>
  Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0')
export function ArticleExtras({ item, nav }: { item: Card; nav: Nav }) {
  const { id } = item
  const [signal, set] = useState(item.signal),
    [note, edit] = useState(item.note),
    [saved, ack] = useState('')
  const [grade, show] = useState<Assessment>()
  const [originals, found] = useState<Awaited<ReturnType<typeof original>>>()
  const [links, sourceLinks] = useState<ReturnType<typeof outlinks>>()
  const [target, select] = useState(localStorage.translation || 'English')
  const [translation, result] = useState<Awaited<ReturnType<typeof translate>>>()
  const [state, mode] = useState(item.state)
  useEffect(() => {
    let started = Date.now()
    function record() {
      const seconds = Math.min(60, Math.floor((Date.now() - started) / 1000))
      if (seconds > 0 && started) void request('activity', { id, seconds }).catch(() => {})
      started = document.hidden ? 0 : Date.now()
    }
    const timer = setInterval(record, 30000)
    document.addEventListener('visibilitychange', record)
    return () => {
      clearInterval(timer)
      record()
      document.removeEventListener('visibilitychange', record)
    }
  }, [id])
  return (
    <div className="desk article-tools">
      <div className="desk-controls">
        <button className="token" onClick={() => nav.visit({ page: pages[1][0], id })}>
          {item.reports} {item.reports === 1 ? 'report' : 'reports'} · Timeline
        </button>
        {['follow', 'mute'].map((action) => (
          <Task
            key={action}
            look="token"
            run={async () => {
              const r = await tool<{ state: string }>('thread_action', {
                id,
                action: state === action ? 'normal' : action,
              })
              mode(r.state)
              nav.update()
            }}
          >
            {action === 'follow'
              ? state === action
                ? 'Unfollow'
                : 'Follow story'
              : state === action
                ? 'Unmute'
                : 'Mute story'}
          </Task>
        ))}
        <select
          aria-label="Reading feedback"
          value={signal}
          onChange={async (e) => {
            const action = e.target.value
            await tool('signal', { id, action: action || 'clear' })
            set(action)
            nav.update()
          }}
        >
          <option value="">{signal ? 'Clear feedback' : 'Feedback…'}</option>
          {Object.entries(signalNames).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
      </div>
      <details>
        <summary>
          Quality · {item.grades.novelty}% novelty · {grade?.evidence ?? item.grades.evidence}% evidence
        </summary>
        <p className="note">
          {grade || item.assessed
            ? 'Qwen assessment · estimates, not fact checking'
            : 'Preliminary estimates · Qwen can examine the available text'}
        </p>
        <div className="grades">
          {Object.entries(gradeNames).map(([k, name]) => {
            const v = ({ ...item.grades, ...grade } as Record<string, number | string>)[k]
            return (
              <label key={k}>
                {name}
                <meter max={100} value={Number(v)} />
                {v}
              </label>
            )
          })}
        </div>
        <p>{grade?.why || item.why}</p>
        <Task
          run={async () => {
            show(await tool('assess', { id }))
            nav.update()
          }}
        >
          Assess with Qwen
        </Task>
      </details>
      <details>
        <summary>Translate · {item.language.toUpperCase()}</summary>
        <div className="desk-controls">
          <select
            aria-label="Translate to"
            value={target}
            onChange={(e) => {
              select(e.target.value)
              localStorage.translation = e.target.value
              result(undefined)
            }}
          >
            {[
              'English',
              'Dutch',
              'German',
              'French',
              'Spanish',
              'Italian',
              'Portuguese',
              'Polish',
              'Ukrainian',
              'Japanese',
              'Chinese',
            ].map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
          {['headline', 'summary', 'full'].map((part) => (
            <Task key={part} run={async () => result(await tool('translate', { id, target, part }))}>
              {part === 'full' ? 'Full text' : part === 'headline' ? 'Headline' : 'Summary'}
            </Task>
          ))}
        </div>
        {translation && (
          <>
            <small>
              {translation.target} · {translation.excerptOnly ? 'Feed excerpt' : translation.part}
            </small>
            <div className="body">{translation.text}</div>
          </>
        )}
      </details>
      <details>
        <summary>Original sources &amp; references</summary>
        <div className="desk-controls">
          <Task run={async () => found(await tool('original', { id }))}>Find the original</Task>
          <Task
            run={async () => {
              await tool('scan_links', { id })
              sourceLinks(await tool('references', { id }))
            }}
          >
            Scan references
          </Task>
        </div>
        {originals && (
          <>
            <p>{originals.message}</p>
            {originals.links.map((l) => (
              <a target="_blank" rel="noreferrer" key={l} href={l}>
                {l} ↗
              </a>
            ))}
          </>
        )}
        {links &&
          (!links.length ? <p>No new publications identified.</p> : <Links links={links} nav={nav} />)}
      </details>
      <details>
        <summary>{note ? 'Your note' : 'Annotate & archive'}</summary>
        <textarea
          aria-label="Personal note"
          value={note}
          onChange={(e) => {
            edit(e.target.value)
            ack('')
          }}
          placeholder="Why is this worth saving?"
        />
        <Task
          run={async () => {
            const updated = await tool<Card>('annotate', { id, note })
            ack(note ? 'Note saved in archive' : 'Note cleared')
            nav.update(updated)
          }}
        >
          Save note
        </Task>{' '}
        {saved}
      </details>
    </div>
  )
}
export function Player({ item }: { item: Card }) {
  const { id } = item
  const { value: m, status, set } = useLoad<ReturnType<typeof mediaInfo>>('media', { id })
  const [start, play] = useState<number>()
  const [picks, display] = useState<Awaited<ReturnType<typeof worth>>>()
  const frame = useRef<HTMLIFrameElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const last = useRef(-1)
  function save(seconds: number, duration: number) {
    if (!Number.isFinite(seconds) || seconds < 0) return
    last.current = Math.floor(seconds)
    void tool('progress', { id, position: last.current, duration: Math.floor(duration || 0) }).catch(
      () => {},
    )
  }
  function jump(n: number) {
    play(n)
    if (item.category === 'podcast' && audio.current) {
      audio.current.currentTime = n
      void audio.current.play()
    }
  }
  useEffect(() => {
    const origin = 'https://www.youtube-nocookie.com'
    function message(event: MessageEvent) {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return
      try {
        const info = JSON.parse(event.data).info
        if (!info || !Number.isFinite(info.currentTime)) return
        if (Math.abs(info.currentTime - last.current) >= 10 || info.playerState === 2)
          save(info.currentTime, info.duration || m?.duration || 0)
      } catch {}
    }
    window.addEventListener('message', message)
    return () => window.removeEventListener('message', message)
  }, [m, id])
  if (!m) return status
  const link = (n: number) => 'https://www.youtube.com/watch?v=' + m.video + '&t=' + Math.floor(n) + 's'
  return (
    <section className="desk player">
      {m.video && start !== undefined && (
        <iframe
          ref={frame}
          title={item.title}
          allow="autoplay; encrypted-media; picture-in-picture"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          src={
            'https://www.youtube-nocookie.com/embed/' +
            m.video +
            '?autoplay=1&enablejsapi=1&origin=' +
            encodeURIComponent(location.origin) +
            '&start=' +
            Math.floor(start)
          }
          onLoad={() =>
            frame.current?.contentWindow?.postMessage(
              JSON.stringify({ event: 'listening', id: String(id) }),
              'https://www.youtube-nocookie.com',
            )
          }
        />
      )}
      {item.category === 'podcast' && (
        <audio
          ref={audio}
          controls
          preload="none"
          src={'/audio/' + id}
          onLoadedMetadata={(e) => {
            e.currentTarget.currentTime = m.position
          }}
          onSeeked={(e) => save(e.currentTarget.currentTime, e.currentTarget.duration)}
          onPause={(e) => save(e.currentTarget.currentTime, e.currentTarget.duration)}
          onTimeUpdate={(e) => {
            if (Math.abs(e.currentTarget.currentTime - last.current) >= 10)
              save(e.currentTarget.currentTime, e.currentTarget.duration)
          }}
        />
      )}
      <div className="desk-controls">
        {m.video && (
          <button className="primary" onClick={() => jump(m.position)}>
            {m.position ? 'Resume ' + clock(m.position) : 'Play'}
            {m.duration ? ' · ' + clock(m.duration) : ''}
          </button>
        )}
        {m.video && (
          <a href={link(m.position)} target="_blank" rel="noreferrer">
            YouTube ↗
          </a>
        )}
        <Task
          run={async () => {
            display(await tool('worth', { id }))
            set(await tool('media', { id }))
          }}
        >
          Worth {m.video ? 'watching' : 'listening to'}?
        </Task>
        <Task run={async () => set(await tool('media', { id, transcript: true }))}>
          {item.category === 'podcast' ? 'Transcribe locally' : 'Load transcript'}
        </Task>
      </div>
      {m.video && (
        <form
          className="desk-controls"
          onSubmit={async (e) => {
            e.preventDefault()
            const position = Number(new FormData(e.currentTarget).get('position')) * 60
            save(position, m.duration)
            set({ ...m, position })
          }}
        >
          <label>
            Resume at · min
            <input
              type="number"
              step="any"
              name="position"
              min={0}
              defaultValue={+(m.position / 60).toFixed(1)}
            />
          </label>
          <button className="token">Set position</button>
        </form>
      )}
      {m.error && <p className="error">{m.error}</p>}
      {picks && (
        <div className="briefing">
          <p>{picks.verdict}</p>
          <button className="outline" onClick={() => jump(picks.start)}>
            Play highlights · {clock(picks.start)} – {clock(picks.end)}
          </button>
          <p>{picks.why}</p>
          {picks.chaptersOnly && <small>Based on published chapters only</small>}
          {picks.segments.map((seg, i) => (
            <button className="timed" key={i} onClick={() => jump(seg.start)}>
              <b>
                {clock(seg.start)} · {seg.label}
              </b>
              {seg.summary}
            </button>
          ))}
        </div>
      )}
      {!!m.chapters.length && (
        <details>
          <summary>Chapters</summary>
          {m.chapters.map((c, i) => (
            <button className="timed" key={i} onClick={() => jump(c.start)}>
              <b>{clock(c.start)}</b>
              {c.title}
            </button>
          ))}
        </details>
      )}
      {!!m.cues.length && (
        <details>
          <summary>Transcript · {m.cues.length} segments</summary>
          <div className="cues">
            {m.cues.map((c, i) => (
              <button key={i} className="timed" onClick={() => jump(c.start)}>
                <b>{clock(c.start)}</b>
                {c.text}
              </button>
            ))}
          </div>
        </details>
      )}
    </section>
  )
}
