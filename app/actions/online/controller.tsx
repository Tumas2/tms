import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'
import { createController } from 'remix/router'

import { itemCrumbs, sections } from '../../data/browse.ts'
import { listImages } from '../../data/images.ts'
import { saveMovie } from '../../data/movies.ts'
import { onlineMatch, setOnlineMatch, setTmdbMatch, tmdbMatch } from '../../data/online.ts'
import { anilistPage, animeDetails, searchAnime } from '../../media/anilist.ts'
import { loadShowEpisodes } from '../../data/shows.ts'
import { collections, images as imagesTable, mediaItems, movieInfo } from '../../data/tables.ts'
import type { Collection, Image, MediaItem } from '../../data/tables.ts'
import { UserError } from '../../media/images.ts'
import { savePictures } from '../../media/lookup.ts'
import type { PictureJob } from '../../media/lookup.ts'
import {
  downloadImage,
  downloadSize,
  movieDetails,
  searchMovies,
  searchShows,
  showDetails,
  showEpisodes,
  tmdbSettings,
} from '../../media/tmdb.ts'
import type { TmdbResult } from '../../media/tmdb.ts'
import { searchTerms } from '../../media/guess.ts'
import { tmdbPage } from '../../ui/public/tmdb-links.ts'
import { routes } from '../../routes.ts'
import { parseYear } from '../../ui/parse.ts'
import { navForCrumbs } from '../document.tsx'
import { DonePage, NoKeyPage, PreviewPage, SearchPage } from './pages.tsx'
import type { EpisodeChange, FieldChange, PageFrame } from './pages.tsx'

// Find online for shows and movies (see pages.tsx and app/media/tmdb.ts):
// GET without ?tmdb searches (or opens the remembered match), GET ?tmdb=… shows what it would fill
// in, POST fills in what's ticked and remembers the match.

function message(error: unknown): string {
  if (error instanceof UserError) return error.message
  throw error
}

// What the show or movie has now, and what TMDB has.
interface Current {
  title: string
  year: number | null
  description: string | null
  images: Image[]
}

interface Online {
  title: string
  year: number | null
  overview: string
  poster: string | null
  backdrop: string | null
}

// The changes to offer: new text is ticked; replacing a description or a picture you have isn't.
function fieldChanges(now: Current, online: Online): { fields: FieldChange[]; same: string[] } {
  let fields: FieldChange[] = []
  let same: string[] = []
  let text = (field: string, label: string, current: string, next: string, ticked: boolean) => {
    if (!next) return
    if (next === current) same.push(label)
    else fields.push({ kind: 'text', field, label, now: current, next, ticked })
  }
  text('title', 'Title', now.title, online.title, true)
  text('year', 'Year', now.year === null ? '' : String(now.year), online.year === null ? '' : String(online.year), true)
  text('description', 'Description', now.description ?? '', online.overview, !now.description)
  let cover = now.images.find((image) => image.kind === 'cover')
  let banner = now.images.find((image) => image.kind === 'banner')
  if (online.poster) fields.push({ kind: 'picture', field: 'cover', label: 'Cover', now: cover, next: online.poster, shape: 'poster', ticked: !cover })
  if (online.backdrop) fields.push({ kind: 'picture', field: 'banner', label: 'Banner', now: banner, next: online.backdrop, shape: 'wide', ticked: !banner })
  return { fields, same }
}

function listed(words: string[]): string {
  if (words.length <= 1) return words.join('')
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
}

// The search page, searching straight away. A search with a year that finds nothing is tried without it.
async function search(db: Database, kind: 'tv' | 'movie', query: string, year: number | null): Promise<{ results: TmdbResult[] | null; error?: string; year: number | null }> {
  let find = kind === 'tv' ? searchShows : searchMovies
  try {
    let results = await find(db, query, year)
    if (results.length === 0 && year !== null) {
      let without = await find(db, query, null)
      if (without.length > 0) return { results: without, year: null }
    }
    return { results: results.slice(0, 12), year }
  } catch (error) {
    return { results: null, error: message(error), year }
  }
}

// --- Shows ---

function showFrame(show: Collection): PageFrame {
  let section = show.section ?? 'shows'
  let backHref = routes.showPages.show.href({ showId: show.id })
  return {
    // Anime shows are looked up on AniList, other shows on TMDB.
    source: section === 'anime' ? 'AniList' : 'TMDB',
    what: 'show',
    title: show.title,
    nav: section,
    crumbs: [sections[section], { label: show.title, href: backHref }],
    backHref,
    href: routes.showPages.online.index.href({ showId: show.id }),
  }
}

async function showEpisodeChanges(db: Database, show: Collection, tmdbId: number, tmdbSeasons: number[]): Promise<EpisodeChange[]> {
  let rows = await loadShowEpisodes(db, show.id)
  let ids = rows.map((row) => row.itemId)
  if (ids.length === 0) return []
  let items = await db.findMany(mediaItems, { where: inList(mediaItems.id, ids) })
  let covers = await db.findMany(imagesTable, { where: inList(imagesTable.item_id, ids) })
  let wanted = [...new Set(rows.map((row) => row.season))].filter((season) => tmdbSeasons.includes(season))
  let online = await showEpisodes(db, tmdbId, wanted)
  return rows.flatMap((row) => {
    let item = items.find((i) => i.id === row.itemId)
    if (!item) return []
    return [
      {
        itemId: item.id,
        season: row.season,
        episode: row.episode,
        title: item.title,
        hasDescription: Boolean(item.description),
        picture: covers.find((image) => image.item_id === item.id && image.kind === 'cover'),
        online: row.episode === null ? null : (online.find((e) => e.season === row.season && e.episode === row.episode) ?? null),
      },
    ]
  })
}

async function showPreview(db: Database, show: Collection, tmdbId: number, remembered: boolean) {
  let frame = showFrame(show)
  let tmdb = await showDetails(db, tmdbId)
  let now: Current = { title: show.title, year: show.year, description: show.description, images: await listImages(db, { collectionId: show.id }) }
  let { fields, same } = fieldChanges(now, tmdb)
  let episodes = await showEpisodeChanges(db, show, tmdbId, tmdb.seasons)
  return (
    <PreviewPage
      frame={frame}
      found={{ title: tmdb.title, year: tmdb.year, page: tmdbPage('tv', tmdbId) }}
      fields={fields}
      same={same}
      episodes={episodes}
      remembered={remembered}
      tmdbId={tmdbId}
    />
  )
}

// An anime show on AniList: only the show itself (AniList has no episode names or descriptions).
async function animePreview(db: Database, show: Collection, anilistId: number, remembered: boolean) {
  let anime = await animeDetails(anilistId)
  let now: Current = { title: show.title, year: show.year, description: show.description, images: await listImages(db, { collectionId: show.id }) }
  let { fields, same } = fieldChanges(now, anime)
  return (
    <PreviewPage
      frame={showFrame(show)}
      found={{ title: anime.title, year: anime.year, page: anilistPage(anilistId) }}
      fields={fields}
      same={same}
      episodes={null}
      remembered={remembered}
      tmdbId={anilistId}
    />
  )
}

async function loadShowFor(db: Database, showId: string): Promise<Collection | null> {
  let show = await db.find(collections, showId)
  return show && show.type === 'show' ? show : null
}

export const showOnlineController = createController(routes.showPages.online, {
  actions: {
    async index(context) {
      let show = await loadShowFor(context.db, context.params.showId)
      if (!show) return new Response('Show not found', { status: 404 })
      let frame = showFrame(show)
      let anime = show.section === 'anime'
      if (!anime && !(await tmdbSettings(context.db)).key) return context.render(<NoKeyPage frame={frame} />)
      let params = context.url.searchParams
      let picked = Number(params.get('tmdb'))
      let match = await onlineMatch(context.db, { collectionId: show.id })
      let remembered = match?.source === (anime ? 'anilist' : 'tmdb') ? match.id : null
      let tmdbId = picked > 0 ? picked : params.has('search') ? null : remembered
      if (tmdbId) {
        try {
          let preview = anime ? animePreview(context.db, show, tmdbId, !(picked > 0)) : showPreview(context.db, show, tmdbId, !(picked > 0))
          return context.render(await preview)
        } catch (error) {
          let terms = searchTerms(show.title)
          return context.render(<SearchPage frame={frame} query={terms.query} year={null} results={null} error={message(error)} />)
        }
      }
      let terms = searchTerms(show.title)
      let query = params.get('q')?.trim() || terms.query
      let typedYear = params.has('q') ? parseYear(params.get('year') ?? '') : (show.year ?? terms.year)
      if (anime) {
        // AniList: no year to search by.
        let found = await searchAnime(query).then((results) => ({ results, error: undefined }), (error) => ({ results: null, error: message(error) }))
        return context.render(<SearchPage frame={frame} query={query} year={null} results={found.results} error={found.error} />)
      }
      let found = await search(context.db, 'tv', query, typedYear ?? null)
      return context.render(<SearchPage frame={frame} query={query} year={found.year} results={found.results} error={found.error} />)
    },

    async action(context) {
      let show = await loadShowFor(context.db, context.params.showId)
      if (!show) return new Response('Show not found', { status: 404 })
      let db = context.db
      let form = context.formData
      let frame = showFrame(show)
      if (show.section === 'anime') return context.render(await fillAnime(db, show, Number(form.get('tmdb')), new Set(form.getAll('field').map(String))))
      let tmdbId = Number(form.get('tmdb'))
      let fields = new Set(form.getAll('field').map(String))
      let parts = new Set(form.getAll('part').map(String))
      let ticked = new Set(form.getAll('episode').map(String))
      let owner = { collectionId: show.id }

      let tmdb
      let episodes
      try {
        tmdb = await showDetails(db, tmdbId)
        episodes = ticked.size > 0 && parts.size > 0 ? await showEpisodeChanges(db, show, tmdbId, tmdb.seasons) : []
      } catch (error) {
        return context.render(<DonePage frame={frame} lines={[]} problems={[message(error)]} />, { status: 502 })
      }

      let lines: string[] = []
      let done: string[] = []
      let update: Partial<Collection> = {}
      if (fields.has('title') && tmdb.title) (update.title = tmdb.title), done.push('title')
      if (fields.has('year') && tmdb.year) (update.year = tmdb.year), done.push('year')
      if (fields.has('description') && tmdb.overview) (update.description = tmdb.overview), done.push('description')
      if (Object.keys(update).length > 0) await db.update(collections, show.id, update)

      let pictures: PictureJob[] = []
      if (fields.has('cover') && tmdb.poster) pictures.push({ owner, kind: 'cover', path: tmdb.poster, size: downloadSize.cover, label: 'The cover' }), done.push('cover')
      if (fields.has('banner') && tmdb.backdrop) pictures.push({ owner, kind: 'banner', path: tmdb.backdrop, size: downloadSize.banner, label: 'The banner' }), done.push('banner')
      if (done.length > 0) lines.push(`${update.title ?? show.title}: ${listed(done)}.`)

      let changedEpisodes = 0
      let now = Date.now()
      for (let e of episodes) {
        if (!ticked.has(e.itemId) || !e.online) continue
        let changes: Partial<MediaItem> = {}
        if (parts.has('title') && e.online.title) changes.title = e.online.title
        if (parts.has('description') && e.online.overview) changes.description = e.online.overview
        if (Object.keys(changes).length > 0) await db.update(mediaItems, e.itemId, { ...changes, updated_at: now })
        if (parts.has('picture') && e.online.still) {
          pictures.push({ owner: { itemId: e.itemId }, kind: 'cover', path: e.online.still, size: downloadSize.still, label: `S${e.season}E${e.episode}'s picture` })
        }
        if (Object.keys(changes).length > 0 || (parts.has('picture') && e.online.still)) changedEpisodes++
      }
      if (changedEpisodes > 0) {
        let what = (['title', 'description', 'picture'] as const).filter((part) => parts.has(part)).map((part) => (part === 'title' ? 'names' : `${part}s`))
        lines.push(`${changedEpisodes} ${changedEpisodes === 1 ? 'episode' : 'episodes'}: ${listed(what)}.`)
      }

      let problems = await savePictures(db, pictures)
      await setTmdbMatch(db, owner, tmdbId)
      return context.render(<DonePage frame={{ ...frame, title: update.title ?? show.title }} lines={lines} problems={problems} />)
    },
  },
})

// Fills in an anime show from AniList: the show's own details and pictures.
async function fillAnime(db: Database, show: Collection, anilistId: number, fields: Set<string>) {
  let frame = showFrame(show)
  let anime
  try {
    anime = await animeDetails(anilistId)
  } catch (error) {
    return <DonePage frame={frame} lines={[]} problems={[message(error)]} />
  }
  let owner = { collectionId: show.id }
  let done: string[] = []
  let update: Partial<Collection> = {}
  if (fields.has('title') && anime.title) (update.title = anime.title), done.push('title')
  if (fields.has('year') && anime.year) (update.year = anime.year), done.push('year')
  if (fields.has('description') && anime.overview) (update.description = anime.overview), done.push('description')
  if (Object.keys(update).length > 0) await db.update(collections, show.id, update)
  let pictures: PictureJob[] = []
  if (fields.has('cover') && anime.poster) pictures.push({ owner, kind: 'cover', path: anime.poster, size: downloadSize.cover, label: 'The cover' }), done.push('cover')
  if (fields.has('banner') && anime.backdrop) pictures.push({ owner, kind: 'banner', path: anime.backdrop, size: downloadSize.banner, label: 'The banner' }), done.push('banner')
  let problems = await savePictures(db, pictures)
  await setOnlineMatch(db, owner, 'anilist', anilistId)
  let title = update.title ?? show.title
  return <DonePage frame={{ ...frame, title }} lines={done.length > 0 ? [`${title}: ${listed(done)}.`] : []} problems={problems} />
}

// --- Movies ---

async function movieFrame(db: Database, item: MediaItem): Promise<PageFrame> {
  let backHref = routes.items.show.href({ itemId: item.id })
  let crumbs = await itemCrumbs(db, item)
  // The last crumb is the movie itself: link it.
  crumbs = [...crumbs.slice(0, -1), { label: item.title, href: backHref }]
  return { what: 'movie', title: item.title, nav: navForCrumbs(crumbs), crumbs, backHref, href: routes.items.online.index.href({ itemId: item.id }) }
}

async function loadMovie(db: Database, itemId: string): Promise<MediaItem | null> {
  let item = await db.find(mediaItems, itemId)
  return item && item.type === 'movie' ? item : null
}

export const movieOnlineController = createController(routes.items.online, {
  actions: {
    async index(context) {
      let db = context.db
      let item = await loadMovie(db, context.params.itemId)
      if (!item) return new Response('Movie not found', { status: 404 })
      let frame = await movieFrame(db, item)
      if (!(await tmdbSettings(db)).key) return context.render(<NoKeyPage frame={frame} />)
      let info = await db.find(movieInfo, item.id)
      let params = context.url.searchParams
      let picked = Number(params.get('tmdb'))
      let remembered = await tmdbMatch(db, { itemId: item.id })
      let tmdbId = picked > 0 ? picked : params.has('search') ? null : remembered
      let terms = searchTerms(item.title)
      if (tmdbId) {
        try {
          let tmdb = await movieDetails(db, tmdbId)
          let now: Current = { title: item.title, year: info?.year ?? null, description: item.description, images: await listImages(db, { itemId: item.id }) }
          let { fields, same } = fieldChanges(now, tmdb)
          return context.render(
            <PreviewPage
              frame={frame}
              found={{ title: tmdb.title, year: tmdb.year, page: tmdbPage('movie', tmdbId) }}
              fields={fields}
              same={same}
              episodes={null}
              remembered={!(picked > 0)}
              tmdbId={tmdbId}
            />,
          )
        } catch (error) {
          return context.render(<SearchPage frame={frame} query={terms.query} year={null} results={null} error={message(error)} />)
        }
      }
      let query = params.get('q')?.trim() || terms.query
      let typedYear = params.has('q') ? parseYear(params.get('year') ?? '') : (info?.year ?? terms.year)
      let found = await search(db, 'movie', query, typedYear ?? null)
      return context.render(<SearchPage frame={frame} query={query} year={found.year} results={found.results} error={found.error} />)
    },

    async action(context) {
      let db = context.db
      let item = await loadMovie(db, context.params.itemId)
      if (!item) return new Response('Movie not found', { status: 404 })
      let frame = await movieFrame(db, item)
      let form = context.formData
      let tmdbId = Number(form.get('tmdb'))
      let fields = new Set(form.getAll('field').map(String))
      let owner = { itemId: item.id }

      let tmdb
      try {
        tmdb = await movieDetails(db, tmdbId)
      } catch (error) {
        return context.render(<DonePage frame={frame} lines={[]} problems={[message(error)]} />, { status: 502 })
      }

      let done: string[] = []
      let changes: Partial<MediaItem> = {}
      if (fields.has('title') && tmdb.title) (changes.title = tmdb.title), done.push('title')
      if (fields.has('description') && tmdb.overview) (changes.description = tmdb.overview), done.push('description')
      if (Object.keys(changes).length > 0) await db.update(mediaItems, item.id, { ...changes, updated_at: Date.now() })
      if (fields.has('year') && tmdb.year) {
        let info = await db.find(movieInfo, item.id)
        if (info) await db.update(movieInfo, item.id, { year: tmdb.year })
        else await saveMovie(db, item.id, { year: tmdb.year, section: 'movies', showId: null })
        done.push('year')
      }
      let pictures: PictureJob[] = []
      if (fields.has('cover') && tmdb.poster) pictures.push({ owner, kind: 'cover', path: tmdb.poster, size: downloadSize.cover, label: 'The cover' }), done.push('cover')
      if (fields.has('banner') && tmdb.backdrop) pictures.push({ owner, kind: 'banner', path: tmdb.backdrop, size: downloadSize.banner, label: 'The banner' }), done.push('banner')

      let problems = await savePictures(db, pictures)
      await setTmdbMatch(db, owner, tmdbId)
      let title = changes.title ?? item.title
      let lines = done.length > 0 ? [`${title}: ${listed(done)}.`] : []
      return context.render(<DonePage frame={{ ...frame, title }} lines={lines} problems={problems} />)
    },
  },
})
