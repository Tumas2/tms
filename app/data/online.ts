import type { Database } from 'remix/data-table'

import type { Owner } from './images.ts'
import { onlineMatches } from './tables.ts'
import type { OnlineSource } from './tables.ts'
import { ulid } from './ulid.ts'

// What a show or movie was matched with online: TMDB, or AniList for anime shows.

function where(owner: Owner) {
  return 'itemId' in owner ? { item_id: owner.itemId } : { collection_id: owner.collectionId }
}

export async function onlineMatch(db: Database, owner: Owner): Promise<{ source: OnlineSource; id: number } | null> {
  let match = await db.findOne(onlineMatches, { where: where(owner) })
  return match ? { source: match.source, id: Number(match.external_id) } : null
}

export async function tmdbMatch(db: Database, owner: Owner): Promise<number | null> {
  let match = await db.findOne(onlineMatches, { where: { ...where(owner), source: 'tmdb' } })
  return match ? Number(match.external_id) : null
}

// One match per show or movie: a new one replaces the old (also from another source).
export async function setOnlineMatch(db: Database, owner: Owner, source: OnlineSource, externalId: number) {
  await db.deleteMany(onlineMatches, { where: where(owner) })
  let fields = 'itemId' in owner ? { item_id: owner.itemId, collection_id: null } : { item_id: null, collection_id: owner.collectionId }
  await db.create(onlineMatches, { id: ulid(), ...fields, source, external_id: String(externalId), matched_at: Date.now(), details_at: null })
}

export async function setTmdbMatch(db: Database, owner: Owner, tmdbId: number) {
  await setOnlineMatch(db, owner, 'tmdb', tmdbId)
}
