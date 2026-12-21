import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { removeFromShow } from './shows.ts'
import { collections, mediaItems, movieInfo } from './tables.ts'
import type { MediaItem, MovieSection } from './tables.ts'

// Movies are listed in Movies or in Anime (see movie_info.section). A movie can belong to a show:
// it's then shown on the show's page under Movies, apart from the seasons, and isn't an episode.

export interface MovieRow {
  item: MediaItem
  year: number | null
  section: MovieSection
  showId: string | null
}

async function rows(db: Database, infos: { item_id: string; year: number | null; section: MovieSection; show_id: string | null }[]): Promise<MovieRow[]> {
  if (infos.length === 0) return []
  let items = await db.findMany(mediaItems, { where: inList(mediaItems.id, infos.map((info) => info.item_id)) })
  return infos.flatMap((info) => {
    let item = items.find((i) => i.id === info.item_id && i.type === 'movie' && i.reviewed)
    return item ? [{ item, year: info.year, section: info.section, showId: info.show_id }] : []
  })
}

// Imported movies listed in a section. In Anime, only those that don't belong to a show
// (the others are on their show's page).
export async function listSectionMovies(db: Database, section: MovieSection): Promise<MovieRow[]> {
  let infos = await db.findMany(movieInfo, { where: { section } })
  if (section !== 'anime') return rows(db, infos)
  let shows = new Set((await db.findMany(collections, { where: { type: 'show' } })).map((show) => show.id))
  return rows(db, infos.filter((info) => info.show_id === null || !shows.has(info.show_id)))
}

// A show's movies, oldest first (no year last), then by title.
export async function listShowMovies(db: Database, showId: string): Promise<MovieRow[]> {
  let found = await rows(db, await db.findMany(movieInfo, { where: { show_id: showId } }))
  return found.sort((a, b) => (a.year ?? Infinity) - (b.year ?? Infinity) || a.item.title.localeCompare(b.item.title))
}

// The movies of a film series (see media/extras.ts), oldest first.
export async function listSeriesMovies(db: Database, seriesId: string): Promise<MovieRow[]> {
  let found = await rows(db, await db.findMany(movieInfo, { where: { series_id: seriesId } }))
  return found.sort((a, b) => (a.year ?? Infinity) - (b.year ?? Infinity) || a.item.title.localeCompare(b.item.title))
}

export async function loadMovieInfo(db: Database, itemId: string) {
  return db.find(movieInfo, itemId)
}

// Makes the item a movie (an episode stops being one: it leaves its season).
export async function saveMovie(db: Database, itemId: string, info: { year: number | null; section: MovieSection; showId: string | null }) {
  await removeFromShow(db, [itemId])
  await db.update(mediaItems, itemId, { type: 'movie', updated_at: Date.now() })
  await db.query(movieInfo).upsert({ item_id: itemId, year: info.year, section: info.section, show_id: info.showId })
}

// Makes a movie an episode; the caller then puts it in a show's season.
export async function makeEpisode(db: Database, itemId: string) {
  await db.deleteMany(movieInfo, { where: { item_id: itemId } })
  await db.update(mediaItems, itemId, { type: 'episode', updated_at: Date.now() })
}

// A file in a show folder that looks like a movie ("Movies/…", "… Movie …", "Film").
export function looksLikeMovie(relativePath: string): boolean {
  return /\b(movies?|films?)\b/i.test(relativePath)
}
