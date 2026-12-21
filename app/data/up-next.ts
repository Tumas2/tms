import type { Database } from 'remix/data-table'

import { collections, itemInCollection, mediaItems, progress } from './tables.ts'
import { ulid } from './ulid.ts'

// "Up next": each user's queue, the same on every device. It's a playlist collection owned by the user.
const TITLE = 'Up next'

async function queueId(db: Database, userId: string): Promise<string> {
  let existing = await db.findOne(collections, { where: { type: 'playlist', owner_id: userId, title: TITLE } })
  if (existing) return existing.id
  let id = ulid()
  await db.create(collections, {
    id,
    type: 'playlist',
    parent_id: null,
    owner_id: userId,
    title: TITLE,
    year: null,
    number: null,
    section: null,
    description: null,
    created_at: Date.now(),
  })
  return id
}

// Item ids in queue order.
export async function loadUpNext(db: Database, userId: string): Promise<string[]> {
  let id = await queueId(db, userId)
  let links = await db.findMany(itemInCollection, { where: { collection_id: id }, orderBy: ['position', 'asc'] })
  return links.map((link) => link.item_id)
}

async function save(db: Database, userId: string, itemIds: string[]) {
  let id = await queueId(db, userId)
  await db.transaction(async (tx) => {
    await tx.deleteMany(itemInCollection, { where: { collection_id: id } })
    for (let [position, itemId] of itemIds.entries()) {
      await tx.create(itemInCollection, { item_id: itemId, collection_id: id, position })
    }
  })
}

export async function addToUpNext(db: Database, userId: string, itemId: string) {
  let ids = await loadUpNext(db, userId)
  if (!ids.includes(itemId)) await save(db, userId, [...ids, itemId])
}

export async function removeFromUpNext(db: Database, userId: string, itemId: string) {
  let ids = await loadUpNext(db, userId)
  if (ids.includes(itemId)) await save(db, userId, ids.filter((id) => id !== itemId))
}

// Moves an item one place up (-1) or down (+1), or to the top (-Infinity).
export async function moveInUpNext(db: Database, userId: string, itemId: string, by: number) {
  let ids = await loadUpNext(db, userId)
  let from = ids.indexOf(itemId)
  if (from === -1) return
  let to = Math.min(Math.max(by === -Infinity ? 0 : from + by, 0), ids.length - 1)
  ids.splice(from, 1)
  ids.splice(to, 0, itemId)
  await save(db, userId, ids)
}

// Starting an episode puts it at the top of Up next: the playing episode is always first (like Pocket
// Casts). The episode that was playing before stays right after it unless it's finished, so it
// continues where it stopped once the new one ends (nothing half-heard gets lost).
export async function startInUpNext(db: Database, userId: string, playing: string, previous: string | null) {
  let ids = await loadUpNext(db, userId)
  let keep: string[] = []
  if (previous && previous !== playing) {
    let [item, saved] = await Promise.all([db.find(mediaItems, previous), db.find(progress, { user_id: userId, item_id: previous })])
    if (item?.type === 'podcast' && !saved?.finished) keep = [previous]
  }
  await save(db, userId, [playing, ...keep, ...ids.filter((id) => id !== playing && !keep.includes(id))])
}

// Saves a new order (drag to reorder). Only accepted when it holds exactly the queued items.
export async function reorderUpNext(db: Database, userId: string, order: string[]): Promise<boolean> {
  let ids = await loadUpNext(db, userId)
  if (order.length !== ids.length || [...order].sort().join() !== [...ids].sort().join()) return false
  await save(db, userId, order)
  return true
}

// Empties the queue. The episodes, progress and downloads stay.
export async function clearUpNext(db: Database, userId: string) {
  await save(db, userId, [])
}
