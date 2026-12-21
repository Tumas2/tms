import type { Database } from 'remix/data-table'

import { listImages } from './images.ts'
import { fileTracks } from './relations.ts'
import { loadEpisodeAssignments } from './shows.ts'
import type { EpisodeAssignment } from './shows.ts'
import { isDirectPlayable, sortFiles } from './audio.ts'
import { audiobookInfo, libraries, mediaFiles, mediaItems, movieInfo } from './tables.ts'
import type { Image, Library, MediaFile, MediaItem, MovieSection, Track } from './tables.ts'

export interface ItemData {
  item: MediaItem
  files: (MediaFile & { tracks: Track[] })[]
  // The folder the (first) file is in.
  library: Library | null
  year: number | null
  // Movies: where it's listed, and the show it belongs to (if any).
  movieSection: MovieSection | null
  movieShowId: string | null
  episode: EpisodeAssignment | null
  // Audiobooks.
  author: string | null
  narrator: string | null
  // All files play as they are (audio in a browser format).
  direct: boolean
  images: Image[]
}

// Everything about one item, for its page and its edit page.
export async function loadItem(db: Database, itemId: string): Promise<ItemData | null> {
  let item = await db.find(mediaItems, itemId)
  if (item === null) return null
  let files = sortFiles(
    await db.findMany(mediaFiles, {
      where: { item_id: item.id },
      with: { tracks: fileTracks.orderBy('stream_index', 'asc') },
    }),
  )
  let library = files.length > 0 ? await db.find(libraries, files[0].library_id) : null
  let info = item.type === 'movie' ? await db.find(movieInfo, item.id) : null
  let episode = item.type === 'episode' ? ((await loadEpisodeAssignments(db, [item.id])).get(item.id) ?? null) : null
  let book = item.type === 'audiobook' ? await db.find(audiobookInfo, item.id) : null
  return {
    item,
    files,
    library,
    year: info?.year ?? null,
    movieSection: info?.section ?? null,
    movieShowId: info?.show_id ?? null,
    episode,
    author: book?.author ?? null,
    narrator: book?.narrator ?? null,
    direct: files.length > 0 && files.every((file) => isDirectPlayable(file.tracks)),
    images: await listImages(db, { itemId: item.id }),
  }
}

// Only redirect to pages on this site.
export function safeReturnTo(value: FormDataEntryValue | string | null | undefined, fallback: string): string {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') ? value : fallback
}
