import type { SectionKey } from '../data/empty-sections.ts'
import type { Handle, RemixNode } from 'remix/component'
import type { Database } from 'remix/data-table'
import { inList } from 'remix/data-table'

import { loadCovers, loadDurations, loadNotReadyLabels, loadReady, loadWatched, reviewHref, sections } from '../data/browse.ts'
import type { Watched } from '../data/browse.ts'
import { listShows, loadShowEpisodes } from '../data/shows.ts'
import { listSectionMovies, listSeriesMovies, listShowMovies } from '../data/movies.ts'
import { genresOf, withGenre } from '../data/extras.ts'
import { movieSeries } from '../data/tables.ts'
import type { MovieRow } from '../data/movies.ts'
import { audiobookInfo, itemInCollection, libraries, mediaFiles, mediaItems, movieInfo, progress } from '../data/tables.ts'
import type { Collection, LibraryType, MediaItem, ShowSection, User } from '../data/tables.ts'
import { loadLatestEpisodes, loadNewCounts, loadPodcastList } from '../data/podcast-data.ts'
import { EpisodeItem } from './podcasts/episode-row.tsx'
import { listChannels, listPlaylists, loadPlacements } from '../data/youtube.ts'
import { routes } from '../routes.ts'
import { Avatar, Card, Cover, CoverBadge, CoverProgress, formatDuration, ListControls, pick, timeLeft, WatchedTick } from '../ui/cards.tsx'
import { PhoneBadge, PhoneMark } from '../ui/public/downloads.tsx'
import type { Choice, CoverShape } from '../ui/cards.tsx'
import { watchedLabel } from '../ui/format.ts'
import { Icon } from '../ui/public/icons.tsx'
import type { QueueEntry } from '../ui/public/player-store.ts'
import { SwitchServerTile } from '../ui/public/app-links.tsx'
import { DownloadsPage } from '../ui/public/downloads.tsx'
import { PlayHere, PlayingLabel } from '../ui/public/player-ui.tsx'
import { loadQueueEntries } from '../data/queue-entries.ts'
import type { IconName } from '../ui/public/icons.tsx'
import { LiveProgress } from '../ui/public/live.tsx'
import { AWAY_FROM_HOME, Document } from './document.tsx'
import { PhoneGamesSection } from '../ui/public/phone-games.tsx'

const itemTypeFor = { movies: 'movie', audiobooks: 'audiobook', podcasts: 'podcast', youtube: 'youtube' } as const
type ItemSection = keyof typeof itemTypeFor

// What to say when a section is empty: add a folder, or review the new files.
async function emptyHint(db: Database, type: LibraryType) {
  let folders = await db.query(libraries).where({ type }).count()
  if (folders === 0) {
    return (
      <p>
        Nothing here yet. Add a {sections[type].label} folder in <a href={routes.manage.libraries.index.href()}>Manage › Libraries</a>.
      </p>
    )
  }
  return (
    <p>
      Nothing here yet. New files show up here once they're reviewed in <a href={reviewHref}>Manage › New files</a>.
    </p>
  )
}

// Reviewed items waiting in New, so a section can mention them.
async function countNew(db: Database, type: LibraryType): Promise<number> {
  let folderIds = (await db.findMany(libraries, { where: { type } })).map((library) => library.id)
  if (folderIds.length === 0) return 0
  let files = await db.findMany(mediaFiles, { where: inList(mediaFiles.library_id, folderIds) })
  let itemIds = [...new Set(files.map((file) => file.item_id))]
  if (itemIds.length === 0) return 0
  return db.query(mediaItems).where(inList(mediaItems.id, itemIds)).where({ reviewed: false }).count()
}

function NewNote(handle: Handle<{ count: number }>) {
  return () =>
    handle.props.count > 0 ? (
      <p class="note">
        {handle.props.count} new {handle.props.count === 1 ? 'file is' : 'files are'} waiting in{' '}
        <a href={reviewHref}>Manage › New files</a>.
      </p>
    ) : null
}

interface ItemRow {
  item: MediaItem
  year: number | null
  author: string | null
  cover: string | undefined
  ready: boolean
  status: string
  watched: Watched | undefined
  duration: number | undefined
}

// "1984 · 1 h 05 min left" under a poster.
function itemSub(row: ItemRow, finishedWord: string): string {
  let parts: string[] = []
  if (row.year !== null) parts.push(String(row.year))
  if (row.author) parts.push(row.author)
  if (row.watched?.finished) parts.push(finishedWord)
  else if (row.watched && row.watched.position > 5) {
    parts.push(row.duration ? timeLeft(row.watched.position, row.duration) : watchedLabel(row.watched))
  }
  return parts.join(' · ')
}

function inProgress(watched: Watched | undefined): boolean {
  return !!watched && !watched.finished && watched.position > 5
}

const watchFilters = (books: boolean): Choice[] => [
  { value: 'all', label: 'All' },
  { value: 'unwatched', label: books ? 'Not listened' : 'Not watched' },
  { value: 'progress', label: 'In progress' },
]

export async function renderItemSection(db: Database, user: User | null, section: ItemSection, params = new URLSearchParams()) {
  let items = await db.findMany(mediaItems, { where: { type: itemTypeFor[section], reviewed: true }, orderBy: ['title', 'asc'] })
  let years = new Map<string, number | null>()
  if (section === 'movies' && items.length) {
    let infos = await db.findMany(movieInfo, { where: inList(movieInfo.item_id, items.map((item) => item.id)) })
    for (let info of infos) years.set(info.item_id, info.year)
    // Anime movies are listed in Anime only.
    let anime = new Set(infos.filter((info) => info.section === 'anime').map((info) => info.item_id))
    items = items.filter((item) => !anime.has(item.id))
  }
  let ids = items.map((item) => item.id)
  let authors = new Map<string, string | null>()
  if (section === 'audiobooks' && ids.length) {
    for (let info of await db.findMany(audiobookInfo, { where: inList(audiobookInfo.item_id, ids) })) authors.set(info.item_id, info.author)
  }
  let [covers, ready, watched, labels, durations] = await Promise.all([
    loadCovers(db, 'item', ids),
    loadReady(db, ids),
    loadWatched(db, user, ids),
    loadNotReadyLabels(db, ids),
    loadDurations(db, ids),
  ])
  let rows: ItemRow[] = items.map((item) => ({
    item,
    year: years.get(item.id) ?? null,
    author: authors.get(item.id) ?? null,
    cover: covers.get(item.id),
    ready: ready.has(item.id),
    status: labels.get(item.id) ?? 'not ready',
    watched: watched.get(item.id),
    duration: durations.get(item.id),
  }))
  let label = sections[section].label
  let books = section === 'audiobooks'
  let started = rows.filter((row) => inProgress(row.watched)).length
  let total = rows.length
  let filters = watchFilters(books)
  let sorts: Choice[] = [
    // Movies start in a new random order each time; the first is the default.
    ...(section === 'movies' ? [{ value: 'random', label: 'Random' }] : []),
    { value: 'title', label: 'Title' },
    books ? { value: 'author', label: 'Author' } : { value: 'year', label: 'Year' },
    { value: 'added', label: 'Recently added' },
  ]
  let filter = pick(params, 'show', filters)
  let sort = pick(params, 'sort', sorts)
  // Movies: a genre from TMDB (?genre=Drama).
  let genres = section === 'movies' ? await genresOf(db, ids) : []
  let genre = genres.find((g) => g === params.get('genre')) ?? null
  if (genre) {
    let withIt = await withGenre(db, genre)
    rows = rows.filter((row) => withIt.has(row.item.id))
  }
  if (filter === 'unwatched') rows = rows.filter((row) => !row.watched?.finished && !inProgress(row.watched))
  if (filter === 'progress') rows = rows.filter((row) => inProgress(row.watched))
  // Items without a year or author go last.
  if (sort === 'year') rows.sort((a, b) => (b.year ?? -Infinity) - (a.year ?? -Infinity))
  if (sort === 'author') rows.sort((a, b) => (a.author ?? '\uffff').localeCompare(b.author ?? '\uffff') || a.item.title.localeCompare(b.item.title))
  if (sort === 'added') rows.sort((a, b) => b.item.created_at - a.item.created_at)
  if (sort === 'random') rows = shuffled(rows)
  let noun = books ? (total === 1 ? 'book' : 'books') : section === 'movies' ? (total === 1 ? 'movie' : 'movies') : total === 1 ? 'item' : 'items'

  return (
    // In random order the page doesn't refresh itself (it would shuffle again under you).
    <Document title={label} nav={section} live={sort === 'random' ? undefined : ['queue']}>
      <div class="page-head">
        <div>
          <h1>{label}</h1>
          {total > 0 && (
            <p>
              {total} {noun}
              {started > 0 && ` · ${started} in progress`}
            </p>
          )}
        </div>
        {total > 0 && (
          <ListControls path={sections[section].href} filters={user ? filters : undefined} filter={filter} sorts={sorts} sort={sort} keep={genre ? { genre } : undefined} />
        )}
      </div>
      <GenreChips path={sections[section].href} genres={genres} genre={genre} params={params} />
      <NewNote count={await countNew(db, section)} />
      {total === 0 ? (
        await emptyHint(db, section)
      ) : rows.length === 0 ? (
        <p class="muted">Nothing here with this filter.</p>
      ) : (
        <div class="grid">
          {rows.map((row) => (
            <Card
              key={row.item.id}
              href={routes.items.show.href({ itemId: row.item.id })}
              title={row.item.title}
              sub={itemSub(row, books ? 'Listened' : 'Watched')}
            >
              <Cover title={row.item.title} shape={books ? 'square' : 'poster'} imageId={row.cover}>
                {!row.ready && (
                  <CoverBadge>
                    <LiveProgress itemId={row.item.id} label={row.status} />
                  </CoverBadge>
                )}
                {row.watched?.finished && <WatchedTick label={books ? 'Listened' : 'Watched'} />}
                {inProgress(row.watched) && row.duration ? <CoverProgress fraction={row.watched!.position / row.duration} /> : null}
                <PhoneMark itemId={row.item.id} />
              </Cover>
            </Card>
          ))}
        </div>
      )}
    </Document>
  )
}

interface ShowRow {
  show: Collection
  cover: string | undefined
  episodes: number
  movies: number
  watched: number
  started: boolean
}

// A movie card among shows (Anime page) or on a show's page.
export interface MovieCard {
  movie: MovieRow
  cover: string | undefined
  ready: boolean
  status: string
  watched: Watched | undefined
  duration: number | undefined
}

export async function loadMovieCards(db: Database, user: User | null, movies: MovieRow[]): Promise<MovieCard[]> {
  let ids = movies.map((movie) => movie.item.id)
  let [covers, ready, watched, labels, durations] = await Promise.all([
    loadCovers(db, 'item', ids),
    loadReady(db, ids),
    loadWatched(db, user, ids),
    loadNotReadyLabels(db, ids),
    loadDurations(db, ids),
  ])
  return movies.map((movie) => ({
    movie,
    cover: covers.get(movie.item.id),
    ready: ready.has(movie.item.id),
    status: labels.get(movie.item.id) ?? 'not ready',
    watched: watched.get(movie.item.id),
    duration: durations.get(movie.item.id),
  }))
}

type SectionRow = { kind: 'show'; row: ShowRow } | { kind: 'movie'; row: MovieCard }

function rowTitle(entry: SectionRow) {
  return entry.kind === 'show' ? entry.row.show.title : entry.row.movie.item.title
}
function rowYear(entry: SectionRow) {
  return entry.kind === 'show' ? entry.row.show.year : entry.row.movie.year
}
function rowAdded(entry: SectionRow) {
  return entry.kind === 'show' ? entry.row.show.created_at : entry.row.movie.item.created_at
}

export async function renderShowSection(db: Database, user: User | null, section: ShowSection, params = new URLSearchParams()) {
  let shows = await listShows(db, section)
  let covers = await loadCovers(db, 'collection', shows.map((show) => show.id))
  let episodeIds = new Map<string, string[]>()
  for (let show of shows) episodeIds.set(show.id, (await loadShowEpisodes(db, show.id)).map((row) => row.itemId))
  let watched = await loadWatched(db, user, [...episodeIds.values()].flat())
  let movieCounts = new Map<string, number>()
  for (let show of shows) movieCounts.set(show.id, (await listShowMovies(db, show.id)).length)
  let showRows: ShowRow[] = shows.map((show) => {
    let ids = episodeIds.get(show.id) ?? []
    let seen = ids.map((id) => watched.get(id)).filter((w) => w !== undefined)
    return {
      show,
      cover: covers.get(show.id),
      episodes: ids.length,
      movies: movieCounts.get(show.id) ?? 0,
      watched: seen.filter((w) => w.finished).length,
      started: seen.some((w) => w.finished || w.position > 5),
    }
  })

  // Anime movies that don't belong to a show are listed here, mixed in with the shows.
  let movies = section === 'anime' ? await listSectionMovies(db, 'anime') : []
  let movieRows = await loadMovieCards(db, user, movies)

  let all: SectionRow[] = [
    ...showRows.map((row) => ({ kind: 'show' as const, row })),
    ...movieRows.map((row) => ({ kind: 'movie' as const, row })),
  ].sort((a, b) => rowTitle(a).localeCompare(rowTitle(b)))
  let label = sections[section].label
  let filters: Choice[] = [
    { value: 'all', label: 'All' },
    { value: 'unwatched', label: 'Not started' },
    { value: 'progress', label: 'In progress' },
  ]
  let sorts: Choice[] = [
    // A new random order each time, like Movies; the first is the default.
    { value: 'random', label: 'Random' },
    { value: 'title', label: 'Title' },
    { value: 'year', label: 'Year' },
    { value: 'added', label: 'Recently added' },
  ]
  let filter = pick(params, 'show', filters)
  let sort = pick(params, 'sort', sorts)
  let started = (entry: SectionRow) =>
    entry.kind === 'show' ? entry.row.started : !!entry.row.watched && (entry.row.watched.finished || entry.row.watched.position > 5)
  let unfinished = (entry: SectionRow) => (entry.kind === 'show' ? entry.row.watched < entry.row.episodes : !entry.row.watched?.finished)
  let rows = all.filter((entry) => (filter === 'unwatched' ? !started(entry) : filter === 'progress' ? started(entry) && unfinished(entry) : true))
  // A genre from TMDB or AniList (?genre=Drama).
  let entryId = (entry: SectionRow) => (entry.kind === 'show' ? entry.row.show.id : entry.row.movie.item.id)
  let genres = await genresOf(db, all.map(entryId))
  let genre = genres.find((g) => g === params.get('genre')) ?? null
  if (genre) {
    let withIt = await withGenre(db, genre)
    rows = rows.filter((entry) => withIt.has(entryId(entry)))
  }
  if (sort === 'year') rows.sort((a, b) => (rowYear(b) ?? -Infinity) - (rowYear(a) ?? -Infinity))
  if (sort === 'added') rows.sort((a, b) => rowAdded(b) - rowAdded(a))
  if (sort === 'random') rows = shuffled(rows)
  let counts = [
    `${showRows.length} ${showRows.length === 1 ? 'show' : 'shows'}`,
    movieRows.length > 0 && `${movieRows.length} ${movieRows.length === 1 ? 'movie' : 'movies'}`,
  ].filter(Boolean)

  return (
    <Document title={label} nav={section}>
      <div class="page-head">
        <div>
          <h1>{label}</h1>
          {all.length > 0 && <p>{counts.join(' · ')}</p>}
        </div>
        {all.length > 0 && (
          <ListControls path={sections[section].href} filters={user ? filters : undefined} filter={filter} sorts={sorts} sort={sort} keep={genre ? { genre } : undefined} />
        )}
      </div>
      <GenreChips path={sections[section].href} genres={genres} genre={genre} params={params} />
      <NewNote count={await countNew(db, section)} />
      {all.length === 0 ? (
        await emptyHint(db, section)
      ) : rows.length === 0 ? (
        <p class="muted">Nothing here with this filter.</p>
      ) : (
        <div class="grid">
          {rows.map((entry) => (entry.kind === 'show' ? <ShowCard key={entry.row.show.id} row={entry.row} /> : <MovieCardView key={entry.row.movie.item.id} row={entry.row} />))}
        </div>
      )}
    </Document>
  )
}

// A copy in random order (Fisher–Yates).
function shuffled<T>(list: T[]): T[] {
  let copy = [...list]
  for (let i = copy.length - 1; i > 0; i--) {
    let j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

// The genres of a list's movies or shows, as chips that filter it (keeping the other choices).
function GenreChips(handle: Handle<{ path: string; genres: string[]; genre: string | null; params: URLSearchParams }>) {
  return () => {
    let { path, genres, genre, params } = handle.props
    if (genres.length === 0) return null
    let href = (next: string | null) => {
      let kept = new URLSearchParams()
      for (let name of ['show', 'sort']) if (params.get(name)) kept.set(name, params.get(name)!)
      if (next) kept.set('genre', next)
      let query = kept.toString()
      return query ? `${path}?${query}` : path
    }
    return (
      <nav aria-label="Genre" class="chips genre-filter">
        <a href={href(null)} aria-current={genre === null ? 'true' : undefined}>
          All genres
        </a>
        {genres.map((name) => (
          <a href={href(name)} aria-current={genre === name ? 'true' : undefined}>
            {name}
          </a>
        ))}
      </nav>
    )
  }
}

// A film series (TMDB's collections, like James Bond): the movies of it in TMS, oldest first.
export async function renderSeries(db: Database, user: User | null, seriesId: string) {
  let series = await db.find(movieSeries, seriesId)
  if (!series) return null
  let cards = await loadMovieCards(db, user, await listSeriesMovies(db, series.id))
  return (
    <Document title={series.title} nav="movies" crumbs={[sections.movies, { label: series.title }]}>
      <div class="page-head">
        <div>
          <span class="eyebrow">Film series</span>
          <h1>{series.title}</h1>
          <p>
            {cards.length} {cards.length === 1 ? 'movie' : 'movies'} in TMS, oldest first
          </p>
        </div>
      </div>
      <div class="grid">
        {cards.map((row) => (
          <MovieCardView key={row.movie.item.id} row={row} />
        ))}
      </div>
    </Document>
  )
}

function ShowCard(handle: Handle<{ row: ShowRow }>) {
  return () => {
    let { row } = handle.props
    return (
      <Card
        href={routes.showPages.show.href({ showId: row.show.id })}
        title={row.show.title}
        sub={[
          row.show.year,
          row.episodes > 0 && `${row.episodes} ${row.episodes === 1 ? 'episode' : 'episodes'}`,
          row.movies > 0 && `${row.movies} ${row.movies === 1 ? 'movie' : 'movies'}`,
          row.watched > 0 && `${row.watched} watched`,
        ]
          .filter(Boolean)
          .join(' · ')}
      >
        <Cover title={row.show.title} shape="poster" imageId={row.cover}>
          {row.episodes > 0 && row.watched === row.episodes && <WatchedTick />}
          {row.started && row.watched < row.episodes && row.episodes > 0 ? <CoverProgress fraction={row.watched / row.episodes} /> : null}
          <PhoneMark collectionId={row.show.id} />
        </Cover>
      </Card>
    )
  }
}

// A movie among shows: "Movie" on the cover (or how far it is from ready), "Movie · 2001" under it.
export function MovieCardView(handle: Handle<{ row: MovieCard; badge?: boolean }>) {
  return () => {
    let { row, badge = true } = handle.props
    let { item, year } = row.movie
    let inProgressNow = inProgress(row.watched)
    let sub = [
      badge && 'Movie',
      year,
      row.watched?.finished ? 'Watched' : inProgressNow && (row.duration ? timeLeft(row.watched!.position, row.duration) : watchedLabel(row.watched)),
    ]
      .filter(Boolean)
      .join(' · ')
    return (
      <Card href={routes.items.show.href({ itemId: item.id })} title={item.title} sub={sub}>
        <Cover title={item.title} shape="poster" imageId={row.cover}>
          {!row.ready ? (
            <CoverBadge>
              <LiveProgress itemId={item.id} label={row.status} />
            </CoverBadge>
          ) : (
            badge && <CoverBadge>Movie</CoverBadge>
          )}
          {row.watched?.finished && <WatchedTick />}
          {inProgressNow && row.duration ? <CoverProgress fraction={row.watched!.position / row.duration} /> : null}
          <PhoneMark itemId={item.id} />
        </Cover>
      </Card>
    )
  }
}

export async function renderChannelList(db: Database, user: User | null) {
  let channels = await listChannels(db)
  let rows = await Promise.all(
    channels.map(async (channel) => {
      let links = await db.findMany(itemInCollection, { where: { collection_id: channel.id } })
      let ids = links.map((link) => link.item_id)
      let videos = ids.length ? await db.query(mediaItems).where(inList(mediaItems.id, ids)).where({ reviewed: true }).count() : 0
      return { channel, videos, playlists: await listPlaylists(db, channel.id) }
    }),
  )
  let total = rows.reduce((sum, row) => sum + row.videos, 0)
  let pictures = await loadCovers(db, 'collection', channels.map((channel) => channel.id))

  // Continue: the YouTube video this user watched most recently and didn't finish.
  let latest = user
    ? (await db.findMany(progress, { where: { user_id: user.id, finished: false }, orderBy: ['updated_at', 'desc'], limit: 50 })).filter(
        (row) => Number(row.position) > 5,
      )
    : []
  let latestItems = latest.length
    ? await db.findMany(mediaItems, { where: inList(mediaItems.id, latest.map((row) => row.item_id)) })
    : []
  let resumeRow = latest.find((row) => latestItems.some((item) => item.id === row.item_id && item.type === 'youtube'))
  let resume = resumeRow ? latestItems.find((item) => item.id === resumeRow.item_id)! : null
  let resumeInfo = resume
    ? {
        cover: (await loadCovers(db, 'item', [resume.id])).get(resume.id),
        duration: (await loadDurations(db, [resume.id])).get(resume.id),
        placement: (await loadPlacements(db, [resume.id])).get(resume.id),
      }
    : null

  return (
    <Document title="YouTube" nav="youtube">
      <div class="page-head">
        <div>
          <h1>YouTube</h1>
          {rows.length > 0 && (
            <p>
              Saved videos, by channel · {rows.length} {rows.length === 1 ? 'channel' : 'channels'} · {total} {total === 1 ? 'video' : 'videos'}
            </p>
          )}
        </div>
      </div>
      <NewNote count={await countNew(db, 'youtube')} />

      {resume && resumeRow && resumeInfo && (
        <div>
          <h2>Continue</h2>
          <a href={routes.items.show.href({ itemId: resume.id })} class="wide-row">
            <Cover title={resume.title} shape="wide" imageId={resumeInfo.cover}>
              {resumeInfo.duration ? <CoverProgress fraction={Number(resumeRow.position) / resumeInfo.duration} /> : null}
              <PhoneMark itemId={resume.id} />
            </Cover>
            <span>
              <strong>{resume.title}</strong>
              <span class="muted">
                {[
                  resumeInfo.placement?.channel?.title,
                  resumeInfo.placement?.playlists[0]?.playlist.title,
                  resumeInfo.duration
                    ? timeLeft(Number(resumeRow.position), resumeInfo.duration)
                    : watchedLabel({ position: Number(resumeRow.position), finished: false }),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
          </a>
        </div>
      )}

      {rows.length === 0 ? (
        await emptyHint(db, 'youtube')
      ) : (
        <div>
          <h2>Channels</h2>
          <div class="channel-cards">
            {rows.map((row) => (
              <a key={row.channel.id} href={routes.youtubePages.channel.href({ channelId: row.channel.id })} class="channel-card">
                <Avatar title={row.channel.title} imageId={pictures.get(row.channel.id)} />
                <span>
                  <strong>{row.channel.title}</strong>
                  <span class="muted">
                    {row.videos} {row.videos === 1 ? 'video' : 'videos'} · {row.playlists.length}{' '}
                    {row.playlists.length === 1 ? 'playlist' : 'playlists'}
                    <PhoneBadge collectionId={row.channel.id} separator />
                  </span>
                  {row.playlists.length > 0 && (
                    <span style="color: var(--text-3); font-size: 13px">{row.playlists.map((playlist) => playlist.title).join(', ')}</span>
                  )}
                </span>
              </a>
            ))}
          </div>
        </div>
      )}
    </Document>
  )
}

// "Your queue" at the top of Podcasts: the next episode big with Play now, then the rest.
function YourQueue(handle: Handle<{ entries: QueueEntry[] }>) {
  return () => {
    let { entries } = handle.props
    let [first, ...rest] = entries
    let left = (entry: QueueEntry) => (entry.duration ? Math.max(0, entry.duration - entry.position) : 0)
    let total = entries.reduce((sum, entry) => sum + left(entry), 0)
    let back = routes.podcasts.href()
    let line = (entry: QueueEntry) =>
      [
        entry.podcast,
        entry.duration ? (entry.position > 5 ? timeLeft(entry.position, entry.duration) : formatDuration(entry.duration)) : null,
      ]
        .filter(Boolean)
        .join(' · ')
    return (
      <section aria-labelledby="queue-title" class="your-queue">
        <div class="page-head" style="margin-bottom: 12px">
          <div>
            <h2 id="queue-title" style="margin: 0">
              Your queue
            </h2>
            <p>
              {entries.length} {entries.length === 1 ? 'episode' : 'episodes'}
              {total > 0 && ` · ${formatDuration(total)}`}
            </p>
          </div>
          <div class="actions">
            <a href={routes.upNext.index.href()} class="button quiet">
              Reorder
            </a>
            <a href={`${routes.upNext.clear.index.href()}?return_to=${encodeURIComponent(routes.podcasts.href())}`} class="button quiet">
              Clear
            </a>
          </div>
        </div>
        <ol class="rows">
          <li class="row current">
            <span class="row-thumb" style="width: 64px">
              <Cover title={first.title} shape="square" imageUrl={first.cover} />
            </span>
            <span class="row-main">
              <span class="eyebrow" style="color: var(--accent)">
                <PlayingLabel itemId={first.itemId} label={first.position > 5 ? 'Continue' : 'Next'} />
              </span>
              <strong style="font-size: 17px">{first.title}</strong>
              <span class="muted">
                {line(first)}
                {first.downloaded && ' · downloaded'}
                <PhoneBadge itemId={first.itemId} separator />
              </span>
            </span>
            <PlayHere itemId={first.itemId} href={routes.watch.show.href({ itemId: first.itemId })} title={first.title} text="Play now" class="button primary" size={14} />
          </li>
          {rest.slice(0, 6).map((entry, i) => (
            <li key={entry.itemId} class="row">
              <span class="row-num">{i + 2}</span>
              <span class="row-thumb">
                <Cover title={entry.title} shape="square" imageUrl={entry.cover} />
              </span>
              <span class="row-main">
                <a href={routes.watch.show.href({ itemId: entry.itemId })}>{entry.title}</a>
                <span class="muted">
                  {line(entry)}
                  <PhoneBadge itemId={entry.itemId} separator />
                </span>
              </span>
              <span class="row-side">
                <span style="color: var(--text-3); font-size: 13px">{entry.downloaded ? 'downloaded' : 'streams'}</span>
                <form method="post" data-rmx-reset-scroll="false" action={routes.upNext.remove.href({ itemId: entry.itemId })} class="inline-form">
                  <input type="hidden" name="return_to" value={back} />
                  <button type="submit" class="icon-action" aria-label={`Remove ${entry.title} from the queue`}>
                    <Icon name="close" size={14} />
                  </button>
                </form>
              </span>
            </li>
          ))}
        </ol>
        {rest.length > 6 && (
          <p>
            <a href={routes.upNext.index.href()}>All {entries.length} in Up next</a>
          </p>
        )}
      </section>
    )
  }
}

// params: ?listened=1 shows listened episodes in Latest episodes (hidden by default), ?marked=<id> keeps one just
// marked as listened.
export async function renderPodcastList(db: Database, user: User | null, params = new URLSearchParams()) {
  // Hidden podcasts are only in Manage podcasts.
  let rows = (await loadPodcastList(db)).filter((row) => !row.podcast.hidden_at)
  let queue = user ? await loadQueueEntries(db, user) : []
  let fresh = await loadNewCounts(db, user, rows.map((row) => row.collection))
  let showListened = params.get('listened') === '1'
  let marked = params.get('marked')
  let { rows: latest, hidden } = await loadLatestEpisodes(db, user, 0, 10, { hideListened: !showListened, keep: marked })
  let here = showListened ? `${routes.podcasts.href()}?listened=1` : routes.podcasts.href()
  return (
    <Document title="Podcasts" nav="podcasts" live={['downloads']}>
      <div class="page-head">
        <div>
          <h1>Podcasts</h1>
          {rows.length > 0 && (
            <p>
              {rows.length} {rows.length === 1 ? 'podcast' : 'podcasts'}
            </p>
          )}
        </div>
        <div class="actions">
          <a href={routes.podcastPages.manage.href()} class="button">
            Manage
          </a>
          <a href={routes.podcastPages.add.index.href()} class="button primary">
            Add a podcast
          </a>
        </div>
      </div>
      {queue.length > 0 && <YourQueue entries={queue} />}
      {rows.length === 0 ? (
        <p>No podcasts yet. Add one by name, by feed link, or import your Pocket Casts list.</p>
      ) : (
        <div>
          {latest.length > 0 && (
            <section aria-labelledby="latest-title">
              <div class="page-head">
                <h2 id="latest-title" style="margin: 0">
                  Latest episodes
                </h2>
                <div class="actions">
                  {user && (showListened || hidden > 0) && (
                    <a href={showListened ? routes.podcasts.href() : `${routes.podcasts.href()}?listened=1`} class="button quiet" data-rmx-reset-scroll="false">
                      {showListened ? 'Hide listened' : `Show listened (${hidden})`}
                    </a>
                  )}
                  <a href={routes.podcastPages.latest.href()} class="button quiet">
                    See all
                  </a>
                </div>
              </div>
              <ol class="rows">
                {latest.map((row) => (
                  <EpisodeItem
                    key={row.item.id}
                    row={row}
                    newAfter={row.newAfter}
                    userId={user?.id ?? null}
                    here={here}
                    podcast={{ id: row.podcast.id, title: row.podcast.title, imageUrl: row.imageUrl }}
                    marked={!showListened && row.item.id === marked}
                  />
                ))}
              </ol>
            </section>
          )}
          <h2>All podcasts</h2>
          <div class="grid">
            {rows.map((row) => (
              <Card
                key={row.collection.id}
                href={routes.podcastPages.show.href({ podcastId: row.collection.id })}
                title={row.collection.title}
                sub={[row.podcast.author, `${row.episodes} ${row.episodes === 1 ? 'episode' : 'episodes'}`].filter(Boolean).join(' · ')}
              >
                <Cover title={row.collection.title} shape="square" imageUrl={row.podcast.image_url}>
                  {fresh.get(row.collection.id) && <span class="cover-badge accent">{fresh.get(row.collection.id)} new</span>}
                  <PhoneMark collectionId={row.collection.id} />
                </Cover>
              </Card>
            ))}
          </div>
        </div>
      )}
    </Document>
  )
}

// The cover shape that fits the item: posters for movies, squares for audio, 16:9 for video.
function cardShape(item: MediaItem): CoverShape {
  return item.type === 'audiobook' || item.type === 'podcast' ? 'square' : item.type === 'movie' ? 'poster' : 'wide'
}

export async function renderHome(db: Database, user: User | null) {
  let folders = await db.query(libraries).count()
  let newCount = await db.query(mediaItems).where({ reviewed: false }).count()

  // Continue watching: started but not finished, most recent first.
  let started = user
    ? (await db.findMany(progress, { where: { user_id: user.id, finished: false }, orderBy: ['updated_at', 'desc'] }))
        .filter((row) => Number(row.position) > 5)
        .slice(0, 10)
    : []
  let startedItems = started.length
    ? await db.findMany(mediaItems, { where: inList(mediaItems.id, started.map((row) => row.item_id)) })
    : []
  // Recently added: imported items, newest first (podcast episodes have their own page).
  let recent = (
    await db.findMany(mediaItems, { where: { reviewed: true }, orderBy: ['created_at', 'desc'], limit: 40 })
  )
    .filter((item) => item.type !== 'podcast' && item.type !== 'episode')
    .slice(0, 12)
  let ids = [...startedItems, ...recent].map((item) => item.id)
  let [covers, durations] = await Promise.all([loadCovers(db, 'item', ids), loadDurations(db, ids)])

  return (
    <Document nav="home">
      <h1 class="visually-hidden">Home</h1>
      {folders === 0 && !AWAY_FROM_HOME && (
        <p class="note">
          Start by adding a media folder in <a href={routes.manage.libraries.index.href()}>Manage › Libraries</a>.
        </p>
      )}
      {newCount > 0 && (
        <p class="note">
          {newCount} new {newCount === 1 ? 'file is' : 'files are'} waiting for review in <a href={reviewHref}>Manage › New files</a>.
        </p>
      )}

      <h2>Continue</h2>
      {!user ? (
        <p>
          <a href={routes.users.index.href()}>Pick a user</a> to keep track of what you've watched.
        </p>
      ) : started.length === 0 ? (
        <p class="muted">Nothing started yet.</p>
      ) : (
        <div class="grid">
          {started.map((row) => {
            let item = startedItems.find((i) => i.id === row.item_id)
            if (!item) return null
            let total = durations.get(item.id)
            let position = Number(row.position)
            return (
              <Card
                key={item.id}
                // Opens its page, never starts it. A podcast episode opens its paused player (its item page is the podcast's).
                href={item.type === 'podcast' ? routes.watch.show.href({ itemId: item.id }) : routes.items.show.href({ itemId: item.id })}
                title={item.title}
                sub={total ? timeLeft(position, total) : watchedLabel({ position, finished: false })}
              >
                <Cover title={item.title} shape="square" imageId={covers.get(item.id)}>
                  {total ? <CoverProgress fraction={position / total} /> : null}
                  <PhoneMark itemId={item.id} />
                </Cover>
              </Card>
            )
          })}
        </div>
      )}

      {recent.length > 0 && (
        <div>
          <h2>Recently added</h2>
          <div class="grid">
            {recent.map((item) => (
              <Card key={item.id} href={routes.items.show.href({ itemId: item.id })} title={item.title}>
                <Cover title={item.title} shape={cardShape(item)} imageId={covers.get(item.id)}>
                  <PhoneMark itemId={item.id} />
                </Cover>
              </Card>
            ))}
          </div>
        </div>
      )}
    </Document>
  )
}

interface Tile {
  label: string
  note?: string
  href: string
  icon: IconName
}

function Tiles(handle: Handle<{ tiles: Tile[]; children?: RemixNode }>) {
  return () => (
    <div class="tiles">
      {handle.props.tiles.map((tile) => (
        <a key={tile.href} href={tile.href} class="tile">
          <Icon name={tile.icon} size={28} />
          <span>
            <strong>{tile.label}</strong>
            {tile.note && <span class="muted">{tile.note}</span>}
          </span>
        </a>
      ))}
      {handle.props.children}
    </div>
  )
}

// The phone's Watch and Listen tabs: the sections they group.
export function renderSectionGroup(group: 'watch' | 'listen', empty: SectionKey[] = []) {
  let tiles: Tile[] =
    group === 'watch'
      ? [
          { label: 'Movies', href: routes.movies.href(), icon: 'movies' },
          { label: 'Shows', href: routes.shows.href(), icon: 'shows' },
          { label: 'Anime', href: routes.anime.href(), icon: 'anime' },
          { label: 'YouTube', href: routes.youtube.href(), icon: 'youtube' },
        ]
      : [
          { label: 'Music', href: routes.musicPages.index.href(), icon: 'music' },
          { label: 'Audiobooks', href: routes.audiobooks.href(), icon: 'audiobooks' },
          { label: 'Podcasts', href: routes.podcasts.href(), icon: 'podcasts' },
        ]
  // Sections with nothing in them aren't shown, unless none has anything.
  let filled = tiles.filter((tile) => !empty.some((key) => key === tile.icon))
  if (filled.length > 0) tiles = filled
  let title = group === 'watch' ? 'Watch' : 'Listen'
  return (
    <Document title={title} nav={group}>
      <h1>{title}</h1>
      <Tiles tiles={tiles} />
    </Document>
  )
}

export function renderOffline() {
  return (
    <Document title="Downloads" nav="offline">
      <h1>Downloads</h1>
      <DownloadsPage />
      <PhoneGamesSection />
    </Document>
  )
}

// The phone's More tab: what the sidebar has at the bottom.
export function renderMore(user: User | null) {
  return (
    <Document title="More" nav="more">
      <h1>More</h1>
      <Tiles
        tiles={[
          { label: 'Downloads', note: 'On this phone', href: routes.offline.href(), icon: 'offline' },
          { label: 'Manage', note: 'New files, libraries, queue', href: routes.manage.index.href(), icon: 'manage' },
          { label: 'Get the app', note: 'Android, Linux…', href: routes.appDownloads.index.href(), icon: 'offline' },
          { label: user ? user.name : 'Pick a user', note: user ? 'Switch user' : undefined, href: routes.users.index.href(), icon: 'more' },
        ]}
      >
        <SwitchServerTile />
      </Tiles>
    </Document>
  )
}
