import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { bookChapters, parseTags, sortFiles } from '../../../data/audio.ts'
import { fileItem, fileTracks } from '../../../data/relations.ts'
import { loadEpisodeAssignments } from '../../../data/shows.ts'
import type { EpisodeAssignment } from '../../../data/shows.ts'
import { guessFromFolders, loadPlacements } from '../../../data/youtube.ts'
import type { Placement } from '../../../data/youtube.ts'
import { libraries, libraryTypes, mediaFiles, movieInfo } from '../../../data/tables.ts'
import type { Library, LibraryType, MediaFile, MediaItem, Track } from '../../../data/tables.ts'

export interface ReviewRow {
  item: MediaItem
  file: MediaFile
  library: Library
  tracks: Track[]
  year: number | null
  episode: EpisodeAssignment | null
  // YouTube: channel, playlist and number, from earlier choices or else from the folders.
  video: { channel: string; playlist: string; number: number | null } | null
}

export function isShowType(type: LibraryType): boolean {
  return type === 'shows' || type === 'anime'
}

// One row per file in the folders of this type. Only new (unreviewed) items unless includeReviewed.
export async function loadReviewRows(db: Database, type: LibraryType, includeReviewed: boolean): Promise<ReviewRow[]> {
  let folders = await db.findMany(libraries, { where: { type } })
  if (folders.length === 0) return []
  let files = await db.findMany(mediaFiles, {
    where: inList(mediaFiles.library_id, folders.map((folder) => folder.id)),
    orderBy: ['relative_path', 'asc'],
    with: { item: fileItem, tracks: fileTracks.orderBy('stream_index', 'asc') },
  })
  files = files.filter((file) => file.item && (includeReviewed || !file.item.reviewed))
  let itemIds = files.map((file) => file.item_id)

  let years = new Map<string, number | null>()
  if (type === 'movies' && itemIds.length > 0) {
    for (let info of await db.findMany(movieInfo, { where: inList(movieInfo.item_id, itemIds) })) years.set(info.item_id, info.year)
  }
  let episodes = isShowType(type) ? await loadEpisodeAssignments(db, itemIds) : new Map<string, EpisodeAssignment>()
  let placements = type === 'youtube' ? await loadPlacements(db, itemIds) : new Map<string, Placement>()
  let videoOf = (itemId: string, relativePath: string) => {
    if (type !== 'youtube') return null
    let placed = placements.get(itemId)
    if (placed?.channel) {
      let first = placed.playlists[0]
      return { channel: placed.channel.title, playlist: first?.playlist.title ?? '', number: first?.position ?? null }
    }
    return guessFromFolders(relativePath)
  }

  return files.map(({ item, tracks, ...file }) => ({
    item: item!,
    file,
    library: folders.find((folder) => folder.id === file.library_id)!,
    tracks,
    year: years.get(file.item_id) ?? null,
    episode: episodes.get(file.item_id) ?? null,
    video: videoOf(file.item_id, file.relative_path),
  }))
}

// How many new items each type has, and which types have folders at all.
export async function loadTypeCounts(db: Database): Promise<{ type: LibraryType; folders: number; newItems: number }[]> {
  let folders = await db.findMany(libraries)
  let files = await db.findMany(mediaFiles, { with: { item: fileItem } })
  return libraryTypes.map((type) => {
    let ids = new Set(folders.filter((folder) => folder.type === type).map((folder) => folder.id))
    let newItems = new Set(files.filter((file) => ids.has(file.library_id) && file.item && !file.item.reviewed).map((file) => file.item_id))
    return { type, folders: ids.size, newItems: newItems.size }
  })
}

export interface BookRow {
  item: MediaItem
  files: MediaFile[]
  duration: number
  chapters: number
  // Tags from the first file, e.g. title and artist.
  tags: Record<string, string>
}

// New audiobooks: one row per book (an item with all its files).
export async function loadBookRows(db: Database): Promise<BookRow[]> {
  let folders = await db.findMany(libraries, { where: { type: 'audiobooks' } })
  if (folders.length === 0) return []
  let files = await db.findMany(mediaFiles, {
    where: inList(mediaFiles.library_id, folders.map((folder) => folder.id)),
    with: { item: fileItem },
  })
  let byItem = Map.groupBy(
    files.filter((file) => file.item && !file.item.reviewed),
    (file) => file.item_id,
  )
  let rows = [...byItem.values()].map((group) => {
    let sorted = sortFiles(group)
    let { chapters, duration } = bookChapters(sorted)
    return { item: group[0].item!, files: sorted, duration, chapters: chapters.length, tags: parseTags(sorted[0]) }
  })
  return rows.sort((a, b) => a.files[0].relative_path.localeCompare(b.files[0].relative_path, undefined, { numeric: true }))
}
