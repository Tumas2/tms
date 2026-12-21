import { and, eq, inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { collections, episodeInfo, itemInCollection, showAliases } from './tables.ts'
import type { Collection, ShowSection } from './tables.ts'
import { ulid } from './ulid.ts'

// Shows and seasons are collections: a season has its show as parent and stores its number.
// An episode is in exactly one season (item_in_collection, position = episode number),
// and episode_info keeps its season and episode numbers.

export interface EpisodeAssignment {
  show: Collection | null
  season: number | null
  episode: number | null
}

export async function listShows(db: Database, section?: ShowSection): Promise<Collection[]> {
  return db.findMany(collections, { where: section ? { type: 'show', section } : { type: 'show' }, orderBy: ['title', 'asc'] })
}

export async function createShow(db: Database, title: string, year: number | null, section: ShowSection): Promise<string> {
  let id = ulid()
  await db.create(collections, {
    id,
    type: 'show',
    parent_id: null,
    owner_id: null,
    title,
    year,
    number: null,
    section,
    description: null,
    created_at: Date.now(),
  })
  return id
}

async function findOrCreateSeason(db: Database, showId: string, number: number): Promise<string> {
  let season = await db.findOne(collections, { where: { type: 'season', parent_id: showId, number } })
  if (season) return season.id
  let id = ulid()
  await db.create(collections, {
    id,
    type: 'season',
    parent_id: showId,
    owner_id: null,
    title: `Season ${number}`,
    year: null,
    number,
    section: null,
    description: null,
    created_at: Date.now(),
  })
  return id
}

async function seasonIds(db: Database): Promise<string[]> {
  return (await db.findMany(collections, { where: { type: 'season' } })).map((season) => season.id)
}

// Removes episodes from whatever season they're in. Their season/episode numbers are kept.
export async function removeFromShow(db: Database, itemIds: string[]) {
  let seasons = await seasonIds(db)
  if (itemIds.length === 0 || seasons.length === 0) return
  for (let itemId of itemIds) {
    await db.deleteMany(itemInCollection, {
      where: and(eq(itemInCollection.item_id, itemId), inList(itemInCollection.collection_id, seasons)),
    })
  }
}

async function placeEpisode(db: Database, itemId: string, showId: string, season: number, episode: number | null) {
  await removeFromShow(db, [itemId])
  let seasonId = await findOrCreateSeason(db, showId, season)
  await db.create(itemInCollection, { item_id: itemId, collection_id: seasonId, position: episode })
  await db.query(episodeInfo).upsert({ item_id: itemId, season, episode })
}

// Puts the episodes into a show's season. With startEpisode, they're numbered in the given order
// (startEpisode, startEpisode + 1, ...); otherwise each keeps the episode number it already has.
export async function assignEpisodes(
  db: Database,
  itemIds: string[],
  showId: string,
  season: number,
  startEpisode: number | null,
) {
  let existing = await loadEpisodeAssignments(db, itemIds)
  await db.transaction(async (tx) => {
    for (let [i, itemId] of itemIds.entries()) {
      let episode = startEpisode !== null ? startEpisode + i : (existing.get(itemId)?.episode ?? null)
      await placeEpisode(tx, itemId, showId, season, episode)
    }
  })
}

// Changes season/episode numbers. Episodes that belong to a show move to that show's new season.
export async function setEpisodeNumbers(
  db: Database,
  changes: { itemId: string; season: number | null; episode: number | null }[],
) {
  let existing = await loadEpisodeAssignments(db, changes.map((c) => c.itemId))
  await db.transaction(async (tx) => {
    for (let { itemId, season, episode } of changes) {
      let show = existing.get(itemId)?.show
      if (show && season !== null) await placeEpisode(tx, itemId, show.id, season, episode)
      else {
        if (show && season === null) await removeFromShow(tx, [itemId])
        await tx.query(episodeInfo).upsert({ item_id: itemId, season, episode })
      }
    }
  })
}

export async function loadEpisodeAssignments(db: Database, itemIds: string[]): Promise<Map<string, EpisodeAssignment>> {
  let result = new Map<string, EpisodeAssignment>()
  if (itemIds.length === 0) return result

  let infos = await db.findMany(episodeInfo, { where: inList(episodeInfo.item_id, itemIds) })
  let links = await db.findMany(itemInCollection, { where: inList(itemInCollection.item_id, itemIds) })
  let collectionIds = [...new Set(links.map((link) => link.collection_id))]
  let seasons = collectionIds.length
    ? await db.findMany(collections, { where: inList(collections.id, collectionIds) })
    : []
  let seasonById = new Map(seasons.filter((c) => c.type === 'season').map((c) => [c.id, c]))
  let showIds = [...new Set([...seasonById.values()].map((season) => season.parent_id!).filter(Boolean))]
  let shows = showIds.length ? await db.findMany(collections, { where: inList(collections.id, showIds) }) : []
  let showById = new Map(shows.map((show) => [show.id, show]))

  for (let itemId of itemIds) {
    let info = infos.find((i) => i.item_id === itemId)
    let link = links.find((l) => l.item_id === itemId && seasonById.has(l.collection_id))
    let season = link ? seasonById.get(link.collection_id)! : null
    result.set(itemId, {
      show: season?.parent_id ? (showById.get(season.parent_id) ?? null) : null,
      season: info?.season ?? null,
      episode: info?.episode ?? null,
    })
  }
  return result
}

export interface ShowEpisodeRow {
  itemId: string
  season: number
  episode: number | null
}

// All episodes of a show, ordered by season and episode.
export async function loadShowEpisodes(db: Database, showId: string): Promise<ShowEpisodeRow[]> {
  let seasons = await db.findMany(collections, { where: { type: 'season', parent_id: showId } })
  if (seasons.length === 0) return []
  let links = await db.findMany(itemInCollection, {
    where: inList(itemInCollection.collection_id, seasons.map((s) => s.id)),
  })
  let numberById = new Map(seasons.map((s) => [s.id, s.number ?? 0]))
  return links
    .map((link) => ({ itemId: link.item_id, season: numberById.get(link.collection_id) ?? 0, episode: link.position }))
    .sort((a, b) => a.season - b.season || (a.episode ?? 1e9) - (b.episode ?? 1e9))
}

// --- Other names a show's files go by (show_alias), so new files are put in it by themselves ---

export async function addShowAlias(db: Database, showId: string, key: string) {
  if (!key) return
  let existing = await db.findOne(showAliases, { where: { collection_id: showId, name: key } })
  if (!existing) await db.create(showAliases, { collection_id: showId, name: key })
}

// Every alias, as name → show ids (a name can belong to more than one show).
export async function loadShowAliases(db: Database): Promise<Map<string, string[]>> {
  let byName = new Map<string, string[]>()
  for (let alias of await db.findMany(showAliases)) byName.set(alias.name, [...(byName.get(alias.name) ?? []), alias.collection_id])
  return byName
}
