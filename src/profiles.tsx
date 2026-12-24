import { useState } from 'react'
import { ArrowUpRight, LoaderCircle, UserRoundSearch } from 'lucide-react'
import type { findProfiles, SocialProfile } from '../server/profiles.ts'
import { tool } from './client.ts'

export function SocialProfiles({ name, linked = [] }: { name: string; linked?: SocialProfile[] }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof findProfiles>>>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function lookup() {
    setBusy(true)
    setFailed(false)
    try {
      setResult(await tool('person_profiles', { name }))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const found = result?.profiles.filter((p) => !linked.some((l) => l.network === p.network))
  function follow(p: SocialProfile) {
    return (
      <a
        key={p.url}
        className="social-profile"
        href={p.url}
        target="_blank"
        rel="noreferrer"
        aria-label={'Follow ' + name + ' on ' + p.network + ' · ' + p.handle}
      >
        <span>
          Follow on {p.network} <ArrowUpRight />
        </span>
        {p.handle}
      </a>
    )
  }
  return (
    <>
      {linked.map(follow)}
      {linked.length < 2 && !result && (
        <button
          className="tracking"
          title={'Look up ' + name + ' on Wikidata for Bluesky and Mastodon accounts'}
          onClick={lookup}
          disabled={busy}
        >
          {busy ? <LoaderCircle className="spin" /> : <UserRoundSearch />}
          {busy
            ? 'Checking Wikidata…'
            : failed
              ? 'Wikidata unavailable · Retry'
              : 'Find profiles on Wikidata'}
        </button>
      )}
      {found && (
        <div className="profile-result" role="status">
          {found.length ? (
            <>
              <small>Wikidata · {result?.description || name}</small>
              {found.map(follow)}
            </>
          ) : (
            <small>
              {linked.length ? 'No other clear match on Wikidata.' : 'No clear match on Wikidata.'}
            </small>
          )}
        </div>
      )}
    </>
  )
}
