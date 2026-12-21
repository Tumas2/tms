import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { loadCovers, loadReady, loadWatched } from '../../data/browse.ts'
import type { Watched } from '../../data/browse.ts'
import { collections, mediaItems } from '../../data/tables.ts'
import type { Collection, MediaItem, User } from '../../data/tables.ts'
import { playlistOrder } from '../../data/youtube.ts'
import { routes } from '../../routes.ts'

export interface PlaylistRow {
  item: MediaItem
  ready: boolean
  watched: Watched | undefined
  cover: string | undefined
}

// The playlist a video is played from: its videos in order, where this one is, and the next
// ready one (videos that aren't ready are skipped).
export interface PlaylistContext {
  playlist: Collection
  rows: PlaylistRow[]
  index: number
  next: PlaylistRow | null
  hrefFor: (itemId: string) => string
}

export async function loadPlaylistContext(db: Database, user: User | null, playlistId: string, itemId: string): Promise<PlaylistContext | null> {
  let playlist = await db.find(collections, playlistId)
  if (!playlist || playlist.type !== 'playlist') return null
  let order = await playlistOrder(db, playlistId)
  if (!order.includes(itemId)) return null
  let [items, ready, watched, covers] = await Promise.all([
    db.findMany(mediaItems, { where: inList(mediaItems.id, order) }),
    loadReady(db, order),
    loadWatched(db, user, order),
    loadCovers(db, 'item', order),
  ])
  let rows = order.flatMap((id) => {
    let item = items.find((i) => i.id === id && i.reviewed)
    return item ? [{ item, ready: ready.has(id), watched: watched.get(id), cover: covers.get(id) }] : []
  })
  let index = rows.findIndex((row) => row.item.id === itemId)
  return {
    playlist,
    rows,
    index,
    next: rows.slice(index + 1).find((row) => row.ready) ?? null,
    hrefFor: (id) => `${routes.watch.show.href({ itemId: id })}?playlist=${playlistId}`,
  }
}
