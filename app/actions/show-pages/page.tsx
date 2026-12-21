// The show page, shared by the server and the app's offline pages (no server-only imports).
import type { Handle } from 'remix/component'
import { createAction } from 'remix/router'

import { episodeCode, reviewHref, sections } from '../../data/browse.ts'
import { routes } from '../../routes.ts'
import { Cover, formatDuration, Tick, timeLeft } from '../../ui/cards.tsx'
import { watchedLabel } from '../../ui/format.ts'
import { PlayIcon } from '../../ui/public/icons.tsx'
import { LiveProgress } from '../../ui/public/live.tsx'
import { MovieCardView } from '../browse.tsx'
import { Document } from '../document.tsx'
import { PhoneBadge, PhoneDownloadAll } from '../../ui/public/downloads.tsx'
import { SubmitButton } from '../../ui/public/submit-button.tsx'
import { ExtrasLine } from '../../ui/extras.tsx'
import { loadShow, nextUp } from './data.ts'
import type { EpisodeRow, ShowData } from './data.ts'

const statusLabel: Record<string, string> = { queued: 'in queue', processing: 'preparing…', failed: 'failed', none: 'not ready' }

// "49 min · 31 min left" under an episode title.
function episodeLine(e: EpisodeRow): string {
  let parts: string[] = []
  if (e.duration) parts.push(formatDuration(e.duration))
  if (e.watched?.finished) parts.push('Watched')
  else if (e.watched && e.watched.position > 5) parts.push(e.duration ? timeLeft(e.watched.position, e.duration) : watchedLabel(e.watched))
  return parts.join(' · ')
}

// Up to this many seasons show as buttons in a row; more (One Piece, Pokémon) as a list that opens.
const SEASON_BUTTONS = 8

// Watched without playing: a tick per episode that marks it watched or not.
function WatchedToggle(handle: Handle<{ showId: string; itemId: string; watched: boolean; label: string }>) {
  return () => {
    let { showId, itemId, watched, label } = handle.props
    return (
      <form method="post" action={routes.showPages.watched.href({ showId })} class="inline-form" data-rmx-reset-scroll="false">
        <input type="hidden" name="item" value={itemId} />
        <input type="hidden" name="watched" value={watched ? 'no' : 'yes'} />
        <button
          type="submit"
          class={watched ? 'watched-toggle on' : 'watched-toggle'}
          aria-pressed={watched ? 'true' : 'false'}
          aria-label={watched ? `${label} watched; mark as not watched` : `Mark ${label} as watched`}
          title={watched ? 'Watched (click to undo)' : 'Mark as watched'}
        >
          <Tick size={16} />
        </button>
      </form>
    )
  }
}

// The whole season at once: watched, or (when it all is) not watched.
function SeasonWatched(handle: Handle<{ showId: string; season: number; allWatched: boolean }>) {
  return () => {
    let { showId, season, allWatched } = handle.props
    return (
      <form method="post" action={routes.showPages.watched.href({ showId })} class="inline-form" data-rmx-reset-scroll="false">
        <input type="hidden" name="season" value={String(season)} />
        <input type="hidden" name="watched" value={allWatched ? 'no' : 'yes'} />
        <button type="submit" class="quiet">
          {allWatched ? 'Mark season as not watched' : 'Mark season as watched'}
        </button>
      </form>
    )
  }
}

function ShowPage(handle: Handle<{ data: ShowData; picked: string | null; userId: string | null }>) {
  return () => {
    let { show, episodes, unreviewed, images, movies } = handle.props.data
    let section = show.section ?? 'shows'
    let cover = images.find((image) => image.kind === 'cover')
    let seasons = [...new Set(episodes.map((e) => e.season))]
    let next = nextUp(episodes)
    let notQueued = handle.props.data.unprocessedFileIds.length
    let watchedCount = episodes.filter((e) => e.watched?.finished).length
    let resume = next && next.watched && !next.watched.finished && next.watched.position > 5
    let facts = [
      show.year,
      seasons.length > 1 && `${seasons.length} seasons`,
      episodes.length > 0 && `${episodes.length} ${episodes.length === 1 ? 'episode' : 'episodes'}`,
      movies.length > 0 && `${movies.length} ${movies.length === 1 ? 'movie' : 'movies'}`,
      watchedCount > 0 && `${watchedCount} watched`,
    ].filter(Boolean)
    // One season (or the movies) at a time: the one asked for, else the season of the next episode.
    let asked = handle.props.picked
    let picked: number | 'movies' | null =
      asked === 'movies' && movies.length > 0
        ? 'movies'
        : seasons.find((season) => String(season) === asked) ?? next?.season ?? seasons[0] ?? (movies.length > 0 ? 'movies' : null)
    let choiceHref = (choice: number | 'movies') => `${routes.showPages.show.href({ showId: show.id })}?season=${choice}#seasons`
    let current = (choice: number | 'movies') => (picked === choice ? 'true' : undefined)
    let moviesLink = movies.length > 0 && (
      <a href={choiceHref('movies')} aria-current={current('movies')}>
        Movies <span class="chip-count">{movies.length}</span>
      </a>
    )

    return (
      <Document title={show.title} nav={section} crumbs={[sections[section], { label: show.title }]} live={['queue']}>
        <section class="hero">
          <Cover title={show.title} shape="poster" imageId={cover?.id} large />
          <div class="hero-text">
            <span class="eyebrow">{section === 'anime' ? 'Anime' : 'Show'}</span>
            <h1>{show.title}</h1>
            <p class="muted">{facts.join(' · ')}</p>
            <ExtrasLine extras={handle.props.data.extras} sectionHref={sections[section].href} />
            {show.description && <p class="description">{show.description}</p>}
            <div class="actions">
              {next &&
                (next.ready ? (
                  <a href={routes.watch.show.href({ itemId: next.item.id })} class="button primary big">
                    <PlayIcon playing={false} size={16} />
                    {resume ? 'Resume' : 'Play'} {episodeCode(next.season, next.episode)}
                    {resume && next.duration ? ` · ${timeLeft(next.watched!.position, next.duration)}` : ''}
                  </a>
                ) : (
                  <span class="muted">
                    Next up: <a href={routes.items.show.href({ itemId: next.item.id })}>{episodeCode(next.season, next.episode)} {next.item.title}</a>{' '}
                    (<LiveProgress itemId={next.item.id} label={statusLabel[next.status] ?? 'not ready'} />)
                  </span>
                ))}
              <a href={routes.showPages.edit.index.href({ showId: show.id })} class="button quiet big">
                Edit show
              </a>
            </div>
          </div>
        </section>

        {unreviewed > 0 && (
          <p class="note">
            {unreviewed} more {unreviewed === 1 ? 'episode is' : 'episodes are'} waiting in <a href={reviewHref}>Manage › New files</a>.
          </p>
        )}
        {episodes.length === 0 && movies.length === 0 && (
          <p>
            No episodes yet. Put episodes in this show from <a href={reviewHref}>Manage › New files</a>.
          </p>
        )}

        {seasons.length + (movies.length > 0 ? 1 : 0) > 1 && (
          <div id="seasons" class="season-picker">
            {seasons.length <= SEASON_BUTTONS ? (
              <nav aria-label="Seasons and movies" class="segmented">
                {seasons.map((season) => (
                  <a key={String(season)} href={choiceHref(season)} aria-current={current(season)}>
                    Season {season}
                  </a>
                ))}
                {moviesLink}
              </nav>
            ) : (
              <>
                <details class="season-menu">
                  <summary class={typeof picked === 'number' ? 'button season-choice' : 'button'} aria-current={typeof picked === 'number' ? 'true' : undefined}>{typeof picked === 'number' ? `Season ${picked}` : 'Seasons'} ▾</summary>
                  <nav aria-label="Seasons" class="season-menu-list">
                    {seasons.map((season) => (
                      <a key={String(season)} href={choiceHref(season)} aria-current={current(season)}>
                        Season {season}
                      </a>
                    ))}
                  </nav>
                </details>
                {movies.length > 0 && (
                  <a href={choiceHref('movies')} class="button season-choice" aria-current={current('movies')}>
                    Movies <span class="chip-count">{movies.length}</span>
                  </a>
                )}
              </>
            )}
          </div>
        )}
        {picked === 'movies' && (
          <div>
            <h2>Movies</h2>
            <div class="grid">
              {movies.map((row) => (
                <MovieCardView key={row.movie.item.id} row={row} badge={false} />
              ))}
            </div>
          </div>
        )}
        {seasons.filter((season) => season === picked).map((season) => (
          <div key={String(season)}>
            <div class="page-head">
              <h2 style="margin: 0">Season {season}</h2>
              {handle.props.userId && (
                <SeasonWatched showId={show.id} season={season} allWatched={episodes.filter((e) => e.season === season).every((e) => e.watched?.finished)} />
              )}
              <PhoneDownloadAll
                itemIds={episodes.filter((e) => e.season === season && e.ready).map((e) => e.item.id)}
                userId={handle.props.userId}
                what="season"
              />
            </div>
            <ol class="rows">
              {episodes
                .filter((e) => e.season === season)
                .map((e) => {
                  let current = e === next
                  let started = e.watched && !e.watched.finished && e.watched.position > 5
                  return (
                    <li key={e.item.id} class={current ? 'row current' : 'row'}>
                      <span class="row-num" style={current ? 'color: var(--accent)' : undefined}>
                        {e.episode ?? '?'}
                      </span>
                      <span class="row-main">
                        <a href={routes.items.show.href({ itemId: e.item.id })}>{e.item.title}</a>
                        <span class="muted">
                          {episodeLine(e)}
                          <PhoneBadge itemId={e.item.id} separator={episodeLine(e) !== ''} />
                        </span>
                      </span>
                      <span class="row-side">
                        {handle.props.userId ? (
                          <WatchedToggle showId={show.id} itemId={e.item.id} watched={Boolean(e.watched?.finished)} label={episodeCode(e.season, e.episode)} />
                        ) : (
                          e.watched?.finished && (
                            <span class="status-tick" role="img" aria-label="Watched">
                              <Tick size={18} />
                            </span>
                          )
                        )}
                        {started && e.duration ? (
                          <span class="progress-bar" style="width: 120px">
                            <span style={`width: ${((e.watched!.position / e.duration) * 100).toFixed(1)}%`} />
                          </span>
                        ) : null}
                        {!e.ready && (
                          <span class="badge">
                            <LiveProgress itemId={e.item.id} label={statusLabel[e.status] ?? 'not ready'} />
                          </span>
                        )}
                      </span>
                      {e.ready ? (
                        <a
                          href={routes.watch.show.href({ itemId: e.item.id })}
                          class={current ? 'button primary play-button' : 'button play-button'}
                          aria-label={`${started ? 'Resume' : 'Play'} episode ${e.episode ?? ''}`}
                        >
                          <PlayIcon playing={false} size={14} />
                        </a>
                      ) : (
                        <span class="play-button" />
                      )}
                    </li>
                  )
                })}
            </ol>
          </div>
        ))}

        {notQueued > 0 && (
          <form method="post" data-rmx-reset-scroll="false" action={routes.showPages.convert.href({ showId: show.id })} class="note prepare-all">
            <span>
              {notQueued} {notQueued === 1 ? 'episode is' : 'episodes are'} not ready to watch yet and not in the queue.
            </span>
            <SubmitButton label={notQueued === 1 ? 'Prepare it' : 'Prepare them all'} pending="Adding to the queue…" class="quiet" />
          </form>
        )}
      </Document>
    )
  }
}

export const showPage = createAction(routes.showPages.show, async (context) => {
  let data = await loadShow(context.db, context.params.showId, context.user)
  if (!data) return new Response('Show not found', { status: 404 })
  return context.render(<ShowPage data={data} picked={context.url.searchParams.get('season')} userId={context.user?.id ?? null} />)
})
