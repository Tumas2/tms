import type { Handle } from 'remix/component'
import type { Database } from 'remix/data-table'

import { markWords, queryWords, search, searchGroups } from '../data/search.ts'
import type { SearchGroup, SearchHit } from '../data/search.ts'
import type { User } from '../data/tables.ts'
import { routes } from '../routes.ts'
import { Cover } from '../ui/cards.tsx'
import { PhoneBadge } from '../ui/public/downloads.tsx'
import type { CoverShape } from '../ui/cards.tsx'
import { Icon, PlayIcon } from '../ui/public/icons.tsx'
import { MusicPlay } from '../ui/public/music-ui.tsx'
import { PlayHere } from '../ui/public/player-ui.tsx'
import { Document } from './document.tsx'

// Results per group on the All view; the group's chip shows the rest.
const PER_GROUP = 5
// On a group's own view.
const MAX = 100

const shapeFor: Record<SearchGroup, CoverShape> = {
  movies: 'poster',
  shows: 'poster',
  episodes: 'wide',
  artists: 'square',
  albums: 'square',
  songs: 'square',
  audiobooks: 'square',
  podcasts: 'square',
  'podcast-episodes': 'square',
  youtube: 'wide',
  games: 'poster',
}

// Text with the query words in the accent colour.
function Marked(handle: Handle<{ text: string; words: string[] }>) {
  return () => (
    <>
      {markWords(handle.props.text, handle.props.words).map((part, i) =>
        part.hit ? <mark key={String(i)}>{part.text}</mark> : part.text,
      )}
    </>
  )
}

function HitRow(handle: Handle<{ hit: SearchHit; words: string[] }>) {
  return () => {
    let { hit, words } = handle.props
    let shape = shapeFor[hit.group]
    let chapter = hit.where === 'chapter'
    return (
      <li class="row">
        <span class={shape === 'wide' ? 'row-thumb cover-wide' : 'row-thumb'}>
          <Cover title={hit.title} shape={shape} imageId={hit.imageId} imageUrl={hit.imageUrl} />
        </span>
        <span class="row-main">
          <a href={hit.href}>
            <Marked text={hit.title} words={words} />
          </a>
          <span class="muted">
            {hit.sub}
            {hit.queued && ' · in your queue'}
            <PhoneBadge itemId={hit.id} collectionId={hit.id} separator={hit.sub !== '' || hit.queued} />
          </span>
          {hit.where && hit.snippet && (
            <span class="search-where">
              {chapter ? 'Chapter: ' : `Found ${hit.where}: `}
              <Marked text={hit.snippet} words={words} />
            </span>
          )}
        </span>
        {hit.musicList && (
          <span class="row-side">
            <MusicPlay list={hit.musicList} songId={hit.id} title={hit.title} />
          </span>
        )}
        {hit.playHref && (
          <span class="row-side">
            {hit.group === 'podcast-episodes' ? (
              <PlayHere itemId={hit.id} href={hit.playHref} title={hit.title} />
            ) : (
              <a href={hit.playHref} class={chapter ? 'button' : 'button play-button'} aria-label={chapter ? undefined : `Play ${hit.title}`}>
                <PlayIcon playing={false} size={13} />
                {chapter && 'Jump to chapter'}
              </a>
            )}
          </span>
        )}
      </li>
    )
  }
}

export async function renderSearch(db: Database, user: User | null, params: URLSearchParams) {
  let query = (params.get('q') ?? '').trim()
  let words = queryWords(query)
  let hits = await search(db, user, query)
  let wanted = searchGroups.find((group) => group.key === params.get('in'))?.key ?? null
  let counts = new Map<SearchGroup, number>()
  for (let hit of hits) counts.set(hit.group, (counts.get(hit.group) ?? 0) + 1)
  let present = searchGroups.filter((group) => counts.has(group.key))
  let href = (group: SearchGroup | null) => {
    let next = new URLSearchParams({ q: query })
    if (group) next.set('in', group)
    return `${routes.search.href()}?${next}`
  }

  return (
    <Document title={query ? `Search: ${query}` : 'Search'}>
      <h1>Search</h1>
      {/* On a phone the top bar has no search box, so the page has its own. */}
      <form method="get" action={routes.search.href()} class="search search-page" role="search">
        <Icon name="search" />
        <label class="visually-hidden" for="search-page-q">
          Search
        </label>
        <input id="search-page-q" type="search" name="q" value={query} placeholder="Search movies, shows, music, books, podcasts, games…" autofocus={!query} />
      </form>

      {!query ? (
        <p class="muted">Search titles, descriptions, show notes, authors, narrators, chapter titles, and songs, albums and artists.</p>
      ) : hits.length === 0 ? (
        <p>Nothing found for “{query}”. Check the spelling, or try fewer words.</p>
      ) : (
        <>
          <p class="muted">
            {hits.length} {hits.length === 1 ? 'result' : 'results'} for “{query}”
          </p>
          {present.length > 1 && (
            <nav aria-label="Show results from" class="chips">
              <a href={href(null)} aria-current={wanted === null ? 'true' : undefined}>
                All <span class="chip-count">{hits.length}</span>
              </a>
              {present.map((group) => (
                <a key={group.key} href={href(group.key)} aria-current={wanted === group.key ? 'true' : undefined}>
                  {group.label} <span class="chip-count">{counts.get(group.key)}</span>
                </a>
              ))}
            </nav>
          )}
          {present
            .filter((group) => wanted === null || wanted === group.key)
            .map((group) => {
              let own = hits.filter((hit) => hit.group === group.key)
              let shown = own.slice(0, wanted || present.length === 1 ? MAX : PER_GROUP)
              return (
                <section key={group.key} aria-label={group.label}>
                  <h2>{group.label}</h2>
                  <ul class="rows search-hits">
                    {shown.map((hit) => (
                      <HitRow key={hit.id} hit={hit} words={words} />
                    ))}
                  </ul>
                  {own.length > shown.length && (
                    <p>
                      <a href={href(group.key)}>
                        {wanted || present.length === 1 ? `Showing the first ${MAX} of ${own.length}. Add a word to narrow it down.` : `All ${own.length} ${group.label.toLowerCase()}`}
                      </a>
                    </p>
                  )}
                </section>
              )
            })}
        </>
      )}
    </Document>
  )
}
