import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { looksLikeMovie } from '../data/movies.ts'
import { fileItem } from '../data/relations.ts'
import { setTmdbMatch } from '../data/online.ts'
import { images, libraries, mediaFiles, mediaItems, onlineSuggestions } from '../data/tables.ts'
import type { ImageKind, OnlineSuggestion } from '../data/tables.ts'
import type { Owner } from '../data/images.ts'
import { fillExtras } from './extras.ts'
import { bestMatch, movieSearches } from './guess.ts'
import { saveImage, UserError } from './images.ts'
import { downloadImage, downloadSize, movieDetails, searchMovies, tmdbSettings } from './tmdb.ts'

// Finding new files online by itself:
// - New movies (in Movies folders, and movie-looking files in Shows and Anime folders) are looked
//   up on TMDB, so Manage › New files arrives with the movie TMS thinks it is (online_suggestion).
//   Episodes aren't: they go in a show picked from the list, and get their online info from it.
// - Imported files get the description and pictures: movies from their suggestion, episodes
//   from their show's match (set when importing, see the New files import).
// Runs a minute after start, then every minute, and right away when woken (after a scan or an import).

const INTERVAL = 60_000
// At most this many files are looked up per run, so a big new folder doesn't hold up imports.
const PER_RUN = 300

let database: Database | null = null
let running = false
let again = false

export function startLookupWorker(db: Database) {
  database = db
  setTimeout(() => wakeLookup(), 5_000)
  setInterval(() => wakeLookup(), INTERVAL).unref()
}

export function wakeLookup() {
  if (!database) return
  if (running) {
    again = true
    return
  }
  running = true
  let db = database
  void (async () => {
    try {
      do {
        again = false
        await fillImported(db)
        await lookUpNewFiles(db)
        if (await fillExtras(db)) again = true
      } while (again)
    } catch (error) {
      console.error('Looking up new files online failed:', error)
    } finally {
      running = false
    }
  })()
}

// --- Pictures ---

export interface PictureJob {
  owner: Owner
  kind: ImageKind
  path: string
  size: string
  // For the problem list: "The cover", "S1E3's picture".
  label: string
}

// Runs the work for each item, a few at a time.
async function eachLimited<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  let next = 0
  let workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await work(items[next++])
  })
  await Promise.all(workers)
}

// Downloads and saves the pictures, 4 at a time. Returns what didn't work.
export async function savePictures(db: Database, jobs: PictureJob[]): Promise<string[]> {
  let problems: string[] = []
  await eachLimited(jobs, 4, async (job) => {
    try {
      await saveImage(db, job.owner, job.kind, await downloadImage(job.path, job.size))
    } catch (error) {
      problems.push(`${job.label}: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
  return problems
}

// --- Looking up new files ---

type Found = Omit<OnlineSuggestion, 'item_id' | 'looked_up_at' | 'fill' | 'filled_at'>

const nothing: Found = {
  status: 'none',
  tmdb_id: null,
  title: null,
  year: null,
  show_title: null,
  season: null,
  episode: null,
  overview: null,
  poster: null,
  backdrop: null,
}

export async function lookUpMovie(db: Database, relativePath: string): Promise<Found> {
  for (let search of movieSearches(relativePath)) {
    let results = await searchMovies(db, search.query, search.year)
    if (results.length === 0 && search.year !== null) results = await searchMovies(db, search.query, null)
    let best = bestMatch(results, search.query, search.year)
    if (best) return movieFound(db, best.id)
  }
  return nothing
}

export async function movieFound(db: Database, tmdbId: number): Promise<Found> {
  let movie = await movieDetails(db, tmdbId)
  return {
    ...nothing,
    status: 'found',
    tmdb_id: movie.id,
    title: movie.title,
    year: movie.year,
    overview: movie.overview || null,
    poster: movie.poster,
    backdrop: movie.backdrop,
  }
}

// New movies (not imported yet) that haven't been looked up.
export async function filesToLookUp(db: Database) {
  let folders = await db.findMany(libraries, { where: inList(libraries.type, ['movies', 'shows', 'anime']) })
  if (folders.length === 0) return []
  let files = await db.findMany(mediaFiles, {
    where: inList(mediaFiles.library_id, folders.map((folder) => folder.id)),
    orderBy: ['relative_path', 'asc'],
    with: { item: fileItem },
  })
  let fresh = files.filter((file) => file.item && !file.item.reviewed)
  let done = new Set((await db.findMany(onlineSuggestions)).map((s) => s.item_id))
  let seen = new Set<string>()
  return fresh.flatMap((file) => {
    if (done.has(file.item_id) || seen.has(file.item_id)) return []
    seen.add(file.item_id)
    let type = folders.find((folder) => folder.id === file.library_id)!.type
    if (type !== 'movies' && !looksLikeMovie(file.relative_path)) return []
    return [{ itemId: file.item_id, path: file.relative_path }]
  })
}

async function lookUpNewFiles(db: Database) {
  let { key, auto } = await tmdbSettings(db)
  if (!key || !auto) return
  let todo = (await filesToLookUp(db)).slice(0, PER_RUN)
  if (todo.length === 0) return
  for (let file of todo) {
    let found: Found
    try {
      found = await lookUpMovie(db, file.path)
    } catch (error) {
      // TMDB unreachable, or the key stopped working: try again next time.
      if (error instanceof UserError) {
        console.error(`Looking up ${file.path} on TMDB: ${error.message}`)
        return
      }
      throw error
    }
    // Imported (or removed) in the meantime: nothing to suggest any more.
    let item = await db.find(mediaItems, file.itemId)
    if (!item || item.reviewed) continue
    await db.query(onlineSuggestions).upsert({ item_id: file.itemId, ...found, looked_up_at: Date.now(), fill: null, filled_at: null })
  }
  again = true
}

// --- Filling in imported files ---

async function fillImported(db: Database) {
  let waiting = (await db.findMany(onlineSuggestions, { where: { status: 'found' } })).filter((s) => s.fill !== null && s.filled_at === null)
  if (waiting.length === 0) return
  for (let suggestion of waiting) {
    try {
      await fillOne(db, suggestion)
    } catch (error) {
      if (error instanceof UserError) {
        console.error(`Filling in from TMDB: ${error.message}`)
        return
      }
      throw error
    }
    await db.update(onlineSuggestions, suggestion.item_id, { filled_at: Date.now() })
  }
}

async function fillOne(db: Database, suggestion: OnlineSuggestion) {
  let item = await db.find(mediaItems, suggestion.item_id)
  if (!item || suggestion.tmdb_id === null) return
  let own = await db.findMany(images, { where: { item_id: item.id } })
  let has = (kind: ImageKind) => own.some((image) => image.kind === kind)
  let pictures: PictureJob[] = []
  let owner = { itemId: item.id }

  if (item.type === 'movie') {
    if (suggestion.overview && !item.description) await db.update(mediaItems, item.id, { description: suggestion.overview })
    if (suggestion.poster && !has('cover')) pictures.push({ owner, kind: 'cover', path: suggestion.poster, size: downloadSize.cover, label: 'Cover' })
    if (suggestion.backdrop && !has('banner')) pictures.push({ owner, kind: 'banner', path: suggestion.backdrop, size: downloadSize.banner, label: 'Banner' })
    await setTmdbMatch(db, owner, suggestion.tmdb_id)
  } else if (item.type === 'episode' && suggestion.fill === 'all') {
    if (suggestion.overview && !item.description) await db.update(mediaItems, item.id, { description: suggestion.overview })
    if (suggestion.poster && !has('cover')) pictures.push({ owner, kind: 'cover', path: suggestion.poster, size: downloadSize.still, label: 'Picture' })
  }
  let problems = await savePictures(db, pictures)
  for (let problem of problems) console.error(`Filling in ${item.title} from TMDB: ${problem}`)
}
