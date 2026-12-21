import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { loadReady, loadWatched } from '../../data/browse.ts'
import type { Watched } from '../../data/browse.ts'
import { loadShowEpisodes } from '../../data/shows.ts'
import { collections, mediaFiles, mediaItems } from '../../data/tables.ts'
import type { Collection, Image, MediaItem, User } from '../../data/tables.ts'
import { listShowMovies } from '../../data/movies.ts'
import { listImages } from '../../data/images.ts'
import { loadExtras } from '../../data/extras.ts'
import type { Extras } from '../../data/extras.ts'
import { loadMovieCards } from '../browse.tsx'
import type { MovieCard } from '../browse.tsx'

export interface EpisodeRow {
  item: MediaItem
  season: number
  episode: number | null
  ready: boolean
  // When not ready: queued, processing, failed or none.
  status: string
  watched: Watched | undefined
  // Seconds, when known.
  duration: number | undefined
}

export interface ShowData {
  show: Collection
  // Reviewed episodes, by season and episode.
  episodes: EpisodeRow[]
  // Episodes in the show that are still waiting in Manage > New files.
  unreviewed: number
  // Files of reviewed episodes that aren't processed or queued yet.
  unprocessedFileIds: string[]
  images: Image[]
  // Movies that belong to the show, oldest first. Shown apart from the seasons.
  movies: MovieCard[]
  // Genres, creators, studio and cast, from TMDB or AniList.
  extras: Extras
}

export async function loadShow(db: Database, showId: string, user: User | null): Promise<ShowData | null> {
  let show = await db.find(collections, showId)
  if (!show || show.type !== 'show') return null
  let rows = await loadShowEpisodes(db, show.id)
  let ids = rows.map((row) => row.itemId)
  let items = ids.length ? await db.findMany(mediaItems, { where: inList(mediaItems.id, ids) }) : []
  let files = ids.length ? await db.findMany(mediaFiles, { where: inList(mediaFiles.item_id, ids) }) : []
  let [ready, watched] = await Promise.all([loadReady(db, ids), loadWatched(db, user, ids)])
  let episodes: EpisodeRow[] = rows.flatMap((row) => {
    let item = items.find((i) => i.id === row.itemId)
    if (!item?.reviewed) return []
    let status = files.find((file) => file.item_id === item.id)?.process_status ?? 'none'
    let own = files.filter((file) => file.item_id === item.id && file.duration !== null)
    let duration = own.length ? own.reduce((sum, file) => sum + Number(file.duration), 0) : undefined
    return [{ item, season: row.season, episode: row.episode, ready: ready.has(item.id), status, watched: watched.get(item.id), duration }]
  })
  return {
    show,
    episodes,
    unreviewed: items.filter((item) => !item.reviewed).length,
    unprocessedFileIds: files
      .filter((file) => (file.process_status === 'none' || file.process_status === 'failed') && items.find((i) => i.id === file.item_id)?.reviewed)
      .map((file) => file.id),
    images: await listImages(db, { collectionId: show.id }),
    movies: await loadMovieCards(db, user, await listShowMovies(db, show.id)),
    extras: await loadExtras(db, { collectionId: show.id }),
  }
}

// The first episode that isn't watched yet: what "Play" on the show page starts.
export function nextUp(episodes: EpisodeRow[]): EpisodeRow | null {
  let lastWatched = episodes.findLastIndex((e) => e.watched?.finished)
  let started = episodes.find((e) => e.watched && !e.watched.finished)
  return started ?? episodes[lastWatched + 1] ?? episodes[0] ?? null
}
