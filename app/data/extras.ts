import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import type { Owner } from './images.ts'
import { credits, genresByHand, mediaTags, movieInfo, movieSeries, people, tags } from './tables.ts'
import { ulid } from './ulid.ts'

// Genres, studio, people and film series of a movie or show, for its page (see media/extras.ts).

export interface Extras {
  genres: string[]
  studios: string[]
  directors: string[]
  creators: string[]
  cast: { name: string; character: string | null }[]
  // Movies: the film series it's part of.
  series: { id: string; title: string } | null
}

export const noExtras: Extras = { genres: [], studios: [], directors: [], creators: [], cast: [], series: null }

export async function loadExtras(db: Database, owner: Owner): Promise<Extras> {
  let where = 'itemId' in owner ? { item_id: owner.itemId } : { collection_id: owner.collectionId }
  let links = await db.findMany(mediaTags, { where, orderBy: ['position', 'asc'] })
  let tagRows = links.length ? await db.findMany(tags, { where: inList(tags.id, links.map((l) => l.tag_id)) }) : []
  let named = (kind: string) => links.flatMap((l) => tagRows.filter((t) => t.id === l.tag_id && t.kind === kind).map((t) => t.name))
  let roles = await db.findMany(credits, { where, orderBy: ['position', 'asc'] })
  let persons = roles.length ? await db.findMany(people, { where: inList(people.id, roles.map((r) => r.person_id)) }) : []
  let nameOf = (id: string) => persons.find((p) => p.id === id)?.name ?? ''
  let info = 'itemId' in owner ? await db.find(movieInfo, owner.itemId) : null
  let series = info?.series_id ? await db.find(movieSeries, info.series_id) : null
  return {
    genres: named('genre'),
    studios: named('studio'),
    directors: roles.filter((r) => r.role === 'director').map((r) => nameOf(r.person_id)),
    creators: roles.filter((r) => r.role === 'creator').map((r) => nameOf(r.person_id)),
    cast: roles.filter((r) => r.role === 'cast').map((r) => ({ name: nameOf(r.person_id), character: r.character })),
    series: series ? { id: series.id, title: series.title } : null,
  }
}

// The ids of movies (items) or shows (collections) with a genre, for filtering a list.
export async function withGenre(db: Database, genre: string): Promise<Set<string>> {
  let tag = await db.findOne(tags, { where: { kind: 'genre', name: genre } })
  if (!tag) return new Set()
  let links = await db.findMany(mediaTags, { where: { tag_id: tag.id } })
  return new Set(links.map((l) => l.item_id ?? l.collection_id!))
}

// The genres used by these movies or shows, by name, for the genre menu.
export async function genresOf(db: Database, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return []
  let links = [
    ...(await db.findMany(mediaTags, { where: inList(mediaTags.item_id, ids) })),
    ...(await db.findMany(mediaTags, { where: inList(mediaTags.collection_id, ids) })),
  ]
  let tagRows = links.length ? await db.findMany(tags, { where: inList(tags.id, [...new Set(links.map((l) => l.tag_id))]) }) : []
  return tagRows.filter((t) => t.kind === 'genre').map((t) => t.name).sort((a, b) => a.localeCompare(b))
}

// A film series and its movies (oldest first), for its page.
export async function loadSeries(db: Database, seriesId: string): Promise<{ title: string; itemIds: string[] } | null> {
  let series = await db.find(movieSeries, seriesId)
  if (!series) return null
  let movies = await db.findMany(movieInfo, { where: { series_id: series.id } })
  movies.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999))
  return { title: series.title, itemIds: movies.map((m) => m.item_id) }
}

// --- Genres by hand (the edit pages) ---

function whereOf(owner: Owner) {
  return 'itemId' in owner ? { item_id: owner.itemId } : { collection_id: owner.collectionId }
}

// Every genre name known (from TMDB, AniList or typed by hand), to tick on an edit page.
export async function allGenres(db: Database): Promise<string[]> {
  return (await db.findMany(tags, { where: { kind: 'genre' } })).map((t) => t.name).sort((a, b) => a.localeCompare(b))
}

export async function hasGenresByHand(db: Database, owner: Owner): Promise<boolean> {
  return (await db.findOne(genresByHand, { where: whereOf(owner) })) !== null
}

// Replaces the genres (studios stay) and remembers they were set by hand, so fetching from
// TMDB or AniList doesn't change them. Nothing happens when they're the same as before.
export async function setGenresByHand(db: Database, owner: Owner, names: string[]) {
  let wanted = [...new Set(names.map((n) => n.trim()).filter(Boolean))]
  let current = (await loadExtras(db, owner)).genres
  if (wanted.length === current.length && wanted.every((n) => current.includes(n))) return
  let where = whereOf(owner)
  let links = await db.findMany(mediaTags, { where })
  let genreIds = new Set((await db.findMany(tags, { where: { kind: 'genre' } })).map((t) => t.id))
  for (let link of links.filter((l) => genreIds.has(l.tag_id))) {
    await db.deleteMany(mediaTags, { where: { ...where, tag_id: link.tag_id } })
  }
  let fields = 'itemId' in owner ? { item_id: owner.itemId, collection_id: null } : { item_id: null, collection_id: owner.collectionId }
  for (let [i, name] of wanted.entries()) {
    let tag = await db.findOne(tags, { where: { kind: 'genre', name } })
    let id = tag?.id ?? ulid()
    if (!tag) await db.create(tags, { id, kind: 'genre', name })
    await db.create(mediaTags, { tag_id: id, ...fields, position: i })
  }
  if (!(await hasGenresByHand(db, owner))) await db.create(genresByHand, fields)
}
