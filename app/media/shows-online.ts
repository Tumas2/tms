import type { Database } from 'remix/data-table'

import { setOnlineMatch } from '../data/online.ts'
import { addShowAlias, createShow, listShows } from '../data/shows.ts'
import { collections } from '../data/tables.ts'
import type { Collection, OnlineSource, ShowSection } from '../data/tables.ts'
import { animeDetails, searchAnime } from './anilist.ts'
import { showKey } from './guess.ts'
import { UserError } from './images.ts'
import { savePictures } from './lookup.ts'
import type { PictureJob } from './lookup.ts'
import { downloadSize, searchShows, showDetails } from './tmdb.ts'

// Shows online: Shows are looked up on TMDB, Anime on AniList.

export function sourceFor(section: ShowSection): OnlineSource {
  return section === 'anime' ? 'anilist' : 'tmdb'
}

export const sourceNames: Record<OnlineSource, string> = { tmdb: 'TMDB', anilist: 'AniList' }

// A search result, as the New show box shows it.
export interface ShowResult {
  id: number
  title: string
  originalTitle: string | null
  // "2021 · TV · 23 episodes"
  detail: string
  overview: string
  // A TMDB path or a full address (see onlineImageUrl).
  poster: string | null
}

export async function searchShowsOnline(db: Database, section: ShowSection, query: string): Promise<ShowResult[]> {
  if (sourceFor(section) === 'anilist') {
    return (await searchAnime(query)).map((r) => ({
      id: r.id,
      title: r.title,
      originalTitle: r.originalTitle,
      detail: [r.year, r.format, r.episodes ? `${r.episodes} episodes` : null].filter(Boolean).join(' · '),
      overview: r.overview,
      poster: r.poster,
    }))
  }
  return (await searchShows(db, query, null)).slice(0, 12).map((r) => ({
    id: r.id,
    title: r.title,
    originalTitle: r.originalTitle,
    detail: r.year ? String(r.year) : '',
    overview: r.overview,
    poster: r.poster,
  }))
}

// The show's own details from its source, the same shape for both.
export async function onlineShowDetails(db: Database, source: OnlineSource, id: number) {
  if (source === 'anilist') {
    let anime = await animeDetails(id)
    return { title: anime.title, year: anime.year, overview: anime.overview, poster: anime.poster, backdrop: anime.backdrop }
  }
  let show = await showDetails(db, id)
  return { title: show.title, year: show.year, overview: show.overview, poster: show.poster, backdrop: show.backdrop }
}

// The show with this name in the section, if there is one (names are compared without case and punctuation).
export async function showNamed(db: Database, section: ShowSection, title: string): Promise<Collection | null> {
  let key = showKey(title)
  return (await listShows(db, section)).find((show) => showKey(show.title) === key) ?? null
}

// New show (Manage › New files): made before its episodes are imported. With a match online, its
// description, year, cover and banner are filled in and the match is remembered. `guess` is the
// name its files go by, remembered so they are put in it by themselves.
export async function createShowWithInfo(
  db: Database,
  input: { title: string; section: ShowSection; externalId: number | null; guess: string },
): Promise<{ show: Collection; problems: string[] }> {
  let title = input.title.trim()
  if (!title) throw new UserError('Give the show a name.')
  if (await showNamed(db, input.section, title)) throw new UserError(`There's already a show called "${title}".`)
  let source = sourceFor(input.section)
  let details = input.externalId ? await onlineShowDetails(db, source, input.externalId) : null

  let id = await createShow(db, title, details?.year ?? null, input.section)
  if (details?.overview) await db.update(collections, id, { description: details.overview })
  let guessKey = showKey(input.guess)
  if (guessKey && guessKey !== showKey(title)) await addShowAlias(db, id, guessKey)

  let problems: string[] = []
  if (details && input.externalId) {
    await setOnlineMatch(db, { collectionId: id }, source, input.externalId)
    let owner = { collectionId: id }
    let jobs: PictureJob[] = []
    if (details.poster) jobs.push({ owner, kind: 'cover', path: details.poster, size: downloadSize.cover, label: 'Cover' })
    if (details.backdrop) jobs.push({ owner, kind: 'banner', path: details.backdrop, size: downloadSize.banner, label: 'Banner' })
    problems = await savePictures(db, jobs)
  }
  return { show: (await db.find(collections, id))!, problems }
}
