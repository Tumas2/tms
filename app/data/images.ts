import type { Database } from 'remix/data-table'

import { images } from './tables.ts'
import type { Image } from './tables.ts'

// Whose images: an item's or a collection's (show, podcast, channel…).
export type Owner = { itemId: string } | { collectionId: string }
// Games have images too (covers from IGDB), but nothing else of an Owner's.
export type ImageOwner = Owner | { gameId: string }

// The image table's owner columns for an owner.
export function imageOwnerFields(owner: ImageOwner) {
  if ('itemId' in owner) return { item_id: owner.itemId, collection_id: null, game_id: null }
  if ('collectionId' in owner) return { item_id: null, collection_id: owner.collectionId, game_id: null }
  return { item_id: null, collection_id: null, game_id: owner.gameId }
}

export async function listImages(db: Database, owner: ImageOwner): Promise<Image[]> {
  let where = 'itemId' in owner ? { item_id: owner.itemId } : 'collectionId' in owner ? { collection_id: owner.collectionId } : { game_id: owner.gameId }
  return db.findMany(images, { where, orderBy: [['kind', 'asc'], ['position', 'asc']] })
}
