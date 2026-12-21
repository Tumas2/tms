// A downloaded item's "pack": its rows from the server's tables, so the app's offline pages can
// show it with the same page code (see app/offline/). Made by the server (app/actions/offline.tsx),
// kept by the app next to the item's files.

import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import {
  audiobookInfo,
  collectionLinks,
  collections,
  episodeInfo,
  images,
  itemInCollection,
  libraries,
  mediaFiles,
  mediaItems,
  movieInfo,
  podcastInfo,
  podcasts,
  progress,
  tracks,
  users,
} from './tables.ts'
import type { Collection, MediaFile } from './tables.ts'

export interface OfflinePack {
  version: 1
  itemId: string
  // Who downloaded it. Their progress is in the pack, and they're the user away from home.
  userId: string | null
  // Full quality, or another version (its files saved at the full version's paths).
  quality?: 'full' | '720p' | 'sdr' | '720p-sdr'
  // The version was made for this download: the app says when it has it, and the server deletes its copy.
  temporary?: boolean
  createdAt: number
  // Table name → rows, as stored.
  rows: Record<string, Record<string, unknown>[]>
  // The files to download. `path` is where the offline pages ask for it (e.g.
  // /stream/<fileId>/master.m3u8); `from` is where to get it: the same path on the server, or a
  // full URL (podcast audio and art straight from the podcast's host).
  files: { path: string; from: string; size: number | null }[]
}

export interface ProgressRow {
  user_id: string
  item_id: string
  position: number
  finished: boolean
  updated_at: number
}

export interface PackRows {
  rows: OfflinePack['rows']
  // The item's files, for the server to list (see app/actions/offline.tsx).
  files: MediaFile[]
  // Remote files to fetch as they are, served by the app at `path` (podcast audio and art).
  remote: { path: string; from: string }[]
}

// The rows the offline pages need to show one item: the item, its info, its show/season/podcast/
// channel up to the top, their images and links, its files and tracks, and the user's progress.
export async function loadPackRows(db: Database, itemId: string, userId: string | null): Promise<PackRows | null> {
  let item = await db.find(mediaItems, itemId)
  if (!item) return null
  let rows: OfflinePack['rows'] = {}
  let put = (table: string, found: object[]) => {
    if (found.length > 0) rows[table] = [...(rows[table] ?? []), ...(found as Record<string, unknown>[])]
  }
  let remote: PackRows['remote'] = []

  put('media_item', [item])
  put('movie_info', await db.findMany(movieInfo, { where: { item_id: item.id } }))
  put('episode_info', await db.findMany(episodeInfo, { where: { item_id: item.id } }))
  put('audiobook_info', await db.findMany(audiobookInfo, { where: { item_id: item.id } }))

  // Collections: the ones the item is in, the movie's show, and their parents up to the top.
  let links = await db.findMany(itemInCollection, { where: { item_id: item.id } })
  put('item_in_collection', links)
  let wanted = new Set(links.map((link) => link.collection_id))
  for (let movie of rows.movie_info ?? []) if (movie.show_id) wanted.add(String(movie.show_id))
  let found: Collection[] = []
  while (wanted.size > 0) {
    let next = await db.findMany(collections, { where: inList(collections.id, [...wanted]) })
    found.push(...next)
    wanted = new Set(next.flatMap((c) => (c.parent_id && !found.some((f) => f.id === c.parent_id) ? [c.parent_id] : [])))
  }
  put('collection', found)
  let collectionIds = found.map((c) => c.id)
  if (collectionIds.length > 0) {
    put('collection_link', await db.findMany(collectionLinks, { where: inList(collectionLinks.collection_id, collectionIds) }))
    // A podcast's feed link may hold a private key (Patreon): only its host goes to the device.
    // Its art comes along as a file.
    for (let podcast of await db.findMany(podcasts, { where: inList(podcasts.collection_id, collectionIds) })) {
      let art = podcast.image_url ? `/podcast-art/${podcast.collection_id}` : null
      if (art && podcast.image_url) remote.push({ path: art, from: podcast.image_url })
      put('podcast', [{ ...podcast, feed_url: feedOrigin(podcast.feed_url), image_url: art }])
    }
  }

  // A podcast episode plays from the app's copy, wherever the server got it from.
  for (let info of await db.findMany(podcastInfo, { where: { item_id: item.id } })) {
    let path = `/episode/${item.id}/audio`
    if (info.download_status !== 'done' && info.audio_url) remote.push({ path, from: info.audio_url })
    put('podcast_info', [{ ...info, download_status: 'done' }])
  }

  let files = await db.findMany(mediaFiles, { where: { item_id: item.id } })
  put('media_file', files)
  if (files.length > 0) {
    put('track', await db.findMany(tracks, { where: inList(tracks.file_id, files.map((file) => file.id)) }))
    // Server folders mean nothing on the device.
    let used = await db.findMany(libraries, { where: inList(libraries.id, [...new Set(files.map((file) => file.library_id))]) })
    put('library', used.map((library) => ({ ...library, root_path: '' })))
  }

  put('image', [
    ...(await db.findMany(images, { where: { item_id: item.id } })),
    ...(collectionIds.length > 0 ? await db.findMany(images, { where: inList(images.collection_id, collectionIds) }) : []),
  ])

  if (userId) {
    put('user', await db.findMany(users, { where: { id: userId } }))
    put('progress', await db.findMany(progress, { where: { user_id: userId, item_id: item.id } }))
  }
  return { rows, files, remote }
}

function feedOrigin(url: string): string {
  try {
    return `${new URL(url).origin}/`
  } catch {
    return ''
  }
}
