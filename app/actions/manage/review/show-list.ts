import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { listShows, loadShowAliases } from '../../../data/shows.ts'
import { collections, images, itemInCollection, mediaItems } from '../../../data/tables.ts'
import type { Collection, ShowSection } from '../../../data/tables.ts'
import { guessEpisode, showKey } from '../../../media/guess.ts'
import { routes } from '../../../routes.ts'
import type { ShowChoice } from '../public/show-picker.tsx'
import type { ReviewRow } from './data.ts'

// The shows to pick from on New files, and which show each new episode goes in at first.

async function coverUrls(db: Database, showIds: string[]): Promise<Map<string, string>> {
  if (showIds.length === 0) return new Map()
  let covers = await db.findMany(images, { where: inList(images.collection_id, showIds) })
  return new Map(
    covers.filter((image) => image.kind === 'cover' && image.collection_id).map((image) => [image.collection_id!, routes.images.show.href({ imageId: image.id, size: 'small' })]),
  )
}

export async function showChoice(db: Database, show: Collection): Promise<ShowChoice> {
  return { id: show.id, title: show.title, image: (await coverUrls(db, [show.id])).get(show.id) ?? null }
}

// Every show in the section (by name), and the few used most recently: the newest made or added to.
export async function loadShowChoices(db: Database, section: ShowSection): Promise<{ shows: ShowChoice[]; recent: string[] }> {
  let shows = await listShows(db, section)
  let ids = shows.map((show) => show.id)
  let covers = await coverUrls(db, ids)
  let lastUsed = new Map(shows.map((show) => [show.id, show.created_at]))
  if (ids.length > 0) {
    let seasons = await db.findMany(collections, { where: inList(collections.parent_id, ids) })
    let links = seasons.length ? await db.findMany(itemInCollection, { where: inList(itemInCollection.collection_id, seasons.map((s) => s.id)) }) : []
    let items = links.length ? await db.findMany(mediaItems, { where: inList(mediaItems.id, links.map((l) => l.item_id)) }) : []
    let updated = new Map(items.map((item) => [item.id, item.updated_at]))
    let showOf = new Map(seasons.map((season) => [season.id, season.parent_id!]))
    for (let link of links) {
      let showId = showOf.get(link.collection_id)!
      lastUsed.set(showId, Math.max(lastUsed.get(showId) ?? 0, updated.get(link.item_id) ?? 0))
    }
  }
  return {
    shows: shows.map((show) => ({ id: show.id, title: show.title, image: covers.get(show.id) ?? null })),
    recent: [...lastUsed].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id]) => id),
  }
}

export interface RowShow {
  showId: string | null
  // Why it's picked: it's already in it, or its name matches the show or a name its files go by.
  reason: 'assigned' | 'name' | null
  // The show name guessed from the file and folder names (to create it with).
  guess: string
}

// Which show each new episode goes in at first: the one it's already in, else the one whose name
// (or a name its files go by) is the name guessed from the file or folder. Only a single match counts.
export async function rowShows(db: Database, rows: ReviewRow[], shows: ShowChoice[]): Promise<Record<string, RowShow>> {
  let aliases = await loadShowAliases(db)
  let ids = new Set(shows.map((show) => show.id))
  let byKey = new Map<string, string[]>()
  for (let show of shows) byKey.set(showKey(show.title), [...(byKey.get(showKey(show.title)) ?? []), show.id])
  let result: Record<string, RowShow> = {}
  for (let row of rows) {
    let guess = guessEpisode(row.file.relative_path).show
    let assigned = row.episode?.show?.id ?? null
    if (assigned && ids.has(assigned)) {
      result[row.item.id] = { showId: assigned, reason: 'assigned', guess }
      continue
    }
    let key = showKey(guess)
    let matches = key ? [...new Set([...(byKey.get(key) ?? []), ...(aliases.get(key) ?? []).filter((id) => ids.has(id))])] : []
    result[row.item.id] = matches.length === 1 ? { showId: matches[0], reason: 'name', guess } : { showId: null, reason: null, guess }
  }
  return result
}
