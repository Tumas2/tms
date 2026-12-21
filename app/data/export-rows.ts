import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { loadPackRows } from './offline-pack.ts'
import {
  credits,
  genresByHand,
  mediaTags,
  movieSeries,
  onlineMatches,
  people,
  sdrVersions,
  showAliases,
  tags,
} from './tables.ts'

// Everything about some movies and episodes, for an export: what a download's pack has (the item,
// its info, its show and season up to the top, links, pictures, files and tracks), plus what makes them whole on
// another TMS: the online match, genres and studios, people, film series, the show's other names, and SDR copies.
// No users, progress, playlists or keys: those aren't in the first version (and keys never go).

export type ExportRows = Record<string, Record<string, unknown>[]>

// The tables an export carries, in the order an import adds them (parents first).
export const EXPORT_TABLES = [
  'collection',
  'collection_link',
  'show_alias',
  'movie_series',
  'media_item',
  'movie_info',
  'episode_info',
  'item_in_collection',
  'online_match',
  'tag',
  'media_tag',
  'genre_by_hand',
  'person',
  'credit',
  'image',
  'media_file',
  'track',
  'sdr_version',
] as const

// One row's identity, to keep each row once.
function rowKey(table: string, row: Record<string, unknown>): string {
  switch (table) {
    case 'item_in_collection':
      return `${row.item_id}|${row.collection_id}`
    case 'media_tag':
      return `${row.tag_id}|${row.item_id}|${row.collection_id}`
    case 'genre_by_hand':
      return `${row.item_id}|${row.collection_id}`
    case 'credit':
      return `${row.person_id}|${row.item_id}|${row.collection_id}|${row.role}`
    case 'show_alias':
      return `${row.collection_id}|${row.name}`
    case 'movie_info':
    case 'episode_info':
      return String(row.item_id)
    case 'sdr_version':
      return String(row.file_id)
    default:
      return String(row.id)
  }
}

export async function loadExportRows(db: Database, itemIds: string[]): Promise<ExportRows> {
  let rows: ExportRows = {}
  let seen = new Set<string>()
  let put = (table: string, found: object[]) => {
    for (let row of found as Record<string, unknown>[]) {
      let key = `${table}|${rowKey(table, row)}`
      if (seen.has(key)) continue
      seen.add(key)
      ;(rows[table] ??= []).push(row)
    }
  }
  for (let itemId of itemIds) {
    let pack = await loadPackRows(db, itemId, null)
    if (!pack) continue
    for (let table of EXPORT_TABLES) if (pack.rows[table]) put(table, pack.rows[table])
  }
  let items = (rows.media_item ?? []).map((row) => String(row.id))
  let shows = (rows.collection ?? []).map((row) => String(row.id))
  let files = (rows.media_file ?? []).map((row) => String(row.id))
  let some = <T>(ids: string[], load: () => Promise<T[]>) => (ids.length ? load() : Promise.resolve([] as T[]))

  put('online_match', [
    ...(await some(items, () => db.findMany(onlineMatches, { where: inList(onlineMatches.item_id, items) }))),
    ...(await some(shows, () => db.findMany(onlineMatches, { where: inList(onlineMatches.collection_id, shows) }))),
  ])
  let tagLinks = [
    ...(await some(items, () => db.findMany(mediaTags, { where: inList(mediaTags.item_id, items) }))),
    ...(await some(shows, () => db.findMany(mediaTags, { where: inList(mediaTags.collection_id, shows) }))),
  ]
  let tagIds = [...new Set(tagLinks.map((link) => link.tag_id))]
  put('tag', await some(tagIds, () => db.findMany(tags, { where: inList(tags.id, tagIds) })))
  put('media_tag', tagLinks)
  put('genre_by_hand', [
    ...(await some(items, () => db.findMany(genresByHand, { where: inList(genresByHand.item_id, items) }))),
    ...(await some(shows, () => db.findMany(genresByHand, { where: inList(genresByHand.collection_id, shows) }))),
  ])
  let creditRows = [
    ...(await some(items, () => db.findMany(credits, { where: inList(credits.item_id, items) }))),
    ...(await some(shows, () => db.findMany(credits, { where: inList(credits.collection_id, shows) }))),
  ]
  let personIds = [...new Set(creditRows.map((credit) => credit.person_id))]
  put('person', await some(personIds, () => db.findMany(people, { where: inList(people.id, personIds) })))
  put('credit', creditRows)
  let seriesIds = [...new Set((rows.movie_info ?? []).flatMap((info) => (info.series_id ? [String(info.series_id)] : [])))]
  put('movie_series', seriesIds.length ? await db.findMany(movieSeries, { where: inList(movieSeries.id, seriesIds) }) : [])
  let showIds = (rows.collection ?? []).filter((row) => row.type === 'show').map((row) => String(row.id))
  put('show_alias', showIds.length ? await db.findMany(showAliases, { where: inList(showAliases.collection_id, showIds) }) : [])
  put('sdr_version', files.length ? (await db.findMany(sdrVersions, { where: inList(sdrVersions.file_id, files) })).filter((row) => row.status === 'done') : [])
  // Only the show and season collections: a playlist or Watch later an item is in stays behind.
  if (rows.collection) {
    let keep = new Set(rows.collection.filter((row) => row.type === 'show' || row.type === 'season').map((row) => String(row.id)))
    rows.collection = rows.collection.filter((row) => keep.has(String(row.id)))
    rows.item_in_collection = (rows.item_in_collection ?? []).filter((row) => keep.has(String(row.collection_id)))
    rows.collection_link = (rows.collection_link ?? []).filter((row) => keep.has(String(row.collection_id)))
    rows.image = (rows.image ?? []).filter((row) => !row.collection_id || keep.has(String(row.collection_id)))
  }
  return rows
}
