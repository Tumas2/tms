import type { Database } from 'remix/data-table'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { itemCrumbs, sectionForItemType } from '../../../data/browse.ts'
import { loadItem, safeReturnTo } from '../../../data/items.ts'
import type { ItemData } from '../../../data/items.ts'
import { assignEpisodes, createShow, listShows, removeFromShow, setEpisodeNumbers } from '../../../data/shows.ts'
import { makeEpisode, saveMovie } from '../../../data/movies.ts'
import { audiobookInfo, mediaItems, tracks } from '../../../data/tables.ts'
import type { MovieSection, ShowSection } from '../../../data/tables.ts'
import { saveImageChanges } from '../../../media/images.ts'
import { enqueue } from '../../../media/queue.ts'
import { routes } from '../../../routes.ts'
import { parseNumber, parseYear } from '../../../ui/parse.ts'
import type { NavKey } from '../../document.tsx'
import { ItemEditPage } from './page.tsx'
import { allGenres, hasGenresByHand, loadExtras, setGenresByHand } from '../../../data/extras.ts'
import { genresFromForm } from '../../../ui/genre-fields.tsx'

// Episodes from an anime folder belong in Anime; everything else by item type.
function showSectionOf(data: ItemData): ShowSection {
  return data.library?.type === 'anime' ? 'anime' : 'shows'
}

function sectionKeyOf(data: ItemData) {
  if (data.item.type === 'movie') return data.movieSection ?? 'movies'
  return data.item.type === 'episode' ? showSectionOf(data) : sectionForItemType[data.item.type]
}

// Where a movie is listed when it has no setting yet: Anime for files from an anime folder or an anime show.
function defaultMovieSection(data: ItemData): MovieSection {
  return data.library?.type === 'anime' || data.episode?.show?.section === 'anime' ? 'anime' : 'movies'
}

async function editPage(db: Database, url: URL, data: ItemData, extra: { errors?: string[]; form?: FormData } = {}) {
  let returnTo = safeReturnTo(
    extra.form?.get('return_to') ?? url.searchParams.get('return_to'),
    routes.items.show.href({ itemId: data.item.id }),
  )
  let section = sectionKeyOf(data)
  let nav: NavKey = data.item.reviewed ? section : 'manage'
  let owner = { itemId: data.item.id }
  let genres =
    data.item.type === 'movie'
      ? { all: await allGenres(db), current: (await loadExtras(db, owner)).genres, byHand: await hasGenresByHand(db, owner) }
      : null
  return (
    <ItemEditPage
      data={data}
      shows={await listShows(db)}
      crumbs={await itemCrumbs(db, data.item)}
      nav={nav}
      returnTo={returnTo}
      defaultMovieSection={defaultMovieSection(data)}
      genres={genres}
      errors={extra.errors}
      form={extra.form}
    />
  )
}

export default createController(routes.items.edit, {
  actions: {
    async index(context) {
      let data = await loadItem(context.db, context.params.itemId)
      if (data === null) return new Response('Item not found', { status: 404 })
      return context.render(await editPage(context.db, context.url, data))
    },

    async action(context) {
      let data = await loadItem(context.db, context.params.itemId)
      if (data === null) return new Response('Item not found', { status: 404 })

      let form = context.formData
      let { item } = data
      let title = String(form.get('title') ?? '')
      let yearText = String(form.get('year') ?? '')
      let description = String(form.get('description') ?? '').trim()

      // Movies and episodes can be switched: an episode that's really a movie, or the other way round.
      let videoItem = item.type === 'movie' || item.type === 'episode'
      let kind = videoItem && (form.get('kind') === 'movie' || form.get('kind') === 'episode') ? (form.get('kind') as 'movie' | 'episode') : item.type

      let errors: string[] = []
      if (title.trim() === '') errors.push("Title can't be empty.")
      let year = kind === 'movie' ? parseYear(yearText) : null
      if (year === undefined) errors.push(`"${yearText}" is not a valid year.`)

      // Episodes: which show, season and episode. Movies: which show, if any.
      let showId = String(form.get('show_id') ?? '')
      let newShow = String(form.get('new_show') ?? '').trim()
      let seasonText = String(form.get('season') ?? '')
      let episodeText = String(form.get('episode') ?? '')
      let season = kind === 'episode' ? parseNumber(seasonText) : null
      let episode = kind === 'episode' ? parseNumber(episodeText) : null
      let allShows = videoItem ? await listShows(context.db) : []
      if (kind === 'episode') {
        if (season === undefined) errors.push(`"${seasonText}" is not a valid season.`)
        if (episode === undefined) errors.push(`"${episodeText}" is not a valid episode.`)
        if ((showId || newShow) && season === null) errors.push('Enter a season number to put the episode in a show.')
      }
      if (showId && !newShow && videoItem && !allShows.some((show) => show.id === showId)) errors.push('That show no longer exists.')
      let movieSection: MovieSection = form.get('movie_section') === 'anime' ? 'anime' : 'movies'

      if (errors.length === 0) errors = await saveImageChanges(context.db, { itemId: item.id }, form)
      if (errors.length > 0) {
        return context.render(await editPage(context.db, context.url, data, { errors, form }), { status: 400 })
      }

      let now = Date.now()
      await context.db.transaction(async (tx) => {
        await tx.update(mediaItems, item.id, {
          title,
          description: description || null,
          updated_at: now,
        })
        if (item.type === 'audiobook') {
          await tx.query(audiobookInfo).upsert({
            item_id: item.id,
            author: String(form.get('author') ?? '').trim() || null,
            narrator: String(form.get('narrator') ?? '').trim() || null,
          })
        }

        // Tracks: unchecked = left out when processing. Language and name are what the player shows.
        let selected = new Set(form.getAll('selected').map(String))
        for (let file of data.files) {
          for (let track of file.tracks) {
            // Fields missing from the form keep their stored value.
            let language = form.get(`language:${track.id}`)
            let name = form.get(`name:${track.id}`)
            await tx.update(tracks, track.id, {
              selected: selected.has(track.id),
              language: typeof language === 'string' ? language.trim() || null : track.language,
              name: typeof name === 'string' ? name.trim() || null : track.name,
            })
          }
        }
      })

      if (kind === 'movie' && videoItem) {
        // A movie in an anime show is listed under Anime, like the show.
        let section = movieSection
        if (newShow) showId = await createShow(context.db, newShow, null, section === 'anime' ? 'anime' : 'shows')
        let show = allShows.find((s) => s.id === showId)
        if (show?.section === 'anime') section = 'anime'
        await saveMovie(context.db, item.id, { year: year ?? null, section, showId: showId || null })
      }
      if (kind === 'episode' && season !== undefined && episode !== undefined) {
        if (item.type === 'movie') await makeEpisode(context.db, item.id)
        if (newShow) showId = await createShow(context.db, newShow, null, showSectionOf(data))
        if (showId && season !== null) {
          await assignEpisodes(context.db, [item.id], showId, season, null)
        } else {
          await removeFromShow(context.db, [item.id])
        }
        await setEpisodeNumbers(context.db, [{ itemId: item.id, season, episode }])
      }

      let genres = kind === 'movie' ? genresFromForm(form) : null
      if (genres) await setGenresByHand(context.db, { itemId: item.id }, genres)

      if (form.get('convert_now') === 'yes') {
        await enqueue(context.db, data.files.map((file) => file.id), 1)
      }

      return redirect(safeReturnTo(form.get('return_to'), routes.items.show.href({ itemId: item.id })), 303)
    },
  },
})
