import { and, eq, inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { baseName, folders } from './paths.ts'
import { collections, itemInCollection } from './tables.ts'
import type { Collection } from './tables.ts'
import { ulid } from './ulid.ts'

// YouTube: a channel is a collection (type 'channel'). Its playlists are collections of type 'playlist'
// with the channel as parent. Every video is in its channel, and in any number of its playlists
// (item_in_collection, position = order in the playlist).

export interface Placement {
  channel: Collection | null
  playlists: { playlist: Collection; position: number | null }[]
}

export async function listChannels(db: Database): Promise<Collection[]> {
  return db.findMany(collections, { where: { type: 'channel' }, orderBy: ['title', 'asc'] })
}

export async function listPlaylists(db: Database, channelId: string): Promise<Collection[]> {
  return db.findMany(collections, { where: { type: 'playlist', parent_id: channelId }, orderBy: ['title', 'asc'] })
}

async function findOrCreate(db: Database, type: 'channel' | 'playlist', title: string, parentId: string | null): Promise<string> {
  let candidates = await db.findMany(collections, { where: parentId ? { type, parent_id: parentId } : { type } })
  let found = candidates.find((c) => c.title.toLowerCase() === title.toLowerCase() && c.owner_id === null)
  if (found) return found.id
  let id = ulid()
  await db.create(collections, {
    id,
    type,
    parent_id: parentId,
    owner_id: null,
    title,
    year: null,
    number: null,
    section: null,
    description: null,
    created_at: Date.now(),
  })
  return id
}

// Puts a video in a channel (by name, created when new) and optionally a playlist of that channel.
export async function placeVideo(db: Database, itemId: string, channelTitle: string, playlistTitle: string, position: number | null) {
  let channelId = await findOrCreate(db, 'channel', channelTitle, null)
  let playlistId = playlistTitle ? await findOrCreate(db, 'playlist', playlistTitle, channelId) : null
  let current = await loadPlacements(db, [itemId])
  let old = current.get(itemId)
  await db.transaction(async (tx) => {
    // A video moved to another channel leaves the old channel and its playlists.
    if (old?.channel && old.channel.id !== channelId) {
      for (let id of [old.channel.id, ...old.playlists.map((p) => p.playlist.id)]) {
        await tx.deleteMany(itemInCollection, { where: and(eq(itemInCollection.item_id, itemId), eq(itemInCollection.collection_id, id)) })
      }
    }
    await tx.query(itemInCollection).upsert({ item_id: itemId, collection_id: channelId, position: null })
    if (playlistId) await tx.query(itemInCollection).upsert({ item_id: itemId, collection_id: playlistId, position })
  })
}

export async function loadPlacements(db: Database, itemIds: string[]): Promise<Map<string, Placement>> {
  let result = new Map<string, Placement>()
  if (itemIds.length === 0) return result
  let links = await db.findMany(itemInCollection, { where: inList(itemInCollection.item_id, itemIds) })
  let ids = [...new Set(links.map((link) => link.collection_id))]
  let found = ids.length ? await db.findMany(collections, { where: inList(collections.id, ids) }) : []
  for (let itemId of itemIds) {
    let own = links.filter((link) => link.item_id === itemId)
    let channel = found.find((c) => c.type === 'channel' && own.some((link) => link.collection_id === c.id)) ?? null
    let playlists = own.flatMap((link) => {
      let playlist = found.find((c) => c.id === link.collection_id && c.type === 'playlist' && c.parent_id !== null)
      return playlist ? [{ playlist, position: link.position }] : []
    })
    result.set(itemId, { channel, playlists })
  }
  return result
}

// Video ids of a playlist in order (numbered first, by number; then the rest).
export async function playlistOrder(db: Database, playlistId: string): Promise<string[]> {
  let links = await db.findMany(itemInCollection, { where: { collection_id: playlistId } })
  return links.sort((a, b) => (a.position ?? 1e9) - (b.position ?? 1e9) || a.item_id.localeCompare(b.item_id)).map((link) => link.item_id)
}

// Saves a new order: positions 1, 2, 3...
export async function savePlaylistOrder(db: Database, playlistId: string, itemIds: string[]) {
  await db.transaction(async (tx) => {
    for (let [i, itemId] of itemIds.entries()) {
      await tx.query(itemInCollection).upsert({ item_id: itemId, collection_id: playlistId, position: i + 1 })
    }
  })
}

// What the folders say: youtube/<channel>/<playlist>/.../<file>. A leading number in the file name
// is the position in the playlist. Only a starting point; the user can change it before importing.
export function guessFromFolders(relativePath: string): { channel: string; playlist: string; number: number | null } {
  let parts = folders(relativePath)
  let number = baseName(relativePath).match(/^(\d{1,4})\D/)?.[1]
  return { channel: parts[0] ?? '', playlist: parts[1] ?? '', number: number ? Number(number) : null }
}
