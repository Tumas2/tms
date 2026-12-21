import { inList } from 'remix/data-table'
import type { Database } from 'remix/data-table'

import { fileStem } from './paths.ts'
import { tracks } from './tables.ts'
import type { MediaFile, Track } from './tables.ts'

// Audio-only files in these codecs play in browsers as they are, so they skip processing.
export const BROWSER_AUDIO = new Set(['mp3', 'aac', 'flac', 'opus', 'vorbis'])

export function isDirectPlayable(fileTracks: Track[]): boolean {
  let audio = fileTracks.filter((track) => track.kind === 'audio')
  return audio.length > 0 && !fileTracks.some((track) => track.kind === 'video') && BROWSER_AUDIO.has(audio[0].codec ?? '')
}

// File ids that play as they are.
export async function loadDirectPlayable(db: Database, files: MediaFile[]): Promise<Set<string>> {
  if (files.length === 0) return new Set()
  let rows = await db.findMany(tracks, { where: inList(tracks.file_id, files.map((file) => file.id)) })
  return new Set(files.filter((file) => isDirectPlayable(rows.filter((t) => t.file_id === file.id))).map((file) => file.id))
}

// "Part 2" before "Part 10".
export function sortFiles<T extends { relative_path: string }>(files: T[]): T[] {
  return [...files].sort((a, b) => a.relative_path.localeCompare(b.relative_path, undefined, { numeric: true }))
}

export interface BookChapter {
  // Seconds from the start of the whole book.
  start: number
  title: string
}

// Chapters across all files of a book, in order. A file without chapters of its own counts as one chapter.
export function bookChapters(files: MediaFile[]): { chapters: BookChapter[]; duration: number } {
  let chapters: BookChapter[] = []
  let offset = 0
  for (let file of files) {
    let own: { start: number; title: string }[] = file.chapters ? JSON.parse(file.chapters) : []
    if (own.length > 0) for (let chapter of own) chapters.push({ start: offset + chapter.start, title: chapter.title })
    // The file's own title tag is usually tidier than its file name.
    else if (files.length > 1) chapters.push({ start: offset, title: parseTags(file).title || fileStem(file.relative_path) })
    offset += Number(file.duration ?? 0)
  }
  return { chapters, duration: offset }
}

export function parseTags(file: MediaFile | undefined): Record<string, string> {
  return file?.tags ? JSON.parse(file.tags) : {}
}
