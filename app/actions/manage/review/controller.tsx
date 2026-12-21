import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'
import type { Database } from 'remix/data-table'

import { addShowAlias, assignEpisodes, setEpisodeNumbers } from '../../../data/shows.ts'
import { tmdbMatch } from '../../../data/online.ts'
import { guessEpisode, showKey } from '../../../media/guess.ts'
import { UserError } from '../../../media/images.ts'
import { showEpisodes } from '../../../media/tmdb.ts'
import { loadShowChoices, rowShows } from './show-list.ts'
import { saveMovie } from '../../../data/movies.ts'
import { collections, mediaItems, movieInfo, onlineSuggestions } from '../../../data/tables.ts'
import type { OnlineSuggestion } from '../../../data/tables.ts'
import { inList } from 'remix/data-table'
import { wakeLookup } from '../../../media/lookup.ts'
import { tmdbSettings } from '../../../media/tmdb.ts'
import { listChannels, placeVideo } from '../../../data/youtube.ts'
import type { ShowSection } from '../../../data/tables.ts'
import { isDirectPlayable } from '../../../data/audio.ts'
import { enqueue } from '../../../media/queue.ts'
import { routes } from '../../../routes.ts'
import { parseNumber, parseYear } from '../../../ui/parse.ts'
import { isShowType, loadBookRows, loadReviewRows, loadTypeCounts } from './data.ts'
import { importBooks, mergeBooks, splitBooks } from './books-actions.ts'
import { ReviewPage, reviewHref } from './page.tsx'

// The type to show: the one asked for, else the first with new files, else the first with folders.
async function pageProps(db: Database, asked: string | null) {
  let counts = await loadTypeCounts(db)
  let withFolders = counts.filter((count) => count.folders > 0)
  let type =
    withFolders.find((count) => count.type === asked)?.type ??
    withFolders.find((count) => count.newItems > 0)?.type ??
    withFolders[0]?.type ??
    null
  let rows = type && type !== 'audiobooks' ? await loadReviewRows(db, type, false) : []
  // What was found online for the new files (Movies, Shows and Anime).
  let found = rows.length > 0 ? await db.findMany(onlineSuggestions, { where: inList(onlineSuggestions.item_id, rows.map((row) => row.item.id)) }) : []
  let suggestions: Record<string, OnlineSuggestion> = Object.fromEntries(found.map((s) => [s.item_id, s]))
  let tmdb = await tmdbSettings(db)
  return {
    type,
    counts,
    suggestions,
    online: tmdb.key ? (tmdb.auto ? ('auto' as const) : ('manual' as const)) : ('off' as const),
    // Audiobooks are listed per book instead of per file.
    rows,
    books: type === 'audiobooks' ? await loadBookRows(db) : [],
    ...(await showProps(db, type, rows)),
    knownChannels: type === 'youtube' ? (await listChannels(db)).map((channel) => channel.title) : [],
    knownPlaylists:
      type === 'youtube'
        ? (await db.findMany(collections, { where: { type: 'playlist' } })).filter((p) => p.parent_id).map((p) => p.title)
        : [],
  }
}

// Episodes of a show matched on TMDB get their names (when the row still has the file's name),
// descriptions and pictures (downloaded in the background, see lookup.ts). AniList has no episode info.
async function fillFromShows(db: Database, episodes: Import[], original: Map<string, Awaited<ReturnType<typeof loadReviewRows>>[number]>) {
  for (let [showId, rows] of Map.groupBy(episodes, (row) => row.show)) {
    let tmdbId = await tmdbMatch(db, { collectionId: showId })
    if (!tmdbId) continue
    let online
    try {
      online = await showEpisodes(db, tmdbId, [...new Set(rows.map((row) => row.season!))])
    } catch (error) {
      // TMDB unreachable: the episodes are imported without it.
      if (error instanceof UserError) continue
      throw error
    }
    for (let row of rows) {
      let found = online.find((e) => e.season === row.season && e.episode === row.episode)
      if (!found) continue
      let item = original.get(row.id)!.item
      let update: { title?: string; description?: string } = {}
      if (found.title && row.title === item.title) update.title = found.title
      if (found.overview && !item.description) update.description = found.overview
      if (Object.keys(update).length > 0) await db.update(mediaItems, row.id, update)
      await db.query(onlineSuggestions).upsert({
        item_id: row.id,
        status: 'found',
        tmdb_id: tmdbId,
        title: found.title || null,
        year: null,
        show_title: null,
        season: row.season,
        episode: row.episode,
        overview: found.overview || null,
        poster: found.still,
        backdrop: null,
        looked_up_at: Date.now(),
        fill: 'all',
        filled_at: null,
      })
    }
  }
}

// Shows and Anime: the shows to pick from, and which show each row is in at first.
async function showProps(db: Database, type: string | null, rows: Awaited<ReturnType<typeof loadReviewRows>>) {
  if (!type || !isShowType(type as ShowSection)) return { showChoices: null, rowShows: {} }
  let showChoices = await loadShowChoices(db, type as ShowSection)
  return { showChoices, rowShows: await rowShows(db, rows, showChoices.shows) }
}

interface Import {
  id: string
  title: string
  year: number | null
  // The show's id (Shows and Anime): an existing show, picked from the list.
  show: string
  season: number | null
  episode: number | null
  channel: string
  playlist: string
  number: number | null
  movie: boolean
}

export default createController(routes.manage.review, {
  actions: {
    async index(context) {
      let params = context.url.searchParams
      let imported = Number(params.get('imported')) || undefined
      let deleted = Number(params.get('deleted')) || undefined
      return context.render(<ReviewPage {...await pageProps(context.db, params.get('type'))} imported={imported} deleted={deleted} />)
    },

    // "Import selected": saves what's typed in the ticked rows and moves them into the browse pages.
    async action(context) {
      let form = context.formData
      let props = await pageProps(context.db, String(form.get('type') ?? ''))
      let { type, rows, showChoices } = props
      if (!type) return redirect(routes.manage.review.index.href(), 303)

      if (type === 'audiobooks') {
        let intent = String(form.get('intent') ?? 'import')
        let selectedIds = form.getAll('selected').map(String)
        let picked = props.books.filter((book) => selectedIds.includes(book.item.id))
        let result =
          intent === 'merge' ? await mergeBooks(context.db, picked)
          : intent === 'split' ? await splitBooks(context.db, picked)
          : await importBooks(context.db, picked, form)
        if (result.errors.length > 0) {
          return context.render(<ReviewPage {...props} errors={result.errors} form={form} />, { status: 400 })
        }
        return redirect(reviewHref(type, result.imported), 303)
      }

      let selected = new Set(form.getAll('selected').map(String))
      let picked = rows.filter((row) => selected.has(row.item.id))
      let errors: string[] = []
      if (picked.length === 0) errors.push('Tick at least one file.')

      let imports: Import[] = []
      for (let row of picked) {
        let field = (name: string) => String(form.get(`${name}:${row.item.id}`) ?? '').trim()
        let where = `(${row.file.relative_path})`
        let title = field('title')
        if (!title) errors.push(`Title can't be empty ${where}.`)
        let year = type === 'movies' ? parseYear(field('year')) : null
        if (year === undefined) errors.push(`"${field('year')}" is not a valid year ${where}.`)
        // A movie in a show folder: no season or episode, the show is optional.
        let movie = isShowType(type) && field('movie') === 'yes'
        let show = isShowType(type) ? field('show_id') : ''
        let season = isShowType(type) && !movie ? parseNumber(field('season')) : null
        let episode = isShowType(type) && !movie ? parseNumber(field('episode')) : null
        if (show && !showChoices?.shows.some((choice) => choice.id === show)) errors.push(`That show no longer exists ${where}.`)
        if (isShowType(type) && !movie) {
          if (!show) errors.push(`Pick a show ${where}.`)
          if (season === undefined || season === null) errors.push(`Enter a season number ${where}.`)
          if (episode === undefined) errors.push(`"${field('episode')}" is not a valid episode ${where}.`)
        }
        let isVideo = type === 'youtube'
        let channel = isVideo ? field('channel') : ''
        let playlist = isVideo ? field('playlist') : ''
        let number = isVideo ? parseNumber(field('number')) : null
        if (isVideo) {
          if (!channel) errors.push(`Enter a channel ${where}.`)
          if (number === undefined) errors.push(`"${field('number')}" is not a valid number ${where}.`)
        }
        if (year !== undefined && season !== undefined && episode !== undefined && number !== undefined) {
          imports.push({ id: row.item.id, title, year, show, season, episode, channel, playlist, number, movie })
        }
      }

      if (errors.length > 0) {
        return context.render(<ReviewPage {...props} errors={errors} form={form} />, { status: 400 })
      }

      let now = Date.now()
      for (let row of imports) {
        await context.db.transaction(async (tx) => {
          await tx.update(mediaItems, row.id, { title: row.title, reviewed: true, updated_at: now })
          if (type === 'movies') await tx.query(movieInfo).upsert({ item_id: row.id, year: row.year })
        })
        if (isShowType(type)) {
          let showId = row.show || null
          if (row.movie) {
            // Anime movies are listed in Anime; movies in a Shows folder go to Movies (and their show's page).
            await saveMovie(context.db, row.id, { year: null, section: type === 'anime' ? 'anime' : 'movies', showId: showId ?? null })
            continue
          }
          if (!showId) continue
          await assignEpisodes(context.db, [row.id], showId, row.season!, null)
          await setEpisodeNumbers(context.db, [{ itemId: row.id, season: row.season, episode: row.episode }])
        }
        if (type === 'youtube') await placeVideo(context.db, row.id, row.channel, row.playlist, row.number)
      }

      // Movies: what was found on TMDB is filled in (description, pictures), when the row still has
      // its title. Otherwise it isn't used.
      let same = (a: string | null, b: string | null) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase()
      for (let row of imports) {
        let s = props.suggestions[row.id]
        if (!s || s.status !== 'found' || !(type === 'movies' || row.movie)) continue
        let fill = s.season === null && same(row.title, s.title)
        await context.db.update(onlineSuggestions, row.id, fill ? { fill: 'all', filled_at: null } : { status: 'skip' })
      }
      if (isShowType(type)) {
        let episodes = imports.filter((row) => !row.movie && row.show)
        let original = new Map(rows.map((row) => [row.item.id, row]))
        // The show remembers the name its files go by, so the next ones are put in it by themselves.
        for (let row of episodes) {
          let guess = showKey(guessEpisode(original.get(row.id)!.file.relative_path).show)
          let title = showChoices?.shows.find((show) => show.id === row.show)?.title ?? ''
          if (guess && guess !== showKey(title)) await addShowAlias(context.db, row.show, guess)
        }
        await fillFromShows(context.db, episodes, original)
      }
      wakeLookup()

      // Imported files go into the processing queue, in list order.
      await enqueue(
        context.db,
        picked.filter((row) => row.file.process_status !== 'done' && !isDirectPlayable(row.tracks)).map((row) => row.file.id),
        0,
      )

      return redirect(reviewHref(type, imports.length), 303)
    },
  },
})
