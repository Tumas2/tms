import type { Database } from 'remix/data-table'

import { settings } from '../data/tables.ts'
import { onlineImageUrl } from '../ui/public/tmdb-links.ts'
import { UserError } from './images.ts'
import { clearKeyProblem, noteKeyProblem } from './key-problems.ts'

// TMDB (themoviedb.org): titles, descriptions and pictures for shows and movies. Needs a free key,
// added in Manage › Online info. TMS only asks TMDB when someone uses Find online.

const KEY = 'tmdb_key'
const LANGUAGE = 'tmdb_language'
// "no": new files aren't looked up by themselves (Find online still works).
const AUTO = 'tmdb_auto'

export const tmdbLanguages = { 'en-US': 'English', 'sv-SE': 'Swedish' } as const
export type TmdbLanguage = keyof typeof tmdbLanguages
const ENGLISH: TmdbLanguage = 'en-US'

export interface TmdbSettings {
  key: string | null
  language: TmdbLanguage
  // New files in Movies, Shows and Anime are looked up by themselves (see lookup.ts).
  auto: boolean
}

export async function tmdbSettings(db: Database): Promise<TmdbSettings> {
  let key = (await db.find(settings, KEY))?.value || null
  let language = (await db.find(settings, LANGUAGE))?.value
  let auto = (await db.find(settings, AUTO))?.value !== 'no'
  return { key, language: language && language in tmdbLanguages ? (language as TmdbLanguage) : ENGLISH, auto }
}

// Checks the key with TMDB before saving it. Returns what's wrong, or null when it's saved.
export async function setTmdbKey(db: Database, key: string | null): Promise<string | null> {
  if (key === null) {
    await db.delete(settings, KEY)
    return null
  }
  try {
    await request(key, '/configuration', {})
  } catch (error) {
    if (error instanceof UserError) return error.message
    throw error
  }
  await db.query(settings).upsert({ key: KEY, value: key })
  return null
}

export async function setTmdbAuto(db: Database, on: boolean) {
  await db.query(settings).upsert({ key: AUTO, value: on ? 'yes' : 'no' })
}

export async function setTmdbLanguage(db: Database, language: string) {
  if (language in tmdbLanguages) await db.query(settings).upsert({ key: LANGUAGE, value: language })
}

// The key, shown without giving it away: "…f3a9".
export function keyHint(key: string): string {
  return `…${key.slice(-4)}`
}

async function request<T>(key: string, path: string, params: Record<string, string | undefined>): Promise<T> {
  let url = new URL(`https://api.themoviedb.org/3${path}`)
  for (let [name, value] of Object.entries(params)) if (value) url.searchParams.set(name, value)
  // The long "API Read Access Token" goes in a header; the short "API Key" in the address.
  let headers: Record<string, string> = { accept: 'application/json' }
  if (key.startsWith('eyJ')) headers.authorization = `Bearer ${key}`
  else url.searchParams.set('api_key', key)
  let response: Response
  try {
    response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) })
  } catch {
    throw new UserError("Couldn't reach TMDB. Is the server connected to the internet?")
  }
  if (response.status === 401) {
    noteKeyProblem('tmdb', "TMDB stopped accepting its key, so movies and shows don't get their info.")
    throw new UserError("TMDB didn't accept the key. Check it in Manage › Online info.")
  }
  clearKeyProblem('tmdb')
  if (response.status === 404) throw new UserError("TMDB doesn't have that one.")
  if (response.status === 429) throw new UserError('TMDB asks us to slow down. Try again in a minute.')
  if (!response.ok) throw new UserError(`TMDB answered with an error (${response.status}). Try again in a minute.`)
  return (await response.json()) as T
}

// A client with the saved key, or a UserError when there's none.
async function client(db: Database) {
  let { key, language } = await tmdbSettings(db)
  if (!key) throw new UserError('Add a TMDB key in Manage › Online info first.')
  let get = <T>(path: string, params: Record<string, string | undefined> = {}, lang: TmdbLanguage = language) =>
    request<T>(key, path, { language: lang, ...params })
  return { get, language }
}

// --- What TMS uses from TMDB ---

export interface TmdbResult {
  id: number
  title: string
  // The title in its own language, when different ("Shingeki no Kyojin").
  originalTitle: string | null
  year: number | null
  overview: string
  poster: string | null
  // How many people rated it on TMDB: how well known it is.
  votes: number
}

export interface TmdbShow {
  id: number
  title: string
  year: number | null
  overview: string
  poster: string | null
  backdrop: string | null
  seasons: number[]
}

export interface TmdbEpisode {
  season: number
  episode: number
  title: string
  overview: string
  still: string | null
}

export interface TmdbMovie {
  id: number
  title: string
  year: number | null
  overview: string
  poster: string | null
  backdrop: string | null
  // Minutes.
  runtime: number | null
}

function yearOf(date: string | undefined | null): number | null {
  let year = Number.parseInt(date?.slice(0, 4) ?? '', 10)
  return Number.isFinite(year) ? year : null
}

interface RawResult {
  id: number
  name?: string
  title?: string
  original_name?: string
  original_title?: string
  first_air_date?: string
  release_date?: string
  overview?: string
  poster_path?: string | null
  vote_count?: number
}

function toResult(raw: RawResult): TmdbResult {
  let title = raw.name ?? raw.title ?? ''
  let original = raw.original_name ?? raw.original_title ?? null
  return {
    id: raw.id,
    title,
    originalTitle: original && original !== title ? original : null,
    year: yearOf(raw.first_air_date ?? raw.release_date),
    overview: raw.overview ?? '',
    poster: raw.poster_path ?? null,
    votes: raw.vote_count ?? 0,
  }
}

export async function searchShows(db: Database, query: string, year: number | null): Promise<TmdbResult[]> {
  let tmdb = await client(db)
  let data = await tmdb.get<{ results: RawResult[] }>('/search/tv', { query, first_air_date_year: year ? String(year) : undefined, include_adult: 'false' })
  return data.results.map(toResult)
}

export async function searchMovies(db: Database, query: string, year: number | null): Promise<TmdbResult[]> {
  let tmdb = await client(db)
  let data = await tmdb.get<{ results: RawResult[] }>('/search/movie', { query, year: year ? String(year) : undefined, include_adult: 'false' })
  return data.results.map(toResult)
}

// TMDB fills in "Episode 3" (or "Avsnitt 3") when an episode's name isn't translated.
function isPlaceholderName(name: string): boolean {
  return /^(episode|avsnitt)\s+\d+$/i.test(name.trim())
}

export async function showDetails(db: Database, id: number): Promise<TmdbShow> {
  let tmdb = await client(db)
  type Raw = { id: number; name: string; first_air_date?: string; overview?: string; poster_path?: string | null; backdrop_path?: string | null; seasons?: { season_number: number }[] }
  let raw = await tmdb.get<Raw>(`/tv/${id}`)
  let overview = raw.overview ?? ''
  // Not translated: the English description instead of none.
  if (!overview && tmdb.language !== ENGLISH) overview = (await tmdb.get<Raw>(`/tv/${id}`, {}, ENGLISH)).overview ?? ''
  return {
    id: raw.id,
    title: raw.name,
    year: yearOf(raw.first_air_date),
    overview,
    poster: raw.poster_path ?? null,
    backdrop: raw.backdrop_path ?? null,
    seasons: (raw.seasons ?? []).map((season) => season.season_number),
  }
}

// The episodes of the asked seasons that TMDB has. Seasons TMDB doesn't have are left out.
export async function showEpisodes(db: Database, id: number, seasons: number[]): Promise<TmdbEpisode[]> {
  let tmdb = await client(db)
  type Raw = { episodes?: { season_number: number; episode_number: number; name?: string; overview?: string; still_path?: string | null }[] }
  let episodes: TmdbEpisode[] = []
  for (let season of seasons) {
    let raw = await tmdb.get<Raw>(`/tv/${id}/season/${season}`).catch((error) => {
      if (error instanceof UserError && error.message.startsWith("TMDB doesn't have")) return { episodes: [] }
      throw error
    })
    let found = (raw.episodes ?? []).map((e) => ({
      season: e.season_number,
      episode: e.episode_number,
      title: e.name ?? '',
      overview: e.overview ?? '',
      still: e.still_path ?? null,
    }))
    // Not translated: the English name and description instead.
    if (tmdb.language !== ENGLISH && found.some((e) => !e.overview || isPlaceholderName(e.title))) {
      let english = await tmdb.get<Raw>(`/tv/${id}/season/${season}`, {}, ENGLISH)
      for (let e of found) {
        let other = english.episodes?.find((x) => x.episode_number === e.episode)
        if (!other) continue
        if (isPlaceholderName(e.title) && other.name) e.title = other.name
        if (!e.overview) e.overview = other.overview ?? ''
      }
    }
    episodes.push(...found)
  }
  return episodes
}

export async function movieDetails(db: Database, id: number): Promise<TmdbMovie> {
  let tmdb = await client(db)
  type Raw = { id: number; title: string; release_date?: string; overview?: string; poster_path?: string | null; backdrop_path?: string | null; runtime?: number | null }
  let raw = await tmdb.get<Raw>(`/movie/${id}`)
  let overview = raw.overview ?? ''
  if (!overview && tmdb.language !== ENGLISH) overview = (await tmdb.get<Raw>(`/movie/${id}`, {}, ENGLISH)).overview ?? ''
  return {
    id: raw.id,
    title: raw.title,
    year: yearOf(raw.release_date),
    overview,
    poster: raw.poster_path ?? null,
    backdrop: raw.backdrop_path ?? null,
    runtime: raw.runtime ?? null,
  }
}

// --- Pictures ---


// The sizes TMS downloads: big enough for its largest version of each kind (see images.ts).
export const downloadSize = { cover: 'w780', banner: 'original', still: 'original' } as const

// Downloads a picture (a TMDB path, or a full address from AniList), as a file saveImage can store.
export async function downloadImage(imagePath: string, size: string): Promise<File> {
  let response: Response
  try {
    response = await fetch(onlineImageUrl(imagePath, size), { signal: AbortSignal.timeout(30_000) })
  } catch {
    throw new UserError("Couldn't download the picture.")
  }
  if (!response.ok) throw new UserError(`Couldn't download the picture (${response.status}).`)
  let blob = await response.blob()
  return new File([blob], imagePath.split('/').at(-1) || 'picture', { type: blob.type })
}


// --- Extras: genres, people and film series (see extras.ts) ---

export interface PersonCredit {
  name: string
  tmdbId: number | null
  // Cast: who they play.
  character: string | null
}

export interface OnlineExtras {
  genres: string[]
  studios: string[]
  cast: PersonCredit[]
  directors: PersonCredit[]
  creators: PersonCredit[]
  // Movies: the film series it's part of.
  series: { tmdbId: number; title: string } | null
}

// How many of the cast are kept, in billing order.
export const CAST_SIZE = 12

export async function movieExtras(db: Database, id: number): Promise<OnlineExtras> {
  let tmdb = await client(db)
  type Raw = {
    genres?: { name: string }[]
    belongs_to_collection?: { id: number; name: string } | null
    credits?: { cast?: { id: number; name: string; character?: string }[]; crew?: { id: number; name: string; job?: string }[] }
  }
  let raw = await tmdb.get<Raw>(`/movie/${id}`, { append_to_response: 'credits' })
  return {
    genres: (raw.genres ?? []).map((g) => g.name),
    studios: [],
    cast: (raw.credits?.cast ?? []).slice(0, CAST_SIZE).map((p) => ({ name: p.name, tmdbId: p.id, character: p.character || null })),
    directors: (raw.credits?.crew ?? []).filter((p) => p.job === 'Director').map((p) => ({ name: p.name, tmdbId: p.id, character: null })),
    creators: [],
    series: raw.belongs_to_collection ? { tmdbId: raw.belongs_to_collection.id, title: raw.belongs_to_collection.name } : null,
  }
}

export async function showExtras(db: Database, id: number): Promise<OnlineExtras> {
  let tmdb = await client(db)
  type Raw = {
    genres?: { name: string }[]
    created_by?: { id: number; name: string }[]
    aggregate_credits?: { cast?: { id: number; name: string; roles?: { character?: string }[] }[] }
  }
  let raw = await tmdb.get<Raw>(`/tv/${id}`, { append_to_response: 'aggregate_credits' })
  return {
    genres: (raw.genres ?? []).map((g) => g.name),
    studios: [],
    cast: (raw.aggregate_credits?.cast ?? [])
      .slice(0, CAST_SIZE)
      .map((p) => ({ name: p.name, tmdbId: p.id, character: p.roles?.[0]?.character || null })),
    directors: [],
    creators: (raw.created_by ?? []).map((p) => ({ name: p.name, tmdbId: p.id, character: null })),
    series: null,
  }
}
