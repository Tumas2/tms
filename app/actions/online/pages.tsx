import type { Handle, RemixNode } from 'remix/component'

import type { Image } from '../../data/tables.ts'
import type { TmdbEpisode, TmdbResult } from '../../media/tmdb.ts'
import { onlineImageUrl } from '../../ui/public/tmdb-links.ts'
import { routes } from '../../routes.ts'
import { Cover } from '../../ui/cards.tsx'
import type { CoverShape } from '../../ui/cards.tsx'
import { SubmitButton } from '../../ui/public/submit-button.tsx'
import { Document } from '../document.tsx'
import type { Crumb, NavKey } from '../document.tsx'

// Find online: search TMDB, see what it would fill in, tick what to use, fill it in.

export interface PageFrame {
  // Where it's looked up: TMDB, or AniList for anime shows.
  source?: 'TMDB' | 'AniList'
  // "show" or "movie", for the wording.
  what: 'show' | 'movie'
  title: string
  nav: NavKey
  // Up to the show or movie (linked); "Find online" is added after it.
  crumbs: Crumb[]
  // The show's or movie's own page, and this feature's address on it.
  backHref: string
  href: string
}

function Frame(handle: Handle<{ frame: PageFrame; children?: RemixNode }>) {
  return () => {
    let { frame } = handle.props
    return (
      <Document title={`Find ${frame.title} online`} nav={frame.nav} crumbs={[...frame.crumbs, { label: 'Find online' }]}>
        <div class="page-head">
          <div>
            <span class="eyebrow">Find online</span>
            <h1>{frame.title}</h1>
          </div>
        </div>
        {handle.props.children}
        <p class="muted" style="font-size: 14px">
          {frame.source === 'AniList' ? (
            <>
              From <a href="https://anilist.co">AniList</a>.
            </>
          ) : (
            <>
              From <a href="https://www.themoviedb.org">TMDB</a>. This product uses the TMDB API but is not endorsed or certified by TMDB.
            </>
          )}
        </p>
      </Document>
    )
  }
}

export function NoKeyPage(handle: Handle<{ frame: PageFrame }>) {
  return () => (
    <Frame frame={handle.props.frame}>
      <p class="notice">
        <strong>TMS needs a TMDB key first.</strong> It's free. Add it in <a href={routes.manage.online.href()}>Manage › Online info</a>.
      </p>
    </Frame>
  )
}

export function SearchPage(
  handle: Handle<{
    frame: PageFrame
    query: string
    year: number | null
    results: TmdbResult[] | null
    error?: string
    // 'post': "This one" sends the choice straight away (New files), instead of showing what it would fill in.
    pick?: 'link' | 'post'
    // Sent along with the search and the choice.
    hidden?: Record<string, string>
    // Shown under the search box.
    children?: RemixNode
  }>,
) {
  return () => {
    let { frame, query, year, results, error, pick = 'link', hidden = {} } = handle.props
    let hiddenInputs = Object.entries(hidden).map(([name, value]) => <input type="hidden" name={name} value={value} />)
    return (
      <Frame frame={frame}>
        <form method="get" action={frame.href} class="form-card">
          <input type="hidden" name="search" value="yes" />
          {hiddenInputs}
          <p class="inline-form" style="margin: 0">
            <label>
              Search for <input name="q" size={32} value={query} required />
            </label>
            <label>
              Year <input name="year" size={4} inputMode="numeric" value={year === null ? '' : String(year)} />
            </label>
            <button type="submit">Search</button>
          </p>
          <p class="muted" style="margin-bottom: 0; font-size: 14px">
            Not the right results? Try fewer words, the original title, or no year.
          </p>
        </form>
        {handle.props.children}
        {error && <p class="error notice">{error}</p>}
        {results && results.length === 0 && !error && (
          <p class="note">
            Nothing found on {frame.source ?? 'TMDB'} for "{query}"{year ? ` from ${year}` : ''}.
          </p>
        )}
        {results && results.length > 0 && (
          <ul class="rows">
            {results.map((result) => (
              <li key={String(result.id)} class="row online-result">
                <Cover title={result.title} shape="poster" imageUrl={result.poster ? onlineImageUrl(result.poster, 'w185') : null} />
                <span class="row-main">
                  <strong>
                    {result.title}
                    {result.year ? ` (${result.year})` : ''}
                  </strong>
                  {result.originalTitle && <span class="muted">{result.originalTitle}</span>}
                  {result.overview && <span class="muted online-overview">{result.overview}</span>}
                </span>
                {pick === 'post' ? (
                  <form method="post" action={frame.href} class="inline-form">
                    <input type="hidden" name="tmdb" value={String(result.id)} />
                    {hiddenInputs}
                    <SubmitButton label="This one" pending="Saving…" class="primary" />
                  </form>
                ) : (
                  <a href={`${frame.href}?tmdb=${result.id}`} class="button primary">
                    This one
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </Frame>
    )
  }
}

// One thing that would change: a text (title, year, description) or a picture (cover, banner).
export type FieldChange =
  | { kind: 'text'; field: string; label: string; now: string; next: string; ticked: boolean }
  | { kind: 'picture'; field: string; label: string; now: Image | undefined; next: string; shape: CoverShape; ticked: boolean }

export interface EpisodeChange {
  itemId: string
  season: number
  episode: number | null
  title: string
  hasDescription: boolean
  picture: Image | undefined
  // What TMDB has for that season and episode number, if anything.
  online: TmdbEpisode | null
}

function FieldRow(handle: Handle<{ change: FieldChange }>) {
  return () => {
    let { change } = handle.props
    return (
      <label class="row online-change">
        <input type="checkbox" name="field" value={change.field} checked={change.ticked} />
        <span class="row-main">
          <strong>{change.label}</strong>
          {change.kind === 'text' ? (
            <>
              <span class="online-new">{change.next}</span>
              <span class="muted">Now: {change.now || 'nothing'}</span>
            </>
          ) : (
            <span class="online-pictures">
              <span>
                <span class="muted">From TMDB</span>
                <Cover title="" shape={change.shape} imageUrl={onlineImageUrl(change.next, change.shape === 'poster' ? 'w342' : 'w780')} />
              </span>
              <span>
                <span class="muted">Now</span>
                {change.now ? <Cover title="" shape={change.shape} imageId={change.now.id} /> : <span class="muted">none</span>}
              </span>
            </span>
          )}
        </span>
      </label>
    )
  }
}

function differs(e: EpisodeChange): boolean {
  if (!e.online) return false
  return (e.online.title !== '' && e.online.title !== e.title) || (e.online.overview !== '' && !e.hasDescription) || (e.online.still !== null && !e.picture)
}

export function PreviewPage(
  handle: Handle<{
    frame: PageFrame
    // The match on TMDB.
    found: { title: string; year: number | null; page: string }
    fields: FieldChange[]
    // What's already the same ("Title, Year").
    same: string[]
    episodes: EpisodeChange[] | null
    // The remembered match (shown when it's opened straight away).
    remembered: boolean
    tmdbId: number
    error?: string
  }>,
) {
  return () => {
    let { frame, found, fields, same, episodes, remembered, tmdbId, error } = handle.props
    let searchHref = `${frame.href}?search=yes`
    let seasons = episodes ? [...new Set(episodes.map((e) => e.season))] : []
    let nothing = fields.length === 0 && !episodes?.some((e) => e.online)
    return (
      <Frame frame={frame}>
        <p class="note">
          {remembered ? 'Matched earlier with' : 'Found'}{' '}
          <a href={found.page}>
            <strong>
              {found.title}
              {found.year ? ` (${found.year})` : ''}
            </strong>
          </a>{' '}
          on {frame.source ?? 'TMDB'}. Not the right {frame.what}? <a href={searchHref}>Search again</a>
        </p>
        {error && <p class="error notice">{error}</p>}
        <form method="post" action={frame.href}>
          <input type="hidden" name="tmdb" value={String(tmdbId)} />
          <section class="form-card">
            <h2>The {frame.what}</h2>
            {fields.length > 0 ? (
              <>
                <p class="muted" style="margin-top: 0">
                  Ticked things are filled in from {frame.source ?? 'TMDB'}. Untick what you want to keep as it is.
                </p>
                <div class="rows" style="margin-bottom: 0">
                  {fields.map((change) => (
                    <FieldRow key={change.field} change={change} />
                  ))}
                </div>
              </>
            ) : (
              <p class="muted" style="margin: 0">
                {frame.source ?? 'TMDB'} has nothing different for the {frame.what} itself.
              </p>
            )}
            {same.length > 0 && (
              <p class="muted" style="margin-bottom: 0; font-size: 14px">
                Already the same: {same.join(', ').toLowerCase()}.
              </p>
            )}
          </section>

          {episodes && episodes.length > 0 && (
            <section class="form-card">
              <h2>Episodes</h2>
              <p class="inline-form">
                <span class="muted">For each ticked episode, fill in its</span>
                <label>
                  <input type="checkbox" name="part" value="title" checked /> name
                </label>
                <label>
                  <input type="checkbox" name="part" value="description" checked /> description
                </label>
                <label>
                  <input type="checkbox" name="part" value="picture" checked /> picture
                </label>
              </p>
              <p class="muted" style="font-size: 14px">
                Episodes are matched by season and episode number. A description or picture an episode already has is replaced too.
              </p>
              {seasons.map((season) => (
                <div key={String(season)}>
                  <h3>Season {season}</h3>
                  <div class="rows">
                    {episodes
                      .filter((e) => e.season === season)
                      .map((e) =>
                        e.online ? (
                          <label key={e.itemId} class="row online-change">
                            <input type="checkbox" name="episode" value={e.itemId} checked={differs(e)} />
                            <span class="row-num">{e.episode ?? '?'}</span>
                            <Cover title="" shape="wide" imageUrl={e.online.still ? onlineImageUrl(e.online.still, 'w300') : null} />
                            <span class="row-main">
                              <strong>{e.online.title || e.title}</strong>
                              {e.online.title && e.online.title !== e.title && <span class="muted">Now: {e.title}</span>}
                              {e.online.overview && <span class="muted online-overview">{e.online.overview}</span>}
                            </span>
                          </label>
                        ) : (
                          <div key={e.itemId} class="row online-change muted">
                            <span class="row-num">{e.episode ?? '?'}</span>
                            <span class="row-main">
                              <span>{e.title}</span>
                              <span class="muted">
                                {e.episode === null ? 'Has no episode number, so it can’t be matched.' : 'Not on TMDB with this season and episode number.'}
                              </span>
                            </span>
                          </div>
                        ),
                      )}
                  </div>
                </div>
              ))}
            </section>
          )}

          <div class="sticky-bar">
            <a href={frame.backHref} class="button quiet">
              Cancel
            </a>
            {!nothing && <SubmitButton label="Fill in" pending="Filling in… (pictures take a moment)" class="primary" />}
          </div>
        </form>
      </Frame>
    )
  }
}

export function DonePage(handle: Handle<{ frame: PageFrame; lines: string[]; problems: string[] }>) {
  return () => {
    let { frame, lines, problems } = handle.props
    return (
      <Frame frame={frame}>
        <section class="form-card">
          <h2>Filled in from {frame.source ?? 'TMDB'}</h2>
          {lines.length > 0 ? (
            <ul>
              {lines.map((line) => (
                <li>{line}</li>
              ))}
            </ul>
          ) : (
            <p>Nothing was ticked, so nothing changed.</p>
          )}
          {problems.length > 0 && (
            <div class="notice">
              <strong>Some things didn't work:</strong>
              <ul>
                {problems.map((problem) => (
                  <li>{problem}</li>
                ))}
              </ul>
            </div>
          )}
          <p style="margin-bottom: 0">
            <a href={frame.backHref} class="button primary">
              Back to the {frame.what}
            </a>
          </p>
        </section>
      </Frame>
    )
  }
}
